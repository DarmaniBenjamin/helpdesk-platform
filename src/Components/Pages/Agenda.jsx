import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import {
  CalendarClock,
  Ticket,
  BellRing,
  Repeat,
  Briefcase,
  TriangleAlert,
} from "lucide-react";
import Droplets from "../Droplets";
import useData from "../../useData";
import useSavedState from "../savedState";
import { api } from "../../api";

// Agenda: what's coming up over the next 7 days, pulled together in one list —
// scheduled jobs, tickets due, reminders, and recurring tickets about to open.
// For a quick daily glance (built for the office admin). Filter chips turn each
// kind on/off. Agents see their own; Admins see everyone's.

const DAY = 24 * 60 * 60 * 1000;
const DAYS = 7;

function startOfDay(ms) {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}
function timeLabel(ms) {
  return new Date(ms).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
  });
}
function dayLabel(dayStart, today) {
  const diff = Math.round((dayStart - today) / DAY);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  return new Date(dayStart).toLocaleDateString("en-US", {
    weekday: "long",
    month: "short",
    day: "numeric",
  });
}

const KINDS = {
  job: { label: "Jobs", icon: Briefcase, badge: "bg-brand/10 text-brand" },
  ticket: { label: "Tickets due", icon: Ticket, badge: "bg-amber-50 text-amber-700" },
  reminder: { label: "Reminders", icon: BellRing, badge: "bg-sky-50 text-sky-700" },
  recurring: { label: "Recurring", icon: Repeat, badge: "bg-violet-50 text-violet-700" },
};

function Chip({ on, onClick, kind, icon: Icon }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm transition active:scale-[0.97] ${
        on
          ? "border-brand bg-brand/10 font-medium text-brand"
          : "border-line text-muted hover:text-ink"
      }`}
    >
      <Icon className="h-3.5 w-3.5" />
      {kind}
    </button>
  );
}

function Item({ item }) {
  const k = KINDS[item.type];
  const Icon = k.icon;
  const body = (
    <div className="flex items-start gap-3 rounded-xl border border-line bg-white p-3">
      <span className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${k.badge}`}>
        <Icon className="h-4 w-4" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{item.title}</p>
        {item.meta && <p className="truncate text-sm text-muted">{item.meta}</p>}
      </div>
      <span className={`shrink-0 whitespace-nowrap text-sm ${item.overdue ? "text-red-600" : "text-muted"}`}>
        {item.timeText}
      </span>
    </div>
  );
  return item.to ? (
    <Link to={item.to} className="block transition hover:opacity-90">
      {body}
    </Link>
  ) : (
    body
  );
}

