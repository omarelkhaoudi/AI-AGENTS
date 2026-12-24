import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { InMemoryRepository } from "../src/index.js";
import { createMemoryAgentConfig } from "../src/agent/agent-config.js";
import { SPECIALIST_IDS, runSpecialist } from "../src/agent/agent-team.js";
import { createAutomation } from "../src/agent/automation.js";
import { buildAuthenticatedApi } from "../test-support/api-auth.js";

// The direction's general stop (cahier des charges WhatsApp, sections 12 and
// 16: « bouton d'arrêt des automatisations », « arrêt des nouvelles
// automatisations »).

const clock = () => new Date("2026-12-17T10:00:00Z");
const call = (name, args, id) => ({ output: [{ type: "function_call", name, call_id: id, arguments: JSON.stringify(args) }] });

test("the direction alone stops everything and starts it again; everyone sees it, and each change is in the security log", async (t) => {
  const repository = new InMemoryRepository();
  const agentConfigStore = createMemoryAgentConfig({ clock, agents: SPECIALIST_IDS });
  const { app, inject } = await buildAuthenticatedApi({ repository, agentConfigStore, clock });
  t.after(() => app.close());
  const operator = await buildAuthenticatedApi({ repository, agentConfigStore, clock, role: "operator", userId: "operateur" });
  t.after(() => operator.app.close());

  assert.deepEqual(JSON.parse((await operator.inject({ method: "GET", url: "/api/agents/stop" })).body), { stopped: false, at: null, by: null, canChange: false });
  assert.equal((await operator.inject({ method: "PUT", url: "/api/agents/stop", payload: { stopped: true } })).statusCode, 403);
  assert.equal((await inject({ method: "PUT", url: "/api/agents/stop", payload: { stopped: "oui" } })).statusCode, 400);

  const stopped = await inject({ method: "PUT", url: "/api/agents/stop", payload: { stopped: true } });
  assert.equal(stopped.statusCode, 200);
  assert.equal(JSON.parse(stopped.body).stopped, true);
  const seen = JSON.parse((await operator.inject({ method: "GET", url: "/api/agents/stop" })).body);
  assert.deepEqual([seen.stopped, seen.at, seen.canChange], [true, "2026-12-17T10:00:00.000Z", false], "the team sees it, without the button");

  assert.equal(JSON.parse((await inject({ method: "PUT", url: "/api/agents/stop", payload: { stopped: false } })).body).stopped, false);
  const logged = (await repository.listAuditEvents()).filter((event) => event.type.startsWith("automations_")).map((event) => event.type);
  assert.deepEqual(logged, ["automations_stopped", "automations_resumed"]);
});

test("under the stop, no rule starts and says so, and the actions waiting for their day leave only once it is lifted", async () => {
  let now = new Date("2026-12-17T09:00:00Z");
  let halted = false;
  const done = [];
  const executors = { informer: async (input) => done.push(["informer", input.text]), task: async (input) => done.push(["task", input.text]) };
  const automation = createAutomation({ executors, agents: SPECIALIST_IDS, clock: () => now, halted: async () => halted });
  await automation.create({
    event: "devis_accepte",
    actions: [
      { kind: "informer_agent", agent: "production", text: "BC {numero} à planifier." },
      { kind: "tache_equipe", agent: "finance", text: "Relancer le paiement du BC {numero}.", delayDays: 2 }
    ]
  });
  await (await automation.emit("devis_accepte", { numero: "170" })).done;
  assert.deepEqual(done, [["informer", "BC 170 à planifier."]]);

  halted = true;
  const during = await automation.emit("devis_accepte", { numero: "171" });
  await during.done;
  assert.equal(during.started, 0);
  assert.equal(done.length, 1, "nothing ran");
  assert.equal((await automation.runs())[0].text, "Arrêt général : la règle ne s'est pas déclenchée.");

  now = new Date("2026-12-20T09:00:00Z");
  assert.equal(await automation.tick(), 0, "the reminder of the BC 170 waits");
  assert.equal((await automation.queue()).length, 1);

  halted = false;
  assert.equal(await automation.tick(), 1);
  assert.deepEqual(done.at(-1), ["task", "Relancer le paiement du BC 170."]);
});

test("the server's automations follow the stop the direction set in the cockpit", async (t) => {
  const agentConfigStore = createMemoryAgentConfig({ clock, agents: SPECIALIST_IDS });
  const { app, inject } = await buildAuthenticatedApi({ repository: new InMemoryRepository(), agentConfigStore, clock });
  t.after(() => app.close());
  await app.automation.create({ event: "devis_accepte", actions: [{ kind: "informer_agent", agent: "production", text: "BC {numero} à planifier." }] });

  await inject({ method: "PUT", url: "/api/agents/stop", payload: { stopped: true } });
  assert.equal((await app.automation.emit("devis_accepte", { numero: "172" })).started, 0);
  await inject({ method: "PUT", url: "/api/agents/stop", payload: { stopped: false } });
  assert.equal((await app.automation.emit("devis_accepte", { numero: "173" })).started, 1);
});

test("under the stop, an agent's action waits for the direction even when it would run alone, and its readings still run", async () => {
  const ran = [];
  const held = [];
  const extraTools = [
    { tool: { type: "function", name: "enregistrer_mouvement_caisse", parameters: { properties: { montant: { type: "number" } } } }, run: async (args) => (ran.push(args.montant), { ok: true }) },
    { tool: { type: "function", name: "bilan_caisse", parameters: { properties: {} } }, run: async () => (ran.push("bilan"), { ok: true }) }
  ];
  const turns = [call("bilan_caisse", {}, "a"), call("enregistrer_mouvement_caisse", { montant: 300 }, "b"), { output_text: "Gardé.", output: [] }];
  await runSpecialist({
    agentId: "finance", mission: "Note 300 DH.", model: "test", today: "17/12/2026", toolRegistry: { list: () => [] }, extraTools,
    heldTools: [], stopped: true,
    holdCall: async (tool, args) => (held.push(args.montant), { ok: true, en_attente: "n° 1" }),
    callModel: async () => turns.shift()
  });
  assert.deepEqual(ran, ["bilan"]);
  assert.deepEqual(held, [300]);
});

test("the cockpit shows the stop to everyone and gives its button to the direction", async () => {
  const page = await readFile(new URL("../src/frontend/index.html", import.meta.url), "utf8");
  const script = await readFile(new URL("../src/frontend/app.js", import.meta.url), "utf8");
  assert.match(page, /id="stop-banner"[^>]*hidden/);
  assert.match(script, /"\/api\/agents\/stop"/);
  assert.match(script, /Tout arrêter/);
  assert.match(script, /stopCard\(\) \+ autonomyCard\(\) \+ directorCard\(\)/);
});
