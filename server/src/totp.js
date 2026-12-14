// Time-based one-time passwords (TOTP, RFC 6238) — the 6-digit codes from
// Google Authenticator and any other authenticator app. Used for two-factor
// sign-in (twoFactor.js).
//
// No third-party library: it's a small, well-specified algorithm (HMAC-SHA1
// over a 30-second counter), and keeping it here means one less dependency in
// the sign-in path.
import crypto from "node:crypto";

const DIGITS = 6;
const STEP = 30; // seconds per code
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

// ---------- base32 (RFC 4648), how authenticator secrets are written ----------

export function base32Encode(buffer) {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(str) {
  const clean = String(str)
    .toUpperCase()
    .replace(/=+$/, "")
    .replace(/\s/g, "");
  let bits = 0;
  let value = 0;
  const bytes = [];
  for (const ch of clean) {
    const idx = B32.indexOf(ch);
    if (idx === -1) throw new Error("Not a valid authenticator secret.");
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

// A fresh random secret (160 bits, the usual size), as base32 text.
export function generateSecret() {
  return base32Encode(crypto.randomBytes(20));
}

// One code for a given counter (HOTP, RFC 4226).
function hotp(secretBuf, counter) {
  const buf = Buffer.alloc(8);
  // 64-bit big-endian counter (high word first)
  buf.writeUInt32BE(Math.floor(counter / 2 ** 32), 0);
  buf.writeUInt32BE(counter >>> 0, 4);
  const hmac = crypto.createHmac("sha1", secretBuf).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const bin =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(bin % 10 ** DIGITS).padStart(DIGITS, "0");
}

// The code for a base32 secret at a moment (defaults to now).
export function totp(secretBase32, atMs = Date.now()) {
  const counter = Math.floor(atMs / 1000 / STEP);
  return hotp(base32Decode(secretBase32), counter);
}

// Is `code` valid for this secret? Allows a one-step drift either way, so a
// slightly fast or slow phone clock still works. Constant-time compare.
export function verifyTotp(secretBase32, code, { window = 1, atMs = Date.now() } = {}) {
  const given = String(code ?? "").replace(/\D/g, "");
  if (given.length !== DIGITS) return false;
  const secretBuf = base32Decode(secretBase32);
  const counter = Math.floor(atMs / 1000 / STEP);
  for (let i = -window; i <= window; i++) {
    const expected = hotp(secretBuf, counter + i);
    if (
      given.length === expected.length &&
      crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected))
    )
      return true;
  }
  return false;
}

// The otpauth:// URI an authenticator app reads from a QR code.
export function otpauthUri(secretBase32, { account, issuer }) {
  const label = encodeURIComponent(`${issuer}:${account}`);
  const params = new URLSearchParams({
    secret: secretBase32,
    issuer,
    algorithm: "SHA1",
    digits: String(DIGITS),
    period: String(STEP),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

// ---------- Recovery codes (used if the phone is lost) ----------

// Ten one-time codes like "abcd-efgh". Returned once in plain text; only
// their hashes are stored (hashRecoveryCode), so the database never holds the
// usable codes.
export function generateRecoveryCodes(count = 10) {
  const codes = [];
  for (let i = 0; i < count; i++) {
    const raw = crypto.randomBytes(5).toString("hex"); // 10 hex chars
    codes.push(`${raw.slice(0, 5)}-${raw.slice(5)}`);
  }
  return codes;
}

export const normalizeRecoveryCode = (code) =>
  String(code ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

export function hashRecoveryCode(code) {
  return crypto
    .createHash("sha256")
    .update(normalizeRecoveryCode(code))
    .digest("hex");
}
