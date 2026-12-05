import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { HkidsDocumentService, InMemoryRepository } from "../src/index.js";
import { createDirectorAgent } from "../src/agent/director-agent.js";
import { DEFAULT_QUALITY_POINTS, MAX_QUALITY_POINTS, QUALITY_GRID_MODELS, createFileQualityGridBook, createMemoryQualityGridBook, qualityModel, qualityModelFor, readQualityResults } from "../src/agent/quality-control.js";
import { createMemoryWorkshopStore, createWorkshop } from "../src/agent/workshop-book.js";
import { buildAuthenticatedApi } from "../test-support/api-auth.js";

// The quality-control grid of the workshop: the points checked on each order
// before it leaves, set by the direction. A control answers each point; all
// conforme finishes the step, a point non conforme blocks it and holds the
// delivery until a new control is conforme. Invented clients and names only.

const NOW = new Date("2026-11-20T09:00:00Z");
const clock = () => NOW;

async function tempDir(t) {
  const dir = await mkdtemp(join(tmpdir(), "hkids-quality-"));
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

const SMALL_GRID = [{ label: "Dimensions conformes", detail: "au plan" }, { label: "Peinture et finition", detail: "" }, { label: "Stabilité", detail: "" }];
const answer = (point, result, note = "") => ({ point, result, note });
const allConforme = (points) => points.map((point) => answer(point.id, "conforme"));

test("the grid is the default one until the direction sets its own, and an empty list puts it back", async () => {
  const book = createMemoryQualityGridBook({ clock });
  const initial = await book.grid();
  assert.equal(initial.custom, false);
  assert.equal(initial.points.length, DEFAULT_QUALITY_POINTS.length);
  assert.ok(initial.points.some((point) => point.id === "securite_enfant"), "a children's furniture workshop checks child safety");

  const set = await book.set([...SMALL_GRID, { label: "Stabilité", detail: "bis" }, { label: "", detail: "" }], { by: "hiba" });
  assert.equal(set.custom, true);
  assert.deepEqual(set.points.map((point) => point.id), ["dimensions_conformes", "peinture_et_finition", "stabilite", "stabilite_2"], "ids from the labels, a blank line dropped, a twin numbered");
  assert.equal(set.updatedBy, "hiba");
  assert.equal(set.updatedAt, NOW.toISOString());

  await assert.rejects(book.set([{ label: "ok" }]), { code: "QUALITY_POINT_INVALID" });
  await assert.rejects(book.set("Dimensions"), { code: "QUALITY_GRID_INVALID" });
  await assert.rejects(book.set(Array.from({ length: 31 }, (_, index) => ({ label: `Point ${index}` }))), { code: "QUALITY_GRID_TOO_LONG" });
  assert.equal((await book.grid()).points.length, 4, "nothing refused is written");

  const reset = await book.set([]);
  assert.equal(reset.custom, false);
  assert.equal(reset.points.length, DEFAULT_QUALITY_POINTS.length);
});

test("the grid survives a restart", async (t) => {
  const path = join(await tempDir(t), "controle-qualite.json");
  await createFileQualityGridBook({ path, clock }).set(SMALL_GRID);
  const again = await createFileQualityGridBook({ path, clock }).grid();
  assert.deepEqual(again.points.map((point) => point.label), SMALL_GRID.map((point) => point.label));
});

test("a control answers every point of the grid once, says what is wrong, and names who checked", async () => {
  const { points } = await createMemoryQualityGridBook().set(SMALL_GRID);
  assert.throws(() => readQualityResults(points, allConforme(points), ""), { code: "QUALITY_CONTROLLER_MISSING" });
  assert.throws(() => readQualityResults(points, allConforme(points).slice(1), "Karim"), (error) => error.code === "QUALITY_POINTS_MISSING" && error.message.includes("Dimensions conformes"));
  assert.throws(() => readQualityResults(points, [...allConforme(points), answer("emballage", "conforme")], "Karim"), { code: "QUALITY_POINT_UNKNOWN" });
  assert.throws(() => readQualityResults(points, [...allConforme(points), answer("stabilite", "conforme")], "Karim"), { code: "QUALITY_POINT_TWICE" });
  assert.throws(() => readQualityResults(points, [answer("dimensions_conformes", "ok"), ...allConforme(points).slice(1)], "Karim"), { code: "QUALITY_RESULT_INVALID" });
  assert.throws(() => readQualityResults(points, [answer("dimensions_conformes", "non_conforme"), ...allConforme(points).slice(1)], "Karim"), { code: "QUALITY_NOTE_MISSING" });

  // A point is also named by its label, as an agent writes it.
  const read = readQualityResults(points, [answer("Stabilité", "sans_objet"), answer("Peinture et finition", "non_conforme", "Coulure sur la porte"), answer("dimensions_conformes", "conforme")], " Karim ");
  assert.equal(read.controller, "Karim");
  assert.equal(read.verdict, "non_conforme");
  assert.deepEqual(read.results.map((entry) => [entry.id, entry.result]), [["dimensions_conformes", "conforme"], ["peinture_et_finition", "non_conforme"], ["stabilite", "sans_objet"]], "in the grid's order");
});

test("the quality step is finished by a conforming control only, and a failed one holds the delivery", async (t) => {
  const documents = await documentsWithOrder(t);
  const store = createMemoryWorkshopStore({ clock });
  const workshop = createWorkshop({ store, documentService: documents, clock });
  const { points } = await createMemoryQualityGridBook().set(SMALL_GRID);

  await assert.rejects(workshop.advance("171", "controle_qualite", { status: "terminee" }), { code: "WORKSHOP_QUALITY_NOT_CONFORMING" });
  await assert.rejects(workshop.controlQuality("999", { points, answers: allConforme(points), controller: "Karim" }), { code: "WORKSHOP_ORDER_NOT_FOUND" });
  await assert.rejects(workshop.controlQuality("171", { points, answers: allConforme(points).slice(1), controller: "Karim" }), { code: "QUALITY_POINTS_MISSING" });

  const failed = await workshop.controlQuality("171", { points, answers: [answer("dimensions_conformes", "conforme"), answer("peinture_et_finition", "non_conforme", "Coulure sur la porte"), answer("stabilite", "conforme")], controller: "Karim", by: "hiba" });
  assert.equal(failed.control.number, 1);
  assert.equal(failed.control.verdict, "non_conforme");
  const blocked = failed.order.steps.find((step) => step.id === "controle_qualite");
  assert.equal(blocked.status, "bloquee");
  assert.equal(blocked.note, "Contrôle n° 1 non conforme : Peinture et finition : Coulure sur la porte");
  assert.ok(failed.order.alerts.some((alert) => alert.includes("Coulure sur la porte")));
  assert.ok(failed.order.journal.some((entry) => entry.by === "hiba" && entry.text === "Contrôle qualité n° 1 par Karim : non conforme — Peinture et finition : Coulure sur la porte."));
  await assert.rejects(workshop.advance("171", "livraison_installation", { status: "en_cours" }), { code: "WORKSHOP_QUALITY_NOT_CONFORMING" });
  await assert.rejects(workshop.advance("171", "controle_qualite", { status: "terminee" }), { code: "WORKSHOP_QUALITY_NOT_CONFORMING" });
  const planned = await workshop.advance("171", "livraison_installation", { plannedDate: "28/11/2026" });
  assert.equal(planned.order.steps.at(-1).plannedDate, "2026-11-28", "a delivery can still be planned");

  // The paint is redone, the grid changes, and a new control is conforme.
  const { points: later } = await createMemoryQualityGridBook().set([...SMALL_GRID, { label: "Propreté et emballage" }]);
  const passed = await workshop.controlQuality("171", { points: later, answers: allConforme(later), controller: "Karim" });
  assert.equal(passed.control.number, 2);
  const done = passed.order.steps.find((step) => step.id === "controle_qualite");
  assert.equal(done.status, "terminee");
  assert.equal(done.note, "", "what blocked it no longer describes it");
  assert.equal(passed.order.qualityControls.length, 2);
  assert.equal(passed.order.qualityControls[0].results.length, 3, "a control keeps the grid of its day");
  const { order: leaving } = await workshop.advance("171", "livraison_installation", { status: "en_cours" });
  assert.equal(leaving.steps.at(-1).status, "en_cours");
});

test("the cockpit reads the grid with the book, the direction alone sets it, and a control is recorded from the order", async (t) => {
  const documents = await documentsWithOrder(t);
  const repository = new InMemoryRepository();
  const qualityGridBook = createMemoryQualityGridBook({ clock });
  const workshopStore = createMemoryWorkshopStore({ clock });
  const { app, inject } = await buildAuthenticatedApi({ repository, documentService: documents, workshopStore, qualityGridBook, clock });
  t.after(() => app.close());
  const operator = await buildAuthenticatedApi({ repository, documentService: documents, workshopStore, qualityGridBook, clock, role: "operator", userId: "operateur" });
  t.after(() => operator.app.close());

  const read = JSON.parse((await inject({ method: "GET", url: "/api/workshop" })).body);
  assert.equal(read.qualityGrid.points.length, DEFAULT_QUALITY_POINTS.length);
  assert.equal(read.qualityGrid.canDecide, true);
  assert.deepEqual(read.orders[0].qualityControls, []);
  assert.equal(JSON.parse((await operator.inject({ method: "GET", url: "/api/workshop" })).body).qualityGrid.canDecide, false);

  assert.equal((await operator.inject({ method: "PUT", url: "/api/workshop-quality-grid", payload: { points: SMALL_GRID } })).statusCode, 403);
  assert.equal((await inject({ method: "PUT", url: "/api/workshop-quality-grid", payload: { points: [{ label: "x" }] } })).statusCode, 400);
  const set = await inject({ method: "PUT", url: "/api/workshop-quality-grid", payload: { points: SMALL_GRID } });
  assert.equal(set.statusCode, 200);
  const { points } = JSON.parse(set.body).qualityGrid;
  assert.equal(points.length, 3);

  assert.equal((await inject({ method: "POST", url: "/api/workshop/999/quality-controls", payload: { controller: "Karim", results: allConforme(points) } })).statusCode, 404);
  assert.equal((await inject({ method: "POST", url: "/api/workshop/171/quality-controls", payload: { controller: "", results: allConforme(points) } })).statusCode, 400);
  const recorded = await operator.inject({ method: "POST", url: "/api/workshop/171/quality-controls", payload: { controller: "Karim", results: allConforme(points) } });
  assert.equal(recorded.statusCode, 201, "the workshop records a control");
  const body = JSON.parse(recorded.body);
  assert.equal(body.control.verdict, "conforme");
  assert.equal(body.order.steps.find((step) => step.id === "controle_qualite").status, "terminee");
  assert.equal(body.order.qualityControls[0].by, "operateur");
});

test("told how the control went, the Director records it against the grid, and asks rather than assume", async (t) => {
  const documents = await documentsWithOrder(t);
  const workshopStore = createMemoryWorkshopStore({ clock });
  const qualityGridBook = createMemoryQualityGridBook({ clock });
  const { points } = await qualityGridBook.set(SMALL_GRID);
  const calls = [];
  const scripts = {
    "Tu es le Director IA": [
      { output: [{ type: "function_call", name: "controle_qualite", call_id: "q0", arguments: JSON.stringify({ numero: "171", action: "grille", controleur: "", resultats: [] }) }] },
      { output: [{ type: "function_call", name: "controle_qualite", call_id: "q1", arguments: JSON.stringify({ numero: "171", action: "enregistrer", controleur: "Karim", resultats: [{ point: "Dimensions conformes", resultat: "conforme", note: "" }] }) }] },
      { output: [{ type: "function_call", name: "controle_qualite", call_id: "q2", arguments: JSON.stringify({ numero: "171", action: "enregistrer", controleur: "Karim", resultats: points.map((point) => ({ point: point.label, resultat: "conforme", note: "" })) }) }] },
      { output_text: "Contrôle qualité du BC 171 conforme.", output: [] }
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
    qualityGridBook,
    toolRegistry: { list: () => [] },
    executeTool: async () => ({ ok: true, donnees: null }),
    clock
  });

  await agent.chat({ message: "Karim a contrôlé le BC 171 : tout est conforme sur toute la grille." });

  const outputs = calls.at(-1).input.filter((item) => item.type === "function_call_output").map((item) => JSON.parse(item.output));
  assert.deepEqual(outputs[0].grille, ["Dimensions conformes — au plan", "Peinture et finition", "Stabilité"]);
  assert.equal(outputs[0].a_faire, "Aucun contrôle enregistré pour ce bon de commande.");
  assert.equal(outputs[1].ok, false, "a control with a point missing is refused");
  assert.match(outputs[1].erreur, /Peinture et finition, Stabilité/);
  assert.equal(outputs[2].ok, true);
  assert.equal(outputs[2].controle.verdict, "conforme");
  const book = await createWorkshop({ store: workshopStore, documentService: documents, clock }).order("171");
  assert.equal(book.steps.find((step) => step.id === "controle_qualite").status, "terminee");
  assert.equal(book.qualityControls.length, 1, "only the complete control is kept");
  assert.equal(book.qualityControls[0].by, "director");
});

test("each trade has its model grid, chosen from the company's activity", async () => {
  const of = (activity) => qualityModelFor({ activity });
  assert.equal(of("fabricant de mobilier sur mesure pour enfants"), "mobilier_enfant");
  assert.equal(of("menuiserie et agencement de cuisines"), "menuiserie");
  assert.equal(of("ferronnerie d'art et serrurerie"), "metallerie");
  assert.equal(of("atelier de confection textile"), "confection");
  assert.equal(of("crèche pour enfants"), "general", "children without furniture is no workshop of children's furniture");
  assert.equal(of("cabinet de conseil"), "general");
  assert.equal(qualityModelFor(), "mobilier_enfant", "the pilot keeps its grid");

  for (const model of QUALITY_GRID_MODELS) {
    assert.ok(model.points.length >= 5 && model.points.length <= MAX_QUALITY_POINTS, model.id);
    assert.equal(new Set(model.points.map((point) => point.id)).size, model.points.length, `${model.id}: ids are unique`);
  }
  assert.ok(!qualityModel("general").points.some((point) => /enfant/i.test(point.label + point.detail)), "nothing of children in the general grid");

  const book = createMemoryQualityGridBook({ clock, model: "metallerie" });
  const grid = await book.grid();
  assert.equal(grid.model, "metallerie");
  assert.ok(grid.points.some((point) => point.id === "soudures"));
  await book.set(SMALL_GRID);
  assert.equal((await book.set([])).points.length, qualityModel("metallerie").points.length, "reset puts back the trade's grid");
});
