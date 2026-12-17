import assert from "node:assert/strict";
import test from "node:test";
import { InMemoryRepository } from "../src/index.js";
import { createAiUsage } from "../src/agent/ai-usage.js";
import { changeTeam, defaultTeam, maxAgents } from "../src/agent/team-templates.js";
import { PLANS, aiBudgetOf, assertSeatAvailable, planFromEnv } from "../src/company/plans.js";
import { createMemoryPlatformStore } from "../src/platform/memory-store.js";
import { INITIAL_OFFERS, createOfferService, offerChanges, publicOffer } from "../src/platform/offers.js";

// The platform's offers (src/platform/offers.js) and the limits a cockpit reads
// from them (src/company/plans.js). Invented figures only.

function service() {
  const store = createMemoryPlatformStore();
  return { store, offers: createOfferService({ store }) };
}

test("the portal starts with the three offers, in order, and only proposes the open ones", async () => {
  const { offers } = service();
  assert.deepEqual((await offers.list()).map((offer) => offer.id), INITIAL_OFFERS.map((offer) => offer.id));
  await offers.set("enterprise", { open: false });
  assert.deepEqual((await offers.list({ openOnly: true })).map((offer) => offer.id), ["starter", "business"]);
  assert.equal((await offers.list()).length, 3, "a closed offer is kept");
  await offers.set("business", { position: "0" });
  assert.deepEqual((await offers.list()).map((offer) => offer.id), ["business", "starter", "enterprise"]);
});

test("an existing offer changes only the fields given; an empty limit means no limit", async () => {
  const { offers } = service();
  const before = (await offers.list()).find((offer) => offer.id === "starter");
  const after = await offers.set("starter", { maxUsers: "5", aiBudgetUsd: "", trialDays: "30", label: undefined });
  assert.deepEqual(after, { ...before, maxUsers: 5, aiBudgetUsd: null, trialDays: 30 });
  assert.equal(INITIAL_OFFERS[0].maxUsers, 3, "the first values are not touched");
});

test("a new offer needs its name and its agents; what is not given is not limited and has no trial", async () => {
  const { offers } = service();
  await assert.rejects(offers.set("atelier", { label: "Atelier" }), { code: "OFFER_INVALID" });
  await assert.rejects(offers.set("atelier", { agentScope: "team" }), { code: "OFFER_INVALID" });
  for (const id of ["A", "Atelier", "1atelier", "a b", "", undefined]) {
    await assert.rejects(offers.set(id, { label: "Atelier", agentScope: "team" }), { code: "OFFER_INVALID" }, String(id));
  }
  assert.deepEqual(await offers.set("atelier", { label: "  Offre   Atelier ", agentScope: "team" }), {
    id: "atelier", label: "Offre Atelier", agentScope: "team", priceMad: null, maxUsers: null, maxAgents: null, aiBudgetUsd: null, modules: null, storageMb: null, trialDays: 0, open: true, position: 0
  });
});

test("the fields of an offer are checked", () => {
  for (const input of [
    { label: " " }, { label: "x".repeat(61) }, { agentScope: "tout" }, { priceMad: "-1" }, { priceMad: "9.5" }, { maxUsers: "deux" },
    { maxAgents: "1.5" }, { aiBudgetUsd: "-3" }, { trialDays: "366" }, { trialDays: "" }, { open: "peut-être" }, { maxUsers: "1000001" }
  ]) {
    assert.throws(() => offerChanges(input), { code: "OFFER_INVALID" }, JSON.stringify(input));
  }
  assert.deepEqual(offerChanges({ aiBudgetUsd: "12.5", trialDays: "0" }), { aiBudgetUsd: 12.5, trialDays: 0 });
  assert.deepEqual(offerChanges({}), {});
});

