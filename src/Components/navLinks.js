import {
  LayoutDashboard,
  Inbox,
  BookUser,
  UserCheck,
  ClipboardCheck,
  Gauge,
  Zap,
  MessageSquareText,
  Users,
  Blocks,
  ChartColumn,
  Settings,
  CalendarDays,
  Wrench,
  Siren,
  BellRing,
  Receipt,
  Trash2,
  ShieldAlert,
  CalendarClock,
} from "lucide-react";
import { can } from "./teamRoles";

// The sidebar menu. Used by the Sidebar (to draw the links)
// and the Topbar (to show the current page's name).
// `permission` = who can see the page (see PERMISSIONS in teamRoles.js).
// Links without one are open to all staff.
export const mainLinks = [
  { label: "Dashboard", path: "/", icon: LayoutDashboard },
  { label: "Inbox", path: "/inbox", icon: Inbox },
  // Alerts from other systems (the backup gateway), not tickets
  { label: "Alerts", path: "/alerts", icon: Siren, permission: "alerts" },
  { label: "Calendar", path: "/calendar", icon: CalendarDays },
  // What's coming up over the next 7 days, pulled together in one list
  { label: "Agenda", path: "/agenda", icon: CalendarClock },
  // Everyone sees them; only Admins make them (Reminders.jsx)
  { label: "Reminders", path: "/reminders", icon: BellRing },
  { label: "Customers", path: "/customers", icon: BookUser },
  {
    label: "Ticket Assignment",
    path: "/assignment",
    icon: UserCheck,
    permission: "rules",
  },
  {
    label: "Ticket Review",
    path: "/review",
    icon: ClipboardCheck,
    permission: "review",
  },
  {
    label: "Performance & Feedback",
    path: "/performance",
    icon: Gauge,
    permission: "reports",
  },
];

export const moreLinks = [
  { label: "Knowledge Base", path: "/knowledge-base", icon: MessageSquareText },
  { label: "Team", path: "/team", icon: Users, permission: "team" },
  {
    label: "QuickBooks",
    path: "/quickbooks-invoices",
    icon: Receipt,
    permission: "integrations",
  },
  {
    label: "Deleted",
    path: "/deleted-tickets",
    icon: Trash2,
    permission: "deleteTickets",
  },
  {
    label: "Report and Statistics",
    path: "/reports",
    icon: ChartColumn,
    permission: "reports",
  },
  {
    label: "Settings",
    path: "/settings",
    icon: Settings,
    // Visible to anyone who can see at least one section of the Settings hub
    // (every staff member can at least manage their own integrations).
    visible: (role) => settingsSections.some((s) => allowedSection(role, s)),
  },
];

// The Settings hub's own sub-menu. These pages used to sit in the sidebar;
// they now live under Settings to keep the sidebar to day-to-day work.
// Each has its own address so it can still be linked to directly. QuickBooks
// is shown nested under Integrations (it is one). Order = sub-menu order.
export const settingsSections = [
  { label: "General", path: "/settings/general", icon: Settings, permission: "settings" },
  {
    label: "Integrations",
    path: "/settings/integrations",
    icon: Blocks,
    // Everyone on the team: agents see only their own email and WhatsApp
    // (MyIntegrations.jsx), Admins everything. The QuickBooks connection lives
    // on this page; the QuickBooks invoices page stays in the main sidebar.
    permission: "ownIntegrations",
  },
  { label: "Automation", path: "/settings/automation", icon: Zap, permission: "rules" },
  {
    label: "Maintenance",
    path: "/settings/maintenance",
    icon: Wrench,
    permission: "maintenance",
  },
  {
    label: "Sign-in & Activity",
    path: "/settings/sign-in",
    icon: ShieldAlert,
    permission: "securityLog",
  },
];

function allowedSection(role, section) {
  return !section.permission || can(role, section.permission);
}

// The Settings sections this access level is allowed to see, in order.
export function settingsSectionsFor(role) {
  return settingsSections.filter((s) => allowedSection(role, s));
}

// Only the links this access level is allowed to see
export function linksFor(links, role) {
  return links.filter((l) =>
    l.visible ? l.visible(role) : !l.permission || can(role, l.permission),
  );
}

// Can this access level open the page at this address?
export function canOpen(role, pathname) {
  // The Settings hub: /settings is reachable if any section is; each
  // /settings/<section> is gated by that section's own permission.
  if (pathname === "/settings")
    return settingsSections.some((s) => allowedSection(role, s));
  if (pathname.startsWith("/settings/")) {
    const section = settingsSections.find((s) => s.path === pathname);
    return section ? allowedSection(role, section) : false;
  }
  const link = [...mainLinks, ...moreLinks].find((l) => l.path === pathname);
  return !link?.permission || can(role, link.permission);
}

// Turns a URL like "/inbox" or "/tickets/4821" into a page name
export function getPageTitle(pathname) {
  if (pathname === "/settings") return "Settings";
  const section = settingsSections.find((s) => s.path === pathname);
  if (section) return section.label;
  const link = [...mainLinks, ...moreLinks].find((l) => l.path === pathname);
  if (link) return link.label;
  if (pathname.startsWith("/tickets/"))
    return `Ticket #${pathname.split("/")[2]}`;
  if (pathname.startsWith("/customers/")) return "Customer";
  if (pathname === "/profile") return "My profile";
  if (pathname === "/email-review") return "Email review";
  if (pathname === "/login") return "Login";
  return "Page not found";
}
