import { join } from "node:path";
import { DATA_DIR, createFileJsonBook, createMemoryJsonBook } from "../agent/json-book.js";

// The start of a company in its cockpit (cahier des charges plateforme,
// sections 3 and 4): the questionnaire of its presentation, beside the sheet
// (company-settings.js) that already holds its identity, contacts, leaders,
// logo, colour and payment plans, and the steps of its start, each saved as
// it goes so the direction comes back to it later.
//
// The questionnaire has a common base and questions of the company's sector.
// Every question may be answered « non applicable ». Nothing is ever filled in
// for the company: an unanswered question stays empty, and nothing of the
// pilot is a default. What it answers is told to its agents (agentBrief).
//
// The same questionnaire is asked by Le Gérant as a conversation when the
// direction first opens its cockpit (cahier des charges de refonte, section 6):
// each question has the words he asks it with, each rubric the sentence that
// opens it, and what the company said leads to the team he recommends
// (welcomeConversation). A recommendation is a proposal: nothing is answered
// nor switched on for the company.

export const DEFAULT_ONBOARDING_PATH = join(DATA_DIR, "demarrage.json");
export const NOT_APPLICABLE = "na";
const MAX_ANSWER = 600;

export class OnboardingError extends Error {
  constructor(message, code, field = null) {
    super(message);
    this.name = "OnboardingError";
    this.code = code;
    this.field = field;
  }
}

// The sector of the company, from the team it was given at its creation
// (scripts/tenant.sh --modele), the pilot being a workshop.
export const ONBOARDING_SECTORS = Object.freeze({
  fabrication: "Fabrication sur mesure",
  services: "Services",
  negoce: "Négoce et distribution"
});
const TEMPLATE_SECTOR = Object.freeze({ fabricant: "fabrication", commerce: "negoce", restaurant: "services", services: "services", agence: "services" });

export function sectorOf({ template = process.env.HKIDS_TEAM_TEMPLATE, pilot = false } = {}) {
  if (pilot) {
    return "fabrication";
  }
  return TEMPLATE_SECTOR[String(template ?? "").trim()] ?? "services";
}

// ask: the question as Le Gérant asks it in conversation; label and help are
// those of the form.
const q = (id, label, { ask = "", help = "", kind = "text", choices = null, required = false, sectors = null } = {}) =>
  Object.freeze({ id, label, ask, help, kind, choices: choices ? Object.freeze(choices) : null, required, sectors: sectors ? Object.freeze(sectors) : null });
const LANGS = { fr: "Français", ar: "Arabe", en: "Anglais" };

// What weighs on the company today, in its leader's words, and the tools it
// already works with.
const DIFFICULTIES = Object.freeze({
  devis: "Répondre aux demandes et suivre les devis",
  paiements: "Se faire payer à temps",
  tresorerie: "Voir clair dans la trésorerie",
  delais: "Tenir les délais",
  achats: "Gérer les achats et le stock",
  administratif: "Tenir les papiers à jour",
  clients: "Trouver de nouveaux clients",
  equipe: "Organiser et suivre l'équipe",
  temps: "Tout passe par moi, je manque de temps"
});
const TOOLS = Object.freeze({
  papier: "Papier et cahiers",
  tableur: "Excel ou Google Sheets",
  whatsapp: "WhatsApp",
  facturation: "Logiciel de facturation",
  comptabilite: "Logiciel de comptabilité",
  gestion: "ERP ou logiciel de gestion",
  crm: "CRM"
});
// The agents a company may wish for, by the name the questionnaire gives them.
const WISHED_AGENTS = Object.freeze({ commercial: "Commercial", production: "Production", finance: "Finance", achats: "Achats et stock", marketing: "Marketing", rh: "Ressources humaines", administration: "Administratif" });
const APPROVALS = Object.freeze({ messages: "Envoyer un message à un client", documents: "Émettre un document", depenses: "Engager une dépense", publications: "Publier sur les réseaux" });

