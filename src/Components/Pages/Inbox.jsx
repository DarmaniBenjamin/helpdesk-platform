import { useRef, useState } from "react";
import useSavedState, { isAgent, isTeam } from "../savedState";
import { Link, useNavigate, useSearchParams } from "react-router";
import {
  SlidersHorizontal,
  X,
  Inbox as InboxIcon,
  MailQuestion,
} from "lucide-react";
import useDismiss from "../useDismiss";
import StatusBadge from "../StatusBadge";
import DueLabel from "../DueLabel";
import Avatar from "../Avatar";
import { inputClass } from "../formStyles";
import Pagination from "../Pagination";
import { pageCount, pageOf, usePaging } from "../paging";
import useData from "../../useData";
import {
  STATUSES,
  PRIORITIES,
  DEPARTMENTS,
  AGENTS,
  isDone,
  isOverdue,
  findAgent,
} from "../../data";

// Priority as a colour dot on each row (Low → Urgent)
const PRIORITY_DOT = {
  1: "bg-slate-400",
  2: "bg-sky-500",
  3: "bg-amber-500",
  4: "bg-red-500",
};

// The tabs across the top. "active" means anything not resolved/closed.
// "unassigned" is the queue of new work nobody has picked up yet, like
// requests from the customer portal. The admin assigns them, or a tech
// takes one themselves.
const TABS = [
  { id: "active", label: "Active" },
  { id: "unassigned", label: "Unassigned" },
  ...Object.entries(STATUSES).map(([id, { label }]) => ({ id, label })),
  { id: "all", label: "All" },
];

const SORTS = {
  newest: {
    label: "Newest first",
    compare: (a, b) => b.createdAt - a.createdAt,
  },
  oldest: {
    label: "Oldest first",
    compare: (a, b) => a.createdAt - b.createdAt,
  },
  due: {
    label: "Due soonest",
    // Finished tickets go last; the rest by due time
    compare: (a, b) => isDone(a) - isDone(b) || a.dueBy - b.dueBy,
  },
  priority: {
    label: "Highest priority",
    compare: (a, b) => b.priority - a.priority || a.dueBy - b.dueBy,
  },
};

function matchesTab(ticket, tab) {
  if (tab === "all") return true;
  if (tab === "active") return !isDone(ticket);
  if (tab === "unassigned") return !isDone(ticket) && !ticket.assignee;
  return ticket.status === tab;
}

// Does the ticket match the search text? Checks number, subject,
// customer and tags.
function matchesSearch(ticket, text) {
  if (!text) return true;
  const { requester } = ticket;
  return [
    `#${ticket.id}`,
    ticket.subject,
    requester.name,
    requester.email ?? "",
    requester.company ?? "",
    ...(ticket.tags ?? []),
  ].some((field) => field.toLowerCase().includes(text));
}

function AssigneeLabel({ id }) {
  const agent = findAgent(id);
  if (!agent) return <span className="text-sm text-muted">Unassigned</span>;
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap text-sm">
      <Avatar name={agent.name} size="sm" />
      {agent.name.split(" ")[0]}
    </span>
  );
}

