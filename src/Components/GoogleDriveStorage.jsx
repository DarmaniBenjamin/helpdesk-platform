import { useCallback, useEffect, useState } from "react";
import {
  CircleCheck,
  Cloud,
  HardDrive,
  TriangleAlert,
  Upload,
} from "lucide-react";
import Card from "./Card";
import { inputClass, labelClass, primaryButton, secondaryButton } from "./formStyles";
import { api } from "../api";

// Settings → File Storage. Point Uplink at a Google Drive folder so
// attachments live there instead of on this server's disk, then move the
// files already here over. All four values and the migration are done
// from this screen — nothing is edited on the server by hand.
export default function GoogleDriveStorage() {
  const [status, setStatus] = useState(null);
  const [form, setForm] = useState({
    clientId: "",
    clientSecret: "",
    refreshToken: "",
    folderId: "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [tested, setTested] = useState(null); // { folderName } or { error }
  const [job, setJob] = useState(null); // background move: status from the server

  const applyStatus = useCallback((s) => {
    setStatus(s);
    setForm((f) => ({
      ...f,
      clientId: s.clientId || "",
      folderId: s.folderId || "",
    }));
  }, []);

  const load = useCallback(
    () => api("/drive").then(applyStatus),
    [applyStatus],
  );

  // First load, when the tab opens
  useEffect(() => {
    api("/drive")
      .then(applyStatus)
      .catch((e) => setError(e.message));
  }, [applyStatus]);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  // Save the four values. Blank secret/token fields keep the saved ones.
  async function saveConfig(extra = {}) {
    setBusy(true);
    setError("");
    setTested(null);
    try {
      const s = await api("/drive", { method: "POST", body: { ...form, ...extra } });
      setStatus(s);
      // Clear the secret fields once saved; keep showing the non-secret ones
      setForm((f) => ({
        ...f,
        clientSecret: "",
        refreshToken: "",
        clientId: s.clientId || "",
        folderId: s.folderId || "",
      }));
      return s;
    } catch (e) {
      setError(e.message);
      throw e;
    } finally {
      setBusy(false);
    }
  }

  async function test() {
    setBusy(true);
    setError("");
    setTested(null);
    try {
      await api("/drive", { method: "POST", body: form });
      const r = await api("/drive/test", { method: "POST" });
      setTested({ folderName: r.folderName });
      await load();
      setForm((f) => ({ ...f, clientSecret: "", refreshToken: "" }));
    } catch (e) {
      setTested({ error: e.message });
    } finally {
      setBusy(false);
    }
  }

  // The move runs on the server. Start it, then poll its status — so
  // closing or refreshing this page doesn't stop it.
  async function startMove() {
    setError("");
    try {
      const s = await api("/drive/migrate/start", { method: "POST" });
      setJob(s);
    } catch (e) {
      setError(e.message);
    }
  }

  async function stopMove() {
    try {
      const s = await api("/drive/migrate/stop", { method: "POST" });
      setJob(s);
    } catch (e) {
      setError(e.message);
    }
  }

  // Pick up an already-running job when the page opens, and poll while one
  // is running (updating the on-server count as it drops).
  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const s = await api("/drive/migrate/status");
        if (!alive) return;
        setJob(s);
        setStatus((prev) =>
          prev ? { ...prev, onServer: s.remaining ?? prev.onServer } : prev,
        );
      } catch {
        /* ignore a dropped poll */
      }
    };
    tick();
    const timer = setInterval(() => {
      if (job?.running) tick();
    }, 2500);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [job?.running]);

  if (!status)
    return <p className="text-sm text-muted">Loading…</p>;

  return (
    <div className="flex flex-col gap-4">
      <Card
        title="Google Drive storage"
        action={<Cloud className="h-5 w-5 text-muted" />}
      >
        <p className="-mt-2 mb-4 text-sm text-muted">
          Store ticket attachments in a Google Drive folder instead of on this
          server, so the disk stays small. Set it up once with the four values
          from Google, then move the files already here over.
        </p>

        {/* Where things stand */}
        {status.configured ? (
          status.enabled ? (
            <p className="mb-4 flex items-center gap-2 rounded-lg bg-brand/10 px-3 py-2.5 text-sm text-brand">
              <CircleCheck className="h-4 w-4 shrink-0" />
              Connected — new attachments go to Google Drive.
            </p>
          ) : (
            <p className="mb-4 flex items-center gap-2 rounded-lg bg-amber-50 px-3 py-2.5 text-sm text-amber-800">
              <TriangleAlert className="h-4 w-4 shrink-0" />
              Set up but turned off — new attachments are still saved on this
              server.
            </p>
          )
        ) : null}

        <div className="grid gap-3 sm:grid-cols-2">
          <label className={labelClass}>
            Client ID
            <input
              className={inputClass}
              value={form.clientId}
              onChange={set("clientId")}
              placeholder="…apps.googleusercontent.com"
              autoComplete="off"
            />
          </label>
          <label className={labelClass}>
            Folder ID
            <input
              className={inputClass}
              value={form.folderId}
              onChange={set("folderId")}
              placeholder="from the folder's web address"
              autoComplete="off"
            />
          </label>
          <label className={labelClass}>
            Client secret
            <input
              className={inputClass}
              type="password"
              value={form.clientSecret}
              onChange={set("clientSecret")}
              placeholder={status.hasSecret ? "•••••••• (saved)" : "paste it"}
              autoComplete="new-password"
            />
          </label>
          <label className={labelClass}>
            Refresh token
            <input
              className={inputClass}
              type="password"
              value={form.refreshToken}
              onChange={set("refreshToken")}
              placeholder={
                status.hasRefreshToken ? "•••••••• (saved)" : "paste it"
              }
              autoComplete="new-password"
            />
          </label>
        </div>
        <p className="mt-2 text-xs text-muted">
          The client secret and refresh token are encrypted before they're
          saved, and never shown again.
        </p>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            type="button"
            className={primaryButton}
            disabled={busy}
            onClick={() => saveConfig()}
          >
            Save
          </button>
          <button
            type="button"
            className={secondaryButton}
            disabled={busy}
            onClick={test}
          >
            Test connection
          </button>
          {status.configured && (
            <button
              type="button"
              className="cursor-pointer text-sm text-muted underline-offset-2 hover:text-ink hover:underline"
              disabled={busy}
              onClick={() => saveConfig({ enabled: !status.enabled })}
            >
              {status.enabled ? "Turn off Drive storage" : "Turn on Drive storage"}
            </button>
          )}
        </div>

        {tested?.folderName && (
          <p className="mt-3 flex items-center gap-2 text-sm text-brand">
            <CircleCheck className="h-4 w-4 shrink-0" />
            Connected to the folder “{tested.folderName}”.
          </p>
        )}
        {tested?.error && (
          <p className="mt-3 flex items-start gap-2 text-sm text-red-600">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
            {tested.error}
          </p>
        )}
        {error && (
          <p className="mt-3 flex items-start gap-2 text-sm text-red-600">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
            {error}
          </p>
        )}
      </Card>

      {/* Move the files already on the server */}
      <Card
        title="Move existing files to Drive"
        action={<HardDrive className="h-5 w-5 text-muted" />}
      >
        {status.onServer > 0 ? (
          <p className="-mt-2 mb-4 text-sm text-muted">
            {status.onServer.toLocaleString()} file
            {status.onServer === 1 ? "" : "s"} are still on this server. Moving
            them to Drive uploads each one and removes it from the disk. It's
            safe to stop and run again — already-moved files are skipped.
          </p>
        ) : (
          <p className="-mt-2 mb-4 flex items-center gap-2 text-sm text-brand">
            <CircleCheck className="h-4 w-4 shrink-0" />
            No files left on the server — everything is on Drive.
          </p>
        )}

        {/* While the server job runs, show live progress and a Stop button */}
        {job?.running ? (
          <div className="flex flex-col gap-2">
            <p className="flex items-center gap-2 text-sm text-ink">
              <Upload className="h-4 w-4 shrink-0 animate-pulse" />
              Moving files to Drive… {job.moved.toLocaleString()} moved
              {typeof job.remaining === "number"
                ? `, ${job.remaining.toLocaleString()} to go`
                : ""}
              .
            </p>
            <p className="text-xs text-muted">
              This runs on the server — you can close this page and it keeps
              going. Come back any time to check.
            </p>
            <button
              type="button"
              className={`${secondaryButton} self-start`}
              onClick={stopMove}
            >
              Stop
            </button>
          </div>
        ) : (
          status.onServer > 0 && (
            <>
              <button
                type="button"
                className={primaryButton}
                disabled={!status.enabled}
                onClick={startMove}
              >
                <Upload className="h-4 w-4" />
                Move {status.onServer.toLocaleString()} files to Drive
              </button>
              {!status.enabled && (
                <p className="mt-2 text-xs text-muted">
                  Turn on Drive storage above first.
                </p>
              )}
            </>
          )
        )}

        {/* Result of the last run (when it has stopped) */}
        {job && !job.running && job.started && (
          <div className="mt-3 text-sm">
            <p className="flex items-center gap-2 text-brand">
              <CircleCheck className="h-4 w-4 shrink-0" />
              {job.moved.toLocaleString()} moved to Drive
              {job.missing ? `, ${job.missing} empty records cleared` : ""}
              {job.failed ? `, ${job.failed} couldn't be moved` : ""}.
            </p>
            {job.error && (
              <p className="mt-1 flex items-start gap-2 text-amber-700">
                <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                {job.error}
              </p>
            )}
            {job.problems?.length > 0 && (
              <ul className="mt-2 flex list-disc flex-col gap-1 pl-5 text-xs text-muted">
                {job.problems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}
