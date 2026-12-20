import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { InMemoryRepository, buildApi } from "../src/index.js";
import { planFromEnv, planRightsModules } from "../src/company/plans.js";
import { createStorageMeter, storageFull } from "../src/company/storage-usage.js";
import { adminEmailsFrom } from "../src/platform/administration.js";
import { createCompanyService } from "../src/platform/companies.js";
import { createPlatformMailer, createTestInbox } from "../src/platform/mailer.js";
import { createMemoryPlatformStore } from "../src/platform/memory-store.js";
import { offerChanges, readOfferModules } from "../src/platform/offers.js";
import { createProvisioningService } from "../src/platform/provisioning.js";
import { SESSION_COOKIE, buildPlatform, readCookie } from "../src/platform/server.js";
import { generatePortalKeys, signPortalTicket, verifyPortalTicket } from "../src/security/portal-token.js";
import { createMemoryRightsBook, limitToPlan, rightsFor } from "../src/security/rights.js";
import { createSecurityConfig } from "../src/security/security-config.js";
import { buildAuthenticatedApi } from "../test-support/api-auth.js";

// Support and offers (cahier des charges plateforme, sections 10 and 11): an
// offer opens some modules and gives some storage; the support enters a
// company's cockpit only when its direction opens it, for a few hours, in
// reading only, and every step is in the journals. Invented people and
// companies only.

const BASE_URL = "https://portail.exemple.ma";
const PASSWORD = "example-atelier-26";
const keys = generatePortalKeys();

test("an offer names its modules and its storage; empty is all and no limit", () => {
  assert.deepEqual(readOfferModules("finance, commercial"), ["commercial", "finance"], "in their order");
  assert.equal(readOfferModules("tous"), null);
  assert.equal(readOfferModules(""), null);
  assert.throws(() => readOfferModules("compta"), /compta inconnu/);
  assert.deepEqual(offerChanges({ modules: "commercial", storageMb: "500" }), { modules: ["commercial"], storageMb: 500 });
  assert.deepEqual(offerChanges({ storageMb: "" }), { storageMb: null });

  const plan = planFromEnv({ HKIDS_PLAN: "starter", HKIDS_PLAN_MODULES: "commercial,production", HKIDS_PLAN_STORAGE_MB: "500" });
  assert.deepEqual(plan.modules, ["commercial", "production"]);
  assert.equal(plan.storageMb, 500);
  assert.deepEqual([...planRightsModules(plan)].sort(), ["atelier", "clients", "ventes", "whatsapp"]);
  assert.equal(planFromEnv({ HKIDS_PLAN: "starter", HKIDS_PLAN_MODULES: "all" }).modules, null);
  assert.equal(planFromEnv({ HKIDS_PLAN: "starter", HKIDS_PLAN_STORAGE_MB: "none" }).storageMb, null);
  assert.throws(() => planFromEnv({ HKIDS_PLAN: "starter", HKIDS_PLAN_MODULES: "compta" }), /inconnu/);
});

test("a cockpit is created with its offer's modules and storage", async () => {
  const store = createMemoryPlatformStore({ clock: () => new Date("2026-12-09T09:00:00Z") });
  await store.saveOffer({ ...(await store.findOffer("starter")), modules: ["commercial", "finance"], storageMb: 500 });
  const account = await store.createAccount({ email: "sara@exemple.ma", name: "Sara", passwordHash: "scrypt$x" });
  await createCompanyService({ store }).create(account, { legalName: "Atelier Élan SARL", tradeName: "Atelier Élan", country: "MA", sector: "fabrication", contactEmail: "contact@exemple.ma", language: "fr", offerId: "starter" });
  const { args } = await createProvisioningService({ store }).claim();
  assert.ok(args.includes("--modules=commercial,finance"), args.join(" "));
  assert.ok(args.includes("--storage-mb=500"));
});

test("what the offer does not open is closed to everyone, the owner and the agents included", async (t) => {
  t.after(() => limitToPlan(null));
  limitToPlan(planRightsModules({ modules: ["commercial"] }));
  const owner = rightsFor(await createMemoryRightsBook().state(), "owner");
  assert.equal(owner.can("ventes"), true);
  assert.equal(owner.can("finance"), false, "finance is not in the offer");
  assert.equal(owner.can("pilotage"), true, "the steering is every company's");
  assert.equal(owner.allowsTool("bilan_caisse"), false, "an agent does not read the cash for them");
  assert.equal(owner.allowsTool("clients"), true);

  const repository = new InMemoryRepository();
  const { app, inject } = await buildAuthenticatedApi({ repository, subscription: { id: "starter", label: "Starter", maxUsers: null, maxAgents: null, aiBudgetUsd: null, modules: ["commercial"], storageMb: null } });
  t.after(() => app.close());
  const cash = await inject({ method: "GET", url: "/api/cash" });
  assert.equal(cash.statusCode, 403);
  assert.equal(cash.json().details.code, "MODULE_NOT_IN_OFFER");
  assert.equal((await inject({ method: "GET", url: "/api/clients" })).statusCode, 200);
});

