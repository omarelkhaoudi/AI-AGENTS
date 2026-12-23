import { randomUUID } from "node:crypto";
import { LANGUAGES } from "./languages.js";
import { join } from "node:path";
import { HKIDS_DOCUMENT_TYPES } from "../documents/document-schema.js";
import { latestIssued } from "../documents/document-ledger.js";
import { clientFolderName } from "./document-register.js";
import { DATA_DIR, createFileJsonBook, createMemoryJsonBook, createRepositoryJsonBook } from "./json-book.js";
import { SALE_CHANNELS, isoDay, quotePipeline } from "./sales-book.js";
import { normalizeWhatsAppNumber } from "./whatsapp.js";

// The company's clients and prospects (CDC section 3: « le Directeur
// Commercial IA gère le CRM, les prospects Instagram et WhatsApp, les demandes
// clients »). Each sheet (C-001, C-002…) keeps who the person is and how to
// reach them, where they came from, who sells to them and what was said; what
// they bought is read from the documents issued, never typed again.
//
// A sheet is opened by the Commercial or the direction, by itself for an
// unknown number that writes to the company's WhatsApp, and for a prospect the
// Community Manager hands over. Nothing is guessed: a field not said stays
// empty, and the same telephone or e-mail never makes two sheets.
//
// It is kept in data/clients.json (ignored by git), with the other books.

export const DEFAULT_CLIENT_PATH = join(DATA_DIR, "clients.json");
export const CLIENT_STATUSES = Object.freeze({ prospect: "prospect", client: "client", inactif: "inactif" });
const FIELD_LABELS = Object.freeze({ name: "nom", phone: "téléphone", email: "e-mail", address: "adresse", city: "ville", ice: "ICE", source: "source", seller: "suivi par", status: "statut", note: "note", prospect: "fiche réseaux", language: "langue de réponse" });
const MAX_NOTE = 2000;
const MAX_HISTORY = 200;

export class ClientBookError extends Error {
  constructor(message, code) {
    super(message);
    this.name = "ClientBookError";
    this.code = code;
  }
}

const EMPTY = Object.freeze({ clients: [] });

export function createMemoryClientBook({ clock = () => new Date() } = {}) {
  return clientBook(createMemoryJsonBook(EMPTY), clock);
}

export function createFileClientBook({ path = DEFAULT_CLIENT_PATH, clock = () => new Date() } = {}) {
  return clientBook(createFileJsonBook(path, EMPTY), clock);
}

// The clients kept in the database (cockpit_books, « clients »), the file of
// data/clients.json copied in at the first start and left where it was.
export const CLIENT_BOOK_NAME = "clients";
export function createDatabaseClientBook({ repository, importFrom = DEFAULT_CLIENT_PATH, clock = () => new Date(), onImport = () => {} } = {}) {
  return clientBook(createRepositoryJsonBook({ repository, name: CLIENT_BOOK_NAME, empty: EMPTY, importFrom, onImport }), clock);
}

const text = (value) => (typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "");
// What a person said of receiving the company's offers.
export const MARKETING_CONSENTS = Object.freeze({ accepte: "accepte de recevoir les offres", refuse: "refuse toute prospection" });
export const consentLabel = (client) => (client?.marketingConsent ? MARKETING_CONSENTS[client.marketingConsent.value] : "non demandé");
export const clientReference = (number) => `C-${String(number).padStart(3, "0")}`;
// The name as the documents are filed: civility left out, in capitals.
export const nameKey = (name) => clientFolderName(name);

