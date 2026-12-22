import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { HkidsDocumentService, InMemoryRepository, buildApi } from "../src/index.js";
import { createMemoryCashBook } from "../src/agent/cash-book.js";
import { BRIEF_LISTED, BRIEF_PRIORITIES, activityModule, briefMoney, composeDayBrief } from "../src/agent/day-brief.js";
import { createMemoryFollowUpBook } from "../src/agent/sales-book.js";
import { createSecurityConfig } from "../src/security/security-config.js";
import { generatePortalKeys, signPortalTicket } from "../src/security/portal-token.js";
import { createMemoryRightsBook } from "../src/security/rights.js";
import { buildAuthenticatedApi } from "../test-support/api-auth.js";

// The day's brief of the briefing (cahier des charges de refonte, section 7):
// what to do first, the decisions waiting, the delays, the alerts, the
// figures, the recommendations and the work done, composed from the books a
// person may read. Invented people, clients and figures only.

const TODAY = new Date("2026-12-15T10:00:00Z");
const plain = (text) => String(text).replaceAll(" ", " ");
const step = (id, label, fields = {}) => ({ id, label, status: "a_faire", plannedDate: null, late: false, note: "", ...fields });
const order = (number, client, fields = {}) => ({ number: String(number), client, finished: false, status: "en cours", remaining: null, remainingToPay: null, cnc: [], steps: [], ...fields });

