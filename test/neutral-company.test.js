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
  assert.deepEqual(seen.missing, ["échéanciers de paiement"]);

  const own = asCompany(`
    const schedule = await import(${src("documents/payment-schedule.js")});
    const profile = await import(${src("company/company-profile.js")});
    console.log(JSON.stringify({ standard: schedule.STANDARD_PAYMENT_SCHEDULE_RULE_ID, missing: profile.missingForIssue() }));`,
  { COMPANY_PAYMENT_PLANS: "50 % à la commande ; 50 % à la livraison" });
  assert.equal(own.standard, "plan-1-50-50");
  assert.deepEqual(own.missing, [], "with its own plans, it issues");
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
