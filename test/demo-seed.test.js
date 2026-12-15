import assert from "node:assert/strict";
import test from "node:test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEMO_COMPANY, DEMO_DISCLAIMER, DEMO_PEOPLE, isolateDemoEnvironment } from "../src/demo/demo-company.js";

// The public demonstration as it is served (src/demo/public-demo.js): the
// invented company, its two months of books, and the visit open on them.
//
// The cockpit takes its company from the environment as its modules load: the
// demonstration's is set first, as src/demo-server.js does, then they load.
process.env.TZ = "Africa/Casablanca";
isolateDemoEnvironment(process.env, { settingsPath: join(tmpdir(), "le-gerant-demo-test", "aucune-fiche.json") });
const { createPublicDemo } = await import("../src/demo/public-demo.js");

test("nothing of the machine's settings reaches the demonstration", () => {
  const env = { NODE_ENV: "production", TRUST_PROXY: "true", HOST: "0.0.0.0", DEMO_PORT: "3200", OPENAI_API_KEY: "x", DATABASE_URL: "x", SMTP_PASSWORD: "x", WHATSAPP_TOKEN: "x", PORTAL_PUBLIC_KEY: "x", PLATFORM_BILLING_KEY: "x", HKIDS_PLAN: "x", COMPANY_NAME: "Une autre", AUTH_MODE: "demo", STRIPE_SECRET_KEY: "x" };
  isolateDemoEnvironment(env, { settingsPath: "/nowhere/fiche.json" });
  for (const name of ["OPENAI_API_KEY", "DATABASE_URL", "SMTP_PASSWORD", "WHATSAPP_TOKEN", "PORTAL_PUBLIC_KEY", "PLATFORM_BILLING_KEY", "HKIDS_PLAN", "AUTH_MODE", "STRIPE_SECRET_KEY"]) {
    assert.equal(env[name], undefined, name);
  }
  assert.deepEqual([env.NODE_ENV, env.TRUST_PROXY, env.HOST, env.DEMO_PORT], ["production", "true", "0.0.0.0", "3200"]);
  assert.equal(env.COMPANY_NAME, DEMO_COMPANY.name);
  assert.equal(env.COMPANY_SETTINGS_PATH, "/nowhere/fiche.json");
  assert.match(DEMO_DISCLAIMER, /fictifs/);
});

test("the demonstration builds itself — two months of an invented workshop, without a failure — and opens read only", async (t) => {
  const lines = [];
  const demo = await createPublicDemo({ signupUrl: "https://portail.exemple.ma/#/inscription", log: (line) => lines.push(line) });
  t.after(() => demo.close());
  assert.equal(demo.report.failed, 0, lines.join("\n"));
  assert.ok(demo.report.done >= 300, `${demo.report.done} gestures`);
  assert.deepEqual([demo.report.clients, demo.report.orders], [15, 9]);
  assert.ok(demo.report.documents >= 40, `${demo.report.documents} documents`);

  const entry = (await demo.app.inject({ method: "GET", url: "/api/auth/demo-session" })).json();
  assert.equal(entry.user.name, DEMO_PEOPLE.direction);
  const headers = { authorization: `Bearer ${entry.token}` };
  const read = async (url) => {
    const response = await demo.app.inject({ method: "GET", url, headers });
    assert.equal(response.statusCode, 200, url);
    return response.json();
  };

  const company = await read("/api/company");
  assert.equal(company.name, DEMO_COMPANY.name);
  assert.equal(company.saas, false);
  assert.deepEqual(company.publicDemo, { signupUrl: "https://portail.exemple.ma/#/inscription" });

  // Every view has something to show, and the day has its work.
  const { brief } = await read("/api/director/brief");
  for (const count of ["priorities", "decisions", "delays", "alerts", "advice", "done"]) {
    assert.ok(brief.counts[count] > 0, `the brief has no ${count}`);
  }
  const stock = await read("/api/stock");
  assert.equal(stock.overview.items.length, 9);
  assert.ok(stock.overview.alerts.length > 0, "a material under its minimum");
  assert.equal(stock.purchases.toValidate.length, 1);
  const hr = await read("/api/hr");
  assert.equal(hr.overview.employees.length, 8);
  assert.equal(hr.overview.pendingLeaves.length, 1);
  const admin = await read("/api/admin");
  assert.deepEqual([admin.overview.suppliers.length, admin.overview.contracts.length, admin.overview.deadlines.length, admin.overview.mail.length], [4, 4, 4, 3]);
  assert.ok((await read("/api/approvals")).approvals.length > 0);
  assert.ok((await read("/api/team")).activity.length > 0);

  // The visit reads and does not write; Le Gérant answers from these books.
  const refused = await demo.app.inject({ method: "POST", url: "/api/clients", headers, payload: { name: "Visiteur" } });
  assert.equal(refused.statusCode, 403);
  assert.equal(refused.json().details.code, "DEMO_READ_ONLY");
  const answered = await demo.app.inject({ method: "POST", url: "/api/agent/chat", headers, payload: { message: "Quelles sont mes priorités aujourd'hui ?" } });
  assert.equal(answered.statusCode, 200);
  assert.ok(answered.json().reply.includes(brief.priorities[0].title));
});
