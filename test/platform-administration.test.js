import assert from "node:assert/strict";
import test from "node:test";
import { createMemoryPlatformStore } from "../src/platform/memory-store.js";
import { createPlatformMailer, createTestInbox } from "../src/platform/mailer.js";
import { buildPlatform, readCookie, SESSION_COOKIE } from "../src/platform/server.js";
import { createCompanyService } from "../src/platform/companies.js";
import { adminEmailsFrom } from "../src/platform/administration.js";
import { createProvisioningService } from "../src/platform/provisioning.js";
import { generatePortalKeys } from "../src/security/portal-token.js";

// Screens 9 and 11 of the cahier des charges plateforme: a company's direction
// sees its offer, its state, its seats and the other offers, and asks for
// another; the platform's administrators, named by their e-mail, see every
// company, change its state or its offer (its cockpit following through the
// queue, its data kept), start a failed creation again and set the offers.
// Invented people and companies only.

const BASE_URL = "https://portail.exemple.ma";
const PASSWORD = "example-atelier-26";

async function setUp() {
  const clock = () => new Date("2026-12-06T09:00:00Z");
  const store = createMemoryPlatformStore({ clock });
  const inbox = createTestInbox({ clock });
  const app = buildPlatform({
    store,
    mailer: createPlatformMailer({ env: {}, inbox }),
    baseUrl: BASE_URL,
    signingKey: generatePortalKeys().privateKey,
    clock,
    rateLimits: { auth: 1000, other: 1000 },
    notifyCockpit: async () => true,
    adminEmails: adminEmailsFrom(" Admin@Plateforme.example , autre@plateforme.example")
  });
  const post = (url, payload, cookie = "") =>
    app.inject({ method: "POST", url, payload, headers: { "content-type": "application/json", origin: BASE_URL, ...(cookie ? { cookie } : {}) } });
  const get = (url, cookie = "") => app.inject({ method: "GET", url, headers: cookie ? { cookie } : {} });
  const lastLink = async (to) => {
    const mail = (await inbox.messages({ limit: 50 })).find((message) => message.to === to);
    return new URL(mail.text.match(/https:\/\/\S+/)[0].replace("/#/", "/")).searchParams.get("jeton");
  };
  async function person(name, email) {
    await post("/api/auth/signup", { name, email, password: PASSWORD });
    await post("/api/auth/verify-email", { token: await lastLink(email) });
    const login = await post("/api/auth/login", { email, password: PASSWORD });
    return { cookie: `${SESSION_COOKIE}=${readCookie(login.headers["set-cookie"], SESSION_COOKIE)}`, email };
  }
  async function company(owner, { slug = "atelier", offerId = "starter" } = {}) {
    const linked = await createCompanyService({ store }).link({
      slug, legalName: "Atelier Élan SARL", tradeName: "Atelier Élan", country: "MA", sector: "fabrication",
      contactEmail: "contact@exemple.ma", cockpitUrl: `https://${slug}.exemple.ma`, ownerEmail: owner.email
    });
    await store.updateCompany(linked.id, { offerId });
    return linked;
  }
  return { app, store, post, get, person, company };
}

test("a company's direction sees its offer and its seats, and asks for another without changing it", async (t) => {
  const context = await setUp();
  t.after(() => context.app.close());
  const owner = await context.person("Sara", "sara@exemple.ma");
  await context.company(owner);

  const read = await context.get("/api/companies/atelier/offer", owner.cookie);
  assert.equal(read.statusCode, 200);
  const offer = read.json();
  assert.equal(offer.offer.id, "starter");
  assert.equal(offer.offer.maxUsers, 3);
  assert.equal(offer.offer.aiBudgetUsd, 15);
  assert.deepEqual(offer.seats, { members: 1, invited: 0, max: 3 });
  assert.equal(offer.status, "active");
  assert.match(offer.explanation, /actif/);
  assert.ok(offer.offers.some((entry) => entry.id === "business"), "the other offers, to compare");

  const asked = await context.post("/api/companies/atelier/offer-request", { offerId: "business", note: "Nous serons 6." }, owner.cookie);
  assert.equal(asked.statusCode, 200);
  const after = (await context.get("/api/companies/atelier/offer", owner.cookie)).json();
  assert.equal(after.offer.id, "starter", "nothing changes before the platform applies it");
  assert.equal(after.requests.at(-1).offerId, "business");
  assert.equal((await context.post("/api/companies/atelier/offer-request", { offerId: "starter" }, owner.cookie)).statusCode, 409);

  // Someone else, or a member who does not manage the company, sees nothing.
  const stranger = await context.person("Karim", "karim@exemple.ma");
  assert.equal((await context.get("/api/companies/atelier/offer", stranger.cookie)).statusCode, 403);
  assert.equal((await context.get("/api/companies/atelier/offer")).statusCode, 401);
});

