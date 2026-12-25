import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";

// Another company than the pilot starts with nothing of H-KIDS (cahier des
// charges plateforme, sections 4 and 13): no payment plan of the pilot, no
// document issued before it sets its own, and its own name where the server
// writes one. Run in a process of its own, as the cockpit of that company.
// An invented company only.

const src = (path) => JSON.stringify(new URL(`../src/${path}`, import.meta.url).href);

function asCompany(script, env = {}) {
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    env: { ...process.env, COMPANY_NAME: "Cabinet Atlas SARL", COMPANY_SHORT_NAME: "Atlas", COMPANY_CITY: "Fès", COMPANY_ADDRESS: "12 rue des Arts", COMPANY_EMAIL: "contact@atlas.example", COMPANY_LEGAL: "ICE:001234567000089", COMPANY_PAYMENT_PLANS: "", COMPANY_SETTINGS_PATH: "C:/nonexistent/entreprise.json", ...env },
    encoding: "utf8"
  });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout.trim().split("\n").at(-1));
}

test("another company has no plan of the pilot and issues no document before setting its own", () => {
  const seen = asCompany(`
    const schedule = await import(${src("documents/payment-schedule.js")});
    const orders = await import(${src("documents/purchase-order.js")});
    const profile = await import(${src("company/company-profile.js")});
    console.log(JSON.stringify({
      standard: schedule.STANDARD_PAYMENT_SCHEDULE_RULE_ID,
      rules: Object.keys(schedule.ACTIVE_PAYMENT_SCHEDULE_RULES),
      orderPlans: orders.PURCHASE_ORDER_PAYMENT_PLANS.length,
      pilotOrderPlan: Boolean(orders.purchaseOrderPaymentPlan("hkids-po-50-50")),
      missing: profile.missingForIssue()
    }));`);
  assert.equal(seen.standard, null);
  assert.deepEqual(seen.rules, []);
  assert.equal(seen.orderPlans, 0);
  assert.equal(seen.pilotOrderPlan, false, "the pilot's 50/50 is not theirs");
  assert.deepEqual(seen.missing, ["devise", "taux de TVA", "échéanciers de paiement"], "its currency and VAT rates too");

  const own = asCompany(`
    const schedule = await import(${src("documents/payment-schedule.js")});
    const profile = await import(${src("company/company-profile.js")});
    console.log(JSON.stringify({ standard: schedule.STANDARD_PAYMENT_SCHEDULE_RULE_ID, missing: profile.missingForIssue() }));`,
  { COMPANY_PAYMENT_PLANS: "50 % à la commande ; 50 % à la livraison", COMPANY_CURRENCY: "MAD", COMPANY_VAT_RATES: "20" });
  assert.equal(own.standard, "plan-1-50-50");
  assert.deepEqual(own.missing, [], "with its own plans, currency and rates, it issues");
});

test("the server writes the company's own name, never the pilot's", () => {
  const seen = asCompany(`
    const twoFactor = await import(${src("security/two-factor.js")});
    const register = await import(${src("agent/document-register.js")});
    console.log(JSON.stringify({ otpauth: twoFactor.otpauthUri("JBSWY3DPEHPK3PXP", "sara@atlas.example"), archive: register.DEFAULT_ARCHIVE_DIR }));`);
  assert.ok(seen.otpauth, "the authenticator link is made");
  assert.match(decodeURIComponent(seen.otpauth), /Atlas Cockpit/);
  assert.doesNotMatch(decodeURIComponent(seen.otpauth), /H-KIDS/);
  assert.match(seen.archive, /Atlas Administratif$/);
});

test("another company checks its orders with the grid of its own trade, not the pilot's", () => {
  const gridOf = (activity) => asCompany(`
    const quality = await import(${src("agent/quality-control.js")});
    const grid = await quality.createMemoryQualityGridBook().grid();
    console.log(JSON.stringify({ model: grid.model, ids: grid.points.map((point) => point.id) }));`, activity ? { COMPANY_ACTIVITY: activity } : {});
  const plain = gridOf();
  assert.equal(plain.model, "general");
  assert.ok(!plain.ids.includes("securite_enfant"), "no child safety for a company that makes no children's furniture");
  assert.equal(gridOf("serrurerie et métallerie").model, "metallerie");
});

