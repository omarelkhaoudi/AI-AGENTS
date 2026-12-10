import assert from "node:assert/strict";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { InMemoryRepository } from "../src/index.js";
import { createDatabaseConversationStore, createFileConversationStore, createMemoryConversationStore } from "../src/agent/conversation-store.js";
import { dataProcessingNotice, withStorage } from "../src/agent/data-processing.js";
import { purgeConversations, readRetentionDays } from "../src/agent/retention.js";
import { createMemoryWhatsAppInbox } from "../src/agent/whatsapp-inbox.js";
import { applyCompanySettings } from "../src/company/company-profile.js";
import { buildAuthenticatedApi } from "../test-support/api-auth.js";

// Retention of conversations, AI key and information of the company (cahier
// des charges plateforme, section 10). Every name below is invented.

const OLD = "11111111-1111-4111-8111-111111111111";
const RECENT = "22222222-2222-4222-8222-222222222222";
const UNDATED = "33333333-3333-4333-8333-333333333333";
const NOW = new Date("2026-12-10T09:00:00Z");
const conversation = (updatedAt) => ({ userId: "direction", agent: null, ...(updatedAt ? { updatedAt } : {}), items: [{ role: "user", content: "Bonjour" }], photos: [], fileCount: 0 });

async function fill(store) {
  await store.save(OLD, conversation("2026-09-01T10:00:00.000Z"));
  await store.save(RECENT, conversation("2026-12-01T10:00:00.000Z"));
  await store.save(UNDATED, conversation(null));
}

test("the duration is a whole number of days within bounds, or nothing", () => {
  assert.equal(readRetentionDays(""), null);
  assert.equal(readRetentionDays(" 90 "), 90);
  for (const wrong of ["29", "3651", "90,5", "trois mois", "-90"]) {
    assert.throws(() => readRetentionDays(wrong), { code: "RETENTION_INVALID" }, wrong);
  }
});

test("past the duration a conversation is removed from each kind of store, a recent one stays", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "conversations-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const repository = new InMemoryRepository();
  const stores = {
    memory: createMemoryConversationStore(),
    file: createFileConversationStore({ dir }),
    database: createDatabaseConversationStore({ repository, dir: join(dir, "aucun") })
  };
  for (const [kind, store] of Object.entries(stores)) {
    await fill(store);
    const result = await purgeConversations({ days: 60, conversations: store, now: NOW });
    assert.deepEqual([result.purged, result.conversations, result.before], [true, 2, "2026-10-11T09:00:00.000Z"], kind);
    assert.equal(await store.get(OLD), null, `${kind}: the old one is gone`);
    assert.equal(await store.get(UNDATED), null, `${kind}: one without a date is older than any limit`);
    assert.equal((await store.get(RECENT)).items.length, 1, `${kind}: the recent one stays`);
  }
  assert.deepEqual(await readdir(dir), [`${RECENT}.json`]);
  assert.deepEqual((await repository.listBooks()).map((book) => book.name), [`conversations/${RECENT}`]);
});

test("a conversation first copied from a file does not come back after its purge", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "conversations-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, `${OLD}.json`), JSON.stringify(conversation("2026-09-01T10:00:00.000Z")));
  const store = createDatabaseConversationStore({ repository: new InMemoryRepository(), dir });
  assert.ok(await store.get(OLD), "read once: copied into the database");
  await purgeConversations({ days: 30, conversations: store, now: NOW });
  assert.equal(await store.get(OLD), null);
});

test("nothing set, nothing purged; the WhatsApp journal loses only its old lines", async () => {
  let at = new Date("2026-09-01T10:00:00Z");
  const inbox = createMemoryWhatsAppInbox({ clock: () => at });
  await inbox.receive({ metaId: "wamid.1", number: "212600000001", sender: "owner", text: "ancien message" });
  at = new Date("2026-12-05T10:00:00Z");
  await inbox.receive({ metaId: "wamid.2", number: "212600000001", sender: "owner", text: "message récent" });
  const store = createMemoryConversationStore();
  await fill(store);

  const none = await purgeConversations({ days: null, conversations: store, whatsApp: inbox, now: NOW });
  assert.deepEqual([none.purged, none.conversations, none.whatsAppMessages], [false, 0, 0]);
  assert.equal((await inbox.messages()).length, 2);
  assert.ok(await store.get(OLD));

  const done = await purgeConversations({ days: 30, conversations: store, whatsApp: inbox, now: NOW });
  assert.equal(done.whatsAppMessages, 1);
  assert.deepEqual((await inbox.messages()).map((line) => line.text), ["message récent"]);
  // Meta delivering the old message again is still recognised.
  assert.equal(await inbox.receive({ metaId: "wamid.1", number: "212600000001", sender: "owner", text: "ancien message" }), null);
});

