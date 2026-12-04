import { useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  CloudUpload,
  Link2,
  RotateCcw,
  TriangleAlert,
} from "lucide-react";
import Droplets from "./Droplets";
import useData from "../useData";
import {
  inputClass,
  labelClass,
  primaryButton,
  secondaryButton,
} from "./formStyles";
import { api } from "../api";

// Settings → Import from Freshdesk → "Run on the server".
// The import runs on the helpdesk server, not in this browser, so you can
// start it from your phone and close the page — it keeps going. Everything
// here is read from the server (server/src/freshdeskImport.js), so leaving
// and coming back (which reloads the page on iPhone) just shows where it's
// up to. There's a pause to check the agent/team matches before it saves.
// The API key is remembered (encrypted) for a couple of weeks, so you only
// enter it once.

const RUNNING = ["pulling", "importing"];

export default function ServerImport() {
  const { team, departments } = useData();
  const [job, setJob] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [domain, setDomain] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [anotherKey, setAnotherKey] = useState(false); // type a new key anyway
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  // Only the changes made to the matches during review; the value shown is
  // the server's suggestion unless it's been changed here.
  const [peopleEdits, setPeopleEdits] = useState({});
  const [teamsEdits, setTeamsEdits] = useState({});
  const personFor = (key) => peopleEdits[key] ?? job?.people?.[key] ?? "";
  const deptFor = (key) => teamsEdits[key] ?? job?.teams?.[key] ?? "";

  // Keep the latest status; poll while the page is open
  const timer = useRef(null);
  async function refresh() {
    try {
      const j = await api("/import/freshdesk/status");
      setJob(j);
      setLoaded(true);
      return j;
    } catch {
      setLoaded(true);
      return null;
    }
  }
  useEffect(() => {
    let on = true;
    const tick = () =>
      api("/import/freshdesk/status")
        .then((j) => on && (setJob(j), setLoaded(true)))
        .catch(() => on && setLoaded(true));
    tick();
    timer.current = setInterval(tick, 2500);
    return () => {
      on = false;
      clearInterval(timer.current);
    };
  }, []);

  const staff = (team ?? []).filter(
    (m) => m.role !== "customer" && m.status === "active",
  );
  const connection = job?.connection ?? null;

  // Start: with the saved key (send nothing), or with a freshly typed one.
  async function start(useSaved) {
    setBusy("start");
    setError("");
    try {
      setPeopleEdits({});
      setTeamsEdits({});
      const body = useSaved
        ? {}
        : { domain: domain.trim(), apiKey: apiKey.trim() };
      await api("/import/freshdesk/start", { method: "POST", body });
      setApiKey("");
      setAnotherKey(false);
      await refresh();
    } catch (err) {
      setError(err.message);
    }
    setBusy("");
  }

  async function resume() {
    setBusy("resume");
    setError("");
    try {
      await api("/import/freshdesk/resume", { method: "POST" });
      await refresh();
    } catch (err) {
      setError(err.message);
    }
    setBusy("");
  }

  async function confirm() {
    setBusy("confirm");
    setError("");
    try {
      const people = { ...(job.people ?? {}), ...peopleEdits };
      const teams = { ...(job.teams ?? {}), ...teamsEdits };
      await api("/import/freshdesk/confirm", {
        method: "POST",
        body: { people, teams },
      });
      await refresh();
    } catch (err) {
      setError(err.message);
    }
    setBusy("");
  }

  async function stop() {
    setBusy("stop");
    setError("");
    try {
      await api("/import/freshdesk/cancel", { method: "POST" });
      await refresh();
    } catch (err) {
      setError(err.message);
    }
    setBusy("");
  }

  async function disconnect() {
    setBusy("disconnect");
    setError("");
    try {
      await api("/import/freshdesk/disconnect", { method: "POST" });
      await refresh();
    } catch (err) {
      setError(err.message);
    }
    setBusy("");
  }

  const status = job?.status ?? "idle";
  const running = RUNNING.includes(status);
  // A pull/import that's been quiet too long (the server likely restarted).
  const stuck = running && job?.stale;

  return (
    <div className="flex flex-col gap-5 rounded-xl border border-line bg-white p-4 sm:p-6">
      <div>
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <CloudUpload className="h-5 w-5 text-brand" />
          Run the import on the server
        </h2>
        <p className="mt-1 text-sm text-muted">
          The import runs on the helpdesk itself, so you can start it here and
          close the page — it keeps going. Come back any time to check on it.
        </p>
      </div>

      {error && (
        <p className="flex items-start gap-2 rounded-lg bg-red-50 p-3 text-sm text-red-600">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
          {error}
        </p>
      )}

      {!loaded && (
        <p className="flex items-center gap-2 text-sm text-muted">
          <Droplets className="h-4 w-4" />
          Loading…
        </p>
      )}

      {/* Stopped mid-run: offer to pick it back up (uses the saved key) */}
      {stuck && (
        <div className="flex flex-col gap-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
          <p className="flex items-start gap-2">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
            This stopped before it finished (the server may have restarted).
            You can pick it up where it left off.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <button
              type="button"
              onClick={resume}
              disabled={busy === "resume"}
              className={`${primaryButton} disabled:cursor-not-allowed disabled:opacity-50`}
            >
              {busy === "resume" ? "Resuming…" : "Resume"}
            </button>
            <button
              type="button"
              onClick={stop}
              disabled={busy === "stop"}
              className={secondaryButton}
            >
              Stop
            </button>
          </div>
        </div>
      )}

      {/* Connect + start (shown when nothing is running or waiting) */}
      {loaded && !running && status !== "review" && (
        <div className="flex flex-col gap-4">
          {status === "done" && job?.result && (
            <ImportResult result={job.result} />
          )}
          {(status === "failed" || status === "cancelled") && (
            <p className="text-sm text-muted">
              {status === "failed"
                ? `The last run didn't finish: ${job?.error ?? "unknown error"}`
                : "The last run was stopped."}
            </p>
          )}

          {/* Saved key: start again without re-typing it */}
          {connection && !anotherKey ? (
            <div className="flex flex-col gap-4">
              <p className="flex items-start gap-2 rounded-lg bg-brand/5 p-3 text-sm">
                <Link2 className="mt-0.5 h-4 w-4 shrink-0 text-brand" />
                <span>
                  Connected to{" "}
                  <span className="font-medium">
                    {connection.domain}.freshdesk.com
                  </span>
                  . Your key is saved{expiryText(connection.expiresAt)}, so you
                  don't need to enter it again.
                </span>
              </p>
              <div className="flex flex-col gap-2 sm:flex-row">
                <button
                  type="button"
                  onClick={() => start(true)}
                  disabled={busy === "start"}
                  className={`${primaryButton} disabled:cursor-not-allowed disabled:opacity-50`}
                >
                  {busy === "start"
                    ? "Starting…"
                    : "Start import on the server"}
                </button>
                <button
                  type="button"
                  onClick={() => setAnotherKey(true)}
                  className={secondaryButton}
                >
                  Use a different key
                </button>
                <button
                  type="button"
                  onClick={disconnect}
                  disabled={busy === "disconnect"}
                  className={`${secondaryButton} text-red-600 hover:border-red-200 hover:text-red-600`}
                >
                  {busy === "disconnect" ? "Forgetting…" : "Forget key"}
                </button>
              </div>
            </div>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                start(false);
              }}
              className="flex flex-col gap-4"
            >
              <label className={labelClass}>
                Freshdesk address
                <input
                  value={domain}
                  onChange={(e) => setDomain(e.target.value)}
                  placeholder="yourcompany (the bit before .freshdesk.com)"
                  autoComplete="off"
                  spellCheck={false}
                  className={inputClass}
                />
              </label>
              <label className={labelClass}>
                API key (an Administrator's)
                <input
                  type="password"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder="From your Freshdesk profile settings"
                  autoComplete="off"
                  className={`${inputClass} font-mono`}
                />
                <span className="text-xs font-normal text-muted">
                  Saved securely on the server for about two weeks, so you only
                  enter it once.
                </span>
              </label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <button
                  type="submit"
                  disabled={
                    busy === "start" || !domain.trim() || !apiKey.trim()
                  }
                  className={`${primaryButton} disabled:cursor-not-allowed disabled:opacity-50`}
                >
                  {busy === "start"
                    ? "Starting…"
                    : "Start import on the server"}
                </button>
                {connection && (
                  <button
                    type="button"
                    onClick={() => {
                      setAnotherKey(false);
                      setApiKey("");
                    }}
                    className={secondaryButton}
                  >
                    Use the saved key instead
                  </button>
                )}
              </div>
            </form>
          )}
        </div>
      )}

      {/* Running: pulling or importing (hide this block's chrome if stuck) */}
      {running && !stuck && (
        <div className="flex flex-col gap-4">
          <p className="flex items-center gap-2 text-sm">
            <Droplets className="h-4 w-4" />
            <span className="font-medium">
              {status === "pulling"
                ? "Reading from Freshdesk…"
                : "Importing into the helpdesk…"}
            </span>
          </p>
          <p className="text-sm text-muted">
            {job?.progress?.message ?? "Working…"}
          </p>
          <p className="text-xs text-muted">
            You can close this page — it keeps running. Come back to check on it.
          </p>
          <div className="flex">
            <button
              type="button"
              onClick={stop}
              disabled={busy === "stop"}
              className={`${secondaryButton} text-red-600 hover:border-red-200 hover:text-red-600`}
            >
              {busy === "stop" ? "Stopping…" : "Stop"}
            </button>
          </div>
        </div>
      )}

      {/* Review: check the agent/team matches before it saves */}
      {status === "review" && (
        <div className="flex flex-col gap-5">
          <div className="rounded-lg bg-brand/5 p-3 text-sm">
            Pulled{" "}
            <span className="font-medium">{job.pulled?.tickets ?? 0}</span>{" "}
            tickets. Check each Freshdesk agent is going to the right person,
            then import.
          </div>

          <div className="flex flex-col gap-3">
            <p className="text-sm font-medium">Agents → your team</p>
            {(job.agents ?? []).map((a) => (
              <div
                key={a.key}
                className="flex flex-col gap-1.5 border-b border-line pb-3 last:border-0 sm:flex-row sm:items-center sm:justify-between sm:gap-3"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">
                    {a.name || a.email || `Agent ${a.key}`}
                  </p>
                  <p className="truncate text-xs text-muted">
                    {a.tickets} ticket{a.tickets === 1 ? "" : "s"}
                    {a.email ? ` · ${a.email}` : ""}
                  </p>
                </div>
                <select
                  value={personFor(a.key)}
                  onChange={(e) =>
                    setPeopleEdits((p) => ({ ...p, [a.key]: e.target.value }))
                  }
                  className={`${inputClass} cursor-pointer sm:w-64`}
                >
                  <option value="">Nobody (comes in unassigned)</option>
                  {staff.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name || m.email}
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </div>

          {(job.groups ?? []).length > 0 && (
            <div className="flex flex-col gap-3">
              <p className="text-sm font-medium">Teams → your departments</p>
              {job.groups.map((g) => (
                <div
                  key={g.key}
                  className="flex flex-col gap-1.5 border-b border-line pb-3 last:border-0 sm:flex-row sm:items-center sm:justify-between sm:gap-3"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">
                      {g.name || `Team ${g.key}`}
                    </p>
                    <p className="truncate text-xs text-muted">
                      {g.tickets} ticket{g.tickets === 1 ? "" : "s"}
                    </p>
                  </div>
                  <select
                    value={deptFor(g.key)}
                    onChange={(e) =>
                      setTeamsEdits((t) => ({ ...t, [g.key]: e.target.value }))
                    }
                    className={`${inputClass} cursor-pointer sm:w-64`}
                  >
                    <option value="">No team</option>
                    {(departments ?? []).map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          )}

          <div className="flex flex-col gap-2 sm:flex-row">
            <button
              type="button"
              onClick={confirm}
              disabled={busy === "confirm"}
              className={`${primaryButton} disabled:cursor-not-allowed disabled:opacity-50`}
            >
              {busy === "confirm" ? "Starting…" : "Confirm & import"}
            </button>
            <button
              type="button"
              onClick={stop}
              disabled={busy === "stop"}
              className={`${secondaryButton} text-red-600 hover:border-red-200 hover:text-red-600`}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// " until 15 Dec" — or "" if we don't have a sensible date
function expiryText(ms) {
  if (!ms || ms < Date.now()) return "";
  try {
    return ` until ${new Date(ms).toLocaleDateString(undefined, {
      day: "numeric",
      month: "short",
    })}`;
  } catch {
    return "";
  }
}

function ImportResult({ result }) {
  const line = (label, r) =>
    r ? (
      <li>
        <span className="font-medium">{label}:</span> {r.added ?? 0} added
        {r.updated ? `, ${r.updated} updated` : ""}
        {r.skipped ? `, ${r.skipped} skipped` : ""}
      </li>
    ) : null;
  return (
    <div className="flex flex-col gap-2 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">
      <p className="flex items-center gap-2 font-medium">
        <CheckCircle2 className="h-4 w-4" />
        Last import finished
      </p>
      <ul className="ml-1 flex flex-col gap-0.5">
        {line("Customers", result.customers)}
        {line("Tickets", result.tickets)}
        {line("Reminders", result.reminders)}
        {result.files?.added ? (
          <li>
            <span className="font-medium">Attachments:</span>{" "}
            {result.files.added} added
          </li>
        ) : null}
      </ul>
      {result.problems?.length > 0 && (
        <p className="flex items-start gap-1.5 text-xs text-amber-700">
          <RotateCcw className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          {result.problems.length} item(s) were skipped — start again to retry.
        </p>
      )}
    </div>
  );
}
