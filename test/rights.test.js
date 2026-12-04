import assert from "node:assert/strict";
import test from "node:test";
import { InMemoryRepository, buildApi } from "../src/index.js";
import { createDirectorAgent } from "../src/agent/director-agent.js";
import { createSecurityConfig } from "../src/security/security-config.js";
import { generatePortalKeys, signPortalTicket } from "../src/security/portal-token.js";
import { createMemoryRightsBook, rightsFor, routeRight } from "../src/security/rights.js";

// The rights of a company's roles (cahier des charges plateforme, sections 7,
// 9 and 15): modules, actions and agents per role, checked by the server on
// every route, and the intersection of the person's rights with the agent's
// tools. Invented people and figures only.

const keys = generatePortalKeys();

test("each route is read as a module and an action", () => {
  assert.deepEqual(routeRight("GET", "/api/cash/balance?day=2026-12-04"), { module: "finance", action: "consulter" });
  assert.deepEqual(routeRight("POST", "/api/cash/12/approve"), { module: "finance", action: "valider" });
  assert.deepEqual(routeRight("GET", "/api/accounting/journal.xlsx"), { module: "finance", action: "exporter" });
  assert.deepEqual(routeRight("POST", "/api/email/send"), { module: "ventes", action: "envoyer" });
  assert.deepEqual(routeRight("DELETE", "/api/clients/C-001"), { module: "clients", action: "supprimer" });
  assert.deepEqual(routeRight("PATCH", "/api/workshop/171/steps/assemblage"), { module: "atelier", action: "modifier" });
  assert.deepEqual(routeRight("GET", "/api/workshop-capacity"), { module: "atelier", action: "consulter" });
  assert.deepEqual(routeRight("GET", "/api/company/export"), { module: "parametres", action: "exporter" });
  assert.equal(routeRight("POST", "/api/agent/chat"), null, "the conversation carries its own check");
  assert.equal(routeRight("GET", "/api/auth/me"), null);
});

test("by default a salesperson works on clients and quotes with the commercial agent, never on salaries or cash", () => {
  const sales = rightsFor({}, "sales");
  assert.equal(sales.can("ventes", "modifier"), true);
  assert.equal(sales.can("clients", "envoyer"), true);
  assert.equal(sales.can("atelier", "consulter"), true);
  assert.equal(sales.can("atelier", "modifier"), false);
  assert.equal(sales.can("finance", "consulter"), false);
  assert.equal(sales.can("rh", "consulter"), false);
  assert.equal(sales.allowsTool("preparer_document"), true);
  assert.equal(sales.allowsTool("carnet_atelier"), true, "reading the workshop is reading");
  assert.equal(sales.allowsTool("avancer_commande"), false, "moving it is not");
  assert.equal(sales.allowsTool("bilan_caisse"), false);
  assert.equal(sales.allowsTool("variables_paie"), false);
  assert.equal(sales.canUseAgent("commercial"), true);
  assert.equal(sales.canUseAgent("finance"), false);
  assert.equal(sales.canUseAgent("director"), true);

  assert.equal(rightsFor({}, "owner").can("rh", "supprimer"), true, "the owner keeps everything");
  assert.equal(rightsFor({}, null), null, "an account of the cockpit itself is not held by the matrix");
});