export default function Agenda() {
  const { me, team, tickets, jobsVersion, remindersVersion } = useData();
  const isAdmin = me.role === "owner" || me.role === "admin";

  const [jobs, setJobs] = useState(null);
  const [reminders, setReminders] = useState(null);
  const [recurring, setRecurring] = useState(isAdmin ? null : []);
  const [error, setError] = useState("");

  const [show, setShow] = useSavedState(
    "agenda.filters",
    { job: true, ticket: true, reminder: true, recurring: true },
    (v) => v && typeof v === "object",
  );

  // Captured once when the page opens (re-navigating refreshes it).
  const [nowMs] = useState(() => Date.now());
  const today = startOfDay(nowMs);
  const from = today;
  const to = today + DAYS * DAY;

  useEffect(() => {
    let on = true;
    api(`/jobs?from=${from}&to=${to}`)
      .then((d) => {
        if (!on) return;
        setJobs(d);
        setError("");
      })
      .catch((err) => on && setError(err.message));
    api("/reminders")
      .then((d) => on && setReminders(d))
      .catch((err) => on && setError(err.message));
    if (isAdmin)
      api("/recurring-tickets")
        .then((d) => on && setRecurring(d))
        .catch(() => on && setRecurring([]));
    return () => {
      on = false;
    };
  }, [from, to, jobsVersion, remindersVersion, isAdmin]);

  // Flatten everything into one list of {type, at, title, meta, to, overdue}
  const items = useMemo(() => {
    const out = [];
    const nameOf = (id) => {
      const m = team.find((t) => t.id === id);
      return m?.name || m?.email || "Someone";
    };

    for (const j of jobs ?? []) {
      // Agents see only their own jobs
      const mine = (j.agents ?? []).some((a) => (a.id ?? a) === me.id);
      if (!isAdmin && !mine) continue;
      const who = (j.agents ?? [])
        .map((a) => a.name ?? nameOf(a.id ?? a))
        .join(", ");
      out.push({
        type: "job",
        at: j.start,
        title: j.title || "Job",
        meta: [j.customerName, who].filter(Boolean).join(" · "),
        timeText: timeLabel(j.start),
        to: j.ticketId ? `/tickets/${j.ticketId}` : "/calendar",
      });
    }

    for (const t of tickets ?? []) {
      if (!t.dueBy) continue;
      const due = typeof t.dueBy === "number" ? t.dueBy : new Date(t.dueBy).getTime();
      if (due < from || due >= to) continue;
      if (["closed", "resolved"].includes(t.status)) continue;
      if (!isAdmin && t.assignee !== me.id) continue;
      out.push({
        type: "ticket",
        at: due,
        title: `#${t.id} ${t.subject}`,
        meta: t.requester?.name || t.customerName || "",
        timeText: `Due ${timeLabel(due)}`,
        overdue: due < nowMs,
        to: `/tickets/${t.id}`,
      });
    }

    for (const r of reminders ?? []) {
      if (!r.remindAt || r.done) continue;
      if (r.remindAt < from || r.remindAt >= to) continue;
      const forMe = r.everyone || (r.userIds ?? []).includes(me.id);
      if (!isAdmin && !forMe) continue;
      out.push({
        type: "reminder",
        at: r.remindAt,
        title: r.title,
        meta: r.everyone ? "Everyone" : (r.userIds ?? []).map(nameOf).join(", "),
        timeText: r.allDay ? "All day" : timeLabel(r.remindAt),
        to: "/reminders",
      });
    }

    for (const rt of recurring ?? []) {
      if (!rt.active || !rt.nextDueAt) continue;
      const openAt = rt.nextDueAt - (rt.leadDays || 0) * DAY;
      if (openAt < from || openAt >= to) continue;
      out.push({
        type: "recurring",
        at: openAt,
        title: `Will open: ${rt.subject}`,
        meta: "Recurring ticket",
        timeText: `Due ${new Date(rt.nextDueAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`,
        to: "/settings/automation",
      });
    }

    return out
      .filter((i) => show[i.type])
      .sort((a, b) => a.at - b.at);
  }, [jobs, tickets, reminders, recurring, show, isAdmin, me.id, from, to, nowMs, team]);

  // Group by day
  const byDay = useMemo(() => {
    const map = new Map();
    for (const i of items) {
      const day = startOfDay(i.at);
      if (!map.has(day)) map.set(day, []);
      map.get(day).push(i);
    }
    return [...map.entries()].sort((a, b) => a[0] - b[0]);
  }, [items]);

  const loading = !jobs || !reminders || recurring === null;

  return (
    <div className="flex flex-col gap-4 sm:gap-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-semibold sm:text-3xl">
          <CalendarClock className="h-6 w-6 text-muted" />
          Agenda
        </h1>
        <p className="mt-1 text-sm text-muted">
          Everything coming up over the next 7 days — jobs, tickets due,
          reminders, and recurring tickets about to open.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {Object.entries(KINDS)
          .filter(([type]) => type !== "recurring" || isAdmin)
          .map(([type, k]) => (
            <Chip
              key={type}
              on={show[type]}
              onClick={() => setShow({ ...show, [type]: !show[type] })}
              kind={k.label}
              icon={k.icon}
            />
          ))}
      </div>

      {error && (
        <p className="flex items-start gap-2 rounded-lg bg-red-50 p-3 text-sm text-red-600">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
          {error}
        </p>
      )}

      {loading && !error && (
        <p className="flex items-center gap-2 text-sm text-muted">
          <Droplets className="h-4 w-4" />
          Loading…
        </p>
      )}

      {!loading && byDay.length === 0 && (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-line bg-white p-8 text-center">
          <CalendarClock className="h-8 w-8 text-muted" />
          <p className="font-medium">Nothing coming up</p>
          <p className="text-sm text-muted">
            Nothing's scheduled for the next 7 days with these filters.
          </p>
        </div>
      )}

      {!loading &&
        byDay.map(([day, dayItems]) => (
          <div key={day} className="flex flex-col gap-2">
            <h2 className="text-sm font-semibold text-muted">
              {dayLabel(day, today)}
            </h2>
            {dayItems.map((item, i) => (
              <Item key={`${item.type}-${item.at}-${i}`} item={item} />
            ))}
          </div>
        ))}
    </div>
  );
}
