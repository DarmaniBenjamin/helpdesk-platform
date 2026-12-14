import { useEffect, useRef, useState } from "react";
import {
  CircleCheck,
  CloudDownload,
  Eye,
  EyeOff,
  History,
  Link2,
  RefreshCw,
  TriangleAlert,
} from "lucide-react";
import Card from "./Card";
import {
  inputClass,
  labelClass,
  primaryButton,
  secondaryButton,
} from "./formStyles";
import { testConnection, fetchEverything } from "./freshdeskApi";
import {
  clearDownload,
  downloadInfo,
  downloadKey,
  downloadStore,
} from "./freshdeskStore";
import useData from "../useData";

// How much to get. Start with one ticket to check everything comes over
// the way you want, then get the rest.
const AMOUNTS = [
  { id: "1", label: "Just the newest ticket (a test)", max: 1 },
  { id: "50", label: "The newest 50 tickets", max: 50 },
  { id: "500", label: "The newest 500 tickets", max: 500 },
  { id: "all", label: "Everything", max: Infinity },
];

// Connect with the address + API key, then pull the data.
// `onFetched(data, label)` gets { tickets, contacts, companies }.
export default function FreshdeskConnect({ onFetched }) {
  const { settings, updateSettings, tickets } = useData();
  const domain = settings.freshdesk.domain;

  // The key only lives here while the page is open. It's never saved.
  const [apiKey, setApiKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [account, setAccount] = useState(null); // who the key belongs to
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const [amount, setAmount] = useState("1");
  const [withConversations, setWithConversations] = useState(true);
  const [progress, setProgress] = useState(null);
  const [notice, setNotice] = useState("");
  const cancelRef = useRef(null);

  const connection = { domain, apiKey: apiKey.trim() };
  const max = AMOUNTS.find((a) => a.id === amount).max;

  // A download of this same choice kept in this browser (freshdeskStore.js):
  // one that stopped part-way carries on from where it got to
  const key = downloadKey(domain, max, withConversations);
  const [saved, setSaved] = useState(null);
  const [savedChecks, setSavedChecks] = useState(0);
  useEffect(() => {
    if (!account) return undefined;
    let current = true;
    downloadInfo(key).then((info) => current && setSaved(info));
    return () => {
      current = false;
    };
  }, [account, key, savedChecks]);
  const recheckSaved = () => setSavedChecks((n) => n + 1);

  async function connect(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      setAccount(await testConnection(connection));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function disconnect() {
    setAccount(null);
    setApiKey("");
    setError("");
  }

  // onlyChanged: just the tickets that are new, or changed in Freshdesk
  // after they were last changed here
  async function fetchData(onlyChanged = false) {
    const controller = new AbortController();
    cancelRef.current = controller;
    setError("");
    setNotice("");
    setProgress({ message: "Starting…" });
    try {
      const data = await fetchEverything(connection, {
        maxTickets: max,
        withConversations,
        signal: controller.signal,
        onProgress: setProgress,
        store: downloadStore(key),
        known: onlyChanged
          ? new Map(
              tickets.map((t) => [
                t.id,
                { createdAt: t.createdAt, updatedAt: t.updatedAt },
              ]),
            )
          : undefined,
      });
      if (onlyChanged && data.tickets.length === 0)
        setNotice(
          "Nothing new or changed in Freshdesk: everything here is up to date.",
        );
      // Pass the live connection up too, so the import can refresh each
      // file's short-lived Freshdesk link right before downloading it.
      else onFetched(data, `${domain}.freshdesk.com`, connection);
    } catch (err) {
      if (err.name !== "AbortError")
        setError(
          `${err.message} What was downloaded so far is kept: press the button again to carry on from there.`,
        );
    } finally {
      setProgress(null);
      cancelRef.current = null;
      recheckSaved();
    }
  }

  async function startOver() {
    await clearDownload(key);
    recheckSaved();
  }

  const when = (time) => new Date(time).toLocaleString();

  return (
    <Card title="Connect to Freshdesk">
      <form onSubmit={connect} className="-mt-2 flex flex-col gap-4">
        <p className="text-sm text-muted">
          Reads your tickets, contacts and companies. Nothing in Freshdesk is
          changed.
        </p>

        <div className="grid gap-4 sm:grid-cols-2">
          <label className={labelClass}>
            Freshdesk address
            <div className="flex items-center rounded-lg border border-line bg-white focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/20">
              <input
                required
                disabled={Boolean(account)}
                value={domain}
                onChange={(e) =>
                  updateSettings("freshdesk", {
                    domain: e.target.value.trim().toLowerCase(),
                  })
                }
                placeholder="yourcompany"
                autoComplete="off"
                className="h-11 w-full min-w-0 rounded-l-lg bg-transparent px-3 text-base placeholder:text-muted focus:outline-none disabled:text-muted sm:text-sm"
              />
              <span className="shrink-0 pr-3 text-sm font-normal text-muted">
                .freshdesk.com
              </span>
            </div>
          </label>

          <label className={labelClass}>
            API key
            <div className="relative">
              <input
                required
                disabled={Boolean(account)}
                type={showKey ? "text" : "password"}
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="Paste your API key"
                autoComplete="off"
                className={`${inputClass} pr-11 disabled:text-muted`}
              />
              <button
                type="button"
                aria-label={showKey ? "Hide key" : "Show key"}
                onClick={() => setShowKey((s) => !s)}
                className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-muted transition hover:bg-brand/10 hover:text-brand"
              >
                {showKey ? (
                  <EyeOff className="h-4 w-4" />
                ) : (
                  <Eye className="h-4 w-4" />
                )}
              </button>
            </div>
            <span className="text-xs font-normal text-muted">
              In Freshdesk: your profile picture → Profile settings → View API
              key. It isn't saved, so paste it again next time.
            </span>
          </label>
        </div>

        {!account ? (
          <div className="grid gap-2 sm:flex sm:items-center">
            <button
              type="submit"
              disabled={busy}
              className={`${primaryButton} flex items-center justify-center gap-2 disabled:cursor-wait disabled:opacity-60`}
            >
              <Link2 className="h-4 w-4" />
              {busy ? "Connecting…" : "Connect"}
            </button>
            <span className="text-center text-xs text-muted sm:text-left">
              Your API key is only used for this import. It's never saved.
            </span>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-3 rounded-lg bg-brand/10 px-3 py-2.5 text-sm">
              <CircleCheck className="h-4 w-4 shrink-0 text-brand" />
              <span className="min-w-0 flex-1 text-brand">
                Connected as <span className="font-medium">{account.name}</span>
                {account.email && ` (${account.email})`}
              </span>
              <button
                type="button"
                onClick={disconnect}
                disabled={Boolean(progress)}
                className="cursor-pointer text-sm text-muted underline-offset-2 hover:text-ink hover:underline disabled:cursor-default disabled:no-underline"
              >
                Disconnect
              </button>
            </div>

            {/* Whether this key can actually see every ticket. An admin key
                is scope 1 (all tickets); a plain agent's may be 2 (their
                group) or 3 (their own), which would import only a slice. */}
            {account.scope === 1 && (
              <p className="flex items-center gap-1.5 text-xs text-brand">
                <CircleCheck className="h-3.5 w-3.5 shrink-0" />
                Administrator key — full access to every ticket.
              </p>
            )}
            {(account.scope === 2 || account.scope === 3) && (
              <p className="flex items-start gap-1.5 rounded-lg bg-amber-50 p-2.5 text-xs text-amber-800">
                <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  This key can only see{" "}
                  {account.scope === 3 ? "its own" : "its group's"} tickets, so
                  an import would miss the rest. Use an{" "}
                  <span className="font-medium">administrator's</span> API key
                  for a complete import.
                </span>
              </p>
            )}

            {/* The quick way, once tickets have been imported */}
            {tickets.length > 0 && !progress && (
              <div className="flex flex-col gap-3 rounded-lg border border-brand/30 bg-brand/5 p-3 sm:flex-row sm:items-center">
                <p className="min-w-0 flex-1 text-sm">
                  <span className="block font-medium">
                    Get only what's new or changed
                  </span>
                  <span className="block text-xs text-muted">
                    Compares Freshdesk with the tickets here, then brings in new
                    tickets and ones changed in Freshdesk since they were last
                    changed here, with their notes and replies. A few minutes,
                    however many there are.
                  </span>
                </p>
                <button
                  type="button"
                  onClick={() => fetchData(true)}
                  className={`${primaryButton} flex shrink-0 items-center justify-center gap-2`}
                >
                  <RefreshCw className="h-4 w-4" />
                  Get what changed
                </button>
              </div>
            )}
            {notice && (
              <p className="flex items-start gap-2 text-sm text-brand">
                <CircleCheck className="mt-0.5 h-4 w-4 shrink-0" />
                {notice}
              </p>
            )}

            {/* What to get */}
            <div className="grid gap-4 sm:grid-cols-2">
              <label className={labelClass}>
                What to get
                <select
                  value={amount}
                  disabled={Boolean(progress)}
                  onChange={(e) => setAmount(e.target.value)}
                  className={`${inputClass} cursor-pointer`}
                >
                  {AMOUNTS.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex cursor-pointer items-start gap-3 self-end rounded-lg border border-line p-3">
                <input
                  type="checkbox"
                  checked={withConversations}
                  disabled={Boolean(progress)}
                  onChange={(e) => setWithConversations(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-brand"
                />
                <span>
                  <span className="block text-sm font-medium">
                    Include notes and replies
                  </span>
                  <span className="block text-xs text-muted">
                    One extra request per ticket, so it's slower
                  </span>
                </span>
              </label>
            </div>

            {amount === "all" && withConversations && (
              <p className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2.5 text-sm text-amber-700">
                <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                Freshdesk only allows a set number of requests a minute (50 on a
                trial, 200 to 700 on paid plans), so with thousands of tickets
                this takes a while: it shows how long. If it stops (the tab is
                closed, the connection drops), nothing is lost: come back and it
                carries on from where it got to.
              </p>
            )}

            {saved && !progress && (
              <div className="flex flex-col gap-2 rounded-lg border border-line bg-page px-3 py-2.5 text-sm sm:flex-row sm:items-center">
                <History className="h-4 w-4 shrink-0 text-muted" />
                <p className="min-w-0 flex-1">
                  {saved.finished
                    ? `A finished download from ${when(saved.finishedAt ?? saved.startedAt)} is kept in this browser: the button uses it again, without asking Freshdesk.`
                    : `A download from ${when(saved.startedAt)} stopped part-way${
                        saved.parts.includes("tickets")
                          ? " after the ticket list"
                          : ""
                      }${
                        saved.conversations
                          ? `, with notes and replies for ${saved.conversations.toLocaleString()} tickets`
                          : ""
                      }. The button carries on from there.`}
                </p>
                <button
                  type="button"
                  onClick={startOver}
                  className="shrink-0 cursor-pointer text-left text-sm text-muted underline-offset-2 hover:text-ink hover:underline"
                >
                  Start over
                </button>
              </div>
            )}

            {progress ? (
              <div className="flex flex-col gap-2">
                <div className="h-2 overflow-hidden rounded-full bg-page">
                  <div
                    className={`h-full rounded-full bg-brand transition-all ${
                      progress.total ? "" : "w-1/3 animate-pulse"
                    }`}
                    style={
                      progress.total
                        ? {
                            width: `${Math.round((progress.done / progress.total) * 100)}%`,
                          }
                        : undefined
                    }
                  />
                </div>
                <div className="flex items-center justify-between gap-3">
                  <p className="text-sm text-muted">{progress.message}</p>
                  <button
                    type="button"
                    onClick={() => cancelRef.current?.abort()}
                    className={secondaryButton}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <div className="grid sm:flex">
                <button
                  type="button"
                  onClick={() => fetchData()}
                  className={`${primaryButton} flex items-center justify-center gap-2`}
                >
                  <CloudDownload className="h-4 w-4" />
                  {saved?.finished
                    ? "Use the saved download"
                    : saved
                      ? "Carry on downloading"
                      : "Get data from Freshdesk"}
                </button>
              </div>
            )}
          </>
        )}

        {error && (
          <p className="flex items-start gap-2 text-sm text-red-500">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
            {error}
          </p>
        )}
      </form>
    </Card>
  );
}
