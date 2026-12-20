// The subscriptions of the SaaS (CDC section 14). The prices are the spec's
// hypotheses, to be tested, not market prices. An instance gets its plan from
// HKIDS_PLAN; without one (the pilot, H-KIDS) nothing is limited.
//
// The platform's offers are set without code in the portal (npm run
// platform:offer): a cockpit created from one gets the plan of its agents'
// scope in HKIDS_PLAN and the offer's own name and limits beside it
// (HKIDS_PLAN_LABEL, HKIDS_PLAN_MAX_USERS, HKIDS_PLAN_MAX_AGENTS,
// HKIDS_PLAN_AI_BUDGET_USD), « none » meaning no limit.

export const PLANS = Object.freeze({
  starter: Object.freeze({ id: "starter", label: "Essentiel", priceMad: 499, maxUsers: 3, maxAgents: 4, aiBudgetUsd: 15, modules: null, storageMb: null }),
  business: Object.freeze({ id: "business", label: "Business", priceMad: 1499, maxUsers: 10, maxAgents: null, aiBudgetUsd: 60, modules: null, storageMb: null }),
  enterprise: Object.freeze({ id: "enterprise", label: "Entreprise", priceMad: 3999, maxUsers: null, maxAgents: null, aiBudgetUsd: null, modules: null, storageMb: null })
});

// The modules an offer may open (the portal's OFFER_MODULES) and the modules
// of the rights matrix each one opens (security/rights.js). The steering,
// the validations and the settings are every company's.
export const PLAN_MODULE_RIGHTS = Object.freeze({
  commercial: Object.freeze(["clients", "ventes", "whatsapp"]),
  production: Object.freeze(["atelier"]),
  finance: Object.freeze(["finance"]),
  rh: Object.freeze(["rh"]),
  marketing: Object.freeze(["marketing"]),
  administratif: Object.freeze(["administratif"])
});

export class PlanError extends Error {
  constructor(message, code) {
    super(message);
    this.name = "PlanError";
    this.code = code;
  }
}

export function planFromEnv(env = process.env) {
  const id = typeof env.HKIDS_PLAN === "string" ? env.HKIDS_PLAN.trim().toLowerCase() : "";
  if (id === "") {
    return null;
  }
  if (!Object.hasOwn(PLANS, id)) {
    throw new PlanError(`Offre inconnue : ${id}. Offres : ${Object.keys(PLANS).join(", ")}.`, "PLAN_UNKNOWN");
  }
  const plan = { ...PLANS[id] };
  const label = String(env.HKIDS_PLAN_LABEL ?? "").trim();
  if (label) {
    plan.label = label.slice(0, 60);
  }
  // HKIDS_PLAN_MODULES: « commercial,finance », or « all » / unset for all.
  const modules = String(env.HKIDS_PLAN_MODULES ?? "").trim().toLowerCase();
  if (modules && modules !== "all" && modules !== "tous") {
    const list = modules.split(/[\s,;]+/).filter(Boolean);
    const unknown = list.filter((module) => !Object.hasOwn(PLAN_MODULE_RIGHTS, module));
    if (unknown.length > 0) {
      throw new PlanError(`HKIDS_PLAN_MODULES : ${unknown.join(", ")} inconnu. Modules : ${Object.keys(PLAN_MODULE_RIGHTS).join(", ")}, ou all.`, "PLAN_MODULES_INVALID");
    }
    plan.modules = Object.keys(PLAN_MODULE_RIGHTS).filter((module) => list.includes(module));
  } else {
    plan.modules = null;
  }
  for (const [key, name] of [["maxUsers", "HKIDS_PLAN_MAX_USERS"], ["maxAgents", "HKIDS_PLAN_MAX_AGENTS"], ["aiBudgetUsd", "HKIDS_PLAN_AI_BUDGET_USD"], ["storageMb", "HKIDS_PLAN_STORAGE_MB"]]) {
    const value = overrideOf(env[name], name, key !== "aiBudgetUsd");
    if (value !== undefined) {
      plan[key] = value;
    }
  }
  return Object.freeze(plan);
}

// The modules of the rights matrix a plan opens, or null when it opens all.
export function planRightsModules(plan) {
  return plan?.modules ? new Set(plan.modules.flatMap((module) => PLAN_MODULE_RIGHTS[module] ?? [])) : null;
}

// undefined: not set, the plan's own value stays; null: « none », no limit.
function overrideOf(raw, name, whole) {
  const text = String(raw ?? "").trim().toLowerCase();
  if (text === "") {
    return undefined;
  }
  if (text === "none") {
    return null;
  }
  const number = Number(text);
  if (!Number.isFinite(number) || number < 0 || (whole && !Number.isInteger(number))) {
    throw new PlanError(`${name} : un nombre positif, ou « none » pour sans limite.`, "PLAN_LIMIT_INVALID");
  }
  return number;
}

// The monthly AI budget: HKIDS_AI_BUDGET_USD when set, else the plan's, which
// stops the Director once reached (the company pays a fixed price).
export function aiBudgetOf(env = process.env) {
  const set = Number(env.HKIDS_AI_BUDGET_USD);
  const stop = String(env.HKIDS_AI_BUDGET_STOP ?? "").trim().toLowerCase() === "on";
  if (set > 0) {
    return { budgetUsd: set, stopAtBudget: stop };
  }
  const plan = planFromEnv(env);
  // 0 is a budget: no AI at all. Only null (« none ») is no limit.
  return plan && plan.aiBudgetUsd !== null && plan.aiBudgetUsd !== undefined ? { budgetUsd: plan.aiBudgetUsd, stopAtBudget: true } : { budgetUsd: null, stopAtBudget: stop };
}

// Refuses a new person past the plan's number of users; changing an existing
// account (its password, its role) is always allowed.
export async function assertSeatAvailable(repository, { userId, plan }) {
  // 0 is a limit: nobody new. Only null (« none ») is no limit.
  if (plan?.maxUsers === null || plan?.maxUsers === undefined) {
    return;
  }
  const existing = await repository.getUser(userId);
  if (existing?.status === "active") {
    return;
  }
  const used = await repository.countSignInUsers();
  if (used >= plan.maxUsers) {
    throw new PlanError(`L'offre ${plan.label} compte ${plan.maxUsers} utilisateurs, tous déjà pris. Désactivez un compte ou passez à l'offre supérieure.`, "PLAN_USERS_FULL");
  }
}
