import { useEffect, useState } from "react";
import { Plus, Repeat, CalendarClock, Pencil, Info } from "lucide-react";
import Modal from "./Modal";
import Droplets from "./Droplets";
import useData from "../useData";
import { api } from "../api";

// Recurring tickets (server/src/recurringTickets.js): templates that open a
// customer ticket on a schedule. Lives in a section of the Automation page.

const PRIORITIES = [
  [1, "Low"],
  [2, "Normal"],
  [3, "High"],
  [4, "Urgent"],
];

function dateValue(ms) {
  const d = ms ? new Date(ms) : new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function whenText(ms) {
  if (!ms) return "";
  return new Date(ms).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

const field =
  "w-full rounded-lg border border-line bg-white px-3 py-2 text-sm outline-none focus:border-brand";

function RecurringModal({ row, customers, staff, departments, onSaved, onClose }) {
  const isNew = !row;
  const [customerId, setCustomerId] = useState(row?.customerId ?? "");
  const [subject, setSubject] = useState(row?.subject ?? "");
  const [description, setDescription] = useState(row?.description ?? "");
  const [departmentId, setDepartmentId] = useState(row?.departmentId ?? "");
  const [assigneeId, setAssigneeId] = useState(row?.assigneeId ?? "");
  const [priority, setPriority] = useState(row?.priority ?? 2);
  const [repeat, setRepeat] = useState(row?.repeat ?? "monthly");
  const [date, setDate] = useState(dateValue(row?.nextDueAt));
  const [leadDays, setLeadDays] = useState(row?.leadDays ?? 0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const maxLead = repeat === "weekly" ? 6 : 28;
  const ready = customerId && subject.trim() && date && !busy;

  async function save(e) {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError("");
    try {
      const body = {
        customerId: Number(customerId),
        subject: subject.trim(),
        description: description.trim(),
        departmentId: departmentId || null,
        assigneeId: assigneeId || null,
        priority: Number(priority),
        repeat,
        // Due at 9am on the chosen day
        nextDueAt: new Date(`${date}T09:00`).getTime(),
        leadDays: Math.min(Number(leadDays) || 0, maxLead),
      };
      await api(isNew ? "/recurring-tickets" : `/recurring-tickets/${row.id}`, {
        method: isNew ? "POST" : "PATCH",
        body,
      });
      onSaved();
      onClose();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <Modal
      title={isNew ? "New recurring ticket" : "Edit recurring ticket"}
      onClose={onClose}
      onSubmit={save}
      footer={
        <>
          <button type="button" onClick={onClose} className="rounded-lg border border-line px-4 py-2 text-sm font-medium">
            Cancel
          </button>
          <button
            type="submit"
            disabled={!ready}
            className="rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
          >
            {busy ? "Saving…" : isNew ? "Create" : "Save"}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">Customer</span>
          <select value={customerId} onChange={(e) => setCustomerId(e.target.value)} className={field}>
            <option value="">Pick a customer…</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {c.company ? ` · ${c.company}` : ""}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">Subject</span>
          <input value={subject} onChange={(e) => setSubject(e.target.value)} className={field} placeholder="e.g. Confirm monthly data backup" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">Description</span>
          <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3} className={field} />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">Repeat</span>
            <select value={repeat} onChange={(e) => setRepeat(e.target.value)} className={field}>
              <option value="weekly">Weekly</option>
              <option value="monthly">Monthly</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">First due date</span>
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={field} />
          </label>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">Create days before due</span>
            <input type="number" min={0} max={maxLead} value={leadDays} onChange={(e) => setLeadDays(e.target.value)} className={field} />
            <span className="text-xs text-muted">Up to {maxLead} for {repeat}</span>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">Priority</span>
            <select value={priority} onChange={(e) => setPriority(e.target.value)} className={field}>
              {PRIORITIES.map(([v, l]) => (
                <option key={v} value={v}>{l}</option>
              ))}
            </select>
          </label>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">Department (optional)</span>
            <select value={departmentId} onChange={(e) => setDepartmentId(e.target.value)} className={field}>
              <option value="">None</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>{d.name}</option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">Assign to (optional)</span>
            <select value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)} className={field}>
              <option value="">Unassigned</option>
              {staff.map((m) => (
                <option key={m.id} value={m.id}>{m.name || m.email}</option>
              ))}
            </select>
          </label>
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
      </div>
    </Modal>
  );
}

export default function RecurringTicketsPanel() {
  const { customers, team, departments } = useData();
  const [rows, setRows] = useState(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(null); // null | "new" | row
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let on = true;
    api("/recurring-tickets")
      .then((d) => on && setRows(d))
      .catch((err) => on && setError(err.message));
    return () => {
      on = false;
    };
  }, [reload]);

  const staff = team.filter((m) => m.role !== "customer" && m.status === "active");
  const customerName = (id) => customers.find((c) => c.id === id)?.name ?? "Customer";

  async function toggleActive(row) {
    try {
      await api(`/recurring-tickets/${row.id}`, {
        method: "PATCH",
        body: { active: !row.active },
      });
      setReload((n) => n + 1);
    } catch (err) {
      window.alert(err.message);
    }
  }

  async function remove(row) {
    if (!window.confirm(`Delete the recurring ticket "${row.subject}"?`)) return;
    try {
      await api(`/recurring-tickets/${row.id}`, { method: "DELETE" });
      setReload((n) => n + 1);
    } catch (err) {
      window.alert(err.message);
    }
  }

  return (
    <div className="rounded-xl border border-line bg-white p-4 sm:p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Recurring Tickets</h2>
          <p className="text-sm text-muted">
            Open a customer ticket automatically on a schedule.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setEditing("new")}
          className="btn-glass flex min-h-8.5 sm:min-h-7 w-full cursor-pointer items-center justify-center gap-2 rounded-md px-3 text-sm font-medium transition active:scale-[0.97] sm:w-auto py-0.5 leading-5 text-center sm:text-[13px]"
        >
          <Plus className="h-4 w-4" />
          New recurring ticket
        </button>
      </div>

      <div className="mb-4 flex items-start gap-2 rounded-lg bg-brand/5 px-3 py-2.5 text-sm text-muted">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-brand" />
        <p>
          Each one creates its ticket a few days before it's due, sets the due
          date, then schedules the next. For internal (non-customer) recurring
          tasks, use a repeating reminder instead.
        </p>
      </div>

      {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-600">{error}</p>}

      {!rows && !error && (
        <p className="flex items-center gap-2 text-sm text-muted">
          <Droplets className="h-4 w-4" />
          Loading…
        </p>
      )}

      {rows && rows.length === 0 && (
        <div className="flex flex-col items-center gap-2 py-10 text-center">
          <Repeat className="h-8 w-8 text-muted" />
          <p className="text-sm text-muted">
            No recurring tickets yet. Create one to automate a regular job.
          </p>
        </div>
      )}

      {rows && rows.length > 0 && (
        <ul className="flex flex-col gap-3">
          {rows.map((r) => (
            <li
              key={r.id}
              className="flex flex-col gap-2 rounded-xl border border-line p-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0">
                <p className={`truncate font-medium ${r.active ? "" : "text-muted"}`}>
                  {r.subject}
                </p>
                <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                  <span>{customerName(r.customerId)}</span>
                  <span className="flex items-center gap-1">
                    <Repeat className="h-3.5 w-3.5" />
                    {r.repeat === "weekly" ? "Weekly" : "Monthly"}
                  </span>
                  <span className="flex items-center gap-1">
                    <CalendarClock className="h-3.5 w-3.5" />
                    Next due {whenText(r.nextDueAt)}
                    {r.leadDays ? ` (opens ${r.leadDays}d before)` : ""}
                  </span>
                  {!r.active && <span className="text-amber-700">Paused</span>}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => toggleActive(r)}
                  className="rounded-lg border border-line px-2.5 py-1 text-sm font-medium text-muted transition hover:text-ink"
                >
                  {r.active ? "Pause" : "Resume"}
                </button>
                <button
                  type="button"
                  onClick={() => setEditing(r)}
                  aria-label="Edit"
                  className="rounded-lg p-2 text-muted transition hover:bg-brand/10 hover:text-brand"
                >
                  <Pencil className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => remove(r)}
                  className="rounded-lg px-2.5 py-1 text-sm font-medium text-red-600 transition hover:bg-red-50"
                >
                  Delete
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {editing && (
        <RecurringModal
          row={editing === "new" ? null : editing}
          customers={customers}
          staff={staff}
          departments={departments}
          onSaved={() => setReload((n) => n + 1)}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}
