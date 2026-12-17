import assert from "node:assert/strict";
import test from "node:test";
import { TEAM_TEMPLATES } from "../src/agent/team-templates.js";
import { planFromEnv } from "../src/company/plans.js";
import { RESERVED_SLUGS, SECTORS, createCompanyService } from "../src/platform/companies.js";
import { createMemoryPlatformStore } from "../src/platform/memory-store.js";
import { createOfferService } from "../src/platform/offers.js";
import { DEFAULT_GRACE_DAYS, SECTOR_TEMPLATE, createProvisioningService, graceDaysFromEnv } from "../src/platform/provisioning.js";

// The creation queue and the subscription states (src/platform/provisioning.js),
// on the memory store and a clock moved by hand. Invented companies only.

const DAY = 24 * 60 * 60 * 1000;
const COMPANY = Object.freeze({
  legalName: "Atelier Élan SARL",
  tradeName: "Atelier Élan",
  country: "MA",
  sector: "fabrication",
  contactEmail: "contact@atelier-elan.ma",
  language: "fr",
  offerId: "starter"
});
const URL_OF = (slug) => `https://${slug}.exemple.ma`;

async function setUp({ graceDays } = {}) {
  let now = new Date("2026-12-01T08:00:00.000Z");
  const clock = () => now;
  const store = createMemoryPlatformStore({ clock });
  const account = await store.createAccount({ email: "sara@atelier-elan.ma", name: "Sara", passwordHash: "scrypt$x" });
  return {
    store,
    account,
    companies: createCompanyService({ store }),
    offers: createOfferService({ store }),
    provisioning: createProvisioningService({ store, clock, graceDays }),
    advance: (ms) => {
      now = new Date(now.getTime() + ms);
    },
    now: () => now
  };
}

async function create(context, change = {}) {
  return (await context.companies.create(context.account, { ...COMPANY, ...change })).slug;
}

// Takes the next job and ends it well, as scripts/provision.sh does.
async function run(context) {
  const claimed = await context.provisioning.claim();
  await context.provisioning.finish(claimed.job.id, claimed.job.kind === "create" ? { cockpitUrl: URL_OF(claimed.slug) } : {});
  return [claimed.job.kind, claimed.slug];
}

const statusOf = async (context, slug) => (await context.store.findCompanyBySlug(slug)).status;

// --- creation -------------------------------------------------------------------

test("a company created waits in the queue, and its cockpit gets its offer's limits", async () => {
  const context = await setUp();
  const slug = await create(context, { legalName: "Atelier\nÉlan $(reboot) SARL" });
  assert.equal(await statusOf(context, slug), "provisioning");

  const { job, args } = await context.provisioning.claim();
  assert.equal(job.status, "running");
  assert.deepEqual(args, [
    "create", "atelier-elan", "--name=Atelier Élan $(reboot) SARL", "--short-name=Atelier Élan", "--email=contact@atelier-elan.ma",
    "--plan=starter", "--modele=fabricant", "--plan-label=Essentiel", "--max-users=3", "--max-agents=4", "--ai-budget=15",
    "--modules=all", "--storage-mb=none"
  ]);
  assert.ok(args.every((argument) => !/[\0\r\n]/.test(argument)), "one line each, no NUL: the service splits on NUL");
  assert.equal(await context.provisioning.claim(), null, "a job is taken once");
});

test("the limits given to the cockpit are the ones it then reads", async () => {
  const context = await setUp();
  await context.offers.set("sur-mesure", { label: "Sur mesure", agentScope: "library", maxUsers: 7, aiBudgetUsd: "", maxAgents: "" });
  await create(context, { offerId: "sur-mesure", sector: "negoce" });
  const { args } = await context.provisioning.claim();
  const value = (name) => args.find((argument) => argument.startsWith(`--${name}=`)).slice(name.length + 3);
  assert.equal(value("modele"), "commerce");
  // The names scripts/tenant.sh writes in the cockpit's .env.
  const plan = planFromEnv({
    HKIDS_PLAN: value("plan"),
    HKIDS_PLAN_LABEL: value("plan-label"),
    HKIDS_PLAN_MAX_USERS: value("max-users"),
    HKIDS_PLAN_MAX_AGENTS: value("max-agents"),
    HKIDS_PLAN_AI_BUDGET_USD: value("ai-budget")
  });
  assert.deepEqual([plan.id, plan.label, plan.maxUsers, plan.maxAgents, plan.aiBudgetUsd], ["enterprise", "Sur mesure", 7, null, null]);
});

test("each sector of the form has a team that exists", () => {
  assert.deepEqual(Object.keys(SECTOR_TEMPLATE).sort(), Object.keys(SECTORS).sort());
  assert.ok(Object.values(SECTOR_TEMPLATE).every((template) => Object.hasOwn(TEAM_TEMPLATES, template)));
});

