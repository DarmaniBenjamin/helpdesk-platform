// Email: Integrations → Email. Customers' emails become tickets, and
// agents' replies on those tickets go back to them by email.
//
// Mailboxes are connected from the web page, three ways:
//   - "Sign in with Microsoft" (Microsoft 365, Outlook.com)
//   - "Sign in with Google" (Gmail, Google Workspace)
//   - "Other": an email address and password (an app password for
//     Gmail), for any provider with IMAP and SMTP
// The Microsoft and Google buttons need a sign-in "app" registered once
// with Microsoft/Google; its Client ID and secret are pasted into the
// same page (stored in the settings table, the secret locked with
// secrets.js). Nothing to put in server/.env.
//
// Reading: every minute, each mailbox's Inbox is checked for emails that
// arrived since the last check (IMAP). The first check only notes where
// the Inbox is up to, so old emails never flood in as tickets. Nothing in
// the mailbox is changed: emails stay unread for whoever else uses it.
// Each new email:
//   - a reply to an email on a ticket (its In-Reply-To/References point
//     at one), or with [#123] in the subject from that ticket's customer:
//     added to that ticket, which reopens if it was waiting/resolved
//     (a closed ticket gets a new one instead, like the portal)
//   - otherwise: a new ticket (source "email") for the customer with that
//     address, given to the mailbox's agent and/or team. But first, not
//     every email should be a ticket ("we've updated our terms"):
//       - from a sender or domain on the "always ignore" list: dropped
//       - looks like a newsletter or automatic notice (mailing-list
//         headers, noreply@ senders...): waits in Email review
//       - from someone who isn't a customer on file, when the mailbox
//         only takes customers (the default): waits in Email review
//       - from a sender or domain on the "always allow" list: always a
//         ticket (e.g. the phone system's voicemail emails)
//     Email review (the review routes below) lists what's waiting: make
//     tickets of the right ones, ignore the rest, many at once.
//   - attachments come too (photos, documents, voicemail audio...)
//   - skipped: automatic replies ("Out of office"), and emails from the
//     helpdesk's own mailboxes (so they can't loop)
//
// Sending: every few seconds, new replies to the customer are emailed
// (done from here, by looking for new replies, so tickets.js doesn't need
// to know). Internal notes are never emailed, and nor are replies the
// agent sent on WhatsApp instead.
//   - A ticket that came in by email: replies go back from the same
//     mailbox, in the same email thread, with the ticket number in the
//     subject: "Re: Printer won't print [#123]". Automatic replies too.
//   - Any other ticket: only replies the agent chose to send by email,
//     to the customer's email address, from the agent's own mailbox (the
//     one whose new tickets go to them) or else the company's mailbox
//     (picked in Integrations → Email). The customer's reply to that
//     email lands back on the ticket.
//
//   GET    /api/email                       apps, mailboxes, agents
//   PUT    /api/email/apps/:provider        save a sign-in app
//   POST   /api/email/oauth/start           { provider, origin } → { url }
//   GET    /api/email/oauth/callback        where Microsoft/Google return
//   POST   /api/email/mailboxes             add an "Other" mailbox
//   PATCH  /api/email/mailboxes/:id         name, agent, team, on/off, password
//   PUT    /api/email/default               { mailboxId } the company mailbox
//   PUT    /api/email/feedback              { enabled } "how did we do?" emails
//   PUT    /api/email/closed-email          { enabled } "ticket closed" emails
//   PUT    /api/email/confirmations         which new tickets get "we got it"
//   DELETE /api/email/mailboxes/:id
//   POST   /api/email/mailboxes/:id/check   check for new emails now
//   POST   /api/email/mailboxes/:id/test    send yourself a test email
//   PUT    /api/email/filters               the always ignore/allow lists
// And Email review, for all staff:
//   GET    /api/email-review                emails waiting for a decision
//   POST   /api/email-review/accept         { ids } make them tickets
//   POST   /api/email-review/ignore         { ids, always } drop them
// All for Admins and the Super Admin (the "integrations" permission).
import { Router } from "express";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { and, asc, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { ImapFlow } from "imapflow";
import nodemailer from "nodemailer";
import { simpleParser } from "mailparser";
import { db } from "./db/index.js";
import {
  attachments,
  customers,
  departments,
  emailMessages,
  heldEmails,
  mailboxes,
  messages,
  settings,
  tickets,
  users,
} from "./db/schema.js";
import { requireRole } from "./auth.js";
import { STAFF } from "./permissions.js";
import { BadInput } from "./validate.js";
import { seal, unseal, LockedSecret } from "./secrets.js";
import { UPLOAD_DIR, MAX_FILE_SIZE, mimeOf } from "./attachments.js";
import {
  driveEnabled,
  uploadBuffer,
  downloadBuffer,
  driveKey,
  isDriveKey,
  driveIdOf,
} from "./drive.js";
import { getSla } from "./sla.js";
import { recordEvent } from "./activity.js";
import { afterTicketEvent } from "./automation.js";
import {
  onCustomerReply,
  onTicketAssigned,
  onTicketCreated,
} from "./notify.js";
import { sendToEveryone } from "./live.js";
import { isVoicemailSender, voicemailFromEmail } from "./phone.js";

export const emailRouter = Router();
export const reviewRouter = Router();

const HOUR = 60 * 60 * 1000;
const CHECK_EVERY = 60 * 1000;
const MAX_BODY = 20000;

// ============================================================
// Microsoft and Google sign-in
// ============================================================

const PROVIDERS = {
  microsoft: {
    label: "Microsoft",
    authorize: (tenant) =>
      `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/authorize`,
    token: (tenant) =>
      `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`,
    scope:
      "offline_access openid email https://outlook.office.com/IMAP.AccessAsUser.All https://outlook.office.com/SMTP.Send",
    extra: { prompt: "select_account", response_mode: "query" },
    imap: { host: "outlook.office365.com", port: 993 },
    smtp: { host: "smtp.office365.com", port: 587 },
  },
  google: {
    label: "Google",
    authorize: () => "https://accounts.google.com/o/oauth2/v2/auth",
    token: () => "https://oauth2.googleapis.com/token",
    scope: "openid email https://mail.google.com/",
    extra: { access_type: "offline", prompt: "consent" },
    imap: { host: "imap.gmail.com", port: 993 },
    smtp: { host: "smtp.gmail.com", port: 465 },
  },
};

// The sign-in apps' details, from the settings table:
// { microsoft: { clientId, secret, tenant }, google: { clientId, secret } }
async function loadApps() {
  const [row] = await db
    .select()
    .from(settings)
    .where(eq(settings.key, "emailApps"));
  return row?.value ?? {};
}

async function saveApps(value) {
  await db
    .insert(settings)
    .values({ key: "emailApps", value })
    .onConflictDoUpdate({ target: settings.key, set: { value } });
}

async function appFor(provider) {
  const app = (await loadApps())[provider];
  if (!app?.clientId || !app?.secret)
    throw new BadInput(
      `Set up the ${PROVIDERS[provider].label} sign-in first (Client ID and secret).`,
    );
  return {
    clientId: app.clientId,
    clientSecret: unseal(app.secret),
    tenant: app.tenant || "common",
  };
}

// Asks Microsoft/Google for tokens (with a sign-in code, or to refresh)
async function tokenRequest(provider, params) {
  const app = await appFor(provider);
  const res = await fetch(PROVIDERS[provider].token(app.tenant), {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: app.clientId,
      client_secret: app.clientSecret,
      ...params,
    }),
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    const why = data.error_description || data.error || `error ${res.status}`;
    throw new BadInput(
      `${PROVIDERS[provider].label} didn't accept the sign-in: ${String(why).split("\n")[0]}`,
    );
  }
  return data;
}

// The email address in the sign-in's ID token. It comes straight from
// Microsoft/Google over https, so it's only read here, not checked.
function emailFromIdToken(idToken) {
  try {
    const payload = JSON.parse(
      Buffer.from(idToken.split(".")[1], "base64url").toString("utf8"),
    );
    return String(payload.email || payload.preferred_username || "")
      .trim()
      .toLowerCase();
  } catch {
    return "";
  }
}

// Access tokens last about an hour; they're kept here until then
const accessTokens = new Map(); // mailbox id -> { token, until }

