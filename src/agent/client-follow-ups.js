import { join } from "node:path";
import { clientFolderName } from "./document-register.js";
import { DATA_DIR, createFileJsonBook, createMemoryJsonBook } from "./json-book.js";
import { isoDay as dayOf } from "./sales-book.js";

// The clients' follow-ups the direction authorises (cahier des charges
// WhatsApp, sections 6 and 9): a quote with no answer, an invoice not paid.
// Each rule says after how many days, how often, how many times at most, and
// the exact text — written once, read by the direction, filled with the
// document's facts: no model writes a follow-up that leaves on its own.
//
// By default a follow-up prepared by a rule waits in « Validations » like any
// message an agent prepares (level 1). The direction may authorise a rule in
// advance (level 2), until a date at most 90 days ahead and within a number
// per day; it then leaves alone, in working hours, never under the general
// stop, and is journaled with the authorisation it used. A client who
// answered, a follow-up done by a person, or a quote signed puts it back to
// later: the days count from the last contact.

export const DEFAULT_CLIENT_FOLLOW_UPS_PATH = join(DATA_DIR, "regles-relance.json");
export const FOLLOW_UP_RULE_KINDS = Object.freeze({
  relance_devis: Object.freeze({ label: "Devis sans réponse", agent: "commercial", document: "devis" }),
  relance_paiement: Object.freeze({ label: "Facture non réglée", agent: "finance", document: "facture" })
});
export const FOLLOW_UP_MODES = Object.freeze({ valider: "À valider à chaque fois", preautorise: "Préautorisée" });
export const FOLLOW_UP_FIELDS = Object.freeze(["client", "numero", "date", "objet", "montant", "entreprise"]);
export const MAX_PREAUTHORISED_DAYS = 90;
const LIMITS = Object.freeze({ afterDays: [1, 90], everyDays: [1, 60], maxCount: [1, 5], dailyCap: [1, 30] });
const MAX_LOG = 500;

const DEFAULT_RULES = Object.freeze({
  relance_devis: Object.freeze({
    active: false,
    afterDays: 7,
    everyDays: 7,
    maxCount: 2,
    mode: "valider",
    until: null,
    dailyCap: 10,
    text: "Bonjour {client}, nous revenons vers vous au sujet du devis n° {numero} du {date} ({objet}). Avez-vous pu le consulter ? Nous restons à votre disposition pour en parler ou l'ajuster. {entreprise}"
  }),
  relance_paiement: Object.freeze({
    active: false,
    afterDays: 10,
    everyDays: 7,
    maxCount: 3,
    mode: "valider",
    until: null,
    dailyCap: 10,
    text: "Bonjour {client}, sauf erreur de notre part, la facture n° {numero} du {date} n'est pas encore réglée ({montant} restant dû). Pouvez-vous nous dire quand le règlement est prévu ? S'il est déjà fait, merci de nous envoyer le justificatif. {entreprise}"
  })
});

export class FollowUpRuleError extends Error {
  constructor(message, code = "FOLLOW_UP_RULE_INVALID") {
    super(message);
    this.name = "FollowUpRuleError";
    this.code = code;
  }
}

const EMPTY = Object.freeze({ rules: {}, done: {}, log: [] });

export function createMemoryClientFollowUpBook() {
  return createMemoryJsonBook(EMPTY);
}

export function createFileClientFollowUpBook(path = DEFAULT_CLIENT_FOLLOW_UPS_PATH) {
  return createFileJsonBook(path, EMPTY);
}

const isoDay = (value) => new Date(value).toISOString().slice(0, 10);
const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
const addDays = (day, days) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const frenchDay = (day) => (day ? day.split("-").reverse().join("/") : "");
const dh = (amount) => `${new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount).replace(/\u202f|\u00a0/g, " ")} DH`;

function ruleOf(state, kind) {
  return { ...DEFAULT_RULES[kind], ...(state.rules?.[kind] ?? {}) };
}

// A rule authorised in advance still holds today.
export function preauthorised(rule, today) {
  return rule.mode === "preautorise" && Boolean(rule.until) && rule.until >= isoDay(today);
}

// The text of a follow-up: the rule's words, the document's facts.
export function followUpText(rule, facts) {
  return rule.text.replace(/\{(\w+)\}/g, (whole, field) => (FOLLOW_UP_FIELDS.includes(field) ? String(facts[field] ?? "").trim() : whole)).replace(/\(\s*\)/g, "").replace(/\s{2,}/g, " ").trim();
}

