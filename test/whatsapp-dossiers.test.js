import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { InMemoryRepository } from "../src/index.js";
import { createMemoryClientBook } from "../src/agent/client-book.js";
import { createMemoryWhatsAppInbox } from "../src/agent/whatsapp-inbox.js";
import { createWhatsAppDossiers, dossiersNamed, withDossiers } from "../src/agent/whatsapp-dossiers.js";
import { HkidsDocumentService } from "../src/documents/document-service.js";
import { loadWhatsAppCloudConfig } from "../src/integrations/whatsapp-cloud.js";
import { routeRight } from "../src/security/rights.js";
import { buildAuthenticatedApi } from "../test-support/api-auth.js";

// Each WhatsApp exchange is linked to the document it is about (cahier des
// charges WhatsApp, sections 2 and 10), sure or to confirm. Invented people.
const ALAMI = "212661000007";
const STRANGER = "212677000099";

test("the documents a message names are read in French, from « devis 172 » to « bon de livraison n° 12 »", () => {
  assert.deepEqual(dossiersNamed("Où en est la commande 165 ? Et le devis n° 172, la facture numéro 41."), [
    { type: "purchase_order", number: "165" }, { type: "quote", number: "172" }, { type: "invoice", number: "41" }
  ]);
  assert.deepEqual(dossiersNamed("BC165, bon de livraison 012, avoir 7 et reçu 33"), [
    { type: "purchase_order", number: "165" }, { type: "delivery_note", number: "12" }, { type: "payment_receipt", number: "33" }
  ]);
  assert.deepEqual(dossiersNamed("Une commande de 3 lits, livraison 2 jours"), [], "one digit is no document");
  assert.deepEqual(dossiersNamed("Mon numéro 0661000007"), []);
});

test("a link is sure when the client names their own document, to confirm otherwise, and a decision holds for the number", async () => {
  let now = new Date("2026-12-20T09:00:00Z");
  const issued = [
    { type: "quote", number: "172", client: "Mme Alami" },
    { type: "purchase_order", number: "165", client: "Mme Alami" },
    { type: "quote", number: "200", client: "M. Bennani" }
  ];
  const dossiers = createWhatsAppDossiers({
    clock: () => now,
    issued: async () => issued,
    orders: async () => [{ number: 165, client: "MME ALAMI", finished: false }, { number: 150, client: "Mme Alami", finished: true }],
    clientOf: async (number) => (number === ALAMI ? { name: "Alami", phone: ALAMI } : null)
  });
  const inbox = withDossiers(createMemoryWhatsAppInbox({ clock: () => now }), dossiers);
  const say = async (number, text, sender = "contact") => {
    now = new Date(now.getTime() + 60_000);
    const line = await inbox.receive({ metaId: `wamid.${now.getTime()}`, number, sender, text });
    return (await dossiers.of([line.id]))[line.id];
  };

  const own = await say(ALAMI, "Bonjour, où en est la commande 165 ?");
  assert.deepEqual([own.dossier.label, own.status], ["BC 165", "sur"], "the civility does not matter");
  assert.deepEqual([(await say(ALAMI, "Merci !")).dossier?.label, (await say(ALAMI, "Merci !")).status], ["BC 165", "sur"], "a message naming nothing follows the exchange");

  const other = await say(ALAMI, "Et le devis 200 ?");
  assert.deepEqual([other.dossier.label, other.status], ["Devis 200", "a_confirmer"]);
  assert.match(other.reason, /M\. Bennani/);
  const after = await say(ALAMI, "Je confirme");
  assert.deepEqual([after.dossier.label, after.status], ["Devis 200", "a_confirmer"]);

  const decided = await dossiers.decide(other.id, { action: "confirmer", by: "Hiba" });
  assert.equal(decided.changed, 2, "the messages waiting for the same document follow the decision");
  assert.deepEqual(Object.values(await dossiers.of([other.id, after.id])).map((link) => link.status), ["confirme", "confirme"]);
  assert.equal((await say(ALAMI, "Le devis 200 est bon")).status, "sur", "confirmed once for this number");

  const unknown = await say(STRANGER, "Bonjour, je voudrais le devis 172");
  assert.deepEqual([unknown.dossier.label, unknown.status], ["Devis 172", "a_confirmer"], "a number without a sheet does not open a client's file");
  assert.equal((await say(STRANGER, "et la facture 999")).dossier.label, "Devis 172", "a number no document has is not a link");
  await assert.rejects(dossiers.decide(unknown.id, { action: "changer", dossier: "devis 999" }), { code: "WHATSAPP_LINK_UNKNOWN" });
  const changed = await dossiers.decide(unknown.id, { action: "changer", dossier: "BC 165", by: "Hiba" });
  assert.deepEqual([changed.link.dossier.label, changed.link.status, changed.changed], ["BC 165", "confirme", 2]);

  const team = await say("212661000050", "Le BC 165 est découpé", "equipe");
  assert.equal(team.status, "sur", "the team naming a document is sure");
  const sent = await inbox.sent({ number: STRANGER, text: "Votre devis 172 est prêt", by: "director" });
  assert.equal((await dossiers.of([sent.id]))[sent.id].status, "sur", "what the company wrote is sure");

  // Two days later, a client with one order in progress: most likely that one.
  now = new Date(now.getTime() + 49 * 3600 * 1000);
  const guessed = await say(ALAMI, "Bonjour, des nouvelles ?");
  assert.deepEqual([guessed.dossier.label, guessed.status, guessed.reason], ["BC 165", "a_confirmer", "seule commande en cours de ce client"]);
  await dossiers.decide(guessed.id, { action: "detacher", by: "Hiba" });
  assert.equal((await dossiers.list({ dossiers: [{ type: "purchase_order", number: "165" }] })).some((link) => link.id === guessed.id), false, "detached, it leaves the order's exchanges");
  assert.equal((await say(ALAMI, "Allô ?")).dossier?.label, "BC 165", "a detached message is not followed, the order is guessed again");
  await assert.rejects(dossiers.decide("inconnu", { action: "confirmer" }), { code: "WHATSAPP_LINK_NOT_FOUND" });
  await assert.rejects(dossiers.decide(guessed.id, { action: "oublier" }), { code: "WHATSAPP_LINK_ACTION" });

  assert.deepEqual((await dossiers.list({ numbers: [ALAMI] })).map((link) => link.excerpt).slice(0, 2), ["Allô ?", "Bonjour, des nouvelles ?"], "newest first");
  assert.ok(await inbox.purgeBefore(new Date(now.getTime() - 3600 * 1000).toISOString()) > 0);
  assert.equal((await dossiers.list()).length, 2, "the retention removes the links with the messages");
});

