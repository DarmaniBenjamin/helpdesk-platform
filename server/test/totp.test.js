// The TOTP core (totp.js) checked against the official RFC 6238 test vectors,
// so a future change can't quietly break the codes authenticator apps make.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  base32Encode,
  base32Decode,
  totp,
  verifyTotp,
  generateSecret,
  otpauthUri,
  generateRecoveryCodes,
  hashRecoveryCode,
  normalizeRecoveryCode,
} from "../src/totp.js";

// RFC 6238 seed: ASCII "12345678901234567890"
const SEED = Buffer.from("12345678901234567890", "ascii");
const B32 = base32Encode(SEED);

test("base32 round-trips", () => {
  assert.equal(B32, "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
  assert.ok(base32Decode(B32).equals(SEED));
});

test("matches the RFC 6238 vectors (last 6 digits)", () => {
  const vectors = [
    [59, "287082"],
    [1111111109, "081804"],
    [1111111111, "050471"],
    [1234567890, "005924"],
    [2000000000, "279037"],
  ];
  for (const [seconds, expected] of vectors) {
    assert.equal(totp(B32, seconds * 1000), expected, `at t=${seconds}`);
  }
});

test("verify accepts the current code and a one-step drift, rejects more", () => {
  const now = Date.now();
  assert.equal(verifyTotp(B32, totp(B32, now), { atMs: now }), true);
  assert.equal(verifyTotp(B32, totp(B32, now + 30_000), { atMs: now }), true);
  assert.equal(verifyTotp(B32, totp(B32, now - 30_000), { atMs: now }), true);
  assert.equal(verifyTotp(B32, totp(B32, now + 90_000), { atMs: now }), false);
  assert.equal(verifyTotp(B32, "000000", { atMs: now }), false);
  assert.equal(verifyTotp(B32, "", { atMs: now }), false);
  assert.equal(verifyTotp(B32, "12345", { atMs: now }), false); // wrong length
});

test("a fresh secret is valid base32 and makes verifiable codes", () => {
  const secret = generateSecret();
  assert.match(secret, /^[A-Z2-7]+$/);
  assert.equal(verifyTotp(secret, totp(secret)), true);
});

test("otpauth URI carries the secret and issuer", () => {
  const uri = otpauthUri(B32, { account: "a@x.com", issuer: "Uplink" });
  assert.ok(uri.startsWith("otpauth://totp/"));
  assert.ok(uri.includes(`secret=${B32}`));
  assert.ok(uri.includes("issuer=Uplink"));
});

test("recovery codes: ten of them, hashing ignores case and dashes", () => {
  const codes = generateRecoveryCodes();
  assert.equal(codes.length, 10);
  assert.equal(new Set(codes).size, 10); // all different
  const c = codes[0];
  assert.equal(
    hashRecoveryCode(c),
    hashRecoveryCode(c.toUpperCase().replace("-", "")),
  );
  assert.equal(normalizeRecoveryCode("AB-cd12"), "abcd12");
});
