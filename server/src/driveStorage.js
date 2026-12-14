// Settings -> Google Drive: set up where attachments are stored, test the
// connection, and move the files already on this server over to Drive.
// Admins only. The config lives in the settings table; secrets are sealed
// (drive.js / secrets.js), so nothing secret is ever sent back to the page.
import { Router } from "express";
import fs from "node:fs";
import path from "node:path";
import { eq, notLike, sql } from "drizzle-orm";
import { db } from "./db/index.js";
import { attachments } from "./db/schema.js";
import { requireRole } from "./auth.js";
import { ADMINS } from "./permissions.js";
import { BadInput } from "./validate.js";
import { UPLOAD_DIR, mimeOf } from "./attachments.js";
import {
  getDriveStatus,
  saveDriveConfig,
  getDriveConfig,
  testDrive,
  uploadBuffer,
  driveKey,
} from "./drive.js";

export const driveRouter = Router();

driveRouter.use(requireRole(...ADMINS));

// How many files are still on this server's disk (not yet on Drive)
async function localCount() {
  const [row] = await db
    .select({ n: sql`count(*)` })
    .from(attachments)
    .where(notLike(attachments.storageKey, "drive:%"));
  return Number(row?.n ?? 0);
}

// Current setup (no secrets), plus how many files are still on disk
driveRouter.get("/", async (req, res) => {
  const status = await getDriveStatus();
  res.json({ ...status, onServer: await localCount() });
});

// Save the four values (+ on/off). A blank secret keeps the saved one.
driveRouter.post("/", async (req, res) => {
  const { clientId, clientSecret, refreshToken, folderId, enabled } =
    req.body ?? {};
  try {
    await saveDriveConfig({
      clientId,
      clientSecret,
      refreshToken,
      folderId,
      enabled,
    });
  } catch (err) {
    throw new BadInput(`Couldn't save: ${err.message}`);
  }
  const status = await getDriveStatus();
  res.json({ ...status, onServer: await localCount() });
});

// Check the saved values actually work (swap a token, open the folder).
// Surface Google's real reason instead of a generic 500.
driveRouter.post("/test", async (req, res) => {
  let result;
  try {
    result = await testDrive();
  } catch (err) {
    throw new BadInput(err.message);
  }
  res.json({ ok: true, folderName: result.folderName });
});

// Move a batch of on-disk files to Drive. Called over and over by the
// page until none are left. Idempotent and safe to stop/restart.
driveRouter.post("/migrate", async (req, res) => {
  const cfg = await getDriveConfig();
  if (!cfg)
    throw new BadInput("Set up and save Google Drive first, then test it.");

  const rows = await db
    .select({
      id: attachments.id,
      fileName: attachments.fileName,
      storageKey: attachments.storageKey,
    })
    .from(attachments)
    .where(notLike(attachments.storageKey, "drive:%"))
    .limit(20);

  let moved = 0;
  let missing = 0; // the file was already gone from disk; nothing to move
  let failed = 0;
  const problems = [];

  for (const a of rows) {
    const where = path.join(UPLOAD_DIR, a.storageKey);
    let buf;
    try {
      buf = await fs.promises.readFile(where);
    } catch (err) {
      if (err.code === "ENOENT") {
        // No file behind this record — it can never move. Drop the dead
        // record so the migration can finish instead of retrying forever.
        await db.delete(attachments).where(eq(attachments.id, a.id));
        missing += 1;
        continue;
      }
      failed += 1;
      if (problems.length < 10) problems.push(`${a.fileName}: ${err.message}`);
      continue;
    }
    try {
      const id = await uploadBuffer(buf, a.fileName, mimeOf(a.fileName), cfg);
      await db
        .update(attachments)
        .set({ storageKey: driveKey(id) })
        .where(eq(attachments.id, a.id));
      await fs.promises.unlink(where).catch(() => {});
      moved += 1;
    } catch (err) {
      failed += 1;
      if (problems.length < 10) problems.push(`${a.fileName}: ${err.message}`);
    }
  }

  res.json({
    moved,
    missing,
    failed,
    // progress = something changed this round; the page keeps going while
    // there's progress and stops if only failures are left.
    progress: moved + missing,
    remaining: await localCount(),
    problems,
  });
});
