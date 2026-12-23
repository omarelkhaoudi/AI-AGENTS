import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HkidsDocumentService, InMemoryRepository } from "../src/index.js";
import { createMemoryCashBook } from "../src/agent/cash-book.js";
import { DEFAULT_REPORT_OPTIONS, createMemoryReportBook, composeReport, reportPeriod, reportRecipients } from "../src/agent/periodic-reports.js";
import { createMemoryWhatsAppInbox } from "../src/agent/whatsapp-inbox.js";
import { loadWhatsAppCloudConfig } from "../src/integrations/whatsapp-cloud.js";
import { buildAuthenticatedApi, createAuthenticatedUser } from "../test-support/api-auth.js";

// The day's summary the direction shapes (cahier des charges WhatsApp,
// section 13: « résumé quotidien personnalisable »): its parts, its hour, its
// form, and which of the direction's numbers get it; and its « WhatsApp et
// équipe » part. Invented clients, people and amounts. 23/11/2026 is a Monday.

const MONDAY = new Date("2026-11-23T09:00:00Z");
const OWNERS = ["212661000001", "212661000002"];
const ENV = Object.freeze({
  WHATSAPP_ACCESS_TOKEN: "test-access",
  WHATSAPP_PHONE_NUMBER_ID: "1234567890",
  WHATSAPP_VERIFY_TOKEN: "test-verify",
  WHATSAPP_APP_SECRET: "test-secret",
  WHATSAPP_OWNER_NUMBERS: "06 61 00 00 01, 06 61 00 00 02"
});
async function api(t, { at = MONDAY, whatsApp = true } = {}) {
  const dir = await mkdtemp(join(tmpdir(), "rapports-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const clock = () => at;
  const repository = new InMemoryRepository();
  const cashBook = createMemoryCashBook({ clock, expenseThreshold: 1_000_000 });
  await cashBook.record({ kind: "entree", category: "acompte_client", amount: 3000, day: "2026-11-21", party: "Client Exemple" });
  const sent = [];
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body);
    sent.push({ to: body.to, text: body.text.body });
    return { ok: true, status: 200, json: async () => ({ messages: [{ id: `wamid.out.${sent.length}` }] }) };
  };
  const { app, inject } = await buildAuthenticatedApi({
    repository, clock, cashBook,
    documentService: new HkidsDocumentService({ repository, outputDir: dir }),
    ...(whatsApp ? { whatsAppConfig: loadWhatsAppCloudConfig(ENV), whatsAppStore: createMemoryWhatsAppInbox({ clock }), whatsAppFetch: fetchImpl, whatsAppTranscriber: null } : {})
  });
  t.after(() => app.close());
  return { app, inject, sent, repository };
}

const WHATSAPP = { drafts: 2, waiting: 3, urgent: 1, readings: [{ name: "Mme Kettani", label: "accord", dossier: "Devis 254" }], held: 1, agents: [{ label: "Commercial", count: 4 }], timeSaved: 3.5, confirmed: false };

