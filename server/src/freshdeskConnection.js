// The Freshdesk connection, stored on the server so a background import can
// run without the browser (freshdeskImport.js). Admins set it up on the
// import screen: a domain (e.g. "protonic" for protonic.freshdesk.com) and
// an API key. The key is sealed (secrets.js) before it goes in the settings
// table, so a copy of the database doesn't leak it, and it's never sent back
// to the page.
//
// The field mapping the import wizard works out (which Freshdesk field is the
// subject, which agent is which person, and so on — freshdeskMapping.js) is
// kept here too, as plain JSON, so the server can map exactly as the browser
// would have.
import { eq } from "drizzle-orm";
import { db } from "./db/index.js";
import { settings } from "./db/schema.js";
import { seal, unseal } from "./secrets.js";

const SETTINGS_KEY = "freshdesk";

// A domain is just the first label of the *.freshdesk.com address: letters,
// numbers and dashes. Accepts a pasted full address and keeps the label.
export function cleanDomain(value) {
  const s = String(value ?? "")
    .trim()
    .toLowerCase();
  const m = s.match(/^(?:https?:\/\/)?([a-z0-9-]+)(?:\.freshdesk\.com)?/);
  return (m ? m[1] : s).replace(/[^a-z0-9-]/g, "");
}

async function readRow() {
  const [row] = await db
    .select()
    .from(settings)
    .where(eq(settings.key, SETTINGS_KEY));
  return row?.value ?? {};
}

// The full connection with the key unlocked, or null if it isn't set up.
export async function getFreshdeskConfig() {
  const v = await readRow();
  if (!v.domain || !v.keySealed) return null;
  return {
    domain: v.domain,
    key: unseal(v.keySealed),
    mapping: v.mapping ?? null,
    enabled: v.enabled !== false,
  };
}

// What the import screen shows: never the key, just whether it's set and the
// non-secret values (domain, on/off, whether a mapping is saved).
export async function getFreshdeskStatus() {
  const v = await readRow();
  const configured = Boolean(v.domain && v.keySealed);
  return {
    configured,
    enabled: configured && v.enabled !== false,
    domain: v.domain ?? "",
    hasKey: Boolean(v.keySealed),
    hasMapping: Boolean(v.mapping),
  };
}

// Saves the connection. A blank key keeps the one already saved, so the
// screen doesn't have to show (or re-ask for) it every time. `mapping` is
// merged in only when given.
export async function saveFreshdeskConfig({ domain, key, mapping, enabled }) {
  const prev = await readRow();
  const value = {
    domain: domain != null ? cleanDomain(domain) : (prev.domain ?? ""),
    keySealed:
      key && String(key).trim()
        ? seal(String(key).trim())
        : (prev.keySealed ?? null),
    mapping: mapping !== undefined ? mapping : (prev.mapping ?? null),
    enabled: enabled !== undefined ? enabled !== false : prev.enabled !== false,
  };
  if (!value.domain) throw new Error("A Freshdesk domain is needed.");
  await db
    .insert(settings)
    .values({ key: SETTINGS_KEY, value })
    .onConflictDoUpdate({ target: settings.key, set: { value } });
  return getFreshdeskStatus();
}

// Save just the field mapping the wizard worked out, without touching the
// domain or key.
export async function saveFreshdeskMapping(mapping) {
  const prev = await readRow();
  const value = { ...prev, mapping: mapping ?? null };
  await db
    .insert(settings)
    .values({ key: SETTINGS_KEY, value })
    .onConflictDoUpdate({ target: settings.key, set: { value } });
  return getFreshdeskStatus();
}
