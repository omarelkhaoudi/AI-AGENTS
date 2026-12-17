import assert from "node:assert/strict";
import test from "node:test";
import { InMemoryRepository } from "../src/index.js";
import { SPECIALISTS } from "../src/agent/agent-team.js";
import { createMemoryCapacityBook } from "../src/agent/workshop-capacity.js";
import { WORKSHOP_FIXED_STEPS, WORKSHOP_STEPS, WORKSHOP_STEP_IDS, applyWorkshopRoute, createMemoryWorkshopStore, readWorkshopRoute, routeOf, workshopRoute, workshopStepLabel } from "../src/agent/workshop-book.js";
import { buildAuthenticatedApi, createAuthenticatedUser } from "../test-support/api-auth.js";

const today = "2026-12-17";
const clock = () => new Date(`${today}T10:00:00Z`);
const trade = () => workshopRoute().map((step) => step.tradeLabel);

test("the direction renames a step and sets aside one its workshop does not do; the fixed steps stay", (t) => {
  t.after(() => applyWorkshopRoute({}));
  const [study, , supply] = trade();
  assert.equal(WORKSHOP_STEPS.length, WORKSHOP_STEP_IDS.length, "without settings, the trade's route");

  applyWorkshopRoute({ assemblage: { label: "  Montage   et collage ", detail: "en atelier, deux personnes" }, approvisionnement: { off: true }, etude_technique: { label: study } });
  assert.equal(WORKSHOP_STEPS.find((step) => step.id === "assemblage").label, "Montage et collage", "spaces tidied");
  assert.equal(WORKSHOP_STEPS.find((step) => step.id === "assemblage").detail, "en atelier, deux personnes");
  assert.equal(WORKSHOP_STEPS.some((step) => step.id === "approvisionnement"), false, "set aside");
  assert.equal(routeOf({}).some((step) => step.id === "approvisionnement"), false, "off every new order's route");
  assert.equal(workshopStepLabel("approvisionnement"), supply, "a step set aside keeps its name for what was recorded");
  const route = workshopRoute();
  assert.equal(route.length, WORKSHOP_STEP_IDS.length, "the settings show every step");
  assert.deepEqual(route.filter((step) => step.fixed).map((step) => step.id), [...WORKSHOP_FIXED_STEPS]);
  assert.equal(route.find((step) => step.id === "etude_technique").label, study, "the trade's own name is no change");

  assert.throws(() => readWorkshopRoute({ controle_qualite: { off: true } }), { code: "WORKSHOP_STEP_FIXED" });
  assert.throws(() => readWorkshopRoute({ peinture: { label: "Peinture" } }), { code: "WORKSHOP_STEP_UNKNOWN" });
  assert.throws(() => readWorkshopRoute({ finition: { label: "x".repeat(41) } }), { code: "WORKSHOP_STEP_TOO_LONG" });
  assert.throws(() => readWorkshopRoute({ finition: { label: study } }), { code: "WORKSHOP_STEP_TWICE" });
  assert.throws(() => readWorkshopRoute(Object.fromEntries(WORKSHOP_STEP_IDS.filter((id) => !WORKSHOP_FIXED_STEPS.includes(id)).map((id) => [id, { off: true }]))), { code: "WORKSHOP_ROUTE_EMPTY" });
});

test("the agents read the route as the company named it", (t) => {
  t.after(() => applyWorkshopRoute({}));
  applyWorkshopRoute({ assemblage: { label: "Montage et collage" } });
  const production = SPECIALISTS.production.instructions.map((line) => (typeof line === "function" ? line() : line)).join("\n");
  assert.match(production, /montage et collage/);
});

test("in the cockpit: the direction alone sets the route, it is kept, and a step set aside takes no new progress", async (t) => {
  t.after(() => applyWorkshopRoute({}));
  const repository = new InMemoryRepository();
  const workshopStore = createMemoryWorkshopStore({ clock });
  const capacityBook = createMemoryCapacityBook({ clock });
  const { app, inject } = await buildAuthenticatedApi({ repository, clock, workshopStore, capacityBook });
  t.after(() => app.close());
  const operator = await createAuthenticatedUser(repository, { id: "karim", role: "operator" });

  const route = { assemblage: { label: "Montage et collage" }, finition: { off: true } };
  assert.equal((await app.inject({ method: "PUT", url: "/api/workshop-route", payload: { steps: route }, headers: operator.headers })).statusCode, 403);
  assert.equal((await inject({ method: "PUT", url: "/api/workshop-route", payload: { steps: { livraison_installation: { off: true } } } })).statusCode, 400);
  const saved = await inject({ method: "PUT", url: "/api/workshop-route", payload: { steps: route } });
  assert.equal(saved.statusCode, 200, saved.body);
  const body = JSON.parse(saved.body);
  assert.equal(body.route.find((step) => step.id === "finition").off, true);
  assert.equal(body.steps.assemblage, "Montage et collage", "the durations follow the new names");
  assert.equal(Object.hasOwn(body.steps, "finition"), false, "no duration asked for a step set aside");
  assert.deepEqual((await capacityBook.state()).route, route, "kept with the workshop's settings");

  const read = JSON.parse((await app.inject({ method: "GET", url: "/api/workshop-capacity", headers: operator.headers })).body);
  assert.equal(read.route.find((step) => step.id === "assemblage").label, "Montage et collage", "everyone reads the route");
  await assert.rejects(workshopStore.updateStep("166", "finition", { status: "en_cours" }), { code: "WORKSHOP_STEP_SET_ASIDE" });

  // Taken again, the step is back with what had been recorded of it.
  applyWorkshopRoute({});
  await workshopStore.updateStep("166", "finition", { status: "en_cours" });
  applyWorkshopRoute(route);
  applyWorkshopRoute({});
  const order = (await workshopStore.all())["166"];
  assert.equal(order.steps.finition.status, "en_cours");
});

test("a server starts with the route its company saved", async (t) => {
  t.after(() => applyWorkshopRoute({}));
  const capacityBook = createMemoryCapacityBook({ clock });
  await capacityBook.setRoute({ approvisionnement: { off: true } });
  const { app } = await buildAuthenticatedApi({ repository: new InMemoryRepository(), clock, capacityBook });
  t.after(() => app.close());
  await app.ready();
  assert.equal(WORKSHOP_STEPS.some((step) => step.id === "approvisionnement"), false);
});