test("a created company never takes a reserved address nor one too long for a cockpit", async () => {
  const context = await setUp();
  assert.ok(RESERVED_SLUGS.includes("hkids"));
  assert.equal(await create(context, { tradeName: "HKIDS" }), "hkids-2");
  const long = "Menuiserie Artisanale du Grand Atlas Marocain";
  const first = await create(context, { tradeName: long });
  const second = await create(context, { tradeName: long });
  assert.notEqual(first, second);
  for (const slug of [first, second]) {
    assert.ok(slug.length <= 30 && /^[a-z][a-z0-9-]*[a-z0-9]$/.test(slug), slug);
  }
});

test("a created cockpit opens its trial; without trial days it waits for payment", async () => {
  const context = await setUp();
  const slug = await create(context);
  assert.deepEqual(await run(context), ["create", slug]);
  const opened = await context.store.findCompanyBySlug(slug);
  assert.deepEqual(
    [opened.status, opened.cockpitUrl, opened.trialEndsAt],
    ["trial", URL_OF(slug), new Date(context.now().getTime() + 14 * DAY).toISOString()]
  );
  const [shown] = await context.companies.listForAccount(context.account);
  assert.deepEqual([shown.status, shown.offerId, shown.trialEndsAt, shown.cockpitUrl], ["trial", "starter", opened.trialEndsAt, URL_OF(slug)]);

  await context.offers.set("business", { trialDays: "0" });
  const paid = await create(context, { tradeName: "Bureau Nord", offerId: "business" });
  await run(context);
  const waiting = await context.store.findCompanyBySlug(paid);
  assert.deepEqual([waiting.status, waiting.trialEndsAt], ["payment_pending", null]);
});

test("a creation ends only with the https address of its cockpit, once", async () => {
  const context = await setUp();
  const slug = await create(context);
  const { job } = await context.provisioning.claim();
  for (const cockpitUrl of [null, "pas-une-adresse", "http://atelier-elan.exemple.ma"]) {
    await assert.rejects(context.provisioning.finish(job.id, { cockpitUrl }), { code: "URL_INVALID" });
  }
  assert.equal(await statusOf(context, slug), "provisioning", "a refused address changes nothing");
  await context.provisioning.finish(job.id, { cockpitUrl: `${URL_OF(slug)}/chemin` });
  assert.equal((await context.store.findCompanyBySlug(slug)).cockpitUrl, URL_OF(slug));
  await assert.rejects(context.provisioning.finish(job.id, { cockpitUrl: URL_OF(slug) }), { code: "JOB_UNKNOWN" });
  await assert.rejects(context.provisioning.finish(999), { code: "JOB_UNKNOWN" });
});

test("a failed creation keeps its reason and goes back in the queue once, by hand", async () => {
  const context = await setUp();
  const slug = await create(context);
  await assert.rejects(context.provisioning.requeue(slug), { code: "JOB_PENDING" });
  const { job } = await context.provisioning.claim();
  await context.provisioning.fail(job.id, "Docker\ninjoignable");
  await assert.rejects(context.provisioning.fail(job.id, "encore"), { code: "JOB_UNKNOWN" });
  assert.equal(await statusOf(context, slug), "provisioning");
  assert.deepEqual(
    (await context.provisioning.jobs({ status: "failed" })).map((entry) => [entry.slug, entry.kindLabel, entry.error]),
    [[slug, "Création du cockpit", "Docker injoignable"]]
  );

  await context.provisioning.requeue(slug);
  assert.deepEqual(await run(context), ["create", slug]);
  await assert.rejects(context.provisioning.requeue(slug), { code: "COMPANY_NOT_PROVISIONING" });
  await assert.rejects(context.provisioning.requeue("inconnue"), { code: "COMPANY_UNKNOWN" });
});

test("a job left running by a stopped service fails after 30 minutes, not before", async () => {
  const context = await setUp();
  await create(context);
  const { job } = await context.provisioning.claim();
  context.advance(29 * 60 * 1000);
  await context.provisioning.claim();
  assert.equal((await context.store.findJob(job.id)).status, "running");
  context.advance(2 * 60 * 1000);
  await context.provisioning.claim();
  const failed = await context.store.findJob(job.id);
  assert.deepEqual([failed.status, failed.error], ["failed", "interrompu"]);
});

test("jobs are taken oldest first, and a company without an offer fails its job instead of blocking the queue", async () => {
  const context = await setUp();
  const orphan = await context.store.createCompany({
    ...COMPANY, slug: "sans-offre", status: "provisioning", ownerAccountId: context.account.id, offerId: null, job: "create"
  });
  const slug = await create(context);
  await assert.rejects(context.provisioning.claim(), { code: "OFFER_MISSING" });
  assert.deepEqual((await context.provisioning.jobs({ status: "failed" })).map((entry) => entry.companyId), [orphan.id]);
  assert.deepEqual(await run(context), ["create", slug]);
});

