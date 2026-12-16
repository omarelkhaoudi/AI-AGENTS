import { join } from "node:path";
import { DATA_DIR, createFileJsonBook, createMemoryJsonBook } from "../agent/json-book.js";

// The rights of a company's people (cahier des charges plateforme, sections 7
// and 9): for each role of the company, the modules it opens, what it may do
// in each (consulter, modifier, supprimer, exporter, valider, envoyer) and the
// agents it may talk to. Checked by the server on every route, whatever the
// page shows; and an agent asked by a person uses only the tools of the
// modules that person may open (the intersection of the person's rights and
// the agent's).
//
// The roles are the company's, given by the portal (owner, admin, sales,
// production, finance, marketing, viewer). The owner and the administrators
// keep everything; the owner adjusts the others in the cockpit
// (data/droits.json). An account made in the cockpit itself, without the
// portal, keeps the four levels it always had.
//
// The salaries and the expenses marked confidential stay the direction's
// whatever the matrix says (view_confidential).

export const MODULES = Object.freeze({
  clients: "Clients et messages",
  ventes: "Devis, documents et ventes",
  atelier: "Commandes, atelier et stock",
  finance: "Caisse, budgets et comptabilité",
  rh: "Équipe RH",
  marketing: "Réseaux sociaux",
  administratif: "Administratif",
  pilotage: "Plans, tâches, anomalies et rapports",
  validations: "Validations",
  parametres: "Paramètres de l'entreprise et des agents"
});

export const ACTIONS = Object.freeze({
  consulter: "Consulter",
  modifier: "Créer et modifier",
  supprimer: "Supprimer",
  exporter: "Exporter",
  valider: "Valider",
  envoyer: "Envoyer"
});

// What a role sees of the clients, quotes, documents and orders: those of the
// whole company, those of its team or service (the people the owner put in the
// same service), or only its own (ownership.js).
export const SCOPES = Object.freeze({
  entreprise: "Toute l'entreprise",
  equipe: "Son équipe ou service",
  propres: "Ses propres dossiers"
});

// The services of the company: a name and its people, each written as on a
// client sheet's « suivi par » (« Sara Alami », « Sara ») or by e-mail.
export const MAX_SERVICES = 30;
export const MAX_SERVICE_MEMBERS = 50;

export function readServices(input) {
  const list = Array.isArray(input) ? input : [];
  const services = [];
  const names = new Set();
  for (const [index, entry] of list.entries()) {
    const name = String(entry?.name ?? "").trim().replace(/\s+/g, " ").slice(0, 80);
    const members = [...new Set((Array.isArray(entry?.members) ? entry.members : String(entry?.members ?? "").split(","))
      .map((member) => String(member).trim().replace(/\s+/g, " ").slice(0, 120)).filter(Boolean))];
    if (!name && members.length === 0) {
      continue;
    }
    if (!name) {
      throw new RightsError(`Service ${index + 1} : un nom est attendu.`, "SERVICE_INVALID");
    }
    if (names.has(name.toLowerCase())) {
      throw new RightsError(`Le service « ${name} » est écrit deux fois.`, "SERVICE_INVALID");
    }
    if (members.length > MAX_SERVICE_MEMBERS) {
      throw new RightsError(`Le service « ${name} » compte ${MAX_SERVICE_MEMBERS} personnes au plus.`, "SERVICE_INVALID");
    }
    names.add(name.toLowerCase());
    services.push({ name, members });
  }
  if (services.length > MAX_SERVICES) {
    throw new RightsError(`${MAX_SERVICES} services au plus.`, "SERVICE_INVALID");
  }
  return services;
}

export const COMPANY_ROLE_LABELS = Object.freeze({
  owner: "Propriétaire",
  admin: "Administrateur entreprise",
  sales: "Commercial",
  production: "Production",
  finance: "Finance",
  marketing: "Marketing",
  viewer: "Consultation"
});

// The largest discount a role grants on its own, in percent of the gross
// amount (cahier des charges plateforme, section 7: « soumet les remises
// dépassant son seuil au dirigeant »). Past it, the document waits for the
// direction in Validations. The owner sets it per role; null: no limit.
export const DEFAULT_DISCOUNT_LIMIT = 10;

