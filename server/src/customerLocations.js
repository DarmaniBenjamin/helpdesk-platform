// Customer locations — the places we visit for a customer (home, business,
// a specific site), each labelled, with the map details and a photo or two of
// the building so an agent recognises it on arrival. Internal to staff.
//
// The migration only makes the tables; it never copies data (that's what took
// the site down once). Instead, the first time a customer's locations are
// read, their older single location is copied in here as a "Main" row — once,
// idempotently, and wrapped so a failure can never break anything.
import { Router } from "express";
import multer from "multer";
import fs from "node:fs";
import path from "node:path";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db } from "./db/index.js";
import {
  customers,
  customerLocations,
  customerLocationPhotos,
} from "./db/schema.js";
import { requireRole } from "./auth.js";
import { STAFF } from "./permissions.js";
import { BadInput, cleanText } from "./validate.js";
import { UPLOAD_DIR, mimeOf, cleanFileName, endingOf } from "./attachments.js";
import {
  driveEnabled,
  uploadBuffer,
  uploadBufferToFolders,
  driveKey,
  isDriveKey,
  driveIdOf,
  streamToResponse,
  deleteFromDrive,
} from "./drive.js";

export const customerLocationsRouter = Router();
customerLocationsRouter.use(requireRole(...STAFF)); // locations are internal

const MAX_PHOTO_SIZE = 15 * 1024 * 1024; // 15 MB
const MAX_PHOTOS = 3; // per location
const PHOTO_ENDINGS = new Set([
  "jpg",
  "jpeg",
  "png",
  "gif",
  "webp",
  "heic",
  "heif",
]);

// ---------- Shapes sent to the page ----------

function photoShape(p) {
  return {
    id: p.id,
    fileName: p.fileName,
    url: `/api/locations/photos/${p.id}`,
  };
}

function locationShape(loc, photos = []) {
  return {
    id: loc.id,
    customerId: loc.customerId,
    label: loc.label,
    address: loc.address,
    latitude: loc.latitude,
    longitude: loc.longitude,
    note: loc.note,
    savedBy: loc.savedBy,
    photos: photos.filter((p) => p.locationId === loc.id).map(photoShape),
  };
}

// All of a customer's locations with their photos, in one go.
async function locationsFor(customerId) {
  const locs = await db
    .select()
    .from(customerLocations)
    .where(eq(customerLocations.customerId, customerId))
    .orderBy(asc(customerLocations.createdAt));
  if (locs.length === 0) return [];
  const photos = await db
    .select()
    .from(customerLocationPhotos)
    .where(
      inArray(
        customerLocationPhotos.locationId,
        locs.map((l) => l.id),
      ),
    );
  return locs.map((l) => locationShape(l, photos));
}

// ---------- Lazy, guarded backfill of the old single location ----------

// If a customer has no locations yet but had the older single location set,
// bring it across as a "Main" row. Done once; any error is swallowed so a
// read can never fail because of it.
async function backfillIfNeeded(customerId) {
  try {
    const existing = await db
      .select({ id: customerLocations.id })
      .from(customerLocations)
      .where(eq(customerLocations.customerId, customerId))
      .limit(1);
    if (existing.length) return;
    const [c] = await db
      .select()
      .from(customers)
      .where(eq(customers.id, customerId));
    if (!c) return;
    const hasLegacy =
      c.latitude != null || (c.locationNote && c.locationNote.trim());
    if (!hasLegacy) return;
    await db.insert(customerLocations).values({
      customerId,
      label: "Main",
      address: "",
      latitude: c.latitude ?? null,
      longitude: c.longitude ?? null,
      note: c.locationNote ?? "",
      savedBy: c.locationBy ?? "",
    });
  } catch (err) {
    console.error("Location backfill:", err.message);
  }
}

async function findLocation(id) {
  const [loc] = await db
    .select()
    .from(customerLocations)
    .where(eq(customerLocations.id, String(id)));
  if (!loc) throw new BadInput("That location doesn't exist.", 404);
  return loc;
}

