import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { HkidsDocumentService, InMemoryRepository } from "../src/index.js";
import { SPECIALIST_IDS } from "../src/agent/agent-team.js";
import { createMemoryTeamBook } from "../src/agent/team-book.js";
import { createMemoryWhatsAppInbox } from "../src/agent/whatsapp-inbox.js";
import { createMemoryWorkshopStore, createWorkshop } from "../src/agent/workshop-book.js";
import { loadWhatsAppCloudConfig } from "../src/integrations/whatsapp-cloud.js";
import { buildAuthenticatedApi } from "../test-support/api-auth.js";
import { delayRiskFacts, workingDaysUntil } from "../src/agent/delay-risks.js";
import { createMemoryImprovementBook } from "../src/agent/improvement-book.js";

// The risks of a delay, told before the day (cahier des charges WhatsApp, P2
// « anticipation des retards »): in Amélioration and the day's brief, never
// on anyone's WhatsApp, lifted by themselves once gone. Invented people,
// numbers and figures only. 09/11/2026 is a Monday.

const TODAY = "2026-11-09";
const step = (id, label, status, plannedDate = null) => ({ id, label, status, plannedDate, late: Boolean(plannedDate && status !== "terminee" && plannedDate < TODAY) });
const anOrder = (number, steps) => ({ number, client: "Client Exemple", finished: false, steps });

