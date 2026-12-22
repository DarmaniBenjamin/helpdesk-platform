// The server. It answers the front end's requests at /api/..., reads and
// writes the database, and on the live site (Render) it also serves the
// website itself, so everything comes from one address.
//
// Run with: npm run dev   (restarts by itself when you save a file)
// On a live site, npm start runs start.js, which updates the database
// first and then starts this.
import "./config.js"; // .env files, hosting presets, the database link
import express from "express";
import fs from "node:fs";
import path from "node:path";
import { eq, sql } from "drizzle-orm";
import { db } from "./db/index.js";
import { explainDatabaseError } from "./config.js";
import { tickets } from "./db/schema.js";
import { authRouter, loadSession } from "./auth.js";
import { twoFactorRouter } from "./twoFactor.js";
import { signinLogRouter } from "./signinLog.js";
import { activityLogRouter } from "./activityLog.js";
import { confirmRouter, requireConfirmation } from "./confirm.js";
import {
  teamRouter,
  meRouter,
  inviteRouter,
  departmentsRouter,
} from "./team.js";
import { customersRouter } from "./customers.js";
import { ticketsRouter, startTrashPurge } from "./tickets.js";
import { answersRouter } from "./answers.js";
import { rulesRouter, automationsRouter, settingsRouter } from "./setup.js";
import { importRouter } from "./import.js";
import { driveRouter } from "./driveStorage.js";
import { liveRouter, sendToEveryone } from "./live.js";
import {
  attachmentsRouter,
  startFileCleanUp,
  UPLOAD_DIR,
} from "./attachments.js";
import { KEY_FILE } from "./secrets.js";
import { startAutomations } from "./automation.js";
import { backupRouter, startAutomaticBackups } from "./backup.js";
import { offsiteRouter, startOffsiteCopies } from "./offsite.js";
import { setupOwnerRouter } from "./setup-owner.js";
import { jobsRouter, startJobReminders } from "./jobs.js";
import {
  quickbooksRouter,
  ticketInvoiceRouter,
  startQuickbooksInvoices,
} from "./quickbooks.js";
import { remindersRouter, startReminders } from "./reminders.js";
import {
  recurringTicketsRouter,
  startRecurringTickets,
} from "./recurringTickets.js";
import { locationRouter } from "./location.js";
import { freshdeskRouter } from "./freshdesk.js";
import { freshdeskImportRouter } from "./freshdeskImport.js";
import { customerLocationsRouter } from "./customerLocations.js";
import { slaRouter } from "./sla.js";
import { requestsRouter } from "./requests.js";
import { domainsRouter, seedSiteDomains } from "./domains.js";
import { startCaddySync } from "./caddy.js";
import { emailRouter, reviewRouter, startEmailChecks } from "./email.js";
import {
  feedbackRouter,
  passwordRouter,
  rememberSite,
  startFeedbackEmails,
} from "./notices.js";
import {
  notificationsRouter,
  pushRouter,
  startDueTimeChecks,
} from "./notify.js";
import { handleBadInput } from "./validate.js";
import { backupAlertsRouter } from "./backupAlerts.js";
import { phoneRouter } from "./phone.js";
import { whatsappRouter } from "./whatsapp.js";
import {
  captureRequestError,
  countServerErrors,
  incidentsRouter,
  installErrorCapture,
  requestIds,
} from "./incidents.js";
import {
  githubWebhookRouter,
  investigationsRouter,
  startInvestigations,
} from "./investigations.js";
import {
  maintenanceCallbacksRouter,
  maintenanceSettingsRouter,
} from "./maintenanceSettings.js";
import { alertsRouter } from "./alerts.js";

// Maintenance: from here on, errors anywhere in the app are recorded as
// incidents (incidents.js)
installErrorCapture();

const app = express();
// Don't announce which server software this is (one less clue for attackers)
app.disable("x-powered-by");

// On Render, requests reach this server through Render's own proxy.
// This tells Express to trust it, so it knows the site is on https.
app.set("trust proxy", 1);

