import { Suspense, lazy } from "react";
import { Routes, Route, Navigate } from "react-router";
import StaffLayout from "./Components/StaffLayout";
import PortalLayout from "./Components/Portal/PortalLayout";
import LoadingScreen from "./Components/LoadingScreen";
import ScrollToTop from "./Components/ScrollToTop";
import ConfirmGate from "./Components/ConfirmGate";

// Each page is its own small file that's only downloaded when it's first
// opened ("lazy"), instead of the whole app downloading at once. So the
// sign-in page and the website request form open quickly, and the charts
// on Reports only load if someone goes there. Once a page has been opened
// it's kept, so moving back to it is instant.
const Dashboard = lazy(() => import("./Components/Pages/Dashboard"));
const Inbox = lazy(() => import("./Components/Pages/Inbox"));
const Customers = lazy(() => import("./Components/Pages/Customers"));
const TicketDetail = lazy(() => import("./Components/Pages/TicketDetail"));
const CustomerDetail = lazy(() => import("./Components/Pages/CustomerDetail"));
const TicketReviewHub = lazy(() => import("./Components/Pages/TicketReviewHub"));
const TicketAssignment = lazy(
  () => import("./Components/Pages/TicketAssignment"),
);
const Automation = lazy(() => import("./Components/Pages/Automation"));
const KnowledgeBase = lazy(() => import("./Components/Pages/KnowledgeBase"));
const PerformanceHub = lazy(() => import("./Components/Pages/PerformanceHub"));
const Team = lazy(() => import("./Components/Pages/Team"));
const Profile = lazy(() => import("./Components/Pages/Profile"));
const Settings = lazy(() => import("./Components/Pages/Settings"));
const SettingsLayout = lazy(() => import("./Components/SettingsLayout"));
const SettingsIndex = lazy(() =>
  import("./Components/SettingsLayout").then((m) => ({ default: m.SettingsIndex })),
);
const Login = lazy(() => import("./Components/Pages/Login"));
const AcceptInvite = lazy(() => import("./Components/Pages/AcceptInvite"));
const ResetPassword = lazy(() => import("./Components/Pages/ResetPassword"));
const Feedback = lazy(() => import("./Components/Pages/Feedback"));
const EmailReview = lazy(() => import("./Components/Pages/EmailReview"));
const SetupOwner = lazy(() => import("./Components/Pages/SetupOwner"));
const Calendar = lazy(() => import("./Components/Pages/Calendar"));
const RequestForm = lazy(() => import("./Components/Pages/RequestForm"));
const PortalHome = lazy(() => import("./Components/Portal/PortalHome"));
const PortalNewRequest = lazy(
  () => import("./Components/Portal/PortalNewRequest"),
);
const PortalTicket = lazy(() => import("./Components/Portal/PortalTicket"));
const Integrations = lazy(() => import("./Components/Pages/Integrations"));
const ComingSoon = lazy(() => import("./Components/Pages/ComingSoon"));
const Maintenance = lazy(() => import("./Components/Pages/Maintenance"));
const SigninLog = lazy(() => import("./Components/Pages/SigninLog"));
const Alerts = lazy(() => import("./Components/Pages/Alerts"));
const Reminders = lazy(() => import("./Components/Pages/Reminders"));
const DeletedTickets = lazy(() => import("./Components/Pages/DeletedTickets"));
const QuickBooksInvoices = lazy(
  () => import("./Components/Pages/QuickBooksInvoices"),
);

// Three parts:
// 1. Pages anyone can open: sign in, accepting an invite, and the
//    public request form (/request, also for putting on another website)
// 2. The customer portal (/portal/...), for customers
// 3. Everything else, for staff, inside the sidebar layout
// (Inside the two layouts, a page that's still downloading shows a small
// spinner in the page area; see StaffLayout and PortalLayout.)
export default function App() {
  return (
    <>
      <ScrollToTop />
      {/* Asks for the emailed code before important actions (confirm.js) */}
      <ConfirmGate />
      <Suspense fallback={<LoadingScreen />}>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/welcome/:id" element={<AcceptInvite />} />
          <Route path="/reset/:token" element={<ResetPassword />} />
          <Route path="/feedback/:token" element={<Feedback />} />
          <Route path="/setup/:code" element={<SetupOwner />} />
          <Route path="/request" element={<RequestForm />} />

          <Route path="/portal" element={<PortalLayout />}>
            <Route index element={<PortalHome />} />
            <Route path="new" element={<PortalNewRequest />} />
            <Route path="tickets/:id" element={<PortalTicket />} />
            <Route path="profile" element={<Profile />} />
          </Route>

          <Route element={<StaffLayout />}>
            <Route path="/" element={<Dashboard />} />
            <Route path="/inbox" element={<Inbox />} />
            <Route path="/email-review" element={<EmailReview />} />
            <Route path="/calendar" element={<Calendar />} />
            <Route
              path="/agenda"
              element={<Navigate to="/review?tab=agenda" replace />}
            />
            <Route path="/customers" element={<Customers />} />
            <Route path="/customers/:id" element={<CustomerDetail />} />
            <Route path="/assignment" element={<TicketAssignment />} />
            <Route path="/review" element={<TicketReviewHub />} />
            {/* The old address of this page */}
            <Route path="/topics" element={<Navigate to="/review" replace />} />
            <Route path="/performance" element={<PerformanceHub />} />
            <Route path="/knowledge-base" element={<KnowledgeBase />} />
            <Route
              path="/team"
              element={<Navigate to="/settings/team" replace />}
            />
            <Route
              path="/reports"
              element={<Navigate to="/performance?tab=reports" replace />}
            />
            <Route path="/alerts" element={<Alerts />} />
            <Route path="/reminders" element={<Reminders />} />
            <Route path="/deleted-tickets" element={<DeletedTickets />} />
            <Route path="/profile" element={<Profile />} />

            {/* The Settings hub and its sections */}
            <Route path="/settings" element={<SettingsLayout />}>
              <Route index element={<SettingsIndex />} />
              <Route path="general" element={<Settings />} />
              <Route path="team" element={<Team />} />
              <Route path="integrations" element={<Integrations />} />
              <Route path="automation" element={<Automation />} />
              <Route path="maintenance" element={<Maintenance />} />
              <Route path="sign-in" element={<SigninLog />} />
            </Route>

            {/* Old addresses, now sections of Settings — kept so existing
                links and bookmarks still work */}
            <Route
              path="/automation"
              element={<Navigate to="/settings/automation" replace />}
            />
            <Route
              path="/integrations"
              element={<Navigate to="/settings/integrations" replace />}
            />
            <Route
              path="/email"
              element={<Navigate to="/settings/integrations" replace />}
            />
            <Route
              path="/maintenance"
              element={<Navigate to="/settings/maintenance" replace />}
            />
            <Route
              path="/signin-log"
              element={<Navigate to="/settings/sign-in" replace />}
            />
            <Route
              path="/quickbooks-invoices"
              element={<QuickBooksInvoices />}
            />
            <Route path="/tickets/:id" element={<TicketDetail />} />
            <Route path="*" element={<ComingSoon title="Page not found" />} />
          </Route>
        </Routes>
      </Suspense>
    </>
  );
}