// A clean latitude/longitude, or null if not a real coordinate.
function coord(value, max) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n) || Math.abs(n) > max) return null;
  return n;
}

// ---------- List / create / edit / delete ----------

// A customer's locations (backfilling the old one the first time).
customerLocationsRouter.get("/", async (req, res) => {
  const customerId = Number(req.query.customerId);
  if (!Number.isInteger(customerId))
    throw new BadInput("Which customer's locations?");
  await backfillIfNeeded(customerId);
  res.json({ locations: await locationsFor(customerId) });
});

customerLocationsRouter.post("/", async (req, res) => {
  const customerId = Number(req.body?.customerId);
  if (!Number.isInteger(customerId))
    throw new BadInput("Which customer is this location for?");
  const [c] = await db
    .select({ id: customers.id })
    .from(customers)
    .where(eq(customers.id, customerId));
  if (!c) throw new BadInput("That customer doesn't exist.", 404);

  const [created] = await db
    .insert(customerLocations)
    .values({
      customerId,
      label: cleanText(req.body?.label, { label: "Label", max: 60 }),
      address: cleanText(req.body?.address, {
        label: "Address",
        max: 400,
      }),
      latitude: coord(req.body?.latitude, 90),
      longitude: coord(req.body?.longitude, 180),
      note: cleanText(req.body?.note, { label: "Note", max: 400 }),
      savedBy: req.user.name,
    })
    .returning();
  res.json(locationShape(created));
});

customerLocationsRouter.patch("/:id", async (req, res) => {
  const loc = await findLocation(req.params.id);
  const set = {};
  if (req.body?.label !== undefined)
    set.label = cleanText(req.body.label, { label: "Label", max: 60 });
  if (req.body?.address !== undefined)
    set.address = cleanText(req.body.address, {
      label: "Address",
      max: 400,
    });
  if (req.body?.note !== undefined)
    set.note = cleanText(req.body.note, { label: "Note", max: 400 });
  if (req.body?.latitude !== undefined) set.latitude = coord(req.body.latitude, 90);
  if (req.body?.longitude !== undefined)
    set.longitude = coord(req.body.longitude, 180);
  if (Object.keys(set).length)
    await db
      .update(customerLocations)
      .set(set)
      .where(eq(customerLocations.id, loc.id));
  const [updated] = await db
    .select()
    .from(customerLocations)
    .where(eq(customerLocations.id, loc.id));
  const photos = await db
    .select()
    .from(customerLocationPhotos)
    .where(eq(customerLocationPhotos.locationId, loc.id));
  res.json(locationShape(updated, photos));
});

customerLocationsRouter.delete("/:id", async (req, res) => {
  const loc = await findLocation(req.params.id);
  // Clean the photo files out of Drive/disk before the rows cascade away
  const photos = await db
    .select({ storageKey: customerLocationPhotos.storageKey })
    .from(customerLocationPhotos)
    .where(eq(customerLocationPhotos.locationId, loc.id));
  await db.delete(customerLocations).where(eq(customerLocations.id, loc.id));
  for (const p of photos) removeStored(p.storageKey);
  res.json({ ok: true });
});

// ---------- Photos ----------

const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOAD_DIR,
    filename: (req, file, cb) =>
      cb(null, `${crypto.randomUUID()}.${endingOf(file.originalname) || "jpg"}`),
  }),
  limits: { fileSize: MAX_PHOTO_SIZE, files: 1 },
});

function receivePhoto(req, res, next) {
  upload.single("photo")(req, res, (err) => {
    if (err)
      return next(
        new BadInput(
          err.code === "LIMIT_FILE_SIZE"
            ? "That photo is too big (max 15 MB)."
            : "That photo couldn't be uploaded.",
        ),
      );
    next();
  });
}

function removeStored(storageKey) {
  if (isDriveKey(storageKey)) {
    deleteFromDrive(driveIdOf(storageKey));
    return;
  }
  fs.promises
    .unlink(path.join(UPLOAD_DIR, storageKey))
    .catch((e) => e.code !== "ENOENT" && console.error(e.message));
}