test("the options are checked, and the report keeps only the parts chosen, complete or short", async () => {
  const book = createMemoryReportBook({ clock: () => MONDAY });
  assert.deepEqual((await book.state()).options, DEFAULT_REPORT_OPTIONS);
  await assert.rejects(book.setOptions({ sections: ["meteo"] }), { code: "REPORT_SECTION_UNKNOWN" });
  await assert.rejects(book.setOptions({ sections: [] }), { code: "REPORT_SECTIONS_EMPTY" });
  await assert.rejects(book.setOptions({ hour: 22 }), { code: "REPORT_HOUR_INVALID" });
  await assert.rejects(book.setOptions({ form: "poeme" }), { code: "REPORT_FORM_UNKNOWN" });
  await assert.rejects(book.setOptions({ recipients: ["212600000099"] }, { ownerNumbers: OWNERS }), { code: "REPORT_RECIPIENTS_INVALID" });
  const set = await book.setOptions({ sections: ["whatsapp", "caisse"], hour: 18, recipients: [OWNERS[1]] }, { ownerNumbers: OWNERS });
  assert.deepEqual(set.options, { sections: ["caisse", "whatsapp"], hour: 18, form: "complet", recipients: [OWNERS[1]] });
  assert.deepEqual(reportRecipients(set.options, OWNERS), [OWNERS[1]]);
  assert.deepEqual(reportRecipients({ recipients: "tous" }, OWNERS), OWNERS);
  assert.deepEqual(reportRecipients({ recipients: "cockpit" }, OWNERS), []);

  const period = reportPeriod("jour", MONDAY);
  const whole = composeReport("jour", period, { whatsapp: WHATSAPP }, { today: MONDAY });
  assert.deepEqual(whole.sections.map((section) => section.title), ["Ventes", "Caisse", "Atelier", "À traiter", "WhatsApp et équipe"]);
  const part = whole.sections.at(-1).lines;
  assert.ok(part.includes("Messages à valider dans « Validations » : 2"));
  assert.ok(part.includes("Contacts sans réponse sur WhatsApp : 3, dont 1 depuis plus de 24 h"));
  assert.ok(part.includes("Mme Kettani : accord (Devis 254), à confirmer"));
  assert.ok(part.some((line) => /^Tâches retenues .* : 1/.test(line)));
  assert.ok(part.includes("Actions des agents : Commercial 4"));
  assert.ok(part.some((line) => /3,5 h, hypothèses à confirmer/.test(line)));

  const chosen = composeReport("jour", period, { whatsapp: WHATSAPP }, { today: MONDAY, options: set.options });
  assert.deepEqual(chosen.sections.map((section) => section.title), ["Caisse", "WhatsApp et équipe"]);
  assert.doesNotMatch(chosen.text, /\*Ventes\*/);

  const short = composeReport("jour", period, { whatsapp: WHATSAPP }, { today: MONDAY, options: { ...DEFAULT_REPORT_OPTIONS, form: "court" } });
  assert.equal(short.form, "court");
  assert.deepEqual(short.sections.map((section) => section.title), ["L'essentiel"]);
  assert.ok(short.sections[0].lines.length <= 10);
  assert.ok(short.sections[0].lines.includes("Messages à valider dans « Validations » : 2"));
  assert.ok(!short.sections[0].lines.some((line) => /^Actions des agents|^Temps économisé|^Aucun/.test(line)), short.sections[0].lines.join(" | "));
  const calm = composeReport("jour", period, { whatsapp: { drafts: 0, waiting: 0, urgent: 0, readings: [], held: 0, agents: [], timeSaved: 0 } }, { today: MONDAY, options: { ...DEFAULT_REPORT_OPTIONS, sections: ["whatsapp"], form: "court" } });
  assert.deepEqual(calm.sections[0].lines, ["Rien ne presse : aucun retard, aucune alerte, rien à valider."]);
});

test("the report leaves at the hour chosen, to the numbers chosen, or stays in the cockpit", async (t) => {
  const { app, inject, sent } = await api(t);
  const listed = (await inject({ method: "GET", url: "/api/reports" })).json();
  assert.deepEqual(listed.owners.map((owner) => owner.label), ["numéro finissant par 0001", "numéro finissant par 0002"]);
  assert.ok(listed.sections.whatsapp);
  // 10 h in Casablanca: a report set for 18 h waits.
  const later = await inject({ method: "PUT", url: "/api/reports", payload: { options: { hour: 18, recipients: [OWNERS[1]], form: "court" } } });
  assert.equal(later.statusCode, 200, later.body);
  assert.deepEqual(await app.sweepReports(), []);
  assert.equal((await inject({ method: "PUT", url: "/api/reports", payload: { options: { hour: 7 } } })).statusCode, 400);
  assert.equal((await inject({ method: "PUT", url: "/api/reports", payload: { options: { recipients: ["212600000099"] } } })).statusCode, 400);
  await inject({ method: "PUT", url: "/api/reports", payload: { options: { hour: 9 } } });
  assert.deepEqual(await app.sweepReports(), ["jour:2026-11-21:2026-11-22", "semaine:2026-11-16:2026-11-22"]);
  assert.deepEqual(sent.map((message) => message.to), [OWNERS[1], OWNERS[1]], "the second number only");
  assert.match(sent[0].text, /\*L'essentiel\*/);
  assert.match(sent[0].text, /CA encaissé : 3.000 DH/);
});

test("kept in the cockpit only: composed, kept, and sent to nobody", async (t) => {
  const { app, inject, sent } = await api(t);
  await inject({ method: "PUT", url: "/api/reports", payload: { options: { recipients: "cockpit" } } });
  assert.deepEqual(await app.sweepReports(), ["jour:2026-11-21:2026-11-22", "semaine:2026-11-16:2026-11-22"]);
  assert.equal(sent.length, 0);
  const listed = (await inject({ method: "GET", url: "/api/reports" })).json();
  assert.deepEqual(listed.reports.map((report) => report.sentBy), ["cockpit", "cockpit"]);
  assert.ok(listed.reports[0].sections.some((section) => section.title === "WhatsApp et équipe"));
});
