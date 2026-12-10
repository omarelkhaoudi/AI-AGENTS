import assert from "node:assert/strict";
import test from "node:test";
import { InMemoryRepository } from "../src/index.js";
import { createMemoryClientBook } from "../src/agent/client-book.js";
import { runClientTool } from "../src/agent/client-tools.js";
import { dataProcessingNotice } from "../src/agent/data-processing.js";
import { createMemoryPrivacyBook, processingRegister } from "../src/agent/privacy-book.js";
import { applyCompanySettings } from "../src/company/company-profile.js";
import { buildAuthenticatedApi } from "../test-support/api-auth.js";

// Personal data (loi 09-08) and the audit journal read by the direction.
// Every person, number and address below is invented for the test.

const NOW = new Date("2026-12-10T09:00:00Z");
const clock = () => NOW;

test("a person's request is written when it comes and closed with what was done", async () => {
  const privacy = createMemoryPrivacyBook({ clock });
  await assert.rejects(privacy.record({ person: "", kind: "acces" }), { code: "PRIVACY_PERSON_MISSING" });
  await assert.rejects(privacy.record({ person: "Mme Exemple", kind: "curiosite" }), { code: "PRIVACY_KIND_UNKNOWN" });
  await assert.rejects(privacy.record({ person: "Mme Exemple", kind: "acces", receivedDate: "11/12/2026" }), { code: "PRIVACY_DATE_FUTURE" });

  const first = await privacy.record({ person: "Mme Exemple", contact: "0661000009", kind: "acces", channel: "WhatsApp", client: "c-001", receivedDate: "01/12/2026", by: "hiba" });
  assert.deepEqual([first.number, first.status, first.client, first.receivedDay], [1, "ouverte", "C-001", "2026-12-01"]);
  await privacy.record({ person: "M. Autre", kind: "suppression" });

  await assert.rejects(privacy.close(1, { outcome: "" }), { code: "PRIVACY_OUTCOME_MISSING" });
  await assert.rejects(privacy.close(9, { outcome: "fait" }), { code: "PRIVACY_REQUEST_NOT_FOUND" });
  let list = await privacy.requests();
  assert.deepEqual(list.map((request) => [request.number, request.daysOpen]), [[2, 0], [1, 9]], "what waits, with its age");

  const closed = await privacy.close("n° 1", { outcome: "Fichier de ses données remis le 10/12 par e-mail.", by: "hiba" });
  assert.deepEqual([closed.status, closed.closed.day, closed.closed.by], ["traitee", "2026-12-10", "hiba"]);
  await assert.rejects(privacy.close(1, { outcome: "encore" }), { code: "PRIVACY_REQUEST_CLOSED" });
  assert.equal((await privacy.close(2, { outcome: "Facture émise : la loi impose de la garder.", refused: true })).status, "refusee");
  list = await privacy.requests();
  assert.deepEqual(list.map((request) => request.daysOpen), [null, null]);
});

test("the register of the processing says what this cockpit really does, and what is not set", () => {
  const off = processingRegister(dataProcessingNotice({ aiConfigured: false, model: "", whatsAppConfigured: false, emailConfigured: false, socialConfigured: false, retentionDays: null }), { company: { name: "Atelier Exemple", addressLines: ["1 rue Exemple"], city: "Fès", email: "contact@exemple.ma" } });
  assert.deepEqual(off.controller, { name: "Atelier Exemple", address: "1 rue Exemple, Fès", contact: "contact@exemple.ma", cndpNumber: null, hostingCountry: null });
  assert.equal(off.missing.length, 3, "CNDP number, hosting country and retention are said missing, never filled in");
  assert.equal(off.ai, null);
  const active = (register) => Object.fromEntries(register.processings.map((entry) => [entry.id, entry.active]));
  assert.deepEqual(active(off), { clients: true, whatsapp: false, reseaux: false, email: false, salaries: true, candidats: true, comptes: true });
  assert.ok(off.processings.every((entry) => !entry.recipients.some((name) => /OpenAI/.test(name))), "no AI connected: it receives nothing");

  const on = processingRegister(dataProcessingNotice({ aiConfigured: true, model: "modele-exemple", whatsAppConfigured: true, emailConfigured: true, socialConfigured: false, retentionDays: 90 }), { company: { name: "Atelier Exemple" }, cndpNumber: "D-EX-000/2026", hostingCountry: "Maroc" });
  assert.deepEqual(on.missing, []);
  assert.deepEqual(active(on), { clients: true, whatsapp: true, reseaux: true, email: true, salaries: true, candidats: true, comptes: true });
  assert.match(on.processings.find((entry) => entry.id === "whatsapp").retention, /90 jours après le dernier message/);
  assert.ok(on.processings.find((entry) => entry.id === "clients").recipients.some((name) => /OpenAI/.test(name)));
  assert.ok(!on.processings.find((entry) => entry.id === "salaries").recipients.some((name) => /OpenAI/.test(name)));
  assert.match(on.limits, /ne remplace pas l'avis d'un juriste/);
});

