import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { DATA_DIR, createFileJsonBook, createMemoryJsonBook } from "./json-book.js";
import { normalizeWhatsAppNumber } from "./whatsapp.js";

// The levels of autonomy (cahier des charges WhatsApp, section 6):
//
// 1 — Assistant: the agents analyse and prepare; nothing external leaves
//     without a person's validation. The default.
// 2 — Semi-autonomous: the internal reminders, the requests for progress and
//     for proofs to the team, and the clients' follow-ups the direction
//     authorised in advance (client-follow-ups.js) leave alone.
// 3 — Supervised autonomy: besides, a message an agent prepared leaves alone
//     when an authorisation of the direction covers it: its service (agent),
//     its kind, its recipients, an amount at most, so many a day, between
//     hours, until a date (90 days at most).
//
// Never alone, whatever the level: a commitment to a supplier, a message of
// another kind, a contract, a legal or a sensitive HR matter (words below),
// or an amount above the authorisation's. An authorisation is revoked at
// once; the general stop holds everything. The direction's words are
// journaled.

export const DEFAULT_AUTONOMY_PATH = join(DATA_DIR, "autonomie.json");
export const AUTONOMY_LEVELS = Object.freeze({
  1: Object.freeze({ label: "Assistant", detail: "Les agents analysent et préparent ; rien ne part à l'extérieur sans validation." }),
  2: Object.freeze({ label: "Semi-autonome", detail: "Rappels internes, demandes d'avancement et de preuves à l'équipe, relances de clients autorisées à l'avance." }),
  3: Object.freeze({ label: "Autonomie encadrée", detail: "En plus, les messages couverts par une autorisation (service, type, destinataires, montant, nombre par jour, horaires, durée)." })
});
// The kinds an authorisation may cover (whatsapp.js MESSAGE_KINDS):
// « commande_fournisseur » engages the company, « autre » says nothing of
// what it is: both always wait.
export const AUTHORISABLE_KINDS = Object.freeze({
  relance_devis: "Relance d'un devis",
  relance_paiement: "Relance d'un paiement",
  retard: "Information de retard",
  sav: "Service après-vente",
  tache_equipe: "Tâche à l'équipe"
});
// The channels an authorisation covers; one given before e-mail existed
// covers WhatsApp only.
export const AUTONOMY_CHANNELS = Object.freeze({ whatsapp: "WhatsApp", email: "E-mail" });
const channelsOf = (entry) => (Array.isArray(entry.channels) && entry.channels.length > 0 ? entry.channels : ["whatsapp"]);
export const RECIPIENT_SCOPES = Object.freeze({ clients: "Les clients", equipe: "L'équipe", numeros: "Des numéros choisis" });
const MAX_DAYS = 90;
const MAX_PER_DAY = 50;
// Words that hold a message whatever the authorisation: contracts, legal
// matters, the team's sensitive HR, money engaged.
const SENSITIVE = /\b(contrat|avenant|résili|resili|avocat|tribunal|huissier|mise en demeure|contentieux|licenci|sanction|avertissement disciplinaire|salaire|prime|rupture|démission|demission|engag(e|ement) ferme|acompte versé|virement effectué|remboursement de)/i;
const AMOUNT = /(\d[\d\s.,]*)\s*(?:dh|mad|dirhams?)\b/gi;

export class AutonomyError extends Error {
  constructor(message, code) {
    super(message);
    this.name = "AutonomyError";
    this.code = code;
  }
}

const EMPTY = Object.freeze({ level: null, team: { progress: true, proofs: true }, authorisations: [], journal: [] });

export function createMemoryAutonomyBook({ clock = () => new Date() } = {}) {
  return autonomyBook(createMemoryJsonBook(EMPTY), clock);
}

export function createFileAutonomyBook({ path = DEFAULT_AUTONOMY_PATH, clock = () => new Date() } = {}) {
  return autonomyBook(createFileJsonBook(path, EMPTY), clock);
}

const day = (date) => date.toISOString().slice(0, 10);
const text = (value, max) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");
const fail = (message, code) => {
  throw new AutonomyError(message, code);
};

// The amounts a message names, in dirhams.
export function amountsIn(message) {
  return [...String(message ?? "").matchAll(AMOUNT)].map((match) => Number(match[1].replace(/\s/g, "").replace(/\.(?=\d{3}\b)/g, "").replace(",", "."))).filter(Number.isFinite);
}

// Why a message must wait for a person, or null when its words allow it.
export function sensitiveReason(message) {
  const found = SENSITIVE.exec(String(message ?? ""));
  return found ? `il parle de « ${found[0]} » : un engagement, un contrat, une affaire juridique ou RH attend toujours votre validation` : null;
}

