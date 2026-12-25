import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { HkidsDocumentService, InMemoryRepository } from "../src/index.js";
import { companyRecords } from "../src/agent/company-records.js";
import { checkConsistency } from "../src/agent/consistency.js";
import { createMemoryCashBook } from "../src/agent/cash-book.js";
import { createMemoryFollowUpBook } from "../src/agent/sales-book.js";
import { createMemoryWorkshopStore } from "../src/agent/workshop-book.js";
import { buildAuthenticatedApi } from "../test-support/api-auth.js";

// A company's cockpit (exampleData: false) never reads the invented records:
// the cross-check, the objectives and the company point come from its own
// books, or say that nothing is recorded. Invented clients and figures only.

const EXAMPLES = /atlas|order-|demo aluminum|"demo_mock"/i;
const NOW = new Date("2026-12-15T10:00:00Z");

async function cockpit(t, { issue = false } = {}) {
  const dir = await mkdtemp(join(tmpdir(), "hkids-real-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const repository = new InMemoryRepository();
  const documentService = new HkidsDocumentService({ repository, outputDir: dir });
  const clock = () => NOW;
  const stores = { cashBook: createMemoryCashBook({ clock }), followUpBook: createMemoryFollowUpBook({ clock }), workshopStore: createMemoryWorkshopStore({ clock }) };
  if (issue) {
    const quote = {
      documentType: "quote", documentNumber: "170", date: "02/12/2026", object: "Lit cabane", client: { name: "Client Exemple", address: "Marrakech" },
      items: [{ designation: "Lit cabane 90x190", unit: "U", quantity: 1, unitPriceHt: 3750, amountHt: 3750 }],
      totals: { totalHt: 3750, tva: 750, totalTtc: 4500 }, payment: { method: "virement bancaire", termsRule: "hkids-60-20-20-2026" }
    };
    for (const input of [quote, { ...quote, documentType: "purchase_order", documentNumber: "171", date: "03/12/2026", payment: { termsRule: "hkids-po-50-50" }, specifications: ["Bois clair"], quoteReference: "170" }]) {
      const { previewToken } = await documentService.preview(input);
      await documentService.generate({ ...input, previewToken, userConfirmation: true });
    }
    await stores.workshopStore.updateStep("171", "etude_technique", { status: "en_cours", by: "direction" });
  }
  const payloads = [];
  const answers = {};
  const turns = [["verifier_coherence", {}], ["mesurer_objectif", { indicateur: "ventes_signees", montant: 10000 }], ["point_entreprise", { question: "le point" }]];
  const agentClient = { responses: { create: async (payload) => {
    payloads.push(JSON.stringify(payload));
    if (!payload.instructions.startsWith("Tu es Le Gérant")) {
      return { output_text: "Rien.", output: [] };
    }
    for (const item of payload.input.filter((entry) => entry.type === "function_call_output")) {
      answers[item.call_id] = JSON.parse(item.output);
    }
    const next = [...turns, ["deleguer_a_un_agent", { agent: "marketing", mission: "Le point" }]].find(([name]) => !answers[name]);
    return next ? { output: [{ type: "function_call", name: next[0], call_id: next[0], arguments: JSON.stringify(next[1]) }] } : { output_text: "Voilà.", output: [] };
  } } };
  const { app, inject } = await buildAuthenticatedApi({ repository, documentService, exampleData: false, agentClient, clock, ...stores });
  t.after(() => app.close());
  const response = await inject({ method: "POST", url: "/api/agent/chat", payload: { message: "Fais-moi le point" } });
  assert.equal(response.statusCode, 200, response.body);
  return { answers, everything: payloads.join("\n") + response.body, inject };
}

test("an empty cockpit says that nothing is recorded, and shows no example", async (t) => {
  const { answers, everything, inject } = await cockpit(t);
  assert.equal(answers.verifier_coherence.nombre, 0);
  assert.match(answers.verifier_coherence.remarque, /rien à croiser/);
  assert.equal(answers.mesurer_objectif.realise, 0);
  assert.match(answers.mesurer_objectif.remarque, /encore enregistré/);
  assert.equal(answers.point_entreprise.ok, true);
  assert.doesNotMatch(JSON.stringify(answers), EXAMPLES);
  assert.doesNotMatch(everything, /get_marketing_overview|get_pending_quotes/, "no agent is handed a tool that reads the examples");
  for (const url of ["/api/requests", "/api/director/requests"]) {
    const refused = await inject({ method: "POST", url, payload: { message: "le point" } });
    assert.equal(refused.statusCode, 503);
    assert.equal(refused.json().details.code, "EXAMPLE_DATA_OFF");
  }
});

test("the company's own quote, order and workshop feed the cross-check, the objective and the point", async (t) => {
  const { answers } = await cockpit(t, { issue: true });
  assert.match(answers.verifier_coherence.incoherences[0].constat, /^La commande n° 171 \(Client Exemple\) est en atelier \(en cours\) alors qu'aucun règlement/);
  assert.equal(answers.mesurer_objectif.realise, 4500);
  assert.equal(answers.mesurer_objectif.donnees_de_demonstration, false);
  assert.deepEqual(answers.point_entreprise.source_des_donnees, ["livres du cockpit"]);
  assert.doesNotMatch(JSON.stringify(answers), EXAMPLES);
});

test("a delivery not paid, a refused quote, a purchase for a closed or unknown order are found in the books", () => {
  const order = (number, fields) => ({ number, client: "Client Exemple", date: "03/12/2026", quoteNumber: null, totalTtc: 4500, received: 0, finished: false, status: "en cours", depositWaiver: null, ...fields });
  const issued = [
    { type: "quote", number: "170", date: "02/12/2026", client: "Client Exemple", totalTtc: 4500 },
    { type: "purchase_order", number: "171", date: "03/12/2026", client: "Client Exemple", totalTtc: 4500, quoteReference: "170" }
  ];
  const records = companyRecords({
    issued,
    followUpState: { quotes: { 170: { followUps: [], lost: { day: "2026-12-05", reason: "prix" } } } },
    orders: [order("171", { quoteNumber: "170", received: 2000 }), order("172", { finished: true, status: "livrée et installée" }), order("173", { depositWaiver: { by: "direction" } })],
    entries: [{ number: 1, kind: "entree", category: "acompte_client", amount: 2000, day: "2026-12-04", orderNumber: "171" }, { number: 2, kind: "entree", category: "apport", amount: 9000, day: "2026-12-04" }],
    purchases: [{ number: 1, supplier: "Fournisseur Exemple", open: true, orderNumber: "172" }, { number: 2, supplier: "", open: true, orderNumber: "999" }, { number: 3, open: false, orderNumber: "999" }],
    today: NOW
  });
  assert.deepEqual(checkConsistency(records).map((entry) => entry.code).sort(), ["DELIVERED_NOT_PAID", "ORDER_WITHOUT_ACCEPTED_QUOTE", "PURCHASE_FOR_CLOSED_ORDER", "PURCHASE_FOR_UNKNOWN_ORDER"], "a deposit received or waived is no finding");
  assert.deepEqual(records.payments.filter((entry) => entry.status === "received").map((entry) => entry.data.amount), [2000], "money the owner brings is not a client's payment");
});

test("the company's server refuses the examples", async () => {
  assert.match(await readFile(new URL("../src/server.js", import.meta.url), "utf8"), /buildApi\(\{ exampleData: false,/);
});
