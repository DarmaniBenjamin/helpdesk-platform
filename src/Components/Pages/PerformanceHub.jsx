import { useSearchParams } from "react-router";
import { Gauge, ChartColumn } from "lucide-react";
import Performance from "./Performance";
import Reports from "./Reports";

// Performance & Feedback and the Reports/Statistics now live together under one
// page, switched with tabs across the top (same style as the Settings tabs).
// The open tab is kept in the address (/performance?tab=reports) so a refresh
// or shared link keeps it. Only the active tab's page is mounted.
const TABS = [
  { id: "performance", label: "Performance & Feedback", short: "Performance", icon: Gauge },
  { id: "reports", label: "Reports", short: "Reports", icon: ChartColumn },
];

const PANELS = { performance: Performance, reports: Reports };

export default function PerformanceHub() {
  const [params, setParams] = useSearchParams();
  const tab = TABS.some((t) => t.id === params.get("tab"))
    ? params.get("tab")
    : TABS[0].id;
  const Panel = PANELS[tab];

  return (
    <div className="flex flex-col gap-4 sm:gap-6">
      <div
        role="tablist"
        className="flex rounded-lg border border-line bg-white p-1 text-sm sm:w-fit"
      >
        {TABS.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setParams({ tab: t.id }, { replace: true })}
              className={`flex flex-1 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-md px-4 py-2 transition active:scale-[0.97] sm:flex-none ${
                active
                  ? "bg-brand/10 font-medium text-brand"
                  : "text-muted hover:text-ink"
              }`}
            >
              <Icon className="h-4 w-4" />
              <span className="sm:hidden">{t.short}</span>
              <span className="hidden sm:inline">{t.label}</span>
            </button>
          );
        })}
      </div>

      <Panel />
    </div>
  );
}
