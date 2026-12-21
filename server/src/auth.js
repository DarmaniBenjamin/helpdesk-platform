// Signing in and out, with real passwords and login sessions.
//
// How it works:
// 1. You sign in with your email and password. The password is checked
//    against the scrambled copy in the database (it's never stored as-is).
// 2. The server makes a long random "session token" and puts it in a
//    cookie. The browser sends that cookie back with every request, so the
//    server knows who you are. The cookie can't be read by the page's
//    JavaScript (httpOnly), which protects it from being stolen.
// 3. Only a scrambled copy of the token is saved in the sessions table,
//    so even someone with a copy of the database can't use it.
// 4. Signing out deletes the session. Sessions also expire after 30 days.
import { Router } from "express";
import bcrypt from "bcryptjs";
import crypto from "node:crypto";
import { and, eq, gt, lt, ne } from "drizzle-orm";
import { db } from "./db/index.js";
import { users, sessions, userDepartments } from "./db/schema.js";
import { sign } from "./secrets.js";
import { unseal } from "./secrets.js";
import { verifyTotp, hashRecoveryCode } from "./totp.js";
import { logSignin } from "./signinLog.js";

const SESSION_COOKIE = "helpdesk_session";
const SESSION_DAYS = 30;
// On the real site, the sign-in cookie is only ever sent over https.
// The one exception is signing in on the server's IP over plain http,
// which only works while no domain works yet (see caddy.js), so a site
// without a working domain can still be reached to add or fix one.
const secureCookies = process.env.NODE_ENV === "production";

// ---------- Helpers ----------

export const hashToken = (token) =>
  crypto.createHash("sha256").update(token).digest("hex");

// Reads one cookie from the request
function readCookie(req, name) {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return null;
}

function setSessionCookie(res, token, expires) {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true, // the page's JavaScript can't read it
    sameSite: "lax", // not sent when another website tries to use it
    secure: secureCookies && res.req.secure,
    path: "/",
    expires,
  });
}

// ---------- Two-factor sign-in (TOTP, see twoFactor.js) ----------
//
// After the password, a person with 2FA on also enters a 6-digit code. The
// password step issues a short-lived signed "pending" token (no session yet);
// the code step checks it and only then starts the session.
const TRUST_COOKIE = "helpdesk_2fa_trust";
const PENDING_MINUTES = 10;
const TRUST_DAYS = 30;

// A value signed with the server key: `<id>.<expiryMs>.<signature>`. Used
// for both the pending token and the "trust this device" cookie; `purpose`
// keeps the two from being swapped.
function signValue(purpose, id, expiresAt) {
  const body = `${purpose}.${id}.${expiresAt}`;
  return `${id}.${expiresAt}.${sign(body)}`;
}
function readSignedValue(purpose, value) {
  const [id, expiresAt, signature] = String(value ?? "").split(".");
  if (!id || !expiresAt || !signature) return null;
  const expected = sign(`${purpose}.${id}.${expiresAt}`);
  // Constant-time compare, and not expired
  if (
    signature.length !== expected.length ||
    !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))
  )
    return null;
  if (Date.now() > Number(expiresAt)) return null;
  return id;
}

export const makePendingToken = (userId) =>
  signValue("pending", userId, Date.now() + PENDING_MINUTES * 60_000);
const readPendingToken = (token) => readSignedValue("pending", token);

function setTrustCookie(res, userId) {
  const expires = new Date(Date.now() + TRUST_DAYS * 24 * 60 * 60 * 1000);
  res.cookie(TRUST_COOKIE, signValue("trust", userId, expires.getTime()), {
    httpOnly: true,
    sameSite: "lax",
    secure: secureCookies && res.req.secure,
    path: "/",
    expires,
  });
}
// Has this browser already done 2FA for this person in the last 30 days?
function deviceTrusted(req, userId) {
  const cookie = readCookie(req, TRUST_COOKIE);
  return cookie != null && readSignedValue("trust", cookie) === String(userId);
}