test("a full storage takes no new file; the direction reads what is used", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "hkids-storage-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, "photo.jpg"), Buffer.alloc(300 * 1024));
  const meter = createStorageMeter({ dirs: [dir] });
  const usage = await meter.usage();
  assert.equal(usage.files, 1);
  assert.equal(usage.bytes, 300 * 1024);
  assert.equal(storageFull(usage, 1), false);
  assert.equal(storageFull({ bytes: 2 * 1024 * 1024 }, 1), true);
  assert.equal(storageFull(usage, null), false, "no limit");

  const repository = new InMemoryRepository();
  const { app, inject } = await buildAuthenticatedApi({ repository, dataDir: dir, subscription: { id: "starter", label: "Starter", maxUsers: null, maxAgents: null, aiBudgetUsd: null, modules: null, storageMb: 0 } });
  t.after(() => app.close());
  const upload = await inject({ method: "POST", url: "/api/company/logo", payload: { image: `data:image/png;base64,${Buffer.alloc(80 * 1024).toString("base64")}` } });
  assert.equal(upload.statusCode, 507);
  assert.equal(upload.json().details.code, "STORAGE_FULL");
  const company = (await inject({ method: "GET", url: "/api/company" })).json();
  assert.equal(company.plan.storage.files >= 1, true, "what is used, shown to the direction");
  limitToPlan(null);
});

async function portal() {
  const clock = { value: new Date("2026-12-09T09:00:00Z") };
  const store = createMemoryPlatformStore({ clock: () => clock.value });
  const inbox = createTestInbox({ clock: () => clock.value });
  const app = buildPlatform({
    store,
    mailer: createPlatformMailer({ env: {}, inbox }),
    baseUrl: BASE_URL,
    signingKey: keys.privateKey,
    clock: () => clock.value,
    rateLimits: { auth: 1000, other: 1000 },
    notifyCockpit: async () => true,
    adminEmails: adminEmailsFrom("admin@plateforme.example")
  });
  const post = (url, payload, cookie = "") => app.inject({ method: "POST", url, payload, headers: { "content-type": "application/json", origin: BASE_URL, ...(cookie ? { cookie } : {}) } });
  const get = (url, cookie = "") => app.inject({ method: "GET", url, headers: cookie ? { cookie } : {} });
  const person = async (name, email) => {
    await post("/api/auth/signup", { name, email, password: PASSWORD });
    const mail = (await inbox.messages({ limit: 50 })).find((message) => message.to === email);
    await post("/api/auth/verify-email", { token: new URL(mail.text.match(/https:\/\/\S+/)[0].replace("/#/", "/")).searchParams.get("jeton") });
    const login = await post("/api/auth/login", { email, password: PASSWORD });
    return { cookie: `${SESSION_COOKIE}=${readCookie(login.headers["set-cookie"], SESSION_COOKIE)}`, email };
  };
  return { app, store, clock, post, get, person };
}

