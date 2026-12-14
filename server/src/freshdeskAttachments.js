// Bringing Freshdesk attachments across.
//
// The ticket pull already carries each message's attachments as
// { name, size, url } (freshdeskMapping.js). Freshdesk's url is a
// short-lived link to the file; here, on the server, we download each one
// and store it exactly like a file added in Uplink: written to the uploads
// folder under a random name, with a row in `attachments` linked to its
// message. Then it shows and opens on the ticket like any other file.
//
// This runs after the tickets are saved, so the messages exist to attach
// to. It's safe to run again: a file already on a message (same name) is
// left alone, so re-importing doesn't make duplicates.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { db } from "./db/index.js";
import { attachments, messages } from "./db/schema.js";
import {
  UPLOAD_DIR,
  MAX_FILE_SIZE,
  attachmentAllowed,
  cleanFileName,
  endingOf,
  mimeOf,
} from "./attachments.js";
import { driveEnabled, uploadBuffer, driveKey } from "./drive.js";

// Match a converted message to the row that was saved for it, the same way
// the ticket import does: same creation time, same (trimmed, capped) body.
function storedKey(createdAtMs, body) {
  return `${createdAtMs}|${String(body ?? "").trim().slice(0, 100000)}`;
}

// Download a file into memory, refusing anything over the size limit before
// reading the body. Returns a Buffer, or throws.
export async function downloadToBuffer(url, signal) {
  const res = await fetch(url, { signal, redirect: "follow" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const declared = Number(res.headers.get("content-length") || 0);
  if (declared && declared > MAX_FILE_SIZE)
    throw new Error("too big");
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_FILE_SIZE) throw new Error("too big");
  return buf;
}

// tickets: the converted tickets (each with .id and .messages[].attachments)
// download(url, signal) -> Buffer   (injected so it can be tested offline)
export async function importAttachments(
  tickets,
  download = downloadToBuffer,
  { onProgress = () => {}, signal } = {},
) {
  let found = 0; // attachment entries seen in the input
  let added = 0;
  let skipped = 0;
  let failed = 0;
  let noMatch = 0; // couldn't line the file up with a saved message
  const problems = []; // a few human-readable reasons, for diagnosis

  // When Google Drive storage is on, imported files go there, not to disk.
  const toDrive = await driveEnabled();

  for (const t of tickets ?? []) {
    if (signal?.aborted) break;
    const withFiles = (t.messages ?? []).filter(
      (m) => Array.isArray(m.attachments) && m.attachments.length,
    );
    found += withFiles.reduce((n, m) => n + m.attachments.length, 0);
    if (!withFiles.length) continue;

    // The ticket's saved messages, to attach each file to the right one
    const rows = await db
      .select({
        id: messages.id,
        createdAt: messages.createdAt,
        body: messages.body,
      })
      .from(messages)
      .where(eq(messages.ticketId, t.id));
    // Three ways to find the message a file belongs to, best first:
    // 1) exact — same time and same text; 2) same time only (one message at
    // that moment); 3) as a last resort, the ticket's first message (the
    // original request). The point is the file lands on the ticket, even for
    // older tickets whose saved text has drifted since they were imported —
    // better there than silently dropped.
    const byKey = new Map(
      rows.map((r) => [storedKey(r.createdAt.getTime(), r.body), r.id]),
    );
    const byTime = new Map();
    for (const r of rows) {
      const k = r.createdAt.getTime();
      (byTime.get(k) ?? byTime.set(k, []).get(k)).push(r.id);
    }
    const firstId = rows.length
      ? rows.reduce((a, b) => (a.createdAt <= b.createdAt ? a : b)).id
      : null;

    for (const m of withFiles) {
      const when = new Date(Number(m.at)).getTime();
      let messageId = byKey.get(storedKey(when, m.body));
      if (!messageId) {
        const sameTime = byTime.get(when);
        if (sameTime && sameTime.length === 1) messageId = sameTime[0];
      }
      if (!messageId) messageId = firstId; // last resort: the original request
      if (!messageId) {
        // the ticket has no saved messages at all (shouldn't happen)
        noMatch += m.attachments.length;
        if (problems.length < 10)
          problems.push(`#${t.id}: ticket has no message to attach to`);
        continue;
      }
      // What's already on this message, so a re-import doesn't duplicate
      const here = new Set(
        (
          await db
            .select({ fileName: attachments.fileName })
            .from(attachments)
            .where(eq(attachments.messageId, messageId))
        ).map((a) => a.fileName),
      );

      for (const att of m.attachments) {
        if (signal?.aborted) break;
        const name = cleanFileName(att.name);
        if (!attachmentAllowed(name)) {
          skipped += 1; // a type Uplink doesn't accept
          continue;
        }
        if (att.size && att.size > MAX_FILE_SIZE) {
          skipped += 1;
          continue;
        }
        if (here.has(name)) {
          skipped += 1; // already imported
          continue;
        }
        let buf;
        try {
          buf = await download(att.url, signal);
        } catch (err) {
          if (err?.name === "AbortError")
            return { found, added, skipped, failed, noMatch, problems };
          failed += 1;
          if (problems.length < 10)
            problems.push(`#${t.id} ${name}: download failed (${err?.message ?? "error"})`);
          continue;
        }
        if (!buf?.length) {
          failed += 1;
          if (problems.length < 10)
            problems.push(`#${t.id} ${name}: downloaded empty`);
          continue;
        }
        try {
          // On Drive: upload and keep its file ID. On disk: a random name,
          // file written first (a file with no record is tidied up later,
          // but a record with no file would 404).
          let storageKey;
          if (toDrive) {
            storageKey = driveKey(await uploadBuffer(buf, name, mimeOf(name)));
          } else {
            storageKey = `${crypto.randomUUID()}.${endingOf(name) || "bin"}`;
            await fs.promises.writeFile(path.join(UPLOAD_DIR, storageKey), buf);
          }
          await db.insert(attachments).values({
            ticketId: t.id,
            messageId,
            fileName: name,
            size: buf.length,
            storageKey,
          });
          here.add(name);
          added += 1;
          onProgress({ added });
        } catch (err) {
          console.error("Import attachment", name, err.message);
          failed += 1;
        }
      }
    }
  }
  return { found, added, skipped, failed, noMatch, problems };
}