// Checks a code against the person's TOTP secret or one of their unused
// recovery codes. A used recovery code is removed so it can't be used again.
// Returns true if the code was accepted.
async function checkSecondFactor(user, code) {
  const given = String(code ?? "").trim();
  if (user.totpSecretSealed) {
    let secret;
    try {
      secret = unseal(user.totpSecretSealed);
    } catch {
      secret = null;
    }
    if (secret && verifyTotp(secret, given)) return true;
  }
  // A recovery code (stored only as hashes)
  const hash = hashRecoveryCode(given);
  if ((user.totpRecoveryCodes ?? []).includes(hash)) {
    await db
      .update(users)
      .set({
        totpRecoveryCodes: user.totpRecoveryCodes.filter((h) => h !== hash),
      })
      .where(eq(users.id, user.id));
    return true;
  }
  return false;
}

// What the front end is allowed to see about a person (never the
// password). Dates are sent as milliseconds, like the rest of the app.
// Pass `departmentIds` when you already have them, to save a lookup.
export async function publicUser(user, departmentIds) {
  const departments =
    departmentIds ??
    (
      await db
        .select({ id: userDepartments.departmentId })
        .from(userDepartments)
        .where(eq(userDepartments.userId, user.id))
    ).map((r) => r.id);
  const ms = (date) => (date ? date.getTime() : null);
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    photo: user.photo,
    title: user.title,
    role: user.role,
    status: user.status,
    customerId: user.customerId,
    maintenance: Boolean(user.maintenance), // see db/schema.js
    totpEnabled: Boolean(user.totpEnabled), // two-factor on? (twoFactor.js)
    freshdeskAgentId: user.freshdeskAgentId ?? null, // see db/schema.js
    departments,
    invitedAt: ms(user.invitedAt),
    joinedAt: ms(user.joinedAt),
    lastActiveAt: ms(user.lastActiveAt),
  };
}

// Checking a wrong email should take as long as checking a wrong password,
// so nobody can tell which emails have accounts by timing the answer
const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 12);

// Makes a random token for a link or a session. The token goes to the
// person; only its scrambled copy (hash) is saved.
export function newToken() {
  const token = crypto.randomBytes(32).toString("base64url");
  return { token, tokenHash: hashToken(token) };
}

// Signs someone in: saves a new session and sets the cookie. Returns the raw
// token so a native app (which can't use cookies cleanly) can keep it and
// send it as an Authorization: Bearer header instead.
export async function startSession(res, userId) {
  const { token, tokenHash } = newToken();
  const expires = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  await db.insert(sessions).values({ tokenHash, userId, expiresAt: expires });
  setSessionCookie(res, token, expires);
  return token;
}

// ---------- Slowing down password guessing ----------
// After 10 wrong passwords for the same email from the same place, or
// 50 from the same place for any emails (someone trying many accounts),
// sign-in from there is blocked for 15 minutes.
const MAX_ATTEMPTS = 10;
const MAX_FROM_ONE_PLACE = 50;
const ATTEMPT_WINDOW = 15 * 60 * 1000;
const attempts = new Map();

function isBlocked(key, max = MAX_ATTEMPTS) {
  const entry = attempts.get(key);
  if (!entry) return false;
  if (Date.now() - entry.since > ATTEMPT_WINDOW) {
    attempts.delete(key);
    return false;
  }
  return entry.count >= max;
}

function recordFailure(key) {
  // Forget old ones now and then, so the list can't grow forever
  if (attempts.size > 10000)
    for (const [k, v] of attempts)
      if (Date.now() - v.since > ATTEMPT_WINDOW) attempts.delete(k);
  const entry = attempts.get(key) ?? { count: 0, since: Date.now() };
  entry.count += 1;
  attempts.set(key, entry);
}

// ---------- Who is signed in? ----------