// The roles that hold everything, and those the owner adjusts.
export const FULL_ROLES = Object.freeze(["owner", "admin"]);
export const ADJUSTABLE_ROLES = Object.freeze(["sales", "production", "finance", "marketing", "viewer"]);

const ALL_ACTIONS = Object.keys(ACTIONS);
const READ = ["consulter"];

export const AGENT_LABELS = Object.freeze({
  director: "Le Gérant",
  commercial: "Commercial",
  finance: "Finance",
  production: "Production",
  dessinateur_2d3d: "Dessinateur 2D/3D",
  dessinateur_methodes: "Dessinateur méthodes",
  purchasing: "Achats",
  hr: "RH",
  marketing: "Marketing",
  community_manager: "Community Manager",
  after_sales: "SAV",
  administration: "Administratif",
  legal: "Juridique"
});

// The rights of each adjustable role until the owner changes them, after the
// spec's example: a salesperson prepares quotes for clients with the
// commercial agent, never sees the salaries nor changes the bank details.
export const DEFAULT_RIGHTS = Object.freeze({
  sales: {
    modules: { clients: ["consulter", "modifier", "exporter", "envoyer"], ventes: ["consulter", "modifier", "exporter", "envoyer"], atelier: READ, marketing: READ, pilotage: READ },
    agents: ["director", "commercial", "community_manager"],
    scope: "propres"
  },
  production: {
    modules: { atelier: ["consulter", "modifier", "supprimer", "exporter", "valider"], clients: READ, ventes: READ, pilotage: READ },
    agents: ["director", "production", "dessinateur_2d3d", "dessinateur_methodes", "purchasing", "after_sales"]
  },
  finance: {
    modules: { finance: ["consulter", "modifier", "supprimer", "exporter", "valider"], ventes: ["consulter", "modifier", "exporter", "envoyer"], clients: READ, atelier: READ, administratif: READ, pilotage: READ, validations: ["consulter", "valider"] },
    agents: ["director", "finance", "administration"]
  },
  marketing: {
    modules: { marketing: ["consulter", "modifier", "exporter", "envoyer"], clients: ["consulter", "modifier"], ventes: READ, pilotage: READ },
    agents: ["director", "marketing", "community_manager"]
  },
  viewer: {
    modules: { clients: READ, ventes: READ, atelier: READ, marketing: READ, administratif: READ, pilotage: READ },
    agents: ["director"]
  }
});

// Each route of the API, by its first segment, in its module. Not listed: the
// sign-in, the client's public link and the conversation with the agents,
// which carry their own checks.
const ROUTE_MODULES = Object.freeze([
  ["/api/clients", "clients"],
  ["/api/whatsapp", "clients"],
  ["/api/documents", "ventes"],
  ["/api/commercial-files", "ventes"],
  ["/api/commercial", "ventes"],
  ["/api/quotes", "ventes"],
  ["/api/email", "ventes"],
  ["/api/workshop-capacity", "atelier"],
  ["/api/workshop-quality-grid", "atelier"],
  ["/api/workshop", "atelier"],
  ["/api/production", "atelier"],
  ["/api/stock", "atelier"],
  ["/api/cash", "finance"],
  ["/api/budgets", "finance"],
  ["/api/accounting", "finance"],
  ["/api/saas", "finance"],
  ["/api/ai-usage", "finance"],
  ["/api/hr", "rh"],
  ["/api/social", "marketing"],
  ["/api/admin", "administratif"],
  ["/api/plans", "pilotage"],
  ["/api/improvement", "pilotage"],
  ["/api/reports", "pilotage"],
  ["/api/team", "pilotage"],
  ["/api/director", "pilotage"],
  ["/api/requests", "pilotage"],
  ["/api/approvals", "validations"],
  ["/api/company", "parametres"],
  ["/api/agents", "parametres"],
  ["/api/automations", "parametres"],
  ["/api/rights", "parametres"]
]);

