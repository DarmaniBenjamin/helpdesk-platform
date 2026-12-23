// Google Drive storage for attachments.
//
// When it's set up (Settings -> Google Drive), a file goes to a Drive
// folder instead of this server's disk, so the disk stays small even with
// thousands of photos and videos. It uses an OAuth refresh token (not a
// service-account key, which some Google organizations block), so the
// whole thing is set up from the Settings screen with four values:
//   Client ID, Client secret, Refresh token, Folder ID.
// The client secret and refresh token are sealed (secrets.js) before they
// go in the settings table, so a copy of the database doesn't leak them.
//
// An attachment on Drive is marked by its storageKey: "drive:<fileId>".
// A plain storageKey (no prefix) is still a file in the uploads folder,
// so old files keep working until they're moved over (migrateToDrive).
import crypto from "node:crypto";
import { Readable } from "node:stream";
import { eq } from "drizzle-orm";
import { db } from "./db/index.js";
import { settings } from "./db/schema.js";
import { seal, unseal } from "./secrets.js";

const SETTINGS_KEY = "drive";
const PREFIX = "drive:";

export const isDriveKey = (key) => String(key ?? "").startsWith(PREFIX);
export const driveIdOf = (key) => String(key).slice(PREFIX.length);
export const driveKey = (fileId) => `${PREFIX}${fileId}`;

