// Running the whole Freshdesk import on the server, in the background.
//
// The browser used to do all of this — page through Freshdesk's API, turn
// the records into Uplink's shape, save them, and bring the files across —
// which meant a pull of thousands of tickets died the moment the tab closed
// or the connection dropped. This runs the same pull engine here instead, so
// it keeps going on its own. The page starts it and polls how it's going;
// closing the page doesn't stop it. It's resumable: the download is kept on
// disk as it arrives (the store below), and saving is idempotent, so a
// restart carries on from where it was.
//
// The pull engine and the field mapping are the very same modules the browser
// uses (src/Components/freshdeskApi.js and freshdeskMapping.js) — they take a
// `connection.request` so they can call Freshdesk straight from here.
import { Router } from "express";
import fs from "node:fs";
import path from "node:path";
import { inArray } from "drizzle-orm";
import { db } from "./db/index.js";
import { customers, tickets, users } from "./db/schema.js";
import { requireRole } from "./auth.js";
import { ADMINS, STAFF } from "./permissions.js";
import { BadInput } from "./validate.js";
import { UPLOAD_DIR } from "./attachments.js";
import {
  getFreshdeskConfig,
  getFreshdeskStatus,
  saveFreshdeskConfig,
  saveFreshdeskMapping,
} from "./freshdeskConnection.js";
import {
  importCustomersBatch,
  importTicketsBatch,
  importRemindersBatch,
  savePeopleLinks,
  saveTeamLinks,
} from "./import.js";
import { importAttachments, downloadToBuffer } from "./freshdeskAttachments.js";

// The browser's pull engine and field mapping, reused as-is. They're loaded
// lazily (not at boot) so the server starts even if these frontend files
// aren't where expected on a given deploy — only the import feature needs them.
const engine = async () => {
  const [api, map] = await Promise.all([
    import("../../src/Components/freshdeskApi.js"),
    import("../../src/Components/freshdeskMapping.js"),
  ]);
  return { ...api, ...map };
};

// Where the download is kept while it runs, so a restart resumes instead of
// pulling everything again. A sibling of the uploads folder, so it sits on
// the same persistent disk and survives a redeploy.
const IMPORT_DIR =
  process.env.FRESHDESK_IMPORT_DIR ||
  path.join(path.dirname(path.resolve(UPLOAD_DIR)), "freshdesk-import");

// ---------- The connection the engine calls Freshdesk through ----------

export function serverConnection(cfg) {
  return {
    domain: cfg.domain,
    // The engine calls this instead of the browser's /freshdesk-api proxy.
    request(apiPath, { signal } = {}) {
      return fetch(`https://${cfg.domain}.freshdesk.com/api/v2${apiPath}`, {
        signal,
        headers: {
          // Freshdesk's login: the API key as the username, "X" as the password
          Authorization: `Basic ${Buffer.from(`${cfg.key}:X`).toString("base64")}`,
          "Content-Type": "application/json",
        },
      });
    },
  };
}

// ---------- The resumable store (on disk) ----------
//
// Mirrors the browser's IndexedDB store (src/Components/freshdeskStore.js):
// named parts (tickets, contacts, …) and one file per ticket's conversation.

const readJson = async (file) => {
  try {
    return JSON.parse(await fs.promises.readFile(file, "utf8"));
  } catch (err) {
    if (err.code === "ENOENT") return undefined;
    throw err;
  }
};
const writeJson = async (file, value) => {
  await fs.promises.writeFile(file, JSON.stringify(value));
};

export function makeStore(dir) {
  const partsDir = path.join(dir, "parts");
  const convDir = path.join(dir, "conversations");
  const convFile = (id) => path.join(convDir, `${Number(id)}.json`);
  return {
    async start() {
      await fs.promises.mkdir(partsDir, { recursive: true });
      await fs.promises.mkdir(convDir, { recursive: true });
    },
    async finish() {},
    part(name) {
      return readJson(path.join(partsDir, `${name}.json`));
    },
    savePart(name, value) {
      return writeJson(path.join(partsDir, `${name}.json`), value);
    },
    async conversationIds() {
      try {
        const files = await fs.promises.readdir(convDir);
        return new Set(
          files
            .filter((f) => f.endsWith(".json"))
            .map((f) => Number(f.slice(0, -5))),
        );
      } catch (err) {
        if (err.code === "ENOENT") return new Set();
        throw err;
      }
    },
    conversation(id) {
      return readJson(convFile(id));
    },
    saveConversation(id, value) {
      return writeJson(convFile(id), value);
    },
  };
}

