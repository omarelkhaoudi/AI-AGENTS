import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { HkidsDocumentService, InMemoryRepository } from "../src/index.js";
import { createMemoryWorkshopStore } from "../src/agent/workshop-book.js";
import { loadWhatsAppCloudConfig } from "../src/integrations/whatsapp-cloud.js";
import { createTotpSecret, currentStep, totpCode } from "../src/security/two-factor.js";
import { buildAuthenticatedApi } from "../test-support/api-auth.js";

// The chain the CDC asks to be shown first (section 17) and its acceptance
// tests (section 15), in one run and through the doors a company really uses:
//
//   message WhatsApp → Director → Commercial → devis → validation → commande
//   → production → facturation → suivi client
//
// The direction writes on WhatsApp (signed webhook), validates with the code
// of its authenticator app, the workshop moves the order in the cockpit, and
// the client opens the public link. The agents are the real ones; only the
// model is a stand-in, told which tool to call, and it is told wrong lines on
// purpose: what is issued must come from the quote, not from what it types.
// Invented people and figures only.

const SECRET_APP = "test-secret";
const OWNER = "212661000001";
const START = new Date("2026-12-10T09:00:00.000Z");
const DIRECTOR = "Tu es le Director IA";
const COMMERCIAL = "Tu es l'agent Commercial";
const FINANCE = "Tu es l'agent Administration / Finance.";

function signed(from, body, id) {
  const raw = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [{ changes: [{ field: "messages", value: { contacts: [{ wa_id: from, profile: { name: "" } }], messages: [{ from, id, timestamp: "1765357200", type: "text", text: { body } }] } }] }]
  });
  return { payload: raw, headers: { "content-type": "application/json", "x-hub-signature-256": `sha256=${createHmac("sha256", SECRET_APP).update(raw).digest("hex")}` } };
}

async function company(t) {
  let now = START;
  const clock = () => now;
  const outputDir = await mkdtemp(join(tmpdir(), "recette-chaine-"));
  t.after(() => rm(outputDir, { recursive: true, force: true }));
  const repository = new InMemoryRepository();
  const secret = createTotpSecret();
  await repository.upsertUser({ id: "direction", name: "Direction Exemple", role: "leader", status: "active" });
  await repository.setUserPassword("direction", "hash");
  await repository.updateTwoFactor("direction", { secret, enabledAt: START.toISOString(), recoveryCodeHashes: [] });

  const texts = [];
  const files = [];
  const script = [];
  const api = await buildAuthenticatedApi({
    repository,
    clock,
    documentService: new HkidsDocumentService({ repository, outputDir }),
    workshopStore: createMemoryWorkshopStore({ clock }),
    publicBaseUrl: "https://cockpit.exemple.ma",
    agentClient: { responses: { create: async (payload) => {
      const outputs = payload.input.filter((item) => item.type === "function_call_output");
      const next = script.find((entry) => payload.instructions.includes(entry.who));
      if (next && !outputs.some((item) => item.call_id === next.call.call_id)) {
        return { output: [next.call] };
      }
      if (next) {
        script.splice(script.indexOf(next), 1);
      }
      return { output_text: outputs.at(-1)?.output ?? "Rien à faire.", output: [] };
    } } },
    whatsAppConfig: loadWhatsAppCloudConfig({
      WHATSAPP_ACCESS_TOKEN: "test-access", WHATSAPP_PHONE_NUMBER_ID: "1234567890", WHATSAPP_VERIFY_TOKEN: "test-verify",
      WHATSAPP_APP_SECRET: SECRET_APP, WHATSAPP_OWNER_NUMBERS: "06 61 00 00 01=direction"
    }),
    whatsAppFetch: async (url, init = {}) => {
      if (!url.endsWith("/media")) {
        const body = JSON.parse(init.body);
        if (body.type === "document") {
          files.push(body.document.filename ?? body.document.caption ?? "fichier");
        } else if (body.type === "text") {
          texts.push(body.text.body);
        }
      }
      return { ok: true, status: 200, json: async () => ({ id: `media-${files.length}`, messages: [{ id: `wamid.out.${texts.length + files.length}` }] }) };
    },
    whatsAppTranscriber: null
  });
  t.after(() => api.app.close());

  let sent = 0;
  let calls = 0;
  const post = async (body, id) => {
    const before = texts.length;
    assert.equal((await api.app.inject({ method: "POST", url: "/webhooks/whatsapp", ...signed(OWNER, body, id) })).statusCode, 200);
    await api.app.whatsApp.idle();
    return texts.slice(before).join("\n");
  };
  return {
    api,
    files,
    // The model will make this call when `who` is next asked.
    willCall(who, name, args) {
      calls += 1;
      script.push({ who, call: { type: "function_call", name, call_id: `call-${calls}`, arguments: JSON.stringify(args) } });
    },
    say(body) {
      sent += 1;
      return post(body, `wamid.in.${sent}`);
    },
    // The same message delivered twice by Meta, as after a network incident.
    repeat: (body) => post(body, `wamid.in.${sent}`),
    // « valide » with a fresh code of the authenticator app.
    validate(number = "") {
      now = new Date(now.getTime() + 31_000);
      return this.say(`valide ${number} ${totpCode(secret, currentStep(now))}`.replace(/\s+/g, " "));
    },
    get: (url) => api.inject({ method: "GET", url }),
    anonymous: (url) => api.app.inject({ method: "GET", url }),
    patch: (url, payload) => api.inject({ method: "PATCH", url, payload }),
    post: (url, payload) => api.inject({ method: "POST", url, payload }),
    json: async (url) => (await api.inject({ method: "GET", url })).json()
  };
}

