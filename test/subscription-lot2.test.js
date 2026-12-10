import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { InMemoryRepository, buildApi } from "../src/index.js";
import { createSecurityConfig } from "../src/security/security-config.js";
import { hashPassword } from "../src/security/password.js";
import { HkidsDocumentService } from "../src/documents/document-service.js";
import { addMonths, createMemorySubscriptionBook, invoiceDocument } from "../src/agent/subscription-book.js";
import { createStripeClient, stripeSettingsFromEnv } from "../src/integrations/stripe.js";
import { INITIAL_OFFERS } from "../src/platform/offers.js";
import { offerAdjustments } from "../src/platform/provisioning.js";

// Lot 2 of the platform's spec, what was still missing: a subscription paid
// for the year, its renewal prepared on its own and announced before, a card
// its payer agreed to keep taken invoice by invoice, and everything a move to
// a smaller offer asks to adjust, said before. No call leaves for Stripe: its
// API is played. Invented companies, keys and figures only.

const SECRET = ["whsec", "exemple"].join("_");
const KEY = ["sk", "test", "exemple"].join("_");
const CHOSEN = "jardin-exemple-2026";
const ATELIER = { slug: "atelier", name: "ATELIER EXEMPLE SARL", address: "12 rue Exemple, Fès", plan: "business", since: "01/12/2026", email: "compta@atelier.ma" };

function bookAt(day) {
  const state = { now: new Date(`${day}T09:00:00Z`) };
  const book = createMemorySubscriptionBook({ clock: () => state.now });
  return { book, setDay: (next) => { state.now = new Date(`${next}T09:00:00Z`); } };
}

test("months are counted across the years", () => {
  assert.equal(addMonths("2026-12", 11), "2027-11");
  assert.equal(addMonths("2026-12", 1), "2027-01");
  assert.equal(addMonths("2027-01", 12), "2028-01");
});

