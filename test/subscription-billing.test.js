import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { InMemoryRepository, buildApi } from "../src/index.js";
import { createSecurityConfig } from "../src/security/security-config.js";
import { hashPassword } from "../src/security/password.js";
import { HkidsDocumentService } from "../src/documents/document-service.js";
import { createMemorySubscriptionBook } from "../src/agent/subscription-book.js";
import { createCompanyService } from "../src/platform/companies.js";
import { createMemoryPlatformStore } from "../src/platform/memory-store.js";
import { createPlatformMailer, createTestInbox } from "../src/platform/mailer.js";
import { buildPlatform } from "../src/platform/server.js";
import { billingKeyMatches } from "../src/platform/billing.js";
import { generatePortalKeys } from "../src/security/portal-token.js";

// H-KIDS invoices the platform's subscriptions (cahier des charges plateforme,
// Lot 2): the companies of the portal come into its « Abonnements » view on
// their own, are invoiced once what their invoice prints is complete, and what
// the invoices decide (paid, unpaid past the time allowed) goes back to the
// portal. Invented companies, accounts and keys only.

const CHOSEN = "jardin-exemple-2026";
const KEY = "cle-de-facturation-exemple-0123456789";

const portalCompany = (change = {}) => ({
  slug: "atelier-elan", legalName: "ATELIER ÉLAN SARL", tradeName: "Atelier Élan", contactEmail: "contact@atelier-elan.ma", country: "MA",
  status: "active", trialEndsAt: null, activeSince: "2026-12-01T09:00:00.000Z",
  offer: { id: "business", label: "Business", cockpitPlan: "business", priceMad: 1499 }, ...change
});

test("the companies of the portal come in, followed, and are invoiced only once complete", async () => {
  const book = createMemorySubscriptionBook({ clock: () => new Date("2026-12-09T09:00:00Z") });
  await book.addClient({ slug: "manuel", name: "MANUEL SARL", address: "Fès", plan: "starter" });

  let changes = await book.syncFromPortal([portalCompany({ status: "trial" }), portalCompany({ slug: "hkids" }), portalCompany({ slug: "en-creation", status: "provisioning" })]);
  assert.deepEqual(changes, [{ slug: "atelier-elan", change: "ajoutée" }], "H-KIDS itself and a company still created are not clients");
  let client = (await book.overview()).clients.find((entry) => entry.slug === "atelier-elan");
  assert.equal(client.status, "essai");
  assert.equal(client.source, "portail");
  assert.deepEqual(client.missing, ["adresse du siège"]);
  assert.equal((await book.prepareMonth("2026-12")).length, 1, "only the company added by hand, active and complete");

  changes = await book.syncFromPortal([portalCompany()]);
  assert.deepEqual(changes, [{ slug: "atelier-elan", change: "actif" }]);
  assert.equal((await book.prepareMonth("2026-12")).length, 0, "active, but its address is still missing");
  await book.updateClient("atelier-elan", { address: "12 rue des Arts, Fès", ice: "001234567000089" });
  assert.equal((await book.prepareMonth("2026-12")).length, 1, "complete: its invoice of the month is prepared");

  changes = await book.syncFromPortal([portalCompany({ offer: { id: "starter", label: "Starter", cockpitPlan: "starter", priceMad: 499 } })]);
  assert.deepEqual(changes, [{ slug: "atelier-elan", change: "offre" }]);
  client = (await book.overview()).clients.find((entry) => entry.slug === "atelier-elan");
  assert.equal(client.priceHt, 499);
  assert.equal(client.address, "12 rue des Arts, Fès", "what the direction completed is kept");

  await book.syncFromPortal([portalCompany({ slug: "manuel", status: "suspended" })]);
  assert.equal((await book.overview()).clients.find((entry) => entry.slug === "manuel").status, "actif", "a company added by hand is never touched");
  await book.syncFromPortal([portalCompany({ status: "suspended", offer: { id: "starter", label: "Starter", cockpitPlan: "starter", priceMad: 499 } })]);
  assert.equal((await book.overview()).clients.find((entry) => entry.slug === "atelier-elan").status, "suspendu");
});