// Accepts either a bare folder ID or a pasted Drive link and returns just
// the ID (the bit after /folders/, before any ?).
export function folderIdFrom(value) {
  const s = String(value ?? "").trim();
  const m = s.match(/folders\/([^/?#]+)/);
  return (m ? m[1] : s).trim();
}

// ---------- Settings in the database ----------

async function readRow() {
  const [row] = await db
    .select()
    .from(settings)
    .where(eq(settings.key, SETTINGS_KEY));
  return row?.value ?? {};
}

// The full config with secrets unlocked, or null if it isn't fully set up
export async function getDriveConfig() {
  const v = await readRow();
  if (
    !v.clientId ||
    !v.clientSecretSealed ||
    !v.refreshTokenSealed ||
    !v.folderId
  )
    return null;
  return {
    clientId: v.clientId,
    clientSecret: unseal(v.clientSecretSealed),
    refreshToken: unseal(v.refreshTokenSealed),
    folderId: v.folderId,
    enabled: v.enabled !== false,
  };
}

// What the Settings screen shows: never any secret, just whether each is
// set and the non-secret values (client ID, folder ID, on/off).
export async function getDriveStatus() {
  const v = await readRow();
  const configured = Boolean(
    v.clientId && v.clientSecretSealed && v.refreshTokenSealed && v.folderId,
  );
  return {
    configured,
    enabled: configured && v.enabled !== false,
    clientId: v.clientId ?? "",
    folderId: v.folderId ?? "",
    hasSecret: Boolean(v.clientSecretSealed),
    hasRefreshToken: Boolean(v.refreshTokenSealed),
  };
}

// Saves the config. A blank secret/token keeps the one already saved, so
// the screen doesn't have to show (or re-ask for) the secrets every time.
export async function saveDriveConfig({
  clientId,
  clientSecret,
  refreshToken,
  folderId,
  enabled,
}) {
  const prev = await readRow();
  const value = {
    clientId: (clientId ?? prev.clientId ?? "").trim(),
    folderId:
      folderId !== undefined
        ? folderIdFrom(folderId)
        : (prev.folderId ?? ""),
    clientSecretSealed: clientSecret?.trim()
      ? seal(clientSecret.trim())
      : (prev.clientSecretSealed ?? null),
    refreshTokenSealed: refreshToken?.trim()
      ? seal(refreshToken.trim())
      : (prev.refreshTokenSealed ?? null),
    enabled: enabled ?? prev.enabled ?? true,
  };
  await db
    .insert(settings)
    .values({ key: SETTINGS_KEY, value })
    .onConflictDoUpdate({ target: settings.key, set: { value } });
}

// Is Drive storage switched on and fully set up?
export async function driveEnabled() {
  const cfg = await getDriveConfig();
  return Boolean(cfg && cfg.enabled);
}

// ---------- Talking to Google ----------

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A short-lived access token, swapped from the refresh token and reused
// until it's about to expire.
let cached = { token: null, expiresAt: 0, forRefresh: null };
function invalidateToken() {
  cached = { token: null, expiresAt: 0, forRefresh: null };
}

async function accessToken(cfg) {
  const now = Date.now();
  if (
    cached.token &&
    cached.expiresAt > now + 60_000 &&
    cached.forRefresh === cfg.refreshToken
  )
    return cached.token;
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      refresh_token: cfg.refreshToken,
      grant_type: "refresh_token",
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token)
    throw new Error(
      data.error_description ||
        data.error ||
        `Google wouldn't give a token (${res.status}). The refresh token may be wrong or revoked.`,
    );
  cached = {
    token: data.access_token,
    expiresAt: now + (Number(data.expires_in) || 3600) * 1000,
    forRefresh: cfg.refreshToken,
  };
  return cached.token;
}

// Uploads bytes to the Drive folder and returns the new file's ID. Rides
// through an expired token (refresh once) and Google's rate limits (wait
// and retry), so a big migration or import doesn't stall.
export async function uploadBuffer(buffer, name, mimeType, cfg) {
  cfg ??= await getDriveConfig();
  if (!cfg) throw new Error("Google Drive isn't set up.");
  const boundary = `uplink${crypto.randomUUID()}`;
  const meta = JSON.stringify({ name, parents: [cfg.folderId] });
  const head =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: ${mimeType || "application/octet-stream"}\r\n\r\n`;
  const body = Buffer.concat([
    Buffer.from(head, "utf8"),
    buffer,
    Buffer.from(`\r\n--${boundary}--`, "utf8"),
  ]);

  for (let attempt = 0; ; attempt++) {
    const token = await accessToken(cfg);
    const res = await fetch(
      "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": `multipart/related; boundary=${boundary}`,
        },
        body,
      },
    );
    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      if (data.id) return data.id;
      throw new Error("Drive upload returned no file ID.");
    }
    const data = await res.json().catch(() => ({}));
    const reason =
      (data.error?.errors?.[0]?.reason || "") + " " + (data.error?.message || "");
    // Token expired: refresh once and retry.
    if (res.status === 401 && attempt < 2) {
      invalidateToken();
      continue;
    }
    // Rate limited: wait (honoring Retry-After) and retry, backing off.
    const rateLimited =
      res.status === 429 ||
      (res.status === 403 && /rate|quota|userRateLimit/i.test(reason));
    if (rateLimited && attempt < 7) {
      const retryAfter = Number(res.headers.get("retry-after"));
      await sleep(retryAfter ? retryAfter * 1000 : Math.min(2 ** attempt * 1000, 32000));
      continue;
    }
    throw new Error(data.error?.message || `Drive upload failed (${res.status})`);
  }
}

// Finds (or creates) a folder named `name` directly under `parentId`, and
// returns its ID. Results are cached per parent+name, so repeated uploads
// don't re-check Drive every time. Used to organise files into subfolders
// (e.g. Locations/<customer>/) inside the shared folder. Works with
// Shared Drives too.
const folderCache = new Map(); // `${parentId}\u0000${name}` -> folderId
const FOLDER_MIME = "application/vnd.google-apps.folder";

export async function ensureSubfolder(name, parentId, cfg) {
  cfg ??= await getDriveConfig();
  if (!cfg) throw new Error("Google Drive isn't set up.");
  // Drive allows slashes in names but they read like paths; keep it tidy
  const clean = String(name ?? "").replace(/[\r\n/]+/g, " ").trim() || "Unnamed";
  const cacheKey = `${parentId}\u0000${clean}`;
  const cached = folderCache.get(cacheKey);
  if (cached) return cached;

  for (let attempt = 0; ; attempt++) {
    const token = await accessToken(cfg);
    const auth = { Authorization: `Bearer ${token}` };
    // Already there?
    const q =
      `name = '${clean.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}' and ` +
      `'${parentId}' in parents and mimeType = '${FOLDER_MIME}' and trashed = false`;
    const listUrl =
      `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}` +
      `&fields=files(id)&pageSize=1&supportsAllDrives=true&includeItemsFromAllDrives=true`;
    let res = await fetch(listUrl, { headers: auth });
    if (res.status === 401 && attempt < 2) {
      invalidateToken();
      continue;
    }
    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      const id = data.files?.[0]?.id;
      if (id) {
        folderCache.set(cacheKey, id);
        return id;
      }
    }
    // Not found - make it.
    res = await fetch(
      "https://www.googleapis.com/drive/v3/files?fields=id&supportsAllDrives=true",
      {
        method: "POST",
        headers: { ...auth, "Content-Type": "application/json" },
        body: JSON.stringify({ name: clean, mimeType: FOLDER_MIME, parents: [parentId] }),
      },
    );
    if (res.status === 401 && attempt < 2) {
      invalidateToken();
      continue;
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.id)
      throw new Error(
        data.error?.message || `Couldn't create the "${clean}" folder in Drive (${res.status}).`,
      );
    folderCache.set(cacheKey, data.id);
    return data.id;
  }
}

