import { useEffect } from "react";
import { NavLink } from "react-router";
import { X } from "lucide-react";
import Logo from "./Logo";
import { APP_NAME } from "../brand";
import { mainLinks, moreLinks, linksFor } from "./navLinks";
import useData from "../useData";

// badge: { open, critical } (Alerts): how many are open, red if any are critical
function SidebarLink({ link, onClick, collapsed, badge }) {
  const Icon = link.icon;

  return (
    <li>
      <NavLink
        to={link.path}
        end={link.path === "/"}
        onClick={onClick}
        title={collapsed ? link.label : undefined}
        className={({ isActive }) =>
          `group relative flex h-10 items-center gap-3 rounded-lg px-3 text-sm transition-all duration-200 active:scale-[0.97] ${
            collapsed ? "lg:mx-auto lg:w-10 lg:justify-center lg:px-0" : ""
          } ${
            isActive
              ? "bg-brand/10 font-medium text-brand shadow-[0_0_22px_-8px_var(--color-brand)] ring-1 ring-brand/30"
              : "text-muted hover:bg-brand/10 hover:text-brand"
          }`
        }
      >
        {({ isActive }) => (
          <>
            <span
              className={`absolute left-0 top-1/2 h-5 w-1 -translate-y-1/2 rounded-r-full bg-brand transition-all duration-300 ${
                collapsed ? "lg:hidden" : ""
              } ${isActive ? "scale-y-100 opacity-100" : "scale-y-0 opacity-0"}`}
            />
            {/* shrink-0: a long name (Performance & Feedback) never
                squeezes the icon away, e.g. when the menu has a scrollbar */}
            <Icon
              className={`h-[18px] w-[18px] shrink-0 transition-transform duration-200 ${
                isActive ? "scale-110" : "group-hover:scale-110"
              }`}
            />
            <span
              className={`min-w-0 truncate whitespace-nowrap transition-transform duration-200 group-hover:translate-x-0.5 ${
                collapsed ? "lg:hidden" : ""
              }`}
            >
              {link.label}
            </span>
            {badge?.open > 0 && (
              <span
                className={`ml-auto rounded-full px-1.5 py-0.5 text-[11px] font-semibold leading-none text-white ${
                  badge.critical > 0 ? "bg-red-500" : "bg-amber-500"
                } ${collapsed ? "lg:absolute lg:right-1 lg:top-1" : ""}`}
                aria-label={`${badge.open} open`}
              >
                {badge.open > 99 ? "99+" : badge.open}
              </span>
            )}
          </>
        )}
      </NavLink>
    </li>
  );
}

export default function Sidebar({ open, onClose, collapsed }) {
  const { me, alertCount } = useData();
  // Close the menu when Escape is pressed
  useEffect(() => {
    function handleKey(e) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [onClose]);

  return (
    <>
      {/* Dark background behind the open menu (phones/tablets only) */}
      <div
        onClick={onClose}
        className={`fixed inset-0 z-40 bg-ink/40 backdrop-blur-sm transition-opacity duration-300 lg:hidden ${
          open ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
      />

      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-70 flex-col border-r border-line bg-white transition-all duration-300 lg:relative lg:translate-x-0 ${
          open ? "translate-x-0" : "-translate-x-full"
        } ${collapsed ? "lg:w-16" : "lg:w-70"}`}
      >
        <div
          className={`flex h-16 items-center gap-2 px-5 ${collapsed ? "lg:justify-center lg:px-0" : ""}`}
        >
          <Logo className="h-8 w-8" />
          <span
            className={`whitespace-nowrap text-lg font-semibold ${collapsed ? "lg:hidden" : ""}`}
          >
            {APP_NAME}
          </span>
          <button
            aria-label="Close menu"
            onClick={onClose}
            className="ml-auto cursor-pointer rounded-lg p-2 text-muted transition hover:bg-brand/10 hover:text-brand lg:hidden"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav
          className={`flex-1 overflow-y-auto overflow-x-hidden px-6 py-3 ${collapsed ? "lg:px-3" : ""}`}
        >
          <ul className="flex flex-col gap-1">
            {/* Only the pages this person is allowed to open */}
            {linksFor(mainLinks, me.role).map((link) => (
              <SidebarLink
                key={link.path}
                link={link}
                onClick={onClose}
                collapsed={collapsed}
                badge={link.path === "/alerts" ? alertCount : null}
              />
            ))}
          </ul>

          <hr className="my-3 border-line" />

          <ul className="flex flex-col gap-1">
            {linksFor(moreLinks, me.role).map((link) => (
              <SidebarLink
                key={link.path}
                link={link}
                onClick={onClose}
                collapsed={collapsed}
              />
            ))}
          </ul>
        </nav>
      </aside>
    </>
  );
}
