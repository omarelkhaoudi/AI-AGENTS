import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { DATA_DIR, createFileJsonBook, createMemoryJsonBook } from "./json-book.js";
import { MESSAGE_KINDS, normalizeWhatsAppNumber } from "./whatsapp.js";
import { emailDocuments, normalizeEmailAddress } from "./email-messages.js";

// The messages the agents prepare, kept until a person decides (cahier des
// charges WhatsApp, section 7, « Centre de validation »): each one shows its
// recipient, its exact text, what it is for, the agent who wrote it and its
// priority, and waits for « Valider », « Modifier », « Refuser » or
// « Reporter ». Nothing here sends: the server sends a message once a person
// with the right to send validated it, and says here what became of it.
//
// A message prepared in the cockpit and one prepared on WhatsApp land in the
// same book, so the one validated on one side is not sent again from the
// other. Settled messages are kept 90 days, then leave.

export const DEFAULT_MESSAGE_DRAFTS_PATH = join(DATA_DIR, "messages-a-valider.json");
const MAX_DRAFTS = 400;
const KEEP_SETTLED_DAYS = 90;
const MAX_TEXT = 4000;
// An e-mail says more than a WhatsApp message.
const MAX_EMAIL_TEXT = 20_000;
const MAX_SUBJECT = 200;
const MAX_POSTPONE_DAYS = 60;

export const DRAFT_STATUS_LABELS = Object.freeze({
  a_valider: "À valider",
  reporte: "Reporté",
  envoi_en_cours: "Envoi en cours",
  envoye: "Envoyé",
  ouvert: "Ouvert dans WhatsApp",
  ouvert_email: "Ouvert dans la messagerie",
  refuse: "Refusé"
});

// The kinds a client is waiting on come first.
const PRIORITY_OF_KIND = Object.freeze({ retard: "haute", sav: "haute" });
const WAITING = new Set(["a_valider", "reporte"]);

