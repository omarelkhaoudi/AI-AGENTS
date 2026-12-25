import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { HkidsDocumentService, InMemoryRepository } from "../src/index.js";
import { decisionWord, withoutCode } from "../src/agent/whatsapp-gateway.js";
import { createDirectorAgent } from "../src/agent/director-agent.js";
import { createMemoryConversationStore } from "../src/agent/conversation-store.js";
import { applyCompanySettings } from "../src/company/company-profile.js";
import { createTotpSecret, currentStep, totpCode } from "../src/security/two-factor.js";
import { loadWhatsAppCloudConfig } from "../src/integrations/whatsapp-cloud.js";
import { buildAuthenticatedApi } from "../test-support/api-auth.js";

// CDC section 4: the ERP is driven from WhatsApp. A document the Director
// prepared comes as a PDF marked as a preview, is generated when the direction
// answers « valide », and the generated PDF is sent back. Nothing is generated
// without that word. Invented client and figures only.

const ENV = Object.freeze({
  WHATSAPP_ACCESS_TOKEN: "test-access",
  WHATSAPP_PHONE_NUMBER_ID: "1234567890",
  WHATSAPP_VERIFY_TOKEN: "test-verify",
  WHATSAPP_APP_SECRET: "test-secret",
  WHATSAPP_OWNER_NUMBERS: "06 61 00 00 01=hiba"
});
const OWNER = "212661000001";
const NOW = new Date("2026-11-14T10:00:00.000Z");
const clock = () => NOW;
// The direction's account linked to OWNER, with its authenticator app.
async function directionAccount() {
  const repository = new InMemoryRepository();
  const secret = createTotpSecret();
  await repository.upsertUser({ id: "hiba", name: "Hiba", role: "leader", status: "active" });
  await repository.setUserPassword("hiba", "hash");
  await repository.updateTwoFactor("hiba", { secret, enabledAt: NOW.toISOString() });
  return { repository, code: (offset = 0) => totpCode(secret, currentStep(NOW) + offset) };
}
const QUOTE = {
  documentType: "quote", documentNumber: "172", date: "14/11/2026", object: "Lit cabane", client: { name: "Client Exemple", address: "Marrakech" },
  items: [{ designation: "Lit cabane 90x190", unit: "U", quantity: 1, unitPriceHt: 2500, amountHt: 2500 }],
  totals: { totalHt: 2500, tva: 500, totalTtc: 3000 },
  payment: { method: "virement bancaire", termsRule: "hkids-60-20-20-2026" }
};

function inbound(body, id) {
  return { object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { contacts: [{ wa_id: OWNER, profile: { name: "" } }], messages: [{ from: OWNER, id, timestamp: "1763114400", type: "text", text: { body } }] } }] }] };
}
function signed(body) {
  const raw = JSON.stringify(body);
  return { payload: raw, headers: { "content-type": "application/json", "x-hub-signature-256": `sha256=${createHmac("sha256", ENV.WHATSAPP_APP_SECRET).update(raw).digest("hex")}` } };
}

// Meta's Graph API: texts, uploads and documents, as these tests need them.
function fakeMeta() {
  const texts = [];
  const files = [];
  const uploads = new Map();
  const fetchImpl = async (url, init = {}) => {
    if (url.endsWith("/media")) {
      const file = init.body.get("file");
      const id = `media-${uploads.size + 1}`;
      uploads.set(id, { name: file.name, bytes: Buffer.from(await file.arrayBuffer()) });
      return { ok: true, status: 200, json: async () => ({ id }) };
    }
    const body = JSON.parse(init.body);
    if (body.type === "document") {
      files.push({ to: body.to, filename: body.document.filename, caption: body.document.caption ?? "", bytes: uploads.get(body.document.id).bytes });
    } else {
      texts.push(body.text.body);
    }
    return { ok: true, status: 200, json: async () => ({ messages: [{ id: `wamid.out.${texts.length + files.length}` }] }) };
  };
  return { texts, files, fetchImpl };
}

test("the direction's words on what waits are told from messages for the Director", () => {
  assert.deepEqual(decisionWord("Je valide le devis 172"), { action: "valider", number: "172", code: null });
  assert.deepEqual(decisionWord("oui, validé !"), { action: "valider", number: null, code: null });
  assert.deepEqual(decisionWord("annule"), { action: "annuler", number: null, code: null });
  assert.deepEqual(decisionWord("ok envoie le message"), { action: "envoyer", number: null, code: null });
  // The code of the authenticator app, after the number or alone.
  assert.deepEqual(decisionWord("valide 172 482913"), { action: "valider", number: "172", code: "482913" });
  assert.deepEqual(decisionWord("valide le devis 172, 482 913"), { action: "valider", number: "172", code: null }, "a code typed in two parts is not one");
  assert.deepEqual(decisionWord("valide 482913"), { action: "valider", number: null, code: "482913" });
  assert.deepEqual(decisionWord("annule 172 482913"), { action: "annuler", number: "172", code: null }, "cancelling needs no code");
  assert.equal(withoutCode("valide 172 482913"), "valide 172 ••••••");
  assert.equal(withoutCode("bonjour 482913"), "bonjour 482913");
  assert.equal(withoutCode("valide 172 K7QM-4XPA"), "valide 172 ••••-••••");
  assert.equal(withoutCode("le BC 2026-0001 est prêt"), "le BC 2026-0001 est prêt");
  for (const said of ["valide le planning de demain", "envoie-moi le devis 170", "annule la commande de Mme Salma", "bonjour"]) {
    assert.equal(decisionWord(said), null, said);
  }
});

