import { useEffect, useState } from "react";
import { Link } from "react-router";
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  Receipt,
  Send,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import Droplets from "../Droplets";
import { api } from "../../api";

// QuickBooks invoices (server/src/quickbooks.js): every ticket marked
// "Bill in QuickBooks", grouped by what's left to do. Admins come here to
// find the drafts waiting to be finished and sent, with a direct link to
// each one in QuickBooks — no hunting in QuickBooks.

const money = (n) =>
  typeof n === "number"
    ? n.toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })
    : "";

// The groups, in the order they matter to an admin
const GROUPS = [
  {
    key: "draft",
    title: "Drafts to finish and send",
    blurb:
      "The invoice is in QuickBooks as a draft. Open it, add the hours, parts and prices, then send it from QuickBooks.",
    icon: Send,
    tone: "text-brand",
  },
  {
    key: "pending",
    title: "Waiting to bill",
    blurb:
      "Marked to bill, but no draft in QuickBooks yet — usually because QuickBooks isn't connected. It bills as soon as it's connected.",
    icon: Clock,
    tone: "text-muted",
  },
  {
    key: "failed",
    title: "Couldn't be made",
    blurb: "Open the ticket to see why and try again.",
    icon: TriangleAlert,
    tone: "text-red-600",
  },
  {
    key: "sent",
    title: "Sent, awaiting payment",
    blurb: "Sent from QuickBooks; not paid in full yet.",
    icon: Receipt,
    tone: "text-amber-600",
  },
  {
    key: "paid",
    title: "Paid",
    blurb: "Paid in full.",
    icon: CheckCircle2,
    tone: "text-emerald-600",
  },
];

function stateText(row) {
  const i = row.invoice;
  if (row.state === "failed") return row.error || "Couldn't be made";
  if (row.state === "pending") return "Draft being made…";
  if (!i) return "";
  if (row.state === "paid") return "Paid";
  if (row.state === "sent")
    return i.balance != null ? `${money(i.balance)} still owed` : "Sent";
  // draft
  return i.total ? `${money(i.total)} — not sent yet` : "Add the details";
}

function Row({ row, onDelete }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const closed = row.closedAt
    ? new Date(row.closedAt).toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
      })
    : null;

  async function remove() {
    const inQb = Boolean(row.invoice?.link || row.invoice?.number);
    const warning = inQb
      ? `Remove the QuickBooks invoice for ticket #${row.ticketId}?\n\nThis deletes the draft invoice in QuickBooks and takes the ticket off the billing list. The ticket itself stays in the helpdesk — tick "Bill in QuickBooks" on it again to make a fresh invoice.`
      : `Take ticket #${row.ticketId} off the billing list?\n\nIt won't be billed in QuickBooks. The ticket itself stays in the helpdesk — tick "Bill in QuickBooks" on it again to bill it.`;
    if (!window.confirm(warning)) return;
    setBusy(true);
    setError("");
    try {
      // Removes only the invoice and unticks billing — keeps the ticket.
      const r = await api(`/tickets/${row.ticketId}/quickbooks`, {
        method: "DELETE",
      });
      // The ticket is always kept; QuickBooks may not have been reachable
      // to delete the invoice there — tell them if so.
      if (r?.quickbooks)
        window.alert(
          `Ticket #${row.ticketId} was taken off billing, but its invoice couldn't be deleted in QuickBooks (${r.quickbooks}). Delete it in QuickBooks when it's back.`,
        );
      onDelete(row.ticketId);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-line bg-white p-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
      <div className="min-w-0">
        <Link
          to={`/tickets/${row.ticketId}`}
          className="font-medium hover:text-brand hover:underline"
        >
          #{row.ticketId} {row.subject}
        </Link>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
          {row.customer && <span>{row.customer}</span>}
          {row.invoice?.number && (
            <>
              <span aria-hidden>·</span>
              <span>Invoice {row.invoice.number}</span>
            </>
          )}
          {closed && (
            <>
              <span aria-hidden>·</span>
              <span>closed {closed}</span>
            </>
          )}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-3">
        <span className="text-sm text-muted">{stateText(row)}</span>
        {row.invoice?.link ? (
          <a
            href={row.invoice.link}
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-1 whitespace-nowrap text-sm font-medium text-brand hover:underline"
          >
            Open in QuickBooks
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        ) : (
          <Link
            to={`/tickets/${row.ticketId}`}
            className="whitespace-nowrap text-sm font-medium text-brand hover:underline"
          >
            Open ticket
          </Link>
        )}
        <button
          type="button"
          onClick={remove}
          disabled={busy}
          title="Remove the QuickBooks invoice (the ticket stays)"
          aria-label={`Remove the QuickBooks invoice for ticket #${row.ticketId}`}
          className="flex items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 text-sm font-medium text-red-600 transition hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Trash2 className="h-4 w-4" />
          {busy ? "Removing…" : "Remove invoice"}
        </button>
      </div>
      {error && (
        <p className="basis-full text-xs text-red-600 sm:text-right">{error}</p>
      )}
    </div>
  );
}