// --- the subscription -----------------------------------------------------------

test("a trial over waits for payment, then is suspended after the grace days, its cockpit too", async () => {
  const context = await setUp({ graceDays: 7 });
  const slug = await create(context);
  await run(context);
  context.advance(14 * DAY - 1);
  assert.deepEqual(await context.provisioning.sweep(), []);
  context.advance(1);
  assert.deepEqual(await context.provisioning.sweep(), [{ slug, status: "payment_pending" }]);
  assert.deepEqual(await context.provisioning.sweep(), [], "changed once");
  assert.ok((await context.companies.listForAccount(context.account))[0].cockpitUrl, "still open during the grace days");
  context.advance(7 * DAY - 1);
  assert.deepEqual(await context.provisioning.sweep(), []);
  context.advance(1);
  assert.deepEqual(await context.provisioning.sweep(), [{ slug, status: "suspended" }]);
  assert.equal((await context.companies.listForAccount(context.account))[0].cockpitUrl, null);
  assert.deepEqual((await context.provisioning.claim()).args, ["suspend", slug]);
});

test("a company that paid is not suspended; a suspended one reopens when it pays", async () => {
  const context = await setUp({ graceDays: 7 });
  const slug = await create(context);
  await run(context);
  await context.provisioning.setStatus(slug, "active");
  assert.equal((await context.store.findCompanyBySlug(slug)).trialEndsAt, null);
  context.advance(365 * DAY);
  assert.deepEqual(await context.provisioning.sweep(), []);
  assert.equal(await context.provisioning.claim(), null, "its cockpit was already open: nothing to do");

  await context.provisioning.setStatus(slug, "suspended");
  assert.deepEqual(await run(context), ["suspend", slug]);
  await context.provisioning.setStatus(slug, "terminated");
  assert.equal(await context.provisioning.claim(), null, "its cockpit is already closed");
  await context.provisioning.setStatus(slug, "active");
  assert.deepEqual(await run(context), ["resume", slug]);
});

test("a state that does not exist, or a company without its cockpit, is refused", async () => {
  const context = await setUp();
  const slug = await create(context);
  await assert.rejects(context.provisioning.setStatus(slug, "active"), { code: "COMPANY_PROVISIONING" });
  await run(context);
  for (const status of ["provisioning", "gratuite", undefined]) {
    await assert.rejects(context.provisioning.setStatus(slug, status), { code: "STATUS_INVALID" });
  }
  await assert.rejects(context.provisioning.setStatus("inconnue", "active"), { code: "COMPANY_UNKNOWN" });
});

test("what happens to a company is written in the portal's journal", async () => {
  const context = await setUp();
  const slug = await create(context);
  await run(context);
  await context.provisioning.setStatus(slug, "suspended");
  const { job } = await context.provisioning.claim();
  await context.provisioning.fail(job.id, "panne");
  const types = (await context.store.events({})).map((event) => event.type);
  for (const type of ["job_done", "subscription_changed", "job_failed"]) {
    assert.ok(types.includes(type), type);
  }
});

test("the grace days come from PLATFORM_GRACE_DAYS, or the default", () => {
  assert.equal(graceDaysFromEnv({ PLATFORM_GRACE_DAYS: "3" }), 3);
  assert.equal(graceDaysFromEnv({ PLATFORM_GRACE_DAYS: "0" }), 0);
  for (const value of [undefined, "", "-1", "bientôt"]) {
    assert.equal(graceDaysFromEnv({ PLATFORM_GRACE_DAYS: value }), DEFAULT_GRACE_DAYS);
  }
});

// A company has one job waiting or running at most: what changed while one ran
// is caught up once it ends.
test("a company that pays while its suspension runs is reopened afterwards", async () => {
  const context = await setUp();
  const slug = await create(context);
  await run(context);
  await context.provisioning.setStatus(slug, "suspended");
  const { job } = await context.provisioning.claim();
  await context.provisioning.setStatus(slug, "active");
  await context.provisioning.finish(job.id);
  assert.deepEqual((await context.provisioning.claim())?.args, ["resume", slug]);
});

test("a company suspended again while its reactivation runs is closed afterwards", async () => {
  const context = await setUp();
  const slug = await create(context);
  await run(context);
  await context.provisioning.setStatus(slug, "suspended");
  await run(context);
  await context.provisioning.setStatus(slug, "active");
  const { job } = await context.provisioning.claim();
  await context.provisioning.setStatus(slug, "terminated");
  await context.provisioning.finish(job.id);
  assert.deepEqual((await context.provisioning.claim())?.args, ["suspend", slug]);
});

test("a suspension that ends in the state asked queues nothing more", async () => {
  const context = await setUp();
  const slug = await create(context);
  await run(context);
  await context.provisioning.setStatus(slug, "suspended");
  await run(context);
  assert.equal(await context.provisioning.claim(), null);
});
