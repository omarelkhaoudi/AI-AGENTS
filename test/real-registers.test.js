import assert from "node:assert/strict";
import test from "node:test";
import { InMemoryRepository } from "../src/index.js";
import { REGISTER_REPLACES, readToolsFor } from "../src/agent/agent-team.js";
import { owed } from "../src/agent/analysis-tools.js";
import { receivables } from "../src/agent/business-analysis.js";
import { createMemoryCashBook } from "../src/agent/cash-book.js";
import { materialNeeds } from "../src/agent/material-needs.js";
import { createMemoryStockBook } from "../src/agent/stock-book.js";
import { runStockTool } from "../src/agent/stock-tools.js";
import { createMvpToolRegistry } from "../src/tools/mvp-tools.js";
import { buildAuthenticatedApi } from "../test-support/api-auth.js";

// Créances, planning and besoins matières come from the cockpit's own
// registers. Every name and figure below is invented.

const clock = () => new Date("2026-12-10T09:00:00Z");

const order = (number, values) => ({
  number, date: "01/12/2026", client: "Client Exemple", object: "Lit cabane", quoteNumber: null, invoices: [], invoiced: 0, received: 0,
  finished: false, status: "en cours", steps: [], technicalSheets: [], ...values
});

const SHEET = { id: "s1", version: 2, status: "valide", data: { title: "Meuble exemple", units: "mm", parts: [
  { ref: "P01", name: "Tablette", length: 600, width: 250, thickness: 18, quantity: 3, material: "Panneau mélaminé", grain: true, stock: { length: 2440, width: 1220, margin: 10, kerf: 3.2 }, operations: [{ type: "sciage_panneaux" }] },
  { ref: "P02", name: "Tasseau", length: 700, width: 35, thickness: 25, quantity: 2, material: "Hêtre", operations: [{ type: "rabotage" }] }
] } };

test("what clients owe is read from the orders, the invoices, the receipts and the cash book", () => {
  const orders = [
    // Deposit invoiced, paid in cash against the quote: nothing due yet.
    order("171", { totalTtc: 4500, quoteNumber: "170", invoices: ["12"], invoiced: 2700 }),
    // Deposit invoiced, half of it received by a receipt: the rest is due.
    order("172", { client: "Autre Client Exemple", totalTtc: 10000, invoices: ["13"], invoiced: 6000, received: 3000 }),
    // Installed, nothing invoiced beyond the deposit: all that is left is due.
    order("173", { totalTtc: 2000, invoiced: 1200, received: 1200, finished: true, status: "livrée et installée" }),
    // Paid in full: not a receivable.
    order("174", { totalTtc: 1000, invoiced: 1000, received: 1000, finished: true }),
    order("175", { totalTtc: null })
  ];
  const entries = [
    { kind: "entree", amount: 2700, quoteNumber: "170", orderNumber: "", day: "2026-12-02" },
    { kind: "entree", amount: 999, quoteNumber: "", orderNumber: "172", day: "2026-12-02", cancelled: { reason: "erreur" } }
  ];
  const result = receivables(orders, entries);

  assert.deepEqual(result.lines.map((line) => [line.order, line.paid, line.owed, line.due]), [["172", 3000, 7000, 3000], ["173", 1200, 800, 800], ["171", 2700, 1800, 0]]);
  assert.equal(result.owed, 9600);
  assert.equal(result.due, 3800);
  assert.deepEqual(result.byClient.map((client) => [client.client, client.owed, client.due]), [["Autre Client Exemple", 7000, 3000], ["Client Exemple", 2600, 800]]);
  assert.deepEqual(result.unread, ["175"]);
  assert.equal(result.lines.find((line) => line.order === "171").notInvoiced, 1800);
});

test("the creances tool answers from the registers, and says when there is nothing", async () => {
  const cash = createMemoryCashBook({ clock });
  const book = [];
  const context = { books: { cash }, workshop: { book: async () => book }, clock };
  assert.match((await owed(context)).info, /Aucun bon de commande/);

  book.push(order("172", { totalTtc: 10000, invoices: ["13"], invoiced: 6000, received: 3000 }));
  const answer = await owed(context);
  assert.match(answer.source, /données réelles/);
  assert.equal(answer.reste_a_encaisser, "7 000 DH");
  assert.equal(answer.dont_du_maintenant, "3 000 DH");
  assert.match(answer.par_commande[0], /BC 172 .* facturé 6 000 DH \(facture n° 13\) ; reçu 3 000 DH ; reste 7 000 DH ; dû maintenant 3 000 DH \(facturé et non payé\) ; pas encore facturé 4 000 DH/);
  assert.match(answer.methode, /Aucune date d'échéance n'est supposée/);

  assert.equal((await owed({ books: {}, workshop: null })).ok, false, "without the registers the tool says it does not know");
});