// Wipe the saved download, for a clean "start over".
async function clearStore() {
  await fs.promises.rm(IMPORT_DIR, { recursive: true, force: true });
}

// ---------- The background job ----------

let job = null;

function freshCounts() {
  return {
    customers: { added: 0, updated: 0, skipped: 0 },
    tickets: { added: 0, updated: 0, skipped: 0 },
    reminders: { added: 0, updated: 0, skipped: 0 },
    files: { found: 0, added: 0, skipped: 0, failed: 0, noMatch: 0 },
    problems: [],
  };
}

// Existing customers in the shape mergeCustomers / convertTickets need, so a
// ticket's requester can be matched to a customer already here.
async function existingCustomers() {
  const rows = await db
    .select({
      id: customers.id,
      email: customers.email,
      extraEmails: customers.extraEmails,
    })
    .from(customers);
  return rows.map((c) => ({
    id: c.id,
    email: c.email ?? "",
    extraEmails: Array.isArray(c.extraEmails) ? c.extraEmails : [],
  }));
}

// For an "only new and changed" pull: what's already here, by ticket number.
async function knownTickets() {
  const rows = await db
    .select({
      id: tickets.id,
      createdAt: tickets.createdAt,
      updatedAt: tickets.updatedAt,
    })
    .from(tickets);
  return new Map(
    rows.map((t) => [
      t.id,
      { createdAt: t.createdAt.getTime(), updatedAt: t.updatedAt.getTime() },
    ]),
  );
}

// Bring one ticket's attachment links up to date right before its files are
// downloaded — Freshdesk's links expire quickly. Same idea as the browser's
// refreshAttachments. Mutates the ticket's messages in place.
async function refreshTicketLinks(freshAttachmentUrls, connection, ticket, signal) {
  const msgs = ticket.messages ?? [];
  const needConversations = msgs.slice(1).some((m) => m.attachments?.length);
  let fresh;
  try {
    fresh = await freshAttachmentUrls(connection, ticket.id, {
      withConversations: needConversations,
      signal,
    });
  } catch {
    return; // keep the old links; that ticket's files may fail, the rest come in
  }
  for (const m of msgs)
    for (const a of m.attachments ?? []) {
      const url =
        fresh.byKey.get(`${a.name}\u0000${a.size ?? 0}`) ??
        fresh.byName.get(a.name);
      if (url) a.url = url;
    }
  const first = msgs[0];
  if (first && fresh.original?.length) {
    first.attachments = first.attachments ?? [];
    const have = new Set(
      first.attachments.map((a) => `${a.name}\u0000${a.size ?? 0}`),
    );
    for (const o of fresh.original) {
      const key = `${o.name}\u0000${o.size ?? 0}`;
      if (!have.has(key)) {
        first.attachments.push(o);
        have.add(key);
      }
    }
  }
}