test("the support enters a company only while its direction lets it in, in reading only, and it is all journaled", async (t) => {
  const context = await portal();
  t.after(() => context.app.close());
  const owner = await context.person("Sara", "sara@exemple.ma");
  const admin = await context.person("Admin", "admin@plateforme.example");
  const stranger = await context.person("Karim", "karim@exemple.ma");
  await createCompanyService({ store: context.store }).link({ slug: "atelier", legalName: "Atelier Élan SARL", tradeName: "Atelier Élan", country: "MA", sector: "fabrication", contactEmail: "contact@exemple.ma", cockpitUrl: "https://atelier.exemple.ma", ownerEmail: owner.email });

  const closed = await context.post("/api/admin/companies/atelier/support-enter", {}, admin.cookie);
  assert.equal(closed.statusCode, 403);
  assert.equal(closed.json().details?.code ?? closed.json().code, "SUPPORT_NOT_GRANTED");
  assert.equal((await context.post("/api/companies/atelier/support", { hours: 4, reason: "Vérifier une facture" }, stranger.cookie)).statusCode, 403, "only its direction opens it");
  assert.equal((await context.post("/api/companies/atelier/support", { hours: 100, reason: "Vérifier une facture" }, owner.cookie)).statusCode, 400);
  assert.equal((await context.post("/api/companies/atelier/support", { hours: 4, reason: "x" }, owner.cookie)).statusCode, 400, "a reason is asked");

  const opened = await context.post("/api/companies/atelier/support", { hours: 4, reason: "Vérifier une facture qui ne s'affiche pas" }, owner.cookie);
  assert.equal(opened.statusCode, 200);
  assert.equal(opened.json().active.expiresAt, "2026-12-09T13:00:00.000Z");
  assert.equal((await context.post("/api/admin/companies/atelier/support-enter", {}, stranger.cookie)).statusCode, 403, "only the platform's administrators enter");
  const overview = (await context.get("/api/admin/overview", admin.cookie)).json();
  assert.equal(overview.companies.find((company) => company.slug === "atelier").supportUntil, "2026-12-09T13:00:00.000Z");

  const entered = await context.post("/api/admin/companies/atelier/support-enter", {}, admin.cookie);
  assert.equal(entered.statusCode, 200);
  const claims = verifyPortalTicket(entered.json().url.split("#portail=")[1], { publicKey: keys.publicKey, audience: "atelier", now: context.clock.value });
  assert.equal(claims.role, "viewer", "in reading only");
  assert.equal(claims.support.until, "2026-12-09T13:00:00.000Z");

  context.clock.value = new Date("2026-12-09T13:00:01Z");
  assert.equal((await context.post("/api/admin/companies/atelier/support-enter", {}, admin.cookie)).statusCode, 403, "past its end");
  context.clock.value = new Date("2026-12-09T14:00:00Z");
  await context.post("/api/companies/atelier/support", { hours: 2, reason: "Revoir le stock avec vous" }, owner.cookie);
  await context.post("/api/companies/atelier/support/revoke", {}, owner.cookie);
  assert.equal((await context.post("/api/admin/companies/atelier/support-enter", {}, admin.cookie)).statusCode, 403, "closed by the direction");
  const types = (await context.store.events({})).map((event) => event.type);
  for (const type of ["support_access_granted", "support_access_entered", "support_access_revoked", "support_access_refused"]) {
    assert.ok(types.includes(type), type);
  }
});

test("the cockpit lets the support in under an account of its own, in reading only, for an hour at most, and writes it down", async (t) => {
  // The sessions are checked against the real clock: the times follow it.
  const now = new Date();
  const at = (hours) => new Date(now.getTime() + hours * 3600 * 1000).toISOString();
  const repository = new InMemoryRepository();
  const app = buildApi({ repository, portalPublicKey: keys.publicKey, portalUrl: BASE_URL, clock: () => now, security: createSecurityConfig({ NODE_ENV: "production", RATE_LIMIT_LOGIN_MAX: "100", DIRECTION_TWO_FACTOR: "off" }) });
  t.after(() => app.close());
  const admin = { id: "compte-admin", email: "admin@plateforme.example", name: "Admin" };
  const ticket = (until, role = "viewer") => signPortalTicket({ account: admin, company: "hkids", role, support: { grant: "g-1", until }, now }, keys.privateKey);
  const enter = async (token) => app.inject({ method: "POST", url: "/api/auth/portal", payload: { token } });

  const ended = await enter(ticket(at(-0.1)));
  assert.equal(ended.statusCode, 401);
  assert.equal(ended.json().details.code, "SUPPORT_ACCESS_ENDED");
  assert.equal((await enter(ticket(at(4), "owner"))).statusCode, 401, "the support is never more than a reader");

  const entered = await enter(ticket(at(4)));
  assert.equal(entered.statusCode, 200);
  assert.equal(entered.json().user.role, "viewer");
  assert.equal(entered.json().expiresAt, at(1), "an hour at most");
  const user = await repository.getUser("support-compte-admin");
  assert.equal(user.metadata.support, true);
  assert.equal(user.email, null, "never mistaken for a member");
  const audit = await repository.listAuditEvents({});
  assert.ok(audit.some((event) => event.type === "support_access_entered"));
  const write = await app.inject({ method: "POST", url: "/api/clients", headers: { authorization: `Bearer ${entered.json().token}` }, payload: { name: "Nouveau client" } });
  assert.equal(write.statusCode, 403, "nothing written");
});