function books() {
  return {
    approvals: [{ id: "a1", requestedAction: "Émettre un document au-delà du seuil de remise", reason: "Devis n° 257 pour M. Mehdi Bennis.\nRemise de 15 %.", requestingAgent: "commercial", risk: "medium" }],
    held: [{ number: 3, agent: "finance", tool: "fixer_budget", mission: "Fixer le budget publicité de décembre à 4 000 DH", status: "en_attente" }],
    orders: [
      order(121, "M. Rachid El Fassi", { remainingToPay: 12000, steps: [step("assemblage", "Assemblage", { status: "en_cours", plannedDate: "2026-12-11", late: true }), step("livraison_installation", "Livraison et installation", { plannedDate: "2026-12-18" })] }),
      order(118, "Crèche Les Lutins", { status: "bloquée", remainingToPay: 30000, steps: [step("decoupe_cnc", "Découpe CNC", { status: "bloquee", note: "panneaux non livrés" }), step("livraison_installation", "Livraison et installation", { plannedDate: "2026-12-10", late: true })], cnc: [{ id: "f1", name: "lit-cabane.dxf", status: "a_valider", obsolete: false }, { id: "f0", name: "ancien.dxf", status: "a_valider", obsolete: true }] }),
      order(122, "Mme Salma Idrissi", { status: "à lancer", steps: [step("etude_technique", "Étude technique")] }),
      order(110, "École Atlas", { finished: true, status: "livrée et installée", remaining: 18500, remainingToPay: 18500, steps: [step("livraison_installation", "Livraison et installation", { status: "terminee" })] })
    ],
    schedule: { configured: true, orders: [{ number: "121", client: "M. Rachid El Fassi", verdict: "intenable", promised: "2026-12-18", end: "2026-12-23", lateBy: 3, extra: false }, { number: "118", client: "Crèche Les Lutins", verdict: "intenable", promised: "2026-12-10", end: "2026-12-22", lateBy: 8, extra: false }] },
    entries: [
      { day: "2026-12-01", at: "2026-12-01T08:00:00Z", kind: "entree", amount: 120000, category: "solde_depart", method: "virement" },
      { day: "2026-12-15", at: "2026-12-15T09:00:00Z", kind: "entree", amount: 6900, category: "acompte_client", method: "especes" },
      { day: "2026-12-15", at: "2026-12-15T09:30:00Z", kind: "sortie", amount: 28100.5, category: "matiere", method: "virement" }
    ],
    pending: { threshold: 2000, missingReceipt: [{}, {}], awaitingApproval: [{}] },
    pipeline: [
      { number: "251", client: "Garderie Soleil", totalTtc: 42000, status: "ouvert", level: 2, daysSilent: 12 },
      { number: "254", client: "M. Karim Tazi", totalTtc: 9800, status: "ouvert", level: 1, daysSilent: 6 },
      { number: "256", client: "Coworking La Ruche", totalTtc: 15000, status: "ouvert", level: 0, daysSilent: 1 },
      { number: "240", client: "École Atlas", totalTtc: 61000, status: "commande", level: 0, daysSilent: 0 }
    ],
    anomalies: [
      { number: 7, source: "atelier", kind: "retard", severity: "moyenne", status: "a_analyser", fact: "BC 121 : Assemblage prévue le 11/12/2026, pas terminée", owner: "production", detectedAt: "2026-12-12T08:00:00Z" },
      { number: 8, source: "atelier", kind: "blocage", severity: "haute", status: "a_analyser", fact: "BC 118 : Découpe CNC bloquée : panneaux non livrés", owner: "production", detectedAt: "2026-12-13T08:00:00Z" },
      { number: 9, source: "stock", kind: "rupture_stock", severity: "haute", status: "a_analyser", fact: "Rupture de stock : MDF 18 mm, il n'en reste plus.", owner: "purchasing", detectedAt: "2026-12-14T08:00:00Z" },
      { number: 10, source: "commercial", kind: "remise", severity: "moyenne", status: "analysee", fact: "Remise de 15 % au-delà du seuil de 10 % sur le devis n° 257.", owner: "commercial", detectedAt: "2026-12-15T08:00:00Z", task: { agent: "commercial", person: "Fatima Zahra", dueDate: "2026-12-13", status: "ouverte" } },
      { number: 11, source: "signalee", kind: "autre", severity: "faible", status: "analysee", fact: "Chant décollé signalé à la livraison.", owner: "after_sales", detectedAt: "2026-12-10T08:00:00Z", task: { agent: "after_sales", person: "", dueDate: "2026-12-20", status: "resolue" } },
      { number: 12, source: "atelier", kind: "retard", severity: "haute", status: "levee", fact: "Un retard déjà levé.", owner: "production", detectedAt: "2026-12-01T08:00:00Z" }
    ],
    rules: [{ number: 2, title: "Vérifier les panneaux à la commande, pas à la découpe", owner: "purchasing", status: "proposee" }, { number: 1, title: "Une règle en vigueur", owner: "production", status: "active" }],
    stockAlerts: [{ name: "MDF 18 mm", status: "rupture" }, { name: "Vernis incolore", status: "sous_minimum" }],
    plans: [{ number: 4, steps: [{ task: "Relancer les crèches de Casablanca", agent: "commercial", status: "in_progress", dueDate: "2026-12-12", overdue: true }, { task: "Une étape faite", agent: "commercial", status: "done", dueDate: "2026-12-01", overdue: true }] }],
    activity: [
      { id: "x1", at: "2026-12-15T09:40:00Z", agent: "finance", kind: "caisse", text: "Sortie n° 61 saisie au cockpit : 6400 DH — Sous-traitance de laquage." },
      { id: "x2", at: "2026-12-14T15:00:00Z", agent: "production", kind: "atelier", text: "BC 121 — Temps noté : 3 h 30 en Assemblage." },
      { id: "x3", at: "2026-12-15T08:00:00Z", agent: "commercial", kind: "equipe", text: "Réglages de l'agent modifiés." },
      { id: "x4", at: "2026-12-10T08:00:00Z", agent: "commercial", kind: "document", text: "Une ligne d'il y a cinq jours." },
      { id: "x5", at: "pas une date", agent: "commercial", kind: "document", text: "Une ligne sans date lisible." }
    ]
  };
}
const NAMES = { commercial: "Yasmine", finance: "Finance", production: "Production", purchasing: "Achats", after_sales: "SAV" };
const compose = (given = books()) => composeDayBrief(given, { today: TODAY, agentLabel: (id) => NAMES[id] ?? id });

test("the brief says the day in a few sentences and in the figures the tiles do not carry", () => {
  const brief = compose();
  assert.equal(brief.day, "2026-12-15");
  assert.deepEqual(brief.summary.map(plain), [
    "Aujourd'hui : 6 décisions attendent votre accord, 5 retards à rattraper et 4 alertes à suivre.",
    "La caisse est à 98 799,50 DH (+ 6 900 DH, − 28 100,50 DH aujourd'hui) ; 60 500 DH restent à encaisser sur 3 commandes.",
    "3 commandes sont en cours, dont 2 en retard et 1 bloquée ; 1 livraison est prévue cette semaine.",
    "3 devis sont ouverts pour 66 800 DH, dont 2 à relancer.",
    "Depuis hier, 2 actions ont été menées par l'équipe."
  ]);
  assert.deepEqual(brief.figures.map((figure) => [figure.id, plain(figure.value), plain(figure.hint), figure.view, figure.tone]), [
    ["a-encaisser", "60 500 DH", "sur 3 commandes", "orders", "warn"],
    ["a-facturer", "18 500 DH", "1 commande installée", "orders", "warn"],
    ["devis-ouverts", "66 800 DH", "3 devis · 2 à relancer", "quotes", "warn"],
    ["livraisons", "1", "la prochaine : BC n° 121, le 18/12/2026", "orders", "info"],
    ["taches", "2", "dont 1 en retard", "improvement", "warn"],
    ["actions-agents", "2", "depuis hier : Finance 1 · Production 1", "team", "info"]
  ]);
  assert.equal(plain(briefMoney(1250.5)), "1 250,50 DH");
  assert.equal(plain(briefMoney(-300)), "-300 DH");
});