test("an unknown or closed offer is not chosen", async () => {
  const { offers } = service();
  assert.equal((await offers.chosen("starter")).id, "starter");
  await offers.set("starter", { open: false });
  for (const id of ["starter", "inconnue", "", null, undefined, { id: "business" }]) {
    await assert.rejects(offers.chosen(id), { code: "OFFER_REQUIRED" });
  }
});

test("the creation form is not shown the AI budget of an offer", () => {
  assert.deepEqual(publicOffer(INITIAL_OFFERS[0]), {
    id: "starter", label: "Essentiel", priceMad: 499, agents: "Agents essentiels de l'équipe", maxUsers: 3, maxAgents: 4, modules: null, storageMb: null, trialDays: 14
  });
});

// --- the limits in the cockpit --------------------------------------------------

test("an offer's own name and limits replace those of its plan", () => {
  const plan = planFromEnv({ HKIDS_PLAN: "starter", HKIDS_PLAN_LABEL: " Atelier ", HKIDS_PLAN_MAX_USERS: "5", HKIDS_PLAN_MAX_AGENTS: "2", HKIDS_PLAN_AI_BUDGET_USD: "12.5" });
  assert.deepEqual(plan, { ...PLANS.starter, label: "Atelier", maxUsers: 5, maxAgents: 2, aiBudgetUsd: 12.5 });
  assert.equal(PLANS.starter.maxUsers, 3, "the plan itself is not changed");
  assert.deepEqual(
    planFromEnv({ HKIDS_PLAN: "starter", HKIDS_PLAN_MAX_USERS: "none", HKIDS_PLAN_MAX_AGENTS: "None", HKIDS_PLAN_AI_BUDGET_USD: " none " }),
    { ...PLANS.starter, maxUsers: null, maxAgents: null, aiBudgetUsd: null }
  );
  assert.deepEqual(planFromEnv({ HKIDS_PLAN: "business", HKIDS_PLAN_MAX_USERS: " ", HKIDS_PLAN_LABEL: "" }), { ...PLANS.business });
  assert.equal(planFromEnv({ HKIDS_PLAN_MAX_USERS: "5" }), null, "no plan, no limit: the pilot");
});

test("a limit that cannot be read stops the cockpit instead of being ignored", () => {
  for (const [name, value] of [
    ["HKIDS_PLAN_MAX_USERS", "cinq"], ["HKIDS_PLAN_MAX_USERS", "-1"], ["HKIDS_PLAN_MAX_USERS", "2.5"],
    ["HKIDS_PLAN_MAX_AGENTS", "1.5"], ["HKIDS_PLAN_AI_BUDGET_USD", "beaucoup"], ["HKIDS_PLAN_AI_BUDGET_USD", "-2"]
  ]) {
    assert.throws(
      () => planFromEnv({ HKIDS_PLAN: "starter", [name]: value }),
      (error) => error.code === "PLAN_LIMIT_INVALID" && error.message.startsWith(name),
      `${name}=${value}`
    );
  }
});

test("the offer's number of users is the one enforced", async () => {
  const repository = new InMemoryRepository();
  const plan = planFromEnv({ HKIDS_PLAN: "starter", HKIDS_PLAN_LABEL: "Atelier", HKIDS_PLAN_MAX_USERS: "1" });
  await assertSeatAvailable(repository, { userId: "sara", plan });
  repository.upsertUser({ id: "sara", email: "sara@exemple.ma", role: "leader" });
  repository.setUserPassword("sara", "hash");
  await assert.rejects(
    assertSeatAvailable(repository, { userId: "karim", plan }),
    (error) => error.code === "PLAN_USERS_FULL" && /L'offre Atelier compte 1 /.test(error.message)
  );
  await assertSeatAvailable(repository, { userId: "karim", plan: planFromEnv({ HKIDS_PLAN: "starter", HKIDS_PLAN_MAX_USERS: "none" }) });
});