test("without storage the model's answers are not kept at OpenAI and the reasoning travels encrypted", () => {
  const payload = { model: "gpt-5", input: [], include: ["file_search_call.results"] };
  assert.equal(withStorage(payload, {}), payload, "the default is unchanged");
  assert.deepEqual(withStorage(payload, { OPENAI_STORE_RESPONSES: "false" }), { ...payload, store: false, include: ["file_search_call.results", "reasoning.encrypted_content"] });
});

test("the notice says what this cockpit really does", () => {
  const shared = dataProcessingNotice({ env: {}, aiConfigured: true, model: "gpt-5", whatsAppConfigured: true });
  assert.equal(shared.ai.ownKey, false);
  assert.match(shared.ai.key, /commune aux sociétés hébergées/);
  assert.equal(shared.ai.storedByProvider, true);
  assert.match(shared.retention.conversations, /Aucune durée n'est fixée/);
  assert.deepEqual(shared.providers.map((provider) => provider.active), [true, true, false, true]);

  const own = dataProcessingNotice({ env: { OPENAI_KEY_OWNER: "company", OPENAI_STORE_RESPONSES: "false" }, aiConfigured: true, model: "gpt-5", retentionDays: 90 });
  assert.equal(own.ai.ownKey, true);
  assert.match(own.ai.key, /propre à votre entreprise/);
  assert.match(own.ai.storage, /ne sont pas conservées chez OpenAI/);
  assert.match(own.retention.conversations, /supprimés 90 jours après/);
});

test("the direction sets the duration in the company's sheet; the cockpit purges and writes it to the audit trail", async (t) => {
  t.after(() => applyCompanySettings({ fields: {} }));
  const repository = new InMemoryRepository();
  const conversationStore = createMemoryConversationStore();
  await fill(conversationStore);
  const { app, inject } = await buildAuthenticatedApi({ repository, conversationStore, clock: () => NOW });
  t.after(() => app.close());
  const operator = await buildAuthenticatedApi({ repository, role: "operator", userId: "operateur" });
  t.after(() => operator.app.close());

  // Nothing set: the notice says so, and a purge removes nothing.
  let notice = JSON.parse((await operator.inject({ method: "GET", url: "/api/company/data-processing" })).body);
  assert.equal(notice.retention.conversationDays, null);
  assert.equal(notice.ai.active, false);
  assert.equal((await app.retention.purge()).purged, false);

  assert.equal((await operator.inject({ method: "PUT", url: "/api/company/profile", payload: { conversationRetentionDays: "60" } })).statusCode, 403, "the duration is the direction's");
  const refused = await inject({ method: "PUT", url: "/api/company/profile", payload: { conversationRetentionDays: "7" } });
  assert.equal(refused.statusCode, 400, refused.body);
  const saved = await inject({ method: "PUT", url: "/api/company/profile", payload: { conversationRetentionDays: "60" } });
  assert.equal(saved.statusCode, 200, saved.body);
  assert.equal(JSON.parse(saved.body).profile.conversationRetentionDays, 60);

  notice = JSON.parse((await inject({ method: "GET", url: "/api/company/data-processing" })).body);
  assert.equal(notice.retention.conversationDays, 60);

  const result = await app.retention.purge();
  assert.equal(result.conversations, 2);
  assert.ok(await conversationStore.get(RECENT));
  const purged = (await repository.listAuditEvents()).filter((event) => event.type === "conversations_purged");
  assert.equal(purged.length, 1);
  assert.equal(purged[0].metadata.conversations, 2);
  assert.equal(JSON.stringify(purged[0]).includes("Bonjour"), false, "the trail says how many, never what was said");

  // Cleared: everything is kept again.
  assert.equal((await inject({ method: "PUT", url: "/api/company/profile", payload: { conversationRetentionDays: "" } })).statusCode, 200);
  assert.equal((await app.retention.purge()).purged, false);
});
