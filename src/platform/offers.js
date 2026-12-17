import { AccountError } from "./accounts.js";

// The platform's offers, set without code (npm run platform:offer) and kept in
// the portal's database: what a company chooses when it is created, and what
// its cockpit is then given (users, agents, monthly AI budget, trial).
//
// The cockpit knows three scopes of agents (src/agent/team-templates.js): the
// essentials of its team, its whole team, or the whole library. An offer names
// one; its other limits are its own.

export const AGENT_SCOPES = Object.freeze({
  essentials: Object.freeze({ label: "Agents essentiels de l'équipe", cockpitPlan: "starter" }),
  team: Object.freeze({ label: "Toute l'équipe du métier", cockpitPlan: "business" }),
  library: Object.freeze({ label: "Toute la bibliothèque d'agents", cockpitPlan: "enterprise" })
});

// The first values, the spec's hypotheses (section 13), until Hiba and Hicham
// set the real ones: changed with npm run platform:offer, never in the code.
export const INITIAL_OFFERS = Object.freeze([
  Object.freeze({ id: "starter", label: "Essentiel", priceMad: 499, agentScope: "essentials", maxUsers: 3, maxAgents: 4, aiBudgetUsd: 15, modules: null, storageMb: null, trialDays: 14, open: true, position: 1 }),
  Object.freeze({ id: "business", label: "Business", priceMad: 1499, agentScope: "team", maxUsers: 10, maxAgents: null, aiBudgetUsd: 60, modules: null, storageMb: null, trialDays: 14, open: true, position: 2 }),
  Object.freeze({ id: "enterprise", label: "Entreprise", priceMad: 3999, agentScope: "library", maxUsers: null, maxAgents: null, aiBudgetUsd: null, modules: null, storageMb: null, trialDays: 14, open: true, position: 3 })
]);

// The modules an offer may include (cahier des charges plateforme, section
// 11: « Commercial, production, finance, marketing »), each opening its views
// and its agents' tools in the cockpit (src/company/plans.js). null: all.
export const OFFER_MODULES = Object.freeze({
  commercial: "Commercial (clients, devis, ventes)",
  production: "Production (atelier, stock)",
  finance: "Finance (caisse, budgets, comptabilité)",
  rh: "Ressources humaines",
  marketing: "Marketing (réseaux sociaux)",
  administratif: "Administratif (fournisseurs, contrats, courrier)"
});

// « commercial, finance », a list, or « tous » / empty for all: the modules
// of an offer, in their order, or null for all.
export function readOfferModules(value, label = "Modules") {
  if (value === null || value === undefined) {
    return null;
  }
  const list = (Array.isArray(value) ? value : String(value).split(/[\s,;]+/)).map((item) => String(item).trim().toLowerCase()).filter(Boolean);
  if (list.length === 0 || list.includes("tous") || list.includes("all")) {
    return null;
  }
  const unknown = list.filter((item) => !Object.hasOwn(OFFER_MODULES, item));
  if (unknown.length > 0) {
    throw new AccountError(`${label} : ${unknown.join(", ")} inconnu. Modules : ${Object.keys(OFFER_MODULES).join(", ")}, ou « tous ».`, "OFFER_INVALID");
  }
  return Object.keys(OFFER_MODULES).filter((module) => list.includes(module));
}

const ID = /^[a-z][a-z0-9-]{1,29}$/;

// A whole number from 0 up, or null for « sans limite » (an empty value).
function limit(value, label) {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || number > 1_000_000) {
    throw new AccountError(`${label} : un nombre positif, ou vide pour « sans limite ».`, "OFFER_INVALID");
  }
  return number;
}

function whole(value, label) {
  const number = limit(value, label);
  if (number !== null && !Number.isInteger(number)) {
    throw new AccountError(`${label} : un nombre entier.`, "OFFER_INVALID");
  }
  return number;
}

// The fields of an offer, checked; only those given change.
export function offerChanges(input = {}) {
  const changes = {};
  if (input.label !== undefined) {
    const label = String(input.label).replace(/\s+/g, " ").trim();
    if (!label || label.length > 60) {
      throw new AccountError("Nom de l'offre : 1 à 60 caractères.", "OFFER_INVALID");
    }
    changes.label = label;
  }
  if (input.agentScope !== undefined) {
    if (!Object.hasOwn(AGENT_SCOPES, input.agentScope)) {
      throw new AccountError(`Agents de l'offre : ${Object.keys(AGENT_SCOPES).join(", ")}.`, "OFFER_INVALID");
    }
    changes.agentScope = input.agentScope;
  }
  for (const [key, label, read] of [
    ["priceMad", "Prix mensuel", whole],
    ["maxUsers", "Utilisateurs", whole],
    ["maxAgents", "Agents", whole],
    ["aiBudgetUsd", "Budget IA mensuel", limit],
    ["storageMb", "Stockage (Mo)", whole]
  ]) {
    if (input[key] !== undefined) {
      changes[key] = read(input[key], label);
    }
  }
  if (input.modules !== undefined) {
    changes.modules = readOfferModules(input.modules);
  }
  if (input.trialDays !== undefined) {
    const days = whole(input.trialDays, "Jours d'essai");
    if (days === null || days > 365) {
      throw new AccountError("Jours d'essai : de 0 à 365.", "OFFER_INVALID");
    }
    changes.trialDays = days;
  }
  if (input.open !== undefined) {
    if (typeof input.open !== "boolean") {
      throw new AccountError("Ouverte : oui ou non.", "OFFER_INVALID");
    }
    changes.open = input.open;
  }
  if (input.position !== undefined) {
    changes.position = whole(input.position, "Position") ?? 0;
  }
  return changes;
}

// What the creation form shows of an offer.
export function publicOffer(offer) {
  return {
    id: offer.id,
    label: offer.label,
    priceMad: offer.priceMad,
    agents: AGENT_SCOPES[offer.agentScope]?.label ?? offer.agentScope,
    maxUsers: offer.maxUsers,
    maxAgents: offer.maxAgents,
    modules: offer.modules ? offer.modules.map((module) => OFFER_MODULES[module] ?? module) : null,
    storageMb: offer.storageMb ?? null,
    trialDays: offer.trialDays
  };
}

export function createOfferService({ store }) {
  return Object.freeze({
    async list({ openOnly = false } = {}) {
      const offers = await store.listOffers();
      return openOnly ? offers.filter((offer) => offer.open) : offers;
    },

    // A new offer needs every field; an existing one changes only those given.
    async set(id, input) {
      if (typeof id !== "string" || !ID.test(id)) {
        throw new AccountError("Identifiant de l'offre : 2 à 30 caractères, minuscules, chiffres et tirets.", "OFFER_INVALID");
      }
      const changes = offerChanges(input);
      const existing = await store.findOffer(id);
      if (!existing && (changes.label === undefined || changes.agentScope === undefined)) {
        throw new AccountError("Nouvelle offre : donnez au moins --label et --agents.", "OFFER_INVALID");
      }
      const offer = {
        priceMad: null, maxUsers: null, maxAgents: null, aiBudgetUsd: null, modules: null, storageMb: null, trialDays: 0, open: true, position: 0,
        ...existing,
        ...changes,
        id
      };
      return store.saveOffer(offer);
    },

    // The open offer chosen at a company's creation, or a refusal.
    async chosen(id) {
      const offer = typeof id === "string" ? await store.findOffer(id) : null;
      if (!offer?.open) {
        throw new AccountError("Choisissez une offre.", "OFFER_REQUIRED");
      }
      return offer;
    }
  });
}
