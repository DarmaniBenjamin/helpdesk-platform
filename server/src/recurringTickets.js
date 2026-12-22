// Recurring tickets: templates that open a customer ticket on a schedule, so
// the team doesn't have to remember a monthly/weekly job (e.g. "confirm the
// data backup for Client X"). Customer work, so these make TICKETS; internal
// recurring tasks are repeating reminders instead.
//
// The schedule mirrors a repeating reminder: nextDueAt is the next occurrence's
// due date; a ticket is created `leadDays` before that, then nextDueAt steps
// forward by `repeat`. Managed on the Automation page (Admins).
import { Router } from "express";
import { asc, eq } from "drizzle-orm";
import { db } from "./db/index.js";
import {
  recurringTickets,
  tickets,
  messages,
  customers,
} from "./db/schema.js";
import { requireRole } from "./auth.js";
import { ADMINS } from "./permissions.js";
import { BadInput, cleanText } from "./validate.js";
import { sendToEveryone } from "./live.js";

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const REPEATS = ["weekly", "monthly"];
// Keep leadDays shorter than the interval, so a template can only ever create
// one ticket per cycle (after creating we step nextDueAt forward, and the next
// occurrence is then always in the future).
const MAX_LEAD = { weekly: 6, monthly: 28 };

// The next occurrence's due date after `at`.
function stepDate(at, repeat) {
  if (repeat === "weekly") return new Date(at.getTime() + 7 * DAY);
  // monthly: the same day next month (clamped to the month's last day)
  const next = new Date(at);
  const day = next.getUTCDate();
  next.setUTCDate(1);
  next.setUTCMonth(next.getUTCMonth() + 1);
  const last = new Date(
    Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0),
  ).getUTCDate();
  next.setUTCDate(Math.min(day, last));
  return next;
}

const ms = (d) => (d ? d.getTime() : null);
function shape(r) {
  return {
    id: r.id,
    customerId: r.customerId,
    subject: r.subject,
    description: r.description,
    departmentId: r.departmentId,
    assigneeId: r.assigneeId,
    priority: r.priority,
    repeat: r.repeat,
    leadDays: r.leadDays,
    nextDueAt: ms(r.nextDueAt),
    lastCreatedAt: ms(r.lastCreatedAt),
    active: r.active,
    createdBy: r.createdByName,
    createdAt: ms(r.createdAt),
  };
}

async function clean(body, { partial = false } = {}) {
  const b = body ?? {};
  const f = {};
  if (!partial || "customerId" in b) {
    const id = Number(b.customerId) || 0;
    const [c] = await db
      .select({ id: customers.id })
      .from(customers)
      .where(eq(customers.id, id));
    if (!c) throw new BadInput("Pick the customer this is for.");
    f.customerId = id;
  }
  if (!partial || "subject" in b) {
    f.subject = cleanText(b.subject, { label: "Subject", max: 300 });
    if (!f.subject) throw new BadInput("Give it a subject.");
  }
  if (!partial || "description" in b)
    f.description = cleanText(b.description ?? "", {
      label: "Description",
      max: 10000,
    });
  if (!partial || "departmentId" in b)
    f.departmentId = b.departmentId || null;
  if (!partial || "assigneeId" in b) f.assigneeId = b.assigneeId || null;
  if (!partial || "priority" in b) {
    const p = Number(b.priority);
    f.priority = [1, 2, 3, 4].includes(p) ? p : 2;
  }
  if (!partial || "repeat" in b)
    f.repeat = REPEATS.includes(b.repeat) ? b.repeat : "monthly";
  if (!partial || "nextDueAt" in b) {
    const at = new Date(Number(b.nextDueAt) || b.nextDueAt);
    if (Number.isNaN(at.getTime()))
      throw new BadInput("Pick the first due date.");
    f.nextDueAt = at;
  }
  if (!partial || "leadDays" in b || "repeat" in b) {
    const repeat = f.repeat ?? "monthly";
    const n = Math.max(0, Math.floor(Number(b.leadDays) || 0));
    f.leadDays = Math.min(n, MAX_LEAD[repeat]);
  }
  if (!partial || "active" in b) f.active = b.active !== false;
  return f;
}

async function find(id) {
  const [r] = await db
    .select()
    .from(recurringTickets)
    .where(eq(recurringTickets.id, String(id)));
  if (!r) throw new BadInput("That recurring ticket doesn't exist.", 404);
  return r;
}

const changed = () => sendToEveryone("changed", { resource: "recurringTickets" });

export const recurringTicketsRouter = Router();
recurringTicketsRouter.use(requireRole(...ADMINS));

recurringTicketsRouter.get("/", async (req, res) => {
  const rows = await db
    .select()
    .from(recurringTickets)
    .orderBy(asc(recurringTickets.nextDueAt));
  res.json(rows.map(shape));
});

recurringTicketsRouter.post("/", async (req, res) => {
  const f = await clean(req.body);
  const [row] = await db
    .insert(recurringTickets)
    .values({
      ...f,
      createdById: req.user.id,
      createdByName: req.user.name ?? "",
    })
    .returning();
  changed();
  res.status(201).json(shape(row));
});

recurringTicketsRouter.patch("/:id", async (req, res) => {
  const current = await find(req.params.id);
  const f = await clean(req.body, { partial: true });
  const [row] = await db
    .update(recurringTickets)
    .set(f)
    .where(eq(recurringTickets.id, current.id))
    .returning();
  changed();
  res.json(shape(row));
});

recurringTicketsRouter.delete("/:id", async (req, res) => {
  const current = await find(req.params.id);
  await db.delete(recurringTickets).where(eq(recurringTickets.id, current.id));
  changed();
  res.json({ ok: true });
});

// ---------- Creating the tickets when they're due ----------

let working = false;
export async function createDueTickets(now = new Date()) {
  if (working) return;
  working = true;
  try {
    const rows = await db
      .select()
      .from(recurringTickets)
      .where(eq(recurringTickets.active, true));
    for (const r of rows) {
      // Create it leadDays before it's due
      const createAt = r.nextDueAt.getTime() - r.leadDays * DAY;
      if (createAt > now.getTime()) continue;

      const [ticket] = await db
        .insert(tickets)
        .values({
          subject: r.subject,
          description: r.description,
          status: "open",
          priority: r.priority,
          customerId: r.customerId,
          departmentId: r.departmentId,
          assigneeId: r.assigneeId,
          source: "recurring",
          dueBy: r.nextDueAt,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      // A first note so the ticket has visible content
      if (r.description)
        await db.insert(messages).values({
          ticketId: ticket.id,
          kind: "note",
          authorName: "Recurring ticket",
          body: r.description,
          createdAt: now,
        });
      // Move the schedule on (so it can't fire again this cycle)
      await db
        .update(recurringTickets)
        .set({ lastCreatedAt: now, nextDueAt: stepDate(r.nextDueAt, r.repeat) })
        .where(eq(recurringTickets.id, r.id));
    }
    if (rows.length) sendToEveryone("changed", { resource: "tickets", id: null });
  } finally {
    working = false;
  }
}

export function startRecurringTickets() {
  const run = () =>
    createDueTickets().catch((err) =>
      console.error("Recurring tickets:", err),
    );
  setTimeout(run, 15 * 1000).unref();
  setInterval(run, 5 * MINUTE).unref();
}
