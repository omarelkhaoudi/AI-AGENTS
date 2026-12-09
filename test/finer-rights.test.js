import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { createMemoryAgentConfig } from "../src/agent/agent-config.js";
import { SPECIALIST_IDS, runSpecialist } from "../src/agent/agent-team.js";
import { actionAmount, needsValidation, toolHasAmount } from "../src/agent/held-actions.js";
import { createOwnership, teamOf } from "../src/security/ownership.js";
import { SCOPES, createMemoryRightsBook, readServices, rightsFor } from "../src/security/rights.js";

// Finer rights (cahier des charges plateforme, sections 7 and 9): the scope
// « son équipe ou service », and an agent's action held for validation that
// may run alone up to an amount; a new company starts with its sensitive
// actions held. Invented people and figures only.

const clock = () => new Date("2026-12-09T09:00:00Z");
const call = (name, args, id) => ({ output: [{ type: "function_call", name, call_id: id, arguments: JSON.stringify(args) }] });

test("the services are read whole: a name, its people, nothing twice", () => {
  assert.deepEqual(readServices([{ name: " Ventes  Fès ", members: "Sara Alami, karim@exemple.ma, " }, { name: "", members: [] }]), [{ name: "Ventes Fès", members: ["Sara Alami", "karim@exemple.ma"] }]);
  assert.throws(() => readServices([{ name: "", members: ["Sara"] }]), /un nom est attendu/);
  assert.throws(() => readServices([{ name: "Ventes", members: [] }, { name: "ventes", members: [] }]), /deux fois/);
  assert.ok(SCOPES.equipe);
});

test("a person held to their team sees what the people of their services own, and nothing else", async () => {
  const services = [{ name: "Ventes Fès", members: ["Sara Alami", "karim@exemple.ma"] }, { name: "Ventes Rabat", members: ["Youssef"] }];
  const sara = { userId: "compte-sara", name: "Sara Alami", email: "sara.alami@exemple.ma" };
  assert.deepEqual(teamOf(sara, services), ["Sara Alami", "karim@exemple.ma"]);
  assert.deepEqual(teamOf({ name: "Nadia" }, services), [], "in no service: her own records only");

  const clients = [{ name: "Mme Benali", seller: "Sara" }, { name: "M. Tazi", seller: "Karim" }, { name: "Atlas SARL", seller: "Youssef" }];
  const salesState = { quotes: { 170: { attribution: { seller: "Karim" } }, 180: { attribution: { seller: "Youssef" } } } };
  const team = createOwnership({ principal: sara, clients, salesState, team: teamOf(sara, services) });
  assert.deepEqual(clients.map((client) => team.ownClient(client)), [true, true, false]);
  assert.equal(team.ownQuote("170"), true, "a quote of Karim, of her service");
  assert.equal(team.ownQuote("180"), false);
  const alone = createOwnership({ principal: sara, clients, salesState });
  assert.deepEqual(clients.map((client) => alone.ownClient(client)), [true, false, false], "« ses propres dossiers » stays her own");

  const book = createMemoryRightsBook({ clock });
  await book.setServices(services, { by: "omar" });
  await book.set({ sales: { modules: { clients: ["consulter"], ventes: ["consulter"] }, agents: ["commercial"], scope: "equipe" } });
  const allowed = rightsFor(await book.state(), "sales");
  assert.equal(allowed.scope, "equipe");
  assert.equal(allowed.ownOnly, true, "held to records, as « ses propres dossiers »");
  assert.equal(allowed.allowsTool("point_entreprise"), false, "the company's figures are not the team's");
  assert.deepEqual((await book.state()).services, services);
});

test("a held action runs alone up to its threshold, waits above it, and waits when it states no amount", () => {
  assert.equal(actionAmount({ montant: "1 200,50" }), 1200.5);
  assert.equal(actionAmount({ montant: -300 }), 300);
  assert.equal(actionAmount({ budget: "5000" }), null, "a prospect's budget is no amount committed");
  assert.equal(actionAmount({ note: "x" }), null);
  const settings = { heldTools: ["enregistrer_mouvement_caisse", "fixer_budget"], heldThresholds: { enregistrer_mouvement_caisse: 500 } };
  assert.equal(needsValidation(settings, "enregistrer_mouvement_caisse", { montant: 300 }), false);
  assert.equal(needsValidation(settings, "enregistrer_mouvement_caisse", { montant: 500 }), false, "up to the threshold included");
  assert.equal(needsValidation(settings, "enregistrer_mouvement_caisse", { montant: 800 }), true);
  assert.equal(needsValidation(settings, "enregistrer_mouvement_caisse", {}), true, "no amount: validated");
  assert.equal(needsValidation(settings, "fixer_budget", { montant: 1 }), true, "held with no threshold: always validated");
  assert.equal(needsValidation(settings, "bilan_caisse", {}), false, "not held: runs");
  assert.equal(toolHasAmount({ parameters: { properties: { montant: {} } } }), true);
  assert.equal(toolHasAmount({ parameters: { properties: { note: {} } } }), false);
});