// Runs on every request: if there's a valid session cookie, the signed-in
// person is put on req.user for the routes to use
export async function loadSession(req, res, next) {
  // The web sends the session in a cookie; a native app sends the same token
  // in an "Authorization: Bearer <token>" header.
  const header = req.headers.authorization ?? "";
  const bearer = header.startsWith("Bearer ") ? header.slice(7).trim() : null;
  const token = bearer || readCookie(req, SESSION_COOKIE);
  if (!token) return next();

  const tokenHash = hashToken(token);
  const [row] = await db
    .select({ user: users })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(
      and(
        eq(sessions.tokenHash, tokenHash),
        gt(sessions.expiresAt, new Date()),
      ),
    );

  if (row && row.user.status === "active") {
    // Maintenance access (db/schema.js): the same access as the Super
    // Admin everywhere. realRole keeps what they really are, for the few
    // things only the real Super Admin may do (giving maintenance access).
    req.user =
      row.user.maintenance && row.user.role !== "customer"
        ? { ...row.user, realRole: row.user.role, role: "owner" }
        : row.user;
    req.sessionHash = tokenHash;
  }
  next();
}

// Put this on any route that needs someone signed in
export function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: "Please sign in." });
  next();
}

// Put this on routes only some access levels can use,
// e.g. requireRole("owner", "admin")
export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: "Please sign in." });
    if (!roles.includes(req.user.role))
      return res.status(403).json({ error: "You don't have access to this." });
    next();
  };
}

// ---------- The routes: /api/auth/... ----------

export const authRouter = Router();

// Sign in
authRouter.post("/login", async (req, res) => {
  const email = String(req.body?.email ?? "")
    .trim()
    .toLowerCase();
  const password = String(req.body?.password ?? "");
  if (!email || !password) {
    return res.status(400).json({ error: "Enter your email and password." });
  }

  const key = `${req.ip}|${email}`;
  const place = `${req.ip}|*`;
  if (isBlocked(key) || isBlocked(place, MAX_FROM_ONE_PLACE)) {
    return res.status(429).json({
      error: "Too many wrong passwords. Wait 15 minutes and try again.",
    });
  }

  const [user] = await db.select().from(users).where(eq(users.email, email));
  const matches = await bcrypt.compare(
    password,
    user?.passwordHash ?? DUMMY_HASH,
  );

  if (!user || !user.passwordHash || !matches) {
    recordFailure(key);
    recordFailure(place);
    // For the security log: record the attempt and the address it was tried
    // on (linked to the account when it's a real one, so a targeted account
    // is easy to spot). Not awaited — see signinLog.js.
    logSignin({
      req,
      user: user ?? null,
      email,
      event: "failed",
      reason: "wrong password",
    });
    // The same message either way, so nobody can find out which emails
    // have accounts
    return res
      .status(401)
      .json({ error: "That email and password don't match." });
  }
  if (user.status !== "active") {
    return res.status(403).json({
      error:
        "This account isn't set up yet. Open the invite link in your email.",
    });
  }
  attempts.delete(key);

  // Two-factor: if it's on and this browser isn't already trusted, the
  // password alone isn't enough — ask for the code next. No session yet.
  if (user.totpEnabled && !deviceTrusted(req, user.id)) {
    return res.json({
      twoFactorRequired: true,
      pending: makePendingToken(user.id),
    });
  }

  await finishLogin(req, res, user, { app: req.body?.app === true });
});