// The modules this cockpit's offer opens (company/plans.js), null for all:
// what is not in it is closed to everyone, the owner included, and to the
// agents. The steering, the validations and the settings always stay open.
const ALWAYS_OPEN = Object.freeze(["pilotage", "validations", "parametres"]);
let PLAN_MODULES = null;
export function limitToPlan(modules) {
  PLAN_MODULES = modules ? new Set(modules) : null;
}
export function moduleInPlan(module) {
  return !PLAN_MODULES || ALWAYS_OPEN.includes(module) || PLAN_MODULES.has(module);
}

// The module and the action of a request, or null for a route the matrix
// does not govern.
export function routeRight(method, url) {
  const path = String(url ?? "").split("?")[0];
  const entry = ROUTE_MODULES.find(([prefix]) => path === prefix || path.startsWith(`${prefix}/`));
  if (!entry) {
    return null;
  }
  const verb = String(method ?? "GET").toUpperCase();
  let action;
  if (/\/export\b|\/pack\b|\.xlsx$|\.csv$|\.zip$/.test(path)) {
    action = "exporter";
  } else if (verb === "GET" || verb === "HEAD") {
    action = "consulter";
  } else if (/\/(decision|approve|reject)$/.test(path)) {
    action = "valider";
  } else if (/\/(send|sent)$/.test(path)) {
    action = "envoyer";
  } else if (verb === "DELETE") {
    action = "supprimer";
  } else {
    action = "modifier";
  }
  return { module: entry[1], action };
}

// The tools of the agents, by module. A tool not listed is the Director's
// coordination (plans, tasks, anomalies, delegation): « pilotage ».
const TOOL_MODULES = Object.freeze({
  clients: ["clients", "fiche_client", "fiche_prospect", "transmettre_prospect", "preparer_message_whatsapp"],
  ventes: ["emails_recus", "analyse_commerciale", "bilan_commercial", "objectif_commercial", "qualifier_devis", "enregistrer_relance", "suivre_dossier", "preparer_document", "consulter_document", "chercher_document", "joindre_pdf", "chercher_catalogue"],
  atelier: ["avancer_commande", "carnet_atelier", "capacite_atelier", "fixer_capacite_atelier", "controle_qualite", "temps_atelier", "equipe_commande", "reserve_livraison", "publier_photo_suivi", "lien_suivi_client", "matiere_stock", "mouvement_stock", "registre_stock", "annuler_mouvement_stock", "dessiner_dxf", "preparer_gcode", "profil_atelier", "programme_pilote"],
  finance: ["bilan_caisse", "enregistrer_mouvement_caisse", "annuler_mouvement_caisse", "joindre_justificatif", "budgets", "fixer_budget", "prevision_tresorerie", "rentabilite", "export_comptable", "couts_ia"],
  rh: ["ajouter_salarie", "contrat_salarie", "corriger_rh", "decider_conge", "demander_conge", "equipe_rh", "formation", "noter_presence", "recrutement", "variables_paie"],
  marketing: ["boite_reseaux", "preparer_publication", "preparer_reponse_reseaux", "statistiques_reseaux", "prospects_reseaux", "kit_marque"],
  administratif: ["contrat_entreprise", "courrier", "echeance", "fournisseur", "registre_administratif"],
  parametres: ["automatisations", "creer_automatisation", "documents_reference"]
});
const MODULE_OF_TOOL = new Map(Object.entries(TOOL_MODULES).flatMap(([module, tools]) => tools.map((tool) => [tool, module])));

// The tools that only read: the others need « modifier » on their module.
const READING_TOOLS = new Set([
  "clients", "emails_recus", "analyse_commerciale", "bilan_commercial", "consulter_document", "chercher_document", "chercher_catalogue", "suivre_dossier",
  "carnet_atelier", "capacite_atelier", "registre_stock", "profil_atelier", "bilan_caisse", "budgets", "prevision_tresorerie", "rentabilite", "couts_ia",
  "equipe_rh", "boite_reseaux", "statistiques_reseaux", "prospects_reseaux", "kit_marque", "registre_administratif", "automatisations",
  "lister_plans", "lister_anomalies", "point_entreprise", "rapport_periodique", "mesurer_objectif", "verifier_coherence", "suivre_tache"
]);

