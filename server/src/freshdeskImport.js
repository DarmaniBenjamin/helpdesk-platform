// Server-side Freshdesk import (Settings → Import from Freshdesk → "Run on
// the server"). Unlike the in-browser import, this runs on the helpdesk
// server, so it keeps going after the phone sleeps or the tab reloads. All
// state lives in the database (a settings row), so the page can be closed
// and reopened — or refreshed, as iPhone does when you switch apps — and
// still show where things are.
//
// How it runs:
//   1. start   — pull agents, groups and tickets (no notes yet), work out
//                who each agent/team should map to, and pause at "review".
//   2. review  — the page shows the matches so an Admin can check them.
//   3. confirm — the full pull (with notes) runs, then everything is
//                imported with the confirmed matches.
//
// The pull and conversion reuse the exact same code as the browser import
// (src/Components/freshdeskApi.js, freshdeskMapping.js), and the saving
// reuses import.js — one source of truth. Admins and the Super Admin only.

import { Router } from "express";
import { eq } from "drizzle-orm";
import { db } from "./db/index.js";
import { settings, users, departments, customers } from "./db/schema.js";
import { requireRole } from "./auth.js";
import { ADMINS } from "./permissions.js";
import { seal, unseal } from "./secrets.js";
import { fetchEverything } from "../../src/Components/freshdeskApi.js";
import {
  CONTACT_FIELDS,
  TICKET_FIELDS,
  guessMapping,
  sourceKeys,
  convertContacts,
  convertTickets,
  mergeCustomers,
  listFreshdeskAgents,
  listFreshdeskGroups,
  guessPerson,
  guessDepartment,
} from "../../src/Components/freshdeskMapping.js";
import {
  importCustomersBatch,
  importTicketsBatch,
  importRemindersBatch,
  savePeopleLinks,
  saveTeamLinks,
} from "./import.js";
import { importAttachments, downloadToBuffer } from "./freshdeskAttachments.js";

export const freshdeskImportRouter = Router();

const JOB = "freshdeskImportJob";
const CONN = "freshdeskConnection"; // the saved API key (sealed) + domain
const CHUNK = 1000; // import.js caps a batch at 1000
// A pull/import that hasn't saved any progress for this long is treated as
// stopped. We go by the timestamp in the database (shared by every server
// process), not an in-memory flag, so it's correct even when the host runs
// more than one process (SiteGround does).
const STALE_MS = 90 * 1000;
const CONN_TTL = 14 * 24 * 60 * 60 * 1000; // saved key lasts 14 days

// The running job's abort handle in THIS process (for Stop). It is NOT used
// to decide whether a job is alive — that's the timestamp above — because
// another process may be the one running it.
let active = null;

// ---------- the job row ----------

async function loadJob() {
  const [row] = await db.select().from(settings).where(eq(settings.key, JOB));
  return row?.value ?? null;
}
async function saveJob(value) {
  await db
    .insert(settings)
    .values({ key: JOB, value })
    .onConflictDoUpdate({ target: settings.key, set: { value } });
}
async function patchJob(patch) {
  const next = { ...((await loadJob()) ?? {}), ...patch, updatedAt: Date.now() };
  await saveJob(next);
  return next;
}
// What the page sees — never the API key, plus a "stale" flag if a
// pull/import went quiet (the server likely restarted mid-run). Staleness
// is from the shared timestamp, so every process agrees.
function publicJob(j) {
  if (!j) return { status: "idle" };
  const rest = { ...j };
  delete rest.secret; // never send the API key to the page
  const stuck =
    ["pulling", "importing"].includes(j.status) &&
    Date.now() - (j.updatedAt ?? 0) > STALE_MS;
  return { ...rest, stale: stuck };
}

// ---------- the saved connection (API key), kept securely ----------
//
// The key is encrypted with the server's secret key (secrets.js, same as
// mailbox passwords) and stored in its own settings row with an expiry, so
// the Admin doesn't retype it every import. It's never sent back to the page
// — only the domain and when it expires.