test("the agent runs a held tool under its threshold and keeps the one above for validation", async () => {
  const ran = [];
  const held = [];
  const extraTools = [{ tool: { type: "function", name: "enregistrer_mouvement_caisse", parameters: { properties: { montant: { type: "number" } } } }, run: async (args) => (ran.push(args.montant), { ok: true }) }];
  const turns = [call("enregistrer_mouvement_caisse", { montant: 300 }, "a"), call("enregistrer_mouvement_caisse", { montant: 900 }, "b"), { output_text: "Fait.", output: [] }];
  await runSpecialist({
    agentId: "finance", mission: "Note les dépenses.", model: "test", today: "09/12/2026", toolRegistry: { list: () => [] }, extraTools,
    heldTools: ["enregistrer_mouvement_caisse"], heldThresholds: { enregistrer_mouvement_caisse: 500 },
    holdCall: async (tool, args) => (held.push(args.montant), { ok: true, en_attente: "n° 1" }),
    callModel: async () => turns.shift()
  });
  assert.deepEqual(ran, [300]);
  assert.deepEqual(held, [900]);
});

test("the thresholds are kept with the held tools, and only for them", async () => {
  const config = createMemoryAgentConfig({ clock, agents: SPECIALIST_IDS });
  assert.deepEqual((await config.settings("finance")).heldTools, [], "H-KIDS: nothing held until the direction says so");
  const saved = await config.save("finance", { heldTools: ["enregistrer_mouvement_caisse"], heldThresholds: { enregistrer_mouvement_caisse: "750", fixer_budget: 100 } });
  assert.deepEqual(saved.heldThresholds, { enregistrer_mouvement_caisse: 750 }, "a tool not held keeps no threshold");
  await assert.rejects(config.save("finance", { heldThresholds: { enregistrer_mouvement_caisse: -1 } }), /un montant de 0 ou plus/);
  assert.deepEqual((await config.save("finance", { tone: "concis" })).heldThresholds, { enregistrer_mouvement_caisse: 750 }, "what is not given stays");
});

test("a new company starts with its sensitive actions held for validation", () => {
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", `
    const { createMemoryAgentConfig, DEFAULT_HELD_TOOLS } = await import(${JSON.stringify(new URL("../src/agent/agent-config.js", import.meta.url).href)});
    const config = createMemoryAgentConfig({ agents: ["finance"] });
    console.log(JSON.stringify({ held: (await config.settings("finance")).heldTools, defaults: DEFAULT_HELD_TOOLS }));`], {
    env: { ...process.env, COMPANY_NAME: "Cabinet Atlas SARL", COMPANY_SETTINGS_PATH: "C:/nonexistent/entreprise.json" },
    encoding: "utf8"
  });
  assert.equal(run.status, 0, run.stderr);
  const seen = JSON.parse(run.stdout.trim().split("\n").at(-1));
  assert.deepEqual(seen.held, seen.defaults);
  assert.ok(seen.held.includes("annuler_mouvement_caisse") && seen.held.includes("creer_automatisation"));
});

test("the direction sets the services in the cockpit; the rights view shows them", async (t) => {
  const { InMemoryRepository } = await import("../src/index.js");
  const { buildAuthenticatedApi } = await import("../test-support/api-auth.js");
  const repository = new InMemoryRepository();
  const { app, inject } = await buildAuthenticatedApi({ repository });
  t.after(() => app.close());
  const operator = await buildAuthenticatedApi({ repository, role: "operator", userId: "operateur" });
  t.after(() => operator.app.close());
  const services = [{ name: "Ventes Fès", members: ["Sara Alami", "karim@exemple.ma"] }];
  assert.equal((await operator.inject({ method: "PUT", url: "/api/rights/services", payload: { services } })).statusCode, 403);
  const refused = await inject({ method: "PUT", url: "/api/rights/services", payload: { services: [{ name: "", members: ["Sara"] }] } });
  assert.equal(refused.statusCode, 400);
  const saved = await inject({ method: "PUT", url: "/api/rights/services", payload: { services } });
  assert.equal(saved.statusCode, 200);
  assert.deepEqual(saved.json().services, services);
  assert.ok(saved.json().scopes.equipe);
  assert.deepEqual((await inject({ method: "GET", url: "/api/rights" })).json().services, services);
});
