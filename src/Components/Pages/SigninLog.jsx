import { useEffect, useRef, useState } from "react";
import {
  ShieldAlert,
  Search,
  TriangleAlert,
  CheckCircle2,
  XCircle,
  LogOut,
  MapPin,
  Monitor,
  FileText,
} from "lucide-react";
import Droplets from "../Droplets";
import { api } from "../../api";
import { getPageTitle } from "../navLinks";
import { onLiveEvent } from "../liveEvents";
import Pagination from "../Pagination";
import { PAGE_SIZES } from "../paging";

// The Sign-in & Activity log (server/src/signinLog.js and activityLog.js):
// the security trail for the helpdesk, in two tabs —
//   Sign-ins:      every sign-in, failed password/2FA attempt and sign-out,
//                  with the IP, the place looked up from it, and the device.
//   Page activity: where staff go while signed in (one row per page they move
//                  to), with the IP.
// Admins and the Super Admin only. New rows stream in live, and the list is
// split into pages (Prev / Next) like the Customers and Inbox pages.

const EVENTS = {
  success: {
    label: "Signed in",
    icon: CheckCircle2,
    badge: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  },
  failed: {
    label: "Failed",
    icon: XCircle,
    badge: "bg-red-50 text-red-700 ring-red-200",
  },
  logout: {
    label: "Signed out",
    icon: LogOut,
    badge: "bg-slate-100 text-slate-600 ring-slate-200",
  },
};

