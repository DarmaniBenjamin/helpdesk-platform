import { useEffect, useState } from "react";
import QRCode from "qrcode";
import {
  ShieldCheck,
  CircleCheck,
  TriangleAlert,
  Copy,
  Check,
} from "lucide-react";
import Card from "./Card";
import { primaryButton, secondaryButton, inputClass } from "./formStyles";
import useData from "../useData";

// "Two-factor authentication" on the profile page: turn an authenticator-app
// code on or off for your own sign-in. The server (twoFactor.js) makes the
// secret; this only shows the QR and passes codes back.
export default function TwoFactorCard() {
  const { me, setup2fa, enable2fa, disable2fa } = useData();
  // Track it locally so the card updates the moment it changes, without a
  // re-login (the signed-in `me` only refreshes on next sign-in).
  const [enabled, setEnabled] = useState(Boolean(me.totpEnabled));
  // "idle" | "setup" (scanning + code) | "codes" (recovery codes) | "disable"
  const [step, setStep] = useState("idle");
  const [secret, setSecret] = useState("");
  const [qr, setQr] = useState("");
  const [code, setCode] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  // Draw the QR for the otpauth link whenever a new setup starts
  useEffect(() => {
    if (!secret || step !== "setup") return;
    QRCode.toDataURL(secret.uri, { margin: 1, width: 220 }).then(setQr);
  }, [secret, step]);

  function reset() {
    setStep("idle");
    setSecret("");
    setQr("");
    setCode("");
    setError("");
    setBusy(false);
  }

  async function beginSetup() {
    setBusy(true);
    setError("");
    try {
      const { secret: s, otpauthUri } = await setup2fa();
      setSecret({ text: s, uri: otpauthUri });
      setCode("");
      setStep("setup");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function confirmSetup(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const { recoveryCodes: rc } = await enable2fa(code.trim());
      setRecoveryCodes(rc);
      setEnabled(true);
      setStep("codes");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function confirmDisable(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await disable2fa(code.trim());
      setEnabled(false);
      reset();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  function copyRecovery() {
    navigator.clipboard?.writeText(recoveryCodes.join("\n")).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  }

  // Just-set-up: show the recovery codes once
  if (step === "codes") {
    return (
      <Card title="Two-factor authentication">
        <div className="flex flex-col gap-4">
          <p className="flex items-start gap-2 rounded-lg bg-brand/10 p-3 text-sm text-brand">
            <CircleCheck className="mt-0.5 h-4 w-4 shrink-0" />
            Two-factor is on. Save these recovery codes somewhere safe — each
            works once if you ever lose your phone. You won't see them again.
          </p>
          <ul className="grid grid-cols-2 gap-x-6 gap-y-1 rounded-lg border border-line bg-canvas p-4 font-mono text-sm">
            {recoveryCodes.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
          <div className="grid gap-2 sm:flex sm:justify-end">
            <button
              type="button"
              onClick={copyRecovery}
              className={secondaryButton}
            >
              {copied ? (
                <>
                  <Check className="h-4 w-4" /> Copied
                </>
              ) : (
                <>
                  <Copy className="h-4 w-4" /> Copy codes
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setRecoveryCodes([]);
                reset();
              }}
              className={`${primaryButton} order-first sm:order-last`}
            >
              Done
            </button>
          </div>
        </div>
      </Card>
    );
  }

  // Setting up: scan the QR, enter a code
  if (step === "setup") {
    return (
      <Card title="Two-factor authentication">
        <form onSubmit={confirmSetup} className="flex flex-col gap-4">
          <p className="text-sm text-muted">
            Scan this with an authenticator app (Google Authenticator, Authy,
            1Password…), then enter the 6-digit code it shows.
          </p>
          <div className="flex flex-col items-center gap-3 rounded-lg border border-line bg-white p-4">
            {qr ? (
              <img src={qr} alt="QR code for two-factor setup" width={200} height={200} />
            ) : (
              <div className="h-[200px] w-[200px] animate-pulse rounded bg-line/40" />
            )}
            <p className="text-center text-xs text-muted">
              Can't scan? Enter this key by hand:
              <br />
              <span className="font-mono break-all">{secret.text}</span>
            </p>
          </div>
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            6-digit code
            <input
              required
              autoFocus
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => {
                setCode(e.target.value);
                setError("");
              }}
              placeholder="123456"
              className={`${inputClass} text-center text-lg tracking-widest`}
            />
          </label>
          {error && (
            <p
              role="alert"
              className="flex items-start gap-2 rounded-lg bg-red-50 p-3 text-sm text-red-600"
            >
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
              {error}
            </p>
          )}
          <div className="grid gap-2 border-t border-line pt-4 sm:flex sm:justify-end">
            <button type="button" onClick={reset} className={secondaryButton}>
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy || code.trim().length < 6}
              className={`${primaryButton} order-first disabled:cursor-not-allowed disabled:opacity-50 sm:order-last`}
            >
              {busy ? "Turning on…" : "Turn on two-factor"}
            </button>
          </div>
        </form>
      </Card>
    );
  }

  // Turning off: needs a current code
  if (step === "disable") {
    return (
      <Card title="Two-factor authentication">
        <form onSubmit={confirmDisable} className="flex flex-col gap-4">
          <p className="text-sm text-muted">
            Enter a current code from your authenticator app (or a recovery
            code) to turn two-factor off.
          </p>
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            Code
            <input
              required
              autoFocus
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => {
                setCode(e.target.value);
                setError("");
              }}
              placeholder="123456"
              className={`${inputClass} text-center text-lg tracking-widest`}
            />
          </label>
          {error && (
            <p
              role="alert"
              className="flex items-start gap-2 rounded-lg bg-red-50 p-3 text-sm text-red-600"
            >
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
              {error}
            </p>
          )}
          <div className="grid gap-2 border-t border-line pt-4 sm:flex sm:justify-end">
            <button type="button" onClick={reset} className={secondaryButton}>
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy || !code.trim()}
              className={`${primaryButton} order-first disabled:cursor-not-allowed disabled:opacity-50 sm:order-last`}
            >
              {busy ? "Turning off…" : "Turn off two-factor"}
            </button>
          </div>
        </form>
      </Card>
    );
  }

  // Idle: on/off summary + the button
  return (
    <Card title="Two-factor authentication">
      <div className="grid gap-4 sm:flex sm:items-center">
        <span
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${
            enabled ? "bg-brand/10 text-brand" : "bg-line/40 text-muted"
          }`}
        >
          <ShieldCheck className="h-5 w-5" />
        </span>
        <div className="sm:flex-1">
          {enabled ? (
            <p className="flex items-center gap-1.5 text-sm text-brand">
              <CircleCheck className="h-4 w-4 shrink-0" />
              On — you enter a code from your authenticator app when you sign in.
            </p>
          ) : (
            <p className="text-sm text-muted">
              Add a second step at sign-in: a code from an authenticator app, so
              a stolen password isn't enough on its own.
            </p>
          )}
        </div>
        {enabled ? (
          <button
            type="button"
            onClick={() => {
              setCode("");
              setError("");
              setStep("disable");
            }}
            className={`${secondaryButton} text-red-500 hover:border-red-200 hover:text-red-600`}
          >
            Turn off
          </button>
        ) : (
          <button
            type="button"
            onClick={beginSetup}
            disabled={busy}
            className={primaryButton}
          >
            {busy ? "Starting…" : "Set up"}
          </button>
        )}
      </div>
    </Card>
  );
}