// Under « ses propres dossiers », the agents keep only the tools that read
// a person's own records (filtered by ownership.js); the reports of the whole
// company's sales, margins and figures are not theirs to read.
const SCOPED_TOOLS = new Set([
  "clients", "fiche_client", "fiche_prospect", "transmettre_prospect", "preparer_message_whatsapp",
  "chercher_document", "consulter_document", "preparer_document", "enregistrer_relance", "chercher_catalogue", "joindre_pdf",
  "carnet_atelier"
]);
// What anyone who speaks to the Director may have it do: pass the question to
// an agent (who keeps to the person's rights), report what is wrong, put an
// answer in a file. Plans, tasks and who is in charge need « modifier ».
const COORDINATION_TOOLS = new Set(["deleguer_a_un_agent", "deleguer_bureau_etudes", "signaler_anomalie", "exporter_excel", "besoins_matieres", "creances", "commandes_fournisseur"]);
const COMPANY_FIGURES = new Set(["point_entreprise", "rapport_periodique", "mesurer_objectif", "verifier_coherence"]);

// Whether a tool only reads: nothing to validate, nothing to do twice.
export const readsOnlyTool = (name) => READING_TOOLS.has(name) || ["deleguer_a_un_agent", "deleguer_bureau_etudes", "exporter_excel", "besoins_matieres", "creances", "commandes_fournisseur", "documents_reference"].includes(name);

export function toolModule(name) {
  return MODULE_OF_TOOL.get(name) ?? "pilotage";
}

// The matrix as the cockpit holds it: the owner's changes over the defaults.
function rightsOf(state, role) {
  if (FULL_ROLES.includes(role)) {
    return { modules: Object.fromEntries(Object.keys(MODULES).map((module) => [module, [...ALL_ACTIONS]])), agents: Object.keys(AGENT_LABELS), scope: "entreprise", discountLimit: null };
  }
  const base = DEFAULT_RIGHTS[role];
  if (!base) {
    return { modules: {}, agents: [], discountLimit: 0 };
  }
  const own = state?.roles?.[role];
  return {
    modules: structuredClone(own?.modules ?? base.modules),
    agents: [...(own?.agents ?? base.agents)],
    scope: own?.scope ?? base.scope ?? "entreprise",
    discountLimit: own && "discountLimit" in own ? own.discountLimit : DEFAULT_DISCOUNT_LIMIT
  };
}

// What one person may do: their company's role read against the matrix. A
// person without a company role (an account of the cockpit itself) is not
// held by it.
export function rightsFor(state, companyRole) {
  if (!companyRole) {
    return null;
  }
  const own = rightsOf(state, companyRole);
  // What the offer does not open is no one's.
  const rights = { ...own, modules: Object.fromEntries(Object.entries(own.modules).filter(([module]) => moduleInPlan(module))) };
  const can = (module, action = "consulter") => (rights.modules[module] ?? []).includes(action);
  return Object.freeze({
    role: companyRole,
    modules: rights.modules,
    agents: rights.agents,
    scope: rights.scope,
    // The largest discount granted without the direction; null: no limit.
    discountLimit: rights.discountLimit ?? null,
    // Held to its own clients, quotes, documents and orders, or to those of
    // its team or service.
    ownOnly: rights.scope === "propres" || rights.scope === "equipe",
    can,
    canUseAgent: (agent) => rights.agents.includes(agent === "director" || !agent ? "director" : agent),
    allowsTool: (name) => {
      const module = toolModule(name);
      if ((rights.scope === "propres" || rights.scope === "equipe") && (COMPANY_FIGURES.has(name) || (["clients", "ventes", "atelier"].includes(module) && !SCOPED_TOOLS.has(name)))) {
        return false;
      }
      return can(module, "consulter") && (READING_TOOLS.has(name) || COORDINATION_TOOLS.has(name) || can(module, "modifier"));
    }
  });
}

export class RightsError extends Error {
  constructor(message, code = "RIGHTS_INVALID") {
    super(message);
    this.name = "RightsError";
    this.code = code;
  }
}