async function accessTokenFor(box) {
  const cached = accessTokens.get(box.id);
  if (cached && cached.until > Date.now() + 60 * 1000) return cached.token;
  const data = await tokenRequest(box.provider, {
    grant_type: "refresh_token",
    refresh_token: unseal(box.secret),
    ...(box.provider === "microsoft"
      ? { scope: PROVIDERS.microsoft.scope }
      : {}),
  });
  accessTokens.set(box.id, {
    token: data.access_token,
    until: Date.now() + (data.expires_in ?? 3600) * 1000,
  });
  // Microsoft hands out a new refresh token each time: keep the newest
  if (data.refresh_token)
    await db
      .update(mailboxes)
      .set({ secret: seal(data.refresh_token) })
      .where(eq(mailboxes.id, box.id));
  return data.access_token;
}

// Sign-ins in progress: the random "state" sent to Microsoft/Google comes
// back with the code, proving it's the same person who started it
const pending = new Map(); // state -> { provider, redirectUri, origin, userId, until }
setInterval(
  () => {
    for (const [state, p] of pending)
      if (p.until < Date.now()) pending.delete(state);
  },
  10 * 60 * 1000,
).unref();

// ============================================================
// Connecting to a mailbox
// ============================================================

// How to log in to a mailbox: a password, or a fresh access token
async function authFor(box) {
  if (box.provider === "imap")
    return { user: box.username, pass: unseal(box.secret) };
  return { user: box.username, accessToken: await accessTokenFor(box) };
}

function imapClient(box, auth) {
  return new ImapFlow({
    host: box.imapHost,
    port: box.imapPort,
    secure: box.imapPort === 993,
    auth,
    logger: false,
    connectionTimeout: 20 * 1000,
    greetingTimeout: 15 * 1000,
    socketTimeout: 60 * 1000,
  });
}

function smtpTransport(box, auth) {
  return nodemailer.createTransport({
    host: box.smtpHost,
    port: box.smtpPort,
    secure: box.smtpPort === 465,
    requireTLS: box.smtpPort !== 465,
    auth: auth.accessToken
      ? { type: "OAuth2", user: auth.user, accessToken: auth.accessToken }
      : { user: auth.user, pass: auth.pass },
    connectionTimeout: 20 * 1000,
  });
}

// Plain words for what went wrong
function explain(err, box) {
  if (err instanceof LockedSecret || err instanceof BadInput)
    return err.message;
  const text = `${err.responseText || err.response || err.message || err}`;
  if (
    err.authenticationFailed ||
    /auth|credentials|password|login/i.test(text)
  ) {
    if (box?.provider === "imap")
      return "The email or password was wrong. For Gmail and other accounts with 2-step verification, use an app password.";
    return "The sign-in didn't work anymore. Sign in again.";
  }
  if (/SmtpClientAuthentication is disabled|5\.7\.139|5\.7\.3/i.test(text))
    return "Sending is turned off for this mailbox. In the Microsoft 365 admin center, turn on Authenticated SMTP for it (Mail → Manage email apps).";
  if (err.code === "ENOTFOUND")
    return `Couldn't find the server ${err.hostname ?? ""}.`.trim();
  if (
    [
      "ETIMEDOUT",
      "ECONNREFUSED",
      "ESOCKET",
      "ECONNECTION",
      "CONNECT_TIMEOUT",
      "GREETING_TIMEOUT",
    ].includes(err.code) ||
    /establish connection|timed? ?out/i.test(text)
  )
    return "Couldn't reach the mail server. Check the server name and port.";
  return text.split("\n")[0].slice(0, 300);
}

// Logs in by IMAP (and SMTP) to check a mailbox works, before saving it
async function tryMailbox(box, auth) {
  const client = imapClient(box, auth);
  try {
    await client.connect();
    await client.mailboxOpen("INBOX", { readOnly: true });
  } catch (err) {
    throw new BadInput(`Reading mail didn't work: ${explain(err, box)}`);
  } finally {
    await client.logout().catch(() => {});
  }
  try {
    await smtpTransport(box, auth).verify();
  } catch (err) {
    throw new BadInput(`Sending mail didn't work: ${explain(err, box)}`);
  }
}

// ============================================================
// Reading new emails
// ============================================================

let checking = false;

// Checks every switched-on mailbox (every minute, see startEmailChecks)
async function checkAll() {
  if (checking) return;
  checking = true;
  try {
    const boxes = await db
      .select()
      .from(mailboxes)
      .where(eq(mailboxes.enabled, true))
      .orderBy(asc(mailboxes.id));
    for (const box of boxes) await checkMailbox(box);
    await clearOldHeld();
  } finally {
    checking = false;
  }
}

// Checks are done one at a time, in order, even when "Check now" is
// clicked while the every-minute check is running, so the same email is
// never read twice at once
let queue = Promise.resolve();
function checkMailbox(box) {
  const run = queue.then(() => checkMailboxNow(box.id));
  queue = run.catch(() => {});
  return run;
}

// Checks one mailbox. Never throws: problems go in lastError, which the
// page shows.
async function checkMailboxNow(id) {
  // Fresh from the database: an earlier check may have moved lastUid on
  const [box] = await db.select().from(mailboxes).where(eq(mailboxes.id, id));
  if (!box) return;
  let client;
  try {
    client = imapClient(box, await authFor(box));
    await client.connect();
    const inbox = await client.mailboxOpen("INBOX", { readOnly: true });
    const validity = String(inbox.uidValidity);
    const newest = Number(inbox.uidNext) - 1;

    // First check (or the Inbox was rebuilt): start from now
    if (box.uidValidity !== validity) {
      await db
        .update(mailboxes)
        .set({
          uidValidity: validity,
          lastUid: newest,
          lastCheckedAt: new Date(),
          lastError: null,
        })
        .where(eq(mailboxes.id, box.id));
      return;
    }

    let lastUid = box.lastUid;
    if (newest > lastUid) {
      const found = [];
      for await (const msg of client.fetch(
        `${lastUid + 1}:*`,
        { uid: true, source: true },
        { uid: true },
      )) {
        if (msg.uid > lastUid) found.push({ uid: msg.uid, source: msg.source });
      }
      found.sort((a, b) => a.uid - b.uid);
      for (const { uid, source } of found) {
        try {
          await receiveEmail(box, source);
        } catch (err) {
          console.error(`Email ${box.address} #${uid}:`, err);
        }
        lastUid = uid;
        await db
          .update(mailboxes)
          .set({ lastUid })
          .where(eq(mailboxes.id, box.id));
      }
    }
    await db
      .update(mailboxes)
      .set({ lastCheckedAt: new Date(), lastError: null })
      .where(eq(mailboxes.id, box.id));
  } catch (err) {
    await db
      .update(mailboxes)
      .set({ lastCheckedAt: new Date(), lastError: explain(err, box) })
      .where(eq(mailboxes.id, box.id));
  } finally {
    await client?.logout().catch(() => {});
  }
}

// Automatic replies ("Out of office"): never wanted, not even in review
function isAutoReply(parsed) {
  const h = parsed.headers;
  const autoSubmitted = String(h.get("auto-submitted") ?? "").toLowerCase();
  const precedence = String(h.get("precedence") ?? "").toLowerCase();
  return (
    autoSubmitted === "auto-replied" ||
    precedence === "auto_reply" ||
    h.has("x-autoreply") ||
    h.has("x-autorespond") ||
    /^(auto(matic)? ?reply|out of (the )?office|automatische antwort)/i.test(
      parsed.subject ?? "",
    )
  );
}

// Newsletters, marketing and automatic notices ("We've updated our
// terms", "Your invoice is ready"): sent to many people by a system,
// which shows in their headers or sender
const BULK_HEADERS = [
  "list-unsubscribe",
  "list-id",
  "feedback-id",
  "x-campaign",
  "x-campaign-id",
  "x-mailchimp-campaign",
  "x-mc-user",
  "x-sg-eid",
  "x-ses-outgoing",
  "x-mailgun-sid",
  "x-marketo-id",
  "x-hubspot-email",
  "x-sfmc-stack",
  "x-mailer-sid",
];
function looksBulk(parsed, address) {
  const h = parsed.headers;
  const autoSubmitted = String(h.get("auto-submitted") ?? "no").toLowerCase();
  const precedence = String(h.get("precedence") ?? "").toLowerCase();
  return (
    autoSubmitted !== "no" ||
    ["bulk", "list", "junk"].includes(precedence) ||
    BULK_HEADERS.some((name) => h.has(name)) ||
    // mailparser gathers the List-* headers (List-Unsubscribe, List-Id)
    // into one "list" header
    h.has("list") ||
    /^(no-?reply|do-?not-?reply|notifications?|notify|newsletters?|news|marketing|info|updates?|alerts?|mailer-daemon|postmaster|bounces?)[@+.-]/i.test(
      address,
    )
  );
}