test("another company's workshop follows the route of its trade, with the CNC only when it uses a machine", () => {
  const routeOf = (activity) => asCompany(`
    const book = await import(${src("agent/workshop-book.js")});
    const machine = { cnc: [{ id: "f1" }] };
    console.log(JSON.stringify({ trade: book.WORKSHOP_TRADE, labels: book.routeOf({}).map((step) => step.label), withFile: book.routeOf(machine).length }));`, activity ? { COMPANY_ACTIVITY: activity } : {});
  const plain = routeOf();
  assert.equal(plain.trade, "general");
  assert.deepEqual(plain.labels, ["Étude technique", "Approvisionnement", "Fabrication", "Finition", "Contrôle qualité", "Livraison"], "no CNC, no paint, no installation by default");
  assert.equal(plain.withFile, 8, "a file for the machine puts the CNC steps on the order's route");
  const metal = routeOf("métallerie et serrurerie");
  assert.equal(metal.trade, "metallerie");
  assert.ok(metal.labels.includes("Soudure et assemblage") && metal.labels.includes("Découpe numérique"));

  // An order of a company without CNC cannot move a CNC step.
  const moved = asCompany(`
    const { createMemoryWorkshopStore } = await import(${src("agent/workshop-book.js")});
    const workshop = createMemoryWorkshopStore();
    let code = null;
    try { await workshop.updateStep("12", "decoupe_cnc", { status: "en_cours" }); } catch (error) { code = error.code; }
    await workshop.updateStep("12", "assemblage", { status: "en_cours" });
    console.log(JSON.stringify({ code }));`);
  assert.equal(moved.code, "WORKSHOP_STEP_NOT_ON_ROUTE");

});

test("nothing of the pilot reaches the model when another company's agents work", () => {
  const script = `
    const { mkdtemp } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { HkidsDocumentService, InMemoryRepository } = await import(${src("index.js")});
    const { createDirectorAgent } = await import(${src("agent/director-agent.js")});
    const { SPECIALISTS } = await import(${src("agent/agent-team.js")});
    const sent = [];
    const client = { responses: { async create(payload) { sent.push(JSON.stringify({ instructions: payload.instructions, tools: payload.tools })); return { output_text: "ok", output: [{ type: "message", content: [{ type: "output_text", text: "ok" }] }] }; } } };
    const documentService = new HkidsDocumentService({ repository: new InMemoryRepository(), outputDir: await mkdtemp(join(tmpdir(), "atlas-")) });
    const director = createDirectorAgent({ client, documentService, toolRegistry: { list: () => [] }, executeTool: async () => ({ ok: true, donnees: null }), runDirectorRequest: async ({ message }) => ({ message, summary: { headline: "", minimumSections: {}, domainSources: [] } }) });
    await director.chat({ message: "Bonjour" });
    for (const agent of Object.keys(SPECIALISTS)) await director.chat({ message: "Bonjour", agent });
    const all = sent.join(" ");
    const traces = new RegExp("H-KIDS|H KIDS|HKIDS|Hiba|Omar|Marrakech|enfant|nuage|cabane|60/20/20|la laque |de laque |Laque|chevet|MDF|Sodipeint|meuble", "g");
    console.log(JSON.stringify({ calls: sent.length, traces: [...new Set([...all.matchAll(traces)].map((match) => all.slice(Math.max(0, match.index - 50), match.index + 30)))], atlas: all.includes("Atlas"), leader: all.includes("Sara Benali"), plan: all.includes("50 % à la commande"), missing: all.includes("aucun échéancier de paiement n'est fixé") }));`;
  const seen = asCompany(script, { COMPANY_LEADERS: "Sara Benali", COMPANY_PAYMENT_PLANS: "50 % à la commande ; 50 % à la livraison", OPENAI_API_KEY: "" });
  assert.ok(seen.calls > 5, "the Director and its agents were asked");
  assert.deepEqual(seen.traces, [], "no trace of the pilot in what the model reads");
  assert.ok(seen.atlas && seen.leader && seen.plan, "the company's own name, leader and plans instead");

  // Before it sets its plans (seen on 25/12/2026: the Director of a company
  // without any asked for the pilot's 60/20/20 to be put back).
  const before = asCompany(script, { COMPANY_LEADERS: "Sara Benali", OPENAI_API_KEY: "" });
  assert.deepEqual(before.traces, [], "nor before it has set its plans");
  assert.ok(before.missing, "the agents say the plans are missing");
});
