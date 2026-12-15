import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { InMemoryRepository } from "../src/index.js";
import { DEMO_READ_ONLY_MESSAGE, buildApi } from "../src/api/server.js";
import { createSecurityConfig } from "../src/security/security-config.js";
import { createMemoryConversationStore } from "../src/agent/conversation-store.js";
import { createMemoryCashBook } from "../src/agent/cash-book.js";
import { DEMO_ANSWER_NOTE } from "../src/agent/demo-answers.js";
import { DEMO_DISCLAIMER } from "../src/demo/demo-company.js";
import { DEMO_TOUR_STEPS, safeSignupUrl, tourStep } from "../src/frontend/demo-tour.js";
import { RESERVED_SLUGS } from "../src/platform/companies.js";
import { createMemoryPlatformStore } from "../src/platform/memory-store.js";
import { createPlatformMailer, createTestInbox } from "../src/platform/mailer.js";
import { buildPlatform } from "../src/platform/server.js";
import { createAuthenticatedUser } from "../test-support/api-auth.js";

// The public demonstration (cahier des charges de refonte, section 9): a
// cockpit anyone enters without an account, that reads and never writes
// (buildApi's publicDemo). Invented people and figures only.

const SIGNUP = "https://portail.exemple.ma/#/inscription";
const ENTRY = { kind: "entree", amount: 9000, category: "solde_depart", method: "virement", label: "Solde de départ" };

async function demonstration(t, { env = {}, publicDemo = true } = {}) {
  const repository = new InMemoryRepository();
  const state = { sealed: false, visitor: null };
  const conversationStore = createMemoryConversationStore();
  const app = buildApi({
    repository,
    conversationStore,
    cashBook: createMemoryCashBook(),
    security: createSecurityConfig({ NODE_ENV: "production", AUTH_MODE: "token", DIRECTION_TWO_FACTOR: "off", ...env }),
    saasOperator: false,
    ...(publicDemo ? { publicDemo: { sealed: () => state.sealed, visitor: () => state.visitor, signupUrl: SIGNUP } } : {})
  });
  t.after(() => app.close());
  const direction = await createAuthenticatedUser(repository, { id: "direction", role: "leader", name: "Salma Bennani" });
  const call = (method, url, payload, { headers = direction.headers, remoteAddress } = {}) =>
    app.inject({ method, url, headers, ...(payload === undefined ? {} : { payload }), ...(remoteAddress ? { remoteAddress } : {}) });
  // The visit opens: every visitor gets the direction's session.
  const open = () => {
    state.visitor = { token: direction.secret, user: { name: "Salma Bennani", role: "leader" } };
    state.sealed = true;
  };
  return { app, conversationStore, direction, call, open };
}

test("while the demonstration is filled its routes write, and no visitor is let in", async (t) => {
  const { call } = await demonstration(t);
  const waiting = await call("GET", "/api/auth/demo-session", undefined, { headers: {} });
  assert.equal(waiting.statusCode, 503);
  assert.equal(waiting.json().details.code, "DEMO_NOT_READY");
  assert.ok((await call("POST", "/api/cash", ENTRY)).statusCode < 300);
  assert.equal((await call("GET", "/api/cash")).statusCode, 200);
});

test("once open, anyone enters without an account and reads; nothing is written, the sign-in included", async (t) => {
  const { call, open, direction } = await demonstration(t);
  await call("POST", "/api/cash", ENTRY);
  open();

  const entry = await call("GET", "/api/auth/demo-session", undefined, { headers: {} });
  assert.equal(entry.statusCode, 200);
  assert.deepEqual(entry.json(), { token: direction.secret, user: { name: "Salma Bennani", role: "leader" } });
  assert.equal(entry.headers["x-robots-tag"], "noindex, nofollow");
  const visitor = { headers: { authorization: `Bearer ${entry.json().token}` } };

  const before = (await call("GET", "/api/cash", undefined, visitor)).body;
  for (const [method, url, payload, options] of [
    ["POST", "/api/cash", ENTRY, visitor],
    ["PUT", "/api/company/onboarding", { answers: {} }, visitor],
    ["PATCH", "/api/workshop/1/steps/finition", { status: "terminee" }, visitor],
    ["DELETE", "/api/clients/1", undefined, visitor],
    ["POST", "/api/auth/logout", undefined, visitor],
    ["POST", "/api/auth/login", { email: "direction@exemple.ma", password: "example-atelier-26" }, { headers: {} }]
  ]) {
    const refused = await call(method, url, payload, options);
    assert.equal(refused.statusCode, 403, `${method} ${url}`);
    assert.deepEqual(refused.json(), { error: DEMO_READ_ONLY_MESSAGE, details: { code: "DEMO_READ_ONLY" } }, `${method} ${url}`);
  }
  assert.equal((await call("GET", "/api/cash", undefined, visitor)).body, before, "the books are as they were, and the session still opens them");
  assert.equal((await call("GET", "/api/cash", undefined, { headers: {} })).statusCode, 401, "a reading still needs the session");
});

test("the company's whole data, the accounting pack and the audit log are not handed to visitors", async (t) => {
  const { call, open } = await demonstration(t);
  for (const url of ["/api/company/export", "/api/accounting/pack", "/api/audit"]) {
    assert.notEqual((await call("GET", url)).statusCode, 403, `${url} is the direction's while the demonstration is filled`);
  }
  open();
  for (const url of ["/api/company/export", "/api/accounting/pack", "/api/audit"]) {
    const refused = await call("GET", url);
    assert.equal(refused.statusCode, 403, url);
    assert.equal(refused.json().details.code, "DEMO_READ_ONLY", url);
    assert.equal((await call("HEAD", url)).statusCode, 403, `HEAD ${url}`);
  }
});

