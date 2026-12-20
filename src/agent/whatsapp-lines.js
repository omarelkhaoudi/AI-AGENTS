import { join } from "node:path";
import { DATA_DIR, createFileJsonBook, createMemoryJsonBook } from "./json-book.js";

// The company's WhatsApp numbers (cahier des charges WhatsApp, section 2:
// « gestion de plusieurs numéros professionnels selon les possibilités de
// Meta ; suspension et déconnexion immédiates »). Each number is known by the
// identifier Meta gives it (« Phone number ID »), in the same WhatsApp
// Business account as the access token of .env: the token never comes here.
//
// - actif: it receives and sends;
// - suspendu: what it receives is kept and shown, nothing is asked of the
//   agents, nothing leaves from it, until « Reprendre »;
// - déconnecté: it is no longer the cockpit's; what it receives is not kept
//   (only counted), nothing leaves from it, until « Rebrancher ».
// The number of .env is the first, the main one: the messages that answer
// no one leave from it; an answer leaves from the number it answers.
// Nothing changes a number but the direction, in the cockpit.

export const LINE_STATUSES = Object.freeze({ actif: "Actif", suspendu: "Suspendu", deconnecte: "Déconnecté" });
// Meta's own ceiling: two numbers at first, twenty once the company is verified.
export const MAX_LINES = 20;
export const DEFAULT_LINES_PATH = join(DATA_DIR, "whatsapp-numeros.json");
const EMPTY = Object.freeze({ lines: [] });

export class WhatsAppLineError extends Error {
  constructor(message, code = "WHATSAPP_LINE_INVALID") {
    super(message);
    this.name = "WhatsAppLineError";
    this.code = code;
  }
}

export function createMemoryWhatsAppLineBook() {
  return createMemoryJsonBook(EMPTY);
}

export function createFileWhatsAppLineBook({ path = DEFAULT_LINES_PATH } = {}) {
  return createFileJsonBook(path, EMPTY);
}

const text = (value, max = 80) => String(value ?? "").trim().replace(/\s+/g, " ").slice(0, max);
const MOVES = Object.freeze({
  suspendre: { from: ["actif"], to: "suspendu", line: "Numéro suspendu" },
  reprendre: { from: ["suspendu"], to: "actif", line: "Numéro repris" },
  deconnecter: { from: ["actif", "suspendu"], to: "deconnecte", line: "Numéro déconnecté" },
  rebrancher: { from: ["deconnecte"], to: "actif", line: "Numéro rebranché" }
});

