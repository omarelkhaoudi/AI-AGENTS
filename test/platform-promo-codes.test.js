import assert from "node:assert/strict";
import test from "node:test";
import { adminEmailsFrom } from "../src/platform/administration.js";
import { createMemoryPlatformStore } from "../src/platform/memory-store.js";
import { createPlatformMailer, createTestInbox } from "../src/platform/mailer.js";
import { createProvisioningService } from "../src/platform/provisioning.js";
import { readPromoCode } from "../src/platform/promo-codes.js";
import { buildPlatform, readCookie, SESSION_COOKIE } from "../src/platform/server.js";
import { generatePortalKeys } from "../src/security/portal-token.js";

// The codes for a longer free trial (src/platform/promo-codes.js): made by the
// platform's administrators, typed by a person creating a company, and counted.
// Through the portal's own routes, on the memory store and a clock moved by
// hand. Invented people and companies only.

const BASE_URL = "https://portail.exemple.ma";
const PASSWORD = "example-atelier-26";
const DAY = 24 * 60 * 60 * 1000;
const COMPANY = Object.freeze({ legalName: "Atelier Élan SARL", tradeName: "Atelier Élan", country: "MA", sector: "fabrication", contactEmail: "contact@exemple.ma", language: "fr", offerId: "starter" });

async function setUp() {
  let now = new Date("2026-12-14T09:00:00Z");
  const clock = () => now;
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
    adminEmails: adminEmailsFrom("admin@plateforme.example")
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
    return `${SESSION_COOKIE}=${readCookie(login.headers["set-cookie"], SESSION_COOKIE)}`;
  }
  const provisioning = createProvisioningService({ store, clock });
  // The creation service's part: the cockpit is made, the trial opens.
  async function open() {
    const claimed = await provisioning.claim();
    return provisioning.finish(claimed.job.id, { cockpitUrl: `https://${claimed.slug}.exemple.ma` });
  }
  return {
    app, store, post, get, person, open,
    admin: await person("Hiba", "admin@plateforme.example"),
    advance: (ms) => {
      now = new Date(now.getTime() + ms);
    },
    now: () => now
  };
}

test("a code is read whatever its case, and only a code is one", () => {
  assert.equal(readPromoCode(" test30 "), "TEST30");
  assert.equal(readPromoCode("Salon-2027"), "SALON-2027");
  for (const value of ["", "ab", "-TEST", "TEST 30", "TEST_30", "é".repeat(5), "A".repeat(25), null, undefined]) {
    assert.equal(readPromoCode(value), null, String(value));
  }
});

test("a company created with a code has the code's days of trial, where its offer gives fourteen", async (t) => {
  const context = await setUp();
  t.after(() => context.app.close());
  const made = await context.post("/api/admin/promo-codes", { code: "test30", trialDays: "30", maxUses: "", expiresOn: "", note: "  salon de  Casablanca " }, context.admin);
  assert.equal(made.statusCode, 201);
  assert.deepEqual(
    { ...made.json().promoCode, createdAt: null },
    { code: "TEST30", trialDays: 30, maxUses: null, uses: 0, companies: [], expiresAt: null, active: true, note: "salon de Casablanca", createdAt: null, usable: true, state: "Valable" }
  );

  const sara = await context.person("Sara", "sara@exemple.ma");
  const checked = await context.post("/api/promo-codes/check", { code: " Test30 " }, sara);
  assert.deepEqual(checked.json(), { promoCode: { code: "TEST30", trialDays: 30 } });

  assert.equal((await context.post("/api/companies", { ...COMPANY, promoCode: "test30" }, sara)).statusCode, 201);
  const opened = await context.open();
  assert.equal(opened.status, "trial");
  assert.equal(opened.trialEndsAt, new Date(context.now().getTime() + 30 * DAY).toISOString());

  // Without a code: the offer's own days.
  assert.equal((await context.post("/api/companies", { ...COMPANY, tradeName: "Sans Code", promoCode: "" }, sara)).statusCode, 201);
  assert.equal((await context.open()).trialEndsAt, new Date(context.now().getTime() + 14 * DAY).toISOString());

  // The administration sees who used the code.
  const overview = (await context.get("/api/admin/overview", context.admin)).json();
  assert.deepEqual(overview.promoCodes.map((code) => [code.code, code.uses, code.companies]), [["TEST30", 1, ["atelier-elan"]]]);
  assert.deepEqual(overview.companies.map((company) => [company.slug, company.promoCode]).sort(), [["atelier-elan", "TEST30"], ["sans-code", null]]);
  assert.ok((await context.store.events({ type: "promo_code_created" })).length === 1, "noted in the journal");
});

test("a code shorter than the offer's trial takes nothing away", async (t) => {
  const context = await setUp();
  t.after(() => context.app.close());
  await context.post("/api/admin/promo-codes", { code: "COURT", trialDays: 7 }, context.admin);
  const sara = await context.person("Sara", "sara@exemple.ma");
  await context.post("/api/companies", { ...COMPANY, promoCode: "COURT" }, sara);
  assert.equal((await context.open()).trialEndsAt, new Date(context.now().getTime() + 14 * DAY).toISOString());
});

