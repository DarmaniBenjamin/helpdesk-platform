// Talking to Freshdesk's API. Freshdesk doesn't let web pages call it
// directly, so requests go through the helpdesk: freshdeskDevProxy.js
// while you're on `npm run dev`, and server/src/freshdesk.js on the live
// site.
// Nothing here writes to Freshdesk. It only reads.

const PER_PAGE = 100; // the most Freshdesk sends per page

// Plain names for what each request reads, so errors say what was blocked
function describe(path) {
  if (path.startsWith("/agents/me")) return "your own agent profile";
  if (path.startsWith("/agents")) return "the list of agents";
  if (path.startsWith("/groups")) return "the list of groups";
  if (/^\/tickets\/\d+\/conversations/.test(path))
    return "a ticket's notes and replies";
  if (path.startsWith("/tickets")) return "tickets";
  if (path.startsWith("/contacts")) return "contacts";
  if (path.startsWith("/companies")) return "companies";
  return path;
}

// An error that also remembers Freshdesk's status number (403, 404…)
function freshdeskError(message, status) {
  const err = new Error(message);
  err.status = status;
  return err;
}

// Waits a number of milliseconds, unless the fetch is cancelled
function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(new DOMException("Cancelled", "AbortError"));
    });
  });
}

// Freshdesk allows a set number of calls a minute (50 on a trial, 200 to
// 700 on paid plans), told in every answer (X-RateLimit-Total). Calls are
// spaced evenly to stay under it, instead of using the whole minute's
// allowance in a few seconds and then waiting for the rest of the minute.
// Some calls count as more than one (X-RateLimit-Used-CurrentRequest:
// asking for extra details with include= costs 1 more for each).
const pace = { perMinute: 0, nextAt: 0 };
export const freshdeskPerMinute = () => pace.perMinute;

// Some kinds of request also have their own, lower limit (on Growth, only
// 20 pages of the ticket list a minute). Freshdesk doesn't say what it is,
// so it's learned: when Freshdesk says "slow down" for one kind, the calls
// of that kind made in the last minute are its limit, and the rest of
// that kind are spaced to stay under it.
const kinds = new Map(); // kind -> { recent: [times], gap, nextAt }
function kindOf(path) {
  if (/^\/tickets\/\d+\/conversations/.test(path)) return "conversations";
  return path.split("?")[0].replace(/\/\d+.*$/, "/:id");
}
function kind(path) {
  const name = kindOf(path);
  if (!kinds.has(name)) kinds.set(name, { recent: [], gap: 0, nextAt: 0 });
  return kinds.get(name);
}

// One request to Freshdesk. If Freshdesk still says "too many requests"
// (other apps on the account use the same allowance), it waits the time
// Freshdesk asks for and tries again.
async function get(connection, path, { signal, onWait } = {}) {
  const k = kind(path);
  for (;;) {
    const early = Math.max(pace.nextAt, k.nextAt) - Date.now();
    if (early > 0) await wait(early, signal);
    // In the browser this goes through the server's /freshdesk-api proxy.
    // On the server, connection.request is given so the same pull engine
    // can call Freshdesk directly (server/src/freshdeskImport.js).
    const response = connection.request
      ? await connection.request(path, { signal })
      : await fetch(`/freshdesk-api${path}`, {
          signal,
          headers: {
            "x-freshdesk-domain": connection.domain,
            "x-freshdesk-key": connection.apiKey,
          },
        });

    const perMinute = Number(response.headers.get("x-ratelimit-total"));
    if (perMinute > 0) pace.perMinute = perMinute;
    const used =
      Number(response.headers.get("x-ratelimit-used-currentrequest")) || 1;
    // A little under the limit (95%), so other apps on the account get a share
    if (pace.perMinute)
      pace.nextAt = Date.now() + (60_000 / (pace.perMinute * 0.95)) * used;

    if (response.status === 429) {
      const seconds = Number(response.headers.get("retry-after")) || 60;
      // This kind's own limit: what got through in the last minute
      const now = Date.now();
      const gotThrough = k.recent.filter((t) => now - t < 60_000).length;
      if (gotThrough > 0) k.gap = Math.max(k.gap, (60_000 / gotThrough) * 1.05);
      onWait?.(seconds);
      await wait(seconds * 1000, signal);
      continue;
    }
    // Got through: counted for this kind, and the next one of this kind
    // waits its turn if this kind has its own limit
    k.recent.push(Date.now());
    if (k.recent.length > 1000) k.recent.splice(0, k.recent.length - 1000);
    if (k.gap) k.nextAt = Date.now() + k.gap;

    // A web page came back instead: the helpdesk server isn't answering
    const type = response.headers.get("content-type") ?? "";
    if (type.includes("text/html")) {
      throw new Error(
        "The helpdesk server didn't answer. Check it's running, then try again.",
      );
    }
    if (!type.includes("json")) {
      throw freshdeskError(
        `Freshdesk sent an unexpected answer (error ${response.status}). Try again in a minute.`,
        response.status,
      );
    }

    const body = await response.json();
    if (response.ok) return body;
    if (response.status === 401)
      throw freshdeskError("Freshdesk didn't accept that API key.", 401);
    if (response.status === 403)
      throw freshdeskError(
        `That API key isn't allowed to read ${describe(path)}. In Freshdesk, make the key's agent an Administrator with Global ticket access, or use an admin's API key.`,
        403,
      );
    if (response.status === 404)
      throw freshdeskError(
        `Nothing found at ${connection.domain}.freshdesk.com. Check the address.`,
        404,
      );
    throw freshdeskError(
      body.error ?? body.description ?? "Freshdesk said no.",
      response.status,
    );
  }
}