function autonomyBook(book, clock) {
  const journal = (state, by, words) => {
    state.journal.push({ at: clock().toISOString(), by, text: words });
    state.journal = state.journal.slice(-200);
  };
  const active = (entry, today) => !entry.revokedAt && entry.until >= today;

  return Object.freeze({
    // levelIfUnset: the level read when the direction never chose one (a
    // company with a follow-up authorised in advance is at 2 already).
    async state({ levelIfUnset = 1 } = {}) {
      const state = await book.load();
      const today = day(clock());
      return Object.freeze({
        level: state.level ?? levelIfUnset,
        chosen: state.level !== null && state.level !== undefined,
        team: Object.freeze({ ...EMPTY.team, ...state.team }),
        authorisations: Object.freeze((state.authorisations ?? []).map((entry) => Object.freeze({ ...entry, channels: channelsOf(entry), active: active(entry, today) }))),
        journal: Object.freeze((state.journal ?? []).slice(-30).reverse())
      });
    },

    async setLevel(level, { by = "direction", team = null } = {}) {
      const chosen = Number(level);
      if (![1, 2, 3].includes(chosen)) {
        fail("Niveau d'autonomie : 1, 2 ou 3.", "AUTONOMY_LEVEL_INVALID");
      }
      return book.change((state) => {
        const before = state.level;
        state.level = chosen;
        if (team) {
          state.team = { progress: team.progress !== false, proofs: team.proofs !== false };
        }
        journal(state, by, `Niveau d'autonomie ${before ? `${before} → ` : ""}${chosen} (${AUTONOMY_LEVELS[chosen].label})${team ? ` ; demandes d'avancement ${state.team.progress ? "oui" : "non"}, demandes de preuves ${state.team.proofs ? "oui" : "non"}` : ""}.`);
        return chosen;
      });
    },

    // An authorisation of level 3, checked: a service, kinds, recipients,
    // so many a day, hours, a date at most 90 days ahead, an amount at most.
    async authorise(input = {}, { by = "direction", agents = [] } = {}) {
      const agent = text(input.agent, 40);
      if (!agents.includes(agent)) {
        fail("Choisissez le service (l'agent) autorisé.", "AUTONOMY_AGENT_UNKNOWN");
      }
      const kinds = [...new Set(Array.isArray(input.kinds) ? input.kinds : [])].filter((kind) => AUTHORISABLE_KINDS[kind]);
      if (kinds.length === 0) {
        fail(`Choisissez au moins un type de message : ${Object.values(AUTHORISABLE_KINDS).join(", ")}.`, "AUTONOMY_KINDS_EMPTY");
      }
      const channels = input.channels === undefined ? ["whatsapp"] : [...new Set(Array.isArray(input.channels) ? input.channels : [])].filter((channel) => AUTONOMY_CHANNELS[channel]);
      if (channels.length === 0) {
        fail("Choisissez au moins un canal : WhatsApp ou e-mail.", "AUTONOMY_CHANNELS_EMPTY");
      }
      const scope = RECIPIENT_SCOPES[input.recipients] ? input.recipients : null;
      if (!scope) {
        fail("Destinataires : les clients, l'équipe, ou des numéros choisis.", "AUTONOMY_RECIPIENTS_INVALID");
      }
      const numbers = scope === "numeros" ? [...new Set((Array.isArray(input.numbers) ? input.numbers : String(input.numbers ?? "").split(/[,;\n]/)).map((number) => normalizeWhatsAppNumber(number)).filter(Boolean))] : [];
      if (scope === "numeros" && !channels.includes("whatsapp")) {
        fail("Des numéros choisis ne se joignent que sur WhatsApp : cochez WhatsApp, ou choisissez les clients ou l'équipe.", "AUTONOMY_NUMBERS_CHANNEL");
      }
      if (scope === "numeros" && numbers.length === 0) {
        fail("Donnez au moins un numéro (06…, 07… ou 212…).", "AUTONOMY_NUMBERS_EMPTY");
      }
      const perDay = Number(input.perDay);
      if (!Number.isInteger(perDay) || perDay < 1 || perDay > MAX_PER_DAY) {
        fail(`Nombre par jour : un entier de 1 à ${MAX_PER_DAY}.`, "AUTONOMY_PER_DAY_INVALID");
      }
      const from = Number(input.fromHour ?? 9);
      const to = Number(input.toHour ?? 18);
      if (!Number.isInteger(from) || !Number.isInteger(to) || from < 7 || to > 21 || from >= to) {
        fail("Horaires : de 7 h à 21 h, l'heure de début avant celle de fin.", "AUTONOMY_HOURS_INVALID");
      }
      const today = day(clock());
      const until = /^\d{4}-\d{2}-\d{2}$/.test(String(input.until ?? "")) ? input.until : /^(\d{2})\/(\d{2})\/(\d{4})$/.test(String(input.until ?? "")) ? input.until.split("/").reverse().join("-") : "";
      const limit = day(new Date(clock().getTime() + MAX_DAYS * 86_400_000));
      if (!until || until < today || until > limit) {
        fail(`Jusqu'au : une date d'aujourd'hui à ${MAX_DAYS} jours au plus.`, "AUTONOMY_UNTIL_INVALID");
      }
      const maxAmount = input.maxAmount === "" || input.maxAmount === null || input.maxAmount === undefined ? 0 : Number(String(input.maxAmount).replace(",", "."));
      if (!Number.isFinite(maxAmount) || maxAmount < 0) {
        fail("Montant au plus : un nombre de dirhams (0 : aucun montant dans le message).", "AUTONOMY_AMOUNT_INVALID");
      }
      return book.change((state) => {
        const number = (state.authorisations ?? []).reduce((max, entry) => Math.max(max, entry.number), 0) + 1;
        const entry = { id: randomUUID(), number, agent, channels, kinds, recipients: scope, numbers, perDay, fromHour: from, toHour: to, until, maxAmount, createdAt: clock().toISOString(), createdBy: by, revokedAt: null, sent: {} };
        state.authorisations ??= [];
        state.authorisations.push(entry);
        journal(state, by, `Autorisation n° ${number} : ${agent}, ${channels.map((channel) => AUTONOMY_CHANNELS[channel]).join(" et ")}, ${kinds.map((kind) => AUTHORISABLE_KINDS[kind]).join(", ")}, ${RECIPIENT_SCOPES[scope].toLowerCase()}${numbers.length ? ` (${numbers.join(", ")})` : ""}, ${perDay} par jour, de ${from} h à ${to} h, jusqu'au ${until.split("-").reverse().join("/")}, ${maxAmount > 0 ? `${maxAmount} DH au plus` : "sans montant"}.`);
        return Object.freeze({ ...entry });
      });
    },

    async revoke(number, { by = "direction" } = {}) {
      return book.change((state) => {
        const entry = (state.authorisations ?? []).find((candidate) => candidate.number === Number(number));
        if (!entry) {
          fail(`Autorisation n° ${number} introuvable.`, "AUTONOMY_UNKNOWN");
        }
        if (!entry.revokedAt) {
          entry.revokedAt = clock().toISOString();
          entry.revokedBy = by;
          journal(state, by, `Autorisation n° ${entry.number} révoquée.`);
        }
        return Object.freeze({ ...entry });
      });
    },

    // The authorisation that lets this draft leave now, or why it waits.
    // isTeam(phone): whether the number is a team member's.
    async coverOf(draft, { level, hour, isTeam = () => false }) {
      if (level < 3) {
        return { cover: null, why: "niveau d'autonomie inférieur à 3" };
      }
      const state = await book.load();
      const today = day(clock());
      if (!AUTHORISABLE_KINDS[draft.kind]) {
        return { cover: null, why: "ce type de message attend toujours une validation" };
      }
      const sensitive = sensitiveReason(draft.message);
      if (sensitive) {
        return { cover: null, why: sensitive };
      }
      const team = isTeam(draft.phone);
      const amounts = amountsIn(draft.message);
      let why = "aucune autorisation ne couvre ce message";
      for (const entry of (state.authorisations ?? []).filter((candidate) => active(candidate, today))) {
        if (entry.agent !== draft.agent || !entry.kinds.includes(draft.kind) || !channelsOf(entry).includes(draft.channel ?? "whatsapp")) {
          continue;
        }
        const reaches = entry.recipients === "equipe" ? team : entry.recipients === "clients" ? !team : entry.numbers.includes(draft.phone);
        if (!reaches) {
          continue;
        }
        if (amounts.some((amount) => amount > entry.maxAmount)) {
          why = `un montant dépasse celui de l'autorisation n° ${entry.number}`;
          continue;
        }
        if (hour < entry.fromHour || hour >= entry.toHour) {
          why = `hors des horaires de l'autorisation n° ${entry.number}`;
          continue;
        }
        if ((entry.sent?.[today] ?? 0) >= entry.perDay) {
          why = `l'autorisation n° ${entry.number} a atteint son nombre du jour`;
          continue;
        }
        return { cover: Object.freeze({ ...entry }), why: null };
      }
      return { cover: null, why };
    },

    // A message that left under an authorisation: counted for the day.
    async used(number) {
      return book.change((state) => {
        const entry = (state.authorisations ?? []).find((candidate) => candidate.number === Number(number));
        if (entry) {
          const today = day(clock());
          entry.sent = { [today]: (entry.sent?.[today] ?? 0) + 1 };
        }
      });
    }
  });
}