// What the model types into every document: wrong on purpose.
const TYPED = Object.freeze({
  client_nom: "Client Exemple", client_adresse: "1 rue Exemple, Marrakech", objet: "Chambre enfant",
  caracteristiques: [], reference_devis: "", reference_bl: "", reference_facture: "", facture_nature: "", acompte_pourcentage: 0, acompte_montant: 0,
  mode_paiement: "", numero: "", photo: 0, date: "", remplace: false
});
const WRONG_LINES = [{ designation: "Ligne inventée par le modèle", quantite: 7, prix_unitaire: 1, prix_ttc: true }];
const SHEET = { title: "Meuble exemple de test", units: "mm", parts: [
  { ref: "P01", name: "Tablette", length: 600, width: 250, thickness: 18, quantity: 3, material: "Panneau mélaminé", confirmed: true, grain: true, stock: { length: 2440, width: 1220, margin: 10, kerf: 3.2 }, operations: [{ type: "sciage_panneaux", machine: "Scie à panneaux atelier", instructions: "Débiter suivant le calepinage, respecter le décor." }] },
  { ref: "P02", name: "Tasseau", length: 700, width: 35, thickness: 25, quantity: 1, material: "Hêtre fourni pour cette pièce", confirmed: true, rough: { length: 710, width: 40, thickness: 30 }, operations: [{ type: "rabotage", machine: "Raboteuse atelier", instructions: "Rabotage à 25 mm, contrôler au pied à coulisse." }] }
] };

