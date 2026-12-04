// Tests for the server-side Freshdesk import orchestrator — the new bits:
// the saved connection (encrypted key reused across runs, never sent to the
// page), the process-independent "stale" flag, resume, and remembering the
// team→department links. Heavy dependencies are mocked; the settings table
// is a small in-memory store so the connection/job rows behave for real.
import { test, mock } from "node:test";
import assert from "node:assert/strict";

// ---- capture route handlers the router registers ----
const routes = { get: {}, post: {} };
mock.module("express", {
  namedExports: {
    Router: () => ({
      get: (p, ...h) => (routes.get[p] = h[h.length - 1]),
      post: (p, ...h) => (routes.post[p] = h[h.length - 1]),
      use: () => {},
    }),
  },
});

// ---- drizzle helpers: just capture their args ----
mock.module("drizzle-orm", {
  namedExports: { eq: (col, val) => ({ col, val }) },
});

// ---- tables as plain tokens ----
mock.module("../src/db/schema.js", {
  namedExports: {
    settings: { __table: "settings", key: "key" },
    users: { __table: "users" },
    departments: { __table: "departments" },
    customers: { __table: "customers" },
  },
});

// ---- in-memory settings store + empty team/dept/customer reads ----
const store = new Map(); // key -> value
function tableOf(x) {
  return x?.__table;
}
const db = {
  select() {
    return {
      from(tbl) {
        const t = tableOf(tbl);
        const api = {
          where(cond) {
            if (t === "settings" && store.has(cond.val))
              return Promise.resolve([{ key: cond.val, value: store.get(cond.val) }]);
            return Promise.resolve([]);
          },
          then(res) {
            // `await db.select().from(users)` with no where → []
            return Promise.resolve([]).then(res);
          },
        };
        return api;
      },
    };
  },
  insert(tbl) {
    return {
      values(v) {
        return {
          onConflictDoUpdate({ set }) {
            if (tableOf(tbl) === "settings")
              store.set(v.key, set?.value?.value ?? v.value);
            return Promise.resolve();
          },
          then(res) {
            if (tableOf(tbl) === "settings") store.set(v.key, v.value);
            return Promise.resolve().then(res);
          },
        };
      },
    };
  },
  delete(tbl) {
    return {
      where(cond) {
        if (tableOf(tbl) === "settings") store.delete(cond.val);
        return Promise.resolve();
      },
    };
  },
};
mock.module("../src/db/index.js", { namedExports: { db } });

// ---- auth/permissions ----
mock.module("../src/auth.js", { namedExports: { requireRole: () => () => {} } });
mock.module("../src/permissions.js", {
  namedExports: { ADMINS: ["owner", "admin"] },
});

// ---- secrets: reversible stand-in so we can assert round-trips ----
mock.module("../src/secrets.js", {
  namedExports: {
    seal: (s) => `SEALED(${s})`,
    unseal: (s) => String(s).replace(/^SEALED\((.*)\)$/, "$1"),
  },
});

// ---- the Freshdesk pull: tiny dataset, no network ----
let pulls = 0;
mock.module("../../src/Components/freshdeskApi.js", {
  namedExports: {
    fetchEverything: async () => {
      pulls += 1;
      return {
        tickets: [],
        contacts: [],
        companies: [],
        agents: [],
        groups: [],
      };
    },
  },
});

// ---- mapping: trivial stand-ins (real guessDepartment is tested elsewhere) ----
mock.module("../../src/Components/freshdeskMapping.js", {
  namedExports: {
    CONTACT_FIELDS: {},
    TICKET_FIELDS: {},
    guessMapping: () => ({}),
    sourceKeys: () => [],
    convertContacts: () => ({ contacts: [], skipped: [] }),
    convertTickets: () => ({ tickets: [], reminders: [], skipped: [] }),
    mergeCustomers: () => ({ list: [], aliases: {} }),
    listFreshdeskAgents: () => [],
    listFreshdeskGroups: () => [],
    guessPerson: () => "",
    guessDepartment: () => "",
  },
});

// ---- import.js savers: spies ----
const spy = { people: null, teams: null };
mock.module("../src/import.js", {
  namedExports: {
    importCustomersBatch: async () => ({ added: 0 }),
    importTicketsBatch: async () => ({ added: 0 }),
    importRemindersBatch: async () => ({ added: 0 }),
    savePeopleLinks: async (l) => ((spy.people = l), { saved: l.length }),
    saveTeamLinks: async (l) => ((spy.teams = l), { saved: l.length }),
  },
});