test("material needs come from the validated technical sheets, beside what the stock register holds", async () => {
  const stock = createMemoryStockBook({ clock });
  await stock.addItem({ name: "Panneau mélaminé", unit: "panneau", minimum: null, supplier: "Fournisseur Exemple", leadTimeDays: 5, by: "direction" });
  const orders = [
    order("171", { technicalSheets: [SHEET] }),
    order("172", { technicalSheets: [{ ...SHEET, status: "a_valider" }] }),
    order("173", {}),
    order("174", { technicalSheets: [SHEET], finished: true })
  ];
  const needs = materialNeeds(orders, await stock.overview());

  assert.deepEqual(needs.orders.map((entry) => entry.number), ["171"], "only an order still in the workshop, with a validated sheet");
  assert.deepEqual(needs.unknown.map((entry) => [entry.number, entry.why]), [["172", "fiche technique pas encore validée"], ["173", "pas de fiche technique"]]);
  const [beech, panel] = needs.materials;
  assert.deepEqual([panel.material, panel.pieces, panel.panels, panel.missing], ["Panneau mélaminé", 3, 1, 1], "one panel by the sheet's nesting, none in stock");
  assert.deepEqual([beech.material, beech.pieces, beech.panels, beech.item, beech.missing], ["Hêtre", 2, null, null, null], "a material the register does not carry is not compared");

  await stock.record({ item: "Panneau mélaminé", kind: "entree", quantity: 4, by: "direction" });
  await stock.record({ item: "Panneau mélaminé", kind: "sortie", quantity: 1, orderNumber: "171", by: "direction" });
  const after = materialNeeds(orders, await stock.overview());
  assert.equal(after.materials.find((entry) => entry.material === "Panneau mélaminé").missing, 0);
  assert.equal(after.orders[0].taken[0].quantity, 1, "what was already taken out for the order is told");
});

test("the besoins_matieres tool tells what is needed, what is unknown and never estimates", async () => {
  const stock = createMemoryStockBook({ clock });
  const book = [order("171", { technicalSheets: [SHEET] }), order("173", {})];
  const context = { books: { stock }, workshop: { book: async () => book } };
  const answer = await runStockTool("besoins_matieres", {}, context, "purchasing");

  assert.equal(answer.ok, true);
  assert.match(answer.source, /données réelles/);
  assert.match(answer.par_matiere.join("\n"), /Panneau mélaminé : 3 pièce\(s\) pour le\(s\) BC 171 ; 1 panneau\(x\) d'après le calepinage ; absente du registre de stock sous ce nom/);
  assert.match(answer.par_commande[0].commande, /BC 171 .* fiche technique v2/);
  assert.deepEqual(answer.besoin_inconnu, ["BC 173 (Client Exemple, Lit cabane) : pas de fiche technique"]);
  assert.match(answer.registre_stock, /vide/);
  assert.equal(JSON.stringify(answer).includes("Demo"), false);

  assert.equal((await runStockTool("besoins_matieres", {}, { books: { stock } }, "purchasing")).ok, false);
  assert.match((await runStockTool("besoins_matieres", {}, { books: { stock }, workshop: { book: async () => [] } }, "purchasing")).info, /Aucune commande n'est à l'atelier/);
});

test("a demonstration tool is withheld where a register covers its subject, and kept when it reads the company's own records", () => {
  const registry = createMvpToolRegistry({});
  const ids = (agent, replaced) => readToolsFor(agent, registry, { replaced }).map((tool) => tool.id);

  for (const [agent, tools] of Object.entries(REGISTER_REPLACES)) {
    for (const tool of tools) {
      assert.ok(ids(agent, []).includes(tool), `${agent} has ${tool} in the registry`);
      assert.equal(ids(agent, tools).includes(tool), false, `${agent} is not handed ${tool} beside its register`);
    }
  }
  assert.ok(ids("finance", REGISTER_REPLACES.finance).includes("get_revenue_summary"), "what no register replaces stays");

  const fed = { list: () => [{ id: "get_receivables_summary", allowedAgents: ["finance"], requiredPermission: "read_analyze", inputSchema: { properties: { requestId: {} } }, adapter: { getMetadata: () => ({ dataSource: "future_real_data" }) } }] };
  assert.deepEqual(readToolsFor("finance", fed, { replaced: REGISTER_REPLACES.finance }).map((tool) => tool.id), ["get_receivables_summary"]);
});

test("in the cockpit, Finance, Production and Achats are given the registers and not the demonstration figures", async (t) => {
  const { app, inject } = await buildAuthenticatedApi({ repository: new InMemoryRepository() });
  t.after(() => app.close());
  const agents = JSON.parse((await inject({ method: "GET", url: "/api/agents/config" })).body).agents;
  const tools = (id) => agents.find((agent) => agent.id === id).tools.map((tool) => tool.name ?? tool.id ?? tool);

  assert.ok(tools("finance").includes("creances"));
  assert.ok(tools("purchasing").includes("besoins_matieres"));
  assert.ok(tools("production").includes("besoins_matieres"));
  assert.ok(tools("production").includes("capacite_atelier"));
  for (const [agent, replaced] of Object.entries(REGISTER_REPLACES)) {
    for (const tool of replaced) {
      assert.equal(tools(agent).includes(tool), false, `${agent}: ${tool}`);
    }
  }
});