// The "always ignore" and "always allow" lists (Integrations → Email):
// { ignore: { senders: [], domains: [] }, allow: { senders: [], domains: [] } }
async function emailFilters() {
  const [row] = await db
    .select()
    .from(settings)
    .where(eq(settings.key, "emailFilters"));
  const v = row?.value ?? {};
  return {
    ignore: { senders: [], domains: [], ...v.ignore },
    allow: { senders: [], domains: [], ...v.allow },
  };
}
const onList = (list, address) =>
  list.senders.includes(address) ||
  list.domains.includes(address.split("@")[1] ?? "");

// The customer with this email (main or extra), or nobody
async function findCustomer(address) {
  const [found] = await db
    .select()
    .from(customers)
    .where(
      or(
        eq(customers.email, address),
        sql`${address} = any(${customers.extraEmails})`,
      ),
    )
    .limit(1);
  return found ?? null;
}

// Puts an email in Email review instead of making a ticket of it
async function holdEmail(box, source, parsed, { messageId, address, reason }) {
  const folder = path.join(UPLOAD_DIR, "held");
  await fs.promises.mkdir(folder, { recursive: true });
  const rawFile = `${crypto.randomUUID()}.eml`;
  await fs.promises.writeFile(path.join(folder, rawFile), source);
  await db
    .insert(heldEmails)
    .values({
      mailboxId: box.id,
      messageId,
      fromAddress: address,
      fromName: (parsed.from?.value?.[0]?.name ?? "").slice(0, 100),
      subject: (parsed.subject || "(no subject)").slice(0, 200),
      snippet: (parsed.text || "").replace(/\s+/g, " ").trim().slice(0, 200),
      reason,
      rawFile,
      receivedAt: parsed.date ?? new Date(),
    })
    .onConflictDoNothing();
  sendToEveryone("changed", { resource: "heldEmails" });
}

// Only the new part of a reply: the quoted earlier email is cut off
function withoutQuote(text) {
  const lines = text.split(/\r?\n/);
  const cut = lines.findIndex(
    (line, i) =>
      /^On .{3,200}wrote:\s*$/.test(line) ||
      (/^On .{3,200}$/.test(line) && /wrote:\s*$/.test(lines[i + 1] ?? "")) ||
      /^-{2,}\s*Original Message\s*-{2,}/i.test(line) ||
      /^_{10,}\s*$/.test(line) ||
      (/^From:\s/.test(line) && /^(Sent|Date):\s/.test(lines[i + 1] ?? "")),
  );
  const kept = (cut > 0 ? lines.slice(0, cut) : lines).filter(
    (line) => !line.startsWith(">"),
  );
  return kept.join("\n").trim() || text.trim();
}

const idsIn = (value) =>
  (Array.isArray(value) ? value : String(value ?? "").split(/\s+/))
    .map((v) => String(v).trim())
    .filter(Boolean);

