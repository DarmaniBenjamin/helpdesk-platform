import { useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { Search, Clock, Ticket, UserRound } from "lucide-react";
import useData from "../useData";
import useSavedState from "./savedState";
import useDismiss from "./useDismiss";

// The search box in the top bar. Searches tickets and customers live as you
// type (both are already loaded in the data context, so there's no extra
// call), shows matches in a dropdown, and remembers your recent searches in
// this browser (useSavedState). Picking a result opens it; pressing Enter
// with nothing picked opens the first match, or falls back to the inbox
// filtered by what you typed.
const MAX_EACH = 6; // most tickets / customers to list at once
const MAX_RECENT = 8; // how many recent searches to keep

export default function GlobalSearch({ variant = "desktop", onNavigate, autoFocus = false }) {
  const { tickets, customers } = useData();
  const navigate = useNavigate();
  const [recent, setRecent] = useSavedState("search.recent", []);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1); // which result the keyboard is on
  const boxRef = useRef(null);
  useDismiss(boxRef, () => setOpen(false), open);

  const q = query.trim().toLowerCase();

  const results = useMemo(() => {
    if (!q) return { tickets: [], customers: [] };
    const has = (v) => (v ?? "").toString().toLowerCase().includes(q);
    return {
      tickets: tickets
        .filter(
          (t) =>
            has(t.subject) ||
            `#${t.id}`.includes(q) ||
            String(t.id).includes(q) ||
            has(t.requester?.name),
        )
        .slice(0, MAX_EACH),
      customers: customers
        .filter(
          (c) =>
            has(c.name) ||
            has(c.email) ||
            has(c.phone) ||
            has(c.company) ||
            (c.extraEmails ?? []).some(has) ||
            (c.extraPhones ?? []).some(has),
        )
        .slice(0, MAX_EACH),
    };
  }, [q, tickets, customers]);

  // One flat list in display order, so the arrow keys can move through it
  const flat = useMemo(
    () => [
      ...results.tickets.map((t) => ({ kind: "ticket", item: t })),
      ...results.customers.map((c) => ({ kind: "customer", item: c })),
    ],
    [results],
  );

  function remember(term) {
    const v = term.trim();
    if (!v) return;
    setRecent((prev) =>
      [v, ...prev.filter((x) => x.toLowerCase() !== v.toLowerCase())].slice(0, MAX_RECENT),
    );
  }

  function close() {
    setOpen(false);
    setActive(-1);
  }

  function openResult(entry) {
    remember(query);
    setQuery("");
    close();
    onNavigate?.();
    navigate(
      entry.kind === "ticket"
        ? `/tickets/${entry.item.id}`
        : `/customers/${entry.item.id}`,
    );
  }

  function submit(e) {
    e.preventDefault();
    if (flat.length) {
      openResult(flat[active >= 0 ? active : 0]);
      return;
    }
    const term = query.trim();
    if (!term) return;
    remember(term);
    setQuery("");
    close();
    onNavigate?.();
    navigate(`/inbox?search=${encodeURIComponent(term)}`);
  }

  function onKeyDown(e) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setActive((a) => Math.min(a + 1, flat.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Escape") {
      close();
    }
  }

  const showRecent = !q && recent.length > 0;
  const showResults = q.length > 0;
  const dropdownOpen = open && (showRecent || showResults);

  const inputClass =
    variant === "mobile"
      ? "h-10 w-full rounded-lg border border-brand bg-white pl-9 pr-3 text-base placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-brand/20"
      : "h-10 w-48 rounded-lg border border-line bg-page pl-9 pr-12 text-sm transition-all duration-300 placeholder:text-muted focus:w-64 focus:border-brand focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand/20 lg:w-64 lg:focus:w-80";

  const rowClass = (i) =>
    `flex w-full items-center gap-2.5 px-3 py-1.5 text-left transition ${
      active === i ? "bg-brand/10" : "hover:bg-brand/5"
    }`;

  return (
    <div ref={boxRef} className={`relative ${variant === "mobile" ? "min-w-0 flex-1" : ""}`}>
      <form onSubmit={submit} className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
        <input
          type="search"
          placeholder="Search tickets & customers"
          value={query}
          autoFocus={autoFocus}
          autoComplete="off"
          enterKeyHint="search"
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
            setActive(-1);
          }}
          onKeyDown={onKeyDown}
          className={inputClass}
        />
        {variant === "desktop" && (
          <kbd className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 rounded border border-line bg-white px-1.5 text-xs text-muted">
            ⌘K
          </kbd>
        )}
      </form>

      {dropdownOpen && (
        <div
          className={`absolute z-30 mt-2 max-h-[70vh] overflow-y-auto rounded-xl border border-line bg-white py-2 shadow-lg ${
            variant === "mobile" ? "left-0 right-0" : "left-0 w-80"
          }`}
        >
          {showRecent && (
            <div>
              <div className="flex items-center justify-between px-3 pb-1 text-xs font-semibold uppercase tracking-wide text-muted">
                <span>Recent</span>
                <button
                  type="button"
                  onClick={() => setRecent([])}
                  className="cursor-pointer font-medium normal-case text-brand hover:underline"
                >
                  Clear
                </button>
              </div>
              {recent.map((term) => (
                <button
                  key={term}
                  type="button"
                  onClick={() => {
                    setQuery(term);
                    setOpen(true);
                  }}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-muted transition hover:bg-brand/5 hover:text-ink"
                >
                  <Clock className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{term}</span>
                </button>
              ))}
            </div>
          )}

          {showResults && flat.length === 0 && (
            <p className="px-3 py-3 text-sm text-muted">
              No matches for &ldquo;{query.trim()}&rdquo;.
            </p>
          )}

          {showResults && results.tickets.length > 0 && (
            <div>
              <p className="px-3 pb-1 text-xs font-semibold uppercase tracking-wide text-muted">
                Tickets
              </p>
              {results.tickets.map((t) => {
                const i = flat.findIndex((f) => f.kind === "ticket" && f.item.id === t.id);
                return (
                  <button
                    key={`t${t.id}`}
                    type="button"
                    onClick={() => openResult({ kind: "ticket", item: t })}
                    className={rowClass(i)}
                  >
                    <Ticket className="h-4 w-4 shrink-0 text-muted" />
                    <span className="min-w-0 flex-1 truncate text-sm">
                      {t.subject || "(no subject)"}
                    </span>
                    <span className="shrink-0 text-xs text-muted">#{t.id}</span>
                  </button>
                );
              })}
            </div>
          )}

          {showResults && results.customers.length > 0 && (
            <div>
              <p className="px-3 pb-1 pt-1 text-xs font-semibold uppercase tracking-wide text-muted">
                Customers
              </p>
              {results.customers.map((c) => {
                const i = flat.findIndex((f) => f.kind === "customer" && f.item.id === c.id);
                return (
                  <button
                    key={`c${c.id}`}
                    type="button"
                    onClick={() => openResult({ kind: "customer", item: c })}
                    className={rowClass(i)}
                  >
                    <UserRound className="h-4 w-4 shrink-0 text-muted" />
                    <span className="min-w-0 flex-1 truncate text-sm">{c.name}</span>
                    {c.company && (
                      <span className="shrink-0 truncate text-xs text-muted">{c.company}</span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