// The questions the sheet does not already ask. A choice keeps its id; a
// text is the company's own words.
export const ONBOARDING_SECTIONS = Object.freeze([
  Object.freeze({ id: "activite", label: "Activité", usage: "Contexte métier des agents", intro: "", questions: Object.freeze([
    q("description", "Ce que fait l'entreprise", { kind: "textarea", required: true, ask: "Pour commencer, que fait votre entreprise ?", help: "Deux ou trois phrases, comme à un nouveau client." }),
    q("offre", "Produits ou services principaux", { kind: "textarea", required: true, ask: "Quels sont vos principaux produits ou services ?", help: "Un par ligne, avec leur fourchette de prix si elle est connue." }),
    q("clientele", "Clientèle visée", { ask: "Qui sont vos clients ?", help: "Particuliers, entreprises, administrations…" }),
    q("zones", "Zones desservies", { ask: "Où travaillez-vous ?", help: "Villes ou régions." })
  ]) }),
  Object.freeze({ id: "organisation", label: "Organisation", usage: "Affectations et circuits de validation", intro: "Parlons maintenant de votre organisation.", questions: Object.freeze([
    q("effectif", "Effectif", { kind: "choice", required: true, ask: "Combien de personnes travaillent dans l'entreprise, vous compris ?", choices: { "1-5": "1 à 5", "6-20": "6 à 20", "21-50": "21 à 50", "50+": "Plus de 50" } }),
    q("services", "Services ou équipes", { ask: "Quels sont vos services ou vos équipes ?", help: "Commercial, atelier, pose, comptabilité…" }),
    q("responsables", "Responsables et ce dont chacun répond", { kind: "textarea", ask: "Qui sont les responsables, et de quoi chacun répond-il ?", help: "Un par ligne : « Sara — ventes et devis »." }),
    q("sites", "Sites, ateliers ou magasins", { ask: "Où sont vos sites, vos ateliers ou vos magasins ?", help: "Leur ville, et ce qui s'y fait." })
  ]) }),
  Object.freeze({ id: "fonctionnement", label: "Fonctionnement actuel", usage: "Recommandation du Gérant", intro: "J'aimerais comprendre comment vous travaillez aujourd'hui.", questions: Object.freeze([
    q("difficultes", "Difficultés rencontrées", { kind: "multi", choices: DIFFICULTIES, ask: "Qu'est-ce qui vous pèse le plus aujourd'hui ?", help: "Pour recommander les agents à mettre au travail en premier." }),
    q("methodes", "Méthodes de travail actuelles", { kind: "textarea", ask: "Comment suivez-vous aujourd'hui vos devis, vos commandes et vos paiements ?", help: "En quelques mots : qui note quoi, et où." }),
    q("outils", "Outils déjà utilisés", { kind: "multi", choices: TOOLS, ask: "Quels outils utilisez-vous déjà ?" })
  ]) }),
  Object.freeze({ id: "langues", label: "Langues", usage: "Communication adaptée", intro: "Il me reste à connaître vos règles, pour que les messages et les documents soient justes. D'abord, les langues.", questions: Object.freeze([
    q("interface", "Langue de travail de l'équipe", { kind: "choice", choices: LANGS, ask: "Dans quelle langue votre équipe travaille-t-elle ?", help: "Arabe ou anglais : le menu et les titres du cockpit passent dans cette langue ; les écrans eux-mêmes restent en français pour l'instant." }),
    q("echanges", "Langues des échanges avec les clients", { kind: "multi", required: true, choices: LANGS, ask: "Dans quelles langues échangez-vous avec vos clients ?" }),
    q("ton", "Ton souhaité", { kind: "choice", ask: "Quel ton souhaitez-vous avec vos clients ?", choices: { formel: "Formel, vouvoiement", cordial: "Cordial, vouvoiement", direct: "Direct et simple" } })
  ]) }),
  Object.freeze({ id: "vente", label: "Vente et documents", usage: "Calculs et conditions commerciales", intro: "Passons à vos conditions de vente.", questions: Object.freeze([
    q("prix", "Prix annoncés aux clients", { kind: "choice", required: true, ask: "Annoncez-vous vos prix hors taxes ou toutes taxes comprises ?", choices: { ht: "Hors taxes (HT)", ttc: "Toutes taxes comprises (TTC)" }, help: "Un prix dit aux agents sans préciser « HT » ou « TTC » est compris ainsi. Sans réponse : TTC. Les documents affichent toujours le HT, la TVA et le TTC." }),
    q("validite_devis", "Validité d'un devis", { required: true, ask: "Combien de temps un devis reste-t-il valable ?", help: "En jours, par exemple « 30 jours »." }),
    q("delais", "Délais habituels", { ask: "Quels sont vos délais habituels ?", help: "Entre la commande et la livraison ou la fin de la prestation." }),
    q("garanties", "Garanties données", { ask: "Quelles garanties donnez-vous ?", help: "Durée et ce qu'elles couvrent." }),
    q("remises", "Remises et leur accord", { ask: "Quelles remises votre équipe peut-elle accorder ?", help: "Jusqu'où l'équipe peut remiser seule, et qui valide au-delà." })
  ]) }),
  Object.freeze({ id: "production", label: "Production ou prestation", usage: "Suivi opérationnel", intro: "Pour finir, la façon dont le travail se fait chez vous.", questions: Object.freeze([
    q("etapes", "Étapes de fabrication", { kind: "textarea", sectors: ["fabrication"], ask: "Quelles sont vos étapes de fabrication ?", help: "Dans l'ordre, une par ligne." }),
    q("capacite", "Capacité de l'atelier", { sectors: ["fabrication"], ask: "Quelle est la capacité de votre atelier ?", help: "Combien de commandes à la fois, ou d'heures par semaine." }),
    q("machines", "Machines à commande numérique", { kind: "choice", sectors: ["fabrication"], ask: "Avez-vous des machines à commande numérique ?", choices: { oui: "Oui", non: "Non" } }),
    q("deroulement", "Déroulement d'une prestation", { kind: "textarea", sectors: ["services"], ask: "Comment se déroule une prestation ?", help: "Les étapes, du premier contact à la fin." }),
    q("stock", "Gestion du stock", { sectors: ["negoce"], ask: "Comment gérez-vous votre stock ?", help: "Ce qui est tenu en stock, et où." }),
    q("approvisionnement", "Fournisseurs et réapprovisionnement", { sectors: ["negoce"], ask: "Qui sont vos fournisseurs, et comment vous réapprovisionnez-vous ?", help: "Les principaux, et leurs délais." }),
    q("sous_traitance", "Sous-traitance", { ask: "Confiez-vous une partie du travail à d'autres ?", help: "Ce qui est confié à d'autres, et à qui." })
  ]) }),
  Object.freeze({ id: "agents", label: "Agents IA", usage: "Configuration initiale", intro: "", questions: Object.freeze([
    q("souhaites", "Agents souhaités", { kind: "multi", choices: WISHED_AGENTS, ask: "Quels agents voulez-vous mettre au travail en premier ?" }),
    q("accord", "Ce qu'aucun agent ne fait sans accord", { kind: "multi", choices: APPROVALS, ask: "Qu'est-ce qu'aucun agent ne doit faire sans votre accord ?", help: "Les documents et les paiements demandent toujours un accord." })
  ]) }),
  Object.freeze({ id: "objectifs", label: "Objectifs", usage: "Tableau de bord", intro: "Voyons maintenant où vous voulez aller.", questions: Object.freeze([
    q("priorites", "Priorités des prochains mois", { kind: "textarea", ask: "Quelles sont vos priorités pour les prochains mois ?" }),
    q("indicateurs", "Indicateurs suivis", { ask: "Quels chiffres voulez-vous suivre ?", help: "Chiffre d'affaires, marge, délais, nombre de devis…" }),
    q("alertes", "Alertes souhaitées", { ask: "De quoi voulez-vous être alerté ?", help: "Ce qui doit vous être signalé tout de suite." })
  ]) })
]);

