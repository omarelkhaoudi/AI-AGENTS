import assert from "node:assert/strict";
import test from "node:test";
import { InMemoryRepository, buildApi } from "../src/index.js";
import { createAiUsage, createAiUsageFromEnv } from "../src/agent/ai-usage.js";
import { createMemorySubscriptionBook, invoiceDocument, previousMonth } from "../src/agent/subscription-book.js";
import { createBillingService } from "../src/platform/billing.js";
import { createCompanyService } from "../src/platform/companies.js";
import { createMemoryPlatformStore } from "../src/platform/memory-store.js";
import { generatePortalKeys, signPortalNotice } from "../src/security/portal-token.js";
import { buildAuthenticatedApi } from "../test-support/api-auth.js";

// The AI credit in dirhams and its extra packs (cahier des charges plateforme,
// Lot 2): « 120 DH utilisés sur 150 DH inclus », an alert before the limit,
// and a pack the direction accepts, invoiced by H-KIDS with the next month's
// subscription. Never a charge without that acceptance. Invented figures only.

const clock = () => new Date("2026-12-09T09:00:00Z");
const keys = generatePortalKeys();

test("the credit reads in dirhams; a pack accepted grows it at once and starts the alerts again", async () => {
  assert.equal(createAiUsageFromEnv({ env: { HKIDS_AI_BUDGET_USD: "15" } }).packUsd, 15, "a pack is the offer's credit again");
  const alerts = [];
  const usage = createAiUsage({ clock, budgetUsd: 15, usdToMad: 10, packUsd: 15, stopAtBudget: true, onAlert: (alert) => alerts.push(alert) });
  await usage.record({ model: "gpt-4.1", usage: { input_tokens: 7_000_000, output_tokens: 0 } });
  let budget = (await usage.summary()).budget;
  assert.deepEqual([budget.mad, budget.includedMad, budget.usedPercent], [150, 150, 93]);
  assert.match(alerts.at(-1).text, /Crédit IA du mois utilisé à 80 % : 140 DH sur 150 DH/);
  assert.deepEqual(budget.pack, { usd: 15, mad: 150 });

  const pack = await usage.addPack({ by: "sara" });
  assert.deepEqual([pack.month, pack.mad, pack.budgetMad], ["2026-12", 150, 300]);
  budget = (await usage.summary()).budget;
  assert.deepEqual([budget.mad, budget.usedPercent, budget.reached], [300, 47, false]);
  assert.equal(await usage.overBudget(), false, "the Director answers again");
  assert.deepEqual((await usage.packs()).map((entry) => [entry.month, entry.mad, entry.by]), [["2026-12", 150, "sara"]]);
  await assert.rejects(createAiUsage({ clock, budgetUsd: null }).addPack(), /pas de crédit IA mensuel/);
});

test("a pack is added by the direction alone, its price accepted, and the portal reads it with its signed notice", async (t) => {
  const repository = new InMemoryRepository();
  const aiUsage = createAiUsage({ clock, budgetUsd: 15, usdToMad: 10, packUsd: 15 });
  const { app, inject } = await buildAuthenticatedApi({ repository, aiUsage, portalPublicKey: keys.publicKey });
  t.after(() => app.close());
  const operator = await buildAuthenticatedApi({ repository, aiUsage, role: "operator", userId: "operateur" });
  t.after(() => operator.app.close());

  assert.equal((await inject({ method: "POST", url: "/api/ai-usage/pack", payload: {} })).statusCode, 400, "not without its price accepted");
  assert.equal((await operator.inject({ method: "POST", url: "/api/ai-usage/pack", payload: { accept: true } })).statusCode, 403);
  const added = await inject({ method: "POST", url: "/api/ai-usage/pack", payload: { accept: true } });
  assert.equal(added.statusCode, 201);
  assert.equal(added.json().usage.budget.mad, 300);

  const notice = (use) => signPortalNotice({ accountId: "facturation", company: "hkids", use, now: new Date() }, keys.privateKey);
  const read = await app.inject({ method: "POST", url: "/api/auth/portal/ai-packs", payload: { token: notice("packs") } });
  assert.equal(read.statusCode, 200);
  assert.equal(read.json().packs[0].mad, 150);
  assert.equal((await app.inject({ method: "POST", url: "/api/auth/portal/ai-packs", payload: { token: notice("revoke") } })).statusCode, 401, "a notice of another use is refused");
  assert.equal((await app.inject({ method: "POST", url: "/api/auth/portal/ai-packs", payload: { token: "x.y.z" } })).statusCode, 401);
});

