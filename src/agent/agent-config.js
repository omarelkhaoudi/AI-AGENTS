import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DATA_DIR, createFileJsonBook, createMemoryJsonBook } from "./json-book.js";
import { queryTerms, rankPassages } from "./passage-search.js";
import { fuseRankings, passageVectors, rankByMeaning } from "./semantic-search.js";
import { DEFAULT_TEMPLATE_ID, TeamTemplateError, allowedAgents, changeTeam, defaultTeam } from "./team-templates.js";
import { isPilotCompany } from "../company/company-profile.js";

// Each agent as the direction configures it, without programming (CDC V2,
// section 9): five things of its own.
// - its role: what the code gives it, plus the direction's standing
//   instructions (« consignes »);
// - its reference documents (catalogue, price list, procedures, technical
//   sheets): imported as PDF, Word, Excel or text, read into text, searched by
//   the agent with their source and version;
// - its tools and rights: a tool the direction forbids is taken from it;
// - its working memory: what it noted to keep from one mission to the next.
//
// Beside them: the tone it answers in, the tools whose actions wait for the
// direction's validation (« validation requise ») before they run, and the
// response tests the direction writes to check it answers as expected.
//
// A document is never taken as true for ever: importing a newer version of a
// document of the same title retires the older one (« périmé »), an old
// version is only ever read as history, and two current documents that
// disagree are a question for the direction, never a guess.
//
// The book (data/agents.json) keeps the settings and the documents' records;
// the documents' text sits beside it, one file each (data/agents-documents/),
// with the embeddings of its passages for the search by meaning
// (semantic-search.js) once an embedder is given (useEmbedder).

export const DEFAULT_AGENT_CONFIG_PATH = join(DATA_DIR, "agents.json");
export const DEFAULT_AGENT_DOCUMENTS_DIR = join(DATA_DIR, "agents-documents");
export const MAX_INSTRUCTIONS_CHARS = 4000;
export const MAX_DOCUMENT_CHARS = 200_000;
const MAX_MEMORY_NOTES = 40;
const MAX_NOTE_CHARS = 500;
const PASSAGE_CHARS = 1200;
const DOCUMENT_STATUSES = Object.freeze(["en_vigueur", "perime"]);
const MAX_TESTS = 20;
const MAX_HELD = 300;

// The actions a new company's agents leave for a person's validation until its
// direction decides otherwise (cahier des charges plateforme, section 9): what
// cancels, decides for a person, commits money or sets the company's own
// automations. H-KIDS keeps the settings it always had. Sending, publishing,
// issuing a document and the bank details have their own validation anyway.
export const DEFAULT_HELD_TOOLS = Object.freeze(["annuler_mouvement_caisse", "annuler_mouvement_stock", "corriger_rh", "creer_automatisation", "decider_conge", "fixer_budget"]);
export const defaultHeldTools = () => (isPilotCompany() ? [] : [...DEFAULT_HELD_TOOLS]);

export { actionAmount, needsValidation, toolHasAmount } from "./held-actions.js";