// The questions of one sector, in their sections.
export function sectionsFor(sector) {
  return ONBOARDING_SECTIONS.map((section) => ({ ...section, questions: section.questions.filter((question) => !question.sectors || question.sectors.includes(sector)) }))
    .filter((section) => section.questions.length > 0);
}

// The steps of the start (section 3), those of the portal first. done: true,
// false, or « manual » when the direction says it is done.
export const ONBOARDING_STEPS = Object.freeze([
  Object.freeze({ id: "entreprise", label: "Création de l'entreprise", help: "Faite sur le portail." }),
  Object.freeze({ id: "questionnaire", label: "Questionnaire de présentation", help: "Les questions obligatoires ont une réponse ou sont « non applicable »." }),
  Object.freeze({ id: "fiche", label: "Fiche et mentions des documents", help: "Raison sociale, adresse, ICE, e-mail ou téléphone." }),
  Object.freeze({ id: "identite", label: "Identité visuelle", help: "Le logo importé ; la couleur est facultative." }),
  Object.freeze({ id: "regles", label: "Règles commerciales", help: "Les échéanciers de paiement de l'entreprise." }),
  Object.freeze({ id: "agents", label: "Agents IA", help: "Les agents souhaités, dans le questionnaire." }),
  Object.freeze({ id: "collaborateurs", label: "Invitation des collaborateurs", help: "Sur le portail, vue Équipe ; à cocher une fois fait.", manual: true }),
  Object.freeze({ id: "apercu", label: "Aperçu d'un devis", help: "Préparer un devis d'essai dans la vue Documents, sans l'émettre ; à cocher une fois vu.", manual: true })
]);
// What must be done before the start is validated; the rest may follow.
const REQUIRED_STEPS = Object.freeze(["entreprise", "questionnaire", "fiche", "regles"]);

