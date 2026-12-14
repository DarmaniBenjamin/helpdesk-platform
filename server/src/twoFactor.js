// Turning two-factor sign-in on and off (the login side is in auth.js).
//
// Setup: the server makes a secret, seals it, and hands the page an
// otpauth:// link to show as a QR code. The person scans it with an
// authenticator app (Google Authenticator, Authy, 1Password…) and types the
// 6-digit code back to prove it worked — only then is 2FA switched on, and
// ten one-time recovery codes are shown once.
import { Router } from "express";
import { eq } from "drizzle-orm";
import { db } from "./db/index.js";
import { users } from "./db/schema.js";
import { requireAuth } from "./auth.js";
import { BadInput } from "./validate.js";
import { seal, unseal } from "./secrets.js";
import {
  generateSecret,
  otpauthUri,
  verifyTotp,
  generateRecoveryCodes,
  hashRecoveryCode,
} from "./totp.js";

export const twoFactorRouter = Router();
twoFactorRouter.use(requireAuth);

const ISSUER = "Uplink";

twoFactorRouter.get("/status", (req, res) => {
  res.json({ enabled: Boolean(req.user.totpEnabled) });
});

// Begin setup: make (and seal) a fresh secret, but don't switch 2FA on until
// a code confirms the app is set up. Returns the secret and the QR link.
twoFactorRouter.post("/setup", async (req, res) => {
  if (req.user.totpEnabled)
    throw new BadInput("Two-factor is already on. Turn it off first to reset.");
  const secret = generateSecret();
  await db
    .update(users)
    .set({ totpSecretSealed: seal(secret) })
    .where(eq(users.id, req.user.id));
  res.json({
    secret, // for typing in by hand if the QR can't be scanned
    otpauthUri: otpauthUri(secret, { account: req.user.email, issuer: ISSUER }),
  });
});

// Finish setup: check a code against the pending secret, switch 2FA on, and
// hand back the recovery codes (shown once; only their hashes are kept).
twoFactorRouter.post("/enable", async (req, res) => {
  if (req.user.totpEnabled) throw new BadInput("Two-factor is already on.");
  const [row] = await db
    .select({ sealed: users.totpSecretSealed })
    .from(users)
    .where(eq(users.id, req.user.id));
  if (!row?.sealed)
    throw new BadInput("Start the setup again — no pending secret was found.");
  let secret;
  try {
    secret = unseal(row.sealed);
  } catch {
    throw new BadInput("Start the setup again.");
  }
  if (!verifyTotp(secret, req.body?.code))
    throw new BadInput("That code isn't right. Check the app and try again.");

  const recoveryCodes = generateRecoveryCodes();
  await db
    .update(users)
    .set({
      totpEnabled: true,
      totpRecoveryCodes: recoveryCodes.map(hashRecoveryCode),
    })
    .where(eq(users.id, req.user.id));
  res.json({ enabled: true, recoveryCodes });
});

// Turn 2FA off. Needs a current code (or a recovery code), so a borrowed,
// already-signed-in browser can't switch it off on its own.
twoFactorRouter.post("/disable", async (req, res) => {
  if (!req.user.totpEnabled) return res.json({ enabled: false });
  const [user] = await db.select().from(users).where(eq(users.id, req.user.id));
  const given = String(req.body?.code ?? "").trim();
  let ok = false;
  if (user.totpSecretSealed) {
    try {
      ok = verifyTotp(unseal(user.totpSecretSealed), given);
    } catch {
      ok = false;
    }
  }
  if (!ok) {
    const hash = hashRecoveryCode(given);
    ok = (user.totpRecoveryCodes ?? []).includes(hash);
  }
  if (!ok) throw new BadInput("Enter a current code to turn two-factor off.");

  await db
    .update(users)
    .set({ totpEnabled: false, totpSecretSealed: null, totpRecoveryCodes: [] })
    .where(eq(users.id, req.user.id));
  res.json({ enabled: false });
});