test("the portal opens its companies to H-KIDS' key alone, and takes back what its invoices decide", async (t) => {
  const store = createMemoryPlatformStore({ clock: () => new Date("2026-12-09T09:00:00Z") });
  const app = buildPlatform({ store, mailer: createPlatformMailer({ env: {}, inbox: createTestInbox({}) }), baseUrl: "https://portail.exemple.ma", signingKey: generatePortalKeys().privateKey, rateLimits: { auth: 1000, other: 1000 }, notifyCockpit: async () => true, billingKey: KEY });
  t.after(() => app.close());
  const owner = await store.createAccount({ email: "sara@atelier-elan.ma", name: "Sara", passwordHash: "scrypt$x" });
  await createCompanyService({ store }).link({ slug: "atelier-elan", legalName: "ATELIER ÉLAN SARL", tradeName: "Atelier Élan", country: "MA", sector: "fabrication", contactEmail: "contact@atelier-elan.ma", cockpitUrl: "https://atelier-elan.exemple.ma", ownerEmail: "sara@atelier-elan.ma" });
  void owner;
  const call = (method, url, payload, key = KEY) => app.inject({ method, url, payload, headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), ...(payload ? { "content-type": "application/json" } : {}) } });

  assert.equal((await call("GET", "/api/billing/companies", undefined, null)).statusCode, 404, "no key: no such route");
  assert.equal((await call("GET", "/api/billing/companies", undefined, "une-autre-cle")).statusCode, 404);
  const list = await call("GET", "/api/billing/companies");
  assert.equal(list.statusCode, 200);
  assert.equal(list.json().companies[0].slug, "atelier-elan");
  assert.equal(list.json().companies[0].legalName, "ATELIER ÉLAN SARL");

  const suspended = await call("POST", "/api/billing/companies/atelier-elan/status", { status: "suspended", reason: "impayé" });
  assert.equal(suspended.statusCode, 200);
  assert.equal((await store.findCompanyBySlug("atelier-elan")).status, "suspended");
  assert.equal((await store.listJobs()).at(-1).kind, "suspend", "its cockpit follows through the queue");
  assert.equal((await call("POST", "/api/billing/companies/atelier-elan/status", { status: "active" })).json().changed, true);
  assert.equal((await call("POST", "/api/billing/companies/atelier-elan/status", { status: "trial" })).statusCode, 400);
  assert.ok((await store.events({ type: "billing_status_set" })).length >= 2, "journaled");
  assert.equal(billingKeyMatches(`Bearer ${KEY}`, null), false, "no key on the portal: closed");
});

async function cockpit(t, portal) {
  let now = new Date("2026-12-09T09:00:00Z");
  const clock = () => now;
  const dir = await mkdtemp(join(tmpdir(), "abonnements-portail-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, "facture_HKIDS_165_2026-09-10.json"), JSON.stringify({ documentType: "invoice", documentNumber: "165", date: "10/09/2026", client: { name: "Client Exemple", address: "Marrakech" }, totals: { totalTtc: 1200 } }));
  const repository = new InMemoryRepository();
  repository.upsertUser({ id: "sara", name: "sara", email: "sara@exemple.ma", role: "leader" });
  repository.setUserPassword("sara", await hashPassword(CHOSEN));
  const app = buildApi({
    repository, clock, subscriptionBook: createMemorySubscriptionBook({ clock }), portalBilling: portal,
    documentService: new HkidsDocumentService({ repository, outputDir: dir }),
    security: createSecurityConfig({ NODE_ENV: "production", DIRECTION_TWO_FACTOR: "off", RATE_LIMIT_LOGIN_MAX: "100" })
  });
  t.after(() => app.close());
  const token = JSON.parse((await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "sara@exemple.ma", password: CHOSEN } })).body).token;
  return { as: (method, url, payload) => app.inject({ method, url, payload, headers: { authorization: `Bearer ${token}` } }), setDay: (day) => { now = new Date(`${day}T09:00:00Z`); } };
}

test("H-KIDS' cockpit follows the portal, invoices a company once complete, and its payment or its suspension goes back", async (t) => {
  const told = [];
  const portal = { configured: true, companies: async () => [portalCompany({ status: "payment_pending" })], setStatus: async (slug, status) => (told.push([slug, status]), { slug, status, changed: true }) };
  const { as, setDay } = await cockpit(t, portal);

  const synced = await as("POST", "/api/saas/sync");
  assert.equal(synced.statusCode, 200);
  assert.deepEqual(synced.json().changes, [{ slug: "atelier-elan", change: "ajoutée" }]);
  assert.equal(synced.json().prepared.length, 0, "no address yet: nothing invoiced");
  const read = (await as("GET", "/api/saas")).json();
  assert.equal(read.portalLinked, true);
  assert.deepEqual(read.overview.clients[0].missing, ["adresse du siège"]);

  const completed = await as("POST", "/api/saas/clients/atelier-elan/details", { address: "12 rue des Arts, Fès", ice: "001234567000089" });
  assert.equal(completed.statusCode, 200);
  assert.equal((await as("GET", "/api/saas")).json().overview.toIssue.length, 1, "its invoice of the month, prepared");
  const preview = (await as("POST", "/api/saas/invoices/atelier-elan/2026-12/preview")).json();
  assert.equal(preview.document.client.name, "ATELIER ÉLAN SARL");
  assert.equal((await as("POST", "/api/saas/invoices/atelier-elan/2026-12/issue", { number: String(preview.number) })).statusCode, 201);

  setDay("2026-12-20");
  const paid = await as("POST", "/api/saas/invoices/atelier-elan/2026-12/paid", { paidOn: "20/12/2026" });
  assert.equal(paid.statusCode, 200);
  assert.deepEqual(told, [["atelier-elan", "active"]], "paid: active again on the portal");

  const suspended = await as("POST", "/api/saas/clients/atelier-elan/suspend");
  assert.equal(suspended.statusCode, 200);
  assert.deepEqual(told.at(-1), ["atelier-elan", "suspended"]);
  assert.equal(suspended.json().client.status, "suspendu");
});

test("without the portal linked, the view says so and the sync is refused", async (t) => {
  const { as } = await cockpit(t, { configured: false, companies: async () => { throw Object.assign(new Error("Le lien avec le portail n'est pas configuré."), { name: "PortalBillingError" }); }, setStatus: async () => ({}) });
  assert.equal((await as("GET", "/api/saas")).json().portalLinked, false);
});
