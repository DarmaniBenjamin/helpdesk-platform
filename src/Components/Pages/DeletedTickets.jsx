import { useEffect, useState } from "react";
import { RotateCcw, Trash2, TriangleAlert, BellRing } from "lucide-react";
import Droplets from "../Droplets";
import useData from "../../useData";
import { api } from "../../api";

// The trash, in two sections: deleted Tickets (kept a week, then removed for
// good — server/src/tickets.js) and deleted Reminders (kept until restored —
// server/src/reminders.js). Restore puts either back exactly as it was. Only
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

// "in 5 days", "tomorrow", "today" — how long until a ticket is gone for good
function untilPurge(purgeAt) {
  if (!purgeAt) return "";
  const days = Math.ceil((purgeAt - Date.now()) / DAY);
  if (days <= 0) return "being removed now";
  if (days === 1) return "removed for good tomorrow";
  return `removed for good in ${days} days`;
}

function RestoreButton({ onRestore, id }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function restore() {
    setBusy(true);
    setError("");
    try {
      await onRestore(id);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }
  return (
    <>
      <button
        type="button"
        onClick={restore}
        disabled={busy}
        className="flex items-center gap-1 whitespace-nowrap rounded-lg border border-line px-2.5 py-1 text-sm font-medium text-brand transition hover:bg-brand/5 disabled:cursor-not-allowed disabled:opacity-50"
      >
        <RotateCcw className="h-4 w-4" />
        {busy ? "Restoring…" : "Restore"}
      </button>
      {error && (
        <p className="basis-full text-xs text-red-600 sm:text-right">{error}</p>
      )}
    </>
  );
}

function TicketRow({ row, onRestore }) {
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
        <RestoreButton onRestore={onRestore} id={row.id} />
      </div>
    </div>
  );
}

function ReminderRow({ row, onRestore }) {
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-line bg-white p-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-start gap-3">
        <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-line text-muted">
          <BellRing className="h-4 w-4" />
        </span>
        <div className="min-w-0">
          <p className="truncate font-medium">{row.title}</p>
          <p className="truncate text-sm text-muted">
            deleted {when(row.deletedAt)}
            {row.createdBy && <> · made by {row.createdBy}</>}
          </p>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-3">
        <RestoreButton onRestore={onRestore} id={row.id} />
      </div>
    </div>
  );
}

function Empty({ what }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-line bg-white p-8 text-center">
      <Trash2 className="h-8 w-8 text-muted" />
      <p className="font-medium">Nothing here</p>
      <p className="text-sm text-muted">
        Deleted {what} show up here so you can put one back if it was removed by
        mistake.
      </p>
    </div>
  );
}

export default function DeletedTickets() {
  const { restoreTicket } = useData();
  const [tab, setTab] = useState("tickets");
  const [tickets, setTickets] = useState(null);
  const [reminders, setReminders] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let on = true;
    api("/tickets/deleted")
      .then((d) => on && setTickets(d))
      .catch((err) => on && setError(err.message));
    api("/reminders/deleted")
      .then((d) => on && setReminders(d))
      .catch((err) => on && setError(err.message));
    return () => {
      on = false;
    };
  }, []);

  async function restoreTicketRow(id) {
    await restoreTicket(id);
    setTickets((list) => (list ? list.filter((r) => r.id !== id) : list));
  }

  async function restoreReminderRow(id) {
    await api(`/reminders/${id}/restore`, { method: "POST" });
    setReminders((list) => (list ? list.filter((r) => r.id !== id) : list));
  }

  const tabClass = (name) =>
    `rounded-lg px-3 py-1.5 text-sm font-medium transition ${
      tab === name ? "bg-brand/10 text-brand" : "text-muted hover:bg-black/5"
    }`;

  const list = tab === "tickets" ? tickets : reminders;

  return (
    <div className="flex flex-col gap-4 sm:gap-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-semibold sm:text-3xl">
          <Trash2 className="h-6 w-6 text-muted" />
          Deleted
        </h1>
        <p className="mt-1 text-sm text-muted">
          Restore a deleted ticket or reminder to put it back exactly as it was.
          Tickets left here are removed for good after 7 days.
        </p>
      </div>

      <div className="flex gap-1 self-start rounded-xl border border-line bg-white p-1">
        <button type="button" onClick={() => setTab("tickets")} className={tabClass("tickets")}>
          Tickets{tickets ? ` (${tickets.length})` : ""}
        </button>
        <button type="button" onClick={() => setTab("reminders")} className={tabClass("reminders")}>
          Reminders{reminders ? ` (${reminders.length})` : ""}
        </button>
      </div>

      {error && (
        <p className="flex items-start gap-2 rounded-lg bg-red-50 p-3 text-sm text-red-600">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
          {error}
        </p>
      )}

      {!list && !error && (
        <p className="flex items-center gap-2 text-sm text-muted">
          <Droplets className="h-4 w-4" />
          Loading…
        </p>
      )}

      {list && list.length === 0 && (
        <Empty what={tab === "tickets" ? "tickets" : "reminders"} />
      )}

      {list && list.length > 0 && (
        <div className="flex flex-col gap-2">
          {tab === "tickets"
            ? list.map((r) => (
                <TicketRow key={r.id} row={r} onRestore={restoreTicketRow} />
              ))
            : list.map((r) => (
                <ReminderRow key={r.id} row={r} onRestore={restoreReminderRow} />
              ))}
        </div>
      )}
    </div>
  );
}