function when(ms) {
  if (!ms) return "";
  return new Date(ms).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

// "City, Region, Country" with empty parts left out. "Local" for an address on
// the office/home network. Blank means the lookup didn't resolve.
function place(row) {
  if (row.country === "Local") return "Local network";
  return [row.city, row.region, row.country].filter(Boolean).join(", ");
}

// A short, readable name for the device from its user-agent, e.g. "Chrome on
// Windows". Best-effort — an unknown one just shows nothing.
function device(ua) {
  if (!ua) return "";
  let browser = "";
  if (/edg/i.test(ua)) browser = "Edge";
  else if (/opr|opera/i.test(ua)) browser = "Opera";
  else if (/chrome|crios/i.test(ua)) browser = "Chrome";
  else if (/firefox|fxios/i.test(ua)) browser = "Firefox";
  else if (/safari/i.test(ua)) browser = "Safari";

  let os = "";
  if (/windows/i.test(ua)) os = "Windows";
  else if (/iphone|ipad|ios/i.test(ua)) os = "iOS";
  else if (/mac os x|macintosh/i.test(ua)) os = "Mac";
  else if (/android/i.test(ua)) os = "Android";
  else if (/linux/i.test(ua)) os = "Linux";

  if (browser && os) return `${browser} on ${os}`;
  return browser || os || "";
}

// Would a brand-new live row show in the current view? (A new row is always
// "now", so the time filter never excludes it — only event and search do.)
// Used only to decide whether a live event is worth refreshing page 1 for.
function matchesSignin(row, { q, event }) {
  if (event && row.event !== event) return false;
  if (!q.trim()) return true;
  const n = q.trim().toLowerCase();
  return [row.email, row.name, row.ip, row.city, row.country].some((v) =>
    (v || "").toLowerCase().includes(n),
  );
}
function matchesActivity(row, { q }) {
  if (!q.trim()) return true;
  const n = q.trim().toLowerCase();
  return [row.name, row.path, row.ip].some((v) =>
    (v || "").toLowerCase().includes(n),
  );
}

// ---------- The data: shared loader for both tabs ----------
//
// Loads one page whenever the page, page size or a filter changes (search is
// debounced). When a matching new row streams in on the live connection and
// we're on page 1, it refreshes that page (throttled) so the newest shows
// without a manual refresh. setState only ever runs in .then/.catch or an
// event callback, never synchronously in an effect body.
function useLogFeed(base, filters, liveEvent, matches, name) {
  const { q, event, days } = filters;
  const [entries, setEntries] = useState(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSizeState] = useState(() => {
    try {
      const s = Number(localStorage.getItem(`page-size:${name}`));
      return PAGE_SIZES.includes(s) ? s : PAGE_SIZES[0];
    } catch {
      return PAGE_SIZES[0];
    }
  });
  const [nonce, setNonce] = useState(0); // bumped to force a reload (live)

  // The live subscription reads the latest filters and page without
  // resubscribing. Kept current in an effect (refs aren't written in render).
  const filtersRef = useRef(filters);
  const pageRef = useRef(page);
  const lastReload = useRef(0);
  useEffect(() => {
    filtersRef.current = filters;
    pageRef.current = page;
  });

  function setPageSize(size) {
    setPageSizeState(size);
    try {
      localStorage.setItem(`page-size:${name}`, String(size));
    } catch {
      // private browsing: it just isn't remembered
    }
    setPage(1);
  }

  useEffect(() => {
    let on = true;
    const params = new URLSearchParams();
    if (event) params.set("event", event);
    if (days) params.set("days", days);
    if (q.trim()) params.set("q", q.trim());
    params.set("page", String(page));
    params.set("pageSize", String(pageSize));
    const timer = setTimeout(
      () => {
        if (!on) return;
        setEntries(null);
        setError("");
        api(`${base}?${params.toString()}`)
          .then((d) => {
            if (!on) return;
            setEntries(d.entries);
            setTotal(d.total);
          })
          .catch((err) => on && setError(err.message));
      },
      q ? 300 : 0,
    );
    return () => {
      on = false;
      clearTimeout(timer);
    };
  }, [base, q, event, days, page, pageSize, nonce]);

  useEffect(() => {
    return onLiveEvent(liveEvent, (row) => {
      if (pageRef.current !== 1) return; // leave later pages steady
      if (!matches(row, filtersRef.current)) return;
      const now = Date.now();
      if (now - lastReload.current < 1500) return; // throttle bursts
      lastReload.current = now;
      setNonce((x) => x + 1);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveEvent]);

  return { entries, total, error, page, pageSize, setPage, setPageSize };
}

// ---------- Small shared pieces ----------

function SearchBox({ value, onChange, placeholder }) {
  return (
    <div className="relative flex-1">
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full rounded-lg border border-line bg-white py-2 pl-9 pr-3 text-sm outline-none focus:border-brand"
      />
    </div>
  );
}

function DaysSelect({ value, onChange }) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="rounded-lg border border-line bg-white px-3 py-2 text-sm outline-none focus:border-brand"
    >
      <option value="">Any time</option>
      <option value="1">Last 24 hours</option>
      <option value="7">Last 7 days</option>
      <option value="30">Last 30 days</option>
      <option value="90">Last 90 days</option>
    </select>
  );
}

function Feedback({ entries, error, emptyText }) {
  if (error)
    return (
      <p className="flex items-start gap-2 rounded-lg bg-red-50 p-3 text-sm text-red-600">
        <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
        {error}
      </p>
    );
  if (!entries)
    return (
      <p className="flex items-center gap-2 text-sm text-muted">
        <Droplets className="h-4 w-4" />
        Loading…
      </p>
    );
  if (entries.length === 0)
    return (
      <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-line bg-white p-8 text-center">
        <ShieldAlert className="h-8 w-8 text-muted" />
        <p className="font-medium">Nothing to show</p>
        <p className="text-sm text-muted">{emptyText}</p>
      </div>
    );
  return null;
}

// ---------- Tab 1: sign-ins ----------

function SigninEntry({ row }) {
  const e = EVENTS[row.event] ?? EVENTS.logout;
  const Icon = e.icon;
  const dev = device(row.userAgent);
  const loc = place(row);
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-line bg-white p-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-start gap-3">
        <span
          className={`mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${e.badge}`}
        >
          <Icon className="h-3.5 w-3.5" />
          {e.label}
        </span>
        <div className="min-w-0">
          <p className="truncate font-medium">
            {row.name || row.email || "Unknown"}
          </p>
          <p className="truncate text-sm text-muted">
            {row.name && row.email ? row.email : null}
            {row.reason ? (
              <>
                {row.name && row.email ? " · " : null}
                {row.reason}
              </>
            ) : null}
          </p>
        </div>
      </div>
      <div className="flex shrink-0 flex-col gap-0.5 text-sm sm:items-end">
        <span className="flex items-center gap-1 text-muted">
          <MapPin className="h-3.5 w-3.5 shrink-0" />
          {loc || "Location unknown"}
          {row.ip ? <span className="text-muted/70"> · {row.ip}</span> : null}
        </span>
        <span className="flex items-center gap-2 text-muted">
          {dev ? (
            <span className="flex items-center gap-1">
              <Monitor className="h-3.5 w-3.5 shrink-0" />
              {dev}
            </span>
          ) : null}
          <span className="whitespace-nowrap">{when(row.at)}</span>
        </span>
      </div>
    </div>
  );
}

