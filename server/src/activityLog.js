// The activity log: where staff go while signed in. One row is written each
// time someone moves to a new page — reusing the live "who's on which page"
// signal (server/src/live.js), which already fires only on a real navigation,
// so there's no extra tracking and no spam from re-renders or refreshes.
//
// Admins and the Super Admin read it on the Activity tab of the Sign-in &
// Activity page. It's the browsing half of the security trail: alongside the
// sign-in log, it shows what an account actually did after signing in.
//
// Like the sign-in log, writing a row is best-effort and NEVER blocks or
// breaks anything: logPageView() is called without await and is fully wrapped
// in try/catch (see the two rules at the top of signinLog.js).
import { Router } from "express";
import { and, desc, gt, ilike, lt, or } from "drizzle-orm";
import { db } from "./db/index.js";
import { activityLog } from "./db/schema.js";
import { clientIp } from "./signinLog.js";
import { requireRole } from "./auth.js";
import { ADMINS } from "./permissions.js";
import { sendToAdmins } from "./live.js";

// Page visits are far more frequent than sign-ins, so they're kept for a
// shorter time. Pruned opportunistically (about 1 write in 50), so there's no
// extra timer to run.
const KEEP_DAYS = 90;
async function maybePrune() {
  if (Math.random() > 0.02) return;
  const cutoff = new Date(Date.now() - KEEP_DAYS * 24 * 60 * 60 * 1000);
  await db.delete(activityLog).where(lt(activityLog.createdAt, cutoff));
}

// Records that this person moved to this page. CALL WITHOUT await. Never throws.
//   req    the request (for the IP address)
//   user   the signed-in person { id, name }
//   path   the page they moved to, e.g. "/inbox" or "/tickets/4821"
export function logPageView({ req, user, path }) {
  return (async () => {
    try {
      const page = String(path ?? "").trim();
      if (!page) return; // nothing to record for an empty page
      const [row] = await db
        .insert(activityLog)
        .values({
          userId: user?.id ?? null,
          name: String(user?.name ?? "").slice(0, 200),
          path: page.slice(0, 200),
          ip: clientIp(req),
        })
        .returning();
      // Push it to any Admin with the Sign-in & Activity page open.
      try {
        sendToAdmins("activity-log", shape(row));
      } catch {
        /* the row is saved regardless */
      }
      await maybePrune();
    } catch (err) {
      // Logging must never affect browsing: swallow everything.
      console.error("activity log:", err?.message ?? err);
    }
  })();
}

// ---------- The page: GET /api/activity-log (Admins and the Super Admin) ----------

export const activityLogRouter = Router();
activityLogRouter.use(requireRole(...ADMINS));

function shape(row) {
  return {
    id: row.id,
    userId: row.userId,
    name: row.name,
    path: row.path,
    ip: row.ip,
    at: row.createdAt ? row.createdAt.getTime() : null,
  };
}

// The activity, newest first, with optional filters:
//   ?q=<text>      match on name, page or IP address
//   ?days=<n>      only the last n days
//   ?before=<ms>   older than this time (for "Load more")
//   ?limit=<n>     page size (default 100, max 500)
activityLogRouter.get("/", async (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 500);
  const conds = [];

  const days = Number(req.query.days) || 0;
  if (days > 0)
    conds.push(gt(activityLog.createdAt, new Date(Date.now() - days * 86400000)));

  const before = Number(req.query.before) || 0;
  if (before > 0) conds.push(lt(activityLog.createdAt, new Date(before)));

  const q = String(req.query.q ?? "").trim();
  if (q) {
    const like = `%${q}%`;
    conds.push(
      or(
        ilike(activityLog.name, like),
        ilike(activityLog.path, like),
        ilike(activityLog.ip, like),
      ),
    );
  }

  const rows = await db
    .select()
    .from(activityLog)
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(desc(activityLog.createdAt))
    .limit(limit + 1); // one extra to know if there's a next page

  const hasMore = rows.length > limit;
  const entries = rows.slice(0, limit).map(shape);
  res.json({
    entries,
    hasMore,
    nextBefore: hasMore ? entries[entries.length - 1].at : null,
  });
});
