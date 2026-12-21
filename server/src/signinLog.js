// The sign-in log: a security record of who signed in (or tried to), when,
// from where, and on what device. Admins and the Super Admin read it on the
// Sign-in Log page. It's there so that if an account is ever broken into, you
// can see the where/when/who/IP and have something to investigate from.
//
// What's recorded (see the signin_log table in db/schema.js):
//   - a successful sign-in                     event "success"
//   - a wrong password or wrong 2FA code       event "failed"
//   - a sign-out                               event "logout"
// Each row keeps the IP address and, looked up from it, the country, region
// (state/province) and city, plus the browser/device (user agent).
//
// TWO RULES this module lives by, so it can NEVER break signing in:
//   1. Writing a row is "fire and forget": the sign-in routes call logSignin()
//      WITHOUT awaiting it, so nothing in here can slow down or fail a login.
//   2. Everything in here is wrapped in try/catch and only ever writes to the
//      console on failure. A database hiccup or a slow/broken location lookup
//      just means a row is missing or has no location — never a failed login.
import { Router } from "express";
import { and, count, desc, eq, gt, ilike, lt, or } from "drizzle-orm";
import { db } from "./db/index.js";
import { signinLog } from "./db/schema.js";
import { requireRole } from "./auth.js";
import { ADMINS } from "./permissions.js";
import { sendToAdmins } from "./live.js";

// ---------- The client's IP address ----------

// Express already works out the real address from the proxy in front of it
// (app.set("trust proxy", 1) in index.js), so req.ip is the visitor's IP, not
// the proxy's. This just tidies it: an IPv4 address that arrives wrapped as
// IPv6 (like "::ffff:102.0.0.1") is unwrapped to plain "102.0.0.1".
export function clientIp(req) {
  let ip = String(req?.ip ?? "").trim();
  if (ip.startsWith("::ffff:")) ip = ip.slice(7);
  return ip;
}

// Addresses that aren't out on the internet (localhost, office/home LANs, and
// the link-local ranges). There's no location to look up for these, so they're
// just marked "Local" instead of calling the lookup service.
function isPrivateIp(ip) {
  if (!ip) return true;
  if (ip === "::1" || ip === "127.0.0.1" || ip.startsWith("127.")) return true;
  if (ip.startsWith("10.") || ip.startsWith("192.168.")) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) return true; // 172.16–172.31
  if (ip.startsWith("169.254.")) return true; // IPv4 link-local
  const low = ip.toLowerCase();
  if (low.startsWith("fe80:")) return true; // IPv6 link-local
  if (low.startsWith("fc") || low.startsWith("fd")) return true; // IPv6 private
  return false;
}

// ---------- Turning an IP address into a place ----------

// A small in-memory cache so the same address isn't looked up again and again
// (most sign-ins come from a handful of addresses). It's fine that it's lost on
// restart — it only saves lookups, and the place is also saved on each row.
const GEO_TTL = 24 * 60 * 60 * 1000; // remember a place for a day
const GEO_MAX = 5000; // cap the cache so it can't grow forever
const geoCache = new Map();

// A free IP-to-location service that needs no account or key. Overridable with
// the GEOIP_URL environment variable ({ip} is replaced with the address), in
// case the default ever stops working. The lookup is best-effort: if it's
// slow, down, or blocked, the row is still written, just without a place.
const GEO_URL = process.env.GEOIP_URL || "https://ipwho.is/{ip}";

async function lookupPlace(ip) {
  if (isPrivateIp(ip)) return { country: "Local", region: "", city: "" };

  const cached = geoCache.get(ip);
  if (cached && Date.now() - cached.at < GEO_TTL) return cached.place;

  let place = { country: "", region: "", city: "" };
  try {
    const res = await fetch(GEO_URL.replace("{ip}", encodeURIComponent(ip)), {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(2500), // give up quickly; a login never waits on this anyway
    });
    if (res.ok) {
      const d = await res.json();
      // ipwho.is uses success:false for a bad lookup; ip-api uses status.
      if (d && d.success !== false && d.status !== "fail") {
        place = {
          country: String(d.country || "").slice(0, 100),
          // different services name the state/province field differently
          region: String(d.region || d.regionName || d.region_name || "").slice(0, 100),
          city: String(d.city || "").slice(0, 100),
        };
      }
    }
  } catch {
    // Timed out, blocked, or the service was down: leave the place blank.
  }

  // Only remember a real answer, so a temporary outage is retried next time.
  if (place.country) {
    geoCache.set(ip, { place, at: Date.now() });
    if (geoCache.size > GEO_MAX) geoCache.delete(geoCache.keys().next().value);
  }
  return place;
}

