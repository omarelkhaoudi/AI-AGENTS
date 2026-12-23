import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { InMemoryRepository } from "../src/index.js";
import { SPECIALIST_IDS } from "../src/agent/agent-team.js";
import { createMemoryTeamBook } from "../src/agent/team-book.js";
import { createMemoryWhatsAppInbox } from "../src/agent/whatsapp-inbox.js";
import { loadWhatsAppCloudConfig } from "../src/integrations/whatsapp-cloud.js";
import { buildAuthenticatedApi } from "../test-support/api-auth.js";
import { createMemoryImprovementBook, taskMessageText } from "../src/agent/improvement-book.js";
import { darijaMessagesToProofread, detectLanguage, languageOfMessages, saidIn } from "../src/agent/languages.js";

// Several languages (cahier des charges WhatsApp, section 3): the language a
// person writes in is told by words, kept on a client's sheet, and the
// cockpit's own messages answer in it; a message prepared for a client in
// another language than its own is flagged before validation. Invented
// people and numbers.
const NOW = new Date("2026-12-18T10:00:00.000Z");
const ENV = Object.freeze({
  WHATSAPP_ACCESS_TOKEN: "test-access",
  WHATSAPP_PHONE_NUMBER_ID: "1234567890",
  WHATSAPP_VERIFY_TOKEN: "test-verify",
  WHATSAPP_APP_SECRET: "test-secret",
  WHATSAPP_OWNER_NUMBERS: "06 61 00 00 01"
});
const OWNER = "212661000001";
const KARIM = "212670000011";
const OTHER = "212670000012";


function fakeMeta() {
  const sent = [];
  const fetchImpl = async (url, init = {}) => {
    if (String(url).endsWith("/media-photo-1")) {
      return { ok: true, status: 200, json: async () => ({ url: "https://media.example/photo-1", mime_type: "image/jpeg", file_size: PHOTO.length }) };
    }
    if (String(url) === "https://media.example/photo-1") {
      return { ok: true, status: 200, headers: { get: () => "image/jpeg" }, arrayBuffer: async () => PHOTO.buffer.slice(PHOTO.byteOffset, PHOTO.byteOffset + PHOTO.length) };
    }
    const body = JSON.parse(init.body);
    sent.push({ to: body.to, text: body.text?.body ?? "" });
    return { ok: true, status: 200, json: async () => ({ messages: [{ id: `wamid.out.${sent.length}` }] }) };
  };
  return { sent, fetchImpl, to: (number) => sent.filter((entry) => entry.to === number).map((entry) => entry.text) };
}

function signed(value) {
  const raw = JSON.stringify({ object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value }] }] });
  return { payload: raw, headers: { "content-type": "application/json", "x-hub-signature-256": `sha256=${createHmac("sha256", ENV.WHATSAPP_APP_SECRET).update(raw).digest("hex")}` } };
}

async function setUp(t, { drafted = [] } = {}) {
  const clock = () => NOW;
  const improvementBook = createMemoryImprovementBook({ clock });
  const meta = fakeMeta();
  const { app, inject } = await buildAuthenticatedApi({
    repository: new InMemoryRepository(),
    clock,
    improvementBook,
    teamBook: createMemoryTeamBook({ clock, agents: SPECIALIST_IDS }),
    directorAgent: { isConfigured: () => true, chat: async () => ({ conversationId: "c1", reply: "Tâche préparée.", messages: drafted, documents: [], agentRuns: [] }) },
    whatsAppConfig: loadWhatsAppCloudConfig(ENV),
    whatsAppStore: createMemoryWhatsAppInbox({ clock }),
    whatsAppFetch: meta.fetchImpl,
    whatsAppTranscriber: null
  });
  t.after(() => app.close());
  const from = async (number, message, id) => {
    const { payload, headers } = signed({ contacts: [{ wa_id: number, profile: { name: "" } }], messages: [{ from: number, id, timestamp: "1766052000", ...message }] });
    await app.inject({ method: "POST", url: "/webhooks/whatsapp", payload, headers });
    await app.whatsApp.idle();
  };
  const receipt = async (metaId, status) => {
    const { payload, headers } = signed({ statuses: [{ id: metaId, status, timestamp: "1766052100", recipient_id: KARIM }] });
    await app.inject({ method: "POST", url: "/webhooks/whatsapp", payload, headers });
    await app.whatsApp.idle();
  };
  const task = async (number = 1) => (await inject({ method: "GET", url: "/api/improvement" })).json().anomalies.find((entry) => entry.number === number).task;
  return { app, inject, meta, improvementBook, from, receipt, task };
}


const CLIENT = "212600000077";