test("working days, and the four risks: a step coming unready, material too late, a task not taken, no room left", () => {
  assert.equal(workingDaysUntil(TODAY, "2026-11-10"), 1);
  assert.equal(workingDaysUntil("2026-11-07", "2026-11-09"), 1, "Sunday is not worked");
  assert.equal(workingDaysUntil(TODAY, TODAY), 0);

  const orders = [
    anOrder("171", [step("approvisionnement", "Approvisionnement", "en_cours", "2026-11-12"), step("assemblage", "Assemblage", "a_faire", "2026-11-11"), step("livraison_installation", "Livraison et installation", "a_faire", "2026-11-30")]),
    anOrder("172", [step("approvisionnement", "Approvisionnement", "a_faire", "2026-11-13"), step("assemblage", "Assemblage", "a_faire", "2026-11-25")]),
    anOrder("173", [step("assemblage", "Assemblage", "terminee"), step("livraison_installation", "Livraison et installation", "a_faire", "2026-11-20")]),
    { ...anOrder("174", [step("assemblage", "Assemblage", "a_faire", "2026-11-10")]), finished: true }
  ];
  const purchases = [
    { number: 5, supplier: "Bois du Sud", orderNumber: "172", open: true, status: "validee", expectedDay: "2026-11-18", awaited: [{ name: "Panneau" }], late: false },
    { number: 6, supplier: "Quincaillerie", orderNumber: "171", open: true, status: "a_valider", expectedDay: null, awaited: [], late: false },
    { number: 7, supplier: "Autre", orderNumber: "173", open: false, status: "recue", expectedDay: "2026-11-30", awaited: [], late: false }
  ];
  const schedule = { orders: [
    { number: "173", promised: "2026-11-20", end: "2026-11-19", verdict: "tenable" },
    { number: "171", promised: "2026-11-30", end: "2026-11-20", verdict: "tenable" }
  ] };
  const anomalies = [
    { number: 40, fact: "Confirmer la couleur avec le client", orderNumber: "171", source: "instruction", task: { status: "envoyee", dueDate: "2026-11-10", person: "Karim", agent: "commercial" } },
    { number: 41, fact: "Vérifier les vis", orderNumber: "171", source: "instruction", task: { status: "acceptee", dueDate: "2026-11-10", person: "Samir" } },
    { number: 42, fact: "Plus tard", orderNumber: "171", source: "instruction", task: { status: "envoyee", dueDate: "2026-11-20", person: "Nadia" } }
  ];
  const facts = delayRiskFacts({ orders, schedule, purchases, anomalies, today: TODAY });
  const keys = facts.map((fact) => fact.key).sort();
  assert.deepEqual(keys, [
    "anticipation:171:etape:assemblage",
    "anticipation:171:matiere:6",
    "anticipation:171:tache:40",
    "anticipation:172:matiere:5",
    "anticipation:173:marge"
  ]);
  const said = (key) => facts.find((fact) => fact.key === key).fact;
  assert.match(said("anticipation:171:etape:assemblage"), /l'étape « Assemblage » est prévue le 11\/11\/2026 \(dans 2 jours ouvrables\), mais l'étape « Approvisionnement » n'est pas terminée/);
  assert.match(said("anticipation:172:matiere:5"), /attendue le 18\/11\/2026, après l'étape « Approvisionnement » prévue le 13\/11\/2026/);
  assert.match(said("anticipation:171:matiere:6"), /attend encore votre validation/);
  assert.match(said("anticipation:171:tache:40"), /Karim ne l'a pas encore acceptée/);
  assert.match(said("anticipation:173:marge"), /un jour ouvrable de marge/);
  assert.ok(facts.every((fact) => fact.source === "anticipation" && fact.kind === "risque_retard" && fact.severity === "moyenne"));
  assert.equal(facts.find((fact) => fact.key === "anticipation:171:matiere:6").owner, "purchasing");
});

test("a risk is an alert of Amélioration that follows what is true, and is lifted once gone", async () => {
  const book = createMemoryImprovementBook({ clock: () => new Date(`${TODAY}T10:00:00Z`) });
  const fact = { source: "anticipation", kind: "risque_retard", severity: "moyenne", owner: "production", orderNumber: "171", client: "Client Exemple", key: "anticipation:171:marge", fact: "BC n° 171 : un jour ouvrable de marge." };
  const [found] = await book.sync([], { anticipation: [fact] });
  assert.equal(found.source, "anticipation");
  await book.sync([], { anticipation: [{ ...fact, fact: "BC n° 171 : aucun jour de marge." }] });
  let open = (await book.state()).anomalies.find((anomaly) => anomaly.key === fact.key);
  assert.equal(open.fact, "BC n° 171 : aucun jour de marge.");
  await book.sync([], { anticipation: [] });
  open = (await book.state()).anomalies.find((anomaly) => anomaly.key === fact.key);
  assert.equal(open.status, "levee");
  assert.ok(open.journal.some((line) => /Le risque n'est plus là/.test(line.text)));
});
const clock = () => new Date("2026-11-09T10:00:00Z");
const ENV = Object.freeze({
  WHATSAPP_ACCESS_TOKEN: "test-access",
  WHATSAPP_PHONE_NUMBER_ID: "1234567890",
  WHATSAPP_VERIFY_TOKEN: "test-verify",
  WHATSAPP_APP_SECRET: "test-secret",
  WHATSAPP_OWNER_NUMBERS: "06 61 00 00 01"
});
const LEAD = "212670000004";

async function tempDir(t) {
  const dir = await mkdtemp(join(tmpdir(), "hkids-lead-alerts-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

const client = { name: "Client Exemple", address: "Marrakech" };
const quote = {
  documentType: "quote", documentNumber: "170", date: "02/11/2026", object: "Lit cabane", client,
  items: [{ designation: "Lit cabane 90x190", unit: "U", quantity: 1, unitPriceHt: 3750, amountHt: 3750 }],
  totals: { totalHt: 3750, tva: 750, totalTtc: 4500 },
  payment: { method: "virement bancaire", termsRule: "hkids-60-20-20-2026" }
};
// Each order accepts its own quote (one order per quote): BC 171 on devis 170, BC 172 on devis 171…
const quoteOf = (number) => String(Number(number) - 1);
const order = (number) => ({ ...quote, documentType: "purchase_order", documentNumber: number, date: "03/11/2026", payment: { termsRule: "hkids-po-50-50" }, specifications: ["Bois clair"], quoteReference: quoteOf(number) });
const issueOrder = (number) => [{ ...quote, documentNumber: quoteOf(number) }, order(number)];

function fakeMeta({ refuse = null } = {}) {
  const sent = [];
  const fetchImpl = async (_url, init = {}) => {
    const body = JSON.parse(init.body);
    sent.push({ to: body.to, text: body.text.body });
    if (refuse && body.to === refuse) {
      return { ok: false, status: 400, json: async () => ({ error: { code: 131047, message: "Re-engagement message" } }) };
    }
    return { ok: true, status: 200, json: async () => ({ messages: [{ id: `wamid.out.${sent.length}` }] }) };
  };
  return { sent, fetchImpl };
}

async function setUp(t, { meta = fakeMeta() } = {}) {
  const documents = new HkidsDocumentService({ repository: new InMemoryRepository(), outputDir: await tempDir(t) });
  for (const input of ["171", "172"].flatMap(issueOrder)) {
    const preview = await documents.preview(input);
    await documents.generate({ ...input, previewToken: preview.previewToken, userConfirmation: true });
  }
  const workshopStore = createMemoryWorkshopStore({ clock });
  const workshop = createWorkshop({ store: workshopStore, documentService: documents, clock });
  await workshop.setTeam("171", { lead: "Samir", leadPhone: "06 70 00 00 04" });
  await workshop.setTeam("172", { lead: "Youssef" });
  const teamBook = createMemoryTeamBook({ clock, agents: SPECIALIST_IDS });
  const { app, inject } = await buildAuthenticatedApi({
    repository: new InMemoryRepository(),
    documentService: documents,
    workshopStore,
    teamBook,
    directorAgent: { isConfigured: () => true, chat: async () => ({ conversationId: "c1", reply: "ok", messages: [], documents: [], agentRuns: [] }) },
    whatsAppConfig: loadWhatsAppCloudConfig(ENV),
    whatsAppStore: createMemoryWhatsAppInbox({ clock }),
    whatsAppFetch: meta.fetchImpl,
    whatsAppTranscriber: null,
    clock
  });
  t.after(() => app.close());
  return { app, inject, workshop, meta, teamBook };
}

test("in the cockpit, a step coming unready is a risk in Amélioration and the brief, told to nobody on WhatsApp", async (t) => {
  const { inject, workshop, meta } = await setUp(t);
  await workshop.advance("171", "assemblage", { plannedDate: "11/11/2026" });
  assert.equal((await inject({ method: "GET", url: "/api/workshop" })).statusCode, 200);
  const risks = () => inject({ method: "GET", url: "/api/improvement" }).then((response) => response.json().anomalies.filter((anomaly) => anomaly.source === "anticipation" && anomaly.status !== "levee"));
  const [risk] = await risks();
  assert.equal(risk.key, "anticipation:171:etape:assemblage");
  assert.match(risk.fact, /^BC n° 171 \(Client Exemple\) : l'étape « Assemblage » est prévue le 11\/11\/2026/);
  assert.equal(meta.sent.filter((message) => message.to === LEAD).length, 0, "the chef de charge is not written to for a risk");
  assert.ok(!meta.sent.some((message) => message.text.includes("Assemblage » est prévue le 11/11")), "nobody is");
  const brief = JSON.stringify((await inject({ method: "GET", url: "/api/director/brief" })).json());
  assert.match(brief, /Risque de retard/);
  // The step put back to later: the risk is gone.
  await workshop.advance("171", "assemblage", { plannedDate: "25/11/2026" });
  await inject({ method: "GET", url: "/api/workshop" });
  assert.deepEqual(await risks(), []);
});