export default function Inbox() {
  const navigate = useNavigate();
  const { tickets, heldCount, me } = useData();

  // The search lives in the URL (?search=...), so the top bar search can send you here
  const [searchParams, setSearchParams] = useSearchParams();
  const search = searchParams.get("search") ?? "";

  const [tab, setTab] = useSavedState("inbox.tab", "active");
  const [priority, setPriority] = useSavedState("inbox.priority", "any");
  const [department, setDepartment] = useSavedState("inbox.department", "any", isTeam);
  // Agents start on their own tickets every time they come back (another
  // choice lasts while the tab is open); Admins start on everyone's, and
  // their choice is remembered (savedState.js)
  const agent = me?.role === "agent";
  const [assignee, setAssignee] = useSavedState(
    "inbox.assignee",
    agent ? String(me.id) : "any",
    isAgent,
    { session: agent },
  );
  const [sort, setSort] = useSavedState("inbox.sort", "newest");
  // The filters live behind one button (like the search up top). Closed by
  // default so the list is the main thing on the page.
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersRef = useRef(null);
  useDismiss(filtersRef, () => setFiltersOpen(false), filtersOpen);
  // Which page, and how many per page (30, 50 or 100)
  const { page, pageSize, setPage, setPageSize } = usePaging("inbox");
  const topRef = useRef(null);

  // The search is driven from the top bar (Topbar.jsx) and lives in the URL
  // (?search=…). Clearing it just drops that one part of the address.
  function clearSearch() {
    setSearchParams(
      (p) => {
        const next = new URLSearchParams(p);
        next.delete("search");
        return next;
      },
      { replace: true },
    );
  }

  // Wraps a setter so changing any filter also goes back to the first page
  const resetPage = (setter) => (value) => {
    setter(value);
    setPage(1);
  };

  // Moving to another page: back to the top of the list
  function goToPage(n) {
    setPage(n);
    topRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  const activeFilterCount = [priority, department, assignee].filter(
    (v) => v !== "any",
  ).length;

  function clearFilters() {
    setPriority("any");
    setDepartment("any");
    setAssignee("any");
    clearSearch();
  }

  // 1. Everything except the tab (used for the tab counts)
  const text = search.trim().toLowerCase();
  const filtered = tickets.filter(
    (t) =>
      matchesSearch(t, text) &&
      (priority === "any" || t.priority === Number(priority)) &&
      (department === "any" ||
        (department === "none"
          ? !t.department
          : t.department === department)) &&
      (assignee === "any" ||
        (assignee === "none" ? !t.assignee : t.assignee === assignee)),
  );

  // 2. Then the tab, then sorting
  const results = filtered
    .filter((t) => matchesTab(t, tab))
    .sort(SORTS[sort].compare);
  // The list got shorter (e.g. a filter): stay on a page that exists
  const currentPage = Math.min(page, pageCount(results.length, pageSize));
  const shown = pageOf(results, currentPage, pageSize);
  const openTicket = (t) => navigate(`/tickets/${t.id}`);

  return (
    <div ref={topRef} className="flex scroll-mt-20 flex-col gap-4 sm:gap-5">
      {/* Emails that didn't become tickets by themselves (EmailReview.jsx) */}
      {heldCount > 0 && (
        <Link
          to="/email-review"
          className="flex items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 transition hover:bg-amber-100"
        >
          <MailQuestion className="h-5 w-5 shrink-0" />
          <span className="min-w-0 flex-1">
            <strong>
              {heldCount} email{heldCount === 1 ? "" : "s"}
            </strong>{" "}
            waiting for review: newsletters, notices, or people who aren't
            customers yet. Make tickets of the right ones.
          </span>
          <span className="shrink-0 font-medium">Review</span>
        </Link>
      )}

      {/* Status tabs: scroll sideways on small screens */}
      <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
        <div className="flex w-max gap-1 rounded-lg border border-line bg-white p-1">
          {TABS.map((t) => {
            const count = filtered.filter((ticket) =>
              matchesTab(ticket, t.id),
            ).length;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => resetPage(setTab)(t.id)}
                className={`flex cursor-pointer items-center gap-2 whitespace-nowrap rounded-md px-3 py-1.5 text-sm transition active:scale-[0.97] ${
                  tab === t.id
                    ? "bg-brand/10 font-medium text-brand"
                    : "text-muted hover:text-ink"
                }`}
              >
                {t.label}
                <span
                  className={`rounded-full px-1.5 text-xs ${tab === t.id ? "bg-brand text-white" : "bg-page text-muted"}`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Toolbar: how many on the left, one Filters button on the right.
          The search is up in the top bar — one search for the whole app. */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted">
          {/* What you searched for, with a way to clear it */}
          {search && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-brand/10 py-1 pl-3 pr-1.5 text-xs font-medium text-brand">
              Results for “{search}”
              <button
                type="button"
                onClick={clearSearch}
                aria-label="Clear search"
                className="flex cursor-pointer items-center rounded-full p-0.5 transition hover:bg-brand/20"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </span>
          )}
        </div>

        <div ref={filtersRef} className="relative">
          <button
            type="button"
            onClick={() => setFiltersOpen((o) => !o)}
            aria-expanded={filtersOpen}
            className={`flex h-10 cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm transition active:scale-[0.97] ${
              filtersOpen || activeFilterCount
                ? "border-brand bg-brand/10 text-brand"
                : "border-line bg-white text-muted hover:text-ink"
            }`}
          >
            <SlidersHorizontal className="h-4 w-4" />
            Filters
            {activeFilterCount > 0 && (
              <span className="rounded-full bg-brand px-1.5 text-xs text-white">
                {activeFilterCount}
              </span>
            )}
          </button>

          {/* The choices, tucked under the button */}
          {filtersOpen && (
            <div className="absolute right-0 z-30 mt-2 w-[min(18rem,calc(100vw-1.5rem))] rounded-xl border border-line bg-white p-4 shadow-xl">
              <div className="flex flex-col gap-3">
                <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                  Priority
                  <select
                    value={priority}
                    onChange={(e) => resetPage(setPriority)(e.target.value)}
                    className={`${inputClass} cursor-pointer`}
                  >
                    <option value="any">Any priority</option>
                    {Object.entries(PRIORITIES).map(([value, { label }]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                  Department
                  <select
                    value={department}
                    onChange={(e) => resetPage(setDepartment)(e.target.value)}
                    className={`${inputClass} cursor-pointer`}
                  >
                    <option value="any">Any department</option>
                    <option value="none">No team yet</option>
                    {DEPARTMENTS.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                  Assignee
                  <select
                    value={assignee}
                    onChange={(e) => resetPage(setAssignee)(e.target.value)}
                    className={`${inputClass} cursor-pointer`}
                  >
                    <option value="any">Anyone</option>
                    <option value="none">Unassigned</option>
                    {AGENTS.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                  Sort by
                  <select
                    value={sort}
                    onChange={(e) => resetPage(setSort)(e.target.value)}
                    className={`${inputClass} cursor-pointer`}
                  >
                    {Object.entries(SORTS).map(([value, { label }]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                {(activeFilterCount > 0 || search) && (
                  <button
                    type="button"
                    onClick={clearFilters}
                    className="flex cursor-pointer items-center justify-center gap-1 rounded-lg border border-line py-2 text-sm font-medium text-brand transition hover:bg-brand/5 active:scale-[0.98]"
                  >
                    <X className="h-3.5 w-3.5" />
                    Clear all
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {results.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-line bg-white px-6 py-14 text-center">
          <InboxIcon className="h-8 w-8 text-muted" />
          <p className="font-medium">No tickets here</p>
          {/* The search found some, just not in this tab (e.g. a
              resolved ticket while on Active) */}
          {tab !== "all" && filtered.length > 0 ? (
            <>
              <p className="text-sm text-muted">
                {filtered.length === 1
                  ? "1 ticket matches in another tab."
                  : `${filtered.length} tickets match in other tabs.`}
              </p>
              <button
                type="button"
                onClick={() => resetPage(setTab)("all")}
                className="mt-1 h-9 cursor-pointer rounded-lg border border-line px-4 text-sm font-medium text-brand transition hover:border-brand/40 hover:bg-brand/5 active:scale-[0.97]"
              >
                Show {filtered.length === 1 ? "it" : "them"}
              </button>
            </>
          ) : (
            <p className="text-sm text-muted">
              Try another tab, or clear your search and filters.
            </p>
          )}
        </div>
      ) : (
        <>
          {/* One clean list: a spaced row per ticket. Priority shows as a
              colour on the left; status, due and who it's on sit on the
              right and tuck away on smaller screens. */}
          <ul className="flex flex-col gap-2">
            {shown.map((t) => (
              <li key={t.id} className="min-w-0">
                <div
                  onClick={() => openTicket(t)}
                  className={`group flex cursor-pointer items-center gap-3 rounded-xl border bg-white px-4 py-3.5 transition hover:border-brand/30 hover:bg-brand/5 active:scale-[0.99] ${
                    isOverdue(t) ? "border-red-200" : "border-line"
                  }`}
                >
                  {/* Priority, as a dot */}
                  <span
                    className={`h-2.5 w-2.5 shrink-0 rounded-full ${PRIORITY_DOT[t.priority] ?? "bg-slate-300"}`}
                    title={PRIORITIES[t.priority]?.label}
                  />

                  {/* Subject + who it's from */}
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium transition group-hover:text-brand">
                      <span className="mr-2 text-muted">#{t.id}</span>
                      {t.subject}
                    </p>
                    <p className="truncate text-sm text-muted">
                      {t.requester.name}
                      {t.requester.company && ` · ${t.requester.company}`}
                    </p>
                  </div>

                  {/* Status, due, assignee — hidden on the narrowest screens */}
                  <div className="flex shrink-0 items-center gap-3">
                    <span className="hidden sm:block">
                      <StatusBadge status={t.status} />
                    </span>
                    <DueLabel ticket={t} />
                    <span className="hidden md:block">
                      <AssigneeLabel id={t.assignee} />
                    </span>
                  </div>
                </div>
              </li>
            ))}
          </ul>

          <Pagination
            page={currentPage}
            pageSize={pageSize}
            total={results.length}
            onPage={goToPage}
            onPageSize={setPageSize}
            what="tickets"
          />
        </>
      )}
    </div>
  );
}