// What is to follow up today, rule by rule: the quotes still open (from
// sales-book quotePipeline) and the invoices not paid (business-analysis
// receivables, with the invoices' dates). Each candidate says if it is due,
// waiting, done, or lacks a number.
// heard: the day each number last wrote to the company on WhatsApp.
// heard: the day each number last wrote on WhatsApp; heardEmail: each
// address by e-mail; heardSocial: each prospect sheet of the networks (P-001)
// on Instagram or Facebook. A client who answered on any of them is not
// followed up on another (coordination of the channels, CDC P2).
export function followUpCandidates({ state = EMPTY, pipeline = [], receivables = [], issued = [], sheets = [], heard = {}, heardEmail = {}, heardSocial = {}, today = new Date(), company = "" }) {
  const day = isoDay(today);
  const sheetOf = (client) => {
    const found = sheets.filter((sheet) => !sheet.removed && clientFolderName(sheet.name) === clientFolderName(client));
    return found.length === 1 ? found[0] : null;
  };
  const invoiceDates = new Map(issued.filter((entry) => entry.type === "invoice").map((entry) => [String(Number(entry.number)), dayOf(entry.date)]));
  const facts = [
    ...pipeline.filter((quote) => quote.status === "ouvert").map((quote) => ({
      kind: "relance_devis",
      number: String(quote.number),
      client: quote.client,
      since: quote.lastContact,
      facts: { numero: quote.number, date: frenchDay(quote.date), objet: quote.object, montant: Number.isFinite(quote.totalTtc) ? dh(quote.totalTtc) : "" }
    })),
    ...receivables.filter((line) => line.due > 0 && (line.invoices ?? []).length > 0).map((line) => {
      const invoice = [...line.invoices].map((number) => String(Number(number))).filter((number) => invoiceDates.get(number)).sort((a, b) => invoiceDates.get(a).localeCompare(invoiceDates.get(b))).at(-1);
      return invoice ? {
        kind: "relance_paiement",
        number: invoice,
        client: line.client,
        since: invoiceDates.get(invoice),
        facts: { numero: invoice, date: frenchDay(invoiceDates.get(invoice)), objet: line.object, montant: dh(line.due) }
      } : null;
    }).filter(Boolean)
  ];
  return facts.map((candidate) => {
    const rule = ruleOf(state, candidate.kind);
    const done = state.done?.[`${candidate.kind}:${candidate.number}`] ?? { count: 0, last: null };
    const sheet = sheetOf(candidate.client);
    // The last word of the client, whatever the channel, and where it came.
    const words = [
      ["whatsapp", sheet?.phone ? heard[sheet.phone] : null],
      ["email", sheet?.email ? heardEmail[String(sheet.email).toLowerCase()] : null],
      ["reseaux", sheet?.prospect ? heardSocial[sheet.prospect] : null]
    ].filter(([, at]) => at).sort((a, b) => b[1].localeCompare(a[1]));
    const wrote = words[0]?.[1] ?? null;
    const wroteOn = words[0]?.[0] ?? null;
    const last = [candidate.since, done.last, wrote].filter(Boolean).sort().at(-1) ?? null;
    const wait = done.count === 0 ? rule.afterDays : rule.everyDays;
    const silent = last ? daysBetween(last, day) : null;
    const status = !rule.active ? "regle_inactive"
      : done.count >= rule.maxCount ? "plafond"
        : silent === null || silent < wait ? "plus_tard"
          : !sheet?.phone && !sheet?.email ? "sans_numero"
            : "a_relancer";
    return Object.freeze({
      ...candidate,
      key: `${candidate.kind}:${candidate.number}`,
      count: done.count,
      silent,
      wrote,
      wroteOn,
      nextOn: last ? addDays(last, wait) : null,
      status,
      sheet: sheet ? Object.freeze({ reference: `C-${String(sheet.number).padStart(3, "0")}`, name: sheet.name, phone: sheet.phone || null, email: sheet.email || null }) : null,
      // The channel the client last wrote on, when the sheet can reach it
      // there; else WhatsApp when it has a number, else e-mail.
      channel: wroteOn === "email" && sheet?.email ? "email" : sheet?.phone ? "whatsapp" : sheet?.email ? "email" : null,
      text: followUpText(rule, { ...candidate.facts, client: sheet?.name ?? candidate.client, entreprise: company }),
      mode: preauthorised(rule, today) ? "preautorise" : "valider"
    });
  });
}