// One email that arrived in a mailbox. force: make it a ticket even if
// it would wait in Email review (someone chose "Make ticket" there).
async function receiveEmail(box, source, { force = false } = {}) {
  const parsed = await simpleParser(source);
  const from = parsed.from?.value?.[0];
  const address = String(from?.address ?? "")
    .trim()
    .toLowerCase();
  if (!address) return;

  // Already seen (e.g. it's in two of our mailboxes)?
  const messageId =
    parsed.messageId || `<missing-${crypto.randomUUID()}@helpdesk>`;
  const [seen] = await db
    .select()
    .from(emailMessages)
    .where(eq(emailMessages.messageId, messageId));
  if (seen) return;
  if (!force) {
    const [held] = await db
      .select({ id: heldEmails.id })
      .from(heldEmails)
      .where(eq(heldEmails.messageId, messageId));
    if (held) return; // already waiting in Email review
  }

  // A voicemail emailed by the phone system (Integrations → Phone): a
  // voicemail ticket instead (phone.js). Checked before the automatic
  // reply check, because phone systems mark their emails as automatic.
  if (await isVoicemailSender(address)) {
    const ticketId = await voicemailFromEmail(parsed, messageId);
    if (ticketId)
      await db
        .insert(emailMessages)
        .values({
          messageId,
          ticketId,
          mailboxId: box.id,
          direction: "in",
          address,
        })
        .onConflictDoNothing();
    return;
  }

  // From one of our own mailboxes, or an automatic reply: skip
  const ours = await db
    .select({ address: mailboxes.address })
    .from(mailboxes)
    .where(eq(mailboxes.address, address));
  if (ours.length || isAutoReply(parsed)) return;

  const name = (from.name || address.split("@")[0]).trim().slice(0, 100);
  const subject = (parsed.subject || "(no subject)").trim().slice(0, 200);
  const fullText = (parsed.text || "").replace(/\u00a0/g, " ").trim();

  // ---- Which ticket it belongs to ----
  let ticket = null;
  const refs = [...idsIn(parsed.inReplyTo), ...idsIn(parsed.references)];
  if (refs.length) {
    const [row] = await db
      .select({ ticket: tickets })
      .from(emailMessages)
      .innerJoin(tickets, eq(emailMessages.ticketId, tickets.id))
      .where(inArray(emailMessages.messageId, refs))
      .orderBy(desc(emailMessages.createdAt))
      .limit(1);
    ticket = row?.ticket ?? null;
  }
  let customer = await findCustomer(address);
  if (!ticket && customer) {
    // [#123] in the subject, from that ticket's own customer
    const number = Number(subject.match(/\[#(\d+)\]/)?.[1]);
    if (number) {
      const [row] = await db
        .select()
        .from(tickets)
        .where(
          and(
            eq(tickets.id, number),
            eq(tickets.customerId, customer.id),
            isNull(tickets.deletedAt),
          ),
        );
      ticket = row ?? null;
    }
  }
  if (ticket?.status === "closed") ticket = null; // like the portal: a new one

  // A new ticket: is this an email that should be one? (see the top)
  if (!ticket && !force) {
    const filters = await emailFilters();
    if (onList(filters.ignore, address)) return;
    if (!onList(filters.allow, address)) {
      const reason = looksBulk(parsed, address)
        ? "bulk"
        : box.newTicketsFrom !== "anyone" && !customer
          ? "unknown"
          : null;
      if (reason)
        return holdEmail(box, source, parsed, { messageId, address, reason });
    }
  }
  customer ??= await customerFor(address, name);

  const now = new Date();
  if (ticket) {
    await addReply(ticket, {
      box,
      customer,
      name,
      text: withoutQuote(fullText),
      parsed,
      messageId,
      address,
      now,
    });
  } else {
    await newTicket({
      box,
      customer,
      name,
      subject,
      text: fullText,
      parsed,
      messageId,
      address,
      now,
    });
  }
}

// The customer with this email (main or extra), or a new one
async function customerFor(address, name) {
  const [found] = await db
    .select()
    .from(customers)
    .where(
      or(
        eq(customers.email, address),
        sql`${address} = any(${customers.extraEmails})`,
      ),
    )
    .limit(1);
  if (found) return found;
  const [made] = await db
    .insert(customers)
    .values({ name, email: address, phone: "" })
    .returning();
  return made;
}

// The kinds of attachment kept from emails (the same as files people can
// attach in the helpdesk, plus voicemail and voice note audio)
const KEPT_FILES = new Set(
  "jpg jpeg png gif webp heic heif bmp pdf txt log csv rtf doc docx xls xlsx ppt pptx odt ods eml msg zip 7z rar gz mp4 mov webm wav mp3 m4a ogg opus aac amr".split(
    " ",
  ),
);
const endingOf = (name) => path.extname(name).slice(1).toLowerCase();

// A tidy file name: no folders, no odd characters, not too long
function cleanFileName(name) {
  const base = path
    .basename(String(name || "file"))
    .replace(/[<>:"/\\|?*]+/g, "_")
    .replace(/\s+/g, " ")
    .trim();
  return (base || "file").slice(-150);
}

// Saves one file straight onto a message, in the uploads folder like any
// other attachment. Returns false (and saves nothing) if it's a kind of
// file that isn't allowed, or too big.
async function saveFile({ fileName, content, ticketId, messageId }) {
  const name = cleanFileName(fileName);
  const ending = endingOf(name);
  if (!KEPT_FILES.has(ending) || content.length > MAX_FILE_SIZE) return false;
  // On Drive if it's on, otherwise a file in the uploads folder.
  let storageKey;
  if (await driveEnabled()) {
    storageKey = driveKey(await uploadBuffer(content, name, mimeOf(name)));
  } else {
    storageKey = `${crypto.randomUUID()}.${ending}`;
    await fs.promises.writeFile(path.join(UPLOAD_DIR, storageKey), content);
  }
  await db.insert(attachments).values({
    ticketId,
    messageId,
    uploadedById: null,
    fileName: name,
    size: content.length,
    storageKey,
  });
  return true;
}

// The files on a reply, ready to go with the email. A file on Drive is
// fetched into memory; a file on disk goes by its path.
async function filesToSend(messageId) {
  const rows = await db
    .select()
    .from(attachments)
    .where(eq(attachments.messageId, messageId));
  return Promise.all(
    rows.map(async (a) =>
      isDriveKey(a.storageKey)
        ? { filename: a.fileName, content: await downloadBuffer(driveIdOf(a.storageKey)) }
        : { filename: a.fileName, path: path.join(UPLOAD_DIR, a.storageKey) },
    ),
  );
}

// Saves an email's attachments onto a message. Returns the names of any
// that weren't kept (a kind of file that isn't allowed, or too big).
async function saveAttachments(parsed, ticketId, messageId) {
  const skipped = [];
  for (const [i, a] of (parsed.attachments ?? []).entries()) {
    // Small pictures inside the email itself: signature logos and icons
    if (
      a.contentDisposition === "inline" &&
      a.contentType?.startsWith("image/") &&
      a.size < 15 * 1024
    )
      continue;
    const ending = (a.contentType || "").split("/")[1]?.split(/[;+]/)[0];
    const fileName = a.filename || `attachment-${i + 1}.${ending || "bin"}`;
    const saved = await saveFile({
      fileName,
      content: a.content,
      ticketId,
      messageId,
    });
    if (!saved) skipped.push(fileName);
  }
  return skipped;
}

const skippedNote = (skipped) =>
  skipped.length
    ? `\n\n(Not kept: ${skipped.join(", ")}. That kind of file can't be attached, or it was too big.)`
    : "";

// A customer's email on an existing ticket
async function addReply(
  ticket,
  { box, name, text, parsed, messageId, address, now },
) {
  const reopen = ["waiting", "resolved"].includes(ticket.status);
  const [msg] = await db
    .insert(messages)
    .values({
      ticketId: ticket.id,
      kind: "customer",
      authorName: name,
      body: text.slice(0, MAX_BODY) || "(empty email)",
      createdAt: now,
    })
    .returning({ id: messages.id });
  const skipped = await saveAttachments(parsed, ticket.id, msg.id);
  if (skipped.length)
    await db
      .update(messages)
      .set({ body: sql`${messages.body} || ${skippedNote(skipped)}` })
      .where(eq(messages.id, msg.id));
  await db.insert(emailMessages).values({
    messageId,
    ticketId: ticket.id,
    mailboxId: box.id,
    direction: "in",
    address,
  });
  await db
    .update(tickets)
    .set({
      updatedAt: now,
      ...(reopen ? { status: "open", resolvedAt: null, closedAt: null } : {}),
    })
    .where(eq(tickets.id, ticket.id));
  if (reopen)
    await recordEvent({
      ticket,
      actor: { id: null, name },
      type: "status:open",
      body: "reopened it by replying to the email",
      at: new Date(now.getTime() + 1),
    });
  onCustomerReply(ticket, name, text || "Sent an email");
  await afterTicketEvent(ticket.id, "customerReply");
  if (reopen) await afterTicketEvent(ticket.id, "statusChanged", "open");
  sendToEveryone("changed", {
    resource: "tickets",
    id: ticket.id,
    customerId: ticket.customerId,
  });
}

// A new email: a new ticket
async function newTicket({
  box,
  customer,
  name,
  subject,
  text,
  parsed,
  messageId,
  address,
  now,
}) {
  // The mailbox's agent, if they're still active staff
  let assigneeId = null;
  if (box.assigneeId) {
    const [agent] = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, box.assigneeId), eq(users.status, "active")));
    assigneeId = agent?.id ?? null;
  }
  const sla = await getSla();
  const priority = 2; // Medium, until someone looks at it
  const [ticket] = await db
    .insert(tickets)
    .values({
      subject,
      description: text.slice(0, MAX_BODY),
      status: "open",
      priority,
      departmentId: box.departmentId,
      assigneeId,
      customerId: customer.id,
      source: "email",
      firstResponseDue: new Date(
        now.getTime() + sla[priority].firstResponse * HOUR,
      ),
      dueBy: new Date(now.getTime() + sla[priority].resolve * HOUR),
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  const [msg] = await db
    .insert(messages)
    .values({
      ticketId: ticket.id,
      kind: "customer",
      authorName: name,
      body: text.slice(0, MAX_BODY) || "(empty email)",
      createdAt: now,
    })
    .returning({ id: messages.id });
  const skipped = await saveAttachments(parsed, ticket.id, msg.id);
  if (skipped.length)
    await db
      .update(messages)
      .set({ body: sql`${messages.body} || ${skippedNote(skipped)}` })
      .where(eq(messages.id, msg.id));
  await db.insert(emailMessages).values({
    messageId,
    ticketId: ticket.id,
    mailboxId: box.id,
    direction: "in",
    address,
  });
  await recordEvent({
    ticket,
    actor: { id: null, name },
    type: "created",
    body: `emailed ${box.address}`,
    at: new Date(now.getTime() + 1),
  });
  await afterTicketEvent(ticket.id, "created");
  onTicketCreated(ticket, name, { id: null });
  if (assigneeId)
    onTicketAssigned(ticket, assigneeId, { id: null, name: box.address });
  // "We got your email, it's request #123", in the same email thread
  // (only for real customer emails: automatic ones were skipped above)
  confirmNewTicket({
    ticket,
    customer,
    source: "email",
    inReplyTo: parsed.messageId,
    mailbox: box,
  }).catch(() => {});
  sendToEveryone("changed", {
    resource: "tickets",
    id: ticket.id,
    customerId: customer.id,
  });
}

// ============================================================
// Sending replies
// ============================================================

// The company mailbox (Integrations → Email: "Send other emails from")
async function defaultMailboxId() {
  const [row] = await db
    .select()
    .from(settings)
    .where(eq(settings.key, "emailDefault"));
  return row?.value?.mailboxId ?? null;
}

// Which mailbox an agent's email goes out from: their own (the switched-
// on mailbox whose new tickets go to them), or else the company mailbox
async function senderFor(userId) {
  if (userId) {
    const [own] = await db
      .select()
      .from(mailboxes)
      .where(and(eq(mailboxes.assigneeId, userId), eq(mailboxes.enabled, true)))
      .orderBy(asc(mailboxes.id))
      .limit(1);
    if (own) return own;
  }
  const id = await defaultMailboxId();
  if (!id) return null;
  const [box] = await db
    .select()
    .from(mailboxes)
    .where(and(eq(mailboxes.id, id), eq(mailboxes.enabled, true)));
  return box ?? null;
}

// Can this person email a customer from the helpdesk? (The ticket page
// asks, to offer "Reply by email" on tickets that didn't come by email.)
export async function canSendEmail(user) {
  return Boolean(await senderFor(user.id));
}

// Is there a company mailbox that system emails (invites, codes...) can
// go out from? (confirm.js)
export async function companyMailboxReady() {
  const id = await defaultMailboxId();
  if (!id) return false;
  const [box] = await db
    .select({ id: mailboxes.id })
    .from(mailboxes)
    .where(and(eq(mailboxes.id, id), eq(mailboxes.enabled, true)));
  return Boolean(box);
}

// An email from the helpdesk itself (an invite, a password reset link,
// "we got your request"), sent from the company mailbox. Never throws:
// returns { sent: true }, or { sent: false, why } in plain words, so the
// page can say so and fall back (e.g. show the invite link to copy).
// ticketId: the email is about this ticket, so a reply to it lands there
// inReplyTo: the Message-ID of the email it answers (same thread)
// automatic: marks it as an automatic reply, so other systems' automatic
// replies ("Out of office") don't answer it back (no email loops)
// mailbox: send from this mailbox instead of the company one
export async function sendSystemEmail({
  to,
  subject,
  text,
  ticketId,
  inReplyTo,
  automatic = false,
  mailbox,
}) {
  const id = mailbox?.id ?? (await defaultMailboxId());
  const [box] = id
    ? await db
        .select()
        .from(mailboxes)
        .where(and(eq(mailboxes.id, id), eq(mailboxes.enabled, true)))
    : [];
  if (!box)
    return {
      sent: false,
      why: "No company mailbox is set in Integrations → Email.",
    };
  try {
    const auth = await authFor(box);
    const domain = box.address.split("@")[1] || "helpdesk";
    const messageId = `<notice-${crypto.randomUUID()}@${domain}>`;
    await smtpTransport(box, auth).sendMail({
      from: { name: box.name || box.address, address: box.address },
      to,
      subject,
      text,
      messageId,
      ...(inReplyTo ? { inReplyTo, references: [inReplyTo] } : {}),
      ...(automatic ? { headers: { "Auto-Submitted": "auto-replied" } } : {}),
    });
    if (ticketId)
      await db.insert(emailMessages).values({
        messageId,
        ticketId,
        mailboxId: box.id,
        direction: "out",
        address: to,
      });
    return { sent: true };
  } catch (err) {
    return { sent: false, why: explain(err, box) };
  }
}

// ---------- "We got your request" when a ticket is created ----------

// Which new tickets get a confirmation email (Integrations → Email), by
// how they came in. Tickets the team makes (e.g. from a phone call) are
// chosen one by one instead, with a tick box in Add Ticket.
const CONFIRM_DEFAULTS = { email: true, portal: true, website: true };
async function confirmSettings() {
  const [row] = await db
    .select()
    .from(settings)
    .where(eq(settings.key, "ticketConfirmations"));
  return { ...CONFIRM_DEFAULTS, ...row?.value };
}

// No more than 3 confirmations to the same address an hour, in case some
// other system keeps emailing (and getting confirmations back)
const confirmed = new Map();
function confirmedTooOften(address) {
  const now = Date.now();
  const recent = (confirmed.get(address) ?? []).filter(
    (t) => now - t < 60 * 60 * 1000,
  );
  recent.push(now);
  confirmed.set(address, recent);
  return recent.length > 3;
}

// Emails the customer that their ticket was created, worded for how it
// came in. Never throws; returns { sent, why } like sendSystemEmail.
//   source: "email", "portal", "website" or "agent"
//   inReplyTo: for email tickets, their email's Message-ID (same thread)
//   site: the site's address, for the portal link
//   mailbox: for email tickets, the mailbox it came in on (replies from it)
export async function confirmNewTicket({
  ticket,
  customer,
  source,
  inReplyTo,
  site,
  mailbox,
}) {
  const to = customer.email;
  if (!to) return { sent: false, why: "The customer has no email address." };
  if (source !== "agent" && !(await confirmSettings())[source])
    return { sent: false, why: "Turned off in Integrations → Email." };
  if (confirmedTooOften(to))
    return { sent: false, why: "Several sent to them in the last hour." };

  const first = customer.name.split(" ")[0];
  const number = `#${ticket.id}`;
  const lines = {
    email: [
      `We got your email and opened request ${number}. Our team will get back to you soon.`,
      "",
      "To add anything, just reply to this email.",
    ],
    portal: [
      `We got your request ${number}: ${ticket.subject}. Our team will get back to you soon.`,
      "",
      site
        ? `You can follow it in the customer portal: ${site}/portal/tickets/${ticket.id}`
        : "You can follow it in the customer portal.",
    ],
    website: [
      `Thanks for getting in touch. Your request is number ${number}, and our team will get back to you soon.`,
      "",
      `Your request: ${ticket.subject}`,
      "",
      "If you need to add anything, just reply to this email.",
    ],
    agent: [
      `We've logged your request ${number}: ${ticket.subject}. Our team is on it, and we'll keep you updated.`,
      "",
      "If you need to add anything, just reply to this email.",
    ],
  }[source];

  return sendSystemEmail({
    to,
    ticketId: ticket.id,
    inReplyTo,
    mailbox,
    automatic: source === "email",
    subject:
      source === "email"
        ? `Re: ${ticket.subject.replace(/^(re|fw|fwd):\s*/i, "")} [${number}]`
        : `We got your request: ${ticket.subject} [${number}]`,
    text: [`Hi ${first},`, "", ...lines].join("\n"),
  });
}

// Emails a reply (or automatic reply) on a ticket to the customer, if
// the ticket came in by email (see sendNewReplies below). Never throws:
// a problem shows in the bell of the people on the ticket instead.
async function emailReply(ticketId, messageId) {
  try {
    const [ticket] = await db
      .select()
      .from(tickets)
      .where(eq(tickets.id, ticketId));
    const [msg] = await db
      .select()
      .from(messages)
      .where(eq(messages.id, messageId));
    if (!ticket || !msg) return;
    // Sent on WhatsApp instead: nothing to email
    if (msg.channel === "whatsapp") return;

    // The customer's latest email on this ticket, if it came by email
    const [last] = await db
      .select()
      .from(emailMessages)
      .where(
        and(
          eq(emailMessages.ticketId, ticketId),
          eq(emailMessages.direction, "in"),
        ),
      )
      .orderBy(desc(emailMessages.createdAt))
      .limit(1);
    if (!last) {
      // Not an email ticket: only if the agent chose "by email"
      if (msg.channel === "email") await emailFresh(ticket, msg);
      return;
    }

    const fail = (why) =>
      recordEvent({
        ticket,
        actor: { id: null, name: "Email" },
        type: "emailFailed",
        body: `couldn't send this reply by email: ${why}`,
      });

    const [box] = last.mailboxId
      ? await db
          .select()
          .from(mailboxes)
          .where(eq(mailboxes.id, last.mailboxId))
      : [];
    if (!box) return fail("the mailbox it came in on was removed.");

    // The thread so far, so it shows as one conversation in their inbox
    const thread = (
      await db
        .select({ id: emailMessages.messageId })
        .from(emailMessages)
        .where(eq(emailMessages.ticketId, ticketId))
        .orderBy(asc(emailMessages.createdAt))
    ).map((r) => r.id);

    const domain = box.address.split("@")[1] || "helpdesk";
    const newId = `<ticket-${ticketId}-${messageId}-${crypto.randomBytes(4).toString("hex")}@${domain}>`;
    const subject = `Re: ${ticket.subject.replace(/^(re|fw|fwd):\s*/i, "").replace(/\s*\[#\d+\]\s*$/, "")} [#${ticket.id}]`;

    try {
      const auth = await authFor(box);
      await smtpTransport(box, auth).sendMail({
        // An agent's reply: their name. An automatic reply: the mailbox's
        // name (Integrations → Email), e.g. "Uplink Support"
        from: {
          name: msg.authorId
            ? msg.authorName
            : box.name || msg.authorName || box.address,
          address: box.address,
        },
        to: last.address,
        subject,
        text: msg.body,
        messageId: newId,
        inReplyTo: last.messageId,
        references: thread.slice(-10),
        attachments: await filesToSend(messageId),
      });
    } catch (err) {
      return fail(explain(err, box));
    }
    await db.insert(emailMessages).values({
      messageId: newId,
      ticketId,
      mailboxId: box.id,
      direction: "out",
      address: last.address,
    });
  } catch (err) {
    console.error(`Emailing reply on #${ticketId}:`, err);
  }
}

// A reply by email on a ticket that didn't come by email: a new email to
// the customer's address, from the agent's mailbox or the company's.
// Their reply to it comes back to this ticket (its Message-ID is kept).
async function emailFresh(ticket, msg) {
  const fail = (why) =>
    recordEvent({
      ticket,
      actor: { id: null, name: "Email" },
      type: "emailFailed",
      body: `couldn't send this reply by email: ${why}`,
    });
  const [customer] = await db
    .select()
    .from(customers)
    .where(eq(customers.id, ticket.customerId));
  const to = customer?.email;
  if (!to) return fail("the customer has no email address.");
  const box = await senderFor(msg.authorId);
  if (!box)
    return fail(
      "there's no mailbox to send from. Connect one in Integrations → Email.",
    );

  const domain = box.address.split("@")[1] || "helpdesk";
  const newId = `<ticket-${ticket.id}-${msg.id}-${crypto.randomBytes(4).toString("hex")}@${domain}>`;
  // Earlier emails we sent on this ticket, so it stays one conversation
  const thread = (
    await db
      .select({ id: emailMessages.messageId })
      .from(emailMessages)
      .where(eq(emailMessages.ticketId, ticket.id))
      .orderBy(asc(emailMessages.createdAt))
  ).map((r) => r.id);
  const subject = `${thread.length ? "Re: " : ""}${ticket.subject.replace(/\s*\[#\d+\]\s*$/, "")} [#${ticket.id}]`;
  try {
    const auth = await authFor(box);
    await smtpTransport(box, auth).sendMail({
      from: {
        name: msg.authorId ? msg.authorName : box.name || box.address,
        address: box.address,
      },
      to,
      subject,
      text: msg.body,
      messageId: newId,
      ...(thread.length
        ? { inReplyTo: thread.at(-1), references: thread.slice(-10) }
        : {}),
      attachments: await filesToSend(msg.id),
    });
  } catch (err) {
    return fail(explain(err, box));
  }
  await db.insert(emailMessages).values({
    messageId: newId,
    ticketId: ticket.id,
    mailboxId: box.id,
    direction: "out",
    address: to,
  });
}

// New replies to email: looks for agents' (and automations') replies
// saved since last time, on tickets that came in by email, and emails
// them. Where it got to is kept in the settings table, so a restart
// carries on from there; the very first time, it starts from now.
let sending = false;
async function sendNewReplies() {
  if (sending) return;
  sending = true;
  try {
    const [row] = await db
      .select()
      .from(settings)
      .where(eq(settings.key, "emailOutbox"));
    let after = row?.value?.lastMessageId;
    if (after === undefined) {
      const [{ max }] = await db
        .select({ max: sql`coalesce(max(${messages.id}), 0)`.mapWith(Number) })
        .from(messages);
      after = max;
    }
    const replies = await db
      .select({ id: messages.id, ticketId: messages.ticketId })
      .from(messages)
      .where(
        and(
          eq(messages.kind, "agent"),
          sql`${messages.id} > ${after}`,
          // Chosen "by email", or on a ticket that came by email (and not
          // sent on WhatsApp instead)
          sql`(${messages.channel} = 'email' or (${messages.channel} is null and exists (select 1 from ${emailMessages} where ${emailMessages.ticketId} = ${messages.ticketId} and ${emailMessages.direction} = 'in')))`,
        ),
      )
      .orderBy(asc(messages.id))
      .limit(50);
    // Nothing new to email: still move on past any other new messages
    const [{ newest }] = await db
      .select({ newest: sql`coalesce(max(${messages.id}), 0)`.mapWith(Number) })
      .from(messages);
    for (const reply of replies) {
      await emailReply(reply.ticketId, reply.id);
      after = reply.id;
    }
    if (replies.length < 50) after = Math.max(after, newest);
    await db
      .insert(settings)
      .values({ key: "emailOutbox", value: { lastMessageId: after } })
      .onConflictDoUpdate({
        target: settings.key,
        set: { value: { lastMessageId: after } },
      });
  } finally {
    sending = false;
  }
}

// ============================================================
// The routes
// ============================================================

// Microsoft/Google send the browser back here after signing in. It's
// before the Admin check below so problems come back as a message on the
// page; it only works for the same signed-in person who started it.
emailRouter.get("/oauth/callback", async (req, res) => {
  const state = String(req.query.state ?? "");
  const started = pending.get(state);
  pending.delete(state);
  const back = (params) =>
    res.redirect(
      `${started?.origin ?? ""}/integrations?${new URLSearchParams(params)}`,
    );
  if (!started || started.until < Date.now() || started.userId !== req.user?.id)
    return back({
      emailError: "That sign-in took too long or was already used. Try again.",
    });
  if (req.query.error)
    return back({
      emailError: `${PROVIDERS[started.provider].label} said: ${String(
        req.query.error_description || req.query.error,
      )
        .split("\n")[0]
        .slice(0, 300)}`,
    });

  try {
    const { provider } = started;
    const data = await tokenRequest(provider, {
      grant_type: "authorization_code",
      code: String(req.query.code ?? ""),
      redirect_uri: started.redirectUri,
      ...(provider === "microsoft" ? { scope: PROVIDERS.microsoft.scope } : {}),
    });
    if (!data.refresh_token)
      throw new BadInput(
        `${PROVIDERS[provider].label} didn't allow staying signed in. Try again.`,
      );
    const address = emailFromIdToken(data.id_token ?? "");
    if (!address)
      throw new BadInput("Couldn't tell which email address signed in.");

    const box = {
      provider,
      address,
      username: address,
      imapHost: PROVIDERS[provider].imap.host,
      imapPort: PROVIDERS[provider].imap.port,
      smtpHost: PROVIDERS[provider].smtp.host,
      smtpPort: PROVIDERS[provider].smtp.port,
    };
    await tryMailbox(box, { user: address, accessToken: data.access_token });

    // A mailbox that's already here (signing in again) keeps its settings
    const [existing] = await db
      .select()
      .from(mailboxes)
      .where(eq(mailboxes.address, address));
    // An agent connecting their own mailbox (Integrations, for agents):
    // one that's someone else's stays theirs
    if (started.mine && existing && existing.assigneeId !== started.userId)
      throw new BadInput(
        `${address} is already connected by someone else. Ask an Admin if it should be yours.`,
      );
    let saved;
    if (existing) {
      [saved] = await db
        .update(mailboxes)
        .set({
          ...box,
          secret: seal(data.refresh_token),
          lastError: null,
          enabled: true,
        })
        .where(eq(mailboxes.id, existing.id))
        .returning();
    } else {
      [saved] = await db
        .insert(mailboxes)
        .values({
          ...box,
          secret: seal(data.refresh_token),
          // An agent's own mailbox: its new tickets are theirs
          ...(started.mine ? { assigneeId: started.userId } : {}),
        })
        .returning();
    }
    accessTokens.set(saved.id, {
      token: data.access_token,
      until: Date.now() + (data.expires_in ?? 3600) * 1000,
    });
    checkMailbox(saved).catch(() => {});
    back({ emailConnected: address });
  } catch (err) {
    back({ emailError: explain(err) });
  }
});

// ---------- An agent's own mailboxes (Integrations, for agents) ----------
// Every member of staff can connect, check, test and remove their own
// mailboxes: the ones whose new tickets go to them. Everything else
// (other people's mailboxes, teams, filters, the sign-in apps) is for
// Admins, below.

const mine = requireRole(...STAFF);

async function myMailboxes(user) {
  const apps = await loadApps();
  const boxes = await db
    .select()
    .from(mailboxes)
    .where(eq(mailboxes.assigneeId, user.id))
    .orderBy(asc(mailboxes.id));
  return {
    // Which sign-ins an Admin has set up (otherwise only "Other email")
    signIns: {
      microsoft: Boolean(apps.microsoft?.clientId && apps.microsoft?.secret),
      google: Boolean(apps.google?.clientId && apps.google?.secret),
    },
    mailboxes: boxes.map(publicMailbox),
  };
}

async function myMailbox(id, user) {
  const box = await findMailbox(id);
  if (box.assigneeId !== user.id)
    throw new BadInput("That mailbox isn't yours.", 404);
  return box;
}

emailRouter.get("/mine", mine, async (req, res) => {
  res.json(await myMailboxes(req.user));
});

emailRouter.post("/mine/oauth/start", mine, async (req, res) => {
  res.json(await startSignIn(req, { mine: true }));
});

emailRouter.post("/mine/mailboxes", mine, async (req, res) => {
  await addImapMailbox(req.body, { assigneeId: req.user.id });
  res.status(201).json(await myMailboxes(req.user));
});

// Only the sender name, on/off, and a new password: who gets its tickets,
// its team and who may email it are an Admin's choice
emailRouter.patch("/mine/mailboxes/:id", mine, async (req, res) => {
  const box = await myMailbox(req.params.id, req.user);
  const b = req.body ?? {};
  const changes = {};
  if ("name" in b)
    changes.name = String(b.name ?? "")
      .trim()
      .slice(0, 100);
  if ("enabled" in b) changes.enabled = Boolean(b.enabled);
  if (b.password && box.provider === "imap") {
    const password = String(b.password);
    await tryMailbox(box, { user: box.username, pass: password });
    changes.secret = seal(password);
    changes.lastError = null;
  }
  if (Object.keys(changes).length)
    await db.update(mailboxes).set(changes).where(eq(mailboxes.id, box.id));
  res.json(await myMailboxes(req.user));
});

emailRouter.delete("/mine/mailboxes/:id", mine, async (req, res) => {
  const box = await myMailbox(req.params.id, req.user);
  await db.delete(mailboxes).where(eq(mailboxes.id, box.id));
  accessTokens.delete(box.id);
  res.json(await myMailboxes(req.user));
});

emailRouter.post("/mine/mailboxes/:id/check", mine, async (req, res) => {
  await checkMailbox(await myMailbox(req.params.id, req.user));
  res.json(await myMailboxes(req.user));
});

emailRouter.post("/mine/mailboxes/:id/test", mine, async (req, res) => {
  res.json(await sendTest(await myMailbox(req.params.id, req.user), req.user));
});

emailRouter.use(requireRole("owner", "admin"));

function publicMailbox(b) {
  return {
    id: b.id,
    address: b.address,
    name: b.name,
    provider: b.provider,
    imapHost: b.imapHost,
    imapPort: b.imapPort,
    smtpHost: b.smtpHost,
    smtpPort: b.smtpPort,
    username: b.username,
    assigneeId: b.assigneeId,
    departmentId: b.departmentId,
    enabled: b.enabled,
    newTicketsFrom: b.newTicketsFrom,
    lastCheckedAt: b.lastCheckedAt ? b.lastCheckedAt.getTime() : null,
    lastError: b.lastError,
  };
}

async function overview() {
  const apps = await loadApps();
  const boxes = await db.select().from(mailboxes).orderBy(asc(mailboxes.id));
  const agents = await db
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(
      and(
        inArray(users.role, ["owner", "admin", "agent"]),
        eq(users.status, "active"),
        // (maintenance accounts don't get tickets, db/schema.js)
        sql`coalesce(${users.maintenance}, false) = false`,
      ),
    )
    .orderBy(asc(users.name));
  const teams = await db
    .select({ id: departments.id, name: departments.name })
    .from(departments)
    .orderBy(asc(departments.name));
  return {
    apps: {
      microsoft: {
        clientId: apps.microsoft?.clientId ?? "",
        tenant: apps.microsoft?.tenant ?? "common",
        ready: Boolean(apps.microsoft?.clientId && apps.microsoft?.secret),
      },
      google: {
        clientId: apps.google?.clientId ?? "",
        ready: Boolean(apps.google?.clientId && apps.google?.secret),
      },
    },
    mailboxes: boxes.map(publicMailbox),
    defaultMailboxId: await defaultMailboxId(),
    // "How did we do?" emails when tickets are resolved (notices.js)
    feedbackEmail: (await feedbackSetting())?.enabled !== false,
    closedEmail: (await closedEmailSetting())?.enabled !== false,
    // Which new tickets get a "we got your request" email
    confirmations: await confirmSettings(),
    filters: await emailFilters(),
    agents,
    teams,
  };
}

async function findMailbox(id) {
  const [box] = await db
    .select()
    .from(mailboxes)
    .where(eq(mailboxes.id, Number(id) || 0));
  if (!box) throw new BadInput("That mailbox isn't connected anymore.", 404);
  return box;
}

const cleanHost = (value, label) => {
  const host = String(value ?? "")
    .trim()
    .toLowerCase();
  if (!/^[a-z0-9.-]{3,253}$/.test(host))
    throw new BadInput(
      `Enter the ${label} server's name, e.g. mail.example.com.`,
    );
  return host;
};
const cleanPort = (value, label) => {
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new BadInput(`The ${label} port isn't valid.`);
  return port;
};
const cleanAddress = (value) => {
  const address = String(value ?? "")
    .trim()
    .toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) || address.length > 254)
    throw new BadInput("Enter a valid email address.");
  return address;
};

emailRouter.get("/", async (req, res) => {
  res.json(await overview());
});

// Save (or clear) the Microsoft or Google sign-in app
emailRouter.put("/apps/:provider", async (req, res) => {
  const provider = req.params.provider;
  if (!PROVIDERS[provider]) throw new BadInput("Unknown sign-in.", 404);
  const apps = await loadApps();
  const clientId = String(req.body?.clientId ?? "").trim();
  const clientSecret = String(req.body?.clientSecret ?? "").trim();
  if (!clientId) {
    delete apps[provider];
  } else {
    if (clientId.length > 200)
      throw new BadInput("That Client ID is too long.");
    const before = apps[provider] ?? {};
    // The secret is never sent back to the page, so an empty one = keep
    if (!clientSecret && !before.secret)
      throw new BadInput("Paste the Client secret too.");
    apps[provider] = {
      clientId,
      secret: clientSecret ? seal(clientSecret) : before.secret,
      ...(provider === "microsoft"
        ? { tenant: String(req.body?.tenant ?? "").trim() || "common" }
        : {}),
    };
    if (
      provider === "microsoft" &&
      !/^[a-z0-9.-]{3,100}$/i.test(apps[provider].tenant)
    )
      throw new BadInput(
        "The tenant should be common, organizations, or your tenant ID/domain.",
      );
  }
  await saveApps(apps);
  res.json(await overview());
});

// Start signing in to a Microsoft/Google mailbox: the page sends the
// browser to the URL this returns
emailRouter.post("/oauth/start", async (req, res) => {
  res.json(await startSignIn(req, { mine: false }));
});

async function startSignIn(req, { mine }) {
  const provider = String(req.body?.provider ?? "");
  if (!PROVIDERS[provider]) throw new BadInput("Unknown sign-in.");
  let origin;
  try {
    origin = new URL(String(req.body?.origin ?? ""));
  } catch {
    throw new BadInput("The page's address is missing.");
  }
  // Only this site's own address (not some other site)
  if (
    !["http:", "https:"].includes(origin.protocol) ||
    origin.hostname !== req.hostname
  )
    throw new BadInput(
      "Open this page on the helpdesk's own address and try again.",
    );
  const app = await appFor(provider);
  const state = crypto.randomBytes(24).toString("base64url");
  const redirectUri = `${origin.origin}/api/email/oauth/callback`;
  pending.set(state, {
    provider,
    redirectUri,
    origin: origin.origin,
    userId: req.user.id,
    mine,
    until: Date.now() + 15 * 60 * 1000,
  });
  const url = new URL(PROVIDERS[provider].authorize(app.tenant));
  url.search = new URLSearchParams({
    client_id: app.clientId,
    response_type: "code",
    redirect_uri: redirectUri,
    scope: PROVIDERS[provider].scope,
    state,
    ...PROVIDERS[provider].extra,
  });
  return { url: url.toString() };
}

async function closedEmailSetting() {
  const [row] = await db
    .select()
    .from(settings)
    .where(eq(settings.key, "closedEmail"));
  return row?.value;
}

async function feedbackSetting() {
  const [row] = await db
    .select()
    .from(settings)
    .where(eq(settings.key, "feedbackEmail"));
  return row?.value;
}

// The always ignore / always allow lists: email addresses ("senders")
// and whole domains ("domains"), e.g. { ignore: { senders: [...],
// domains: [...] }, allow: {...} }
emailRouter.put("/filters", async (req, res) => {
  const clean = (list) =>
    [
      ...new Set(
        (Array.isArray(list) ? list : [])
          .map((v) =>
            String(v ?? "")
              .trim()
              .toLowerCase()
              .replace(/^@/, ""),
          )
          .filter((v) => /^[^\s@]+(@[^\s@]+)?$/.test(v) && v.length <= 254),
      ),
    ].slice(0, 500);
  const pick = (part) => ({
    senders: clean(part?.senders).filter((v) => v.includes("@")),
    domains: clean(part?.domains).filter((v) => !v.includes("@")),
  });
  const value = {
    ignore: pick(req.body?.ignore),
    allow: pick(req.body?.allow),
  };
  await db
    .insert(settings)
    .values({ key: "emailFilters", value })
    .onConflictDoUpdate({ target: settings.key, set: { value } });
  res.json(await overview());
});

// Which new tickets get a "we got your request" email, by how they came
// in: { email, portal, website } (all on to start with)
emailRouter.put("/confirmations", async (req, res) => {
  const value = {};
  for (const key of Object.keys(CONFIRM_DEFAULTS))
    if (key in (req.body ?? {})) value[key] = Boolean(req.body[key]);
  const current = await confirmSettings();
  const merged = { ...current, ...value };
  await db
    .insert(settings)
    .values({ key: "ticketConfirmations", value: merged })
    .onConflictDoUpdate({ target: settings.key, set: { value: merged } });
  res.json(await overview());
});

// Turn the "how did we do?" emails on or off (they're on to start with)
emailRouter.put("/feedback", async (req, res) => {
  const value = { enabled: Boolean(req.body?.enabled) };
  await db
    .insert(settings)
    .values({ key: "feedbackEmail", value })
    .onConflictDoUpdate({ target: settings.key, set: { value } });
  res.json(await overview());
});

// Turn the "your ticket is closed" emails on or off (on to start with)
emailRouter.put("/closed-email", async (req, res) => {
  const value = { enabled: Boolean(req.body?.enabled) };
  await db
    .insert(settings)
    .values({ key: "closedEmail", value })
    .onConflictDoUpdate({ target: settings.key, set: { value } });
  res.json(await overview());
});

// The company mailbox: emails that aren't from a particular agent's own
// mailbox go out from it (replies by email, and later invites etc.)
emailRouter.put("/default", async (req, res) => {
  const id = req.body?.mailboxId ? Number(req.body.mailboxId) : null;
  if (id) await findMailbox(id);
  const value = { mailboxId: id };
  await db
    .insert(settings)
    .values({ key: "emailDefault", value })
    .onConflictDoUpdate({ target: settings.key, set: { value } });
  res.json(await overview());
});

// Add an "Other" mailbox: email address and password
emailRouter.post("/mailboxes", async (req, res) => {
  await addImapMailbox(req.body);
  res.status(201).json(await overview());
});

// assigneeId: whose it is (an agent adding their own)
async function addImapMailbox(body, { assigneeId = null } = {}) {
  const b = body ?? {};
  const address = cleanAddress(b.address);
  const password = String(b.password ?? "");
  if (!password)
    throw new BadInput("Enter the mailbox's password (or app password).");
  const box = {
    provider: "imap",
    address,
    name: String(b.name ?? "")
      .trim()
      .slice(0, 100),
    username: String(b.username ?? "").trim() || address,
    imapHost: cleanHost(b.imapHost, "incoming (IMAP)"),
    imapPort: cleanPort(b.imapPort, "IMAP"),
    smtpHost: cleanHost(b.smtpHost, "outgoing (SMTP)"),
    smtpPort: cleanPort(b.smtpPort, "SMTP"),
  };
  const [taken] = await db
    .select({ id: mailboxes.id })
    .from(mailboxes)
    .where(eq(mailboxes.address, address));
  if (taken) throw new BadInput("That mailbox is already connected.");
  await tryMailbox(box, { user: box.username, pass: password });
  const [saved] = await db
    .insert(mailboxes)
    .values({ ...box, secret: seal(password), assigneeId })
    .returning();
  await checkMailbox(saved);
  return saved;
}

// Change a mailbox: sender name, agent, team, on/off, or a new password
emailRouter.patch("/mailboxes/:id", async (req, res) => {
  const box = await findMailbox(req.params.id);
  const b = req.body ?? {};
  const changes = {};
  if ("name" in b)
    changes.name = String(b.name ?? "")
      .trim()
      .slice(0, 100);
  if ("enabled" in b) changes.enabled = Boolean(b.enabled);
  if ("newTicketsFrom" in b)
    changes.newTicketsFrom = b.newTicketsFrom === "anyone" ? "anyone" : "known";
  if ("assigneeId" in b) {
    changes.assigneeId = b.assigneeId || null;
    if (changes.assigneeId) {
      const [agent] = await db
        .select({ id: users.id })
        .from(users)
        .where(
          and(
            eq(users.id, changes.assigneeId),
            inArray(users.role, ["owner", "admin", "agent"]),
          ),
        );
      if (!agent) throw new BadInput("Pick someone from the team.");
    }
  }
  if ("departmentId" in b) {
    changes.departmentId = b.departmentId || null;
    if (changes.departmentId) {
      const [team] = await db
        .select({ id: departments.id })
        .from(departments)
        .where(eq(departments.id, changes.departmentId));
      if (!team) throw new BadInput("Pick a team from the list.");
    }
  }
  if (b.password && box.provider === "imap") {
    const password = String(b.password);
    await tryMailbox(box, { user: box.username, pass: password });
    changes.secret = seal(password);
    changes.lastError = null;
  }
  if (Object.keys(changes).length)
    await db.update(mailboxes).set(changes).where(eq(mailboxes.id, box.id));
  res.json(await overview());
});

emailRouter.delete("/mailboxes/:id", async (req, res) => {
  const box = await findMailbox(req.params.id);
  await db.delete(mailboxes).where(eq(mailboxes.id, box.id));
  accessTokens.delete(box.id);
  res.json(await overview());
});

// Check for new emails now
emailRouter.post("/mailboxes/:id/check", async (req, res) => {
  const box = await findMailbox(req.params.id);
  await checkMailbox(box);
  res.json(await overview());
});

// Send a test email to yourself from this mailbox
emailRouter.post("/mailboxes/:id/test", async (req, res) => {
  res.json(await sendTest(await findMailbox(req.params.id), req.user));
});

async function sendTest(box, user) {
  try {
    const auth = await authFor(box);
    await smtpTransport(box, auth).sendMail({
      from: { name: box.name || box.address, address: box.address },
      to: user.email,
      subject: "Test email from the helpdesk",
      text: `This is a test from the helpdesk, sent with ${box.address}.\n\nIf you can read this, replies to email tickets will reach your customers.`,
    });
  } catch (err) {
    throw new BadInput(`Sending didn't work: ${explain(err, box)}`);
  }
  return { ok: true, to: user.email };
}

// ============================================================
// Email review: emails waiting for someone to decide (all staff)
// ============================================================

reviewRouter.use(requireRole(...STAFF));

const HELD_DIR = () => path.join(UPLOAD_DIR, "held");

async function heldList() {
  const rows = await db
    .select()
    .from(heldEmails)
    .orderBy(desc(heldEmails.receivedAt))
    .limit(500);
  return rows.map((h) => ({
    id: h.id,
    from: h.fromAddress,
    name: h.fromName,
    subject: h.subject,
    snippet: h.snippet,
    reason: h.reason,
    at: h.receivedAt.getTime(),
  }));
}

async function forgetHeld(rows) {
  if (!rows.length) return;
  await db.delete(heldEmails).where(
    inArray(
      heldEmails.id,
      rows.map((r) => r.id),
    ),
  );
  for (const r of rows)
    await fs.promises.unlink(path.join(HELD_DIR(), r.rawFile)).catch(() => {});
  sendToEveryone("changed", { resource: "heldEmails" });
}

// After 30 days, waiting emails are cleared out (checked every minute
// with the mailboxes)
async function clearOldHeld() {
  const old = await db
    .select()
    .from(heldEmails)
    .where(sql`${heldEmails.receivedAt} < now() - interval '30 days'`)
    .limit(200);
  await forgetHeld(old);
}

const cleanIds = (ids) =>
  (Array.isArray(ids) ? ids : [])
    .map(Number)
    .filter(Number.isInteger)
    .slice(0, 500);

reviewRouter.get("/", async (req, res) => {
  res.json(await heldList());
});

// Make tickets of them, exactly as if they'd come in normally (with
// their attachments, assigned by their mailbox's settings)
reviewRouter.post("/accept", async (req, res) => {
  const ids = cleanIds(req.body?.ids);
  const rows = ids.length
    ? await db.select().from(heldEmails).where(inArray(heldEmails.id, ids))
    : [];
  let made = 0;
  const done = [];
  for (const row of rows) {
    let [box] = row.mailboxId
      ? await db.select().from(mailboxes).where(eq(mailboxes.id, row.mailboxId))
      : [];
    box ??= (await db.select().from(mailboxes).limit(1))[0];
    try {
      const source = await fs.promises.readFile(
        path.join(HELD_DIR(), row.rawFile),
      );
      if (box) {
        await receiveEmail(box, source, { force: true });
        made++;
      }
    } catch (err) {
      console.error(`Email review #${row.id}:`, err.message);
    }
    done.push(row);
  }
  await forgetHeld(done);
  res.json({ made, held: await heldList() });
});

// Drop them. always: "sender" or "domain" also puts those senders (or
// their whole domains) on the always-ignore list, and drops anything
// else waiting from them
reviewRouter.post("/ignore", async (req, res) => {
  const ids = cleanIds(req.body?.ids);
  let rows = ids.length
    ? await db.select().from(heldEmails).where(inArray(heldEmails.id, ids))
    : [];
  const always = req.body?.always;
  if (always === "sender" || always === "domain") {
    const filters = await emailFilters();
    const key = always === "sender" ? "senders" : "domains";
    const values = rows.map((r) =>
      always === "sender" ? r.fromAddress : r.fromAddress.split("@")[1],
    );
    filters.ignore[key] = [...new Set([...filters.ignore[key], ...values])];
    await db
      .insert(settings)
      .values({ key: "emailFilters", value: filters })
      .onConflictDoUpdate({ target: settings.key, set: { value: filters } });
    const all = await db.select().from(heldEmails);
    rows = all.filter((r) => onList(filters.ignore, r.fromAddress));
  }
  await forgetHeld(rows);
  res.json({ held: await heldList() });
});

// ============================================================

// When the server starts: check the mailboxes every minute, and email
// new replies every 5 seconds
export function startEmailChecks() {
  const report = (err) => console.error("Email:", err);
  setTimeout(() => checkAll().catch(report), 10 * 1000).unref();
  setInterval(() => checkAll().catch(report), CHECK_EVERY).unref();
  setInterval(() => sendNewReplies().catch(report), 5 * 1000).unref();
}
