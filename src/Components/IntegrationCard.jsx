import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { OnOffPill } from "./integrationParts";

// One row in the Integrations list: like a line in the Inbox. Collapsed,
// it shows just the icon, the name, and whether it's On or Off. Click it
// to open the full settings underneath. `on` is the integration's own
// live status; `children` is everything that was in the card before.
export default function IntegrationCard({
  id,
  icon: Icon,
  iconClass = "bg-brand/10 text-brand",
  title,
  on,
  defaultOpen = false,
  children,
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section
      id={id}
      className="scroll-mt-20 overflow-hidden rounded-xl border border-line bg-white"
    >
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full cursor-pointer items-center gap-3 px-4 py-2.5 text-left transition hover:bg-page/60"
      >
        <div
          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${iconClass}`}
        >
          <Icon className="h-4 w-4" />
        </div>
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">
          {title}
        </h2>
        <OnOffPill on={on} />
        <ChevronDown
          className={`h-5 w-5 shrink-0 text-muted transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>
      {open && (
        <div className="flex flex-col gap-5 border-t border-line p-4 sm:p-6">
          {children}
        </div>
      )}
    </section>
  );
}