// primaryId: the number of .env (WHATSAPP_PHONE_NUMBER_ID), written first as
// the main number the first time the book is read.
export function createWhatsAppLines({ book = createMemoryWhatsAppLineBook(), primaryId = "", clock = () => new Date() } = {}) {
  const now = () => clock().toISOString();
  const seeded = (state) => {
    state.lines ??= [];
    if (primaryId && !state.lines.some((line) => line.id === primaryId)) {
      state.lines.unshift({ id: primaryId, label: "Numéro principal", status: "actif", primary: state.lines.every((line) => !line.primary), addedAt: now(), addedBy: "configuration", ignored: 0, journal: [{ at: now(), by: "configuration", text: "Numéro de la configuration du serveur." }] });
    }
    return state;
  };
  // The number of .env is written once, the first time it is missing.
  const load = async () => {
    const state = await book.load();
    if (primaryId && !(state.lines ?? []).some((line) => line.id === primaryId)) {
      await book.change((stored) => {
        seeded(stored);
      });
      return seeded(await book.load());
    }
    return seeded(state);
  };
  const find = (state, id) => {
    const line = state.lines.find((entry) => entry.id === String(id));
    if (!line) {
      throw new WhatsAppLineError(`Aucun numéro ${id} dans le cockpit.`, "WHATSAPP_LINE_NOT_FOUND");
    }
    return line;
  };
  const view = (line) => Object.freeze({ ...line, statusLabel: LINE_STATUSES[line.status], journal: Object.freeze([...(line.journal ?? [])]) });

  return Object.freeze({
    async list() {
      return (await load()).lines.map(view);
    },

    // What a message received on this number may do: its line, or null for a
    // number the cockpit does not know. No number named (an old call, a test):
    // the main one.
    async lineOf(id) {
      const { lines } = await load();
      const line = id ? lines.find((entry) => entry.id === String(id)) : lines.find((entry) => entry.primary) ?? lines[0];
      return line ? view(line) : null;
    },

    // The number a message leaves from: the one asked (an answer leaves from
    // the number it answers), else the main one. A number not active is
    // refused, never replaced by another: the person would not know who writes.
    async sender(preferred = null) {
      const { lines } = await load();
      const line = (preferred ? lines.find((entry) => entry.id === String(preferred)) : null) ?? lines.find((entry) => entry.primary) ?? lines[0];
      if (!line) {
        return null;
      }
      if (line.status !== "actif") {
        throw new WhatsAppLineError(`Le numéro « ${line.label} » est ${LINE_STATUSES[line.status].toLowerCase()} : rien n'en part. La direction le reprend dans la vue WhatsApp.`, line.status === "suspendu" ? "WHATSAPP_LINE_SUSPENDED" : "WHATSAPP_LINE_DISCONNECTED");
      }
      return line.id;
    },

    async add({ id, label }, { by = "direction" } = {}) {
      const number = text(id, 30);
      if (!/^\d{6,25}$/.test(number)) {
        throw new WhatsAppLineError("L'identifiant du numéro chez Meta (« Phone number ID ») est une suite de chiffres, lue dans le gestionnaire WhatsApp de Meta.");
      }
      const name = text(label);
      if (!name) {
        throw new WhatsAppLineError("Donner un nom au numéro (« Atelier », « Service client »).");
      }
      return book.change((stored) => {
        const state = seeded(stored);
        if (state.lines.some((line) => line.id === number)) {
          throw new WhatsAppLineError("Ce numéro est déjà dans le cockpit.", "WHATSAPP_LINE_DUPLICATE");
        }
        if (state.lines.filter((line) => line.status !== "deconnecte").length >= MAX_LINES) {
          throw new WhatsAppLineError(`${MAX_LINES} numéros au plus, le plafond de Meta.`, "WHATSAPP_LINE_LIMIT");
        }
        const at = now();
        const line = { id: number, label: name, status: "actif", primary: state.lines.length === 0, addedAt: at, addedBy: text(by, 120) || "direction", ignored: 0, journal: [{ at, by: text(by, 120) || "direction", text: "Numéro ajouté." }] };
        state.lines.push(line);
        return view(line);
      });
    },

    // Suspendre, reprendre, déconnecter, rebrancher: at once, with who and why.
    async move(id, action, { by = "direction", reason = "" } = {}) {
      const move = MOVES[action];
      if (!move) {
        throw new WhatsAppLineError(`Action attendue : ${Object.keys(MOVES).join(", ")}.`);
      }
      if (["suspendre", "deconnecter"].includes(action) && !text(reason, 300)) {
        throw new WhatsAppLineError(action === "suspendre" ? "Dire pourquoi le numéro est suspendu." : "Dire pourquoi le numéro est déconnecté.", "WHATSAPP_LINE_REASON_MISSING");
      }
      return book.change((stored) => {
        const line = find(seeded(stored), id);
        if (!move.from.includes(line.status)) {
          throw new WhatsAppLineError(`Le numéro « ${line.label} » est ${LINE_STATUSES[line.status].toLowerCase()}.`, "WHATSAPP_LINE_MOVE_INVALID");
        }
        line.status = move.to;
        line.changedAt = now();
        if (action === "rebrancher") {
          line.ignored = 0;
        }
        line.journal = [...(line.journal ?? []), { at: line.changedAt, by: text(by, 120) || "direction", text: `${move.line}${text(reason, 300) ? ` : ${text(reason, 300)}` : ""}.` }];
        return view(line);
      });
    },

    // The main number: the one the messages that answer no one leave from.
    async makePrimary(id, { by = "direction" } = {}) {
      return book.change((stored) => {
        const state = seeded(stored);
        const line = find(state, id);
        if (line.status !== "actif") {
          throw new WhatsAppLineError(`Le numéro « ${line.label} » doit être actif pour devenir le numéro principal.`, "WHATSAPP_LINE_MOVE_INVALID");
        }
        for (const entry of state.lines) {
          entry.primary = entry.id === line.id;
        }
        line.journal = [...(line.journal ?? []), { at: now(), by: text(by, 120) || "direction", text: "Devient le numéro principal." }];
        return view(line);
      });
    },

    // A message received on a number not kept: counted, so the direction
    // sees that someone still writes to it.
    async countIgnored(id) {
      return book.change((stored) => {
        const line = seeded(stored).lines.find((entry) => entry.id === String(id));
        if (line) {
          line.ignored = (line.ignored ?? 0) + 1;
        }
        return line ? line.ignored : 0;
      });
    }
  });
}