// The tones the direction may choose for an agent: what the agent is told.
export const AGENT_TONES = Object.freeze({
  formel: Object.freeze({ label: "Formel", rule: "Ton formel : vouvoiement, phrases complètes, aucune familiarité ni emoji." }),
  chaleureux: Object.freeze({ label: "Chaleureux", rule: "Ton chaleureux et proche, toujours poli et vouvoyant : une phrase d'attention, puis l'essentiel." }),
  concis: Object.freeze({ label: "Concis", rule: "Ton concis : l'essentiel en trois phrases au plus ou une liste courte, sans préambule." }),
  pedagogique: Object.freeze({ label: "Pédagogique", rule: "Ton pédagogique : dire le pourquoi en mots simples, avec un exemple quand il aide." })
});
// The name and the colour the direction gives an agent (cahier des charges de
// refonte, section 6): « Yasmine » for its Commercial, in one of the cockpit's
// colours. The agent stays what it is — its job, its id, its tools — and stays
// an AI agent whatever it is called. Without a name it keeps its job's.
export const MAX_AGENT_NAME_CHARS = 24;
export const AGENT_COLORS = Object.freeze(["#0d7a58", "#2c6e9b", "#2f8a87", "#3f7d4e", "#6b6f2a", "#b8641e", "#c2852b", "#a64b6b", "#7a5ba6", "#4f5d75"]);
// The drawn avatars the direction may give an agent: the cockpit draws them
// (src/frontend/avatars.js); without one the agent wears the face of its job.
// « initiales » keeps its letters.
export const AGENT_AVATARS = Object.freeze(["p01", "p02", "p03", "p04", "p05", "p06", "p07", "p08", "p09", "p10", "p11", "p12", "r01", "r02"]);
export const AGENT_INITIALS = "initiales";
const AGENT_NAME = /^[\p{L}\p{N}][\p{L}\p{N} .'’-]*$/u;

export const HELD_STATUSES = Object.freeze({ en_attente: "en attente de validation", executee: "validée et exécutée", en_cours: "validée, en cours d'exécution", refusee: "refusée", echouee: "validée, exécution en échec" });

export class AgentConfigError extends Error {
  constructor(message, code) {
    super(message);
    this.name = "AgentConfigError";
    this.code = code;
  }
}

const EMPTY = Object.freeze({ agents: {}, documents: [], memory: [], held: [] });

export function createMemoryAgentConfig({ clock = () => new Date(), agents = [], templateId = DEFAULT_TEMPLATE_ID, plan = null } = {}) {
  const texts = new Map();
  const vectors = new Map();
  return createAgentConfig({
    book: createMemoryJsonBook(EMPTY),
    texts: { read: async (id) => texts.get(id) ?? "", write: async (id, text) => void texts.set(id, text) },
    vectors: { read: async (id) => vectors.get(id) ?? null, write: async (id, value) => void vectors.set(id, value) },
    clock,
    agents,
    templateId,
    plan
  });
}

export function createFileAgentConfig({ path = DEFAULT_AGENT_CONFIG_PATH, dir = DEFAULT_AGENT_DOCUMENTS_DIR, clock = () => new Date(), agents = [], templateId = DEFAULT_TEMPLATE_ID, plan = null } = {}) {
  const file = (id) => join(dir, `${id.replace(/[^\w-]/g, "")}.txt`);
  const vectorFile = (id) => join(dir, `${id.replace(/[^\w-]/g, "")}.vectors.json`);
  return createAgentConfig({
    book: createFileJsonBook(path, EMPTY),
    texts: {
      async read(id) {
        try {
          return await readFile(file(id), "utf8");
        } catch (error) {
          if (error.code === "ENOENT") return "";
          throw error;
        }
      },
      async write(id, text) {
        await mkdir(dir, { recursive: true });
        await writeFile(`${file(id)}.tmp`, text);
        await rename(`${file(id)}.tmp`, file(id));
      }
    },
    vectors: {
      async read(id) {
        try {
          return JSON.parse(await readFile(vectorFile(id), "utf8"));
        } catch {
          return null;
        }
      },
      async write(id, value) {
        await mkdir(dir, { recursive: true });
        await writeFile(`${vectorFile(id)}.tmp`, JSON.stringify(value));
        await rename(`${vectorFile(id)}.tmp`, vectorFile(id));
      }
    },
    clock,
    agents,
    templateId,
    plan
  });
}

function createAgentConfig({ book, texts, vectors = null, clock, agents, templateId = DEFAULT_TEMPLATE_ID, plan = null }) {
  // The search by meaning, once the server gives an embedder; its failures
  // are told to onSemanticError and the search by words answers alone.
  let embedder = null;
  let onSemanticError = () => {};
  const known = (agent) => {
    if (agents.length > 0 && !agents.includes(agent)) {
      throw new AgentConfigError(`Agent inconnu : ${agent}.`, "AGENT_CONFIG_UNKNOWN_AGENT");
    }
  };

  // The company's team (section 10-E): its template's agents its plan opens,
  // until the direction turns one on or off. Kept once changed; an agent a
  // later plan no longer opens is left out of the team it reads.
  const teamOf = (state) => {
    const stored = Array.isArray(state.team?.active) ? state.team.active : defaultTeam(templateId, plan);
    const allowed = allowedAgents(templateId, plan);
    return stored.filter((agent) => allowed.includes(agent) && (agents.length === 0 || agents.includes(agent)));
  };

  return Object.freeze({
    templateId,
    plan,

    async team() {
      return teamOf(await book.load());
    },

    async isActive(agent) {
      return teamOf(await book.load()).includes(agent);
    },

    // Turns one agent on or off, within what the template and the plan allow.
    async setActive(agent, on, { by = "direction" } = {}) {
      known(agent);
      return book.change((state) => {
        let next;
        try {
          next = changeTeam(teamOf(state), agent, on === true, { templateId, plan });
        } catch (error) {
          if (error instanceof TeamTemplateError) {
            throw new AgentConfigError(error.message, error.code);
          }
          throw error;
        }
        state.team = { active: next, updatedAt: clock().toISOString(), updatedBy: by };
        return [...next];
      });
    },

    // An agent's settings: its instructions and the tools it may not use.
    async settings(agent) {
      const state = await book.load();
      return settingsOf(state, agent);
    },

    // The agents the direction named or coloured, by id: what the cockpit shows
    // in place of the job's name and colour.
    async personas() {
      const state = await book.load();
      const personas = {};
      for (const id of Object.keys(state.agents)) {
        const { name, color, avatar } = settingsOf(state, id);
        if (name || color || avatar) {
          personas[id] = { name, color, avatar };
        }
      }
      if (state.director?.avatar) {
        personas.director = { name: "", color: "", avatar: state.director.avatar };
      }
      return personas;
    },

    // Le Gérant's own face (Hiba's brief of 17/12/2026), chosen when the company
    // starts: he leads the team and is not one of its agents, so only his
    // avatar is kept, apart from theirs. An empty one gives him his own back.
    async saveDirectorFace(avatar, { by = "direction" } = {}) {
      const chosen = typeof avatar === "string" ? avatar : "";
      if (chosen !== "" && chosen !== AGENT_INITIALS && !AGENT_AVATARS.includes(chosen)) {
        throw new AgentConfigError("Visage du Gérant : l'un de ceux proposés.", "AGENT_CONFIG_AVATAR_UNKNOWN");
      }
      return book.change((state) => {
        state.director = { avatar: chosen, updatedAt: clock().toISOString(), updatedBy: by };
        return { avatar: chosen };
      });
    },

    // The direction's general stop (cahier des charges WhatsApp, section 12:
    // « bouton d'arrêt des automatisations »). While it is on, nothing leaves
    // on its own (rules, reminders, reports, posts) and every action of the
    // agents waits for the direction's validation; it holds until lifted.
    async stopState() {
      const stop = (await book.load()).stop;
      return { stopped: stop?.stopped === true, at: stop?.at ?? null, by: stop?.by ?? null };
    },

    async setStopped(stopped, { by = "direction" } = {}) {
      return book.change((state) => {
        state.stop = { stopped: stopped === true, at: clock().toISOString(), by };
        return { ...state.stop };
      });
    },

    // What Le Gérant is told of the names: the direction may ask for an agent
    // by the name it gave it.
    async namesNote(labels = {}) {
      const named = Object.entries(await this.personas()).filter(([, persona]) => persona.name);
      return named.length > 0
        ? `Noms donnés par la direction à ses agents : ${named.map(([id, persona]) => `« ${persona.name} » est ${id}${labels[id] ? ` (${labels[id]})` : ""}`).join(" ; ")}. Quand elle demande l'un d'eux par ce nom, c'est cet agent ; tu peux le nommer ainsi dans tes réponses.`
        : "";
    },

    // A tool is allowed, held for validation, or forbidden: forbidden wins.
    async save(agent, { instructions, forbiddenTools, heldTools, heldThresholds, tone, name, color, avatar, by = "direction" }) {
      known(agent);
      // An empty name or colour gives the agent back its own.
      const called = typeof name === "string" ? name.replace(/\s+/g, " ").trim() : undefined;
      if (called !== undefined && called !== "" && (called.length > MAX_AGENT_NAME_CHARS || !AGENT_NAME.test(called))) {
        throw new AgentConfigError(`Nom de l'agent : ${MAX_AGENT_NAME_CHARS} caractères au plus, des lettres, des chiffres, des espaces ou des tirets.`, "AGENT_CONFIG_NAME_INVALID");
      }
      if (avatar !== undefined && avatar !== "" && avatar !== AGENT_INITIALS && !AGENT_AVATARS.includes(avatar)) {
        throw new AgentConfigError("Avatar de l'agent : l'un de ceux proposés, ou ses initiales.", "AGENT_CONFIG_AVATAR_UNKNOWN");
      }
      if (color !== undefined && color !== "" && !AGENT_COLORS.includes(color)) {
        throw new AgentConfigError("Couleur de l'agent : l'une de celles proposées, ou aucune.", "AGENT_CONFIG_COLOR_UNKNOWN");
      }
      const consignes = typeof instructions === "string" ? instructions.trim() : undefined;
      if (consignes !== undefined && consignes.length > MAX_INSTRUCTIONS_CHARS) {
        throw new AgentConfigError(`Les consignes dépassent ${MAX_INSTRUCTIONS_CHARS} caractères.`, "AGENT_CONFIG_TOO_LONG");
      }
      if (tone !== undefined && tone !== "" && !Object.hasOwn(AGENT_TONES, tone)) {
        throw new AgentConfigError(`Ton : ${Object.keys(AGENT_TONES).join(", ")}, ou aucun.`, "AGENT_CONFIG_TONE_UNKNOWN");
      }
      const names = (list) => [...new Set(list.map(String).filter(Boolean))].sort();
      return book.change((state) => {
        const current = settingsOf(state, agent);
        const forbidden = Array.isArray(forbiddenTools) ? names(forbiddenTools) : current.forbiddenTools;
        const held = (Array.isArray(heldTools) ? names(heldTools) : current.heldTools).filter((name) => !forbidden.includes(name));
        // Up to which amount a held tool runs alone: a number of 0 or more,
        // only for a tool still held; empty, always validated.
        const thresholds = {};
        const given = heldThresholds && typeof heldThresholds === "object" ? heldThresholds : current.heldThresholds;
        for (const [name, value] of Object.entries(given ?? {})) {
          if (!held.includes(name) || value === null || value === "" || value === undefined) {
            continue;
          }
          const amount = Number(value);
          if (!Number.isFinite(amount) || amount < 0) {
            throw new AgentConfigError(`Seuil de « ${name} » : un montant de 0 ou plus, ou vide.`, "AGENT_CONFIG_THRESHOLD_INVALID");
          }
          thresholds[name] = Math.round(amount * 100) / 100;
        }
        const next = {
          ...(state.agents[agent] ?? {}),
          instructions: consignes ?? current.instructions,
          forbiddenTools: forbidden,
          heldTools: held,
          heldThresholds: thresholds,
          tone: tone ?? current.tone,
          name: called ?? current.name,
          color: color ?? current.color,
          avatar: avatar ?? current.avatar,
          updatedAt: clock().toISOString(),
          updatedBy: by
        };
        state.agents[agent] = next;
        return settingsOf(state, agent);
      });
    },

    // --- Actions held for the direction's validation -------------------------
    // An agent called a tool the direction wants to validate: the call is kept
    // with its arguments and runs only once the direction says yes.
    async holdAction(agent, { tool, args = {}, mission = "", by = agent }) {
      if (agent !== "director") {
        known(agent);
      }
      return book.change((state) => {
        const held = (state.held ??= []);
        const action = { id: randomUUID(), number: held.reduce((max, entry) => Math.max(max, entry.number), 0) + 1, agent, tool: String(tool), args, mission: String(mission ?? "").slice(0, 400), status: "en_attente", by: String(by), at: clock().toISOString() };
        held.push(action);
        if (held.length > MAX_HELD) {
          const settled = held.findIndex((entry) => entry.status !== "en_attente");
          if (settled >= 0) {
            held.splice(settled, 1);
          }
        }
        return Object.freeze({ ...action });
      });
    },

    async heldActions({ status = null, agent = null } = {}) {
      return ((await book.load()).held ?? []).filter((entry) => (!status || entry.status === status) && (!agent || entry.agent === agent)).slice().reverse();
    },

    async heldAction(number) {
      const action = ((await book.load()).held ?? []).find((entry) => String(entry.number) === String(number));
      if (!action) {
        throw new AgentConfigError(`Aucune action n° ${number} en attente de validation.`, "AGENT_HELD_NOT_FOUND");
      }
      return action;
    },

    // « Valider » takes the action before running it: only one taker.
    async claimHeld(number, { by = "direction" } = {}) {
      return book.change((state) => {
        const action = (state.held ?? []).find((entry) => String(entry.number) === String(number));
        if (!action) {
          throw new AgentConfigError(`Aucune action n° ${number} en attente de validation.`, "AGENT_HELD_NOT_FOUND");
        }
        if (action.status !== "en_attente") {
          throw new AgentConfigError(`L'action n° ${action.number} est déjà ${HELD_STATUSES[action.status]}.`, "AGENT_HELD_DECIDED");
        }
        Object.assign(action, { status: "en_cours", decidedBy: by, decidedAt: clock().toISOString() });
        return Object.freeze({ ...action });
      });
    },

    // « Modifier »: the values of the action changed before it runs, each one
    // of the same kind as the agent gave it (a text stays a text, an amount an
    // amount); what the agent first asked is kept beside them.
    async editHeld(number, values = {}, { by = "direction" } = {}) {
      return book.change((state) => {
        const action = (state.held ?? []).find((entry) => String(entry.number) === String(number));
        if (!action) {
          throw new AgentConfigError(`Aucune action n° ${number} en attente de validation.`, "AGENT_HELD_NOT_FOUND");
        }
        if (action.status !== "en_attente") {
          throw new AgentConfigError(`L'action n° ${action.number} est déjà ${HELD_STATUSES[action.status]}.`, "AGENT_HELD_DECIDED");
        }
        const next = { ...(action.args ?? {}) };
        const changed = [];
        for (const [key, raw] of Object.entries(values && typeof values === "object" ? values : {})) {
          const before = next[key];
          if (!Object.hasOwn(next, key) || (before !== null && typeof before === "object")) {
            continue;
          }
          let value = raw;
          if (typeof before === "number") {
            value = Number(String(raw).replace(/\s/g, "").replace(",", "."));
            if (!Number.isFinite(value)) {
              throw new AgentConfigError(`« ${key.replace(/_/g, " ")} » : un nombre est attendu.`, "AGENT_HELD_VALUE");
            }
          } else if (typeof before === "boolean") {
            value = raw === true || raw === "true" || raw === "oui";
          } else {
            value = String(raw ?? "").trim().slice(0, 2000);
          }
          if (value !== before) {
            next[key] = value;
            changed.push(key.replace(/_/g, " "));
          }
        }
        if (changed.length > 0) {
          action.original ??= structuredClone(action.args ?? {});
          Object.assign(action, { args: next, edited: true, editedBy: by, editedAt: clock().toISOString() });
        }
        return Object.freeze({ ...action });
      });
    },

    // « Reporter »: the action waits, out of the count until its day.
    async postponeHeld(number, { until, by = "direction" } = {}) {
      return book.change((state) => {
        const action = (state.held ?? []).find((entry) => String(entry.number) === String(number));
        if (!action) {
          throw new AgentConfigError(`Aucune action n° ${number} en attente de validation.`, "AGENT_HELD_NOT_FOUND");
        }
        if (action.status !== "en_attente") {
          throw new AgentConfigError(`L'action n° ${action.number} est déjà ${HELD_STATUSES[action.status]}.`, "AGENT_HELD_DECIDED");
        }
        Object.assign(action, { until, postponedBy: by });
        return Object.freeze({ ...action });
      });
    },

    // The direction's decision, with what running it gave.
    async settleHeld(number, { status, result = null, reason = "", by = "direction" }) {
      if (!["executee", "refusee", "echouee"].includes(status)) {
        throw new AgentConfigError("Décision : exécutée, refusée ou en échec.", "AGENT_HELD_STATUS_UNKNOWN");
      }
      return book.change((state) => {
        const action = (state.held ?? []).find((entry) => String(entry.number) === String(number));
        if (!action) {
          throw new AgentConfigError(`Aucune action n° ${number} en attente de validation.`, "AGENT_HELD_NOT_FOUND");
        }
        if (action.status !== "en_attente" && !(action.status === "en_cours" && status !== "refusee")) {
          throw new AgentConfigError(`L'action n° ${action.number} est déjà ${HELD_STATUSES[action.status]}.`, "AGENT_HELD_DECIDED");
        }
        Object.assign(action, { status, result, reason: String(reason ?? "").slice(0, 400), decidedBy: by, decidedAt: clock().toISOString() });
        return Object.freeze({ ...action });
      });
    },

    // --- Response tests -------------------------------------------------------
    // A question the direction asks the agent, with the words its answer must
    // contain and those it must not. Run on demand, in test mode: nothing the
    // agent would write is written.
    async addTest(agent, { question, expected = [], forbidden = [], by = "direction" }) {
      known(agent);
      const ask = typeof question === "string" ? question.trim().slice(0, 600) : "";
      const words = (list) => (Array.isArray(list) ? list : String(list ?? "").split(/[;\n]/)).map((entry) => String(entry).trim().slice(0, 80)).filter(Boolean).slice(0, 10);
      if (!ask) {
        throw new AgentConfigError("Écrire la question du test.", "AGENT_TEST_QUESTION_MISSING");
      }
      if (words(expected).length + words(forbidden).length === 0) {
        throw new AgentConfigError("Dire au moins un mot attendu ou interdit dans la réponse.", "AGENT_TEST_CHECK_MISSING");
      }
      return book.change((state) => {
        const settings = (state.agents[agent] ??= {});
        const tests = (settings.tests ??= []);
        if (tests.length >= MAX_TESTS) {
          throw new AgentConfigError(`${MAX_TESTS} tests au plus par agent.`, "AGENT_TEST_TOO_MANY");
        }
        const entry = { id: randomUUID(), question: ask, expected: words(expected), forbidden: words(forbidden), by, at: clock().toISOString(), lastRun: null };
        tests.push(entry);
        return Object.freeze({ ...entry });
      });
    },

    async removeTest(agent, id) {
      known(agent);
      return book.change((state) => {
        const tests = state.agents[agent]?.tests ?? [];
        const index = tests.findIndex((entry) => entry.id === id);
        if (index < 0) {
          throw new AgentConfigError("Test introuvable.", "AGENT_TEST_NOT_FOUND");
        }
        tests.splice(index, 1);
        return { removed: id };
      });
    },

    async recordTestRun(agent, id, run) {
      return book.change((state) => {
        const test = (state.agents[agent]?.tests ?? []).find((entry) => entry.id === id);
        if (test) {
          test.lastRun = { at: clock().toISOString(), ...run };
        }
        return test ? Object.freeze({ ...test }) : null;
      });
    },

    // Imports a reference document read into text. A current document of the
    // same title becomes the previous version, retired.
    async addDocument(agent, { title, fileName = "", kind = "texte", text, validFrom = null, by = "direction" }) {
      known(agent);
      const name = typeof title === "string" ? title.trim().slice(0, 160) : "";
      const body = typeof text === "string" ? text.trim() : "";
      if (!name) {
        throw new AgentConfigError("Donnez un titre au document.", "AGENT_DOCUMENT_TITLE_MISSING");
      }
      if (!body) {
        throw new AgentConfigError("Le document ne contient aucun texte lisible.", "AGENT_DOCUMENT_EMPTY");
      }
      if (validFrom !== null && !/^\d{4}-\d{2}-\d{2}$/.test(validFrom)) {
        throw new AgentConfigError("Date de validité illisible (AAAA-MM-JJ).", "AGENT_DOCUMENT_DATE_INVALID");
      }
      const clipped = body.length > MAX_DOCUMENT_CHARS ? body.slice(0, MAX_DOCUMENT_CHARS) : body;
      const id = randomUUID();
      await texts.write(id, clipped);
      return book.change((state) => {
        const previous = state.documents.filter((entry) => entry.agent === agent && sameTitle(entry.title, name));
        const current = previous.find((entry) => entry.status === "en_vigueur");
        const at = clock().toISOString();
        const sha = createHash("sha256").update(clipped).digest("hex");
        if (current && current.sha256 === sha) {
          throw new AgentConfigError(`« ${name} » est déjà importé à l'identique (version ${current.version}).`, "AGENT_DOCUMENT_DUPLICATE");
        }
        const document = {
          id,
          agent,
          title: name,
          fileName: String(fileName).slice(0, 160),
          kind,
          version: previous.reduce((max, entry) => Math.max(max, entry.version), 0) + 1,
          status: "en_vigueur",
          validFrom,
          replaces: current?.id ?? null,
          chars: clipped.length,
          truncated: body.length > clipped.length,
          sha256: sha,
          importedAt: at,
          importedBy: by
        };
        if (current) {
          current.status = "perime";
          current.retiredAt = at;
          current.replacedBy = id;
        }
        state.documents.push(document);
        return { ...document };
      });
    },

    async setDocumentStatus(agent, id, status, { by = "direction" } = {}) {
      if (!DOCUMENT_STATUSES.includes(status)) {
        throw new AgentConfigError(`Statut inconnu : ${status}.`, "AGENT_DOCUMENT_STATUS_UNKNOWN");
      }
      return book.change((state) => {
        const document = state.documents.find((entry) => entry.id === id && entry.agent === agent);
        if (!document) {
          throw new AgentConfigError("Document introuvable.", "AGENT_DOCUMENT_NOT_FOUND");
        }
        if (status === "en_vigueur") {
          // Two current versions of one document would contradict each other.
          for (const other of state.documents) {
            if (other !== document && other.agent === agent && sameTitle(other.title, document.title) && other.status === "en_vigueur") {
              other.status = "perime";
              other.retiredAt = clock().toISOString();
            }
          }
        }
        document.status = status;
        document[status === "perime" ? "retiredAt" : "restoredAt"] = clock().toISOString();
        document.statusBy = by;
        return { ...document };
      });
    },

    async documents(agent = null) {
      return (await book.load()).documents.filter((entry) => !agent || entry.agent === agent);
    },

    async documentText(id) {
      return texts.read(id);
    },

    // The passages of an agent's documents that best answer a search, with
    // their source. Current versions only, unless history is asked for.
    async search(agent, query, { includeRetired = false, limit = 5 } = {}) {
      const documents = (await book.load()).documents.filter((entry) => entry.agent === agent && (includeRetired || entry.status === "en_vigueur"));
      const semantic = Boolean(embedder && vectors) && String(query ?? "").trim().length >= 3;
      if ((queryTerms(query).length === 0 && !semantic) || documents.length === 0) {
        return [];
      }
      const candidates = [];
      const byDocument = [];
      for (const document of documents) {
        const passages = passagesOf(await texts.read(document.id));
        byDocument.push({ document, passages });
        for (const passage of passages) {
          candidates.push({ document, title: document.title, passage });
        }
      }
      const byWords = rankPassages(query, candidates, { limit: candidates.length });
      let found = byWords.slice(0, limit);
      if (semantic) {
        try {
          const passageVectorsAll = [];
          for (const { document, passages } of byDocument) {
            passageVectorsAll.push(...await passageVectors({ embedder, store: vectors, documentId: document.id, passages }));
          }
          const [queryVector] = await embedder.embed([String(query).trim()]);
          const byMeaning = rankByMeaning(queryVector, candidates, passageVectorsAll).slice(0, 20);
          found = fuseRankings([byWords.slice(0, 20), byMeaning], { limit, key: (candidate) => `${candidate.document.id}\u0000${candidate.passage}` });
        } catch (error) {
          onSemanticError(error);
        }
      }
      return found.map(({ document, passage }) => ({ document: { ...document }, passage }));
    },

    // The server gives the embedder (OpenAI, the agents' key) once it has it.
    useEmbedder(given, { onError = () => {} } = {}) {
      embedder = given ?? null;
      onSemanticError = onError;
    },

    // A note the agent keeps for its next missions; the oldest go first.
    async remember(agent, note, { by = agent } = {}) {
      known(agent);
      const text = typeof note === "string" ? note.trim() : "";
      if (!text) {
        throw new AgentConfigError("La note est vide.", "AGENT_MEMORY_EMPTY");
      }
      if (text.length > MAX_NOTE_CHARS) {
        throw new AgentConfigError(`Une note tient en ${MAX_NOTE_CHARS} caractères.`, "AGENT_MEMORY_TOO_LONG");
      }
      return book.change((state) => {
        const entry = { id: randomUUID(), agent, text, at: clock().toISOString(), by };
        state.memory.push(entry);
        const mine = state.memory.filter((line) => line.agent === agent);
        if (mine.length > MAX_MEMORY_NOTES) {
          const drop = new Set(mine.slice(0, mine.length - MAX_MEMORY_NOTES).map((line) => line.id));
          state.memory = state.memory.filter((line) => !drop.has(line.id));
        }
        return entry;
      });
    },

    async forget(agent, id) {
      return book.change((state) => {
        const before = state.memory.length;
        state.memory = state.memory.filter((line) => !(line.id === id && line.agent === agent));
        if (state.memory.length === before) {
          throw new AgentConfigError("Note introuvable.", "AGENT_MEMORY_NOT_FOUND");
        }
        return true;
      });
    },

    async memory(agent) {
      return (await book.load()).memory.filter((line) => line.agent === agent);
    },

    // What the agent is told before a mission: the direction's instructions,
    // the documents it can search, and its notes.
    async briefing(agent) {
      const state = await book.load();
      const { instructions, tone, heldTools, name } = settingsOf(state, agent);
      const current = state.documents.filter((entry) => entry.agent === agent && entry.status === "en_vigueur");
      const notes = state.memory.filter((line) => line.agent === agent).slice(-15);
      return [
        name ? `Dans cette entreprise, la direction t'appelle « ${name} » : tu peux te présenter sous ce nom. Tu restes un agent IA, jamais une personne ni un salarié : si l'on te demande qui tu es, dis-le.` : "",
        tone ? `${AGENT_TONES[tone].rule}` : "",
        heldTools.length > 0 ? `Ces outils passent par la validation de la direction : ${heldTools.join(", ")}. Quand tu les appelles, l'action est gardée en attente et ne s'exécute qu'après son accord : dis-le dans ta réponse, sans la présenter comme faite.` : "",
        instructions ? `Consignes de la direction pour ton métier (elles priment sur tes habitudes, jamais sur les règles de sécurité et de validation) :\n${instructions}` : "",
        current.length > 0
          ? `Tes documents de référence en vigueur (cherche dedans avec documents_reference avant de répondre sur un prix, une procédure, une caractéristique) : ${current.map((entry) => `« ${entry.title} » v${entry.version}${entry.validFrom ? ` en vigueur depuis le ${entry.validFrom}` : ""}`).join(" ; ")}. Cite la source (titre et version) de ce que tu en tires. Si deux documents en vigueur se contredisent, ou un document et tes autres données, ne choisis pas : dis-le et demande à la direction lequel fait foi.`
          : "",
        notes.length > 0 ? ["Tes notes de travail (mémoire), de la plus ancienne à la plus récente :", ...notes.map((line) => `- ${line.at.slice(0, 10)} : ${line.text}`)].join("\n") : ""
      ].filter(Boolean);
    }
  });
}

function settingsOf(state, agent) {
  const saved = state.agents[agent] ?? {};
  // Never saved: the defaults of a new company (DEFAULT_HELD_TOOLS), none for
  // H-KIDS.
  const heldTools = saved.heldTools ?? (defaultHeldTools());
  return { instructions: saved.instructions ?? "", forbiddenTools: saved.forbiddenTools ?? [], heldTools, heldThresholds: saved.heldThresholds ?? {}, tone: saved.tone ?? "", name: saved.name ?? "", color: saved.color ?? "", avatar: saved.avatar ?? "", tests: saved.tests ?? [], updatedAt: saved.updatedAt ?? null, updatedBy: saved.updatedBy ?? null };
}

// A test answer checked against its words, without accents or case: every
// expected word must be there, no forbidden one.
export function checkAnswer(answer, { expected = [], forbidden = [] }) {
  const said = fold(answer).replace(/\s+/g, " ");
  const has = (word) => said.includes(fold(word).replace(/\s+/g, " ").trim());
  const missing = expected.filter((word) => !has(word));
  const found = forbidden.filter((word) => has(word));
  return { passed: missing.length === 0 && found.length === 0, missing, found };
}

function sameTitle(left, right) {
  return fold(left).replace(/\s+/g, " ").trim() === fold(right).replace(/\s+/g, " ").trim();
}

function fold(value) {
  return String(value ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

// Paragraphs gathered into passages of about PASSAGE_CHARS; a longer paragraph
// (a sheet's rows on one block) is cut on line ends.
function passagesOf(text) {
  const lines = String(text).split(/\n/);
  const passages = [];
  let current = "";
  for (const line of lines) {
    if (current.length + line.length + 1 > PASSAGE_CHARS && current) {
      passages.push(current);
      current = "";
    }
    current += `${current ? "\n" : ""}${line.slice(0, PASSAGE_CHARS)}`;
  }
  if (current.trim()) {
    passages.push(current);
  }
  return passages;
}