const text = (value) => (typeof value === "string" ? value.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim() : "");

function readAnswer(question, value, key = question.id) {
  if (value === NOT_APPLICABLE) {
    return NOT_APPLICABLE;
  }
  if (value === null || value === undefined || value === "") {
    return null;
  }
  if (question.kind === "choice") {
    if (typeof value !== "string" || !Object.hasOwn(question.choices, value)) {
      throw new OnboardingError(`« ${question.label} » : ${Object.values(question.choices).join(", ")} ou non applicable.`, "ONBOARDING_CHOICE_INVALID", key);
    }
    return value;
  }
  if (question.kind === "multi") {
    const list = Array.isArray(value) ? value : [value];
    if (list.some((entry) => typeof entry !== "string" || !Object.hasOwn(question.choices, entry))) {
      throw new OnboardingError(`« ${question.label} » : parmi ${Object.values(question.choices).join(", ")}.`, "ONBOARDING_CHOICE_INVALID", key);
    }
    const unique = [...new Set(list)];
    return unique.length > 0 ? unique : null;
  }
  const written = text(value);
  if (written.length > MAX_ANSWER) {
    throw new OnboardingError(`« ${question.label} » tient en ${MAX_ANSWER} caractères.`, "ONBOARDING_ANSWER_TOO_LONG", key);
  }
  return written || null;
}

const answered = (value) => value === NOT_APPLICABLE || (Array.isArray(value) ? value.length > 0 : Boolean(value));

const EMPTY = { answers: {}, steps: {}, completedAt: null, completedBy: null, updatedAt: null, updatedBy: null };

export function createMemoryOnboardingBook(options = {}) {
  return onboardingBook(createMemoryJsonBook(EMPTY), options);
}

export function createFileOnboardingBook({ path = DEFAULT_ONBOARDING_PATH, ...options } = {}) {
  return onboardingBook(createFileJsonBook(path, EMPTY), options);
}

