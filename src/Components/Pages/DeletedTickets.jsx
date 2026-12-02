import { useEffect, useState } from "react";
import { RotateCcw, Trash2, TriangleAlert } from "lucide-react";
import Droplets from "../Droplets";
import useData from "../../useData";
import { api } from "../../api";

// Deleted tickets (the trash): tickets an Admin deleted, kept for a week so
// they can be put back, then removed for good (server/src/tickets.js). Only
// Admins and the Super Admin get here.

const DAY = 24 * 60 * 60 * 1000;

function when(ms) {
  if (!ms) return "";
  return new Date(ms).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

// "in 5 days", "tomorrow", "today" — how long until it's gone for good
function untilPurge(purgeAt) {
  if (!purgeAt) return "";
  const days = Math.ceil((purgeAt - Date.now()) / DAY);
  if (days <= 0) return "being removed now";
  if (days === 1) return "removed for good tomorrow";
  return `removed for good in ${days} days`;
}

function Row({ row, onRestore }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function restore() {
    setBusy(true);
    setError("");
    try {
      await onRestore(row.id);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-line bg-white p-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="truncate font-medium">
          <span className="text-muted">#{row.id}</span> {row.subject}
        </p>
        <p className="truncate text-sm text-muted">
          {row.customer && <>{row.customer} · </>}
          deleted {when(row.deletedAt)}
          {row.deletedBy && <> by {row.deletedBy}</>}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-3">
        <span className="whitespace-nowrap text-xs text-amber-600">
          {untilPurge(row.purgeAt)}
        </span>
        <button
          type="button"
          onClick={restore}
          disabled={busy}
          className="flex items-center gap-1 whitespace-nowrap rounded-lg border border-line px-2.5 py-1 text-sm font-medium text-brand transition hover:bg-brand/5 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <RotateCcw className="h-4 w-4" />
          {busy ? "Restoring…" : "Restore"}
        </button>
      </div>
      {error && (
        <p className="basis-full text-xs text-red-600 sm:text-right">{error}</p>
      )}
    </div>
  );
}

export default function DeletedTickets() {
  const { restoreTicket } = useData();
  const [rows, setRows] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let on = true;
    api("/tickets/deleted")
      .then((d) => on && setRows(d))
      .catch((err) => on && setError(err.message));
    return () => {
      on = false;
    };
  }, []);

  async function onRestore(id) {
    await restoreTicket(id);
    setRows((list) => (list ? list.filter((r) => r.id !== id) : list));
  }

  return (
    <div className="flex flex-col gap-4 sm:gap-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-semibold sm:text-3xl">
          <Trash2 className="h-6 w-6 text-muted" />
          Deleted tickets
        </h1>
        <p className="mt-1 text-sm text-muted">
          Tickets deleted in the last week. Restore one to put it back exactly
          as it was. Anything left here is removed for good after 7 days.
        </p>
      </div>

      {error && (
        <p className="flex items-start gap-2 rounded-lg bg-red-50 p-3 text-sm text-red-600">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
          {error}
        </p>
      )}

      {!rows && !error && (
        <p className="flex items-center gap-2 text-sm text-muted">
          <Droplets className="h-4 w-4" />
          Loading…
        </p>
      )}

      {rows && rows.length === 0 && (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-line bg-white p-8 text-center">
          <Trash2 className="h-8 w-8 text-muted" />
          <p className="font-medium">Nothing in the trash</p>
          <p className="text-sm text-muted">
            Deleted tickets show up here for a week, so you can put one back if
            it was removed by mistake.
          </p>
        </div>
      )}

      {rows && rows.length > 0 && (
        <div className="flex flex-col gap-2">
          {rows.map((r) => (
            <Row key={r.id} row={r} onRestore={onRestore} />
          ))}
        </div>
      )}
    </div>
  );
}