// ---------- Writing a row ----------

// Keep the log from growing forever: now and then (about 1 write in 50), drop
// rows older than a year. Opportunistic, so there's no extra timer to run.
const KEEP_DAYS = 365;
async function maybePrune() {
  if (Math.random() > 0.02) return;
  const cutoff = new Date(Date.now() - KEEP_DAYS * 24 * 60 * 60 * 1000);
  await db.delete(signinLog).where(lt(signinLog.createdAt, cutoff));
}

// Records one sign-in event. CALL WITHOUT await from the sign-in routes — it
// returns a promise only so the tests can wait for it. Never throws.
//   req     the request (for the IP address and the browser/device)
//   user    the signed-in person { id, name, email } when known, else null
//   email   the address that was typed (for a failed attempt with no account)
//   event   "success", "failed" or "logout"
//   reason  a short note, e.g. "with 2FA", "wrong password", "wrong code"
export function logSignin({ req, user = null, email = "", event, reason = "" }) {
  return (async () => {
    try {
      const ip = clientIp(req);
      const userAgent = String(req?.headers?.["user-agent"] ?? "").slice(0, 400);
      const place = await lookupPlace(ip);
      const [row] = await db
        .insert(signinLog)
        .values({
          userId: user?.id ?? null,
          email: String(user?.email ?? email ?? "").slice(0, 320),
          name: String(user?.name ?? "").slice(0, 200),
          event,
          reason,
          ip,
          country: place.country,
          region: place.region,
          city: place.city,
          userAgent,
        })
        .returning();
      // Push it to any Admin with the Sign-in & Activity page open, so it shows
      // without a refresh. Guarded so a broadcast hiccup can't matter.
      try {
        sendToAdmins("signin-log", shape(row));
      } catch {
        /* the row is saved regardless */
      }
      await maybePrune();
    } catch (err) {
      // Logging a sign-in must never affect signing in: swallow everything.
      console.error("sign-in log:", err?.message ?? err);
    }
  })();
}

// ---------- The page: GET /api/signin-log (Admins and the Super Admin) ----------

export const signinLogRouter = Router();
signinLogRouter.use(requireRole(...ADMINS));

// Page navigation, matching the Customers and Inbox pages: a page number and a
// page size, turned into a LIMIT/OFFSET. Shared with the activity log.
export const PAGE_SIZES = [30, 50, 100];
export function pageArgs(req) {
  const page = Math.max(1, Math.floor(Number(req.query.page)) || 1);
  const sizeReq = Number(req.query.pageSize);
  const pageSize = PAGE_SIZES.includes(sizeReq) ? sizeReq : PAGE_SIZES[0];
  return { page, pageSize, offset: (page - 1) * pageSize };
}

function shape(row) {
  return {
    id: row.id,
    userId: row.userId,
    email: row.email,
    name: row.name,
    event: row.event,
    reason: row.reason,
    ip: row.ip,
    country: row.country,
    region: row.region,
    city: row.city,
    userAgent: row.userAgent,
    at: row.createdAt ? row.createdAt.getTime() : null,
  };
}

// The log, newest first, with optional filters:
//   ?event=success|failed|logout   only that kind
//   ?q=<text>                      match on email, name or IP address
//   ?days=<n>                      only the last n days
//   ?before=<ms>                   older than this time (for "Load more")
//   ?page=<n> &pageSize=30|50|100   which page, and how many per page
// Returns { entries, total } so the page bar can show "X–Y of Z".
signinLogRouter.get("/", async (req, res) => {
  const { page, pageSize, offset } = pageArgs(req);
  const conds = [];

  const event = String(req.query.event ?? "");
  if (["success", "failed", "logout"].includes(event))
    conds.push(eq(signinLog.event, event));

  const days = Number(req.query.days) || 0;
  if (days > 0)
    conds.push(gt(signinLog.createdAt, new Date(Date.now() - days * 86400000)));

  const q = String(req.query.q ?? "").trim();
  if (q) {
    const like = `%${q}%`;
    conds.push(
      or(
        ilike(signinLog.email, like),
        ilike(signinLog.name, like),
        ilike(signinLog.ip, like),
        ilike(signinLog.city, like),
        ilike(signinLog.country, like),
      ),
    );
  }

  const where = conds.length ? and(...conds) : undefined;
  const [{ total }] = await db
    .select({ total: count() })
    .from(signinLog)
    .where(where);
  const rows = await db
    .select()
    .from(signinLog)
    .where(where)
    .orderBy(desc(signinLog.createdAt))
    .limit(pageSize)
    .offset(offset);

  res.json({ entries: rows.map(shape), total, page, pageSize });
});