test("what to do first is one line per matter, the most pressing first, five at most", () => {
  const brief = compose();
  assert.equal(brief.priorities.length, BRIEF_PRIORITIES);
  assert.deepEqual(brief.priorities.map((entry) => [plain(entry.title), entry.view, entry.filter, entry.tone]), [
    ["Décider de 1 action en attente de votre accord", "approvals", null, "warn"],
    ["Débloquer 1 commande bloquée", "orders", "watch", "danger"],
    ["Rattraper 2 commandes en retard", "orders", "watch", "danger"],
    ["Revoir 1 date promise intenable", "orders", "active", "danger"],
    ["Traiter 1 alerte de gravité haute", "improvement", null, "danger"]
  ]);
  assert.ok(brief.counts.priorities > BRIEF_PRIORITIES, "the count says how many matters there are in all");
  assert.match(plain(brief.priorities[1].detail), /BC n° 118 \(Crèche Les Lutins\) : Découpe CNC bloquée \(panneaux non livrés\)/);
  assert.match(plain(brief.priorities[2].detail), /Livraison et installation prévue le 10\/12\/2026, 5 jours de retard, et 1 autre/);
  // A negative cash book comes before everything.
  const broke = compose({ ...books(), entries: [{ day: "2026-12-15", at: "2026-12-15T09:00:00Z", kind: "sortie", amount: 500, category: "matiere", method: "especes" }] });
  assert.match(plain(broke.priorities[0].title), /^Renflouer la caisse : le solde est à -500 DH/);
  assert.equal(broke.alerts[0].id, "caisse-negative");
});

test("each list holds its own lines, opens the view they are checked in and names who follows them", () => {
  const brief = compose();
  assert.deepEqual(brief.decisions.map((entry) => [entry.id, entry.view, entry.agent]), [
    ["validation:a1", "approvals", "commercial"],
    ["action:3", "team", "finance"],
    ["cnc:118:f1", "orders", "production"],
    ["depenses", "cash", "finance"],
    ["regle:2", "improvement", "purchasing"],
    ["cloture:11", "improvement", "after_sales"]
  ]);
  assert.equal(plain(brief.decisions[0].title), "Émettre un document au-delà du seuil de remise");
  assert.equal(plain(brief.decisions[0].detail), "Devis n° 257 pour M. Mehdi Bennis · demandée par Yasmine");
  // The delays, the longest first; a promise already passed is said once, as a delay.
  assert.deepEqual(brief.delays.map((entry) => entry.id), ["retard:118", "retard:121", "promesse:121", "plan:4:Relancer les crèches de Casablanca", "tache:10"]);
  assert.match(plain(brief.delays[0].title), /^BC n° 118 \(Crèche Les Lutins\) : Livraison et installation, 5 jours de retard$/);
  assert.equal(brief.delays[0].tone, "danger");
  assert.match(plain(brief.delays[3].detail), /Yasmine · échéance le 12\/12\/2026/);
  // The alerts: what is still open, the gravest first, the delays left to their list.
  assert.deepEqual(brief.alerts.map((entry) => entry.id), ["anomalie:9", "anomalie:8", "anomalie:10", "anomalie:11"]);
  assert.match(plain(brief.alerts[2].detail), /Commercial · gravité moyenne · confiée à Fatima Zahra/);
  // The recommendations say why, and some write a request to Le Gérant.
  assert.deepEqual(brief.advice.map((entry) => entry.id), ["relances", "facturer", "encaisser", "stock", "lancer", "responsables"]);
  assert.equal(plain(brief.advice[0].prompt), "Prépare les relances des devis sans nouvelles : n° 251, n° 254.");
  assert.match(plain(brief.advice[1].title), /^Facturer 1 commande installée \(18 500 DH\)$/);
  assert.equal(brief.advice[3].tone, "danger", "a material out of stock");
  assert.equal(brief.counts.advice, 7, "the seventh, the receipts to attach, is counted and not listed");
  assert.equal(brief.advice.length, BRIEF_LISTED);
  // The work done since yesterday: no setting changed, nothing older, nothing undated.
  assert.deepEqual(brief.done.map((entry) => entry.id), ["fil:x1", "fil:x2"]);
  assert.deepEqual(brief.counts, { priorities: 17, decisions: 6, delays: 5, alerts: 4, advice: 7, done: 2 });
});