async function loadConnection() {
  const [row] = await db.select().from(settings).where(eq(settings.key, CONN));
  const c = row?.value ?? null;
  if (!c) return null;
  if (!c.expiresAt || c.expiresAt < Date.now()) {
    await clearConnection();
    return null;
  }
  return c;
}
async function saveConnection(domain, apiKey) {
  await db
    .insert(settings)
    .values({
      key: CONN,
      value: { domain, secret: seal(apiKey), expiresAt: Date.now() + CONN_TTL },
    })
    .onConflictDoUpdate({
      target: settings.key,
      set: {
        value: {
          domain,
          secret: seal(apiKey),
          expiresAt: Date.now() + CONN_TTL,
        },
      },
    });
}
async function clearConnection() {
  await db.delete(settings).where(eq(settings.key, CONN));
}
// The key for a run: the one just typed, else the saved one. Returns
// { domain, apiKey } or null if there's nothing usable.
async function connectionFor(domain, apiKey) {
  if (domain && apiKey) return { domain, apiKey };
  const saved = await loadConnection();
  if (!saved) return null;
  try {
    return { domain: saved.domain, apiKey: unseal(saved.secret) };
  } catch {
    await clearConnection();
    return null;
  }
}
// The summary the page may see: the domain and expiry, never the key.
function publicConnection(c) {
  return c ? { domain: c.domain, expiresAt: c.expiresAt } : null;
}

function isRunning(j) {
  return !!j && ["pulling", "importing"].includes(j.status);
}
// Running, but no progress saved for a while — the process doing it is gone.
function isStale(j) {
  return isRunning(j) && Date.now() - (j?.updatedAt ?? 0) > STALE_MS;
}
// Everything the /status, /start, /confirm, /resume and /cancel endpoints
// return: the job plus the saved-connection summary.
async function statusPayload() {
  return {
    ...publicJob(await loadJob()),
    connection: publicConnection(await loadConnection()),
  };
}

// ---------- talking to Freshdesk (same engine as the browser) ----------

// The browser calls Freshdesk through the server's /freshdesk-api proxy; on
// the server we call Freshdesk straight, the same way that proxy does
// (freshdesk.js). Given to the shared pull engine as connection.request.
function makeRequest(domain, apiKey) {
  return (path, { signal } = {}) =>
    fetch(`https://${domain}.freshdesk.com/api/v2${path}`, {
      signal,
      headers: {
        Authorization: `Basic ${Buffer.from(`${apiKey}:X`).toString("base64")}`,
        "Content-Type": "application/json",
      },
    });
}

// Save progress to the job row, but at most ~once a second (the pull calls
// back often, and each save is a database write)
function throttledProgress() {
  let last = 0;
  return (p) => {
    const now = Date.now();
    if (now - last < 1000) return;
    last = now;
    patchJob({ progress: p }).catch(() => {});
  };
}

async function loadTeam() {
  return db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      title: users.title,
      role: users.role,
      status: users.status,
      freshdeskAgentId: users.freshdeskAgentId,
    })
    .from(users);
}

// ---------- phase 1: pull + propose matches, then pause ----------

async function runReview(domain, apiKey) {
  const abort = new AbortController();
  active = { abort };
  const onProgress = throttledProgress();
  try {
    const connection = { domain, apiKey, request: makeRequest(domain, apiKey) };
    const data = await fetchEverything(connection, {
      withConversations: false, // notes come in the full pull after confirm
      signal: abort.signal,
      onProgress,
    });

    const ticketMapping = guessMapping(TICKET_FIELDS, sourceKeys(data.tickets));
    const team = await loadTeam();
    const depts = await db
      .select({
        id: departments.id,
        name: departments.name,
        freshdeskGroupId: departments.freshdeskGroupId,
      })
      .from(departments);

    const agents = listFreshdeskAgents(
      data.tickets,
      ticketMapping,
      data.agents,
    ).map((a) => {
      const userId = guessPerson(a, team) || "";
      return {
        key: a.key,
        name: a.name,
        email: a.email,
        tickets: a.tickets,
        suggestion: userId,
        suggestionName: team.find((m) => m.id === userId)?.name ?? "",
      };
    });
    const groups = listFreshdeskGroups(
      data.tickets,
      ticketMapping,
      data.groups ?? [],
    ).map((g) => {
      const deptId = guessDepartment(g, depts) || "";
      return {
        key: g.key,
        name: g.name,
        tickets: g.tickets,
        suggestion: deptId,
        suggestionName: depts.find((d) => d.id === deptId)?.name ?? "",
      };
    });

    await patchJob({
      status: "review",
      pulled: {
        tickets: data.tickets.length,
        contacts: data.contacts.length,
        agents: data.agents.length,
        groups: (data.groups ?? []).length,
      },
      agents,
      groups,
      // the chosen matches start as the suggestions; the page can change them
      people: Object.fromEntries(agents.map((a) => [a.key, a.suggestion])),
      teams: Object.fromEntries(groups.map((g) => [g.key, g.suggestion])),
      progress: { message: "Ready for you to check the matches" },
    });
  } catch (err) {
    await patchJob(
      err.name === "AbortError"
        ? { status: "cancelled", progress: { message: "Stopped." } }
        : { status: "failed", error: String(err.message ?? err).slice(0, 400) },
    );
  } finally {
    active = null;
  }
}