// Gets every page of a list, 100 at a time, until a page comes back short
// or `limit` items have been collected
async function getAll(connection, path, { limit = Infinity, ...options }) {
  const items = [];
  const joiner = path.includes("?") ? "&" : "?";
  for (let page = 1; items.length < limit; page++) {
    const batch = await get(
      connection,
      `${path}${joiner}per_page=${PER_PAGE}&page=${page}`,
      options,
    );
    items.push(...batch);
    options.onPage?.(items.length);
    if (batch.length < PER_PAGE) break;
  }
  return items.slice(0, limit);
}

// Checks the address and key work. Returns who the key belongs to, and
// how much it can see: ticket_scope is 1 = all tickets (what an import
// needs), 2 = only their group's, 3 = only their own. An admin's key is
// always scope 1; a plain agent's key may be 2 or 3, which would import
// only a slice of the tickets.
export async function testConnection(connection) {
  const me = await get(connection, "/agents/me");
  const scope = Number(me.ticket_scope) || 0;
  return {
    name: me.contact?.name ?? "Freshdesk agent",
    email: me.contact?.email,
    scope,
    fullAccess: scope === 1,
  };
}

// Freshdesk's attachment_url is a short-lived link that expires soon after
// it's handed out. A big import pulls the links over hours, so by the time
// the files are downloaded they've gone stale (HTTP 403). This re-fetches
// one ticket to mint FRESH links right before its files are downloaded.
// Returns { byKey, byName }: a file's name(+size) -> a fresh url. Set
// withConversations when any file sits on a reply/note (an extra call);
// leave it off when every file is on the original request.
export async function freshAttachmentUrls(
  connection,
  ticketId,
  { signal, withConversations = true } = {},
) {
  const byKey = new Map();
  const byName = new Map();
  const add = (list) => {
    for (const a of list ?? []) {
      const url = a?.attachment_url ?? a?.url;
      if (!url) continue;
      const name = String(a?.name ?? a?.file_name ?? "");
      byKey.set(`${name}\u0000${Number(a?.size) || 0}`, url);
      byName.set(name, url);
    }
  };
  // The ticket itself carries the original request's files — with real
  // links, unlike the ticket list. Return them so the import can add any
  // that the list never captured, not just refresh ones it already has.
  const ticket = await get(connection, `/tickets/${ticketId}`, { signal });
  add(ticket.attachments);
  const original = (ticket.attachments ?? [])
    .filter((a) => a?.attachment_url ?? a?.url)
    .map((a) => ({
      name: String(a.name ?? a.file_name ?? "file"),
      size: Number(a.size) || 0,
      url: String(a.attachment_url ?? a.url ?? ""),
    }));
  // Replies and notes carry theirs on the conversations.
  if (withConversations) {
    const convs = await getAll(
      connection,
      `/tickets/${ticketId}/conversations`,
      { signal },
    );
    for (const c of convs) add(c.attachments);
  }
  return { byKey, byName, original };
}