test("the language of a message, of a person, and the cockpit's messages in it", () => {
  assert.equal(detectLanguage("Bonjour, où en est mon devis ?"), "fr");
  assert.equal(detectLanguage("salam, wach devis wjed?"), "darija");
  assert.equal(detectLanguage("3afak sift lia lprix"), "darija");
  assert.equal(detectLanguage("سلام، واش الديفي واجد؟"), "arabe");
  assert.equal(detectLanguage("Hello, when is the delivery?"), "autre");
  assert.equal(detectLanguage("ok"), null);
  assert.equal(detectLanguage(""), null);
  assert.equal(languageOfMessages(["bonjour", "salam wach kayn", "wakha", "ok"]), "darija");
  assert.equal(languageOfMessages(["ok", "👍"]), null);
  assert.match(saidIn("acceptee", "darija", { number: 4 }), /^Lmohima 4 /);
  assert.match(saidIn("acceptee", "arabe", { number: 4 }), /^المهمة 4 /);
  assert.match(saidIn("acceptee", "autre", { number: 4 }), /^Tâche n° 4 acceptée/, "another language: French");
  const anomaly = { number: 9, fact: "Porte à régler", severity: "haute", task: { person: "Karim", dueDate: "2026-12-20", instruction: "" } };
  assert.match(taskMessageText(anomaly, [], { language: "darija" }), /^Salam Karim, l'idara 3tatek lmohima 9 : Porte à régler\..*mohima 9 salat/s);
  assert.match(taskMessageText(anomaly), /^Bonjour Karim, la direction vous confie la tâche n° 9/);
  // Every Darija message is listed for the direction to proofread.
  const list = darijaMessagesToProofread();
  assert.ok(list.length >= 10 && list.every((entry) => entry.fr && entry.darija && entry.arabe));
});

test("a team member who writes in Darija is answered in Darija, and their next task is given in Darija", async (t) => {
  const { inject, meta, improvementBook, from, task } = await setUp(t);
  await improvementBook.report({ fact: "Porte de l'armoire 165 mal réglée", agent: "after_sales", severity: "haute", by: "direction" });
  await inject({ method: "POST", url: "/api/improvement/anomalies/1/assign", payload: { agent: "after_sales", person: "Karim", phone: "06 70 00 00 11", dueDate: "20/12/2026", instruction: "" } });
  assert.match(meta.to(KARIM).at(-1), /^Bonjour Karim/, "nothing known of him yet: French");
  await from(KARIM, { type: "text", text: { body: "mohima 1 ana 3liha" } }, "wamid.k1");
  assert.equal((await task(1)).status, "acceptee");
  assert.match(meta.to(KARIM).at(-1), /^Twaslna, Karim\..*Lmohima 1 t9yydat 3lik/s);
  const n = (await improvementBook.report({ fact: "Tiroir du meuble 170 qui frotte", agent: "after_sales", severity: "moyenne", by: "direction" })).number;
  await inject({ method: "POST", url: `/api/improvement/anomalies/${n}/assign`, payload: { agent: "after_sales", person: "Karim", phone: "06 70 00 00 11", dueDate: "21/12/2026", instruction: "" } });
  assert.match(meta.to(KARIM).at(-1), new RegExp(`^Salam Karim, l'idara 3tatek lmohima ${n}`));
  // In French, French.
  await from(KARIM, { type: "text", text: { body: `Je m'en occupe, tâche ${n} acceptée` } }, "wamid.k2");
  await from(KARIM, { type: "text", text: { body: `Bonjour, la tâche ${n} est en cours pour moi` } }, "wamid.k3");
  await from(KARIM, { type: "text", text: { body: `tâche ${n} terminée : le tiroir est raboté, merci` } }, "wamid.k4");
  assert.match(meta.to(KARIM).at(-1), /Tâche n° \d+ notée terminée : la direction va la vérifier\./);
});

test("a client's language is kept on its sheet, shown in the conversation, and a draft in another language is flagged", async (t) => {
  const drafted = [{ agent: "commercial", recipient: "Mme Kettani", kind: "autre", phone: CLIENT, message: "Bonjour Madame, votre devis est prêt. L'équipe H-KIDS", link: null }];
  const { inject, from } = await setUp(t, { drafted });
  await from(CLIENT, { type: "text", text: { body: "salam, wach devis dyali wjed ?" } }, "wamid.c1");
  const sheets = (await inject({ method: "GET", url: "/api/clients" })).json();
  const sheet = (sheets.clients ?? sheets).find((entry) => entry.phone === CLIENT);
  assert.equal(sheet.replyLanguage, "darija");
  assert.equal(sheet.replyLanguageChosen, false);
  const view = (await inject({ method: "GET", url: "/api/whatsapp" })).json();
  assert.equal(view.languages[CLIENT].language, "darija");

  await inject({ method: "POST", url: "/api/agent/chat", payload: { message: "Réponds à Mme Kettani" } });
  let draft = (await inject({ method: "GET", url: "/api/whatsapp/drafts" })).json().waiting.find((entry) => entry.phone === CLIENT);
  assert.equal(draft.language.code, "fr");
  assert.equal(draft.clientLanguage.code, "darija");
  assert.equal(draft.languageMismatch, true);

  // The direction chooses French on the sheet: no more warning.
  const changed = await inject({ method: "PATCH", url: `/api/clients/${sheet.reference}`, payload: { language: "fr" } });
  assert.equal(changed.statusCode, 200, changed.body);
  assert.equal(changed.json().client.replyLanguageChosen, true);
  draft = (await inject({ method: "GET", url: "/api/whatsapp/drafts" })).json().waiting.find((entry) => entry.phone === CLIENT);
  assert.equal(draft.languageMismatch, false);
  assert.equal((await inject({ method: "PATCH", url: `/api/clients/${sheet.reference}`, payload: { language: "klingon" } })).statusCode, 400);
});
