import assert from "node:assert/strict";
import test from "node:test";
import { TRADES, tradeOf } from "../src/company/trades.js";
import { WORKSHOP_CNC_BY_DEFAULT, WORKSHOP_ROUTES, WORKSHOP_STEPS, WORKSHOP_TRADE, routeOf } from "../src/agent/workshop-book.js";

// The workshop's route by trade (cahier des charges plateforme, section 13):
// the same steps under the same ids for every trade, named after it, the CNC
// ones only where the trade or the order uses a machine.

const sheet = (types) => ({ technicalSheets: [{ data: { parts: [{ operations: types.map((type) => ({ type })) }] } }] });

test("every trade has a route of the same steps, in the same order", () => {
  const ids = WORKSHOP_ROUTES.mobilier_enfant.steps.map((step) => step.id);
  assert.deepEqual(Object.keys(WORKSHOP_ROUTES).sort(), TRADES.map((trade) => trade.id).sort(), "a route for each trade");
  for (const [trade, route] of Object.entries(WORKSHOP_ROUTES)) {
    assert.deepEqual(route.steps.map((step) => step.id), ids, `${trade}: same ids, same order`);
    assert.ok(route.steps.every((step) => step.label && step.detail), `${trade}: every step named`);
  }
  assert.equal(WORKSHOP_ROUTES.metallerie.steps.find((step) => step.id === "assemblage").label, "Soudure et assemblage");
  assert.equal(WORKSHOP_ROUTES.confection.steps.find((step) => step.id === "etude_technique").label, "Patronage");
  assert.ok(!WORKSHOP_ROUTES.general.steps.some((step) => /panneau|peinture|CNC/.test(`${step.label} ${step.detail}`)), "nothing of the pilot's furniture in the general route");
});

test("the pilot keeps its route, with the CNC", () => {
  assert.equal(WORKSHOP_TRADE, "mobilier_enfant");
  assert.equal(tradeOf(), "mobilier_enfant");
  assert.equal(WORKSHOP_CNC_BY_DEFAULT, true);
  assert.deepEqual(WORKSHOP_STEPS.map((step) => step.label), ["Étude technique", "Dessin CNC", "Approvisionnement", "Découpe CNC", "Assemblage", "Peinture et finition", "Contrôle qualité", "Livraison et installation"]);
  assert.equal(routeOf({}).length, 8, "an order without a sheet goes through the CNC");
  assert.equal(routeOf(sheet(["manuel"])).length, 6, "a sheet without a CNC operation leaves it out");
  assert.equal(routeOf(sheet(["cnc"])).length, 8);
});

test("the trade of an activity", () => {
  const of = (activity) => tradeOf({ activity });
  assert.equal(of("ferronnerie et serrurerie"), "metallerie");
  assert.equal(of("confection de vêtements"), "confection");
  assert.equal(of("ébénisterie"), "menuiserie");
  assert.equal(of("fabricant de meubles pour bébés"), "mobilier_enfant");
  assert.equal(of("crèche pour enfants"), "general");
  assert.equal(of(""), "general");
});
