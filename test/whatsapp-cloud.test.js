import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { InMemoryRepository } from "../src/index.js";
import { SPECIALIST_IDS } from "../src/agent/agent-team.js";
import { createMemoryTeamBook } from "../src/agent/team-book.js";
import { createMemoryWhatsAppInbox } from "../src/agent/whatsapp-inbox.js";
import { loadWhatsAppCloudConfig, parseWebhookMessages, verifyWebhookSignature } from "../src/integrations/whatsapp-cloud.js";
import { buildAuthenticatedApi } from "../test-support/api-auth.js";

const clock = () => new Date("2026-11-09T10:00:00Z");
const ENV = Object.freeze({
  WHATSAPP_ACCESS_TOKEN: "test-access",
  WHATSAPP_PHONE_NUMBER_ID: "1234567890",
  WHATSAPP_VERIFY_TOKEN: "test-verify",
  WHATSAPP_APP_SECRET: "test-secret",
  WHATSAPP_OWNER_NUMBERS: "06 61 00 00 01, +212 6 61 00 00 02"
});

function webhook(from, text, id = `wamid.${from}.${text.length}`, name = "") {
  return {
    object: "whatsapp_business_account",
    entry: [{ changes: [{ field: "messages", value: {
      contacts: [{ wa_id: from, profile: { name } }],
      messages: [{ from, id, timestamp: "1762682400", type: "text", text: { body: text } }]
    } }] }]
  };
}