export function createClientFollowUps({ book = createMemoryClientFollowUpBook(), clock = () => new Date() } = {}) {
  return Object.freeze({
    async state() {
      return book.load();
    },

    async rules() {
      const state = await book.load();
      return Object.fromEntries(Object.keys(FOLLOW_UP_RULE_KINDS).map((kind) => [kind, { kind, ...FOLLOW_UP_RULE_KINDS[kind], ...ruleOf(state, kind), preauthorised: preauthorised(ruleOf(state, kind), clock()) }]));
    },

    // The direction's rule: given fields change, the others stay. A rule
    // authorised in advance needs its end date, at most 90 days ahead.
    async set(kind, input = {}, { by = "direction" } = {}) {
      if (!FOLLOW_UP_RULE_KINDS[kind]) {
        throw new FollowUpRuleError("Relance inconnue : devis sans réponse ou facture non réglée.", "FOLLOW_UP_RULE_UNKNOWN");
      }
      const today = isoDay(clock());
      return book.change((state) => {
        const rule = ruleOf(state, kind);
        const next = { ...rule };
        if (input.active !== undefined) {
          next.active = input.active === true;
        }
        for (const [field, [low, high]] of Object.entries(LIMITS)) {
          if (input[field] !== undefined) {
            const value = Number(input[field]);
            if (!Number.isInteger(value) || value < low || value > high) {
              throw new FollowUpRuleError(`${{ afterDays: "Premier envoi", everyDays: "Intervalle", maxCount: "Nombre de relances", dailyCap: "Plafond par jour" }[field]} : un nombre entier de ${low} à ${high}.`);
            }
            next[field] = value;
          }
        }
        if (input.text !== undefined) {
          const text = String(input.text ?? "").replace(/\s+/g, " ").trim();
          const unknown = [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).filter((field) => !FOLLOW_UP_FIELDS.includes(field));
          if (text.length < 20 || text.length > 1000) {
            throw new FollowUpRuleError("Le texte de la relance fait de 20 à 1 000 caractères.");
          }
          if (!text.includes("{numero}")) {
            throw new FollowUpRuleError("Le texte nomme le document : gardez {numero}.");
          }
          if (unknown.length > 0) {
            throw new FollowUpRuleError(`Champ inconnu dans le texte : {${unknown[0]}}. Champs possibles : ${FOLLOW_UP_FIELDS.map((field) => `{${field}}`).join(", ")}.`);
          }
          next.text = text;
        }
        if (input.mode !== undefined) {
          if (!FOLLOW_UP_MODES[input.mode]) {
            throw new FollowUpRuleError("Mode : à valider à chaque fois, ou préautorisée.");
          }
          next.mode = input.mode;
        }
        if (input.until !== undefined) {
          next.until = input.until ? String(input.until) : null;
        }
        if (next.mode === "preautorise") {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(next.until ?? "") || next.until < today || next.until > addDays(today, MAX_PREAUTHORISED_DAYS)) {
            throw new FollowUpRuleError(`Une relance préautorisée a une date de fin, d'aujourd'hui à ${MAX_PREAUTHORISED_DAYS} jours au plus.`, "FOLLOW_UP_RULE_UNTIL");
          }
        } else {
          next.until = null;
        }
        // Changing the words or the authorisation is a new authorisation.
        next.setBy = by;
        next.setAt = clock().toISOString();
        state.rules ??= {};
        state.rules[kind] = next;
        return { before: rule, rule: { kind, ...FOLLOW_UP_RULE_KINDS[kind], ...next, preauthorised: preauthorised(next, clock()) } };
      });
    },

    // Prepared (waiting in « Validations ») or sent: counted, the next one
    // after the interval. Returns false when it was counted today already.
    async mark(candidate, { how, at = clock() } = {}) {
      return book.change((state) => {
        state.done ??= {};
        const done = state.done[candidate.key] ?? { count: 0, last: null };
        if (done.last === isoDay(at)) {
          return false;
        }
        state.done[candidate.key] = { count: done.count + 1, last: isoDay(at), how };
        state.log = [...(state.log ?? []), { at: at.toISOString(), key: candidate.key, client: candidate.client, how }].slice(-MAX_LOG);
        return true;
      });
    },

    // How many left alone today, for the rule's cap.
    async sentToday(kind, at = clock()) {
      const day = isoDay(at);
      return ((await book.load()).log ?? []).filter((entry) => entry.key.startsWith(`${kind}:`) && entry.how === "envoye" && entry.at.slice(0, 10) === day).length;
    }
  });
}