test("what a person said of prospecting is kept with how they said it, and wiped with the sheet", async () => {
  const clients = createMemoryClientBook({ clock });
  const client = await clients.add({ name: "Mme Exemple", phone: "0661000009" });
  assert.equal(client.marketingConsent, undefined, "nobody asked: nothing is supposed");
  await assert.rejects(clients.setConsent("C-001", { consent: "peut-etre", source: "x" }), { code: "CLIENT_CONSENT_UNKNOWN" });
  await assert.rejects(clients.setConsent("C-001", { consent: "refuse", source: "" }), { code: "CLIENT_CONSENT_SOURCE_MISSING" });
  const refused = await clients.setConsent("C-001", { consent: "refuse", source: "par WhatsApp le 10/12", by: "hiba" });
  assert.deepEqual([refused.marketingConsent.value, refused.marketingConsent.source, refused.marketingConsent.by], ["refuse", "par WhatsApp le 10/12", "hiba"]);
  assert.match(refused.history.at(-1).text, /Prospection : refuse toute prospection \(par WhatsApp le 10\/12\)/);

  // The agents read it, and write it only on what the person said.
  const context = { books: { clients }, documentService: { listIssued: async () => [] } };
  const call = (args) => ({ action: "", fiche: "", nom: "", telephone: "", email: "", adresse: "", ville: "", ice: "", source: "", vendeur: "", statut: "", note: "", ...args });
  const listed = await runClientTool("clients", { recherche: "Exemple", fiche: "" }, context, "commercial");
  assert.match(JSON.stringify(listed), /REFUSE TOUTE PROSPECTION/);
  const accepted = await runClientTool("fiche_client", call({ action: "prospection_acceptee", fiche: "C-001", note: "au showroom" }), context, "commercial");
  assert.equal(accepted.ok, true, JSON.stringify(accepted));
  assert.equal((await clients.get("C-001")).marketingConsent.value, "accepte");
  const unsaid = await runClientTool("fiche_client", call({ action: "prospection_refusee", fiche: "C-001" }), context, "commercial");
  assert.equal(unsaid.ok, false);

  assert.equal((await clients.remove("C-001", { reason: "demande de la personne" })).marketingConsent, null);
});

