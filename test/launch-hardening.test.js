import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { InMemoryRepository } from "../src/index.js";
import { buildApi } from "../src/api/server.js";
import { createMemoryAgentConfig } from "../src/agent/agent-config.js";
import { SPECIALIST_IDS } from "../src/agent/agent-team.js";
import { createMemoryCashBook } from "../src/agent/cash-book.js";
import { createMemoryClientBook } from "../src/agent/client-book.js";
import { createMemoryStockBook } from "../src/agent/stock-book.js";
import { createMemoryTeamBook } from "../src/agent/team-book.js";
import { vatPercent } from "../src/documents/document-labels.js";
import { HkidsDocumentService } from "../src/documents/document-service.js";
import { createApiTokenMaterial } from "../src/security/api-token.js";
import { generatePortalKeys, signPortalNotice, signPortalTicket } from "../src/security/portal-token.js";

// What the checks before the launch found (cahier des charges de refonte,
// section 10), each with the way it was reached. Invented people only.

const call = (name, args, id = name) => ({ type: "function_call", name, call_id: id, arguments: JSON.stringify(args) });
const turn = (...calls) => ({ output: calls, output_text: "" });
const say = (text) => ({ output: [], output_text: text });

async function cockpit(t, { answers = [], ...options } = {}) {
  const dir = await mkdtemp(join(tmpdir(), "lancement-"));
  const repository = options.repository ?? new InMemoryRepository();
  const clock = () => new Date();
  const keys = generatePortalKeys();
  const books = {
    cashBook: createMemoryCashBook({ clock }),
    clientBook: createMemoryClientBook({ clock }),
    stockBook: createMemoryStockBook({ clock }),
    teamBook: createMemoryTeamBook({ clock, agents: SPECIALIST_IDS }),
    agentConfigStore: createMemoryAgentConfig({ clock, agents: SPECIALIST_IDS })
  };
  const agentClient = { responses: { create: async () => {
    const next = answers.shift() ?? say("ok");
    if (next instanceof Error) {
      throw next;
    }
    return next;
  } } };
  const app = buildApi({ repository, clock, companyId: "hkids", dataDir: dir, archiveDir: join(dir, "archive"), documentService: new HkidsDocumentService({ repository, outputDir: dir }), portalPublicKey: keys.publicKey, agentClient, ...books, ...options });
  t.after(async () => {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  });
  const own = async (id, role) => {
    await repository.upsertUser({ id, name: id, email: `${id}@exemple.ma`, role, status: "active", metadata: {} });
    const material = createApiTokenMaterial({ userId: id, name: id });
    await repository.createApiToken(material.record);
    return material.secret;
  };
  const enter = async (role, { id = `compte-${role}`, email = `${role}@exemple.ma` } = {}) => {
    const token = signPortalTicket({ account: { id, email, name: role }, company: "hkids", role, now: clock() }, keys.privateKey);
    const answer = await app.inject({ method: "POST", url: "/api/auth/portal", payload: { token } });
    assert.equal(answer.statusCode, 200, answer.body);
    return answer.json().token;
  };
  const ask = (token, method, url, payload) => app.inject({ method, url, headers: token ? { authorization: `Bearer ${token}` } : {}, ...(payload === undefined ? {} : { payload }) });
  return { app, repository, keys, books, own, enter, ask, clock };
}

test("an address written with codes meets the same rights as the plain one", async (t) => {
  const { enter, ask } = await cockpit(t);
  const sales = await enter("sales");
  const finance = await enter("finance");
  for (const [who, method, plain, coded, payload] of [
    [sales, "GET", "/api/hr", "/api/%68r"],
    [sales, "POST", "/api/cash", "/api/%63ash", { kind: "sortie", amount: 10, category: "transport" }],
    [finance, "PUT", "/api/rights", "/api/%72ights", { roles: {} }],
    [finance, "PUT", "/api/company/profile", "/api/%63ompany/profile", { city: "Fès" }]
  ]) {
    for (const url of [plain, coded]) {
      const answer = await ask(who, method, url, payload);
      assert.equal(answer.statusCode, 403, `${method} ${url} : ${answer.body}`);
    }
  }
});

test("the portal closes an account the cockpit already had before the portal", async (t) => {
  const { app, repository, keys, own, enter, ask } = await cockpit(t);
  const before = await own("ancien", "leader");
  // An account with its own way in, found again by its address.
  await repository.setUserPassword("ancien", "aucun-mot-de-passe");
  const session = await enter("admin", { id: "cpt-ancien", email: "ancien@exemple.ma" });
  const token = signPortalNotice({ accountId: "cpt-ancien", company: "hkids", use: "revoke", now: new Date() }, keys.privateKey);
  const closed = await app.inject({ method: "POST", url: "/api/auth/portal/revoke", payload: { token } });
  assert.ok(closed.json().closed >= 2, closed.body);
  assert.equal((await ask(session, "GET", "/api/cash")).statusCode, 401);
  assert.equal((await ask(before, "GET", "/api/cash")).statusCode, 401);
});