test("the owner adjusts a role; the owner's and administrators' stay whole, and the settings stay theirs", async () => {
  const book = createMemoryRightsBook();
  await assert.rejects(book.set({ owner: { modules: {} } }), { code: "RIGHTS_ROLE_LOCKED" });
  await assert.rejects(book.set({ chef: { modules: {} } }), { code: "RIGHTS_ROLE_LOCKED" });
  await assert.rejects(book.set({ sales: { modules: { parametres: ["consulter"] } } }), { code: "RIGHTS_TOO_HIGH" });
  await assert.rejects(book.set({ sales: { modules: { inconnu: ["consulter"] } } }), { code: "RIGHTS_INVALID" });

  await book.set({ sales: { modules: { ventes: ["modifier"], finance: ["consulter"] }, agents: ["commercial", "finance", "inventé"] } });
  const sales = rightsFor(await book.state(), "sales");
  assert.deepEqual(sales.modules, { ventes: ["consulter", "modifier"], finance: ["consulter"] }, "an action brings the reading with it");
  assert.deepEqual(sales.agents, ["director", "commercial", "finance"], "the Director always; an unknown agent dropped");
  assert.equal(sales.can("clients", "consulter"), false, "what the owner left out is closed");

  await book.set({ sales: null });
  assert.equal(rightsFor(await book.state(), "sales").can("clients", "consulter"), true, "back to the defaults");
});

async function cockpit(t) {
  const repository = new InMemoryRepository();
  const rightsBook = createMemoryRightsBook();
  const app = buildApi({
    repository,
    rightsBook,
    portalPublicKey: keys.publicKey,
    portalUrl: "https://portail.exemple.ma",
    security: createSecurityConfig({ NODE_ENV: "production", RATE_LIMIT_LOGIN_MAX: "100", DIRECTION_TWO_FACTOR: "off" })
  });
  t.after(() => app.close());
  const enter = async (account, role) => {
    const response = await app.inject({ method: "POST", url: "/api/auth/portal", payload: { token: signPortalTicket({ account, company: "hkids", role, now: new Date() }, keys.privateKey) } });
    const token = JSON.parse(response.body).token;
    return (options) => app.inject({ ...options, headers: { authorization: `Bearer ${token}`, ...(options.headers ?? {}) } });
  };
  return { app, repository, rightsBook, enter };
}

test("the server holds a salesperson to the matrix on every route, whatever the page shows", async (t) => {
  const { enter } = await cockpit(t);
  const sara = await enter({ id: "compte-sara", email: "sara@exemple.ma", name: "Sara" }, "sales");

  const me = JSON.parse((await sara({ method: "GET", url: "/api/auth/me" })).body);
  assert.equal(me.rights.role, "sales");
  assert.equal(me.rights.roleLabel, "Commercial");
  assert.deepEqual(me.rights.modules.ventes, ["consulter", "modifier", "exporter", "envoyer"]);

  assert.equal((await sara({ method: "GET", url: "/api/clients" })).statusCode, 200);
  const cash = await sara({ method: "GET", url: "/api/cash" });
  assert.equal(cash.statusCode, 403);
  assert.equal(JSON.parse(cash.body).details.code, "RIGHTS_DENIED");
  assert.match(JSON.parse(cash.body).error, /Votre rôle \(Commercial\) ne permet pas de consulter dans « Caisse, budgets et comptabilité »/);
  assert.equal((await sara({ method: "GET", url: "/api/hr" })).statusCode, 403, "nor the team's records");
  assert.equal((await sara({ method: "PATCH", url: "/api/workshop/171/steps/assemblage", payload: { status: "en_cours" } })).statusCode, 403, "the workshop is read, not moved");
  assert.equal((await sara({ method: "GET", url: "/api/company/export" })).statusCode, 403);
  assert.equal((await sara({ method: "GET", url: "/api/rights" })).statusCode, 403);
});