test("a quote prepared on WhatsApp comes as a preview PDF and is generated on « valide »", async (t) => {
  const outputDir = await mkdtemp(join(tmpdir(), "hkids-whatsapp-docs-"));
  t.after(() => rm(outputDir, { recursive: true, force: true }));
  const documents = new HkidsDocumentService({ repository: new InMemoryRepository(), outputDir });
  const meta = fakeMeta();
  const chats = [];
  const { repository, code } = await directionAccount();
  const { app } = await buildAuthenticatedApi({
    repository,
    clock,
    documentService: documents,
    directorAgent: {
      isConfigured: () => true,
      chat: async (request) => {
        chats.push(request);
        return { conversationId: "c1", reply: "Le Commercial a préparé le devis n° 172.", messages: [], documents: [{ input: QUOTE, preview: await documents.preview(QUOTE), preparedBy: "commercial", replaces: false }], agentRuns: [], foundDocuments: [], exports: [{ name: "2026-11-14_devis.xlsx", title: "Devis de novembre", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", data: Buffer.from("xlsx").toString("base64") }] };
      }
    },
    whatsAppConfig: loadWhatsAppCloudConfig(ENV),
    whatsAppFetch: meta.fetchImpl,
    whatsAppTranscriber: null
  });
  t.after(() => app.close());
  const post = async (body, id) => {
    assert.equal((await app.inject({ method: "POST", url: "/webhooks/whatsapp", ...signed(inbound(body, id)) })).statusCode, 200);
    await app.whatsApp.idle();
  };

  await post("Fais un devis pour Client Exemple, un lit cabane à 3000 DH", "wamid.in.1");
  assert.equal(chats[0].channel, "whatsapp", "the Director knows it answers on WhatsApp");
  assert.match(meta.texts[0], /Devis n° 172 préparé : l'aperçu PDF suit\. Répondez « valide »/);
  assert.equal(meta.files.length, 2, "the preview, then the Excel file of the answer");
  assert.equal(meta.files[0].filename, "APERCU_Devis-n-172.pdf");
  assert.match(meta.files[0].caption, /Aperçu à valider — Devis n° 172 — Client Exemple — 3 000 DH TTC/);
  assert.equal(meta.files[0].bytes.subarray(0, 5).toString("latin1"), "%PDF-");
  assert.equal(meta.files[1].filename, "2026-11-14_devis.xlsx");
  assert.equal(await documents.readIssued("quote", "172"), null, "nothing is generated before the direction's word");

  await post("valide", "wamid.in.2");
  assert.match(meta.texts.at(-1), /ajoutez le code à 6 chiffres de votre application d'authentification : « valide 172 123456 »/);
  assert.equal(await documents.readIssued("quote", "172"), null, "the number alone does not validate");

  await post(`valide ${code()}`, "wamid.in.2b");
  assert.equal(chats.length, 1, "the word is a decision, not a message for the Director");
  assert.match(meta.texts.at(-1), /Devis n° 172 généré pour Client Exemple : 3 000 DH TTC\./);
  assert.match(meta.files.at(-1).filename, /^devis_HKIDS_172_/);
  assert.ok((await documents.readIssued("quote", "172")), "the quote is issued under its number");
  const issued = (await repository.listAuditEvents({})).filter((event) => event.type === "document_issued");
  assert.deepEqual(issued.map((event) => [event.actorUserId, event.resourceId, event.metadata.recipient, event.metadata.amount, event.metadata.channel, event.metadata.result]), [["hiba", "Devis n° 172", "Client Exemple", "3 000,00 DH TTC", "whatsapp", "emis"]]);

  await post(`valide ${code(1)}`, "wamid.in.3");
  assert.equal(chats.length, 2, "with nothing waiting, « valide » goes to the Director like any message");
});

test("« annule » drops what waits, and nothing is generated", async (t) => {
  const outputDir = await mkdtemp(join(tmpdir(), "hkids-whatsapp-docs-"));
  t.after(() => rm(outputDir, { recursive: true, force: true }));
  const documents = new HkidsDocumentService({ repository: new InMemoryRepository(), outputDir });
  const meta = fakeMeta();
  const { repository, code } = await directionAccount();
  const { app } = await buildAuthenticatedApi({
    repository,
    clock,
    documentService: documents,
    directorAgent: { isConfigured: () => true, chat: async () => ({ conversationId: "c1", reply: "Devis prêt.", messages: [{ agent: "commercial", recipient: "Client Exemple", kind: "relance_devis", phone: "212600000009", message: "Bonjour Madame, votre devis est prêt." }], documents: [{ input: QUOTE, preview: await documents.preview(QUOTE), replaces: false }], agentRuns: [] }) },
    whatsAppConfig: loadWhatsAppCloudConfig(ENV),
    whatsAppFetch: meta.fetchImpl,
    whatsAppTranscriber: null
  });
  t.after(() => app.close());
  const post = async (body, id) => {
    await app.inject({ method: "POST", url: "/webhooks/whatsapp", ...signed(inbound(body, id)) });
    await app.whatsApp.idle();
  };

  await post("Un devis pour Client Exemple", "wamid.in.1");
  assert.match(meta.texts[0], /Message préparé pour Client Exemple \(212600000009\)/);
  assert.match(meta.texts[0], /Répondez « envoie » suivi du code à 6 chiffres de votre application d'authentification pour l'envoyer/);
  // The number alone does not send a message to a client.
  await post("envoie", "wamid.in.2a");
  assert.match(meta.texts.at(-1), /Pour envoyer, ajoutez le code à 6 chiffres de votre application d'authentification : « envoie 123456 ». Rien n'a été envoyé./);
  assert.equal(meta.texts.includes("Bonjour Madame, votre devis est prêt."), false);
  await post("envoie 000000", "wamid.in.2b");
  assert.match(meta.texts.at(-1), /Code refusé .* « envoie 123456 » .* Rien n'a été envoyé./);
  assert.equal(meta.texts.includes("Bonjour Madame, votre devis est prêt."), false, "what waits stays waiting");
  await post(`envoie ${code()}`, "wamid.in.2");
  assert.equal(meta.texts.at(-2), "Bonjour Madame, votre devis est prêt.", "the message leaves for the client");
  assert.equal(meta.texts.at(-1), "Message envoyé à Client Exemple.");
  await post("annule", "wamid.in.3");
  assert.match(meta.texts.at(-1), /Abandonné : Devis n° 172\. Rien n'a été généré ni envoyé\./);
  assert.equal(await documents.readIssued("quote", "172"), null);
});

test("a quote refused for an incomplete company sheet says what is missing, and still waits", async (t) => {
  const outputDir = await mkdtemp(join(tmpdir(), "hkids-whatsapp-docs-"));
  t.after(() => rm(outputDir, { recursive: true, force: true }));
  const documents = new HkidsDocumentService({ repository: new InMemoryRepository(), outputDir });
  const meta = fakeMeta();
  const remembered = [];
  const { repository, code } = await directionAccount();
  const { app } = await buildAuthenticatedApi({
    repository,
    clock,
    documentService: documents,
    directorAgent: {
      isConfigured: () => true,
      remember: async (exchange) => { remembered.push(exchange); },
      chat: async () => ({ conversationId: "c1", reply: "Devis prêt.", messages: [], documents: [{ input: QUOTE, preview: await documents.preview(QUOTE), replaces: false }], agentRuns: [] })
    },
    whatsAppConfig: loadWhatsAppCloudConfig(ENV),
    whatsAppFetch: meta.fetchImpl,
    whatsAppTranscriber: null
  });
  t.after(() => app.close());
  const post = async (body, id) => {
    await app.inject({ method: "POST", url: "/webhooks/whatsapp", ...signed(inbound(body, id)) });
    await app.whatsApp.idle();
  };
  t.after(() => applyCompanySettings({ fields: {} }));
  applyCompanySettings({ fields: { addressLines: [] } });

  await post("Un devis pour Client Exemple", "wamid.in.1");
  assert.match(meta.texts.at(-1), /Avant de valider, complétez la fiche de l'entreprise .* il manque adresse\./);
  await post(`valide ${code()}`, "wamid.in.2");
  assert.match(meta.texts.at(-1), /Devis n° 172 non généré : la fiche de l'entreprise est incomplète \(adresse\)/);
  assert.deepEqual([remembered.length, remembered[0].conversationId, remembered[0].userId], [1, "c1", `whatsapp:${OWNER}`]);
  assert.equal(remembered[0].said.includes(code()), false, "the code is never kept");

  applyCompanySettings({ fields: {} });
  await post(`valide ${code(1)}`, "wamid.in.3");
  assert.match(meta.texts.at(-1), /Devis n° 172 généré/, "the same quote is validated once the sheet is complete");
  assert.ok(await documents.readIssued("quote", "172"));
});

test("the Director keeps in its conversation what the cockpit answered itself", async () => {
  const conversationStore = createMemoryConversationStore();
  await conversationStore.save("c1", { userId: "whatsapp:1", items: [{ role: "user", content: "Un devis" }, { role: "assistant", content: "Devis n° 172 préparé." }], photos: [], fileCount: 0 });
  const agent = createDirectorAgent({ apiKey: "test", conversationStore, clock });
  const exchange = { conversationId: "c1", said: "annule", answer: "Abandonné : Devis n° 172." };
  assert.equal(await agent.remember({ ...exchange, userId: "whatsapp:2" }), false, "nobody writes in another's conversation");
  assert.equal(await agent.remember({ ...exchange, userId: "whatsapp:1" }), true);
  assert.deepEqual((await conversationStore.get("c1")).items.slice(-2), [{ role: "user", content: "annule" }, { role: "assistant", content: "Abandonné : Devis n° 172." }]);
});