test("the offer's number of agents and AI budget are the ones enforced", () => {
  const plan = planFromEnv({ HKIDS_PLAN: "business", HKIDS_PLAN_LABEL: "Atelier", HKIDS_PLAN_MAX_AGENTS: "2" });
  assert.equal(maxAgents(plan), 2);
  assert.throws(
    () => changeTeam(["commercial", "finance"], "production", true, { templateId: "fabricant", plan }),
    (error) => error.code === "TEAM_FULL" && /L'offre Atelier compte 2 agents/.test(error.message)
  );
  assert.deepEqual(changeTeam(["commercial"], "finance", true, { templateId: "fabricant", plan }), ["commercial", "finance"]);
  assert.equal(maxAgents(planFromEnv({ HKIDS_PLAN: "starter", HKIDS_PLAN_MAX_AGENTS: "none" })), null);

  const env = { HKIDS_PLAN: "starter", HKIDS_PLAN_AI_BUDGET_USD: "30" };
  assert.deepEqual(aiBudgetOf(env), { budgetUsd: 30, stopAtBudget: true });
  assert.deepEqual(aiBudgetOf({ ...env, HKIDS_AI_BUDGET_USD: "40" }), { budgetUsd: 40, stopAtBudget: false }, "a budget set by hand still wins");
  assert.deepEqual(aiBudgetOf({ ...env, HKIDS_PLAN_AI_BUDGET_USD: "none" }), { budgetUsd: null, stopAtBudget: false });
});

test("a new cockpit starts within its offer's number of agents, in its team's order", () => {
  const two = planFromEnv({ HKIDS_PLAN: "business", HKIDS_PLAN_MAX_AGENTS: "2" });
  assert.deepEqual(defaultTeam("restaurant", two), ["finance", "purchasing"]);
  assert.deepEqual(defaultTeam("restaurant", planFromEnv({ HKIDS_PLAN: "business", HKIDS_PLAN_MAX_AGENTS: "0" })), []);
  assert.deepEqual(defaultTeam("restaurant", planFromEnv({ HKIDS_PLAN: "business", HKIDS_PLAN_MAX_AGENTS: "none" })), defaultTeam("restaurant", PLANS.business));
  assert.deepEqual(defaultTeam("restaurant", PLANS.starter), ["finance", "purchasing", "hr", "marketing"], "the Starter's essentials are unchanged");
  // An agent that works under another one is not given without it.
  for (const limit of ["1", "2", "3", "4", "5", "6"]) {
    const team = defaultTeam("restaurant", planFromEnv({ HKIDS_PLAN: "business", HKIDS_PLAN_MAX_AGENTS: limit }));
    assert.ok(team.length <= Number(limit), limit);
    assert.ok(!team.includes("community_manager") || team.includes("marketing"), limit);
  }
});

test("an offer of 0 users opens none", async () => {
  const plan = planFromEnv({ HKIDS_PLAN: "starter", HKIDS_PLAN_MAX_USERS: "0" });
  await assert.rejects(assertSeatAvailable(new InMemoryRepository(), { userId: "sara", plan }), { code: "PLAN_USERS_FULL" });
  assert.throws(() => changeTeam([], "finance", true, { templateId: "restaurant", plan: planFromEnv({ HKIDS_PLAN: "business", HKIDS_PLAN_MAX_AGENTS: "0" }) }), { code: "TEAM_FULL" });
});

test("an offer with an AI budget of 0 allows no AI at all", async () => {
  assert.deepEqual(aiBudgetOf({ HKIDS_PLAN: "starter", HKIDS_PLAN_AI_BUDGET_USD: "0" }), { budgetUsd: 0, stopAtBudget: true });
  const usage = createAiUsage({ budgetUsd: 0, stopAtBudget: true });
  assert.equal(await usage.overBudget(), true, "stopped before its first call");
  const report = await usage.summary();
  assert.deepEqual([report.budget.usd, report.budget.usedPercent, report.budget.reached], [0, 100, true]);
  assert.equal(await createAiUsage({ budgetUsd: null, stopAtBudget: true }).overBudget(), false, "none is still no limit");
});