test("a book a person may not read gives no line and no figure; an empty company is told how to start", () => {
  // No book at all: nothing to say.
  assert.deepEqual(compose({}), { day: "2026-12-15", summary: [], figures: [], priorities: [], decisions: [], delays: [], alerts: [], advice: [], done: [], counts: { priorities: 0, decisions: 0, delays: 0, alerts: 0, advice: 0, done: 0 } });
  // The workshop's reader: the orders, never the cash, the quotes or the approvals.
  const { orders, schedule, stockAlerts } = books();
  const workshop = compose({ orders, schedule, stockAlerts });
  assert.deepEqual(workshop.figures.map((figure) => figure.id), ["a-encaisser", "a-facturer", "livraisons"]);
  assert.ok(workshop.summary.every((sentence) => !/caisse|devis/i.test(sentence)));
  assert.deepEqual(workshop.decisions.map((entry) => entry.id), ["cnc:118:f1"]);
  assert.deepEqual(workshop.alerts, []);
  assert.ok(workshop.advice.every((entry) => !["relances", "justificatifs", "responsables", "objectif", "solde-depart"].includes(entry.id)));
  // Without the orders, the anomalies of the workshop stay in the alerts.
  const pilot = compose({ anomalies: books().anomalies });
  assert.deepEqual(pilot.alerts.map((entry) => entry.id), ["anomalie:9", "anomalie:8", "anomalie:10", "anomalie:7", "anomalie:11"]);
  // A company that starts: nothing presses, and three first steps.
  const empty = compose({ approvals: [], held: [], orders: [], schedule: { configured: false, orders: [] }, entries: [], pending: { threshold: 2000, missingReceipt: [], awaitingApproval: [] }, pipeline: [], anomalies: [], rules: [], stockAlerts: [], plans: [], activity: [] });
  assert.deepEqual(empty.summary, ["Rien ne presse aujourd'hui : aucune décision en attente, aucun retard, aucune alerte.", "Le journal de caisse est vide : aucun solde à donner.", "Aucune commande au carnet pour l'instant."]);
  assert.deepEqual(empty.figures, [], "a row of zeros says nothing");
  assert.deepEqual(empty.advice.map((entry) => entry.id), ["solde-depart", "premier-devis", "objectif"]);
  assert.deepEqual(empty.priorities, []);
});

test("a line of the feed belongs to the module of its book", () => {
  assert.deepEqual(["caisse", "abonnement", "atelier", "stock", "document", "relance", "client", "rh", "administratif", "reseaux", "validation", "mission", "amelioration"].map(activityModule),
    ["finance", "finance", "atelier", "atelier", "ventes", "ventes", "clients", "rh", "administratif", "marketing", "validations", "pilotage", "pilotage"]);
});

// --- The route ----------------------------------------------------------------------

const keys = generatePortalKeys();
const quote = (number, client) => ({
  documentType: "quote", documentNumber: number, date: "02/11/2026", object: "Lit cabane",
  client: { name: client, address: "Marrakech" },
  items: [{ designation: "Lit cabane 90x190", unit: "U", quantity: 1, unitPriceHt: 3750, amountHt: 3750 }],
  totals: { totalHt: 3750, tva: 750, totalTtc: 4500 },
  payment: { method: "virement bancaire", termsRule: "hkids-60-20-20-2026" }
});
const purchaseOrder = (number, quoteNumber, client) => ({ ...quote(number, client), documentType: "purchase_order", date: "03/11/2026", payment: { termsRule: "hkids-po-50-50" }, specifications: ["Bois clair"], quoteReference: quoteNumber });