// Uploads bytes into a nested path under the shared folder, creating the
// folders as needed. `segments` is the path, e.g. ["Locations", "Acme"].
// Returns the new file's ID, same as uploadBuffer.
export async function uploadBufferToFolders(buffer, name, mimeType, segments, cfg) {
  cfg ??= await getDriveConfig();
  if (!cfg) throw new Error("Google Drive isn't set up.");
  let parent = cfg.folderId;
  for (const seg of segments) parent = await ensureSubfolder(seg, parent, cfg);
  return uploadBuffer(buffer, name, mimeType, { ...cfg, folderId: parent });
}

// Streams a Drive file straight to the response (res already has its
// headers set). The bytes never touch this server's disk.
export async function streamToResponse(fileId, res, cfg) {
  cfg ??= await getDriveConfig();
  if (!cfg) throw new Error("Google Drive isn't set up.");
  const token = await accessToken(cfg);
  const upstream = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (!upstream.ok || !upstream.body)
    throw new Error(`Drive download failed (${upstream.status})`);
  await new Promise((resolve, reject) => {
    const stream = Readable.fromWeb(upstream.body);
    stream.on("error", reject);
    res.on("finish", resolve);
    res.on("error", reject);
    stream.pipe(res);
  });
}

// Downloads a Drive file into memory (for sending as an email attachment).
export async function downloadBuffer(fileId, cfg) {
  cfg ??= await getDriveConfig();
  if (!cfg) throw new Error("Google Drive isn't set up.");
  const token = await accessToken(cfg);
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (!res.ok) throw new Error(`Drive download failed (${res.status})`);
  return Buffer.from(await res.arrayBuffer());
}

// Removes a Drive file. Best effort — a file already gone is fine.
export async function deleteFromDrive(fileId, cfg) {
  cfg ??= await getDriveConfig();
  if (!cfg) return;
  try {
    const token = await accessToken(cfg);
    await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?supportsAllDrives=true`,
      { method: "DELETE", headers: { Authorization: `Bearer ${token}` } },
    );
  } catch (err) {
    console.error("Drive delete:", err.message);
  }
}

// Checks the four values work: swaps a token, then opens the folder.
export async function testDrive(cfg) {
  cfg ??= await getDriveConfig();
  if (!cfg)
    throw new Error("Fill in the Client ID, secret, refresh token and folder ID first.");
  const token = await accessToken(cfg);
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(cfg.folderId)}?fields=id,name&supportsAllDrives=true`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok)
    throw new Error(
      data.error?.message ||
        `Can't open that folder (${res.status}). Check the folder ID and that this account can see it.`,
    );
  return { folderName: data.name ?? "(folder)" };
}