export class MessageDraftError extends Error {
  constructor(message, code, statusCode = 400) {
    super(message);
    this.name = "MessageDraftError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

const EMPTY = Object.freeze({ drafts: [] });

export function createMemoryMessageDraftBook() {
  return createMemoryJsonBook(EMPTY);
}

export function createFileMessageDraftBook({ path = DEFAULT_MESSAGE_DRAFTS_PATH } = {}) {
  return createFileJsonBook(path, EMPTY);
}

// onDecided(draft, { line }) is told each message decided — sent (with the
// inbox line WhatsApp gave), opened, or refused — so a task given by the
// message follows it.
// onJournal(draft, { event, permission, error, line, actor }): each message
// sent, opened, failed or refused, for the audit journal (CDC section 11).
export function createMessageDrafts({ book = createMemoryMessageDraftBook(), clock = () => new Date(), onDecided = null, onJournal = null } = {}) {
  const decided = async (draft, details = {}) => {
    if (onDecided) {
      await Promise.resolve(onDecided(draft, details)).catch(() => {});
    }
    return draft;
  };
  const journal = async (draft, details) => {
    if (onJournal) {
      await Promise.resolve(onJournal(draft, details)).catch(() => {});
    }
    return draft;
  };
  const now = () => clock().getTime();
  // A message put off to a day that came is waiting again.
  const shown = (draft) => (draft.status === "reporte" && Date.parse(draft.until) <= now() ? { ...draft, status: "a_valider", postponedUntil: draft.until } : { ...draft });

  function find(state, number) {
    const draft = state.drafts.find((entry) => entry.number === Number(number));
    if (!draft) {
      throw new MessageDraftError(`Aucun message n° ${number}.`, "DRAFT_NOT_FOUND", 404);
    }
    return draft;
  }

  function waiting(draft) {
    if (!WAITING.has(draft.status)) {
      throw new MessageDraftError(`Le message n° ${draft.number} est déjà ${(DRAFT_STATUS_LABELS[draft.status] ?? draft.status).toLowerCase()}.`, "DRAFT_DECIDED", 409);
    }
  }

  function trace(draft, action, by, detail = "") {
    draft.history = [...(draft.history ?? []), { at: clock().toISOString(), action, by, ...(detail ? { detail } : {}) }].slice(-20);
  }

  function prune(state) {
    const limit = now() - KEEP_SETTLED_DAYS * 86_400_000;
    state.drafts = state.drafts.filter((draft) => WAITING.has(draft.status) || draft.status === "envoi_en_cours" || Date.parse(draft.settledAt ?? draft.createdAt) >= limit);
    if (state.drafts.length > MAX_DRAFTS) {
      const settled = state.drafts.filter((draft) => !WAITING.has(draft.status));
      const extra = new Set(settled.slice(0, state.drafts.length - MAX_DRAFTS).map((draft) => draft.id));
      state.drafts = state.drafts.filter((draft) => !extra.has(draft.id));
    }
  }

  return Object.freeze({
    // The messages of an answer (draftWhatsAppMessage): one waiting message
    // per recipient and purpose, the newer text replacing the older.
    async record(drafts, { origin = "cockpit", objective = "", by = "direction", conversationId = null } = {}) {
      const list = (Array.isArray(drafts) ? drafts : []).filter((draft) => draft && String(draft.message ?? "").trim() && String(draft.recipient ?? "").trim());
      if (list.length === 0) {
        return [];
      }
      return book.change((state) => {
        const kept = [];
        for (const draft of list) {
          const kind = MESSAGE_KINDS.includes(draft.kind) ? draft.kind : "autre";
          const recipient = String(draft.recipient).trim().slice(0, 120);
          // WhatsApp unless the agent wrote an e-mail (email-messages.js).
          const channel = draft.channel === "email" ? "email" : "whatsapp";
          const email = channel === "email" ? {
            email: normalizeEmailAddress(draft.email),
            subject: String(draft.subject ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_SUBJECT),
            documents: emailDocuments(draft.documents)
          } : {};
          const fields = {
            agent: String(draft.agent ?? "director"),
            recipient,
            channel,
            phone: channel === "email" ? null : normalizeWhatsAppNumber(draft.phone),
            ...email,
            kind,
            message: String(draft.message).trim().slice(0, channel === "email" ? MAX_EMAIL_TEXT : MAX_TEXT),
            objective: String(objective ?? "").trim().slice(0, 400),
            priority: draft.priority === "haute" ? "haute" : PRIORITY_OF_KIND[kind] ?? "normale",
            origin,
            conversationId,
            // The task this message gives (improvement-book.js), if any.
            task: Number.isInteger(Number(draft.task)) && Number(draft.task) > 0 ? Number(draft.task) : null
          };
          const same = state.drafts.find((entry) => WAITING.has(entry.status) && entry.recipient.toLowerCase() === recipient.toLowerCase() && entry.kind === kind && (entry.channel ?? "whatsapp") === channel && (entry.task ?? null) === fields.task);
          if (same) {
            Object.assign(same, fields, { status: "a_valider", until: null });
            trace(same, "remplace", by);
            kept.push({ ...same });
            continue;
          }
          const created = { id: randomUUID(), number: state.drafts.reduce((max, entry) => Math.max(max, entry.number), 0) + 1, status: "a_valider", ...fields, createdAt: clock().toISOString(), createdBy: by, until: null, history: [] };
          state.drafts.push(created);
          kept.push({ ...created });
        }
        prune(state);
        return kept;
      });
    },

    // What waits, the most pressing first, and what was decided lately.
    // Every message the book keeps (90 days of the decided ones), for the
    // pilot's measure.
    async all() {
      return (await book.load()).drafts.map(shown);
    },

    async list({ settled = 30 } = {}) {
      const all = (await book.load()).drafts.map(shown);
      const rank = (draft) => (draft.status === "reporte" ? 2 : draft.priority === "haute" ? 0 : 1);
      return {
        waiting: all.filter((draft) => WAITING.has(draft.status)).sort((a, b) => rank(a) - rank(b) || a.number - b.number),
        settled: all.filter((draft) => !WAITING.has(draft.status)).sort((a, b) => Date.parse(b.settledAt ?? b.createdAt) - Date.parse(a.settledAt ?? a.createdAt)).slice(0, settled)
      };
    },

    async get(number) {
      return shown(find(await book.load(), number));
    },

    // « Modifier »: the text or the number, kept with who changed what. The
    // message waits again, to be sent with the rights checked once more.
    async edit(number, { message, phone, email, subject } = {}, { by = "direction" } = {}) {
      return book.change((state) => {
        const draft = find(state, number);
        waiting(draft);
        const changes = [];
        const isEmail = draft.channel === "email";
        if (typeof message === "string" && message.trim() !== "" && message.trim() !== draft.message) {
          const text = message.trim();
          const max = isEmail ? MAX_EMAIL_TEXT : MAX_TEXT;
          if (text.length > max) {
            throw new MessageDraftError(`Le message tient en ${max} caractères.`, "DRAFT_TOO_LONG");
          }
          changes.push("texte");
          draft.original ??= draft.message;
          draft.message = text;
        }
        if (isEmail && typeof email === "string" && email.trim() !== "") {
          const address = normalizeEmailAddress(email);
          if (!address) {
            throw new MessageDraftError("Cette adresse e-mail ne se lit pas : nom@domaine.ma.", "DRAFT_EMAIL_INVALID");
          }
          if (address !== draft.email) {
            changes.push("adresse");
            draft.email = address;
          }
        }
        if (isEmail && typeof subject === "string" && subject.trim() !== "") {
          const text = subject.replace(/\s+/g, " ").trim().slice(0, MAX_SUBJECT);
          if (text !== draft.subject) {
            changes.push("objet");
            draft.subject = text;
          }
        }
        if (!isEmail && typeof phone === "string" && phone.trim() !== "") {
          const normalized = normalizeWhatsAppNumber(phone);
          if (!normalized) {
            throw new MessageDraftError("Ce numéro WhatsApp ne se lit pas : 06 12 34 56 78 ou +212 6 12 34 56 78.", "DRAFT_PHONE_INVALID");
          }
          if (normalized !== draft.phone) {
            changes.push("numéro");
            draft.phone = normalized;
          }
        }
        if (changes.length > 0) {
          draft.edited = true;
          trace(draft, "modifie", by, changes.join(" et "));
        }
        return shown(draft);
      });
    },

    // « Refuser »: it never leaves.
    async refuse(number, { reason = "", by = "direction", actor = null } = {}) {
      const refused = await book.change((state) => {
        const draft = find(state, number);
        waiting(draft);
        draft.status = "refuse";
        draft.reason = String(reason ?? "").trim().slice(0, 300);
        draft.settledAt = clock().toISOString();
        draft.settledBy = by;
        trace(draft, "refuse", by, draft.reason);
        return shown(draft);
      });
      await journal(refused, { event: "refuse", actor });
      return decided(refused);
    },

    // « Reporter »: out of the list until the day given, then back in it.
    async postpone(number, { until, by = "direction" } = {}) {
      const day = Date.parse(until);
      if (!Number.isFinite(day) || day <= now()) {
        throw new MessageDraftError("Reporter à quand ? Une date à venir est attendue.", "DRAFT_POSTPONE_DATE");
      }
      if (day > now() + MAX_POSTPONE_DAYS * 86_400_000) {
        throw new MessageDraftError(`On reporte de ${MAX_POSTPONE_DAYS} jours au plus.`, "DRAFT_POSTPONE_DATE");
      }
      return book.change((state) => {
        const draft = find(state, number);
        waiting(draft);
        draft.status = "reporte";
        draft.until = new Date(day).toISOString();
        trace(draft, "reporte", by, draft.until);
        return shown(draft);
      });
    },

    // Taken before it is sent: a second « Valider », on the cockpit or on
    // WhatsApp, finds it taken and sends nothing. A message put off may be
    // validated before its day: the person decides.
    async claim(number, { by = "direction" } = {}) {
      return book.change((state) => {
        const draft = find(state, number);
        waiting(draft);
        draft.status = "envoi_en_cours";
        draft.claimedAt = clock().toISOString();
        draft.claimedBy = by;
        return { ...draft };
      });
    },

    // After the send: « envoye » (the company's number), « ouvert » (opened in
    // WhatsApp on the person's phone), or back to wait when it failed.
    // permission: what allowed the person to send it (the journal says it);
    // unsure: the connection cut on the way, the message may have left.
    // WhatsApp took the message, then could not deliver it: the draft waits
    // again in « Validations », with the reason; nothing is sent again alone.
    async deliveryFailed(messageId, error = "") {
      if (!messageId) {
        return null;
      }
      return book.change((state) => {
        const draft = (state.drafts ?? []).find((entry) => entry.messageId === messageId && entry.status === "envoye");
        if (!draft) {
          return null;
        }
        draft.status = "a_valider";
        draft.lastError = `WhatsApp n'a pas pu livrer le message : ${String(error || "raison non donnée").slice(0, 250)}`;
        delete draft.unsure;
        trace(draft, "echec", "WhatsApp", draft.lastError);
        return shown(draft);
      });
    },

    async settle(number, { status, by = "direction", via = "", error = "", line = null, permission = "", unsure = false, actor = null } = {}) {
      const settled = await book.change((state) => {
        const draft = find(state, number);
        if (status === "echec") {
          draft.status = "a_valider";
          draft.lastError = String(error ?? "").slice(0, 300);
          if (unsure) {
            draft.unsure = true;
          } else {
            delete draft.unsure;
          }
          trace(draft, "echec", by, draft.lastError);
          return shown(draft);
        }
        delete draft.unsure;
        draft.permission = String(permission ?? "").slice(0, 300);
        if (line?.metaId) {
          draft.messageId = line.metaId;
        }
        draft.status = ["ouvert", "ouvert_email"].includes(status) ? status : "envoye";
        draft.settledAt = clock().toISOString();
        draft.settledBy = by;
        draft.via = via;
        delete draft.lastError;
        trace(draft, draft.status === "envoye" ? "envoye" : "ouvert", by, via);
        return shown(draft);
      });
      await journal(settled, { event: status === "echec" ? "echec" : settled.status, permission, error, line, actor, by });
      return status === "echec" ? settled : decided(settled, { line });
    }
  });
}