// The whole run: pull from Freshdesk, map, save, bring files across.
async function runImport() {
  const cfg = await getFreshdeskConfig();
  if (!cfg) throw new Error("The Freshdesk connection isn't set up.");
  const m = cfg.mapping;
  if (!m?.ticketMapping && !m?.contactMapping)
    throw new Error("The import mapping hasn't been saved yet.");

  const {
    fetchEverything,
    freshAttachmentUrls,
    convertContacts,
    convertTickets,
    mergeCustomers,
  } = await engine();

  const connection = serverConnection(cfg);
  const signal = job.stop.signal;
  const onProgress = ({ message, done, total }) => {
    if (message) job.message = message;
    if (done != null) job.done = done;
    if (total != null) job.total = total;
  };

  const includeContacts = m.includeContacts !== false;
  const includeTickets = m.includeTickets !== false;
  const replace = m.replace ?? "newer";
  const withConversations = m.withConversations !== false;

  // 1. Pull everything from Freshdesk (resumable via the store).
  job.phase = "pulling";
  const store = makeStore(IMPORT_DIR);
  const known = m.onlyNew ? await knownTickets() : undefined;
  const source = await fetchEverything(connection, {
    maxTickets: Infinity,
    withConversations,
    signal,
    onProgress,
    store,
    known,
  });
  if (signal.aborted) return;

  // 2. Map to Uplink's shape — exactly as the browser's import screen does.
  job.phase = "saving";
  job.message = "Saving what was downloaded…";
  const team = await db
    .select({ email: users.email })
    .from(users)
    .where(inArray(users.role, STAFF));
  const teamEmails = team.map((u) => u.email).filter(Boolean);
  const teamEmailSet = new Set(teamEmails.map((e) => e.toLowerCase()));

  const contactList = (source.contacts ?? []).filter(
    (c) => !(c.from_ticket && teamEmailSet.has(c.email?.toLowerCase())),
  );
  const contacts = includeContacts
    ? convertContacts(contactList, m.contactMapping, source.companies)
    : { contacts: [], skipped: [] };
  const customerMerge = mergeCustomers(
    await existingCustomers(),
    contacts.contacts,
    replace,
  );

  const converted = includeTickets
    ? convertTickets(source.tickets, m.ticketMapping, customerMerge.list, {
        aliases: customerMerge.aliases,
        people: m.matching?.people ?? {},
        teams: m.matching?.teams ?? {},
        department: m.department ?? "",
        agents: source.agents ?? [],
        teamEmails,
        groupNames: new Map(
          (source.groups ?? []).map((g) => [String(g.id), g.name ?? ""]),
        ),
      })
    : { tickets: [], reminders: [], skipped: [] };
  job.counts.problems.push(...contacts.skipped, ...converted.skipped);

  // 3. Save: customers, then tickets (with their conversations), then the
  // reminders the team opened for themselves, then the agent/department links.
  const add = (key, r) => {
    job.counts[key].added += r.added ?? 0;
    job.counts[key].updated += r.updated ?? 0;
    job.counts[key].skipped += r.skipped ?? 0;
    if (r.problems?.length) job.counts.problems.push(...r.problems);
  };
  const batches = (list, size) => {
    const out = [];
    for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
    return out;
  };

  for (const b of batches(contacts.contacts, 500)) {
    if (signal.aborted) return;
    job.message = `Saving customers… (${job.counts.customers.added + job.counts.customers.updated + job.counts.customers.skipped} of ${contacts.contacts.length})`;
    add("customers", await importCustomersBatch(b, replace === true));
  }

  const ticketsToSave = converted.tickets.map((t) => {
    const copy = { ...t };
    delete copy.requester;
    return copy;
  });
  for (const b of batches(ticketsToSave, 50)) {
    if (signal.aborted) return;
    const done =
      job.counts.tickets.added +
      job.counts.tickets.updated +
      job.counts.tickets.skipped;
    job.message = `Saving tickets… (${done} of ${ticketsToSave.length})`;
    add("tickets", await importTicketsBatch(b, replace));
  }

  const reminders = converted.reminders.map((r) => ({
    ...r,
    timeZone: "UTC",
  }));
  for (const b of batches(reminders, 200)) {
    if (signal.aborted) return;
    add("reminders", await importRemindersBatch(b, job.startedBy));
  }

  // Remember which Freshdesk agent/group each person/department is, so a
  // later pull matches by ID. Best effort — not fatal to the import.
  try {
    const peopleLinks = Object.entries(m.matching?.people ?? {})
      .filter(([key, userId]) => userId && /^\d+$/.test(key))
      .map(([key, userId]) => ({ userId, freshdeskAgentId: Number(key) }));
    if (peopleLinks.length) await savePeopleLinks(peopleLinks);
    const teamLinks = Object.entries(m.matching?.teams ?? {})
      .filter(([key, deptId]) => deptId && /^\d+$/.test(key))
      .map(([key, deptId]) => ({
        departmentId: deptId,
        freshdeskGroupId: Number(key),
      }));
    if (teamLinks.length) await saveTeamLinks(teamLinks);
  } catch (err) {
    console.error("Import links:", err.message);
  }

  // 4. Attachments: fresh links, then download straight to Drive (or disk).
  // Every ticket is checked, not only those whose replies already showed a
  // file: the files on the ORIGINAL request (the ticket description) aren't in
  // the ticket list — refreshTicketLinks discovers them per ticket. Without
  // checking every ticket, one whose only file is on the description would be
  // skipped. importAttachments is a no-op for a ticket that still has none.
  job.phase = "attachments";
  const toCheck = converted.tickets.filter((t) => (t.messages ?? []).length);
  for (const [i, t] of toCheck.entries()) {
    if (signal.aborted) return;
    job.message = `Bringing files across… ticket ${i + 1} of ${toCheck.length} (${job.counts.files.added} added)`;
    await refreshTicketLinks(freshAttachmentUrls, connection, t, signal);
    const r = await importAttachments([t], downloadToBuffer, { signal });
    job.counts.files.found += r.found;
    job.counts.files.added += r.added;
    job.counts.files.skipped += r.skipped;
    job.counts.files.failed += r.failed;
    job.counts.files.noMatch += r.noMatch;
    if (r.problems?.length && job.counts.problems.length < 50)
      job.counts.problems.push(...r.problems);
  }

  job.phase = "done";
  job.message = "Import finished.";
}