function SigninsTab() {
  const [q, setQ] = useState("");
  const [event, setEvent] = useState("");
  const [days, setDays] = useState("");
  const feed = useLogFeed(
    "/signin-log",
    { q, event, days },
    "signin-log",
    matchesSignin,
    "signin-log",
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <SearchBox
          value={q}
          onChange={(v) => {
            setQ(v);
            feed.setPage(1);
          }}
          placeholder="Search by name, email, IP or place…"
        />
        <select
          value={event}
          onChange={(e) => {
            setEvent(e.target.value);
            feed.setPage(1);
          }}
          className="rounded-lg border border-line bg-white px-3 py-2 text-sm outline-none focus:border-brand"
        >
          <option value="">All events</option>
          <option value="success">Signed in</option>
          <option value="failed">Failed attempts</option>
          <option value="logout">Signed out</option>
        </select>
        <DaysSelect
          value={days}
          onChange={(v) => {
            setDays(v);
            feed.setPage(1);
          }}
        />
      </div>

      <Feedback
        entries={feed.entries}
        error={feed.error}
        emptyText="No sign-in activity matches these filters yet."
      />
      {feed.entries && feed.entries.length > 0 && (
        <>
          <div className="flex flex-col gap-2">
            {feed.entries.map((row) => (
              <SigninEntry key={row.id} row={row} />
            ))}
          </div>
          <Pagination
            page={feed.page}
            pageSize={feed.pageSize}
            total={feed.total}
            onPage={feed.setPage}
            onPageSize={feed.setPageSize}
            what="sign-ins"
          />
        </>
      )}
    </div>
  );
}

// ---------- Tab 2: page activity ----------

function ActivityEntry({ row }) {
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-line bg-white p-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-start gap-3">
        <span className="mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-full bg-sky-50 px-2 py-0.5 text-xs font-medium text-sky-700 ring-1 ring-inset ring-sky-200">
          <FileText className="h-3.5 w-3.5" />
          {getPageTitle(row.path)}
        </span>
        <div className="min-w-0">
          <p className="truncate font-medium">{row.name || "Unknown"}</p>
          <p className="truncate text-sm text-muted">{row.path}</p>
        </div>
      </div>
      <div className="flex shrink-0 flex-col gap-0.5 text-sm sm:items-end">
        {row.ip ? (
          <span className="flex items-center gap-1 text-muted">
            <MapPin className="h-3.5 w-3.5 shrink-0" />
            {row.ip}
          </span>
        ) : null}
        <span className="whitespace-nowrap text-muted">{when(row.at)}</span>
      </div>
    </div>
  );
}

function ActivityTab() {
  const [q, setQ] = useState("");
  const [days, setDays] = useState("");
  const feed = useLogFeed(
    "/activity-log",
    { q, event: "", days },
    "activity-log",
    matchesActivity,
    "activity-log",
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <SearchBox
          value={q}
          onChange={(v) => {
            setQ(v);
            feed.setPage(1);
          }}
          placeholder="Search by name, page or IP…"
        />
        <DaysSelect
          value={days}
          onChange={(v) => {
            setDays(v);
            feed.setPage(1);
          }}
        />
      </div>

      <Feedback
        entries={feed.entries}
        error={feed.error}
        emptyText="No page activity matches these filters yet."
      />
      {feed.entries && feed.entries.length > 0 && (
        <>
          <div className="flex flex-col gap-2">
            {feed.entries.map((row) => (
              <ActivityEntry key={row.id} row={row} />
            ))}
          </div>
          <Pagination
            page={feed.page}
            pageSize={feed.pageSize}
            total={feed.total}
            onPage={feed.setPage}
            onPageSize={feed.setPageSize}
            what="page visits"
          />
        </>
      )}
    </div>
  );
}

// ---------- The page ----------

export default function SigninLog() {
  const [tab, setTab] = useState("signins");

  const tabClass = (name) =>
    `rounded-lg px-3 py-1.5 text-sm font-medium transition ${
      tab === name ? "bg-brand/10 text-brand" : "text-muted hover:bg-black/5"
    }`;

  return (
    <div className="flex flex-col gap-4 sm:gap-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-semibold sm:text-3xl">
          <ShieldAlert className="h-6 w-6 text-muted" />
          Sign-in &amp; Activity
        </h1>
        <p className="mt-1 text-sm text-muted">
          The security trail for the helpdesk: who signed in (and failed
          attempts), and where staff go while signed in — each with the IP
          address it came from. If an account is ever broken into, this is where
          to start investigating.
        </p>
      </div>

      <div className="flex gap-1 self-start rounded-xl border border-line bg-white p-1">
        <button type="button" onClick={() => setTab("signins")} className={tabClass("signins")}>
          Sign-ins
        </button>
        <button type="button" onClick={() => setTab("activity")} className={tabClass("activity")}>
          Page activity
        </button>
      </div>

      {tab === "signins" ? <SigninsTab /> : <ActivityTab />}
    </div>
  );
}