test("the cockpit shows which sheet and which document each WhatsApp message is about, and the direction confirms it", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "hkids-wa-dossiers-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const repository = new InMemoryRepository();
  const documents = new HkidsDocumentService({ repository, outputDir: dir });
  const input = {
    documentType: "quote", documentNumber: "172", date: "02/12/2026", object: "Lit cabane", client: { name: "Mme Alami", address: "Marrakech" },
    items: [{ designation: "Lit cabane", unit: "U", quantity: 1, unitPriceHt: 2500, amountHt: 2500 }],
    totals: { totalHt: 2500, tva: 500, totalTtc: 3000 },
    payment: { method: "virement bancaire", termsRule: "hkids-60-20-20-2026" }
  };
  const preview = await documents.preview(input);
  await documents.generate({ ...input, previewToken: preview.previewToken, userConfirmation: true });
  const clientBook = createMemoryClientBook({ clock: () => new Date("2026-12-20T09:00:00Z") });
  await clientBook.add({ name: "Mme Alami", phone: "0661000007" });
  const SECRET = "test-secret";
  const { app, inject } = await buildAuthenticatedApi({
    repository,
    documentService: documents,
    clientBook,
    clock: () => new Date("2026-12-20T10:00:00Z"),
    whatsAppConfig: loadWhatsAppCloudConfig({ WHATSAPP_ACCESS_TOKEN: "a", WHATSAPP_PHONE_NUMBER_ID: "1", WHATSAPP_VERIFY_TOKEN: "v", WHATSAPP_APP_SECRET: SECRET, WHATSAPP_OWNER_NUMBERS: "0661000001" }),
    whatsAppFetch: async () => ({ ok: true, status: 200, json: async () => ({ messages: [{ id: "out" }] }) }),
    whatsAppTranscriber: null
  });
  t.after(() => app.close());
  let count = 0;
  const post = async (from, text) => {
    count += 1;
    const raw = JSON.stringify({ object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { contacts: [{ wa_id: from, profile: { name: "" } }], messages: [{ from, id: `wamid.${count}`, timestamp: "1766224800", type: "text", text: { body: text } }] } }] }] });
    await app.inject({ method: "POST", url: "/webhooks/whatsapp", payload: raw, headers: { "content-type": "application/json", "x-hub-signature-256": `sha256=${createHmac("sha256", SECRET).update(raw).digest("hex")}` } });
    await app.whatsApp.idle();
  };
  await post(ALAMI, "Bonjour, où en est mon devis 172 ?");
  await post(STRANGER, "Envoyez-moi le devis 172 svp");

  const view = (await inject({ method: "GET", url: "/api/whatsapp" })).json();
  const mine = view.messages.find((message) => message.number === ALAMI);
  const theirs = view.messages.find((message) => message.number === STRANGER);
  assert.deepEqual([view.links[mine.id].dossier.label, view.links[mine.id].status], ["Devis 172", "sur"]);
  assert.deepEqual(view.contacts[ALAMI], { kind: "client", reference: "C-001", name: "Mme Alami" });
  assert.equal(view.links[theirs.id].status, "a_confirmer");

  const waiting = (await inject({ method: "GET", url: "/api/whatsapp/links?status=a_confirmer" })).json();
  assert.deepEqual(waiting.links.map((link) => link.id), [theirs.id]);
  assert.equal((await inject({ method: "POST", url: `/api/whatsapp/links/${theirs.id}`, payload: { action: "changer", dossier: "devis 999" } })).statusCode, 400);
  const confirmed = await inject({ method: "POST", url: `/api/whatsapp/links/${theirs.id}`, payload: { action: "confirmer" } });
  assert.equal(confirmed.statusCode, 200);
  assert.equal(confirmed.json().link.status, "confirme");
  const event = (await repository.listAuditEvents({})).find((entry) => entry.type === "whatsapp_link_changed");
  assert.deepEqual([event.metadata.action, event.metadata.after], ["confirmer", "Devis 172"]);

  assert.deepEqual((await inject({ method: "GET", url: "/api/whatsapp/links?dossiers=quote:172" })).json().links.map((link) => link.number).sort(), [ALAMI, STRANGER].sort());
  assert.deepEqual((await inject({ method: "GET", url: "/api/whatsapp/links?client=C-001" })).json().links.map((link) => link.number), [ALAMI]);
  assert.equal((await inject({ method: "GET", url: "/api/whatsapp/links?client=C-404" })).statusCode, 404);
  assert.deepEqual([routeRight("GET", "/api/whatsapp/links"), routeRight("POST", "/api/whatsapp/links/x")], [{ module: "whatsapp", action: "consulter" }, { module: "whatsapp", action: "modifier" }], "the links are read as the conversations: the direction's unless the owner opens them");
});