test("a code is refused once used up, stopped or past its last day, and no company is created", async (t) => {
  const context = await setUp();
  t.after(() => context.app.close());
  await context.post("/api/admin/promo-codes", { code: "UNE-FOIS", trialDays: 30, maxUses: 1 }, context.admin);
  await context.post("/api/admin/promo-codes", { code: "NOEL", trialDays: 30, expiresOn: "2026-12-25" }, context.admin);
  const sara = await context.person("Sara", "sara@exemple.ma");
  const create = (promoCode, tradeName) => context.post("/api/companies", { ...COMPANY, tradeName, promoCode }, sara);
  const count = async () => (await context.store.listCompanies()).length;

  const unknown = await create("INCONNU", "Un");
  assert.equal(unknown.statusCode, 409);
  assert.equal(unknown.json().details.code, "PROMO_REFUSED");
  assert.match(unknown.json().error, /n'existe pas/);
  assert.match((await create("pas un code !", "Un")).json().error, /n'existe pas/);
  assert.equal(await count(), 0, "a refused code creates nothing");

  assert.equal((await create("UNE-FOIS", "Un")).statusCode, 201);
  const second = await create("une-fois", "Deux");
  assert.equal(second.statusCode, 409);
  assert.match(second.json().error, /autant de fois que prévu/);
  assert.match((await context.post("/api/promo-codes/check", { code: "UNE-FOIS" }, sara)).json().error, /autant de fois que prévu/);

  // Stopped by the administration, then started again.
  const stopped = await context.post("/api/admin/promo-codes/noel/active", { active: false }, context.admin);
  assert.equal(stopped.json().promoCode.state, "Ce code promo n'est plus valable.");
  assert.match((await create("NOEL", "Trois")).json().error, /n'est plus valable/);
  await context.post("/api/admin/promo-codes/NOEL/active", { active: true }, context.admin);
  assert.equal((await create("NOEL", "Trois")).statusCode, 201);

  // Valid to the end of its last day, not after.
  context.advance(11 * DAY);
  assert.equal(context.now().toISOString().slice(0, 10), "2026-12-25");
  assert.equal((await context.post("/api/promo-codes/check", { code: "NOEL" }, sara)).statusCode, 200);
  context.advance(DAY);
  assert.match((await create("NOEL", "Quatre")).json().error, /a expiré/);
  assert.equal(await count(), 2);
});

test("the last use of a code is given once, even when the check passed for two", async () => {
  const store = createMemoryPlatformStore();
  await store.createPromoCode({ code: "DERNIER", trialDays: 30, maxUses: 1 });
  const account = await store.createAccount({ email: "sara@exemple.ma", name: "Sara", passwordHash: "scrypt$x" });
  const fields = { legalName: "Essai SARL", tradeName: "Essai", country: "MA", sector: "autre", contactEmail: "contact@exemple.ma", language: "fr", status: "provisioning", ownerAccountId: account.id, promoCode: "DERNIER", promoTrialDays: 30 };
  assert.equal((await store.createCompany({ ...fields, slug: "un" })).promoCode, "DERNIER");
  await assert.rejects(store.createCompany({ ...fields, slug: "deux" }), { code: "PROMO_EXHAUSTED" });
  assert.equal((await store.findPromoCode("DERNIER")).uses, 1);
});

test("only the platform's administrators make and stop codes, and a code is made once", async (t) => {
  const context = await setUp();
  t.after(() => context.app.close());
  const sara = await context.person("Sara", "sara@exemple.ma");
  assert.equal((await context.post("/api/admin/promo-codes", { code: "TEST30", trialDays: 30 }, sara)).statusCode, 403);
  assert.equal((await context.post("/api/promo-codes/check", { code: "TEST30" })).statusCode, 401, "a visitor cannot try codes");

  assert.equal((await context.post("/api/admin/promo-codes", { code: "TEST30", trialDays: 30 }, context.admin)).statusCode, 201);
  assert.equal((await context.post("/api/admin/promo-codes/TEST30/active", { active: false }, sara)).statusCode, 403);
  const twice = await context.post("/api/admin/promo-codes", { code: "test30", trialDays: 60 }, context.admin);
  assert.equal(twice.statusCode, 409);
  assert.equal((await context.post("/api/admin/promo-codes/ABSENT/active", { active: false }, context.admin)).statusCode, 404);

  for (const input of [
    { code: "ab", trialDays: 30 },
    { code: "TEST 30", trialDays: 30 },
    { code: "BON", trialDays: 0 },
    { code: "BON", trialDays: 366 },
    { code: "BON", trialDays: "trente" },
    { code: "BON", trialDays: 30, maxUses: 0 },
    { code: "BON", trialDays: 30, expiresOn: "2026-02-30" },
    { code: "BON", trialDays: 30, expiresOn: "2026-12-01" },
    { code: "BON", trialDays: 30, expiresOn: "demain" }
  ]) {
    const refused = await context.post("/api/admin/promo-codes", input, context.admin);
    assert.equal(refused.statusCode, 400, JSON.stringify(input));
    assert.equal(refused.json().details.code, "PROMO_INVALID");
  }
  assert.deepEqual((await context.get("/api/admin/overview", context.admin)).json().promoCodes.map((code) => code.code), ["TEST30"]);
});
