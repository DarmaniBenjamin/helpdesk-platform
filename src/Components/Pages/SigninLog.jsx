import { useEffect, useState } from "react";
import {
  ShieldAlert,
  Search,
  TriangleAlert,
  CheckCircle2,
  XCircle,
  LogOut,
  MapPin,
  Monitor,
} from "lucide-react";
import Droplets from "../Droplets";
import { api } from "../../api";

// The sign-in log (server/src/signinLog.js): every successful sign-in, wrong
// password / wrong 2FA code, and sign-out, with the IP address and the place
// it was looked up to, and the device. Admins and the Super Admin only. It's
// here so that if an account is ever broken into, there's a who / when /
// where / IP to investigate from.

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

// "City, Region, Country" with the empty parts left out. "Local" for an
// address on the office/home network. A blank means the lookup didn't resolve.
function place(row) {
  if (row.country === "Local") return "Local network";
  const parts = [row.city, row.region, row.country].filter(Boolean);
  return parts.join(", ");
}

// A short, readable name for the device from its user-agent string, e.g.
// "Chrome on Windows". Best-effort — an unknown one just shows "—".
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

function Entry({ row }) {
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

export default function SigninLog() {
  const [entries, setEntries] = useState(null);
  const [error, setError] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [nextBefore, setNextBefore] = useState(null);

  // Filters
  const [q, setQ] = useState("");
  const [event, setEvent] = useState("");
  const [days, setDays] = useState("");

  // Load the first page whenever a filter changes (search is debounced so it
  // doesn't fire on every keystroke). setState only runs in .then/.catch.
  useEffect(() => {
    let on = true;
    const params = new URLSearchParams();
    if (event) params.set("event", event);
    if (days) params.set("days", days);
    if (q.trim()) params.set("q", q.trim());
    const timer = setTimeout(() => {
      if (!on) return;
      // Reset inside the (async) timeout, not in the effect body, so a filter
      // change shows the loading state without a synchronous cascading render.
      setEntries(null);
      setError("");
      api(`/signin-log?${params.toString()}`)
        .then((d) => {
          if (!on) return;
          setEntries(d.entries);
          setHasMore(d.hasMore);
          setNextBefore(d.nextBefore);
        })
        .catch((err) => on && setError(err.message));
    }, q ? 300 : 0);
    return () => {
      on = false;
      clearTimeout(timer);
    };
  }, [q, event, days]);

  function loadMore() {
    setLoadingMore(true);
    const params = new URLSearchParams();
    if (event) params.set("event", event);
    if (days) params.set("days", days);
    if (q.trim()) params.set("q", q.trim());
    if (nextBefore) params.set("before", String(nextBefore));
    api(`/signin-log?${params.toString()}`)
      .then((d) => {
        setEntries((list) => [...(list ?? []), ...d.entries]);
        setHasMore(d.hasMore);
        setNextBefore(d.nextBefore);
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoadingMore(false));
  }

  return (
    <div className="flex flex-col gap-4 sm:gap-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-semibold sm:text-3xl">
          <ShieldAlert className="h-6 w-6 text-muted" />
          Sign-in Log
        </h1>
        <p className="mt-1 text-sm text-muted">
          Every sign-in, failed attempt and sign-out, with the IP address, the
          place it came from, and the device. If an account is ever broken into,
          this is where to start investigating.
        </p>
      </div>

      {/* Filters */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search by name, email, IP or place…"
            className="w-full rounded-lg border border-line bg-white py-2 pl-9 pr-3 text-sm outline-none focus:border-brand"
          />
        </div>
        <select
          value={event}
          onChange={(e) => setEvent(e.target.value)}
          className="rounded-lg border border-line bg-white px-3 py-2 text-sm outline-none focus:border-brand"
        >
          <option value="">All events</option>
          <option value="success">Signed in</option>
          <option value="failed">Failed attempts</option>
          <option value="logout">Signed out</option>
        </select>
        <select
          value={days}
          onChange={(e) => setDays(e.target.value)}
          className="rounded-lg border border-line bg-white px-3 py-2 text-sm outline-none focus:border-brand"
        >
          <option value="">Any time</option>
          <option value="1">Last 24 hours</option>
          <option value="7">Last 7 days</option>
          <option value="30">Last 30 days</option>
          <option value="90">Last 90 days</option>
        </select>
      </div>

      {error && (
        <p className="flex items-start gap-2 rounded-lg bg-red-50 p-3 text-sm text-red-600">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
          {error}
        </p>
      )}

      {!entries && !error && (
        <p className="flex items-center gap-2 text-sm text-muted">
          <Droplets className="h-4 w-4" />
          Loading…
        </p>
      )}

      {entries && entries.length === 0 && (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-line bg-white p-8 text-center">
          <ShieldAlert className="h-8 w-8 text-muted" />
          <p className="font-medium">Nothing to show</p>
          <p className="text-sm text-muted">
            No sign-in activity matches these filters yet.
          </p>
        </div>
      )}

      {entries && entries.length > 0 && (
        <div className="flex flex-col gap-2">
          {entries.map((row) => (
            <Entry key={row.id} row={row} />
          ))}
        </div>
      )}

      {hasMore && (
        <div className="flex justify-center">
          <button
            type="button"
            onClick={loadMore}
            disabled={loadingMore}
            className="rounded-lg border border-line px-4 py-2 text-sm font-medium text-brand transition hover:bg-brand/5 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {loadingMore ? "Loading…" : "Load more"}
          </button>
        </div>
      )}
    </div>
  );
}