// Just the agents, each as { id, name, email } — for filling in names on
// the People screen after an import that couldn't read the agent list.
// Tries the whole list first; if that's not allowed (403) or missing
// (404), it looks up the given IDs one by one instead, so a key that can
// read a single agent still gets some names. `onProgress` gets a running
// count. Throws the friendly "use an admin key" message if nothing reads.
export async function fetchAgentNames(
  connection,
  ids = [],
  { signal, onProgress } = {},
) {
  const normalize = (a) => ({
    id: a.id,
    name: a.contact?.name ?? a.name ?? "",
    email: String(a.contact?.email ?? a.email ?? "").toLowerCase(),
  });
  try {
    const all = await getAll(connection, "/agents", { signal });
    return all.map(normalize);
  } catch (err) {
    if (err.name === "AbortError" || (err.status !== 403 && err.status !== 404))
      throw err;
    // Whole-list read not allowed/!found — fall back to one agent at a time.
  }
  const out = [];
  let done = 0;
  for (const id of ids) {
    if (!/^\d+$/.test(String(id))) continue; // emails etc. aren't agent IDs
    try {
      out.push(normalize(await get(connection, `/agents/${id}`, { signal })));
    } catch (err) {
      if (err.name === "AbortError") throw err;
      // 403/404 on one agent: skip it and keep going
    }
    onProgress?.(++done);
  }
  if (out.length === 0)
    throw new Error(
      "That API key isn't allowed to read agents. In Freshdesk, make the key's agent an Administrator with Global ticket access, or use an admin's API key.",
    );
  return out;
}

