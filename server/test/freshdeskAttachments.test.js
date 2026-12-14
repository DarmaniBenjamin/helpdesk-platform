// Tests for bringing Freshdesk attachments across: files are linked to the
// right message, re-imports don't duplicate, disallowed types are skipped,
// and download/abort are handled. The database and the uploads helpers are
// mocked; files are written to a real temp folder so the write path runs.
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "uphd-"));

mock.module("drizzle-orm", {
  namedExports: { eq: (col, val) => ({ col, val }) },
});
mock.module("../src/db/schema.js", {
  namedExports: {
    messages: { __t: "messages", ticketId: "m.ticketId" },
    attachments: { __t: "attachments", messageId: "a.messageId" },
  },
});
// Faithful stand-ins for the pure uploads helpers
mock.module("../src/attachments.js", {
  namedExports: {
    UPLOAD_DIR,
    MAX_FILE_SIZE: 25 * 1024 * 1024,
    endingOf: (n) => path.extname(n).slice(1).toLowerCase(),
    cleanFileName: (n) => path.basename(String(n || "file")).slice(-150),
    mimeOf: () => "application/octet-stream",
    attachmentAllowed: (n) =>
      ["pdf", "png", "jpg", "txt", "docx"].includes(
        path.extname(n).slice(1).toLowerCase(),
      ),
  },
});

// Google Drive storage: off by default (files go to the temp uploads
// folder); flip driveOn to test the Drive path.
let driveOn = false;
mock.module("../src/drive.js", {
  namedExports: {
    driveEnabled: async () => driveOn,
    uploadBuffer: async (buf, name) => `fid-${name}`,
    driveKey: (id) => `drive:${id}`,
  },
});

// In-memory DB: preset messages per ticket, capture inserted attachments
const msgRows = []; // { id, ticketId, createdAt(Date), body }
let attRows = []; // { messageId, fileName, ... }
const db = {
  select() {
    return {
      from(tbl) {
        return {
          where(cond) {
            if (tbl.__t === "messages")
              return Promise.resolve(
                msgRows.filter((m) => m.ticketId === cond.val),
              );
            // attachments on a message -> [{ fileName }]
            return Promise.resolve(
              attRows
                .filter((a) => a.messageId === cond.val)
                .map((a) => ({ fileName: a.fileName })),
            );
          },
        };
      },
    };
  },
  insert() {
    return { values: (v) => (attRows.push(v), Promise.resolve()) };
  },
};
mock.module("../src/db/index.js", { namedExports: { db } });

const { importAttachments } = await import("../src/freshdeskAttachments.js");

function reset() {
  msgRows.length = 0;
  attRows = [];
  // one ticket (#10) with one message at t=1000
  msgRows.push({ id: 501, ticketId: 10, createdAt: new Date(1000), body: "hello" });
}

test("downloads a file and links it to the matching message", async () => {
  reset();
  const tickets = [
    {
      id: 10,
      messages: [
        { at: 1000, body: "hello", attachments: [{ name: "note.pdf", size: 5, url: "u://note" }] },
      ],
    },
  ];
  const res = await importAttachments(tickets, async () => Buffer.from("hello"), {});
  assert.equal(res.found, 1);
  assert.equal(res.added, 1);
  assert.equal(res.skipped, 0);
  assert.equal(res.failed, 0);
  assert.equal(attRows.length, 1);
  assert.equal(attRows[0].messageId, 501);
  assert.equal(attRows[0].fileName, "note.pdf");
  // the file really landed in the uploads folder
  assert.equal(fs.existsSync(path.join(UPLOAD_DIR, attRows[0].storageKey)), true);
});

test("stores on Google Drive when Drive storage is on", async () => {
  reset();
  driveOn = true;
  try {
    const tickets = [
      {
        id: 10,
        messages: [
          { at: 1000, body: "hello", attachments: [{ name: "note.pdf", size: 5, url: "u://note" }] },
        ],
      },
    ];
    const res = await importAttachments(tickets, async () => Buffer.from("hi"), {});
    assert.equal(res.added, 1);
    // stored by its Drive file ID, not written to the server's disk
    assert.equal(attRows[0].storageKey, "drive:fid-note.pdf");
    assert.equal(
      fs.existsSync(path.join(UPLOAD_DIR, attRows[0].storageKey)),
      false,
    );
  } finally {
    driveOn = false;
  }
});

test("a re-import doesn't duplicate a file already on the message", async () => {
  reset();
  attRows.push({ messageId: 501, fileName: "note.pdf" }); // already imported
  const tickets = [
    { id: 10, messages: [{ at: 1000, body: "hello", attachments: [{ name: "note.pdf", size: 5, url: "u://note" }] }] },
  ];
  const res = await importAttachments(tickets, async () => Buffer.from("x"), {});
  assert.equal(res.added, 0);
  assert.equal(res.skipped, 1);
  assert.equal(attRows.length, 1); // unchanged
});

test("skips a type Uplink doesn't accept", async () => {
  reset();
  const tickets = [
    { id: 10, messages: [{ at: 1000, body: "hello", attachments: [{ name: "virus.exe", size: 5, url: "u://x" }] }] },
  ];
  const res = await importAttachments(tickets, async () => Buffer.from("x"), {});
  assert.equal(res.added, 0);
  assert.equal(res.skipped, 1);
  assert.equal(attRows.length, 0);
});

test("a file that matches no message falls back to the ticket's first message", async () => {
  reset(); // ticket #10 has one saved message, id 501
  const tickets = [
    { id: 10, messages: [{ at: 9999, body: "no match", attachments: [{ name: "a.pdf", url: "u://a" }, { name: "b.pdf", url: "u://b" }] }] },
  ];
  const res = await importAttachments(tickets, async () => Buffer.from("x"), {});
  assert.equal(res.added, 2); // attached to the ticket, not dropped
  assert.equal(res.noMatch, 0);
  assert.ok(attRows.every((a) => a.messageId === 501));
});

test("only noMatch when the ticket has no saved messages at all", async () => {
  reset();
  msgRows.length = 0; // ticket exists but has no messages
  const tickets = [
    { id: 10, messages: [{ at: 1000, body: "x", attachments: [{ name: "a.pdf", url: "u://a" }] }] },
  ];
  const res = await importAttachments(tickets, async () => Buffer.from("x"), {});
  assert.equal(res.noMatch, 1);
  assert.equal(res.added, 0);
});

test("a download failure is counted, others still import", async () => {
  reset();
  const tickets = [
    { id: 10, messages: [{ at: 1000, body: "hello", attachments: [
      { name: "ok.pdf", url: "u://ok" },
      { name: "bad.pdf", url: "u://bad" },
    ] }] },
  ];
  const res = await importAttachments(
    tickets,
    async (url) => {
      if (url === "u://bad") throw new Error("boom");
      return Buffer.from("ok");
    },
    {},
  );
  assert.equal(res.added, 1);
  assert.equal(res.failed, 1);
});

test("stops when aborted", async () => {
  reset();
  const tickets = [
    { id: 10, messages: [{ at: 1000, body: "hello", attachments: [{ name: "a.pdf", url: "u://a" }] }] },
  ];
  const res = await importAttachments(tickets, async () => Buffer.from("x"), {
    signal: { aborted: true },
  });
  assert.equal(res.added, 0);
});