function signed(body, secret = ENV.WHATSAPP_APP_SECRET) {
  const raw = JSON.stringify(body);
  return { payload: raw, headers: { "content-type": "application/json", "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}` } };
}

// Meta's Graph API, as far as these tests need it: it records what was sent,
// and refuses a number when told to.
function fakeMeta({ refuse = null, media = {} } = {}) {
  const sent = [];
  const downloads = [];
  const fetchImpl = async (url, init = {}) => {
    if (!init.body) {
      // A file received: first its description, then the file itself.
      downloads.push({ url, authorization: init.headers?.authorization });
      const file = /^https:\/\/lookaside\.example\/(.+)$/.exec(url)?.[1];
      const id = file ? null : /\/(media-[\w-]+)$/.exec(url)?.[1];
      if (file && media[file]) {
        return { ok: true, status: 200, arrayBuffer: async () => media[file].bytes };
      }
      if (id && media[id]) {
        return { ok: true, status: 200, json: async () => ({ url: `https://lookaside.example/${id}`, mime_type: media[id].mimeType, file_size: media[id].bytes.length }) };
      }
      return { ok: false, status: 404, json: async () => ({ error: { code: 100 } }) };
    }
    const body = JSON.parse(init.body);
    sent.push({ url, authorization: init.headers.authorization, to: body.to, text: body.text.body });
    if (refuse && body.to === refuse.to) {
      return { ok: false, status: 400, json: async () => ({ error: { code: refuse.code, message: "refused" } }) };
    }
    return { ok: true, status: 200, json: async () => ({ messages: [{ id: `wamid.out.${sent.length}` }] }) };
  };
  return { sent, downloads, fetchImpl };
}

function fakeDirector() {
  const chats = [];
  return {
    chats,
    isConfigured: () => true,
    async chat({ message, photos = [], files = [], conversationId, userId }) {
      chats.push({ message, conversationId, userId, ...(photos.length > 0 ? { photos } : {}), ...(files.length > 0 ? { files } : {}) });
      return { conversationId: "conversation-1", reply: `Bien noté : ${message}`, messages: [{ recipient: "Mme Alami" }], documents: [], agentRuns: [] };
    }
  };
}

async function whatsAppApi(t, { config = loadWhatsAppCloudConfig(ENV), meta = fakeMeta(), director = fakeDirector(), transcriber = null, clock: now = clock } = {}) {
  const teamBook = createMemoryTeamBook({ clock: now, agents: SPECIALIST_IDS });
  const inbox = createMemoryWhatsAppInbox({ clock: now });
  const { app, inject } = await buildAuthenticatedApi({
    repository: new InMemoryRepository(),
    directorAgent: director,
    teamBook,
    whatsAppConfig: config,
    whatsAppStore: inbox,
    whatsAppFetch: meta.fetchImpl,
    whatsAppTranscriber: transcriber,
    clock: now
  });
  t.after(() => app.close());
  return { app, inject, teamBook, inbox, meta, director };
}

test("the settings come from .env, and the direction's numbers are read as WhatsApp writes them", () => {
  const config = loadWhatsAppCloudConfig(ENV);
  assert.equal(config.configured, true);
  assert.deepEqual(config.ownerNumbers, ["212661000001", "212661000002"]);
  const partial = loadWhatsAppCloudConfig({ WHATSAPP_ACCESS_TOKEN: "x" });
  assert.equal(partial.configured, false);
  assert.deepEqual(partial.missing, ["WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_VERIFY_TOKEN", "WHATSAPP_APP_SECRET"]);
});

test("a webhook call is read into messages, and only Meta's signature lets it in", () => {
  const body = webhook("212661000001", "Bonjour", "wamid.1", "Hiba");
  assert.deepEqual(parseWebhookMessages(body).map((message) => [message.id, message.from, message.name, message.text]), [["wamid.1", "212661000001", "Hiba", "Bonjour"]]);
  assert.deepEqual(parseWebhookMessages({ entry: [{ changes: [{ value: { statuses: [{ id: "x" }] } }] }] }), [], "delivery statuses are not messages");
  const { payload, headers } = signed(body);
  assert.equal(verifyWebhookSignature(Buffer.from(payload), headers["x-hub-signature-256"], ENV.WHATSAPP_APP_SECRET), true);
  assert.equal(verifyWebhookSignature(Buffer.from(payload), headers["x-hub-signature-256"], "another-secret"), false);
  assert.equal(verifyWebhookSignature(Buffer.from(payload), undefined, ENV.WHATSAPP_APP_SECRET), false);
});

test("Meta's subscription is accepted with the verify token only", async (t) => {
  const { app } = await whatsAppApi(t);
  const ok = await app.inject({ method: "GET", url: "/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=test-verify&hub.challenge=4242" });
  assert.deepEqual([ok.statusCode, ok.body], [200, "4242"]);
  assert.equal((await app.inject({ method: "GET", url: "/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=4242" })).statusCode, 403);
});

test("the direction talks to the Director on WhatsApp, the team reports back, and a client waits for a person", async (t) => {
  const { app, inject, teamBook, meta, director } = await whatsAppApi(t);

  const unsigned = await app.inject({ method: "POST", url: "/webhooks/whatsapp", payload: JSON.stringify(webhook("212661000001", "Bonjour")), headers: { "content-type": "application/json" } });
  assert.equal(unsigned.statusCode, 401);
  assert.equal(director.chats.length, 0);

  // The direction: an order to the Director, answered on WhatsApp.
  const order = signed(webhook("212661000001", "J'ai reçu 3000 DH de Mme Alami", "wamid.a"));
  assert.equal((await app.inject({ method: "POST", url: "/webhooks/whatsapp", ...order })).statusCode, 200);
  assert.equal((await app.inject({ method: "POST", url: "/webhooks/whatsapp", ...order })).statusCode, 200, "Meta may send the same call twice");
  await app.whatsApp.idle();
  assert.deepEqual(director.chats, [{ message: "J'ai reçu 3000 DH de Mme Alami", conversationId: null, userId: "whatsapp:212661000001" }], "handled once");
  assert.equal(meta.sent.length, 1);
  assert.equal(meta.sent[0].to, "212661000001");
  assert.equal(meta.sent[0].authorization, "Bearer test-access");
  assert.match(meta.sent[0].url, /\/1234567890\/messages$/);
  assert.match(meta.sent[0].text, /Bien noté : J'ai reçu 3000 DH/);
  assert.match(meta.sent[0].text, /1 message\(s\) préparé\(s\) sans numéro connu : à relire et envoyer depuis le cockpit/);

  // The next message continues the same conversation.
  await app.inject({ method: "POST", url: "/webhooks/whatsapp", ...signed(webhook("212661000001", "Et le bilan ?", "wamid.b")) });
  await app.whatsApp.idle();
  assert.equal(director.chats[1].conversationId, "conversation-1");

  // A team member: a report in the team feed, acknowledged, never an order.
  await teamBook.link("production", { name: "Youssef", role: "chef d'atelier", phone: "0612345678" });
  await app.inject({ method: "POST", url: "/webhooks/whatsapp", ...signed(webhook("212612345678", "Découpe du BC 171 finie", "wamid.c")) });
  await app.whatsApp.idle();
  assert.equal(director.chats.length, 2);
  const report = (await teamBook.activity({ agent: "production" })).find((entry) => entry.kind === "compte_rendu");
  assert.match(report.text, /Youssef.*Découpe du BC 171 finie/);
  assert.equal(meta.sent.at(-1).to, "212612345678");
  assert.match(meta.sent.at(-1).text, /Bien reçu, Youssef/);
  assert.ok((await teamBook.newsFor("production")).some((entry) => entry.kind === "compte_rendu"), "the agent reads its own human's report");

  // Anyone else: kept for the cockpit, nobody answers automatically.
  const before = meta.sent.length;
  await app.inject({ method: "POST", url: "/webhooks/whatsapp", ...signed(webhook("212677000000", "Bonjour, où en est mon lit ?", "wamid.d", "Mme Alami")) });
  await app.whatsApp.idle();
  assert.equal(meta.sent.length, before);
  assert.equal(director.chats.length, 2);

  const listed = JSON.parse((await inject({ method: "GET", url: "/api/whatsapp" })).body);
  assert.equal(listed.configured, true);
  assert.equal(listed.owners, 2);
  const client = listed.messages.find((message) => message.number === "212677000000");
  assert.deepEqual([client.direction, client.sender, client.name], ["in", "contact", "Mme Alami"]);

  // A person answers from the cockpit.
  const answer = await inject({ method: "POST", url: "/api/whatsapp/send", payload: { to: "+212 6 77 00 00 00", message: "Bonjour Madame, votre lit part demain.", recipient: "Mme Alami", kind: "reponse" } });
  assert.equal(answer.statusCode, 201, answer.body);
  assert.deepEqual([meta.sent.at(-1).to, meta.sent.at(-1).text], ["212677000000", "Bonjour Madame, votre lit part demain."]);
  assert.equal((await inject({ method: "POST", url: "/api/whatsapp/send", payload: { to: "pas un numéro", message: "x" } })).statusCode, 400);
});

test("outside the 24-hour window Meta refuses a free message, and the cockpit is told so", async (t) => {
  const meta = fakeMeta({ refuse: { to: "212677000000", code: 131047 } });
  const { inject, inbox } = await whatsAppApi(t, { meta });
  const refused = await inject({ method: "POST", url: "/api/whatsapp/send", payload: { to: "0677000000", message: "Relance", recipient: "Mme Alami" } });
  assert.equal(refused.statusCode, 409);
  assert.equal(JSON.parse(refused.body).details.code, "WHATSAPP_WINDOW_CLOSED");
  assert.equal((await inbox.messages())[0].status, "failed", "the failure is kept");
});

// Outside the 24-hour window, the one template approved by Meta tells the
// person a message waits for them; their answer reopens the window and the
// held message leaves. Meta here keeps a number's window closed until that
// number writes. The client is invented.
test("outside the 24-hour window the approved template goes, and the message leaves when the person answers", async (t) => {
  const open = new Set();
  const sent = [];
  const fetchImpl = async (url, init = {}) => {
    const body = JSON.parse(init.body);
    if (body.type === "text" && !open.has(body.to)) {
      return { ok: false, status: 400, json: async () => ({ error: { code: 131047, message: "Re-engagement message" } }) };
    }
    sent.push(body);
    return { ok: true, status: 200, json: async () => ({ messages: [{ id: `wamid.out.${sent.length}` }] }) };
  };
  const config = loadWhatsAppCloudConfig({ ...ENV, WHATSAPP_TEMPLATE_NAME: "hkids_message_en_attente" });
  const { app, inject, inbox } = await whatsAppApi(t, { config, meta: { fetchImpl, sent } });

  const answer = await inject({ method: "POST", url: "/api/whatsapp/send", payload: { to: "0677000000", message: "Bonjour Madame, le solde de 900 DH reste à régler.", recipient: "Mme Alami", kind: "relance_paiement" } });
  assert.equal(answer.statusCode, 201, answer.body);
  assert.equal(JSON.parse(answer.body).message.status, "waiting");
  assert.deepEqual(sent[0].template, { name: "hkids_message_en_attente", language: { code: "fr" }, components: [{ type: "body", parameters: [{ type: "text", text: "Mme Alami" }, { type: "text", text: "votre règlement" }] }] });
  assert.equal(sent.length, 1, "only the template went");
  assert.equal((await inbox.heldFor("212677000000")).length, 1);

  open.add("212677000000");
  await app.inject({ method: "POST", url: "/webhooks/whatsapp", ...signed(webhook("212677000000", "Oui ?", "wamid.alami")) });
  await app.whatsApp.idle();
  assert.deepEqual([sent[1].type, sent[1].to, sent[1].text.body], ["text", "212677000000", "Bonjour Madame, le solde de 900 DH reste à régler."]);
  assert.equal((await inbox.heldFor("212677000000")).length, 0, "sent once");
  const line = (await inbox.messages()).find((message) => message.text.startsWith("Bonjour Madame, le solde"));
  assert.equal(line.status, "sent");

  await app.inject({ method: "POST", url: "/webhooks/whatsapp", ...signed(webhook("212677000000", "Merci", "wamid.alami2")) });
  await app.whatsApp.idle();
  assert.equal(sent.length, 2, "nothing is sent twice");
});

test("a template Meta refuses is said, and without one the closed window is said as before", async (t) => {
  const fetchImpl = async (url, init = {}) => {
    const body = JSON.parse(init.body);
    return body.type === "template"
      ? { ok: false, status: 404, json: async () => ({ error: { code: 132001, message: "Template name does not exist in the translation" } }) }
      : { ok: false, status: 400, json: async () => ({ error: { code: 131047 } }) };
  };
  const config = loadWhatsAppCloudConfig({ ...ENV, WHATSAPP_TEMPLATE_NAME: "modele_absent" });
  const { inject, inbox } = await whatsAppApi(t, { config, meta: { fetchImpl, sent: [] } });
  const refused = await inject({ method: "POST", url: "/api/whatsapp/send", payload: { to: "0677000000", message: "Relance", recipient: "Mme Alami" } });
  assert.equal(refused.statusCode, 409);
  assert.equal(JSON.parse(refused.body).details.code, "WHATSAPP_TEMPLATE_REFUSED");
  assert.match(JSON.parse(refused.body).error, /modele_absent/);
  assert.equal((await inbox.messages())[0].status, "failed");
  assert.equal((await inbox.heldFor("212677000000")).length, 0, "nothing waits behind a template that did not go");
});

test("the cockpit links the WhatsApp account to the application itself, and tells the direction when Meta refuses", async (t) => {
  const calls = [];
  const meta = (answer, status = 200) => async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method, authorization: init.headers?.authorization });
    return new Response(JSON.stringify(answer), { status, headers: { "content-type": "application/json" } });
  };
  const build = async (whatsAppFetch, env) => {
    const teamBook = createMemoryTeamBook({ clock, agents: SPECIALIST_IDS });
    const built = await buildAuthenticatedApi({ repository: new InMemoryRepository(), directorAgent: { isConfigured: () => false, chat: async () => ({}) }, whatsAppConfig: loadWhatsAppCloudConfig(env), whatsAppFetch, whatsAppTranscriber: null, teamBook, clock });
    t.after(() => built.app.close());
    return { ...built, teamBook, view: async () => JSON.parse((await built.inject({ method: "GET", url: "/api/whatsapp" })).body) };
  };
  const named = { ...ENV, WHATSAPP_BUSINESS_ACCOUNT_ID: "waba-1" };

  const working = await build(meta({ success: true }), named);
  assert.equal((await working.app.subscribeWhatsAppAccount()).ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, "POST");
  assert.match(calls[0].url, /\/waba-1\/subscribed_apps$/, "the token is never in the address");
  assert.equal(calls[0].authorization, `Bearer ${ENV.WHATSAPP_ACCESS_TOKEN}`);
  const linked = await working.view();
  assert.deepEqual([linked.accountLink.ok, linked.accountMissing], [true, null]);

  const refused = await build(meta({ error: { code: 100, message: "Unsupported post request" } }, 400), named);
  assert.equal((await refused.app.subscribeWhatsAppAccount()).ok, false);
  assert.match((await refused.view()).accountLink.error, /n'a pas relié le compte/);
  assert.equal((await refused.teamBook.activity({ limit: 20 })).filter((entry) => /compte n'a pas pu être relié/.test(entry.text)).length, 1);

  calls.length = 0;
  const unnamed = await build(meta({ success: true }), ENV);
  assert.equal(await unnamed.app.subscribeWhatsAppAccount(), null, "its account is not known: nothing is asked");
  assert.equal((await unnamed.view()).accountMissing, "WHATSAPP_BUSINESS_ACCOUNT_ID", "and the cockpit says which setting is missing");
  const unplugged = await build(meta({ success: true }), {});
  assert.equal(await unplugged.app.subscribeWhatsAppAccount(), null);
  assert.equal((await unplugged.view()).accountMissing, null);
  assert.equal(calls.length, 0);
});

test("without the WHATSAPP_* keys the webhook stays closed and nothing is sent", async (t) => {
  const meta = fakeMeta();
  const { app, inject } = await whatsAppApi(t, { config: loadWhatsAppCloudConfig({}), meta });
  assert.equal((await app.inject({ method: "POST", url: "/webhooks/whatsapp", ...signed(webhook("212661000001", "Bonjour")) })).statusCode, 404);
  assert.equal((await app.inject({ method: "GET", url: "/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=&hub.challenge=1" })).statusCode, 403);
  assert.equal((await inject({ method: "POST", url: "/api/whatsapp/send", payload: { to: "0677000000", message: "x" } })).statusCode, 503);
  const status = JSON.parse((await inject({ method: "GET", url: "/api/whatsapp" })).body);
  assert.equal(status.configured, false);
  assert.equal(status.missing.length, 4);
  assert.equal(meta.sent.length, 0);
});

function mediaWebhook(from, type, mediaId, extra = {}, id = `wamid.${mediaId}`) {
  return {
    entry: [{ changes: [{ value: {
      contacts: [{ wa_id: from, profile: { name: "" } }],
      messages: [{ from, id, timestamp: "1762682400", type, [type]: { id: mediaId, ...extra } }]
    } }] }]
  };
}

test("the direction corrects a voice note by writing, drops it with « non », and a late « oui » runs nothing", async (t) => {
  let now = new Date("2026-12-17T09:00:00Z");
  const meta = fakeMeta({ media: {
    "media-v1": { mimeType: "audio/ogg", bytes: Buffer.from("v1") },
    "media-v2": { mimeType: "audio/ogg", bytes: Buffer.from("v2") },
    "media-v3": { mimeType: "audio/ogg", bytes: Buffer.from("v3") }
  } });
  const heard = ["Relance le client du devis 107", "Envoie la facture à Atlas Bois", "Commande du bois chez le fournisseur"];
  const transcriber = { async transcribe() { return heard.shift(); } };
  const { app, inject, director } = await whatsAppApi(t, { meta, transcriber, clock: () => now });
  const say = async (body) => {
    await app.inject({ method: "POST", url: "/webhooks/whatsapp", ...signed(body) });
    await app.whatsApp.idle();
  };

  // Misheard: the direction writes what it meant, and that is what is read.
  await say(mediaWebhook("212661000001", "audio", "media-v1"));
  await say(webhook("212661000001", "Relance le client du devis 170", "wamid.correction"));
  assert.deepEqual(director.chats.map((chat) => chat.message), ["Relance le client du devis 170"]);

  // « non » drops it: nothing reaches the Director.
  await say(mediaWebhook("212661000001", "audio", "media-v2"));
  await say(webhook("212661000001", "Annule", "wamid.non"));
  assert.equal(director.chats.length, 1);
  assert.match(meta.sent.at(-1).text, /je laisse tomber ce vocal\. Rien n'a été fait/);

  // A « oui » two hours later is not taken for that voice note.
  await say(mediaWebhook("212661000001", "audio", "media-v3"));
  now = new Date("2026-12-17T11:30:00Z");
  await say(webhook("212661000001", "oui", "wamid.tard"));
  assert.deepEqual(director.chats.map((chat) => chat.message), ["Relance le client du devis 170", "oui"], "the late « oui » is an ordinary message");

  // The journal keeps what was understood and what the direction wrote instead.
  const journal = JSON.parse((await inject({ method: "GET", url: "/api/audit?type=voice_instruction_corrected" })).body);
  assert.deepEqual(journal.events.map((event) => [event.label, event.metadata.misheard, event.metadata.instruction]), [["Vocal de la direction remplacé par écrit", "Relance le client du devis 107", "Relance le client du devis 170"]]);
});

function fakeTranscriber(words) {
  const heard = [];
  return {
    heard,
    async transcribe(input) {
      heard.push(input);
      return words;
    }
  };
}

test("a voice note from the direction is transcribed and said back, and the Director reads it only after « oui »", async (t) => {
  const meta = fakeMeta({ media: { "media-voice": { mimeType: "audio/ogg", bytes: Buffer.from("OggS-voice") } } });
  const transcriber = fakeTranscriber("J'ai payé 500 DH de transport pour la livraison de Guéliz");
  const { app, inject, director } = await whatsAppApi(t, { meta, transcriber });

  await app.inject({ method: "POST", url: "/webhooks/whatsapp", ...signed(mediaWebhook("212661000001", "audio", "media-voice", { mime_type: "audio/ogg; codecs=opus", voice: true })) });
  await app.whatsApp.idle();

  assert.deepEqual(meta.downloads.map((download) => download.authorization), ["Bearer test-access", "Bearer test-access"], "the file is fetched with the access token");
  assert.equal(transcriber.heard[0].mimeType, "audio/ogg");
  assert.equal(transcriber.heard[0].bytes.toString(), "OggS-voice");
  assert.equal(director.chats.length, 0, "nothing is done before the direction confirms");
  assert.match(meta.sent[0].text, /^J'ai compris : « J'ai payé 500 DH de transport pour la livraison de Guéliz »\n\nRépondez « oui »/);

  await app.inject({ method: "POST", url: "/webhooks/whatsapp", ...signed(webhook("212661000001", "Oui vas-y", "wamid.oui")) });
  await app.whatsApp.idle();
  assert.deepEqual(director.chats.map((chat) => chat.message), ["(Message vocal) J'ai payé 500 DH de transport pour la livraison de Guéliz"]);
  assert.match(meta.sent.at(-1).text, /Bien noté/);
  const listed = JSON.parse((await inject({ method: "GET", url: "/api/whatsapp" })).body);
  const received = listed.messages.find((message) => message.direction === "in" && message.type === "audio");
  assert.deepEqual([received.type, received.transcribed, received.text], ["audio", true, "J'ai payé 500 DH de transport pour la livraison de Guéliz"]);
  // The journal keeps the transcription as the direction validated it.
  const journal = JSON.parse((await inject({ method: "GET", url: "/api/audit?type=voice_instruction_confirmed" })).body);
  assert.deepEqual(journal.events.map((event) => [event.label, event.metadata.heard]), [["Vocal de la direction confirmé", "J'ai payé 500 DH de transport pour la livraison de Guéliz"]]);
});

test("a photo or a document from the direction reaches the Director as if joined in the cockpit", async (t) => {
  const meta = fakeMeta({ media: {
    "media-photo": { mimeType: "image/jpeg", bytes: Buffer.from([0xff, 0xd8, 0xff, 0xe0]) },
    "media-plan": { mimeType: "application/pdf", bytes: Buffer.from("%PDF-1.4") },
    "media-video": { mimeType: "video/mp4", bytes: Buffer.from("video") }
  } });
  const { app, director } = await whatsAppApi(t, { meta });

  await app.inject({ method: "POST", url: "/webhooks/whatsapp", ...signed(mediaWebhook("212661000001", "image", "media-photo", { mime_type: "image/jpeg", caption: "Le lit du BC 171" })) });
  await app.inject({ method: "POST", url: "/webhooks/whatsapp", ...signed(mediaWebhook("212661000001", "document", "media-plan", { mime_type: "application/pdf", filename: "plan-chambre.pdf" })) });
  await app.inject({ method: "POST", url: "/webhooks/whatsapp", ...signed(mediaWebhook("212661000001", "video", "media-video", { mime_type: "video/mp4" })) });
  await app.whatsApp.idle();

  assert.equal(director.chats.length, 2, "a video is not handed to the Director");
  assert.equal(director.chats[0].message, "Le lit du BC 171");
  assert.equal(director.chats[0].photos[0], `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0]).toString("base64")}`);
  assert.deepEqual(director.chats[1].files, [{ name: "plan-chambre.pdf", data: `data:application/pdf;base64,${Buffer.from("%PDF-1.4").toString("base64")}` }]);
  assert.match(meta.sent.at(-1).text, /Je ne lis pas les vidéos/);
});

test("without the OpenAI key a voice note is not guessed at, and the team's voice reports are transcribed", async (t) => {
  const voice = { "media-v1": { mimeType: "audio/ogg", bytes: Buffer.from("v1") } };
  const deaf = await whatsAppApi(t, { meta: fakeMeta({ media: voice }) });
  await deaf.app.inject({ method: "POST", url: "/webhooks/whatsapp", ...signed(mediaWebhook("212661000001", "audio", "media-v1")) });
  await deaf.app.whatsApp.idle();
  assert.equal(deaf.director.chats.length, 0);
  assert.match(deaf.meta.sent[0].text, /la clé OpenAI n'est pas configurée/);

  const transcriber = fakeTranscriber("La découpe est finie, je commence le ponçage");
  const { app, teamBook, meta } = await whatsAppApi(t, { meta: fakeMeta({ media: voice }), transcriber });
  await teamBook.link("production", { name: "Youssef", phone: "0612345678" });
  await app.inject({ method: "POST", url: "/webhooks/whatsapp", ...signed(mediaWebhook("212612345678", "audio", "media-v1")) });
  await app.whatsApp.idle();
  const report = (await teamBook.activity({ agent: "production" })).find((entry) => entry.kind === "compte_rendu");
  assert.match(report.text, /Youssef.*\(vocal\) La découpe est finie/);
  assert.match(meta.sent[0].text, /^Bien reçu, Youssef/);
});

test("the transcriber sends the note to OpenAI with the workshop's vocabulary and gives back its words", async () => {
  const { createOpenAiTranscriber, createOpenAiTranscriberFromEnv } = await import("../src/agent/transcriber.js");
  let request = null;
  const transcriber = createOpenAiTranscriber({
    apiKey: "test-key",
    clientFactory: async () => ({ audio: { transcriptions: { create: async (payload) => {
      request = payload;
      return { text: "  Bonjour, le devis 164 est validé. " };
    } } } })
  });
  assert.equal(await transcriber.transcribe({ bytes: Buffer.from("OggS"), mimeType: "audio/ogg" }), "Bonjour, le devis 164 est validé.");
  // The model OpenAI names for a recording sent whole, since gpt-4o-transcribe
  // stops on 26 February 2027: the same call, nothing but what it takes.
  assert.equal(request.model, "gpt-transcribe");
  assert.deepEqual(Object.keys(request).sort(), ["file", "model", "prompt"]);
  assert.equal(request.file.name, "vocal.ogg");
  assert.match(request.prompt, /H-KIDS/);
  assert.doesNotMatch(request.prompt, /[<>\r\n]/, "gpt-transcribe refuses a request carrying these");
  assert.equal(createOpenAiTranscriberFromEnv({ env: {} }), null, "no key, no transcriber");
});

test("the transcription model is a setting, and what a note consumed is told with the model that heard it", async () => {
  const { DEFAULT_TRANSCRIBE_MODEL, createOpenAiTranscriberFromEnv } = await import("../src/agent/transcriber.js");
  assert.equal(DEFAULT_TRANSCRIBE_MODEL, "gpt-transcribe");
  const models = [];
  const consumed = [];
  const clientFactory = async () => ({ audio: { transcriptions: { create: async (payload) => {
    models.push(payload.model);
    return { text: "La découpe est finie.", languages: [{ code: "fr" }], usage: { type: "duration", seconds: 42 } };
  } } } });
  const note = { bytes: Buffer.from("OggS"), mimeType: "audio/ogg" };
  await createOpenAiTranscriberFromEnv({ env: { OPENAI_API_KEY: "test-key" }, clientFactory, onUsage: (heard) => consumed.push(heard) }).transcribe(note);
  await createOpenAiTranscriberFromEnv({ env: { OPENAI_API_KEY: "test-key", OPENAI_TRANSCRIBE_MODEL: " modele-suivant " }, clientFactory }).transcribe(note);
  assert.deepEqual(models, ["gpt-transcribe", "modele-suivant"]);
  assert.deepEqual(consumed, [{ model: "gpt-transcribe", usage: { type: "duration", seconds: 42 } }]);
});

test("a transcription model OpenAI has retired is said as such, with the setting to change", async (t) => {
  const { createOpenAiTranscriber, TranscriptionError } = await import("../src/agent/transcriber.js");
  const failing = (cause) => createOpenAiTranscriber({ apiKey: "test-key", clientFactory: async () => ({ audio: { transcriptions: { create: async () => { throw cause; } } } }) });
  const refusal = (status, message = "refused") => Object.assign(new Error(message), { status });
  const retired = refusal(404, "404 The model `gpt-4o-transcribe` has been deprecated, learn more here: https://platform.openai.com/docs/deprecations");
  const note = { bytes: Buffer.from("OggS"), mimeType: "audio/ogg" };
  for (const [cause, expected] of [
    [retired, /^OpenAI a retiré le modèle de transcription configuré \(code 404\) : mettez un modèle en service dans OPENAI_TRANSCRIBE_MODEL \(\.env\)\.$/],
    [refusal(404, "404 The model `gpt-transcribe-x` does not exist or you do not have access to it."), /^Le modèle de transcription demandé n'existe pas pour ce compte \(code 404\) : vérifiez OPENAI_TRANSCRIBE_MODEL dans \.env\.$/],
    [refusal(401), /^La clé OpenAI est refusée/],
    [refusal(500), /^Le message vocal n'a pas pu être transcrit\.$/],
    [new Error("socket hang up"), /^Le message vocal n'a pas pu être transcrit\.$/]
  ]) {
    await assert.rejects(failing(cause).transcribe(note), (error) => error instanceof TranscriptionError && error.code === "TRANSCRIPTION_FAILED" && expected.test(error.message));
  }

  // On WhatsApp, the direction reads why its voice note was not heard.
  const meta = fakeMeta({ media: { "media-voice": { mimeType: "audio/ogg", bytes: Buffer.from("OggS-voice") } } });
  const { app, director } = await whatsAppApi(t, { meta, transcriber: failing(retired) });
  await app.inject({ method: "POST", url: "/webhooks/whatsapp", ...signed(mediaWebhook("212661000001", "audio", "media-voice", { mime_type: "audio/ogg; codecs=opus", voice: true })) });
  await app.whatsApp.idle();
  assert.equal(director.chats.length, 0, "nothing is guessed from a note that was not heard");
  assert.match(meta.sent[0].text, /^OpenAI a retiré le modèle de transcription configuré \(code 404\).*OPENAI_TRANSCRIBE_MODEL.*Écrivez-moi le message/);
});

test("when the model gives back the vocabulary instead of the words, the note is heard again without it", async () => {
  const { createOpenAiTranscriber, echoesVocabulary } = await import("../src/agent/transcriber.js");
  const prompts = [];
  const answers = ["H-KIDS, mobilier pour enfants, Marrakech. Devis, bon de commande (BC), facture, acompte, DH, dirhams, lit cabane, CNC, laque, MDF.", "Les agents sont responsables, ils gèrent la commande et le tunnel."];
  const transcriber = createOpenAiTranscriber({
    apiKey: "test-key",
    clientFactory: async () => ({ audio: { transcriptions: { create: async (payload) => {
      prompts.push(payload.prompt ?? null);
      return { text: answers.shift() };
    } } } })
  });
  assert.equal(await transcriber.transcribe({ bytes: Buffer.from("OggS"), mimeType: "audio/ogg" }), "Les agents sont responsables, ils gèrent la commande et le tunnel.");
  assert.equal(prompts.length, 2);
  assert.equal(prompts[1], null, "asked again without the vocabulary");
  assert.equal(echoesVocabulary("J'ai payé 2 500 DH de MDF pour le lit cabane du devis 164"), false, "a real note using the same words is kept");
});
