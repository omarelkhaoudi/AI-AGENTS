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

const q = (id, label, { help = "", kind = "text", choices = null, required = false, sectors = null } = {}) =>
  Object.freeze({ id, label, help, kind, choices: choices ? Object.freeze(choices) : null, required, sectors: sectors ? Object.freeze(sectors) : null });
const LANGS = { fr: "Français", ar: "Arabe", en: "Anglais" };

// The questions the sheet does not already ask. A choice keeps its id; a
// text is the company's own words.
export const ONBOARDING_SECTIONS = Object.freeze([
  Object.freeze({ id: "activite", label: "Activité", usage: "Contexte métier des agents", questions: Object.freeze([
    q("description", "Ce que fait l'entreprise", { kind: "textarea", required: true, help: "Deux ou trois phrases, comme à un nouveau client." }),
    q("offre", "Produits ou services principaux", { kind: "textarea", required: true, help: "Un par ligne, avec leur fourchette de prix si elle est connue." }),
    q("clientele", "Clientèle visée", { help: "Particuliers, entreprises, administrations…" }),
    q("zones", "Zones desservies", { help: "Villes ou régions." })
  ]) }),
  Object.freeze({ id: "organisation", label: "Organisation", usage: "Affectations et circuits de validation", questions: Object.freeze([
    q("effectif", "Effectif", { kind: "choice", required: true, choices: { "1-5": "1 à 5", "6-20": "6 à 20", "21-50": "21 à 50", "50+": "Plus de 50" } }),
    q("services", "Services ou équipes", { help: "Commercial, atelier, pose, comptabilité…" }),
    q("responsables", "Responsables et ce dont chacun répond", { kind: "textarea", help: "Un par ligne : « Sara — ventes et devis »." }),
    q("sites", "Sites, ateliers ou magasins", { help: "Leur ville, et ce qui s'y fait." })
  ]) }),
  Object.freeze({ id: "langues", label: "Langues", usage: "Communication adaptée", questions: Object.freeze([
    q("interface", "Langue de travail de l'équipe", { kind: "choice", choices: LANGS, help: "Arabe ou anglais : le menu et les titres du cockpit passent dans cette langue ; les écrans eux-mêmes restent en français pour l'instant." }),
    q("echanges", "Langues des échanges avec les clients", { kind: "multi", required: true, choices: LANGS }),
    q("ton", "Ton souhaité", { kind: "choice", choices: { formel: "Formel, vouvoiement", cordial: "Cordial, vouvoiement", direct: "Direct et simple" } })
  ]) }),
  Object.freeze({ id: "vente", label: "Vente et documents", usage: "Calculs et conditions commerciales", questions: Object.freeze([
    q("prix", "Prix annoncés aux clients", { kind: "choice", required: true, choices: { ht: "Hors taxes (HT)", ttc: "Toutes taxes comprises (TTC)" }, help: "Un prix dit aux agents sans préciser « HT » ou « TTC » est compris ainsi. Sans réponse : TTC. Les documents affichent toujours le HT, la TVA et le TTC." }),
    q("validite_devis", "Validité d'un devis", { required: true, help: "En jours, par exemple « 30 jours »." }),
    q("delais", "Délais habituels", { help: "Entre la commande et la livraison ou la fin de la prestation." }),
    q("garanties", "Garanties données", { help: "Durée et ce qu'elles couvrent." }),
    q("remises", "Remises et leur accord", { help: "Jusqu'où l'équipe peut remiser seule, et qui valide au-delà." })
  ]) }),
  Object.freeze({ id: "production", label: "Production ou prestation", usage: "Suivi opérationnel", questions: Object.freeze([
    q("etapes", "Étapes de fabrication", { kind: "textarea", sectors: ["fabrication"], help: "Dans l'ordre, une par ligne." }),
    q("capacite", "Capacité de l'atelier", { sectors: ["fabrication"], help: "Combien de commandes à la fois, ou d'heures par semaine." }),
    q("machines", "Machines à commande numérique", { kind: "choice", sectors: ["fabrication"], choices: { oui: "Oui", non: "Non" } }),
    q("deroulement", "Déroulement d'une prestation", { kind: "textarea", sectors: ["services"], help: "Les étapes, du premier contact à la fin." }),
    q("stock", "Gestion du stock", { sectors: ["negoce"], help: "Ce qui est tenu en stock, et où." }),
    q("approvisionnement", "Fournisseurs et réapprovisionnement", { sectors: ["negoce"], help: "Les principaux, et leurs délais." }),
    q("sous_traitance", "Sous-traitance", { help: "Ce qui est confié à d'autres, et à qui." })
  ]) }),
  Object.freeze({ id: "agents", label: "Agents IA", usage: "Configuration initiale", questions: Object.freeze([
    q("souhaites", "Agents souhaités", { kind: "multi", choices: { commercial: "Commercial", production: "Production", finance: "Finance", marketing: "Marketing", rh: "Ressources humaines", administration: "Administratif" } }),
    q("accord", "Ce qu'aucun agent ne fait sans accord", { kind: "multi", choices: { messages: "Envoyer un message à un client", documents: "Émettre un document", depenses: "Engager une dépense", publications: "Publier sur les réseaux" }, help: "Les documents et les paiements demandent toujours un accord." })
  ]) }),
  Object.freeze({ id: "objectifs", label: "Objectifs", usage: "Tableau de bord", questions: Object.freeze([
    q("priorites", "Priorités des prochains mois", { kind: "textarea" }),
    q("indicateurs", "Indicateurs suivis", { help: "Chiffre d'affaires, marge, délais, nombre de devis…" }),
    q("alertes", "Alertes souhaitées", { help: "Ce qui doit vous être signalé tout de suite." })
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