// Every request gets an ID (X-Request-Id), kept with any error it causes,
// and server errors are counted to notice a sudden rise (incidents.js)
app.use(requestIds);
app.use(countServerErrors);

// Freshdesk imports send tickets in batches with their whole
// conversation, so they're allowed to be bigger. This has to come before
// the normal 1mb limit below, which would refuse them first.
app.use("/api/import", express.json({ limit: "20mb" }));
// A backup being restored is the whole database in one request
app.use("/api/backup/restore", express.json({ limit: "500mb" }));
// Alerts from the backup gateway: kept exactly as sent, because their
// signature is checked against the bytes (see backupAlerts.js)
app.use(
  "/api/integrations/backup/webhook",
  express.raw({ type: "*/*", limit: "2mb" }),
);
// Messages from WhatsApp (Meta): kept exactly as sent too, for the same
// reason (see whatsapp.js)
app.use("/api/whatsapp/webhook", express.raw({ type: "*/*", limit: "5mb" }));
// GitHub's events for Maintenance: kept as sent, to check their signature
// (investigations.js)
app.use(
  "/api/maintenance/github-webhook",
  express.raw({ type: "*/*", limit: "5mb" }),
);
// Calls from the phone system can come as a plain web form (phone.js)
app.use(
  "/api/phone/hook",
  express.urlencoded({ extended: false, limit: "1mb" }),
);
app.use(express.json({ limit: "1mb" })); // read JSON sent by the front end

// ---------- Safety settings for browsers ----------
// Standard instructions sent with every answer, which tell browsers to
// be careful with the site:
//   - never guess a file's type (stops a disguised file running as a page)
//   - don't tell other websites which page a link was clicked on
//   - this site never needs the camera or microphone, and only uses
//     location itself (saving a customer's location, see location.js)
//   - only this site can show its pages inside a frame, so another
//     website can't hide it inside theirs to trick people into clicking.
//     The one exception is the request form (/request), which is made
//     to be put on your own website.
//   - on the live site: always use the secure https address
app.use((req, res, next) => {
  res.set({
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(self)",
  });
  if (!req.path.startsWith("/request"))
    res.set("Content-Security-Policy", "frame-ancestors 'self'");
  if (process.env.NODE_ENV === "production")
    res.set("Strict-Transport-Security", "max-age=31536000");
  next();
});

// Work out who is signed in (from their session cookie) on every request
app.use(loadSession);
// Changes from a signed-in browser must come from this site's own pages.
// A page on another website can't make your browser change things here
// (e.g. delete a ticket) while you're signed in. Browsers always say
// which site a request came from ("Origin"); webhooks and phone systems
// don't send one, and aren't signed in, so they're not affected.
app.use("/api", (req, res, next) => {
  if (!req.user || ["GET", "HEAD", "OPTIONS"].includes(req.method))
    return next();
  const origin = req.get("origin");
  if (!origin) return next();
  let host = "";
  try {
    host = new URL(origin).host;
  } catch {
    // not a real address
  }
  // (behind a hosting proxy, the address people used can be in
  // X-Forwarded-Host instead)
  const ours = [req.get("host"), req.get("x-forwarded-host")?.split(",")[0]]
    .filter(Boolean)
    .map((h) => h.trim().toLowerCase());
  if (host && ours.includes(host.toLowerCase())) return next();
  res.status(403).json({ error: "That request didn't come from this site." });
});
// Important actions need a code from the person's email first (confirm.js)
app.use("/api", requireConfirmation);