test("a held action validated twice runs once", async (t) => {
  const { books, own, ask } = await cockpit(t);
  const leader = await own("direction", "leader");
  await books.stockBook.addItem({ name: "MDF 18 mm", unit: "panneau", minimum: 2, by: "test" });
  await books.stockBook.record({ item: "MDF 18 mm", kind: "entree", quantity: "20", unitCost: "100", by: "test" });
  const args = { matiere: "MDF 18 mm", type: "sortie", quantite: 5, date: "", bon_commande: "", fournisseur: "", prix_unitaire_ht: "", note: "casse" };
  const held = await books.agentConfigStore.holdAction("purchasing", { tool: "mouvement_stock", args });
  const decide = (decision) => ask(leader, "POST", `/api/agents/held/${held.number}/decision`, { decision });
  const answers = await Promise.all([decide("valider"), decide("valider"), decide("refuser")]);
  assert.deepEqual(answers.map((answer) => answer.statusCode).sort(), [200, 409, 409]);
  assert.equal((await books.stockBook.overview()).items[0].onHand, 15);
  assert.equal((await books.agentConfigStore.heldAction(held.number)).status, "executee");
});

test("the chat removes no client sheet for someone the cockpit refuses it to", async (t) => {
  const removal = () => turn(call("fiche_client", { action: "retirer", fiche: "1", note: "" }));
  const { books, own, ask } = await cockpit(t, { answers: [removal(), say("Non."), removal(), say("Retirée.")] });
  await books.clientBook.add({ name: "Mme Alami", phone: "0612345678" });
  const operator = await own("operateur", "operator");
  assert.equal((await ask(operator, "POST", "/api/agent/chat", { message: "Retire la fiche 1" })).statusCode, 200);
  assert.equal((await books.clientBook.list()).length, 1);
  await ask(await own("direction", "leader"), "POST", "/api/agent/chat", { message: "Retire la fiche 1" });
  assert.equal((await books.clientBook.list()).length, 0);
});

test("the AI failing after an action says what was already done", async (t) => {
  const exit = call("mouvement_stock", { matiere: "MDF", type: "entree", quantite: 5, date: "", bon_commande: "", fournisseur: "", prix_unitaire_ht: "", note: "" });
  const { books, own, ask } = await cockpit(t, { answers: [turn(exit), Object.assign(new Error("upstream"), { status: 400 })] });
  await books.stockBook.addItem({ name: "MDF", unit: "panneau", by: "test" });
  const answer = await ask(await own("direction", "leader"), "POST", "/api/agent/chat", { message: "5 panneaux reçus" });
  assert.equal(answer.statusCode, 200, answer.body);
  assert.match(answer.json().reply, /ont déjà été lancées : mouvement stock/);
  assert.equal((await books.stockBook.overview()).items[0].onHand, 5);
});

test("a database that does not answer signs nobody out", async (t) => {
  const repository = new InMemoryRepository();
  const { own, ask } = await cockpit(t, { repository });
  const leader = await own("direction", "leader");
  assert.equal((await ask(leader, "GET", "/api/cash")).statusCode, 200);
  for (const name of ["findApiTokenByHash", "getApiTokenByHash", "getUser"]) {
    if (typeof repository[name] === "function") {
      repository[name] = async () => { throw Object.assign(new Error("connect ECONNREFUSED 10.0.0.5"), { code: "P1001" }); };
    }
  }
  const down = await ask(leader, "GET", "/api/cash");
  assert.equal(down.statusCode, 503, down.body);
  assert.doesNotMatch(down.body, /10\.0\.0\.5/);
});

test("the cockpit's files are sent again only when they changed", async (t) => {
  const { app } = await cockpit(t);
  const first = await app.inject({ url: "/app/app.js" });
  const again = await app.inject({ url: "/app/app.js", headers: { "if-none-match": first.headers.etag } });
  assert.equal(again.statusCode, 304);
  assert.equal(again.body, "");
});

test("a document writes the rate it was counted with, and stock is valued at its exact cost", async (t) => {
  assert.equal(vatPercent({ totals: { tvaRate: 0.2 } }), "20");
  assert.equal(vatPercent({ totals: { tvaRate: 0.055 } }), "5,5");
  assert.equal(vatPercent({ tvaRate: 0 }), "0");
  const { books } = await cockpit(t);
  await books.stockBook.addItem({ name: "Vis", unit: "pièce", by: "test" });
  await books.stockBook.record({ item: "Vis", kind: "entree", quantity: "10000", unitCost: "0.035", by: "test" });
  assert.equal((await books.stockBook.overview()).items[0].value, 350);
});