// Pulls companies, contacts, tickets, agents, groups and (optionally)
// each ticket's notes and replies. `maxTickets` = how many of the newest tickets to get.
// `onProgress` gets a short message to show while it works.
// `store`: where the download is kept as it goes (freshdeskStore.js), so a
// download that stopped carries on where it got to.
// `known` (ticket number -> { createdAt, updatedAt } here, from the
// tickets already in Uplink): "Get only what's new or changed". The whole
// ticket list is still read (quick: 100 a request), but only tickets that
// aren't here yet, or that Freshdesk changed after they were last changed
// here, are kept, and only their notes and replies are downloaded (the
// slow part). Not kept in the browser: it's quick.
export async function fetchEverything(
  connection,
  { maxTickets, withConversations, signal, onProgress, store, known },
) {
  if (known) {
    store = undefined;
    maxTickets = Infinity;
  }
  const onWait = (seconds) =>
    onProgress({
      message: `Freshdesk's limit for this kind of request is used up for this minute. Carrying on in ${seconds} seconds, then at a steady pace…`,
    });
  const options = { signal, onWait };
  await store?.start();
  // A part already downloaded comes from the store; otherwise it's
  // downloaded, then kept
  const part = async (name, download) => {
    const kept = await store?.part(name);
    if (kept !== undefined) return kept;
    const value = await download();
    await store?.savePart(name, value);
    return value;
  };

  // 1. Tickets, newest first, with their description and customer.
  // updated_since goes far back, because otherwise Freshdesk only sends
  // the last 30 days.
  onProgress({ message: "Getting tickets…" });
  const tickets = await part("tickets", () =>
    getAll(
      connection,
      "/tickets?include=description,requester&order_by=created_at&order_type=desc&updated_since=2000-01-01T00:00:00Z",
      {
        ...options,
        limit: maxTickets,
        onPage: (n) => onProgress({ message: `Getting tickets… ${n} so far` }),
      },
    ),
  );

  // Only the new and changed ones
  if (known) {
    const all = tickets.length;
    tickets.splice(
      0,
      tickets.length,
      ...tickets.filter((t) => {
        const here = known.get(t.id);
        if (!here) return true;
        // The same number, but a different ticket (made here in Uplink):
        // kept, so the import can say so instead of quietly missing it
        const created = Date.parse(t.created_at) || 0;
        if (Math.abs(created - here.createdAt) > 60_000) return true;
        return (Date.parse(t.updated_at) || 0) > here.updatedAt;
      }),
    );
    onProgress({
      message: `${tickets.length} of ${all.toLocaleString()} tickets are new or changed in Freshdesk…`,
    });
  }

  // 2. Agents: who wrote each reply and note, and who each ticket was
  // assigned to (matched to your team by email). Non-admin keys often
  // aren't allowed this list, so if Freshdesk says no, carry on without
  // it instead of stopping the whole import.
  onProgress({ message: "Getting agents…" });
  const agents = await part("agents", async () => {
    try {
      return await getAll(connection, "/agents", options);
    } catch (err) {
      if (err.name === "AbortError" || err.status !== 403) throw err;
      onProgress({
        message:
          "Not allowed to read the agent list, carrying on without agent names…",
      });
      return [];
    }
  });
  const agentNames = new Map(agents.map((a) => [a.id, a.contact?.name]));

  // Groups (Freshdesk's teams), so each ticket can go to the right
  // department here. Same as agents: if it's not allowed, carry on.
  onProgress({ message: "Getting groups…" });
  const groups = await part("groups", async () => {
    try {
      return await getAll(connection, "/groups", options);
    } catch (err) {
      if (err.name === "AbortError" || err.status !== 403) throw err;
      return [];
    }
  });

  // 3. Contacts and companies. For a small test, only the ones on those
  // tickets. For everything, the full lists.
  let contacts;
  let companies;
  if (maxTickets === Infinity) {
    onProgress({ message: "Getting contacts…" });
    contacts = await part("contacts", () =>
      getAll(connection, "/contacts", {
        ...options,
        onPage: (n) => onProgress({ message: `Getting contacts… ${n} so far` }),
      }),
    );
    onProgress({ message: "Getting companies…" });
    companies = await part("companies", () =>
      getAll(connection, "/companies", options),
    );
  } else {
    contacts = await store?.part("contacts");
  }
  if (contacts === undefined) {
    const contactIds = [...new Set(tickets.map((t) => t.requester_id))];
    contacts = [];
    for (const [i, id] of contactIds.entries()) {
      onProgress({
        message: `Getting contacts… ${i + 1} of ${contactIds.length}`,
      });
      try {
        contacts.push(await get(connection, `/contacts/${id}`, options));
      } catch (err) {
        if (err.name === "AbortError") throw err;
        // A deleted contact: fall back to the details on the ticket
        const t = tickets.find((x) => x.requester_id === id);
        if (t?.requester) contacts.push(t.requester);
      }
    }
    await store?.savePart("contacts", contacts);
  }
  // Freshdesk's contacts list leaves out deleted contacts, and agents who
  // made a ticket themselves (reminders, internal jobs). Their tickets
  // still say who asked: those people come over from the ticket instead,
  // so no ticket is left behind with "customer not found".
  // (Tickets an agent opened become reminders instead: freshdeskMapping.js)
  const knownContacts = new Set(contacts.map((c) => c.id));
  const agentEmails = new Set(
    agents.map((a) => a.contact?.email?.toLowerCase()).filter(Boolean),
  );
  for (const t of tickets) {
    const byAgent =
      agentNames.has(t.requester_id) ||
      agentEmails.has(t.requester?.email?.toLowerCase());
    if (t.requester?.id && !knownContacts.has(t.requester.id) && !byAgent) {
      contacts.push({ ...t.requester, from_ticket: true });
      knownContacts.add(t.requester.id);
    }
  }
  if (companies === undefined) companies = await store?.part("companies");
  if (companies === undefined) {
    const companyIds = [
      ...new Set(contacts.map((c) => c.company_id).filter(Boolean)),
    ];
    companies = [];
    for (const id of companyIds) {
      try {
        companies.push(await get(connection, `/companies/${id}`, options));
      } catch (err) {
        if (err.name === "AbortError") throw err;
      }
    }
    await store?.savePart("companies", companies);
  }

  // 4. Notes and replies: one request per ticket, so this is the slow part.
  // Each ticket's are kept as soon as they arrive, so a download that
  // stopped carries on from the next ticket.
  if (withConversations) {
    const already = (await store?.conversationIds()) ?? new Set();
    const left = () => tickets.length - already.size;
    for (const [i, ticket] of tickets.entries()) {
      let conversations = already.has(ticket.id)
        ? await store.conversation(ticket.id)
        : undefined;
      if (conversations === undefined) {
        const perMinute = freshdeskPerMinute();
        const minutes = perMinute
          ? Math.ceil(left() / (perMinute * 0.95))
          : null;
        onProgress({
          message: `Getting notes and replies… ticket ${i + 1} of ${tickets.length}${
            minutes
              ? `, about ${minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`} left (your Freshdesk plan allows ${perMinute} calls a minute)`
              : ""
          }${already.size ? `. ${already.size} were already downloaded` : ""}`,
          done: i,
          total: tickets.length,
        });
        conversations = await getAll(
          connection,
          `/tickets/${ticket.id}/conversations`,
          options,
        );
        await store?.saveConversation(ticket.id, conversations);
        already.add(ticket.id);
      }
      ticket.conversations = conversations;
    }

    // Who wrote each reply and note. The agent list only has today's
    // agents: anyone who has left (Freshdesk turns them into contacts)
    // or isn't in it is looked up once by their ID, so their notes show
    // their name instead of the support mailbox.
    const missing = [
      ...new Set(
        tickets.flatMap((t) =>
          (t.conversations ?? [])
            .filter(
              (c) => !c.incoming && c.user_id && !agentNames.has(c.user_id),
            )
            .map((c) => c.user_id),
        ),
      ),
    ];
    const kept = (await store?.part("people")) ?? {};
    for (const [i, id] of missing.entries()) {
      if (id in kept) continue;
      onProgress({
        message: `Finding who wrote the notes… ${i + 1} of ${missing.length}`,
      });
      let name = null;
      for (const path of [`/agents/${id}`, `/contacts/${id}`]) {
        try {
          const person = await get(connection, path, options);
          name = person.contact?.name ?? person.name ?? null;
          if (name) break;
        } catch (err) {
          if (err.name === "AbortError") throw err;
        }
      }
      kept[id] = name;
      await store?.savePart("people", kept);
    }
    for (const [id, name] of Object.entries(kept))
      if (name) agentNames.set(Number(id), name);

    for (const ticket of tickets) {
      ticket.conversations = (ticket.conversations ?? []).map((c) => ({
        ...c,
        from_name: c.incoming ? undefined : agentNames.get(c.user_id),
      }));
    }
  }
  // Make sure every agent who is a ticket's assignee has a name and email,
  // even when the whole agent list couldn't be read (a limited key gets a
  // 403, so `agents` is empty). Each assignee ID that isn't already known
  // is looked up once by itself — the same way note authors are above —
  // so the People screen can match them to your team instead of showing a
  // bare ID. Former agents (not in today's list) get resolved this way too.
  const agentInfo = new Map(
    agents.map((a) => [
      Number(a.id),
      { id: a.id, name: a.contact?.name ?? "", email: a.contact?.email ?? "" },
    ]),
  );
  const assigneeIds = [
    ...new Set(
      tickets
        .map((t) => t.responder_id)
        .filter((id) => id != null && !agentInfo.has(Number(id))),
    ),
  ];
  if (assigneeIds.length > 0) {
    const kept = (await store?.part("assignees")) ?? {};
    for (const [i, id] of assigneeIds.entries()) {
      if (!(id in kept)) {
        onProgress({
          message: `Matching agents… ${i + 1} of ${assigneeIds.length}`,
        });
        let info = null;
        for (const path of [`/agents/${id}`, `/contacts/${id}`]) {
          try {
            const person = await get(connection, path, options);
            info = {
              id,
              name: person.contact?.name ?? person.name ?? "",
              email: person.contact?.email ?? person.email ?? "",
            };
            if (info.name || info.email) break;
          } catch (err) {
            if (err.name === "AbortError") throw err;
          }
        }
        kept[id] = info; // null = couldn't read this one; don't retry it
        await store?.savePart("assignees", kept);
      }
      if (kept[id]) agentInfo.set(Number(id), kept[id]);
    }
  }
  await store?.finish();

  // Only what's needed from each agent: their ID, name and email
  const agentList = [...agentInfo.values()].map((a) => ({
    id: a.id,
    name: a.name ?? "",
    email: a.email ?? "",
  }));

  return {
    tickets,
    contacts,
    companies,
    agents: agentList,
    groups: groups.map((g) => ({ id: g.id, name: g.name ?? "" })),
  };
}