// The second step: a 2FA code (or a recovery code) for the pending sign-in.
authRouter.post("/login/2fa", async (req, res) => {
  const userId = readPendingToken(req.body?.pending);
  if (!userId) {
    return res
      .status(401)
      .json({ error: "That took too long. Sign in again." });
  }
  // Wrong codes are rate-limited the same way wrong passwords are
  const key = `2fa|${req.ip}|${userId}`;
  const place = `${req.ip}|*`;
  if (isBlocked(key) || isBlocked(place, MAX_FROM_ONE_PLACE)) {
    return res
      .status(429)
      .json({ error: "Too many wrong codes. Wait 15 minutes and try again." });
  }

  const [user] = await db.select().from(users).where(eq(users.id, userId));
  if (!user || !user.totpEnabled || user.status !== "active") {
    return res.status(401).json({ error: "Sign in again." });
  }
  if (!(await checkSecondFactor(user, req.body?.code))) {
    recordFailure(key);
    recordFailure(place);
    logSignin({ req, user, event: "failed", reason: "wrong code" });
    return res.status(401).json({ error: "That code isn't right." });
  }
  attempts.delete(key);

  if (req.body?.trustDevice === true) setTrustCookie(res, user.id);
  await finishLogin(req, res, user, {
    app: req.body?.app === true,
    twoFactor: true,
  });
});

// Starts the session and returns the person — shared by both login steps.
// `app` true: also return the session token in the body, for a native app to
// keep and send as a Bearer header (the web ignores it and uses the cookie).
// `twoFactor` true when a 2FA code was the second step (just for the log).
async function finishLogin(req, res, user, { app = false, twoFactor = false } = {}) {
  await db
    .delete(sessions)
    .where(
      and(eq(sessions.userId, user.id), lt(sessions.expiresAt, new Date())),
    );
  const token = await startSession(res, user.id);
  const now = new Date();
  await db
    .update(users)
    .set({ lastActiveAt: now })
    .where(eq(users.id, user.id));
  // Record the sign-in for the security log. Not awaited — see signinLog.js.
  logSignin({
    req,
    user,
    event: "success",
    reason: twoFactor ? "with 2FA" : "password",
  });
  res.json({
    user: await publicUser({ ...user, lastActiveAt: now }),
    ...(app ? { token } : {}),
  });
}

// Who am I? The front end asks this when it first opens.
authRouter.get("/me", async (req, res) => {
  if (!req.user) return res.status(401).json({ error: "Not signed in." });

  // Update "last active" at most every 5 minutes
  const now = new Date();
  if (!req.user.lastActiveAt || now - req.user.lastActiveAt > 5 * 60 * 1000) {
    await db
      .update(users)
      .set({ lastActiveAt: now })
      .where(eq(users.id, req.user.id));
    req.user.lastActiveAt = now;
  }
  res.json({ user: await publicUser(req.user) });
});

// Sign out: the session is deleted, so the cookie stops working
authRouter.post("/logout", async (req, res) => {
  if (req.sessionHash) {
    await db.delete(sessions).where(eq(sessions.tokenHash, req.sessionHash));
  }
  // Record the sign-out when we know who it was. Not awaited — see signinLog.js.
  if (req.user) logSignin({ req, user: req.user, event: "logout", reason: "" });
  res.clearCookie(SESSION_COOKIE, { path: "/" });
  res.json({ ok: true });
});

// Change your own password. Signs you out everywhere else.
authRouter.post("/password", requireAuth, async (req, res) => {
  const current = String(req.body?.currentPassword ?? "");
  const next = String(req.body?.newPassword ?? "");

  if (next.length < 8) {
    return res
      .status(400)
      .json({ error: "The new password needs at least 8 characters." });
  }
  if (next.length > 200) {
    return res.status(400).json({ error: "That password is too long." });
  }
  const matches = await bcrypt.compare(
    current,
    req.user.passwordHash ?? DUMMY_HASH,
  );
  if (!matches) {
    return res.status(400).json({ error: "Your current password is wrong." });
  }

  const passwordHash = await bcrypt.hash(next, 12);
  await db.update(users).set({ passwordHash }).where(eq(users.id, req.user.id));
  // Any other place you were signed in is signed out
  await db
    .delete(sessions)
    .where(
      and(
        eq(sessions.userId, req.user.id),
        ne(sessions.tokenHash, req.sessionHash),
      ),
    );
  res.json({ ok: true });
});