// The fields a sheet may carry, checked. Given fields change, "-" clears one,
// empty ones stay.
function sheetFields(input) {
  const fields = {};
  const put = (key, value, read = text) => {
    const raw = text(value);
    if (raw === "") {
      return;
    }
    fields[key] = raw === "-" ? "" : read(raw);
  };
  put("name", input.name, (value) => value.replace(/\s+/g, " ").slice(0, 160));
  put("phone", input.phone, (value) => {
    const number = normalizeWhatsAppNumber(value);
    if (!number) {
      throw new ClientBookError(`Téléphone illisible « ${value} » : écrire par exemple 0661000000.`, "CLIENT_PHONE_INVALID");
    }
    return number;
  });
  put("email", input.email, (value) => {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      throw new ClientBookError(`Adresse e-mail illisible « ${value} ».`, "CLIENT_EMAIL_INVALID");
    }
    return value.toLowerCase();
  });
  put("address", input.address, (value) => value.slice(0, 300));
  put("city", input.city, (value) => value.slice(0, 80));
  put("ice", input.ice, (value) => {
    const digits = value.replace(/\D/g, "");
    if (digits.length !== 15) {
      throw new ClientBookError("L'ICE a 15 chiffres.", "CLIENT_ICE_INVALID");
    }
    return digits;
  });
  put("source", input.source, (value) => {
    const key = value.toLowerCase();
    if (!SALE_CHANNELS[key]) {
      throw new ClientBookError(`Source inconnue : ${value}. Sources : ${Object.keys(SALE_CHANNELS).join(", ")}.`, "CLIENT_SOURCE_UNKNOWN");
    }
    return key;
  });
  put("seller", input.seller, (value) => value.slice(0, 80));
  put("status", input.status, (value) => {
    if (!CLIENT_STATUSES[value]) {
      throw new ClientBookError(`Statut : ${Object.keys(CLIENT_STATUSES).join(", ")}.`, "CLIENT_STATUS_UNKNOWN");
    }
    return value;
  });
  put("note", input.note, (value) => value.slice(0, MAX_NOTE));
  put("prospect", input.prospect, (value) => value.toUpperCase());
  // The language the direction chose to answer in; « - » goes back to the one
  // seen in the client's messages.
  put("language", input.language, (value) => {
    if (!LANGUAGES[value]) {
      throw new ClientBookError(`Langue : ${Object.keys(LANGUAGES).join(", ")}.`, "CLIENT_LANGUAGE_UNKNOWN");
    }
    return value;
  });
  return fields;
}