// ---------- phase 2: full pull + import ----------

async function runImport(user) {
  const job = await loadJob();
  // The key comes from the saved connection (or, as a fallback, the one
  // stored on the job while it was running).
  const conn = await connectionFor(job.domain, null);
  let apiKey = conn?.apiKey;
  if (!apiKey) {
    try {
      apiKey = unseal(job.secret);
    } catch {
      await patchJob({
        status: "failed",
        error: "The saved connection expired. Start the import again.",
      });
      return;
    }
  }
  const domain = job.domain;
  const abort = new AbortController();
  active = { abort };
  const onProgress = throttledProgress();
  try {
    await patchJob({
      status: "importing",
      progress: { message: "Pulling everything from Freshdesk…" },
    });
    const connection = { domain, apiKey, request: makeRequest(domain, apiKey) };
    const data = await fetchEverything(connection, {
      withConversations: true,
      signal: abort.signal,
      onProgress,
    });

    // Convert — same steps and order as the browser import
    const contactMapping = guessMapping(
      CONTACT_FIELDS,
      sourceKeys(data.contacts),
    );
    const ticketMapping = guessMapping(TICKET_FIELDS, sourceKeys(data.tickets));
    const team = await loadTeam();
    const teamEmails = new Set(
      team.map((m) => m.email?.toLowerCase()).filter(Boolean),
    );
    // A staff member who only opened tickets for themselves isn't a customer
    const contactList = data.contacts.filter(
      (c) => !(c.from_ticket && teamEmails.has(c.email?.toLowerCase())),
    );
    const contacts = convertContacts(
      contactList,
      contactMapping,
      data.companies,
    );
    const existing = await db.select().from(customers);
    const customerMerge = mergeCustomers(existing, contacts.contacts, "newer");
    const converted = convertTickets(
      data.tickets,
      ticketMapping,
      customerMerge.list,
      {
        aliases: customerMerge.aliases,
        people: job.people ?? {},
        teams: job.teams ?? {},
        department: null,
        agents: data.agents ?? [],
        teamEmails: [...teamEmails],
        groupNames: new Map(
          (data.groups ?? []).map((g) => [String(g.id), g.name ?? ""]),
        ),
      },
    );

    await patchJob({ progress: { message: "Saving to the helpdesk…" } });

    // Save, in batches of at most CHUNK (import.js limit). "newer" keeps
    // anything added here and fixes note authors on re-runs.
    const custRes = await inChunks(contacts.contacts, (c) =>
      importCustomersBatch(c, false),
    );
    const tickRes = await inChunks(converted.tickets, (c) =>
      importTicketsBatch(c, "newer"),
    );
    const remRes = await inChunks(converted.reminders, (c) =>
      importRemindersBatch(c, user),
    );
    // Remember which agent each matched person is, for next time
    const peopleLinks = Object.entries(job.people ?? {})
      .filter(([key, userId]) => userId && /^\d+$/.test(key))
      .map(([key, userId]) => ({ userId, freshdeskAgentId: Number(key) }));
    await savePeopleLinks(peopleLinks);
    // Remember which group each matched department is, for next time (so
    // teams auto-map by ID on the next import, the same as agents do)
    const teamLinks = Object.entries(job.teams ?? {})
      .filter(([key, deptId]) => deptId && /^\d+$/.test(key))
      .map(([key, deptId]) => ({ departmentId: deptId, freshdeskGroupId: Number(key) }));
    await saveTeamLinks(teamLinks);

    // Bring over the files on tickets (photos, PDFs, documents…). This
    // downloads each one from Freshdesk and stores it on the matching
    // message, so it shows on the ticket like a file added here. Runs after
    // the tickets are saved, and skips files already imported.
    await patchJob({ progress: { message: "Downloading attachments…" } });
    const fileProgress = throttledProgress();
    const fileRes = await importAttachments(converted.tickets, downloadToBuffer, {
      signal: abort.signal,
      onProgress: ({ added }) =>
        fileProgress({ message: `Downloading attachments… ${added} so far` }),
    });

    await patchJob({
      status: "done",
      secret: null, // the key isn't needed any more
      finishedAt: Date.now(),
      progress: { message: "Done." },
      result: {
        customers: custRes,
        tickets: tickRes,
        reminders: remRes,
        files: fileRes,
        problems: [...contacts.skipped, ...converted.skipped].slice(0, 100),
      },
    });
  } catch (err) {
    await patchJob(
      err.name === "AbortError"
        ? { status: "cancelled", secret: null, progress: { message: "Stopped." } }
        : {
            status: "failed",
            secret: null,
            error: String(err.message ?? err).slice(0, 400),
          },
    );
  } finally {
    active = null;
  }
}