test("the direction reads the register, follows the requests and takes out one person's data; others do not", async (t) => {
  t.after(() => applyCompanySettings({ fields: {} }));
  const repository = new InMemoryRepository();
  const clientBook = createMemoryClientBook({ clock });
  await clientBook.add({ name: "Mme Exemple", phone: "0661000009", email: "exemple@exemple.ma", city: "Fès" });
  const shared = { repository, clock, clientBook, privacyBook: createMemoryPrivacyBook({ clock }) };
  const { app, inject } = await buildAuthenticatedApi(shared);
  t.after(() => app.close());
  const operator = await buildAuthenticatedApi({ ...shared, role: "operator", userId: "operateur" });
  t.after(() => operator.app.close());

  // Everyone reads the register; the requests name persons: direction only.
  const seen = JSON.parse((await operator.inject({ method: "GET", url: "/api/privacy" })).body);
  assert.deepEqual([seen.canDecide, seen.requests, seen.register.processings.length], [false, null, 7]);
  assert.match(seen.mention, /^Loi 09-08 : /);
  assert.equal((await operator.inject({ method: "POST", url: "/api/privacy/requests", payload: { person: "Mme Exemple", kind: "acces" } })).statusCode, 403);
  assert.equal((await operator.inject({ method: "GET", url: "/api/clients/C-001/personal-data" })).statusCode, 403);
  assert.equal((await operator.inject({ method: "GET", url: "/api/audit" })).statusCode, 403);

  assert.equal((await inject({ method: "POST", url: "/api/privacy/requests", payload: { person: "Mme Exemple", kind: "inconnue" } })).statusCode, 400);
  const recorded = await inject({ method: "POST", url: "/api/privacy/requests", payload: { person: "Mme Exemple", kind: "acces", channel: "e-mail", client: "C-001", detail: "Veut lire ce que nous avons sur elle." } });
  assert.equal(recorded.statusCode, 201, recorded.body);

  assert.equal((await inject({ method: "POST", url: "/api/clients/C-001/consent", payload: { consent: "refuse", source: "par e-mail le 10/12" } })).statusCode, 200);
  assert.equal((await inject({ method: "POST", url: "/api/clients/C-001/consent", payload: { consent: "refuse" } })).statusCode, 400);

  const taken = await inject({ method: "GET", url: "/api/clients/C-001/personal-data" });
  assert.equal(taken.statusCode, 200, taken.body);
  assert.match(taken.headers["content-disposition"], /donnees-personnelles-C-001\.json/);
  const data = JSON.parse(taken.body);
  assert.deepEqual([data.fiche.nom, data.fiche.telephone, data.fiche.email, data.fiche.ville], ["Mme Exemple", "212661000009", "exemple@exemple.ma", "Fès"]);
  assert.deepEqual([data.prospection.reponse, data.prospection.comment], ["refuse toute prospection", "par e-mail le 10/12"]);
  assert.deepEqual(data.demandes.map((entry) => [entry.numero, entry.etat]), [[1, "à traiter"]]);
  assert.match(data.nonInclus, /messages WhatsApp/);
  assert.equal((await inject({ method: "GET", url: "/api/clients/C-099/personal-data" })).statusCode, 404);

  assert.equal((await inject({ method: "POST", url: "/api/privacy/requests/1/close", payload: { outcome: "" } })).statusCode, 400);
  const closed = await inject({ method: "POST", url: "/api/privacy/requests/1/close", payload: { outcome: "Fichier remis par e-mail le 10/12." } });
  assert.equal(JSON.parse(closed.body).request.status, "traitee");
  const after = JSON.parse((await inject({ method: "GET", url: "/api/privacy" })).body);
  assert.deepEqual(after.requests.map((request) => [request.number, request.statusLabel]), [[1, "traitée"]]);

  // The journal: what was done, who did it, newest first; never what a
  // request said.
  const journal = JSON.parse((await inject({ method: "GET", url: "/api/audit" })).body);
  const types = journal.events.map((event) => event.type);
  for (const type of ["privacy_request_recorded", "personal_data_exported", "privacy_request_closed", "authorization_denied"]) {
    assert.ok(types.includes(type), type);
  }
  assert.ok(types.indexOf("privacy_request_closed") < types.indexOf("privacy_request_recorded"), "newest first");
  assert.equal(journal.events.find((event) => event.type === "personal_data_exported").label, "Données d'une personne extraites");
  assert.equal(JSON.stringify(journal).includes("Veut lire"), false);
  assert.ok(journal.events.filter((event) => event.type === "authorization_denied").some((event) => event.actor === "operateur" && event.resource === "audit journal"));

  const only = JSON.parse((await inject({ method: "GET", url: "/api/audit?type=personal_data_exported" })).body);
  assert.deepEqual(only.events.map((event) => [event.type, event.resource]), [["personal_data_exported", "client 1"]]);
  assert.equal(JSON.parse((await inject({ method: "GET", url: "/api/audit?from=2027-01-01" })).body).total, 0);
  assert.equal((await inject({ method: "GET", url: "/api/audit?type=inconnu" })).statusCode, 400);
  assert.equal((await inject({ method: "GET", url: "/api/audit?from=hier" })).statusCode, 400);
  assert.equal(JSON.parse((await inject({ method: "GET", url: "/api/audit?limit=1" })).body).events.length, 1);
});