test("a client's photo, document or voice note is kept with the exchange, opened in the cockpit, and what is not kept says why", async (t) => {
  const SECRET = "test-secret";
  const media = {
    "media-photo": { mime: "image/jpeg", bytes: Buffer.from("une photo") },
    "media-plan": { mime: "application/pdf", bytes: Buffer.from("%PDF-1.4 plan") },
    "media-gros": { mime: "application/pdf", bytes: Buffer.alloc(11 * 1024 * 1024, 1) },
    "media-exe": { mime: "application/x-msdownload", bytes: Buffer.from("MZ") }
  };
  const repository = new InMemoryRepository();
  const clientBook = createMemoryClientBook({ clock: () => new Date("2026-12-21T09:00:00Z") });
  await clientBook.add({ name: "Mme Alami", phone: "0661000007" });
  const { app, inject } = await buildAuthenticatedApi({
    repository,
    clientBook,
    clock: () => new Date("2026-12-21T10:00:00Z"),
    whatsAppConfig: loadWhatsAppCloudConfig({ WHATSAPP_ACCESS_TOKEN: "a", WHATSAPP_PHONE_NUMBER_ID: "1", WHATSAPP_VERIFY_TOKEN: "v", WHATSAPP_APP_SECRET: SECRET, WHATSAPP_OWNER_NUMBERS: "0661000001" }),
    whatsAppFetch: async (url, init = {}) => {
      if (init.body) {
        return { ok: true, status: 200, json: async () => ({ messages: [{ id: "out" }] }) };
      }
      const file = /lookaside\.example\/(.+)$/.exec(url)?.[1];
      if (file) {
        return { ok: true, status: 200, arrayBuffer: async () => media[file].bytes };
      }
      const id = /\/(media-[\w-]+)$/.exec(url)?.[1];
      return media[id]
        ? { ok: true, status: 200, json: async () => ({ url: `https://lookaside.example/${id}`, mime_type: media[id].mime, file_size: media[id].bytes.length }) }
        : { ok: false, status: 404, json: async () => ({ error: { code: 100 } }) };
    },
    whatsAppTranscriber: null
  });
  t.after(() => app.close());
  let count = 0;
  const post = async (from, type, content) => {
    count += 1;
    const raw = JSON.stringify({ object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { contacts: [{ wa_id: from, profile: { name: "" } }], messages: [{ from, id: `wamid.p${count}`, timestamp: "1766311200", type, [type]: content }] } }] }] });
    await app.inject({ method: "POST", url: "/webhooks/whatsapp", payload: raw, headers: { "content-type": "application/json", "x-hub-signature-256": `sha256=${createHmac("sha256", SECRET).update(raw).digest("hex")}` } });
    await app.whatsApp.idle();
  };
  await post(ALAMI, "image", { id: "media-photo", mime_type: "image/jpeg", caption: "Le mur de la chambre, pour le devis 172" });
  await post(ALAMI, "document", { id: "media-plan", mime_type: "application/pdf", filename: "plan chambre.pdf" });
  await post(ALAMI, "document", { id: "media-gros", mime_type: "application/pdf", filename: "scan.pdf" });
  await post(STRANGER, "document", { id: "media-exe", mime_type: "application/x-msdownload", filename: "facture.exe" });
  await post("212661000001", "image", { id: "media-photo", mime_type: "image/jpeg" });

  const view = (await inject({ method: "GET", url: "/api/whatsapp" })).json();
  const pieceOf = (predicate) => view.links[view.messages.find(predicate).id]?.piece;
  const photo = pieceOf((message) => message.number === ALAMI && message.type === "image");
  assert.deepEqual([photo.name, photo.mimeType, photo.size, photo.kind], ["photo.jpg", "image/jpeg", 9, "image"]);
  const plan = pieceOf((message) => message.number === ALAMI && message.id === view.messages.filter((entry) => entry.number === ALAMI && entry.type === "document").at(-1).id);
  assert.equal(plan.name, "plan chambre.pdf", "the client's name for the file is kept");
  const heavy = pieceOf((message) => message.number === ALAMI && message.type === "document" && view.links[message.id]?.piece?.error);
  assert.match(heavy.error, /dépasse 10 Mo/);
  assert.match(pieceOf((message) => message.number === STRANGER).error, /^type non pris en charge \(application\/x-msdownload\)/);
  assert.equal(pieceOf((message) => message.number === "212661000001"), undefined, "the direction's photos go to Le Gérant, as before, not here");

  const opened = await inject({ method: "GET", url: `/api/whatsapp/pieces/${photo.id}` });
  assert.equal(opened.statusCode, 200);
  assert.equal(opened.headers["content-type"], "image/jpeg");
  assert.equal(opened.headers["x-content-type-options"], "nosniff");
  assert.equal(opened.rawPayload.toString(), "une photo");
  assert.equal((await inject({ method: "GET", url: "/api/whatsapp/pieces/inconnu.jpg" })).statusCode, 404);
  assert.deepEqual(routeRight("GET", `/api/whatsapp/pieces/${photo.id}`), { module: "whatsapp", action: "consulter" }, "read as the conversations are");
});

test("the retention removes a piece's file with its link", async () => {
  const pieces = (await import("../src/agent/receipt-store.js")).createMemoryReceiptStore();
  let now = new Date("2026-01-01T10:00:00Z");
  const dossiers = createWhatsAppDossiers({ clock: () => now, pieces });
  const inbox = withDossiers(createMemoryWhatsAppInbox({ clock: () => now }), dossiers);
  const line = await inbox.receive({ metaId: "wamid.old", number: ALAMI, sender: "contact", type: "image", text: "" });
  await pieces.put("old.jpg", Buffer.from("x"));
  await dossiers.attach(line.id, { id: "old.jpg", name: "photo.jpg", mimeType: "image/jpeg", size: 1, kind: "image" });
  assert.equal((await dossiers.pieceOf("old.jpg")).link.id, line.id);
  now = new Date("2026-06-01T10:00:00Z");
  await inbox.purgeBefore("2026-03-01T00:00:00.000Z");
  assert.equal(await pieces.get("old.jpg"), null);
  assert.equal(await dossiers.pieceOf("old.jpg"), null);
});
