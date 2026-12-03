import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { HkidsDocumentService, InMemoryRepository } from "../src/index.js";
import { createDirectorAgent } from "../src/agent/director-agent.js";
import { orderMargins } from "../src/agent/business-analysis.js";
import { createMemoryCapacityBook } from "../src/agent/workshop-capacity.js";
import { createMemoryWorkshopStore, createWorkshop, hoursText, readHours } from "../src/agent/workshop-book.js";
import { buildAuthenticatedApi } from "../test-support/api-auth.js";

// The time spent at the workshop, step by step: one line per person, step
// and day, as the team says it. The direction's hourly cost turns it into
// the labour of an order, an estimate kept apart from the cash margin.
// Invented clients and names only.

const NOW = new Date("2026-11-20T09:00:00Z");
const clock = () => NOW;

async function tempDir(t) {
  const dir = await mkdtemp(join(tmpdir(), "hkids-time-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

const client = { name: "Client Exemple", address: "Marrakech" };
const quote = {
  documentType: "quote",
  documentNumber: "170",
  date: "02/11/2026",
  object: "Lit cabane",
  client,
  items: [{ designation: "Lit cabane 90x190", unit: "U", quantity: 1, unitPriceHt: 3750, amountHt: 3750 }],
  totals: { totalHt: 3750, tva: 750, totalTtc: 4500 },
  payment: { method: "virement bancaire", termsRule: "hkids-60-20-20-2026" }
};
const order = { ...quote, documentType: "purchase_order", documentNumber: "171", date: "03/11/2026", payment: { termsRule: "hkids-po-50-50" }, specifications: ["Bois clair"], quoteReference: "170" };

async function documentsWithOrder(t) {
  const documents = new HkidsDocumentService({ repository: new InMemoryRepository(), outputDir: await tempDir(t) });
  for (const input of [quote, order]) {
    const preview = await documents.preview(input);
    await documents.generate({ ...input, previewToken: preview.previewToken, userConfirmation: true });
  }
  return documents;
}

test("a duration is read as the team says it, and told back in hours and minutes", () => {
  assert.equal(readHours("3"), 3);
  assert.equal(readHours("2,5"), 2.5);
  assert.equal(readHours("2h30"), 2.5);
  assert.equal(readHours("2 h 30"), 2.5);
  assert.equal(readHours("45 min"), 0.75);
  assert.equal(readHours("1.25h"), 1.25);
  assert.equal(readHours(4), 4);
  assert.equal(readHours("trois heures"), null);
  assert.equal(hoursText(2.5), "2 h 30");
  assert.equal(hoursText(0.75), "45 min");
  assert.equal(hoursText(3), "3 h");
});

test("time is noted per person, step and day, summed by step and person, and a wrong line is withdrawn with its reason", async (t) => {
  const documents = await documentsWithOrder(t);
  const workshop = createWorkshop({ store: createMemoryWorkshopStore({ clock }), documentService: documents, clock });

  await assert.rejects(workshop.addTime("999", { step: "assemblage", who: "Karim", hours: "3" }), { code: "WORKSHOP_ORDER_NOT_FOUND" });
  await assert.rejects(workshop.addTime("171", { step: "vernissage", who: "Karim", hours: "3" }), { code: "WORKSHOP_STEP_UNKNOWN" });
  await assert.rejects(workshop.addTime("171", { step: "assemblage", who: "", hours: "3" }), { code: "WORKSHOP_TIME_WHO_MISSING" });
  await assert.rejects(workshop.addTime("171", { step: "assemblage", who: "Karim", hours: "17" }), { code: "WORKSHOP_TIME_HOURS_INVALID" });
  await assert.rejects(workshop.addTime("171", { step: "assemblage", who: "Karim", hours: "0" }), { code: "WORKSHOP_TIME_HOURS_INVALID" });
  await assert.rejects(workshop.addTime("171", { step: "assemblage", who: "Karim", hours: "3", day: "21/11/2026" }), { code: "WORKSHOP_TIME_FUTURE" });
  await assert.rejects(workshop.addTime("171", { step: "assemblage", who: "Karim", hours: "3", day: "31/11/2026" }), { code: "WORKSHOP_DATE_INVALID" });

  const first = await workshop.addTime("171", { step: "decoupe_cnc", who: "Youssef", hours: "3", day: "18/11/2026", by: "hiba" });
  assert.equal(first.line.day, "2026-11-18");
  assert.equal(first.order.journal.at(-1).text, "Temps noté : 3 h de Youssef en Découpe CNC le 18/11/2026.");
  await workshop.addTime("171", { step: "assemblage", who: "Karim", hours: "2h30", note: "montage du sommier" });
  const { order: noted } = await workshop.addTime("171", { step: "assemblage", who: "Youssef", hours: "45 min" });
  assert.equal(noted.time.total, 6.25);
  assert.deepEqual(noted.time.byStep.map((entry) => [entry.label, entry.hours]), [["Découpe CNC", 3], ["Assemblage", 3.25]], "in the order of the route");
  assert.deepEqual(noted.time.byPerson, [{ who: "Youssef", hours: 3.75 }, { who: "Karim", hours: 2.5 }]);
  assert.equal(noted.time.entries[0].day, "2026-11-20", "the latest day first; today when no day is given");
  assert.equal(noted.steps.find((step) => step.id === "assemblage").status, "a_faire", "noting time moves no step");

  await assert.rejects(workshop.removeTime("171", first.line.id, { reason: "" }), { code: "WORKSHOP_TIME_REASON_MISSING" });
  await assert.rejects(workshop.removeTime("171", "inconnu", { reason: "erreur" }), { code: "WORKSHOP_TIME_NOT_FOUND" });
  const { order: corrected } = await workshop.removeTime("171", first.line.id, { reason: "c'était le BC 172" });
  assert.equal(corrected.time.total, 3.25);
  assert.equal(corrected.journal.at(-1).text, "Temps retiré : 3 h de Youssef en Découpe CNC le 18/11/2026 — c'était le BC 172.");
  await assert.rejects(workshop.removeTime("171", first.line.id, { reason: "encore" }), { code: "WORKSHOP_TIME_REMOVED" });
});

test("the labour of an order is its hours times the direction's hourly cost, for the direction only, beside the cash margin", () => {
  const orders = [{ number: "171", client: "Client Exemple", object: "Lit cabane", date: "03/11/2026", totalTtc: 4500, quoteNumber: "170", finished: true, time: { total: 10 } }];
  const entries = [{ kind: "sortie", amount: 1000, category: "matieres", orderNumber: "171", day: "2026-11-05" }];
  const period = { from: "2026-11-01", to: "2026-11-30" };

  const [line] = orderMargins(orders, entries, { ...period, hourlyCost: 50 }).orders;
  assert.equal(line.margin, 2750, "the cash margin is unchanged");
  assert.equal(line.hours, 10);
  assert.equal(line.labour, 500);
  assert.equal(line.marginAfterLabour, 2250);
  assert.equal(line.rateAfterLabour, 60);

  assert.equal(orderMargins(orders, entries, { ...period }).orders[0].labour, null, "no hourly cost, no labour figure");
  assert.equal(orderMargins(orders, entries, { ...period, hourlyCost: 50, confidential: false }).orders[0].labour, null, "the cost of an hour tells the wages");
  assert.equal(orderMargins(orders, entries, { ...period, hourlyCost: 50, confidential: false }).hourlyCost, null);
});

test("the direction sets what an hour costs", async () => {
  const capacity = createMemoryCapacityBook({ clock });
  assert.equal((await capacity.state()).hourlyCost, null);
  await assert.rejects(capacity.setHourlyCost("gratuit"), { code: "CAPACITY_HOURLY_COST_INVALID" });
  await assert.rejects(capacity.setHourlyCost("-5"), { code: "CAPACITY_HOURLY_COST_INVALID" });
  assert.equal((await capacity.setHourlyCost("62,5", { by: "hiba" })).hourlyCost, 62.5);
  assert.equal((await capacity.setHourlyCost("")).hourlyCost, null, "an empty value removes it");
});

test("the cockpit notes and withdraws time, and shows what an hour costs to the direction only", async (t) => {
  const documents = await documentsWithOrder(t);
  const repository = new InMemoryRepository();
  const workshopStore = createMemoryWorkshopStore({ clock });
  const capacityBook = createMemoryCapacityBook({ clock });
  const { app, inject } = await buildAuthenticatedApi({ repository, documentService: documents, workshopStore, capacityBook, clock });
  t.after(() => app.close());
  const operator = await buildAuthenticatedApi({ repository, documentService: documents, workshopStore, capacityBook, clock, role: "operator", userId: "operateur" });
  t.after(() => operator.app.close());

  assert.equal((await operator.inject({ method: "PUT", url: "/api/workshop-capacity", payload: { steps: {}, hourlyCost: "60" } })).statusCode, 403);
  assert.equal((await inject({ method: "PUT", url: "/api/workshop-capacity", payload: { steps: {}, hourlyCost: "beaucoup" } })).statusCode, 400);
  const set = await inject({ method: "PUT", url: "/api/workshop-capacity", payload: { steps: { assemblage: { days: "2", parallel: "1" } }, hourlyCost: "60" } });
  assert.equal(set.statusCode, 200);
  assert.equal(JSON.parse(set.body).settings.hourlyCost, 60);
  assert.equal(JSON.parse((await operator.inject({ method: "GET", url: "/api/workshop-capacity" })).body).settings.hourlyCost, undefined);
  const kept = await inject({ method: "PUT", url: "/api/workshop-capacity", payload: { steps: {} } });
  assert.equal(JSON.parse(kept.body).settings.hourlyCost, 60, "a save without the field leaves the cost as it was");

  assert.equal((await inject({ method: "POST", url: "/api/workshop/999/time", payload: { step: "assemblage", who: "Karim", hours: "3" } })).statusCode, 404);
  assert.equal((await inject({ method: "POST", url: "/api/workshop/171/time", payload: { step: "assemblage", who: "Karim", hours: "trois" } })).statusCode, 400);
  const noted = await operator.inject({ method: "POST", url: "/api/workshop/171/time", payload: { step: "assemblage", who: "Karim", hours: "3", day: "2026-11-19" } });
  assert.equal(noted.statusCode, 201, "the workshop notes its own time");
  const { line, order: after } = JSON.parse(noted.body);
  assert.equal(after.time.total, 3);
  assert.equal(line.by, "operateur");

  const removed = await inject({ method: "POST", url: `/api/workshop/171/time/${line.id}/remove`, payload: { reason: "saisi deux fois" } });
  assert.equal(removed.statusCode, 200);
  assert.equal(JSON.parse(removed.body).order.time.total, 0);
  assert.equal((await inject({ method: "POST", url: `/api/workshop/171/time/${line.id}/remove`, payload: { reason: "saisi deux fois" } })).statusCode, 409);
});

test("told who worked how long, the Director notes it, and the profitability counts the labour", async (t) => {
  const documents = await documentsWithOrder(t);
  const workshopStore = createMemoryWorkshopStore({ clock });
  const capacityBook = createMemoryCapacityBook({ clock });
  await capacityBook.setHourlyCost("50");
  const calls = [];
  const fn = (name, args, id) => ({ output: [{ type: "function_call", name, call_id: id, arguments: JSON.stringify(args) }] });
  const scripts = {
    "Tu es le Director IA": [
      fn("temps_atelier", { numero: "171", action: "noter", etape: "assemblage", qui: "Karim", heures: "4", jour: "19/11/2026", note: "", ligne: "" }, "t1"),
      fn("rentabilite", { du: "01/11/2026", au: "30/11/2026" }, "t2"),
      { output_text: "Noté : 4 h d'assemblage pour Karim sur le BC 171.", output: [] }
    ]
  };
  const agent = createDirectorAgent({
    client: { responses: { create: async (payload) => {
      calls.push(JSON.parse(JSON.stringify(payload)));
      const who = Object.keys(scripts).find((key) => payload.instructions.includes(key));
      return scripts[who].shift();
    } } },
    documentService: documents,
    workshopStore,
    capacityBook,
    toolRegistry: { list: () => [] },
    executeTool: async () => ({ ok: true, donnees: null }),
    clock
  });

  await agent.chat({ message: "Karim a passé 4 h sur l'assemblage du 171 hier." });

  const outputs = calls.at(-1).input.filter((item) => item.type === "function_call_output").map((item) => JSON.parse(item.output));
  assert.equal(outputs[0].ok, true);
  assert.equal(outputs[0].total, "4 h");
  assert.deepEqual(outputs[0].par_etape, ["Assemblage : 4 h"]);
  assert.match(outputs[1].main_d_oeuvre.methode, /50 DH de l'heure/);
  assert.deepEqual(outputs[1].main_d_oeuvre.par_commande, ["BC 171 : 4 h, soit 200 DH"], "no cash expense yet: the labour is told, no margin after it");
  const book = await createWorkshop({ store: workshopStore, documentService: documents, clock }).order("171");
  assert.equal(book.time.entries[0].by, "director");
});