test("the portal hands H-KIDS each company's packs, asked of its cockpit", async () => {
  const store = createMemoryPlatformStore({ clock });
  await store.createAccount({ email: "sara@atelier-elan.ma", name: "Sara", passwordHash: "scrypt$x" });
  await createCompanyService({ store }).link({ slug: "atelier-elan", legalName: "ATELIER ÉLAN SARL", tradeName: "Atelier Élan", country: "MA", sector: "fabrication", contactEmail: "contact@atelier-elan.ma", cockpitUrl: "https://atelier-elan.exemple.ma", ownerEmail: "sara@atelier-elan.ma" });
  const asked = [];
  const fetchImpl = async (url, options) => {
    asked.push([url, JSON.parse(options.body).token.split(".").length]);
    return { ok: true, json: async () => ({ packs: [{ month: "2026-11", mad: 150, at: "2026-11-20T10:00:00.000Z" }] }) };
  };
  const companies = await createBillingService({ store, clock, signingKey: keys.privateKey, fetchImpl }).companies();
  assert.deepEqual(asked, [["https://atelier-elan.exemple.ma/api/auth/portal/ai-packs", 3]]);
  assert.equal(companies[0].packs[0].mad, 150);
  const silent = await createBillingService({ store, clock, signingKey: keys.privateKey, fetchImpl: async () => { throw new Error("hors ligne"); } }).companies();
  assert.equal(silent[0].packs, null, "a cockpit that does not answer: its packs unknown, not zero");
});

test("a pack of November is on December's invoice, as its own line", async () => {
  assert.equal(previousMonth("2026-12"), "2026-11");
  assert.equal(previousMonth("2027-01"), "2026-12");
  const book = createMemorySubscriptionBook({ clock });
  const company = { slug: "atelier-elan", legalName: "ATELIER ÉLAN SARL", contactEmail: "contact@atelier-elan.ma", status: "active", activeSince: "2026-11-01T09:00:00.000Z", offer: { label: "Starter", cockpitPlan: "starter", priceMad: 499 } };
  await book.syncFromPortal([{ ...company, packs: [{ month: "2026-11", mad: 150, at: "2026-11-20T10:00:00.000Z" }, { month: "2026-12", mad: 150, at: "2026-12-05T10:00:00.000Z" }] }]);
  await book.updateClient("atelier-elan", { address: "12 rue des Arts, Fès" });
  const [invoice] = await book.prepareMonth("2026-12");
  assert.deepEqual([invoice.subscriptionHt, invoice.packsHt, invoice.totalHt, invoice.totalTtc], [499, 150, 649, 778.8], "December's own pack waits for January");
  const client = (await book.state()).clients[0];
  const document = invoiceDocument({ client, invoice, number: "300", date: "2026-12-09", dueDays: 30 });
  assert.equal(document.items.length, 2);
  assert.match(document.items[1].designation, /Crédit IA supplémentaire \(pack accepté le 20\/11\/2026\), novembre 2026/);
  assert.equal(document.items.reduce((sum, item) => sum + item.amountHt, 0), document.totals.totalHt);

  await book.syncFromPortal([{ ...company, packs: null }]);
  assert.equal((await book.state()).clients[0].packs.length, 2, "a cockpit that did not answer: the packs known are kept");
});