test("only the platform's administrators open the administration", async (t) => {
  const context = await setUp();
  t.after(() => context.app.close());
  const owner = await context.person("Sara", "sara@exemple.ma");
  await context.company(owner);
  const admin = await context.person("Admin", "admin@plateforme.example");

  assert.equal((await context.get("/api/auth/me", owner.cookie)).json().platformAdmin, false);
  assert.equal((await context.get("/api/auth/me", admin.cookie)).json().platformAdmin, true, "named by the e-mail, case and spaces aside");
  assert.equal((await context.get("/api/admin/overview", owner.cookie)).statusCode, 403);
  assert.equal((await context.post("/api/admin/companies/atelier/status", { status: "suspended" }, owner.cookie)).statusCode, 403);
  assert.equal((await context.post("/api/admin/offers/starter", { maxUsers: 99 }, owner.cookie)).statusCode, 403);

  const overview = (await context.get("/api/admin/overview", admin.cookie)).json();
  assert.equal(overview.companies.length, 1);
  assert.equal(overview.companies[0].offerLabel, "Essentiel");
  assert.deepEqual(overview.companies[0].seats, { members: 1, invited: 0 });
  assert.ok(overview.offers.length >= 3);
  assert.ok(!Object.hasOwn(overview.statuses, "provisioning"), "a creation is not a state one sets");
});

test("the administration changes a company's offer through the queue, its data kept, and says what to adjust", async (t) => {
  const context = await setUp();
  t.after(() => context.app.close());
  const owner = await context.person("Sara", "sara@exemple.ma");
  const atelier = await context.company(owner, { offerId: "business" });
  for (const [index, name] of ["Karim", "Samir", "Nadia"].entries()) {
    const member = await context.person(name, `${name.toLowerCase()}@exemple.ma`);
    const account = await context.store.findAccountByEmail(member.email);
    await context.store.setMembership({ accountId: account.id, companyId: atelier.id, role: index === 0 ? "admin" : "viewer" });
  }
  const admin = await context.person("Admin", "admin@plateforme.example");

  await context.post("/api/companies/atelier/offer-request", { offerId: "starter" }, owner.cookie);
  const overview = (await context.get("/api/admin/overview", admin.cookie)).json();
  assert.equal(overview.requests[0].slug, "atelier");
  assert.equal(overview.requests[0].offerLabel, "Essentiel");

  const changed = await context.post("/api/admin/companies/atelier/offer", { offerId: "starter" }, admin.cookie);
  assert.equal(changed.statusCode, 200);
  assert.equal(changed.json().offerId, "starter");
  assert.match(changed.json().adjustments[0], /4 membres actifs pour 3 places/);
  assert.equal((await context.store.findCompanyBySlug("atelier")).offerId, "starter");

  // The cockpit gets the new limits from the queue: tenant.sh plan.
  const provisioning = createProvisioningService({ store: context.store, clock: () => new Date("2026-12-06T09:00:00Z") });
  const job = await provisioning.claim();
  assert.deepEqual(job.args, ["plan", "atelier", "--plan=starter", "--plan-label=Essentiel", "--max-users=3", "--max-agents=4", "--ai-budget=15", "--modules=all", "--storage-mb=none"]);

  // One job at a time for a cockpit.
  const again = await context.post("/api/admin/companies/atelier/offer", { offerId: "business" }, admin.cookie);
  assert.equal(again.statusCode, 409);
  assert.equal((await context.post("/api/admin/companies/atelier/offer", { offerId: "nope" }, admin.cookie)).statusCode, 404);
});

test("the administration sets a company's state and the offers", async (t) => {
  const context = await setUp();
  t.after(() => context.app.close());
  const owner = await context.person("Sara", "sara@exemple.ma");
  await context.company(owner);
  const admin = await context.person("Admin", "admin@plateforme.example");

  const suspended = await context.post("/api/admin/companies/atelier/status", { status: "suspended" }, admin.cookie);
  assert.equal(suspended.statusCode, 200);
  assert.equal(suspended.json().status, "suspended");
  const told = (await context.get("/api/companies/atelier/offer", owner.cookie)).json();
  assert.match(told.explanation, /lecture seule.*données sont gardées/, "the direction is told what it means");
  assert.equal((await context.post("/api/admin/companies/atelier/status", { status: "provisioning" }, admin.cookie)).statusCode, 400);

  const created = await context.post("/api/admin/offers/atelier-pro", { label: "Atelier Pro", agentScope: "team", priceMad: "999", maxUsers: "6", maxAgents: "", aiBudgetUsd: "30", trialDays: "30", open: true }, admin.cookie);
  assert.equal(created.statusCode, 200);
  assert.deepEqual({ ...created.json().offer, agents: undefined }, { id: "atelier-pro", label: "Atelier Pro", priceMad: 999, agentScope: "team", agents: undefined, maxUsers: 6, maxAgents: null, aiBudgetUsd: 30, modules: null, storageMb: null, trialDays: 30, open: true, position: 0 });
  const closed = await context.post("/api/admin/offers/atelier-pro", { open: false }, admin.cookie);
  assert.equal(closed.json().offer.open, false);
  assert.equal(closed.json().offer.maxUsers, 6, "only what is given changes");
  assert.equal((await context.post("/api/admin/offers/atelier-pro", { trialDays: "999" }, admin.cookie)).statusCode, 400);
  const events = (await context.store.events()).map((event) => event.type);
  assert.ok(events.includes("admin_status_set") && events.includes("offer_set"), "every change in the journal");
});