test("a company billed for the year gets one invoice for twelve months, then nothing until its renewal", async () => {
  const { book, setDay } = bookAt("2026-12-01");
  await book.addClient(ATELIER);
  await assert.rejects(book.setCycle("atelier", { cycle: "trimestriel" }), { code: "SUBSCRIPTION_CYCLE_UNKNOWN" });
  await assert.rejects(book.setCycle("atelier", { cycle: "annuel", yearlyPriceHt: "-5" }), { code: "SUBSCRIPTION_PRICE_INVALID" });

  // No yearly price given: twelve times the monthly one, and the history says so.
  const plain = await book.setCycle("atelier", { cycle: "annuel" });
  assert.equal(plain.yearlyPriceHt, 1499 * 12);
  assert.match(plain.history.at(-1).change, /douze fois le prix mensuel/);
  const client = await book.setCycle("atelier", { cycle: "annuel", yearlyPriceHt: "14 990" });
  assert.equal(client.yearlyPriceHt, 14990);

  const [invoice] = await book.prepareMonth("2026-12");
  assert.deepEqual([invoice.cycle, invoice.coversUntil, invoice.subscriptionHt, invoice.totalHt, invoice.tva, invoice.totalTtc], ["annuel", "2027-11", 14990, 14990, 2998, 17988]);
  const document = invoiceDocument({ client, invoice, number: "166", date: "2026-12-01", dueDays: 30 });
  assert.match(document.items[0].designation, /douze mois de décembre 2026 à novembre 2027/);
  assert.equal(document.items[0].unit, "An");
  assert.match(document.payment.terms, /^Abonnement annuel/);

  // The months of the year paid for: no invoice.
  for (const period of ["2027-01", "2027-06", "2027-11"]) {
    assert.deepEqual(await book.prepareMonth(period), [], period);
  }
  let overview = await book.overview();
  assert.equal(overview.monthlyHt, 1249.17, "a twelfth of its year each month");
  assert.deepEqual([overview.clients[0].cycle, overview.clients[0].coveredUntil], ["annuel", "2027-11"]);
  assert.deepEqual(overview.renewals, [], "a year away, nothing to announce");

  // A month before its end, the renewal is announced; the month after, prepared on its own.
  setDay("2027-10-05");
  overview = await book.overview();
  assert.deepEqual([overview.renewals[0].slug, overview.renewals[0].until, overview.renewals[0].renewsOn], ["atelier", "2027-11", "2027-12"]);
  assert.match(overview.renewals[0].text, /payé jusqu'à fin novembre 2027.*se renouvelle pour douze mois en décembre 2027.*14990 DH HT/s);
  setDay("2027-12-01");
  const [renewed] = await book.prepareMonth("2027-12");
  assert.deepEqual([renewed.cycle, renewed.coversUntil, renewed.totalHt], ["annuel", "2028-11", 14990]);
});

test("back to monthly, the year already invoiced stays paid for", async () => {
  const { book, setDay } = bookAt("2026-12-01");
  await book.addClient(ATELIER);
  await book.setCycle("atelier", { cycle: "annuel", yearlyPriceHt: 14990 });
  await book.prepareMonth("2026-12");

  setDay("2027-03-10");
  const monthly = await book.setCycle("atelier", { cycle: "mensuel" });
  assert.equal(monthly.yearlyPriceHt, null);
  assert.match(monthly.history.at(-1).change, /facturation mensuelle, à partir de décembre 2027 \(année déjà facturée jusqu'à novembre 2027\)/);
  assert.deepEqual(await book.prepareMonth("2027-04"), [], "still inside the year paid for");
  const [december] = await book.prepareMonth("2027-12");
  assert.deepEqual([december.cycle, december.subscriptionHt, december.coversUntil], ["mensuel", 1499, undefined]);
});

test("an addition to a year paid for is invoiced without the subscription", async () => {
  const { book } = bookAt("2026-12-01");
  // A company of the portal, with a pack accepted in January.
  const company = { slug: "jardin", status: "active", legalName: "JARDIN EXEMPLE SARL", contactEmail: "compta@jardin.ma", offer: { label: "Business", cockpitPlan: "business", priceMad: 1499 }, packs: [], prorata: [] };
  await book.syncFromPortal([company]);
  await book.updateClient("jardin", { address: "3 rue Exemple, Rabat" });
  await book.setCycle("jardin", { cycle: "annuel", yearlyPriceHt: 14990 });
  await book.prepareMonth("2026-12");
  await book.syncFromPortal([{ ...company, packs: [{ month: "2027-01", mad: 200, at: "2027-01-12T10:00:00Z" }] }]);
  const [complement] = await book.prepareMonth("2027-02");
  assert.deepEqual([complement.cycle, complement.subscriptionHt, complement.packsHt, complement.totalHt], ["complement", 0, 200, 200]);
  const document = invoiceDocument({ client: (await book.state()).clients[0], invoice: complement, number: "170", date: "2027-02-01", dueDays: 30 });
  assert.equal(document.items.length, 1, "the pack alone, no line at zero for the subscription");
  assert.match(document.items[0].designation, /Crédit IA supplémentaire/);
});

test("Stripe is asked to keep the card only when told to, and takes a kept card once per invoice", async () => {
  const sent = [];
  const answers = {
    "/checkout/sessions": { id: "cs_test_2", url: "https://checkout.stripe.com/c/pay/cs_test_2" },
    "/payment_methods": { data: [{ id: "pm_test_1" }] },
    "/payment_intents": { id: "pi_test_9", status: "succeeded", amount_received: 179880 }
  };
  const client = createStripeClient(stripeSettingsFromEnv({ STRIPE_SECRET_KEY: KEY, STRIPE_WEBHOOK_SECRET: SECRET }), {
    fetchImpl: async (url, options) => {
      const path = new URL(url).pathname.replace("/v1", "");
      sent.push({ path, method: options.method, query: decodeURIComponent(new URL(url).search), body: decodeURIComponent(options.body ?? ""), key: options.headers["idempotency-key"] ?? "" });
      return { ok: true, json: async () => answers[path] };
    }
  });
  await client.checkoutForInvoice({ amountTtc: 1798.8, description: "Facture", reference: "atelier:2026-12", metadata: { slug: "atelier" }, successUrl: "https://portail.exemple.ma", cancelUrl: "https://portail.exemple.ma" });
  assert.doesNotMatch(sent[0].body, /setup_future_usage|customer_creation/);
  await client.checkoutForInvoice({ amountTtc: 1798.8, description: "Facture", reference: "atelier:2026-12", metadata: { slug: "atelier" }, successUrl: "https://portail.exemple.ma", cancelUrl: "https://portail.exemple.ma", saveCard: true });
  assert.match(sent[1].body, /customer_creation=always/);
  assert.match(sent[1].body, /payment_intent_data\[setup_future_usage\]=off_session/);

  const taken = await client.chargeSavedCard({ customerId: "cus_test_1", amountTtc: 1798.8, description: "Facture n° 166", metadata: { slug: "atelier", period: "2026-12" }, idempotencyKey: "facture-atelier-2026-12-166" });
  assert.deepEqual(taken, { id: "pi_test_9", status: "succeeded", amountReceived: 179880 });
  assert.deepEqual([sent[2].method, sent[2].path, sent[2].query], ["GET", "/payment_methods", "?customer=cus_test_1&type=card&limit=1"]);
  assert.equal(sent[3].key, "facture-atelier-2026-12-166");
  assert.match(sent[3].body, /amount=179880&currency=mad&customer=cus_test_1&payment_method=pm_test_1&off_session=true&confirm=true/);

  answers["/payment_methods"] = { data: [] };
  await assert.rejects(client.chargeSavedCard({ customerId: "cus_test_1", amountTtc: 10, description: "x" }), { code: "STRIPE_NO_SAVED_CARD" });
});

async function cockpit(t, stripe) {
  const now = new Date("2026-12-09T09:00:00Z");
  const clock = () => now;
  const dir = await mkdtemp(join(tmpdir(), "abonnements-lot2-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, "facture_HKIDS_165_2026-09-10.json"), JSON.stringify({ documentType: "invoice", documentNumber: "165", date: "10/09/2026", client: { name: "Client Exemple", address: "Marrakech" }, totals: { totalTtc: 1200 } }));
  const repository = new InMemoryRepository();
  repository.upsertUser({ id: "sara", name: "sara", email: "sara@exemple.ma", role: "leader" });
  repository.setUserPassword("sara", await hashPassword(CHOSEN));
  const subscriptionBook = createMemorySubscriptionBook({ clock });
  const app = buildApi({
    repository, clock, subscriptionBook,
    stripeSettings: stripeSettingsFromEnv({ STRIPE_SECRET_KEY: KEY, STRIPE_WEBHOOK_SECRET: SECRET }),
    stripeClient: stripe,
    documentService: new HkidsDocumentService({ repository, outputDir: dir }),
    security: createSecurityConfig({ NODE_ENV: "production", DIRECTION_TWO_FACTOR: "off", RATE_LIMIT_LOGIN_MAX: "100" })
  });
  t.after(() => app.close());
  const token = JSON.parse((await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "sara@exemple.ma", password: CHOSEN } })).body).token;
  const as = (method, url, payload) => app.inject({ method, url, payload, headers: { authorization: `Bearer ${token}` } });
  await as("POST", "/api/saas/clients", ATELIER);
  const issue = async (period) => {
    const preview = JSON.parse((await as("POST", `/api/saas/invoices/atelier/${period}/preview`)).body);
    await as("POST", `/api/saas/invoices/atelier/${period}/issue`, { number: String(preview.number) });
    return String(preview.number);
  };
  const webhook = (event) => {
    const body = JSON.stringify(event);
    const seconds = Math.floor(now.getTime() / 1000);
    return app.inject({ method: "POST", url: "/webhooks/stripe", payload: body, headers: { "content-type": "application/json", "stripe-signature": `t=${seconds},v1=${createHmac("sha256", SECRET).update(`${seconds}.${body}`).digest("hex")}` } });
  };
  const overview = async () => JSON.parse((await as("GET", "/api/saas")).body).overview;
  return { as, issue, webhook, overview, subscriptionBook };
}

test("the direction sets a company to annual billing; its year is prepared at once", async (t) => {
  const { as, overview } = await cockpit(t, null);
  assert.equal((await as("POST", "/api/saas/clients/atelier/cycle", { cycle: "hebdomadaire" })).statusCode, 400);
  const set = await as("POST", "/api/saas/clients/atelier/cycle", { cycle: "annuel", yearlyPriceHt: "14990" });
  assert.equal(set.statusCode, 200, set.body);
  const seen = await overview();
  assert.deepEqual([seen.toIssue[0].cycle, seen.toIssue[0].coversUntil, seen.toIssue[0].totalHt], ["annuel", "2027-11", 14990]);
  assert.deepEqual([seen.clients[0].cycle, seen.clients[0].yearlyPriceHt], ["annuel", 14990]);
});

test("a payment link may propose to keep the card; Stripe's event says which customer, never a card number", async (t) => {
  const asked = [];
  const stripe = {
    configured: true, complete: true, testMode: true, currency: "mad",
    checkoutForInvoice: async (input) => { asked.push(input); return { id: "cs_test_3", url: "https://checkout.stripe.com/c/pay/cs_test_3" }; },
    chargeSavedCard: async () => { throw new Error("nothing is taken in this test"); }
  };
  const { as, issue, webhook, overview } = await cockpit(t, stripe);
  await as("POST", "/api/saas/prepare");
  const number = await issue("2026-12");

  // No card kept yet: nothing to take.
  const none = await as("POST", "/api/saas/invoices/atelier/2026-12/charge-card");
  assert.deepEqual([none.statusCode, none.json().details.code], [409, "SUBSCRIPTION_NO_SAVED_CARD"]);

  const link = await as("POST", "/api/saas/invoices/atelier/2026-12/payment-link", { saveCard: true });
  assert.equal(link.statusCode, 200, link.body);
  assert.deepEqual([asked[0].saveCard, asked[0].metadata.saveCard], [true, "1"]);
  const event = (amount) => ({ type: "checkout.session.completed", data: { object: { id: "cs_test_3", payment_status: "paid", amount_total: amount, payment_intent: "pi_test_1", customer: "cus_test_1", metadata: { slug: "atelier", period: "2026-12", invoice: number, saveCard: "1" } } } });
  assert.equal((await webhook(event(1))).json().mismatch, true);
  assert.equal((await overview()).clients[0].cardSaved, false, "a payment of another amount keeps nothing");
  assert.equal((await webhook(event(179880))).json().paid, number);
  assert.equal((await overview()).clients[0].cardSaved, true);
});

test("an issued invoice is taken from the kept card: paid on Stripe's « succeeded » at the exact amount, left unpaid otherwise", async (t) => {
  const stripe = {
    configured: true, complete: true, testMode: true, currency: "mad", next: null, calls: [],
    checkoutForInvoice: async () => ({ id: "cs_x", url: "https://checkout.stripe.com/c/pay/cs_x" }),
    chargeSavedCard: async (input) => { stripe.calls.push(input); return stripe.next; }
  };
  const { as, issue, overview, subscriptionBook } = await cockpit(t, stripe);
  await assert.rejects(subscriptionBook.setCard("atelier", { customerId: "4242424242424242" }), { code: "SUBSCRIPTION_CARD_INVALID" }, "never a card number, only Stripe's name for the customer");
  await subscriptionBook.setCard("atelier", { customerId: "cus_test_1", by: "stripe" });
  await as("POST", "/api/saas/prepare");

  const early = await as("POST", "/api/saas/invoices/atelier/2026-12/charge-card");
  assert.deepEqual([early.statusCode, early.json().details.code], [409, "SUBSCRIPTION_INVOICE_NOT_ISSUED"]);
  const number = await issue("2026-12");

  // The bank asks its holder to confirm: not paid.
  stripe.next = { id: "pi_test_8", status: "requires_action", amountReceived: 0 };
  const refused = await as("POST", "/api/saas/invoices/atelier/2026-12/charge-card");
  assert.deepEqual([refused.statusCode, refused.json().details.code, refused.json().details.status], [409, "STRIPE_CARD_NOT_CHARGED", "requires_action"]);
  assert.deepEqual([(await overview()).unpaid.length, (await overview()).unpaid[0].cardSaved], [1, true]);

  stripe.next = { id: "pi_test_9", status: "succeeded", amountReceived: 179880 };
  const taken = await as("POST", "/api/saas/invoices/atelier/2026-12/charge-card");
  assert.equal(taken.statusCode, 200, taken.body);
  assert.equal(taken.json().invoice.status, "payee");
  assert.match(taken.json().invoice.paidNote, /carte gardée, Stripe pi_test_9/);
  assert.deepEqual([stripe.calls[1].customerId, stripe.calls[1].amountTtc, stripe.calls[1].idempotencyKey], ["cus_test_1", 1798.8, `facture-atelier-2026-12-${number}`]);
  const again = await as("POST", "/api/saas/invoices/atelier/2026-12/charge-card");
  assert.deepEqual([again.statusCode, again.json().details.code], [409, "SUBSCRIPTION_ALREADY_PAID"]);
  assert.equal(stripe.calls.length, 2, "a paid invoice is not sent to Stripe again");

  assert.equal((await as("POST", "/api/saas/clients/atelier/forget-card")).statusCode, 200);
  assert.equal((await overview()).clients[0].cardSaved, false);
});

test("moving to a smaller offer says everything to adjust, and deletes nothing", () => {
  const [starter, business, enterprise] = INITIAL_OFFERS;
  assert.deepEqual(offerAdjustments({ from: starter, to: business, members: 3, invited: 0 }), [], "moving up: nothing");

  const down = offerAdjustments({ from: enterprise, to: starter, members: 5, invited: 2 });
  assert.match(down[0], /5 membres actifs pour 3 places : suspendre ou retirer 2 accès\. Les données sont gardées\./);
  assert.ok(down.some((line) => /Agents : Agents essentiels de l'équipe au lieu de Toute la bibliothèque/.test(line)));
  assert.ok(down.some((line) => /4 agents au plus/.test(line)));
  assert.ok(down.some((line) => /Budget IA mensuel ramené à 15 USD/.test(line)));

  // The members fit, the invitations waiting do not.
  assert.match(offerAdjustments({ from: business, to: starter, members: 3, invited: 2 })[0], /2 invitations en attente et 3 membres pour 3 places : annuler 2 invitations\./);
  // A module the company had closes: its data stays.
  const closed = offerAdjustments({ from: { ...business, modules: null }, to: { ...business, modules: ["commercial", "finance"] }, members: 1 });
  assert.match(closed[0], /Modules qui se ferment : Production \(atelier, stock\) ; Ressources humaines ; Marketing.*Leurs données sont gardées/);
  assert.match(offerAdjustments({ from: { ...business, storageMb: 5000 }, to: { ...business, storageMb: 1000 }, members: 1 })[0], /Stockage ramené à 1000 Mo.*rien n'est effacé/);
});
