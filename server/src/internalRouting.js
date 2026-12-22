// Internal-routing rule.
//
// Some "customers" are really us — Protonic Solutions Inc, Kyv Roberts, etc.
// Those are marked internal (customers.internal). A ticket from an internal
// customer isn't customer work, so it shouldn't sit in the ticket queue
// inflating the open/overdue counts and reports. Instead it becomes an
// internal reminder (for whoever the ticket was assigned to, or the whole team
// if it wasn't), and the ticket is soft-removed (recoverable in Deleted ›
// Tickets).
//
// Two entry points:
//   routeInternalTicket(id)   — called on every new ticket (afterTicketEvent
//                               "created" in automation.js). No-op unless the
//                               customer is internal.
//   sweepInternalCustomer(id) — convert the internal tickets already in the
//                               inbox, run when a customer is marked internal.
import { and, asc, eq, isNull } from "drizzle-orm";
import { db } from "./db/index.js";
import { tickets, customers, reminders, messages } from "./db/schema.js";
import { sendToEveryone } from "./live.js";

// Turn one ticket into an internal reminder and soft-remove the ticket.
async function convertTicketToReminder(ticket) {
  // The reminder's body: the ticket's description, falling back to its first
  // message (the original request) if the description is empty.
  let notes = ticket.description ?? "";
  if (!notes) {
    const [first] = await db
      .select({ body: messages.body })
      .from(messages)
      .where(eq(messages.ticketId, ticket.id))
      .orderBy(asc(messages.createdAt))
      .limit(1);
    notes = first?.body ?? "";
  }
  const assigned = Boolean(ticket.assigneeId);
  await db.insert(reminders).values({
    title: `Internal: ${ticket.subject}`.slice(0, 200),
    notes: notes.slice(0, 2000),
    // Due when the ticket was due, or now if it had no due date.
    remindAt: ticket.dueBy ?? new Date(),
    allDay: false,
    repeat: "none",
    timeZone: "UTC",
    // For the assignee if there was one, otherwise the whole team.
    everyone: !assigned,
    userIds: assigned ? [ticket.assigneeId] : [],
    createdByName: "Internal routing",
  });
  // Soft-remove the ticket (recoverable in Deleted › Tickets).
  await db
    .update(tickets)
    .set({ deletedAt: new Date(), deletedByName: "Internal routing" })
    .where(eq(tickets.id, ticket.id));
}

// Called for every newly-created ticket. Returns true if it was an internal
// ticket and got turned into a reminder (so the caller skips the normal
// assignment/automation steps), false otherwise.
export async function routeInternalTicket(ticketId) {
  const [row] = await db
    .select({ ticket: tickets, internal: customers.internal })
    .from(tickets)
    .innerJoin(customers, eq(tickets.customerId, customers.id))
    .where(and(eq(tickets.id, ticketId), isNull(tickets.deletedAt)));
  if (!row || !row.internal) return false;
  await convertTicketToReminder(row.ticket);
  sendToEveryone("changed", { resource: "reminders", id: null });
  sendToEveryone("changed", { resource: "tickets", id: ticketId });
  return true;
}

// Convert the internal tickets already sitting in the inbox for one customer —
// run when that customer is newly marked internal. Returns how many moved.
export async function sweepInternalCustomer(customerId) {
  const rows = await db
    .select()
    .from(tickets)
    .where(and(eq(tickets.customerId, customerId), isNull(tickets.deletedAt)));
  for (const t of rows) await convertTicketToReminder(t);
  if (rows.length) {
    sendToEveryone("changed", { resource: "reminders", id: null });
    sendToEveryone("changed", { resource: "tickets", id: null });
  }
  return rows.length;
}