// ---------- Live updates ----------
// After anything is changed (added, edited, deleted), every open tab of
// everyone signed in is told what changed, so it can load it again and
// show it without a refresh. The tab that made the change says who it
// is (X-Tab-Id), so it doesn't load its own change twice. For tickets,
// the message also says whose ticket it is, so customers only hear
// about their own (see live.js).
const LIVE = [
  "tickets",
  "customers",
  "answers",
  "rules",
  "automations",
  "team",
  "me",
  "invites",
  "departments",
  "settings",
  "import",
  "backup",
  "sla",
  "jobs",
];
app.use("/api", (req, res, next) => {
  if (req.method === "GET") return next();
  // Keep what's sent back, e.g. the ID of a ticket that was just made
  const json = res.json.bind(res);
  res.json = (body) => {
    res.locals.sent = body;
    return json(body);
  };
  res.on("finish", async () => {
    if (res.statusCode >= 400) return;
    const [resource, id, more] = req.originalUrl
      .split("?")[0]
      .replace(/^\/api\//, "")
      .split("/");
    if (!LIVE.includes(resource)) return;
    const change = {
      resource,
      id: id ?? res.locals.sent?.id ?? null,
      deleted: req.method === "DELETE" && Boolean(id) && !more,
      tab: req.get("x-tab-id") ?? null,
    };
    // Whose ticket it is, so that customer's tabs update too
    if (resource === "tickets") {
      change.customerId = res.locals.sent?.customerId ?? null;
      if (!change.customerId && Number(change.id)) {
        const [row] = await db
          .select({ customerId: tickets.customerId })
          .from(tickets)
          .where(eq(tickets.id, Number(change.id)))
          .catch(() => []);
        change.customerId = row?.customerId ?? null;
      }
    }
    sendToEveryone("changed", change);
  });
  next();
});

// ---------- Health check ----------
// Open /api/health to see if the server and the database are working
// (uptime monitors check it too). Anyone can open it, so it only says
// yes or no; why not goes in the server's log. SHOW_ERRORS=on in the
// environment adds the reason here too, while setting a server up.
const showErrors = /^(on|yes|true|1)$/i.test(process.env.SHOW_ERRORS ?? "");
app.get("/api/health", async (req, res) => {
  try {
    await db.execute(sql`select 1`);
    // The tables too, not just the connection
    await db.execute(sql`select count(*) from users`);
    res.json({ server: "ok", database: "connected" });
  } catch (err) {
    console.error("Health check:", explainDatabaseError(err));
    res.status(503).json({
      server: "ok",
      database: "not connected",
      ...(showErrors ? { error: explainDatabaseError(err) } : {}),
    });
  }
});

// The site's address, for links in emails the server sends on its own
// (e.g. feedback requests, see notices.js): noted whenever the app opens
app.use("/api/auth/me", (req, res, next) => {
  // (staff only: their address is the one links in emails should use)
  if (req.user && req.user.role !== "customer") rememberSite(req);
  next();
});

// ---------- The API ----------
app.use("/api/auth", authRouter); // signing in and out
app.use("/api/2fa", twoFactorRouter); // two-factor setup (signed-in users)
app.use("/api/signin-log", signinLogRouter); // the sign-in log (Admins)
app.use("/api/activity-log", activityLogRouter); // the page-activity log (Admins)
app.use("/api/confirm", confirmRouter); // codes for important actions
app.use("/api/me", meRouter); // your own profile
app.use("/api/team", teamRouter); // the team, invites, access levels
app.use("/api/invites", inviteRouter); // accepting an invite
app.use("/api/departments", departmentsRouter);
app.use("/api/customers", customersRouter);
app.use("/api/tickets/:id/quickbooks", ticketInvoiceRouter); // its QuickBooks invoice
app.use("/api/tickets", ticketsRouter);
app.use("/api/quickbooks", quickbooksRouter); // Integrations → QuickBooks
app.use("/api/answers", answersRouter); // the Knowledge Base
app.use("/api/jobs", jobsRouter); // the calendar: scheduled jobs
app.use("/api/reminders", remindersRouter); // the Reminders page
app.use("/api/recurring-tickets", recurringTicketsRouter); // recurring ticket templates (Admins)
app.use("/api/location", locationRouter); // a maps link → coordinates (staff)
app.use("/api/rules", rulesRouter); // assignment rules
app.use("/api/automations", automationsRouter);
app.use("/api/settings", settingsRouter); // Super Admin only
app.use("/api/import", importRouter); // Freshdesk import (Admins)
app.use("/api/live", liveRouter); // live updates, who's on which page
app.use("/api/notifications", notificationsRouter); // the bell
app.use("/api/push", pushRouter); // desktop/phone notifications on and off
app.use("/api/attachments", attachmentsRouter); // files on tickets
app.use("/api/locations", customerLocationsRouter); // customer site locations (staff)
app.use("/api/drive", driveRouter); // Settings → Google Drive storage (Admins)
app.use("/api/backup/offsite", offsiteRouter); // copies in the cloud (Super Admin)
app.use("/api/backup", backupRouter); // backups and restoring (Super Admin)
app.use("/api/sla", slaRouter); // SLA targets (changed by Admins)
app.use("/api/requests", requestsRouter); // the public request form (no sign-in)
app.use("/api/domains", domainsRouter); // own domain + SSL (Super Admin; Caddy asks /allowed)
app.use("/api/email", emailRouter); // Integrations → Email (Admins)
app.use("/api/email-review", reviewRouter); // emails waiting for a decision (staff)
app.use("/api/password", passwordRouter); // "forgot password" (no sign-in)
app.use("/api/setup-owner", setupOwnerRouter); // the first Super Admin (new servers)
app.use("/api/integrations/backup", backupAlertsRouter); // alerts from the backup gateway → Alerts
app.use("/api/alerts", alertsRouter); // the Alerts page (everyone on staff)
app.use("/api/phone", phoneRouter); // Integrations → Phone; calls and voicemails from the PBX → tickets
app.use("/api/whatsapp", whatsappRouter); // Integrations → WhatsApp; messages → tickets
app.use("/api/incidents", investigationsRouter); // Maintenance: AI investigations (before the next line)
app.use("/api/incidents", incidentsRouter); // Maintenance: errors and bug reports
app.use("/api/maintenance/github-webhook", githubWebhookRouter); // GitHub: fixes merged or closed (signed)
app.use("/api/maintenance/settings", maintenanceSettingsRouter); // Maintenance → AI & GitHub (Super Admin)
app.use("/api/maintenance", maintenanceCallbacksRouter); // back from GitHub / OpenAI (Super Admin)
app.use("/api/feedback", feedbackRouter); // "how did we do?" links (no sign-in)
app.use("/freshdesk-api", freshdeskRouter); // reading from Freshdesk (Admins)
app.use("/api/freshdesk-import", freshdeskImportRouter); // server-side import (Admins)

// Anything else under /api that doesn't exist
app.use("/api", (req, res) => {
  res.status(404).json({ error: "Not found" });
});

// ---------- The website ----------
// On the live site, the built website ("npm run build" makes the dist
// folder) is served from here too. Any address that isn't a file (like
// /inbox or /tickets/12) gets index.html, and the app shows the right
// page. While developing, Vite does this instead and dist isn't needed.
const site = path.resolve(import.meta.dirname, "../../dist");
if (fs.existsSync(path.join(site, "index.html"))) {
  app.use(
    express.static(site, {
      index: false,
      setHeaders(res, file) {
        // Built files have a fingerprint in their name, so they can be
        // kept for a year; everything else is checked each time
        if (file.includes(`${path.sep}assets${path.sep}`))
          res.set("Cache-Control", "public, max-age=31536000, immutable");
        else res.set("Cache-Control", "no-cache");
      },
    }),
  );
  app.use((req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") return next();
    res.set("Cache-Control", "no-cache");
    // root + dotfiles: some hosts keep apps in a hidden folder (e.g.
    // ~/.nodejs/...), which sendFile refuses by default ("Not Found")
    res.sendFile("index.html", { root: site, dotfiles: "allow" });
  });
}

// Problems with what was sent (e.g. "Enter a valid email address.")
app.use(handleBadInput);

// Anything else: show a short message instead of crashing
// (recorded as an incident first, with the request's ID, which is sent
// back so whoever saw the error can quote it)
// A page (not /api) that fails gets a plain page instead, with nothing
// about the server on it.
const ERROR_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Uplink</title>
<style>body{font-family:system-ui,sans-serif;background:#f5f6f8;color:#101828;margin:0;display:grid;place-items:center;min-height:100vh;padding:16px}
main{background:#fff;border:1px solid #eaecf0;border-radius:16px;padding:24px;max-width:420px;text-align:center}
h1{font-size:20px;margin:0 0 8px}p{color:#667085;line-height:1.5;margin:0 0 16px}
a{display:inline-block;background:#00b67a;color:#fff;text-decoration:none;border-radius:8px;padding:10px 18px}</style></head>
<body><main><h1>This page didn't load</h1><p>Please try again in a moment.</p><a href="/">Go to the helpdesk</a></main></body></html>`;
app.use((err, req, res, next) => {
  captureRequestError(err, req);
  console.error(err);
  if (res.headersSent) return next(err);
  if (!req.path.startsWith("/api/") && !req.path.startsWith("/freshdesk-api"))
    return res.status(500).type("html").send(ERROR_PAGE);
  res.status(500).json({
    error: "Something went wrong on the server.",
    requestId: req.id,
  });
});

// Render tells the server which port to use (PORT). Locally it's 4000.
// HOST: 0.0.0.0 (the default) = reachable from outside this computer,
// which Render needs. On your own server, set HOST=127.0.0.1 so only
// Caddy (on the same server) can reach it, and everyone goes through
// https.
// On a hosting company's Node.js hosting (SSL_MODE=host, e.g. SiteGround),
// each deployment can be a fresh copy of the code: uploaded files and the
// encryption key kept inside it would be lost on the next one. Say so in
// the log, so UPLOAD_DIR and SECRET_KEY_FILE get pointed somewhere that's
// kept (docs/siteground.md).
if (process.env.SSL_MODE === "host") {
  const appRoot = path.resolve(import.meta.dirname, "../..");
  const inside = (p) => !path.relative(appRoot, p).startsWith("..");
  for (const [name, where] of [
    ["UPLOAD_DIR", UPLOAD_DIR],
    ["SECRET_KEY_FILE", KEY_FILE],
  ])
    if (inside(where))
      console.warn(
        `Warning: ${name} is inside the app's folder (${where}). On hosting that deploys a fresh copy each time, it's lost on the next deployment: set DATA_DIR to a folder that's kept (docs/siteground.md).`,
      );
}

// Some hosts hand the app a socket file in PORT instead of a number
const port = process.env.PORT || "4000";
const host = process.env.HOST || "0.0.0.0";
const target = /^\d+$/.test(port) ? [Number(port), host] : [port];
app.listen(...target, () => {
  console.log(
    `Server running on ${target.length > 1 ? `${host}:${port}` : port}`,
  );
  // Every 5 minutes: warn about tickets that are due soon or overdue
  startDueTimeChecks();
  // Every hour: clear out files that were uploaded but never sent
  startFileCleanUp();
  // Every 5 minutes: time-based automations ("no reply for 24 hours")
  startAutomations();
  // Every hour: an automatic backup, if one is due
  startAutomaticBackups();
  // Every 5 minutes, if set up: send incidents for an AI investigation
  // and read what earlier ones found (investigations.js)
  startInvestigations();
  // The site's main domain (SITE_DOMAIN) on the Domain & SSL list, then,
  // if Caddy is installed on this computer, give it the https settings
  seedSiteDomains();
  startCaddySync();
  // Every minute: new emails in the connected mailboxes become tickets
  startEmailChecks();
  // Every minute: "how did we do?" emails for newly resolved tickets
  startFeedbackEmails();
  // Every minute: "your job starts in 30 minutes" reminders
  startJobReminders();
  // Every minute: draft QuickBooks invoices for billable tickets just closed
  startQuickbooksInvoices();
  startTrashPurge();
  startReminders();
  startRecurringTickets();
  // Every minute: a copy to the cloud if anything changed (offsite.js)
  startOffsiteCopies();
});