// Run a saver over a list in batches, adding up the counts
async function inChunks(list, run) {
  const total = { added: 0, updated: 0, skipped: 0, problems: [] };
  for (let i = 0; i < list.length; i += CHUNK) {
    const r = await run(list.slice(i, i + CHUNK));
    total.added += r.added ?? 0;
    total.updated += r.updated ?? 0;
    total.skipped += r.skipped ?? 0;
    if (r.problems) total.problems.push(...r.problems);
  }
  total.problems = total.problems.slice(0, 100);
  return total;
}

// ---------- endpoints ----------

// Start: use the typed key (or the saved one), remember it, and kick off
// phase 1 in the background.
freshdeskImportRouter.post("/start", requireRole(...ADMINS), async (req, res) => {
  const typedDomain = String(req.body?.domain ?? "")
    .trim()
    .toLowerCase()
    // accept either "acme" or "acme.freshdesk.com"
    .replace(/\.freshdesk\.com.*$/, "");
  const typedKey = String(req.body?.apiKey ?? "").trim();

  // No key typed → fall back to the saved connection, so the Admin doesn't
  // have to re-enter it every time.
  const conn = await connectionFor(typedDomain, typedKey);
  if (!conn)
    return res
      .status(400)
      .json({ error: "Enter your Freshdesk address and an API key." });
  const { domain, apiKey } = conn;
  if (!/^[a-z0-9-]+$/.test(domain) || !apiKey)
    return res
      .status(400)
      .json({ error: "Enter your Freshdesk address and an API key." });

  const current = await loadJob();
  if (current && isRunning(current))
    return res
      .status(409)
      .json({ error: "An import is already running. Stop it first." });
  if (active) active.abort.abort();

  // Remember the key (encrypted, with a fresh 14-day expiry) for next time.
  await saveConnection(domain, apiKey);

  await saveJob({
    status: "pulling",
    domain,
    secret: seal(apiKey),
    startedById: req.user.id,
    startedByName: req.user.name,
    startedAt: Date.now(),
    updatedAt: Date.now(),
    progress: { message: "Connecting to Freshdesk…" },
  });
  runReview(domain, apiKey).catch(() => {}); // background
  res.json(await statusPayload());
});

// Status: the page polls this; survives refresh because it's all in the DB.
// Also tells the page about the saved connection (domain + expiry only).
freshdeskImportRouter.get("/status", requireRole(...ADMINS), async (req, res) => {
  res.json(await statusPayload());
});

// Resume a pull/import that stopped (e.g. the server restarted mid-run),
// using the saved connection — no need to re-enter anything.
freshdeskImportRouter.post("/resume", requireRole(...ADMINS), async (req, res) => {
  const job = await loadJob();
  if (!job || !isStale(job))
    return res
      .status(409)
      .json({ error: "There's nothing to resume." });
  const conn = await connectionFor(job.domain, null);
  if (!conn)
    return res.status(400).json({
      error: "Your saved key has expired — start the import again.",
    });
  await patchJob({ progress: { message: "Resuming…" } });
  if (job.status === "importing") runImport(req.user).catch(() => {});
  else runReview(conn.domain, conn.apiKey).catch(() => {});
  res.json(await statusPayload());
});

// Forget the saved API key.
freshdeskImportRouter.post(
  "/disconnect",
  requireRole(...ADMINS),
  async (req, res) => {
    await clearConnection();
    res.json(await statusPayload());
  },
);

// Confirm the matches (optionally adjusted) and run the full import.
freshdeskImportRouter.post(
  "/confirm",
  requireRole(...ADMINS),
  async (req, res) => {
    const job = await loadJob();
    if (!job || job.status !== "review")
      return res
        .status(409)
        .json({ error: "There's nothing waiting to be confirmed." });
    const people =
      req.body?.people && typeof req.body.people === "object"
        ? req.body.people
        : job.people;
    const teams =
      req.body?.teams && typeof req.body.teams === "object"
        ? req.body.teams
        : job.teams;
    await patchJob({
      status: "importing",
      people,
      teams,
      progress: { message: "Starting the import…" },
    });
    runImport(req.user).catch(() => {}); // background
    res.json(await statusPayload());
  },
);

// Stop a running import (or clear a finished/failed one). The saved key is
// kept — use /disconnect to forget it.
freshdeskImportRouter.post("/cancel", requireRole(...ADMINS), async (req, res) => {
  if (active) active.abort.abort();
  await patchJob({ status: "cancelled", secret: null });
  res.json(await statusPayload());
});