test("from a WhatsApp message to the client's link: quote, validation, order, production, invoices, with nothing typed twice and nothing issued twice", async (t) => {
  const c = await company(t);

  // 1. WhatsApp → Director → Commercial → quote, as a preview only.
  c.willCall(DIRECTOR, "deleguer_a_un_agent", { agent: "commercial", mission: "Devis pour Client Exemple : un lit cabane à 3 000 DH TTC et deux bureaux à 750 DH TTC pièce." });
  c.willCall(COMMERCIAL, "preparer_document", {
    ...TYPED, type: "devis", conditions_paiement: "60/20/20",
    lignes: [{ designation: "Lit cabane 90x190", quantite: 1, prix_unitaire: 3000, prix_ttc: true }, { designation: "Bureau évolutif", quantite: 2, prix_unitaire: 750, prix_ttc: true }]
  });
  const prepared = await c.say("Prépare le devis de Client Exemple : un lit cabane à 3 000 DH et deux bureaux à 750 DH");
  assert.match(prepared, /valide/i, "the direction is told how to validate");
  let issued = (await c.json("/api/documents/register")).documents ?? [];
  assert.equal(issued.length, 0, "a preview issues nothing");

  // 2. Validation with the authenticator's code: the quote is issued, once.
  const quoteDone = await c.validate();
  const quoteNumber = /Devis n° (\d+) généré/.exec(quoteDone)?.[1];
  assert.ok(quoteNumber, quoteDone);
  assert.match(quoteDone, /4[\s  ]?500/, "its exact amount");
  assert.equal(c.files.length >= 2, true, "the preview, then the final PDF, were sent");
  // The same « valide » delivered a second time by Meta changes nothing.
  const sentBefore = c.files.length;
  await c.repeat("ignored: same id");
  assert.equal(c.files.length, sentBefore);

  // 3. The client accepts: the order takes the quote's lines, not the model's.
  c.willCall(DIRECTOR, "deleguer_a_un_agent", { agent: "commercial", mission: `Le client a accepté le devis ${quoteNumber} : bon de commande.` });
  c.willCall(COMMERCIAL, "preparer_document", { ...TYPED, type: "bon_de_commande", conditions_paiement: "50/50", reference_devis: quoteNumber, lignes: WRONG_LINES, client_nom: "Un autre nom" });
  await c.say(`Le client a accepté le devis ${quoteNumber}, fais le bon de commande`);
  const orderDone = await c.validate();
  const orderNumber = /Bon de commande n° (\d+) généré/.exec(orderDone)?.[1];
  assert.ok(orderNumber, orderDone);
  assert.match(orderDone, /Client Exemple/);
  assert.match(orderDone, /4[\s  ]?500/, "the quote's total, transferred without retyping");

  // A second order on the same quote is refused, naming the first.
  c.willCall(DIRECTOR, "deleguer_a_un_agent", { agent: "commercial", mission: `Bon de commande du devis ${quoteNumber}.` });
  c.willCall(COMMERCIAL, "preparer_document", { ...TYPED, type: "bon_de_commande", conditions_paiement: "50/50", reference_devis: quoteNumber, lignes: WRONG_LINES });
  assert.match(await c.say(`Refais un bon de commande pour le devis ${quoteNumber}`), new RegExp(`a déjà son bon de commande, le BC n° ${orderNumber}`));

  // 4. Production: the order is in the workshop book; the Director records a
  //    fact of the workshop and makes the client's link.
  const board = await c.json("/api/workshop");
  const inWorkshop = board.orders.find((entry) => entry.number === orderNumber);
  assert.ok(inWorkshop, "the validated order is in the workshop book");
  assert.equal(inWorkshop.client, "Client Exemple");

  c.willCall(DIRECTOR, "avancer_commande", { numero: orderNumber, etape: "etude_technique", statut: "terminee", responsable: "Chef Atelier Exemple", date_prevue: "", date_reelle: "", note: "" });
  await c.say(`L'étude technique du BC ${orderNumber} est terminée`);
  c.willCall(DIRECTOR, "lien_suivi_client", { numero: orderNumber, action: "creer" });
  const linkAnswer = await c.say(`Crée le lien de suivi du BC ${orderNumber}`);
  const token = /https:\/\/cockpit\.exemple\.ma\/suivi\/([A-Za-z0-9_-]{32})/.exec(linkAnswer)?.[1];
  assert.ok(token, linkAnswer);

  // 5. The client, without signing in: the real progress, nothing internal.
  const early = (await c.anonymous(`/api/public/suivi/${token}`)).json();
  assert.equal(early.order.number, orderNumber);
  assert.equal(early.progress.done, 1);
  assert.equal(early.progress.percent, Math.round(100 / early.progress.total), "computed from the steps really finished");
  assert.equal(JSON.stringify(early).includes("Chef Atelier Exemple"), false, "who is in charge stays inside");

  // 6. Finance: the deposit invoice, a share of the quote computed by the cockpit.
  c.willCall(DIRECTOR, "deleguer_a_un_agent", { agent: "finance", mission: `Facture d'acompte de 60 % sur le devis ${quoteNumber}.` });
  c.willCall(FINANCE, "preparer_document", { ...TYPED, type: "facture", conditions_paiement: "60/20/20", reference_devis: quoteNumber, facture_nature: "acompte", acompte_pourcentage: 60, numero: "1", lignes: WRONG_LINES });
  await c.say(`Facture d'acompte de 60 % sur le devis ${quoteNumber}`);
  assert.match(await c.validate(), /Facture n° 1 généré.*2[\s  ]?700/s);

  // 7. The workshop finishes the order in the cockpit, step by step. What is
  //    made here is sawn and planed, not cut on the CNC machine: the technical
  //    sheet says so, and the route of the order follows it.
  const saved = await c.post(`/api/workshop/${orderNumber}/technical-sheet`, { sheet: SHEET });
  assert.equal(saved.statusCode, 201, saved.body);
  const sheetDecided = await c.post(`/api/workshop/${orderNumber}/technical-sheet/${saved.json().sheet.id}/decision`, { decision: "valider" });
  assert.equal(sheetDecided.statusCode, 200, sheetDecided.body);
  const offRoute = await c.patch(`/api/workshop/${orderNumber}/steps/decoupe_cnc`, { status: "en_cours" });
  assert.equal(offRoute.json().details.code, "WORKSHOP_STEP_NOT_ON_ROUTE");
  const route = (await c.json("/api/workshop")).orders.find((entry) => entry.number === orderNumber).steps.map((step) => step.id);
  assert.equal(route.includes("dessin_cnc") || route.includes("decoupe_cnc"), false);
  //    The quality check is not declared finished: its grid finishes it.
  const undeclared = await c.patch(`/api/workshop/${orderNumber}/steps/controle_qualite`, { status: "terminee" });
  assert.equal(undeclared.json().details.code, "WORKSHOP_QUALITY_NOT_CONFORMING");
  const last = route.at(-1);
  for (const step of route.filter((id) => id !== "controle_qualite" && id !== last)) {
    const moved = await c.patch(`/api/workshop/${orderNumber}/steps/${step}`, { status: "terminee" });
    assert.equal(moved.statusCode, 200, `${step}: ${moved.body}`);
  }
  const grid = (await c.json("/api/workshop")).qualityGrid;
  const control = await c.post(`/api/workshop/${orderNumber}/quality-controls`, { controller: "Contrôleur Exemple", results: grid.points.map((point) => ({ point: point.id, result: "conforme", note: "" })) });
  assert.equal(control.statusCode, 201, control.body);
  assert.equal(control.json().control.verdict, "conforme");
  const delivered = await c.patch(`/api/workshop/${orderNumber}/steps/${last}`, { status: "terminee" });
  assert.equal(delivered.statusCode, 200, delivered.body);

  // 8. The balance invoice: everything sold, less the deposit.
  c.willCall(DIRECTOR, "deleguer_a_un_agent", { agent: "finance", mission: `Facture de solde du devis ${quoteNumber}.` });
  c.willCall(FINANCE, "preparer_document", { ...TYPED, type: "facture", conditions_paiement: "60/20/20", reference_devis: quoteNumber, facture_nature: "solde", numero: "2", lignes: WRONG_LINES });
  await c.say(`Facture de solde du devis ${quoteNumber}`);
  assert.match(await c.validate(), /Facture n° 2 généré.*1[\s  ]?800/s);

  // Asked again, nothing more is invoiced.
  c.willCall(DIRECTOR, "deleguer_a_un_agent", { agent: "finance", mission: `Facture de solde du devis ${quoteNumber}.` });
  c.willCall(FINANCE, "preparer_document", { ...TYPED, type: "facture", conditions_paiement: "60/20/20", reference_devis: quoteNumber, facture_nature: "solde", numero: "3", lignes: WRONG_LINES });
  assert.match(await c.say(`Refais la facture de solde du devis ${quoteNumber}`), /Rien ne reste à facturer/);

  // 9. What the company holds at the end: one quote, one order, two invoices,
  //    each once, and a sale invoiced to the cent.
  issued = (await c.json("/api/documents/register")).documents;
  const count = (type) => issued.filter((entry) => entry.type === type).length;
  assert.deepEqual([count("quote"), count("purchase_order"), count("invoice")], [1, 1, 2], JSON.stringify(issued.map((entry) => [entry.type, entry.number])));
  assert.equal(JSON.stringify(issued).includes("Ligne inventée par le modèle"), false, "nothing the model typed reached a document");
  //    Asked on WhatsApp where the sale stands, the Director reads it from
  //    the documents themselves.
  c.willCall(DIRECTOR, "suivre_dossier", { type: "devis", numero: quoteNumber });
  const dossier = JSON.parse(await c.say(`Où en est la vente du devis ${quoteNumber} ?`));
  assert.equal(dossier.etape, "facturé en totalité");
  assert.match(dossier.montant_de_la_vente, /^4500 DH TTC /);
  assert.equal(dossier.deja_facture, 4500);
  assert.equal(dossier.reste_a_facturer, 0);
  assert.deepEqual(dossier.bons_de_commande.map((entry) => entry.numero), [orderNumber]);
  assert.deepEqual(dossier.factures.map((entry) => entry.total_ttc), [2700, 1800]);
  assert.deepEqual(dossier.anomalies, []);

  // 10. The client's link at the end: finished, with the documents of the sale.
  const end = (await c.anonymous(`/api/public/suivi/${token}`)).json();
  assert.equal(end.progress.percent, 100);
  assert.equal(end.finished, true);
  assert.ok(end.documents.some((entry) => entry.label === `Devis n° ${quoteNumber}`));
  assert.ok(end.documents.some((entry) => entry.label === `Bon de commande n° ${orderNumber}`));
  const pdf = await c.anonymous(`/api/public/suivi/${token}/documents/quote/${quoteNumber}`);
  assert.equal(pdf.rawPayload.subarray(0, 5).toString(), "%PDF-");
});