function onboardingBook(book, { clock = () => new Date(), sector = () => sectorOf() } = {}) {
  const sectorNow = () => (typeof sector === "function" ? sector() : sector);
  const questionsById = () => new Map(sectionsFor(sectorNow()).flatMap((section) => section.questions.map((question) => [`${section.id}.${question.id}`, question])));

  return Object.freeze({
    async state() {
      const state = await book.load();
      return { answers: { ...state.answers }, steps: { ...state.steps }, completedAt: state.completedAt, completedBy: state.completedBy, updatedAt: state.updatedAt, updatedBy: state.updatedBy, sector: sectorNow() };
    },

    // Answers by « section.question »; only those given change, an empty one
    // is taken back. Saved at once, so the direction stops when it likes.
    async answer(given, { by = "direction" } = {}) {
      if (!given || typeof given !== "object" || Array.isArray(given)) {
        throw new OnboardingError("Les réponses sont un objet « rubrique.question » : réponse.", "ONBOARDING_ANSWERS_INVALID");
      }
      const known = questionsById();
      const read = Object.entries(given).map(([key, value]) => {
        const question = known.get(key);
        if (!question) {
          throw new OnboardingError(`Question inconnue : ${key}.`, "ONBOARDING_QUESTION_UNKNOWN", key);
        }
        return [key, readAnswer(question, value, key)];
      });
      return book.change((state) => {
        for (const [key, value] of read) {
          if (value === null) {
            delete state.answers[key];
          } else {
            state.answers[key] = value;
          }
        }
        state.updatedAt = clock().toISOString();
        state.updatedBy = text(by) || "direction";
        return { ...state.answers };
      });
    },

    // A step the direction says it has done (or takes back).
    async markStep(id, done, { by = "direction" } = {}) {
      const step = ONBOARDING_STEPS.find((entry) => entry.id === id);
      if (!step?.manual) {
        throw new OnboardingError(`Seules ces étapes se cochent : ${ONBOARDING_STEPS.filter((entry) => entry.manual).map((entry) => entry.label).join(", ")}.`, "ONBOARDING_STEP_NOT_MANUAL", id);
      }
      return book.change((state) => {
        if (done) {
          state.steps[id] = { at: clock().toISOString(), by: text(by) || "direction" };
        } else {
          delete state.steps[id];
        }
        return { ...state.steps };
      });
    },

    // The start validated: the cockpit stops proposing it. Refused while a
    // required step is not done (progress says which).
    async complete(progress, { by = "direction" } = {}) {
      const missing = progress.steps.filter((step) => REQUIRED_STEPS.includes(step.id) && !step.done);
      if (missing.length > 0) {
        throw new OnboardingError(`À faire d'abord : ${missing.map((step) => step.label).join(", ")}.`, "ONBOARDING_INCOMPLETE");
      }
      return book.change((state) => {
        state.completedAt = clock().toISOString();
        state.completedBy = text(by) || "direction";
        return { completedAt: state.completedAt };
      });
    }
  });
}

// Where the company stands: each step done or not, the questions still
// unanswered, and whether its start may be validated. facts: what the cockpit
// knows elsewhere (its sheet, its logo, its plans).
export function onboardingProgress(state, { missingForIssue = [], hasLogo = false, hasPlans = false, pilot = false } = {}) {
  const sections = sectionsFor(state.sector);
  const unanswered = sections.flatMap((section) => section.questions
    .filter((question) => question.required && !answered(state.answers[`${section.id}.${question.id}`]))
    .map((question) => ({ section: section.label, question: question.label })));
  const sheetMissing = missingForIssue.filter((entry) => !entry.startsWith("échéanciers"));
  const automatic = {
    entreprise: true,
    questionnaire: unanswered.length === 0,
    fiche: sheetMissing.length === 0,
    identite: hasLogo,
    regles: hasPlans || pilot,
    agents: answered(state.answers["agents.souhaites"])
  };
  const steps = ONBOARDING_STEPS.map((step) => ({
    id: step.id,
    label: step.label,
    help: step.help,
    manual: Boolean(step.manual),
    required: REQUIRED_STEPS.includes(step.id),
    done: step.manual ? Boolean(state.steps[step.id]) : automatic[step.id]
  }));
  return {
    sector: state.sector,
    sectorLabel: ONBOARDING_SECTORS[state.sector] ?? state.sector,
    steps,
    done: steps.filter((step) => step.done).length,
    total: steps.length,
    unanswered,
    sheetMissing,
    canComplete: steps.every((step) => !step.required || step.done),
    // The pilot ran before the cockpit had a start: nothing to remind it.
    established: pilot,
    completedAt: state.completedAt
  };
}

// What the company said of itself, for its agents: only what it answered, in
// its words, the « non applicable » left out.
export function agentBrief(state) {
  const lines = [];
  for (const section of sectionsFor(state.sector)) {
    for (const question of section.questions) {
      const value = state.answers[`${section.id}.${question.id}`];
      if (!answered(value) || value === NOT_APPLICABLE) {
        continue;
      }
      const said = Array.isArray(value) ? value.map((entry) => question.choices[entry]).join(", ") : question.choices ? question.choices[value] : value.replace(/\n+/g, " ; ");
      lines.push(`${question.label} : ${said}.`);
    }
  }
  return lines.length > 0 ? `Ce que l'entreprise a dit d'elle au démarrage (à respecter, sans rien y ajouter) :\n- ${lines.join("\n- ")}` : "";
}

// --- The welcome by Le Gérant ----------------------------------------------------

// His first words, as the redesign spec writes them (section 6).
export const WELCOME_GREETING = "Bonjour, je suis votre Gérant. Je vais vous accompagner dans l'organisation et le développement de votre entreprise. Faisons connaissance.";

