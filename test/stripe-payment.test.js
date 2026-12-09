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
import { createMemorySubscriptionBook } from "../src/agent/subscription-book.js";
import { createStripeClient, formEncode, stripeSettingsFromEnv, verifyStripeSignature } from "../src/integrations/stripe.js";

// Card payment of H-KIDS' subscription invoices through Stripe (Lot 2): a
// Checkout page per issued invoice, its link sent to the client; once paid,
// Stripe's signed event marks the invoice paid, once, at its exact amount.
// No call leaves for Stripe: its API is played. Invented keys and figures only.

// Fake keys, built here so that no scanner takes them for real ones.
const SECRET = ["whsec", "exemple"].join("_");
const KEY = ["sk", "test", "exemple"].join("_");
const CHOSEN = "jardin-exemple-2026";
const sign = (body, seconds, secret = SECRET) => `t=${seconds},v1=${createHmac("sha256", secret).update(`${seconds}.${body}`).digest("hex")}`;

test("the settings, the form Stripe reads and its signature", () => {
  assert.equal(stripeSettingsFromEnv({}).configured, false, "without a key, no card payment");
  const settings = stripeSettingsFromEnv({ STRIPE_SECRET_KEY: KEY, STRIPE_WEBHOOK_SECRET: SECRET });
  assert.deepEqual([settings.configured, settings.complete, settings.testMode, settings.currency], [true, true, true, "mad"]);
  assert.deepEqual(stripeSettingsFromEnv({ STRIPE_SECRET_KEY: KEY }).missing, ["STRIPE_WEBHOOK_SECRET"]);
  assert.equal(formEncode({ a: { b: 1, c: null }, d: "é" }), "a%5Bb%5D=1&d=%C3%A9");

  const now = new Date("2026-12-09T09:00:00Z");
  const seconds = Math.floor(now.getTime() / 1000);
  assert.equal(verifyStripeSignature(Buffer.from("{}"), sign("{}", seconds), SECRET, { now }), true);
  assert.equal(verifyStripeSignature(Buffer.from("{}"), sign("{}", seconds, ["whsec", "autre"].join("_")), SECRET, { now }), false);
  assert.equal(verifyStripeSignature(Buffer.from("{ }"), sign("{}", seconds), SECRET, { now }), false, "a changed body");
  assert.equal(verifyStripeSignature(Buffer.from("{}"), sign("{}", seconds - 600), SECRET, { now }), false, "an old event replayed");
});

test("a Checkout page carries the invoice's amount in centimes, its currency and what it pays", async () => {
  const sent = [];
  const client = createStripeClient(stripeSettingsFromEnv({ STRIPE_SECRET_KEY: KEY, STRIPE_WEBHOOK_SECRET: SECRET }), {
    fetchImpl: async (url, options) => {
      sent.push([url, options.headers.authorization, decodeURIComponent(options.body)]);
      return { ok: true, json: async () => ({ id: "cs_test_1", url: "https://checkout.stripe.com/c/pay/cs_test_1" }) };
    }
  });
  const session = await client.checkoutForInvoice({ amountTtc: 1798.8, description: "Facture H-KIDS n° 166", email: "compta@atelier.ma", reference: "atelier:2026-12", metadata: { slug: "atelier", period: "2026-12", invoice: "166" }, successUrl: "https://portail.exemple.ma/#/accueil", cancelUrl: "https://portail.exemple.ma/#/accueil" });
  assert.equal(session.url, "https://checkout.stripe.com/c/pay/cs_test_1");
  const [url, auth, body] = sent[0];
  assert.equal(url, "https://api.stripe.com/v1/checkout/sessions");
  assert.equal(auth, `Bearer ${KEY}`);
  assert.match(body, /line_items\[0\]\[price_data\]\[unit_amount\]=179880/);
  assert.match(body, /line_items\[0\]\[price_data\]\[currency\]=mad/);
  assert.match(body, /metadata\[slug\]=atelier/);
  await assert.rejects(client.checkoutForInvoice({ amountTtc: 0, description: "x" }), /Montant/);
});