function startJob(startedBy) {
  if (job?.running) return;
  job = {
    running: true,
    phase: "starting",
    message: "Starting…",
    counts: freshCounts(),
    done: 0,
    total: 0,
    error: null,
    startedAt: Date.now(),
    startedBy,
    stop: new AbortController(),
  };
  runImport()
    .catch((err) => {
      if (err?.name === "AbortError") job.message = "Stopped.";
      else {
        job.error = err?.message ?? String(err);
        job.message = `Stopped: ${job.error}`;
      }
    })
    .finally(() => {
      job.running = false;
      job.finishedAt = Date.now();
    });
}

function jobStatus() {
  if (!job) return { running: false, started: false };
  return {
    started: true,
    running: job.running,
    phase: job.phase,
    message: job.message,
    done: job.done,
    total: job.total,
    counts: job.counts,
    error: job.error,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
  };
}

// ---------- Routes ----------

export const freshdeskImportRouter = Router();
freshdeskImportRouter.use(requireRole(...ADMINS));

// The saved connection (never the key), and whether a job is running.
freshdeskImportRouter.get("/", async (req, res) => {
  res.json({ ...(await getFreshdeskStatus()), job: jobStatus() });
});

// Save the domain + key (the key is sealed; a blank key keeps the saved one).
freshdeskImportRouter.post("/connection", async (req, res) => {
  const { domain, key, enabled } = req.body ?? {};
  try {
    await saveFreshdeskConfig({ domain, key, enabled });
  } catch (err) {
    throw new BadInput(`Couldn't save: ${err.message}`);
  }
  res.json(await getFreshdeskStatus());
});

// Check the saved domain + key actually work, and say what they can see.
freshdeskImportRouter.post("/test", async (req, res) => {
  const cfg = await getFreshdeskConfig();
  if (!cfg) throw new BadInput("Set up and save the Freshdesk connection first.");
  try {
    const { testConnection } = await engine();
    const who = await testConnection(serverConnection(cfg));
    res.json({ ok: true, ...who });
  } catch (err) {
    throw new BadInput(err.message);
  }
});

// Save the field mapping the wizard worked out (so the job can run alone).
freshdeskImportRouter.post("/mapping", async (req, res) => {
  const mapping = req.body?.mapping;
  if (!mapping || typeof mapping !== "object")
    throw new BadInput("No mapping was sent.");
  res.json(await saveFreshdeskMapping(mapping));
});

// Start the background import (resumes the saved download if there is one).
freshdeskImportRouter.post("/start", async (req, res) => {
  const cfg = await getFreshdeskConfig();
  if (!cfg) throw new BadInput("Set up and save the Freshdesk connection first.");
  if (!cfg.mapping) throw new BadInput("Save the import mapping first.");
  if (req.body?.startOver) await clearStore();
  startJob({ id: req.user.id, name: req.user.name });
  res.json(jobStatus());
});

// How it's going — the page polls this.
freshdeskImportRouter.get("/status", (req, res) => {
  res.json(jobStatus());
});

// Stop it (the saved download stays, so it can carry on later).
freshdeskImportRouter.post("/stop", (req, res) => {
  if (job?.running) job.stop.abort();
  res.json(jobStatus());
});