function clientBook(book, clock) {
  const now = () => clock().toISOString();
  const active = (state) => state.clients.filter((entry) => !entry.removed);
  const nextNumber = (state) => state.clients.reduce((max, entry) => Math.max(max, entry.number), 0) + 1;

  function find(state, who) {
    const said = text(who);
    const number = /^(?:c-?)?0*(\d+)$/i.exec(said)?.[1];
    const found = number
      ? active(state).find((entry) => entry.number === Number(number))
      : active(state).find((entry) => entry.id === said);
    if (!found) {
      throw new ClientBookError(`Aucune fiche client ${said} : chercher d'abord le client par son nom ou son téléphone.`, "CLIENT_NOT_FOUND");
    }
    return found;
  }

  // The same telephone or e-mail on another sheet is the same person.
  function assertUnique(state, fields, except = null) {
    for (const [key, label] of [["phone", "téléphone"], ["email", "e-mail"]]) {
      const twin = fields[key] ? active(state).find((entry) => entry !== except && entry[key] === fields[key]) : null;
      if (twin) {
        throw new ClientBookError(`Ce ${label} est déjà sur la fiche ${clientReference(twin.number)} (${twin.name}) : compléter cette fiche plutôt qu'en ouvrir une autre.`, "CLIENT_EXISTS");
      }
    }
  }

  function add(state, fields, { by, how }) {
    const at = now();
    const client = {
      id: randomUUID(),
      number: nextNumber(state),
      name: "", phone: "", email: "", address: "", city: "", ice: "", source: "", seller: "", status: "prospect", note: "", prospect: "",
      ...fields,
      by: text(by), at, updatedAt: at,
      history: [{ at, by: text(by), text: how }]
    };
    state.clients.push(client);
    return client;
  }

  return Object.freeze({
    async list({ includeRemoved = false } = {}) {
      const { clients } = await book.load();
      return clients.filter((entry) => includeRemoved || !entry.removed).map((entry) => structuredClone(entry));
    },

    async get(who) {
      return structuredClone(find(await book.load(), who));
    },

    async add({ by = "direction", ...input }) {
      const fields = sheetFields(input);
      if (!fields.name) {
        throw new ClientBookError("Le nom du client est obligatoire (« Mme Alami », « Société Atlas »).", "CLIENT_NAME_MISSING");
      }
      return book.change((state) => {
        assertUnique(state, fields);
        return structuredClone(add(state, fields, { by, how: "Fiche ouverte." }));
      });
    },

    async update(who, { by = "direction", ...input }) {
      const fields = sheetFields(input);
      if (fields.name === "") {
        throw new ClientBookError("Le nom du client ne s'efface pas.", "CLIENT_NAME_MISSING");
      }
      return book.change((state) => {
        const client = find(state, who);
        assertUnique(state, fields, client);
        const changed = Object.keys(fields).filter((key) => (client[key] ?? "") !== fields[key]);
        if (changed.length > 0) {
          Object.assign(client, fields, { updatedAt: now(), updatedBy: text(by) });
          client.history.push({ at: now(), by: text(by), text: `Modifié : ${changed.map((key) => FIELD_LABELS[key] ?? key).join(", ")}.` });
          client.history.splice(0, Math.max(0, client.history.length - MAX_HISTORY));
        }
        return structuredClone(client);
      });
    },

    // A note of what was said with the client, kept in its history.
    async note(who, note, { by = "direction" } = {}) {
      const said = text(note).slice(0, MAX_NOTE);
      if (!said) {
        throw new ClientBookError("La note est vide.", "CLIENT_NOTE_EMPTY");
      }
      return book.change((state) => {
        const client = find(state, who);
        client.history.push({ at: now(), by: text(by), text: said, kind: "note" });
        client.history.splice(0, Math.max(0, client.history.length - MAX_HISTORY));
        client.updatedAt = now();
        return structuredClone(client);
      });
    },

    // Whether the person agreed to receive the company's offers (loi 09-08:
    // prospecting needs their agreement). What they said, when and how; never
    // supposed: a sheet nobody asked stays « non demandé ».
    async setConsent(who, { consent, source = "", by = "direction" } = {}) {
      if (!Object.hasOwn(MARKETING_CONSENTS, consent)) {
        throw new ClientBookError(`Consentement attendu : ${Object.keys(MARKETING_CONSENTS).join(", ")}.`, "CLIENT_CONSENT_UNKNOWN");
      }
      if (!text(source)) {
        throw new ClientBookError("Dire comment la personne l'a dit (« par WhatsApp le 10/12 », « au showroom »).", "CLIENT_CONSENT_SOURCE_MISSING");
      }
      return book.change((state) => {
        const client = find(state, who);
        client.marketingConsent = { value: consent, at: now(), by: text(by), source: text(source).slice(0, 200) };
        client.history.push({ at: now(), by: text(by), text: `Prospection : ${MARKETING_CONSENTS[consent]} (${text(source).slice(0, 200)}).` });
        client.history.splice(0, Math.max(0, client.history.length - MAX_HISTORY));
        client.updatedAt = now();
        return structuredClone(client);
      });
    },

    // Removed from the list (a mistake, a request of the person, loi 09-08):
    // what identifies them is wiped, the documents issued stay as they were.
    async remove(who, { by = "direction", reason = "" } = {}) {
      return book.change((state) => {
        const client = find(state, who);
        Object.assign(client, { removed: true, removedAt: now(), removedBy: text(by), phone: "", email: "", address: "", ice: "", note: "", marketingConsent: null, history: [{ at: now(), by: text(by), text: `Fiche retirée${text(reason) ? ` : ${text(reason)}` : ""}.` }] });
        return structuredClone(client);
      });
    },

    // An unknown number that writes to the company: a prospect sheet with
    // what WhatsApp gives (the number, the profile name), once per number.
    async fromWhatsApp(number, name = "") {
      const phone = normalizeWhatsAppNumber(number);
      if (!phone) {
        return null;
      }
      return book.change((state) => {
        const known = active(state).find((entry) => entry.phone === phone);
        if (known) {
          return { client: structuredClone(known), created: false };
        }
        const client = add(state, { name: text(name).slice(0, 160) || `Contact WhatsApp ${phone}`, phone, source: "whatsapp" }, { by: "whatsapp", how: "Fiche ouverte au premier message WhatsApp." });
        return { client: structuredClone(client), created: true };
      });
    },

    // The language seen in the client's WhatsApp messages (languages.js),
    // kept on its sheet without a line in its history. Null for no sheet.
    async languageSeen(number, language) {
      const phone = normalizeWhatsAppNumber(number);
      if (!phone || !LANGUAGES[language]) {
        return null;
      }
      return book.change((state) => {
        const known = active(state).find((entry) => entry.phone === phone);
        if (known && known.languageSeen !== language) {
          known.languageSeen = language;
        }
        return known ? structuredClone(known) : null;
      });
    },

    // A prospect the Community Manager hands to the Commercial: its sheet, or
    // the one that already has its telephone.
    async fromProspect(prospect, { by = "community_manager" } = {}) {
      const phone = normalizeWhatsAppNumber(prospect.telephone ?? prospect.phone ?? "");
      const reference = text(prospect.id).toUpperCase();
      const source = { instagram: "instagram", facebook: "facebook" }[text(prospect.reseau ?? prospect.network).toLowerCase()] ?? "";
      return book.change((state) => {
        const known = active(state).find((entry) => (reference && entry.prospect === reference) || (phone && entry.phone === phone));
        if (known) {
          if (reference && !known.prospect) {
            known.prospect = reference;
            known.history.push({ at: now(), by: text(by), text: `Relié à la fiche prospect ${reference}.` });
          }
          return { client: structuredClone(known), created: false };
        }
        const name = text(prospect.nom ?? prospect.name) || text(prospect.compte ?? prospect.account) || `Prospect ${reference}`;
        const client = add(state, { name: name.slice(0, 160), phone: phone ?? "", city: text(prospect.ville ?? prospect.city).slice(0, 80), source, prospect: reference }, { by, how: `Fiche ouverte depuis la fiche prospect ${reference}${prospect.besoin ? ` : ${text(prospect.besoin)}` : ""}.` });
        return { client: structuredClone(client), created: true };
      });
    }
  });
}