export default function QuickBooksInvoices() {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let on = true;
    api("/quickbooks/invoices")
      .then((d) => on && setData(d))
      .catch((err) => on && setError(err.message));
    return () => {
      on = false;
    };
  }, []);

  function removeRow(ticketId) {
    setData((d) =>
      d
        ? { ...d, invoices: d.invoices.filter((r) => r.ticketId !== ticketId) }
        : d,
    );
  }

  return (
    <div className="flex flex-col gap-4 sm:gap-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-semibold sm:text-3xl">
          <Receipt className="h-6 w-6 text-emerald-600" />
          QuickBooks invoices
        </h1>
        <p className="mt-1 text-sm text-muted">
          Every ticket marked "Bill in QuickBooks". A draft invoice is made here
          as soon as it's marked (no need to wait for it to close) — open it,
          add the hours and prices, and send it from QuickBooks.
        </p>
      </div>

      {error && (
        <p className="rounded-lg bg-red-50 p-3 text-sm text-red-600">{error}</p>
      )}

      {!data && !error && (
        <p className="flex items-center gap-2 text-sm text-muted">
          <Droplets className="h-4 w-4" />
          Loading…
        </p>
      )}

      {data && !data.connected && (
        <div className="rounded-xl border border-dashed border-line bg-white p-6 text-center text-sm text-muted">
          QuickBooks isn't connected yet.{" "}
          <Link to="/settings/integrations" className="font-medium text-brand underline">
            Connect it in Integrations
          </Link>{" "}
          to start billing tickets.
        </div>
      )}

      {data && data.invoices.length === 0 && data.connected && (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-line bg-white p-8 text-center">
          <Receipt className="h-8 w-8 text-muted" />
          <p className="font-medium">No tickets billed to QuickBooks yet</p>
          <p className="text-sm text-muted">
            Tick "Bill in QuickBooks" on a ticket and its draft invoice shows up
            here right away.
          </p>
        </div>
      )}

      {data &&
        GROUPS.map((g) => {
          const rows = data.invoices.filter((r) => r.state === g.key);
          if (rows.length === 0) return null;
          const Icon = g.icon;
          return (
            <section key={g.key} className="flex flex-col gap-2">
              <div className="flex items-start gap-2">
                <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${g.tone}`} />
                <div>
                  <h2 className="font-semibold">
                    {g.title}{" "}
                    <span className="text-sm font-normal text-muted">
                      ({rows.length})
                    </span>
                  </h2>
                  <p className="text-xs text-muted">{g.blurb}</p>
                </div>
              </div>
              <div className="flex flex-col gap-2">
                {rows.map((r) => (
                  <Row key={r.ticketId} row={r} onDelete={removeRow} />
                ))}
              </div>
            </section>
          );
        })}
    </div>
  );
}