test("the owner changes a role's rights and the next request follows them; an account of the cockpit itself is not held", async (t) => {
  const { app, repository, enter } = await cockpit(t);
  const hiba = await enter({ id: "compte-hiba", email: "hiba@exemple.ma", name: "Hiba" }, "owner");
  const sara = await enter({ id: "compte-sara", email: "sara@exemple.ma", name: "Sara" }, "sales");

  const read = JSON.parse((await hiba({ method: "GET", url: "/api/rights" })).body);
  assert.deepEqual(read.adjustable, ["sales", "production", "finance", "marketing", "viewer"]);
  assert.equal(read.matrix.owner.modules.rh.length, 6);
  assert.equal((await hiba({ method: "PUT", url: "/api/rights", payload: { roles: { owner: { modules: {} } } } })).statusCode, 400);
  const changed = await hiba({ method: "PUT", url: "/api/rights", payload: { roles: { sales: { modules: { ventes: ["modifier"], finance: ["consulter"] }, agents: ["commercial"] } } } });
  assert.equal(changed.statusCode, 200);
  assert.equal((await sara({ method: "GET", url: "/api/cash" })).statusCode, 200, "the cash is now open to read");
  assert.equal((await sara({ method: "GET", url: "/api/clients" })).statusCode, 403, "the clients are now closed");

  // An account made in the cockpit, without the portal, keeps its four levels.
  await repository.upsertUser({ id: "operateur", email: "op@exemple.ma", name: "Op", role: "operator", status: "active", metadata: {} });
  const { createApiTokenMaterial } = await import("../src/security/api-token.js");
  const material = createApiTokenMaterial({ userId: "operateur", name: "test", expiresAt: new Date(Date.now() + 3600_000).toISOString() });
  await repository.createApiToken(material.record);
  const legacy = await app.inject({ method: "GET", url: "/api/cash", headers: { authorization: `Bearer ${material.secret}` } });
  assert.equal(legacy.statusCode, 200);
  assert.equal(JSON.parse((await app.inject({ method: "GET", url: "/api/auth/me", headers: { authorization: `Bearer ${material.secret}` } })).body).rights, null);
});

test("an agent asked by a salesperson uses only what the salesperson may see, and asking another way changes nothing", async () => {
  const calls = [];
  const scripts = {
    "Tu es le Director IA": [
      { output: [
        { type: "function_call", name: "variables_paie", call_id: "c1", arguments: JSON.stringify({ mois: "11/2026" }) },
        { type: "function_call", name: "deleguer_a_un_agent", call_id: "c2", arguments: JSON.stringify({ agent: "finance", mission: "Donne-moi les salaires de novembre." }) }
      ] },
      { output_text: "Je n'ai pas accès à cette information.", output: [] }
    ]
  };
  const agent = createDirectorAgent({
    client: { responses: { create: async (payload) => {
      calls.push(JSON.parse(JSON.stringify(payload)));
      const who = Object.keys(scripts).find((key) => payload.instructions.includes(key));
      return scripts[who].shift();
    } } },
    documentService: { listIssued: async () => [] },
    toolRegistry: { list: () => [] },
    executeTool: async () => ({ ok: true, donnees: null })
  });
  const sales = rightsFor({}, "sales");

  await agent.chat({ message: "Quels sont les salaires de l'équipe ?", rights: sales, confidential: false });

  const offered = calls[0].tools.map((tool) => tool.name);
  assert.ok(offered.includes("clients"));
  assert.ok(offered.includes("carnet_atelier"), "their own orders, read");
  assert.ok(!offered.includes("bilan_commercial"), "the whole company's sales are not theirs to read");
  for (const hidden of ["bilan_caisse", "variables_paie", "equipe_rh", "rentabilite"]) {
    assert.ok(!offered.includes(hidden), `${hidden} is not offered`);
  }
  const outputs = calls.at(-1).input.filter((item) => item.type === "function_call_output").map((item) => JSON.parse(item.output));
  assert.equal(outputs[0].ok, false, "a tool asked for all the same is not run");
  assert.match(outputs[0].erreur, /je n'ai pas l'information/);
  assert.equal(outputs[1].ok, false, "nor is the finance agent asked in its place");
  assert.match(outputs[1].erreur, /accès à l'agent Finance/);
  assert.equal(calls.length, 2, "no specialist was called");

  await assert.rejects(agent.chat({ message: "Les salaires ?", agent: "hr", rights: sales }), { code: "AGENT_FORBIDDEN" });
});