// What a client bought and where their quotes stand, read from the documents
// issued under their name (as they are filed: civility aside, in capitals).
export function clientView(client, issued, followUpState = {}, { today = new Date(), validityDays = null } = {}) {
  const key = nameKey(client.name);
  const mine = issued.filter((entry) => nameKey(entry.client) === key);
  const quotes = quotePipeline(mine, followUpState, { today, validityDays });
  const orders = latestIssued(mine, HKIDS_DOCUMENT_TYPES.PURCHASE_ORDER);
  const invoices = latestIssued(mine, HKIDS_DOCUMENT_TYPES.INVOICE);
  const credits = latestIssued(mine, HKIDS_DOCUMENT_TYPES.CREDIT_NOTE);
  const sum = (entries) => Math.round(entries.reduce((total, entry) => total + (Number.isFinite(entry.totalTtc) ? entry.totalTtc : 0), 0) * 100) / 100;
  const status = client.status === "inactif" ? "inactif" : orders.length > 0 ? "client" : client.status;
  return Object.freeze({
    ...client,
    reference: clientReference(client.number),
    status,
    statusLabel: CLIENT_STATUSES[status],
    sourceLabel: SALE_CHANNELS[client.source] ?? "",
    marketingConsent: client.marketingConsent ?? null,
    consentLabel: consentLabel(client),
    // The language to write to the client in: the direction's choice, or the
    // one seen in its messages; null when neither is known.
    replyLanguage: client.language || client.languageSeen || null,
    replyLanguageLabel: LANGUAGES[client.language || client.languageSeen] ?? "",
    replyLanguageChosen: Boolean(client.language),
    quotes: quotes.map((quote) => Object.freeze({ number: quote.number, date: quote.date, totalTtc: quote.totalTtc, stage: quote.stage, stageLabel: quote.stageLabel })),
    orders: orders.map((order) => Object.freeze({ number: order.number, date: isoDay(order.date), totalTtc: order.totalTtc, quoteReference: order.quoteReference ?? "" })),
    invoices: invoices.map((invoice) => Object.freeze({ number: invoice.number, date: isoDay(invoice.date), totalTtc: invoice.totalTtc })),
    totals: Object.freeze({
      ordered: sum(orders),
      invoiced: Math.round((sum(invoices) - sum(credits)) * 100) / 100,
      openQuotes: quotes.filter((quote) => quote.status === "ouvert").length
    }),
    lastDocument: mine.map((entry) => isoDay(entry.date)).filter(Boolean).sort().at(-1) ?? null
  });
}

// « Mme Alami », « 0661 », « atlas »: every word in the name, the telephone
// or the e-mail; the most recently changed first.
export function searchClients(clients, query = "") {
  const words = plain(query).split(/\s+/).filter(Boolean);
  return clients
    .filter((client) => words.every((word) => {
      const digits = word.replace(/\D/g, "");
      return plain(`${client.name} ${client.email} ${client.city} ${clientReference(client.number)}`).includes(word)
        || (digits.length >= 4 && client.phone.includes(digits.replace(/^0/, "")));
    }))
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

function plain(value) {
  return String(value ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}
