import { NavLink, Navigate, Outlet } from "react-router";
import { Settings as SettingsIcon } from "lucide-react";
import { settingsSectionsFor } from "./navLinks";
import useData from "../useData";

// The Settings hub: one place for the admin/config pages that used to clutter
// the sidebar (General, Integrations + QuickBooks, Automation, Maintenance,
// Sign-in & Activity). A sub-menu on the left (tabs on narrow screens) picks
// the section; the section itself renders in the Outlet. Each section has its
// own address, and only the sections this person may see are shown.

// /settings on its own sends you to your first available section.
export function SettingsIndex() {
  const { me } = useData();
  const allowed = settingsSectionsFor(me?.role);
  return <Navigate to={allowed[0]?.path ?? "/"} replace />;
}

export default function SettingsLayout() {
  const { me } = useData();
  const allowed = settingsSectionsFor(me?.role);

  return (
    <div className="flex flex-col gap-4 sm:gap-6">
      <h1 className="flex items-center gap-2 text-2xl font-semibold sm:text-3xl">
        <SettingsIcon className="h-6 w-6 text-muted" />
        Settings
      </h1>

      <div className="flex flex-col gap-6 lg:flex-row">
        {/* Sub-menu: a row that scrolls sideways on phones, a column on desktop */}
        <nav className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1 lg:mx-0 lg:w-56 lg:shrink-0 lg:flex-col lg:overflow-visible lg:px-0 lg:pb-0">
          {allowed.map((s) => {
            const Icon = s.icon ?? SettingsIcon;
            return (
              <NavLink
                key={s.path}
                to={s.path}
                className={({ isActive }) =>
                  `flex items-center gap-2 whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium transition ${
                    s.child ? "lg:pl-9" : ""
                  } ${
                    isActive
                      ? "bg-brand/10 text-brand"
                      : "text-muted hover:bg-black/5"
                  }`
                }
              >
                <Icon className="h-4 w-4 shrink-0" />
                {s.label}
              </NavLink>
            );
          })}
        </nav>

        <div className="min-w-0 flex-1">
          <Outlet />
        </div>
      </div>
    </div>
  );
}