// ---- attachment import: stubbed (its real module needs the uploads stack) ----
mock.module("../src/freshdeskAttachments.js", {
  namedExports: {
    importAttachments: async () => ({ added: 0, skipped: 0, failed: 0 }),
    downloadToBuffer: async () => Buffer.alloc(0),
  },
});

const { freshdeskImportRouter } = await import("../src/freshdeskImport.js");
void freshdeskImportRouter; // importing registers the routes

// tiny res stand-in
function makeRes() {
  const res = { code: 200, body: null };
  res.status = (c) => ((res.code = c), res);
  res.json = (b) => ((res.body = b), res);
  return res;
}
const user = { id: "u1", name: "Darmani" };
async function call(method, path, body) {
  const res = makeRes();
  await routes[method][path]({ body, user }, res);
  return res;
}
const settle = () => new Promise((r) => setTimeout(r, 20));

test("start without a key and no saved connection is refused", async () => {
  store.clear();
  const res = await call("post", "/start", {});
  assert.equal(res.code, 400);
});

test("start with a key saves the connection (sealed) and never leaks it", async () => {
  store.clear();
  pulls = 0;
  const res = await call("post", "/start", {
    domain: "protonic",
    apiKey: "SECRET123",
  });
  await settle();
  // the page never sees the key
  assert.equal(res.body.secret, undefined);
  assert.equal(res.body.connection.domain, "protonic");
  assert.ok(res.body.connection.expiresAt > Date.now());
  // stored encrypted, not in the clear
  const conn = store.get("freshdeskConnection");
  assert.equal(conn.secret, "SEALED(SECRET123)");
});

test("start again with no key reuses the saved connection", async () => {
  // (connection from previous test is still in the store)
  pulls = 0;
  const res = await call("post", "/start", {});
  await settle();
  assert.notEqual(res.code, 400);
  assert.equal(res.body.status, "pulling");
  assert.ok(pulls >= 1, "it pulled using the saved key");
});

test("status hides the key and reports the saved connection", async () => {
  const res = await call("get", "/status");
  assert.equal(res.body.secret, undefined);
  assert.equal(res.body.connection.domain, "protonic");
});

test("a quiet pulling job is stale; resume picks it up with the saved key", async () => {
  // Force the job to look stopped mid-pull (old timestamp, importing)
  store.set("freshdeskImportJob", {
    status: "importing",
    domain: "protonic",
    updatedAt: Date.now() - 10 * 60 * 1000,
    people: {},
    teams: {},
  });
  const status = await call("get", "/status");
  assert.equal(status.body.stale, true, "old importing job reads as stale");

  pulls = 0;
  const res = await call("post", "/resume", {});
  await settle();
  assert.notEqual(res.code, 409);
  assert.ok(pulls >= 1, "resume re-ran the pull using the saved key");
});

test("confirm remembers only numeric agent/team links", async () => {
  spy.people = null;
  spy.teams = null;
  store.set("freshdeskImportJob", {
    status: "review",
    domain: "protonic",
    updatedAt: Date.now(),
    people: { 501: "u2", "x": "u3" }, // non-numeric key ignored
    teams: { 71: "d1", 72: "" }, // empty dept ignored
  });
  await call("post", "/confirm", {
    people: { 501: "u2", x: "u3" },
    teams: { 71: "d1", 72: "" },
  });
  await settle();
  assert.deepEqual(spy.people, [{ userId: "u2", freshdeskAgentId: 501 }]);
  assert.deepEqual(spy.teams, [{ departmentId: "d1", freshdeskGroupId: 71 }]);
});

test("disconnect forgets the saved key", async () => {
  store.set("freshdeskConnection", {
    domain: "protonic",
    secret: "SEALED(x)",
    expiresAt: Date.now() + 1000,
  });
  const res = await call("post", "/disconnect", {});
  assert.equal(res.body.connection, null);
  assert.equal(store.has("freshdeskConnection"), false);
});

test("an expired saved connection is treated as absent", async () => {
  store.clear();
  store.set("freshdeskConnection", {
    domain: "protonic",
    secret: "SEALED(x)",
    expiresAt: Date.now() - 1000,
  });
  const res = await call("get", "/status");
  assert.equal(res.body.connection, null);
});