async function company(t) {
  const dir = await mkdtemp(join(tmpdir(), "hkids-brief-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const documents = new HkidsDocumentService({ repository: new InMemoryRepository(), outputDir: dir });
  for (const input of [quote("170", "Mme Benali"), quote("172", "M. Tazi"), quote("174", "Mme Idrissi"), purchaseOrder("171", "170", "Mme Benali"), purchaseOrder("173", "172", "M. Tazi")]) {
    const preview = await documents.preview(input);
    await documents.generate({ ...input, previewToken: preview.previewToken, userConfirmation: true });
  }
  const followUpBook = createMemoryFollowUpBook();
  await followUpBook.attribute("170", { seller: "Sara" });
  await followUpBook.attribute("172", { seller: "Karim" });
  await followUpBook.attribute("174", { seller: "Karim" });
  const clock = () => TODAY;
  const cashBook = createMemoryCashBook({ clock });
  await cashBook.record({ kind: "entree", amount: 9000, category: "solde_depart", method: "virement", label: "Solde de départ", by: "direction" });
  return { documents, followUpBook, cashBook, clock };
}

test("the direction reads the whole brief on GET /api/director/brief; nobody reads it without a session", async (t) => {
  const { documents, followUpBook, cashBook, clock } = await company(t);
  const { app, inject } = await buildAuthenticatedApi({ repository: new InMemoryRepository(), documentService: documents, followUpBook, cashBook, clock });
  t.after(() => app.close());
  const response = await inject({ method: "GET", url: "/api/director/brief" });
  assert.equal(response.statusCode, 200);
  const { brief, at } = JSON.parse(response.body);
  assert.equal(at, TODAY.toISOString());
  assert.equal(brief.day, "2026-12-15");
  assert.deepEqual(Object.keys(brief).sort(), ["advice", "alerts", "counts", "day", "decisions", "delays", "done", "figures", "priorities", "summary"]);
  assert.ok(brief.summary.some((sentence) => /La caisse est à 9 000 DH/.test(plain(sentence))), brief.summary.join(" | "));
  assert.ok(brief.summary.some((sentence) => /2 commandes sont en cours/.test(plain(sentence))), brief.summary.join(" | "));
  assert.deepEqual(brief.figures.map((figure) => figure.id), ["a-encaisser", "a-facturer", "devis-ouverts", "livraisons"]);
  assert.equal(plain(brief.figures[2].hint).startsWith("1 devis"), true, "the quote still open, the two signed ones left out");
  assert.ok(brief.advice.some((entry) => entry.id === "lancer" && /BC n° 171/.test(plain(entry.detail))));
  assert.equal((await app.inject({ method: "GET", url: "/api/director/brief" })).statusCode, 401);
});

test("a role reads in the brief the books it opens only, and a salesperson their own records", async (t) => {
  const { documents, followUpBook, cashBook, clock } = await company(t);
  const app = buildApi({
    repository: new InMemoryRepository(), documentService: documents, followUpBook, cashBook, clock, rightsBook: createMemoryRightsBook(),
    portalPublicKey: keys.publicKey,
    security: createSecurityConfig({ NODE_ENV: "production", RATE_LIMIT_LOGIN_MAX: "100", DIRECTION_TWO_FACTOR: "off" })
  });
  t.after(() => app.close());
  const enter = async (account, role) => {
    const entered = await app.inject({ method: "POST", url: "/api/auth/portal", payload: { token: signPortalTicket({ account, company: "hkids", role, now: TODAY }, keys.privateKey) } });
    const token = JSON.parse(entered.body).token;
    return async (url) => {
      const response = await app.inject({ method: "GET", url, headers: { authorization: `Bearer ${token}` } });
      return { status: response.statusCode, body: response.statusCode === 200 ? JSON.parse(response.body) : null };
    };
  };
  const text = (brief) => plain(JSON.stringify(brief));

  // The owner: the cash, every order, every quote.
  const owner = (await (await enter({ id: "compte-hiba", email: "hiba@exemple.ma", name: "Hiba" }, "owner"))("/api/director/brief")).body.brief;
  assert.match(text(owner), /La caisse est à 9 000 DH/);
  assert.match(text(owner), /BC n° 171/);
  assert.match(text(owner), /BC n° 173/);

  // The salesperson: her order and her quotes, never the cash nor the company's alerts.
  const sara = (await (await enter({ id: "compte-sara", email: "sara.alami@exemple.ma", name: "Sara Alami" }, "sales"))("/api/director/brief")).body.brief;
  assert.match(text(sara), /BC n° 171/);
  assert.doesNotMatch(text(sara), /BC n° 173|M\. Tazi|Mme Idrissi/);
  assert.doesNotMatch(text(sara), /la caisse|journal de caisse/i);
  assert.match(text(sara), /1 commande est en cours, dans les temps/);
  assert.deepEqual(sara.alerts, []);
  assert.deepEqual(sara.done, []);
  assert.deepEqual(sara.decisions, []);
  assert.equal(sara.figures.find((figure) => figure.id === "devis-ouverts").hint, "aucun devis en attente", "her one quote is signed");

  // The workshop: the orders of the whole company, never the cash.
  const workshop = (await (await enter({ id: "compte-atelier", email: "atelier@exemple.ma", name: "Yassine" }, "production"))("/api/director/brief")).body.brief;
  assert.match(text(workshop), /BC n° 171/);
  assert.match(text(workshop), /BC n° 173/);
  assert.doesNotMatch(text(workshop), /la caisse|journal de caisse/i);
});

test("the page carries the brief's card and Le Gérant's button, and asks the brief's route", async (t) => {
  const { app, inject } = await buildAuthenticatedApi({ repository: new InMemoryRepository() });
  t.after(() => app.close());
  const page = (await inject({ method: "GET", url: "/" })).body;
  for (const id of ["day-brief", "day-brief-body", "day-brief-refresh", "day-brief-write", "gerant-open", "gerant-panel", "gerant-slot", "gerant-close"]) {
    assert.match(page, new RegExp(`id="${id}"`), id);
  }
  const script = await readFile(new URL("../src/frontend/app.js", import.meta.url), "utf8");
  assert.match(script, /\/api\/director\/brief/);
  assert.match(script, /function openGerant\(\)/);
});

test("the WhatsApp side of the brief: messages to validate, contacts waiting for an answer, and the time saved as an estimate", () => {
  const brief = compose({
    ...books(),
    drafts: [
      { number: 4, kind: "relance_devis", recipient: "Mme Alami", agent: "commercial", origin: "regle", priority: "normale" },
      { number: 5, kind: "retard", recipient: "M. Bennani", agent: "production", origin: "cockpit", priority: "haute" }
    ],
    waitingClients: [
      { number: "212661000007", name: "Mme Alami", reference: "C-001", since: new Date(TODAY.getTime() - 30 * 3_600_000).toISOString() },
      { number: "212661000008", name: "+212661000008", reference: null, since: new Date(TODAY.getTime() - 20 * 60_000).toISOString() }
    ],
    measure: { period: { from: "2026-12-01" }, confirmed: false, timeSaved: { hours: 6.5 } }
  });
  const messages = brief.priorities.find((entry) => entry.id === "p:messages");
  assert.deepEqual([plain(messages.title), plain(messages.detail), messages.view, messages.tone], ["Valider 2 messages préparés pour WhatsApp", "Relance de devis à Mme Alami, et 1 autre. Rien ne part sans vous.", "approvals", "danger"]);
  const clients = brief.priorities.find((entry) => entry.id === "p:clients");
  assert.deepEqual([plain(clients.title), plain(clients.detail), clients.view, clients.tone], ["Répondre à 2 contacts qui attendent sur WhatsApp", "Mme Alami attend depuis 30 heures, et 1 autre.", "whatsapp", "danger"]);
  assert.ok(brief.decisions.some((entry) => entry.id === "message:4" && /préparé par une règle de relance/.test(entry.detail)));
  const figures = Object.fromEntries(brief.figures.map((figure) => [figure.id, [plain(figure.value), plain(figure.hint), figure.view]]));
  assert.deepEqual(figures["clients-attente"], ["2", "le plus ancien : 30 heures", "whatsapp"]);
  assert.deepEqual(figures["temps-gagne"], ["6,5 h", "depuis le 01/12/2026 · hypothèses à confirmer", "improvement"]);
  const none = compose({ ...books(), drafts: [], waitingClients: [], measure: { period: { from: "2026-12-01" }, confirmed: true, timeSaved: { hours: 0 } } });
  assert.deepEqual(none.figures.filter((figure) => ["clients-attente", "temps-gagne"].includes(figure.id)), [], "zero says nothing");
  assert.equal(none.priorities.some((entry) => ["p:messages", "p:clients"].includes(entry.id)), false);
});