// The order of a conversation: who the company is, how it works and where it
// wants to go, then the team he recommends, then its rules.
export const WELCOME_ORDER = Object.freeze(["activite", "organisation", "fonctionnement", "objectifs", "agents", "langues", "vente", "production"]);

// The agent that takes each difficulty, and what it takes off the leader's
// hands (the role the cockpit gives it, agent-team.js). « temps » has no
// agent: Le Gérant keeps it.
const DIFFICULTY_AGENT = Object.freeze({ devis: "commercial", paiements: "finance", tresorerie: "finance", delais: "production", achats: "achats", administratif: "administration", clients: "marketing", equipe: "rh" });
const AGENT_SPECIALIST = Object.freeze({ commercial: "commercial", production: "production", finance: "finance", achats: "purchasing", marketing: "marketing", rh: "hr", administration: "administration" });
const AGENT_TAKES = Object.freeze({
  commercial: "prépare les devis et relance les clients",
  production: "suit l'avancement des commandes et signale les retards",
  finance: "suit les factures, les encaissements et les impayés",
  achats: "suit les matières, le stock et les besoins d'achat",
  marketing: "prépare les campagnes et les offres",
  rh: "suit les présences, les congés et les contrats",
  administration: "tient le registre des documents et les dossiers"
});

// What Le Gérant recommends from what the company said: the agents to put to
// work first, each with the difficulties it answers; those no agent of the
// company takes stay with him. team: the company's team ({ active, allowed },
// by agent-team.js id) when the cockpit knows it — an agent its template or
// plan does not open is never recommended. Without a difficulty said, the
// agents its team already counts. proposals: the answers he would give to the
// two questions of the team, shown ticked and saved only once the direction
// validates them.
export function welcomeRecommendation(state, { team = null } = {}) {
  const given = state.answers?.["fonctionnement.difficultes"];
  const said = Array.isArray(given) ? given.filter((id) => Object.hasOwn(DIFFICULTIES, id)) : [];
  const statusOf = (agent) => {
    if (!team) {
      return null;
    }
    const specialist = AGENT_SPECIALIST[agent];
    return (team.active ?? []).includes(specialist) ? "active" : (team.allowed ?? []).includes(specialist) ? "available" : "unavailable";
  };
  const reasons = new Map();
  const own = [];
  for (const id of said) {
    const agent = DIFFICULTY_AGENT[id];
    if (!agent || statusOf(agent) === "unavailable") {
      own.push(DIFFICULTIES[id]);
    } else {
      reasons.set(agent, [...(reasons.get(agent) ?? []), DIFFICULTIES[id]]);
    }
  }
  let basis = "difficulties";
  if (reasons.size === 0) {
    for (const agent of Object.keys(WISHED_AGENTS)) {
      if (statusOf(agent) === "active") {
        reasons.set(agent, []);
      }
    }
    basis = reasons.size > 0 ? "team" : "none";
  }
  const agents = Object.keys(WISHED_AGENTS).filter((agent) => reasons.has(agent)).map((agent) => ({
    id: agent,
    specialist: AGENT_SPECIALIST[agent],
    label: WISHED_AGENTS[agent],
    takes: AGENT_TAKES[agent],
    reasons: reasons.get(agent),
    status: statusOf(agent)
  }));
  const proposals = { "agents.accord": Object.keys(APPROVALS) };
  if (agents.length > 0) {
    proposals["agents.souhaites"] = agents.map((agent) => agent.id);
  }
  return { basis, agents, own, proposals };
}

// The conversation of the start: his first words, the order of the rubrics for
// this company's sector, and his recommendation as it stands.
export function welcomeConversation(state, { team = null, company = "" } = {}) {
  const sections = sectionsFor(state.sector);
  const name = text(company);
  return {
    greeting: [
      WELCOME_GREETING,
      `${name ? `Votre espace ${name} est prêt` : "Votre espace est prêt"}, avec une équipe d'agents choisie pour votre secteur : ${ONBOARDING_SECTORS[state.sector] ?? state.sector}. Je vous pose quelques questions : chaque réponse est enregistrée tout de suite, vous pouvez en passer une, vous arrêter et reprendre plus tard.`
    ],
    order: WELCOME_ORDER.filter((id) => sections.some((section) => section.id === id)),
    recommendation: welcomeRecommendation(state, { team })
  };
}