test("Le Gérant answers there from the books, without a model, and keeps nothing of what was asked", async (t) => {
  const { call, open, conversationStore } = await demonstration(t);
  open();
  assert.deepEqual((await call("GET", "/api/agent/status")).json(), { configured: true, model: null, voice: false });

  const answered = await call("POST", "/api/agent/chat", { message: "Quelle est ma situation de trésorerie ? Mon code est CODE-7781.", conversationId: "abc", agent: "finance" });
  assert.equal(answered.statusCode, 200);
  const body = answered.json();
  assert.equal(body.demo, true);
  assert.equal(body.conversationId, null);
  assert.deepEqual(body.agent, { id: "director" });
  assert.match(body.reply, /caisse/i);
  assert.ok(body.reply.endsWith(DEMO_ANSWER_NOTE));
  assert.doesNotMatch(body.reply, /CODE-7781/);
  assert.deepEqual(await conversationStore.list(), [], "no conversation is kept");

  // A question, never a file.
  const heavy = await call("POST", "/api/agent/chat", { message: "x", photos: ["a".repeat(40_000)] });
  assert.equal(heavy.statusCode, 413);
});

test("the page is told it is the demonstration, and an ordinary cockpit is not one", async (t) => {
  const { call, open } = await demonstration(t);
  open();
  assert.deepEqual((await call("GET", "/api/company")).json().publicDemo, { signupUrl: SIGNUP });
  const tour = await call("GET", "/app/demo-tour.js", undefined, { headers: {} });
  assert.equal(tour.statusCode, 200);
  assert.match(tour.headers["content-type"], /javascript/);

  const ordinary = await demonstration(t, { publicDemo: false });
  assert.equal((await ordinary.call("GET", "/api/company")).json().publicDemo, null);
  assert.notEqual((await ordinary.call("GET", "/api/auth/demo-session", undefined, { headers: {} })).statusCode, 200, "a cockpit in production hands no session out");
  assert.ok((await ordinary.call("POST", "/api/cash", ENTRY)).statusCode < 300);
  assert.equal((await ordinary.call("GET", "/api/cash")).headers["x-robots-tag"], undefined);
});

test("the visitors share one session: each is counted by their address", async (t) => {
  const { call, open } = await demonstration(t, { env: { RATE_LIMIT_WRITE_MAX: "2" } });
  open();
  const ask = (remoteAddress) => call("POST", "/api/agent/chat", { message: "Priorités ?" }, { remoteAddress });
  assert.equal((await ask("203.0.113.5")).statusCode, 200);
  assert.equal((await ask("203.0.113.5")).statusCode, 200);
  assert.equal((await ask("203.0.113.5")).statusCode, 429, "one address asking too fast is slowed");
  assert.equal((await ask("203.0.113.6")).statusCode, 200, "the next visitor is not");
});

test("the guided visit walks through views the page has", async () => {
  const page = await readFile(new URL("../src/frontend/index.html", import.meta.url), "utf8");
  assert.ok(DEMO_TOUR_STEPS.length >= 5);
  for (const step of DEMO_TOUR_STEPS) {
    assert.ok(page.includes(`data-view-panel="${step.view}"`), `no view « ${step.view} » in the page`);
    assert.ok(step.title.length > 3 && step.text.length > 40, step.title);
  }
  for (const id of ["demo-banner", "demo-tour", "demo-tour-open", "demo-tour-next", "demo-tour-back", "demo-tour-close", "demo-signup", "demo-tour-signup"]) {
    assert.ok(page.includes(`id="${id}"`), `#${id} is missing from the page`);
  }
  assert.ok(page.includes(DEMO_DISCLAIMER), "the banner says that everything shown is invented");
  assert.deepEqual([tourStep(-4).index, tourStep(0).first, tourStep(undefined).index], [0, true, 0]);
  const last = tourStep(99);
  assert.deepEqual([last.index, last.last, last.count], [DEMO_TOUR_STEPS.length - 1, true, DEMO_TOUR_STEPS.length]);
  assert.equal(tourStep(1).title, DEMO_TOUR_STEPS[1].title);
  assert.equal(safeSignupUrl(SIGNUP), SIGNUP);
  assert.equal(safeSignupUrl("http://localhost:3100/#/inscription"), "http://localhost:3100/#/inscription");
  for (const refused of ["javascript:alert(1)", "http://exemple.ma/", "//exemple.ma", "", null, undefined, 3]) {
    assert.equal(safeSignupUrl(refused), null, String(refused));
  }
});

test("the portal says where the demonstration is, and no company takes its address", async () => {
  const platform = (demoUrl) => buildPlatform({ store: createMemoryPlatformStore(), mailer: createPlatformMailer({ env: {}, inbox: createTestInbox() }), baseUrl: "https://portail.exemple.ma", ...(demoUrl === undefined ? {} : { demoUrl }) });
  const demoUrlOf = async (demoUrl) => (await platform(demoUrl).inject({ method: "GET", url: "/api/config" })).json().demoUrl;
  assert.equal(await demoUrlOf(undefined), null);
  assert.equal(await demoUrlOf(" https://demo.exemple.ma "), "https://demo.exemple.ma");
  assert.equal(await demoUrlOf("javascript:alert(1)"), null);
  assert.equal(await demoUrlOf("http://exemple.ma"), null);
  assert.ok(RESERVED_SLUGS.includes("demo"));
  const page = await readFile(new URL("../src/platform/frontend/index.html", import.meta.url), "utf8");
  assert.match(page, /data-demo-link>Voir la démonstration</);
});
