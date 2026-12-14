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

// ---------- Moving files to Drive (a background job on the server) ----------
//
// The job runs here on the server, not in the browser, so it keeps going
// if the page is closed or refreshed. The page starts it, then polls its
// status. It's idempotent: already-moved files are skipped, so it's safe
// to start again after a server restart.
let job = null; // { running, moved, failed, missing, problems, error, startedAt }

async function drainToDrive() {
  const cfg = await getDriveConfig();
  if (!cfg) throw new Error("Google Drive isn't set up.");
  for (;;) {
    if (!job?.running) return;
    const rows = await db
      .select({
        id: attachments.id,
        fileName: attachments.fileName,
        storageKey: attachments.storageKey,
      })
      .from(attachments)
      .where(notLike(attachments.storageKey, "drive:%"))
      .limit(20);
    if (rows.length === 0) return; // done

    let progressed = false;
    for (const a of rows) {
      if (!job.running) return;
      const where = path.join(UPLOAD_DIR, a.storageKey);
      let buf;
      try {
        buf = await fs.promises.readFile(where);
      } catch (err) {
        if (err.code === "ENOENT") {
          // No file behind this record — drop the dead record so the job
          // can finish instead of retrying it forever.
          await db.delete(attachments).where(eq(attachments.id, a.id));
          job.missing += 1;
          progressed = true;
          continue;
        }
        job.failed += 1;
        if (job.problems.length < 10)
          job.problems.push(`${a.fileName}: ${err.message}`);
        continue;
      }
      try {
        const id = await uploadBuffer(buf, a.fileName, mimeOf(a.fileName), cfg);
        await db
          .update(attachments)
          .set({ storageKey: driveKey(id) })
          .where(eq(attachments.id, a.id));
        await fs.promises.unlink(where).catch(() => {});
        job.moved += 1;
        progressed = true;
      } catch (err) {
        job.failed += 1;
        if (job.problems.length < 10)
          job.problems.push(`${a.fileName}: ${err.message}`);
      }
    }
    // A whole batch moved nothing (and none were missing) — something's
    // wrong (e.g. Drive is rejecting everything). Stop rather than spin.
    if (!progressed) {
      job.error = "Stopped — files aren't moving. See the reasons below.";
      return;
    }
  }
}

function startMigration() {
  if (job?.running) return;
  job = {
    running: true,
    moved: 0,
    failed: 0,
    missing: 0,
    problems: [],
    error: null,
    startedAt: Date.now(),
  };
  drainToDrive()
    .catch((err) => {
      job.error = err.message;
    })
    .finally(() => {
      job.running = false;
      job.finishedAt = Date.now();
    });
}

// Start the background move (if not already running)
driveRouter.post("/migrate/start", async (req, res) => {
  const cfg = await getDriveConfig();
  if (!cfg)
    throw new BadInput("Set up and save Google Drive first, then test it.");
  startMigration();
  res.json({ ...jobStatus(), remaining: await localCount() });
});

// How the move is going — the page polls this
driveRouter.get("/migrate/status", async (req, res) => {
  res.json({ ...jobStatus(), remaining: await localCount() });
});

// Stop the move (it can be started again later; nothing is lost)
driveRouter.post("/migrate/stop", async (req, res) => {
  if (job) job.running = false;
  res.json({ ...jobStatus(), remaining: await localCount() });
});

function jobStatus() {
  if (!job) return { running: false, started: false };
  return {
    started: true,
    running: job.running,
    moved: job.moved,
    failed: job.failed,
    missing: job.missing,
    problems: job.problems,
    error: job.error,
  };
}