async function cockpit(t, { stripe } = {}) {
  const now = new Date("2026-12-09T09:00:00Z");
  const clock = () => now;
  const dir = await mkdtemp(join(tmpdir(), "abonnements-carte-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, "facture_HKIDS_165_2026-09-10.json"), JSON.stringify({ documentType: "invoice", documentNumber: "165", date: "10/09/2026", client: { name: "Client Exemple", address: "Marrakech" }, totals: { totalTtc: 1200 } }));
  const repository = new InMemoryRepository();
  repository.upsertUser({ id: "sara", name: "sara", email: "sara@exemple.ma", role: "leader" });
  repository.setUserPassword("sara", await hashPassword(CHOSEN));
  const app = buildApi({
    repository, clock, subscriptionBook: createMemorySubscriptionBook({ clock }),
    stripeSettings: stripe ? stripeSettingsFromEnv({ STRIPE_SECRET_KEY: KEY, STRIPE_WEBHOOK_SECRET: SECRET }) : stripeSettingsFromEnv({}),
    stripeClient: stripe ?? null,
    documentService: new HkidsDocumentService({ repository, outputDir: dir }),
    security: createSecurityConfig({ NODE_ENV: "production", DIRECTION_TWO_FACTOR: "off", RATE_LIMIT_LOGIN_MAX: "100" })
  });
  t.after(() => app.close());
  const token = JSON.parse((await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "sara@exemple.ma", password: CHOSEN } })).body).token;
  const as = (method, url, payload) => app.inject({ method, url, payload, headers: { authorization: `Bearer ${token}` } });
  await as("POST", "/api/saas/clients", { slug: "atelier", name: "ATELIER EXEMPLE SARL", address: "12 rue Exemple, Fès", plan: "business", since: "01/12/2026", email: "compta@atelier.ma" });
  await as("POST", "/api/saas/prepare");
  const preview = JSON.parse((await as("POST", "/api/saas/invoices/atelier/2026-12/preview")).body);
  await as("POST", "/api/saas/invoices/atelier/2026-12/issue", { number: String(preview.number) });
  const webhook = (event, signature) => app.inject({ method: "POST", url: "/webhooks/stripe", payload: JSON.stringify(event), headers: { "content-type": "application/json", "stripe-signature": signature ?? sign(JSON.stringify(event), Math.floor(now.getTime() / 1000)) } });
  return { as, webhook, number: String(preview.number) };
}

test("without Stripe set up, no payment link and no webhook", async (t) => {
  const { as, webhook } = await cockpit(t);
  const refused = await as("POST", "/api/saas/invoices/atelier/2026-12/payment-link");
  assert.equal(refused.statusCode, 409);
  assert.deepEqual(refused.json().details.missing, ["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET"]);
  assert.equal(JSON.parse((await as("GET", "/api/saas")).body).cardPayments, null);
  assert.equal((await webhook({ type: "checkout.session.completed" })).statusCode, 404);
});

test("an invoice paid by card is marked paid by Stripe's signed event, once, at its exact amount", async (t) => {
  const stripe = { configured: true, complete: true, testMode: true, currency: "mad", checkoutForInvoice: async () => ({ id: "cs_test_1", url: "https://checkout.stripe.com/c/pay/cs_test_1" }) };
  const { as, webhook, number } = await cockpit(t, { stripe });

  const link = await as("POST", "/api/saas/invoices/atelier/2026-12/payment-link");
  assert.equal(link.statusCode, 200);
  assert.equal(link.json().url, "https://checkout.stripe.com/c/pay/cs_test_1");
  const unpaid = JSON.parse((await as("GET", "/api/saas")).body).overview.unpaid[0];
  assert.equal(unpaid.paymentUrl, "https://checkout.stripe.com/c/pay/cs_test_1");
  assert.match(unpaid.reminderText, /régler par carte : https:\/\/checkout\.stripe\.com/);

  const event = (amount, id = "cs_test_1") => ({ type: "checkout.session.completed", data: { object: { id, payment_status: "paid", amount_total: amount, payment_intent: "pi_test_1", metadata: { slug: "atelier", period: "2026-12", invoice: number } } } });
  assert.equal((await webhook(event(179880), "t=1,v1=00")).statusCode, 400, "an event Stripe did not sign");
  assert.equal((await webhook(event(100))).json().mismatch, true, "another amount: left unpaid");
  assert.equal(JSON.parse((await as("GET", "/api/saas")).body).overview.unpaid.length, 1);
  assert.equal((await webhook(event(179880, "cs_test_autre"))).json().ignored, "another session");

  const paid = await webhook(event(179880));
  assert.equal(paid.statusCode, 200);
  assert.equal(paid.json().paid, number);
  const overview = JSON.parse((await as("GET", "/api/saas")).body).overview;
  assert.equal(overview.unpaid.length, 0);
  assert.equal(overview.paidRecently[0].number, number);
  assert.equal((await webhook(event(179880))).json().already, true, "Stripe's retry changes nothing");
  assert.equal((await webhook({ type: "payment_intent.created", data: { object: {} } })).json().ignored, "payment_intent.created");
});
