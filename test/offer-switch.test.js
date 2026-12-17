import assert from "node:assert/strict";
import test from "node:test";
import { createMemorySubscriptionBook, invoiceDocument } from "../src/agent/subscription-book.js";
import { adminEmailsFrom, prorataOf } from "../src/platform/administration.js";
import { createBillingService } from "../src/platform/billing.js";
import { createCompanyService } from "../src/platform/companies.js";
import { createPlatformMailer, createTestInbox } from "../src/platform/mailer.js";
import { createMemoryPlatformStore } from "../src/platform/memory-store.js";
import { SESSION_COOKIE, buildPlatform, readCookie } from "../src/platform/server.js";
import { generatePortalKeys } from "../src/security/portal-token.js";

// A company changes its offer itself (cahier des charges plateforme, Lot 2:
// « évolutions d'offre »): moving up costs the rest of the month at the
// difference of the prices, accepted first and invoiced by H-KIDS with the
// next subscription; moving down applies at once, its price from the next
// invoice. Invented people and companies only.

const BASE_URL = "https://portail.exemple.ma";
const PASSWORD = "example-atelier-26";

test("moving up costs the days left at the difference; nothing when moving down, in a trial, or on a price « sur devis »", () => {
  const now = new Date("2026-12-16T09:00:00Z");
  assert.equal(prorataOf({ fromPrice: 499, toPrice: 1499, status: "active", now }), 516.13, "16 days of 31, today included");
  assert.equal(prorataOf({ fromPrice: 499, toPrice: 1499, status: "active", now: new Date("2026-12-01T09:00:00Z") }), 1000, "the whole month");
  assert.equal(prorataOf({ fromPrice: 1499, toPrice: 499, status: "active", now }), 0);
  assert.equal(prorataOf({ fromPrice: 499, toPrice: 1499, status: "trial", now }), 0);
  assert.equal(prorataOf({ fromPrice: 499, toPrice: null, status: "active", now }), 0);
});

async function portal(t) {
  const clock = { value: new Date("2026-12-16T09:00:00Z") };
  const store = createMemoryPlatformStore({ clock: () => clock.value });
  const inbox = createTestInbox({ clock: () => clock.value });
  const app = buildPlatform({ store, mailer: createPlatformMailer({ env: {}, inbox }), baseUrl: BASE_URL, signingKey: generatePortalKeys().privateKey, clock: () => clock.value, rateLimits: { auth: 1000, other: 1000 }, notifyCockpit: async () => true, adminEmails: adminEmailsFrom("") });
  t.after(() => app.close());
  const post = (url, payload, cookie = "") => app.inject({ method: "POST", url, payload, headers: { "content-type": "application/json", origin: BASE_URL, ...(cookie ? { cookie } : {}) } });
  const get = (url, cookie = "") => app.inject({ method: "GET", url, headers: cookie ? { cookie } : {} });
  const person = async (name, email) => {
    await post("/api/auth/signup", { name, email, password: PASSWORD });
    const mail = (await inbox.messages({ limit: 50 })).find((message) => message.to === email);
    await post("/api/auth/verify-email", { token: new URL(mail.text.match(/https:\/\/\S+/)[0].replace("/#/", "/")).searchParams.get("jeton") });
    const login = await post("/api/auth/login", { email, password: PASSWORD });
    return { cookie: `${SESSION_COOKIE}=${readCookie(login.headers["set-cookie"], SESSION_COOKIE)}`, email };
  };
  return { store, clock, post, get, person };
}

test("the direction moves up itself, the prorata accepted first; the portal hands it to H-KIDS", async (t) => {
  const context = await portal(t);
  const owner = await context.person("Sara", "sara@atelier-elan.ma");
  const stranger = await context.person("Karim", "karim@exemple.ma");
  const linked = await createCompanyService({ store: context.store }).link({ slug: "atelier-elan", legalName: "ATELIER ÉLAN SARL", tradeName: "Atelier Élan", country: "MA", sector: "fabrication", contactEmail: "contact@atelier-elan.ma", cockpitUrl: "https://atelier-elan.exemple.ma", ownerEmail: owner.email });
  await context.store.updateCompany(linked.id, { offerId: "starter" });

  const view = (await context.get("/api/companies/atelier-elan/offer", owner.cookie)).json();
  assert.equal(view.canSwitch, true);
  assert.equal(view.offers.find((offer) => offer.id === "business").proratedMad, 516.13, "what moving up costs, shown before");

  assert.equal((await context.post("/api/companies/atelier-elan/offer-switch", { offerId: "business", accept: true }, stranger.cookie)).statusCode, 403, "its direction alone");
  const unaccepted = await context.post("/api/companies/atelier-elan/offer-switch", { offerId: "business" }, owner.cookie);
  assert.equal(unaccepted.statusCode, 400);
  assert.match(unaccepted.json().error, /516\.13 DH HT/);

  const switched = await context.post("/api/companies/atelier-elan/offer-switch", { offerId: "business", accept: true }, owner.cookie);
  assert.equal(switched.statusCode, 200);
  assert.deepEqual([switched.json().offerId, switched.json().proratedMad], ["business", 516.13]);
  assert.equal((await context.store.findCompanyBySlug("atelier-elan")).offerId, "business");
  assert.equal((await context.store.listJobs()).at(-1).kind, "plan", "its cockpit gets the new limits through the queue");
  assert.equal((await context.post("/api/companies/atelier-elan/offer-switch", { offerId: "business", accept: true }, owner.cookie)).statusCode, 409, "already its offer");

  const [company] = await createBillingService({ store: context.store, clock: () => context.clock.value }).companies();
  assert.deepEqual(company.prorata, [{ month: "2026-12", day: "2026-12-16", mad: 516.13, fromLabel: "Essentiel", toLabel: "Business" }]);
});

test("H-KIDS' January invoice carries December's prorata as its own line, beside the new price", async () => {
  const book = createMemorySubscriptionBook({ clock: () => new Date("2027-01-02T09:00:00Z") });
  const company = { slug: "atelier-elan", legalName: "ATELIER ÉLAN SARL", contactEmail: "contact@atelier-elan.ma", status: "active", activeSince: "2026-11-01T09:00:00.000Z", offer: { label: "Business", cockpitPlan: "business", priceMad: 1499 }, prorata: [{ month: "2026-12", day: "2026-12-16", mad: 516.13, fromLabel: "Essentiel", toLabel: "Business" }] };
  await book.syncFromPortal([company]);
  await book.updateClient("atelier-elan", { address: "12 rue des Arts, Fès" });
  const [invoice] = await book.prepareMonth("2027-01");
  assert.deepEqual([invoice.subscriptionHt, invoice.prorataHt, invoice.totalHt], [1499, 516.13, 2015.13]);
  const document = invoiceDocument({ client: (await book.state()).clients[0], invoice, number: "301", date: "2027-01-02", dueDays: 30 });
  assert.match(document.items[1].designation, /Changement d'offre Essentiel → Business, du 16\/12\/2026 à la fin de décembre 2026 \(prorata\)/);
  assert.equal(document.items.reduce((sum, item) => sum + item.amountHt, 0), document.totals.totalHt);
});