customerLocationsRouter.post("/:id/photos", receivePhoto, async (req, res) => {
  const loc = await findLocation(req.params.id);
  if (!req.file) throw new BadInput("No photo was uploaded.");
  const ending = endingOf(req.file.originalname);
  if (!PHOTO_ENDINGS.has(ending)) {
    await fs.promises.unlink(req.file.path).catch(() => {});
    throw new BadInput("That isn't an image file.");
  }
  const count = await db
    .select({ id: customerLocationPhotos.id })
    .from(customerLocationPhotos)
    .where(eq(customerLocationPhotos.locationId, loc.id));
  if (count.length >= MAX_PHOTOS) {
    await fs.promises.unlink(req.file.path).catch(() => {});
    throw new BadInput(`Up to ${MAX_PHOTOS} photos per location — remove one first.`);
  }

  const name = cleanFileName(req.file.originalname);
  let storageKey = req.file.filename;
  // Straight to Google Drive when it's on, so it never sits on the server disk.
  // Location photos are filed under Locations/<customer>/ in the shared folder,
  // so they're easy to browse per customer on a site visit.
  if (await driveEnabled()) {
    const buf = await fs.promises.readFile(req.file.path);
    const [cust] = await db
      .select({ name: customers.name })
      .from(customers)
      .where(eq(customers.id, loc.customerId));
    const customerFolder = (cust?.name ?? "").trim() || `Customer ${loc.customerId}`;
    let id;
    try {
      id = await uploadBufferToFolders(buf, name, mimeOf(name), [
        "Locations",
        customerFolder,
      ]);
    } catch (err) {
      // If the folders can't be made for any reason, don't fail the upload -
      // fall back to the shared folder so the photo still saves.
      console.error("Location photo subfolder, using shared folder:", err.message);
      id = await uploadBuffer(buf, name, mimeOf(name));
    }
    storageKey = driveKey(id);
    await fs.promises.unlink(req.file.path).catch(() => {});
  }
  const [created] = await db
    .insert(customerLocationPhotos)
    .values({
      locationId: loc.id,
      fileName: name,
      size: req.file.size,
      storageKey,
      uploadedById: req.user.id,
    })
    .returning();
  res.json(photoShape(created));
});

customerLocationsRouter.delete("/:id/photos/:photoId", async (req, res) => {
  const [photo] = await db
    .select()
    .from(customerLocationPhotos)
    .where(
      and(
        eq(customerLocationPhotos.id, String(req.params.photoId)),
        eq(customerLocationPhotos.locationId, String(req.params.id)),
      ),
    );
  if (!photo) throw new BadInput("That photo doesn't exist.", 404);
  await db
    .delete(customerLocationPhotos)
    .where(eq(customerLocationPhotos.id, photo.id));
  removeStored(photo.storageKey);
  res.json({ ok: true });
});

// Serve a photo — from Drive (streamed, never stored here) or the disk.
customerLocationsRouter.get("/photos/:photoId", async (req, res) => {
  const [photo] = await db
    .select()
    .from(customerLocationPhotos)
    .where(eq(customerLocationPhotos.id, String(req.params.photoId)));
  if (!photo) throw new BadInput("That photo doesn't exist.", 404);

  res.set({
    "Content-Type": mimeOf(photo.fileName),
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Cache-Control": "private, max-age=86400",
  });
  if (isDriveKey(photo.storageKey)) {
    try {
      await streamToResponse(driveIdOf(photo.storageKey), res);
    } catch (err) {
      console.error("Location photo (Drive):", err.message);
      if (!res.headersSent)
        throw new BadInput("That photo couldn't be loaded from Drive.", 502);
    }
    return;
  }
  const where = path.join(UPLOAD_DIR, photo.storageKey);
  if (!fs.existsSync(where))
    throw new BadInput("That photo is missing from the server.", 404);
  res.sendFile(where, { dotfiles: "allow" });
});