// One adjustable role as the owner sets it: the modules with their actions
// (consulter comes with any other), the agents (the Director always).
function readRole(role, input) {
  const modules = {};
  for (const [module, actions] of Object.entries(input?.modules ?? {})) {
    if (!Object.hasOwn(MODULES, module)) {
      throw new RightsError(`Module inconnu : ${module}.`);
    }
    const kept = [...new Set((Array.isArray(actions) ? actions : []).filter((action) => Object.hasOwn(ACTIONS, action)))];
    if (kept.length > 0) {
      modules[module] = ALL_ACTIONS.filter((action) => action === "consulter" || kept.includes(action));
    }
  }
  if ("parametres" in modules) {
    throw new RightsError(`Les paramètres de l'entreprise et des agents restent au propriétaire et aux administrateurs (${COMPANY_ROLE_LABELS[role]}).`, "RIGHTS_TOO_HIGH");
  }
  const agents = [...new Set(["director", ...(Array.isArray(input?.agents) ? input.agents : []).filter((agent) => Object.hasOwn(AGENT_LABELS, agent))])];
  if (input?.scope !== undefined && !Object.hasOwn(SCOPES, input.scope)) {
    throw new RightsError(`Périmètre inconnu : ${input.scope}.`);
  }
  let discountLimit = DEFAULT_DISCOUNT_LIMIT;
  if (input?.discountLimit === null || input?.discountLimit === "") {
    discountLimit = null;
  } else if (input?.discountLimit !== undefined) {
    discountLimit = Number(input.discountLimit);
    if (!Number.isFinite(discountLimit) || discountLimit < 0 || discountLimit > 100) {
      throw new RightsError("Seuil de remise : un pourcentage de 0 à 100, ou vide pour sans limite.");
    }
  }
  return { modules, agents, scope: input?.scope ?? DEFAULT_RIGHTS[role].scope ?? "entreprise", discountLimit };
}

export const DEFAULT_RIGHTS_PATH = join(DATA_DIR, "droits.json");
const EMPTY = Object.freeze({ roles: {}, services: [], updatedAt: null, updatedBy: null });

function rightsBook(book, clock) {
  return Object.freeze({
    async state() {
      return book.load();
    },

    async matrix() {
      const state = await book.load();
      return Object.fromEntries(Object.keys(COMPANY_ROLE_LABELS).map((role) => [role, rightsOf(state, role)]));
    },

    // The company's services, replaced whole.
    async setServices(input, { by = "direction" } = {}) {
      const services = readServices(input);
      return book.change((state) => {
        state.services = services;
        state.updatedAt = clock().toISOString();
        state.updatedBy = String(by ?? "direction");
        return structuredClone(state);
      });
    },

    // { role: { modules, agents } } for the roles given; a role set back to
    // null takes the defaults again.
    async set(roles, { by = "direction" } = {}) {
      const changes = {};
      for (const [role, value] of Object.entries(roles ?? {})) {
        if (!ADJUSTABLE_ROLES.includes(role)) {
          throw new RightsError(FULL_ROLES.includes(role) ? "Le propriétaire et les administrateurs gardent tous les droits." : `Rôle inconnu : ${role}.`, "RIGHTS_ROLE_LOCKED");
        }
        changes[role] = value === null ? null : readRole(role, value);
      }
      return book.change((state) => {
        state.roles ??= {};
        for (const [role, value] of Object.entries(changes)) {
          if (value === null) {
            delete state.roles[role];
          } else {
            state.roles[role] = value;
          }
        }
        state.updatedAt = clock().toISOString();
        state.updatedBy = String(by ?? "direction");
        return structuredClone(state);
      });
    }
  });
}

export function createMemoryRightsBook({ clock = () => new Date() } = {}) {
  return rightsBook(createMemoryJsonBook(EMPTY), clock);
}

export function createFileRightsBook({ path = DEFAULT_RIGHTS_PATH, clock = () => new Date() } = {}) {
  return rightsBook(createFileJsonBook(path, EMPTY), clock);
}
