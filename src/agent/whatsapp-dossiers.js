import { join } from "node:path";
import { clientFolderName } from "./document-register.js";
import { DATA_DIR, createFileJsonBook, createMemoryJsonBook } from "./json-book.js";

// Which file each WhatsApp exchange belongs to (cahier des charges WhatsApp,
// sections 2 and 10): the document it is about — a quote, an order, a
// delivery note, an invoice, a credit note, a receipt — kept in
// data/whatsapp-dossiers.json beyond the inbox's last messages, until the
// company's retention removes it. The person is read again from the number
// each time it is shown (whatsappContacts, below), so a renamed sheet stays
// right.
//
// A link is « sûr » when the cockpit can tell: the client named the document
// issued in their own name, the direction or the team named it, or the
// company wrote it. Anything else is « à confirmer »: a document issued to
// someone else, a number nobody knows, the guess of a client's only order in
// progress. A person confirms, changes or detaches it in the cockpit; what was
// confirmed for a number holds for its next messages about the same document.
// A message that names no document follows the exchange of the same number in
// the last 48 hours.

export const DEFAULT_WHATSAPP_DOSSIERS_PATH = join(DATA_DIR, "whatsapp-dossiers.json");
export const LINK_STATUSES = Object.freeze({ sur: "Sûr", a_confirmer: "À confirmer", confirme: "Confirmé", detache: "Détaché" });
export const DOSSIER_LABELS = Object.freeze({ quote: "Devis", purchase_order: "BC", delivery_note: "BL", invoice: "Facture", credit_note: "Avoir", payment_receipt: "Reçu" });
const MAX_LINKS = 20000;
const FOLLOW_HOURS = 48;
const EXCERPT = 280;
const DECISIONS = Object.freeze(["confirmer", "changer", "detacher"]);

const WORD_TYPES = Object.freeze([
  [/^devis$/, "quote"],
  [/^(?:bc|bon de commande|commande)$/, "purchase_order"],
  [/^(?:bl|bon de livraison|livraison)$/, "delivery_note"],
  [/^facture$/, "invoice"],
  [/^avoir$/, "credit_note"],
  [/^re[çc]u$/, "payment_receipt"]
]);
// « devis 172 », « BC n° 165 », « commande 165 », « la facture numéro 41 »,
// « bon de livraison 12 ». Two digits at least: « commande 3 lits » is no file.
const NAMED = /(?<![\p{L}\d])(devis|bon\s+de\s+commande|commande|bc|bon\s+de\s+livraison|livraison|bl|facture|avoir|re[çc]u)s?[\s_-]*(?:n\s*[°o.]?\s*|num[ée]ro\s*)?(\d{2,6})(?!\d)/giu;

export class WhatsAppDossierError extends Error {
  constructor(message, code) {
    super(message);
    this.name = "WhatsAppDossierError";
    this.code = code;
  }
}

// The documents a text names, in the order said: [{ type, number }].
export function dossiersNamed(text) {
  const found = [];
  for (const match of String(text ?? "").matchAll(NAMED)) {
    const word = match[1].toLowerCase().replace(/\s+/g, " ");
    const type = WORD_TYPES.find(([pattern]) => pattern.test(word))?.[1];
    const number = String(Number(match[2]));
    if (type && !found.some((entry) => entry.type === type && entry.number === number)) {
      found.push({ type, number });
    }
  }
  return found;
}

export function dossierLabel({ type, number }) {
  return `${DOSSIER_LABELS[type] ?? "Document"} ${number}`;
}

const sameName = (a, b) => Boolean(a) && Boolean(b) && clientFolderName(a) === clientFolderName(b);
const sameDossier = (a, b) => Boolean(a) && Boolean(b) && a.type === b.type && String(a.number) === String(b.number);
const clip = (text) => {
  const said = String(text ?? "").replace(/\s+/g, " ").trim();
  return said.length > EXCERPT ? `${said.slice(0, EXCERPT - 1)}…` : said;
};

export function createMemoryWhatsAppDossierBook() {
  return createMemoryJsonBook({ links: [] });
}

export function createFileWhatsAppDossierBook(path = DEFAULT_WHATSAPP_DOSSIERS_PATH) {
  return createFileJsonBook(path, { links: [] });
}

// issued: the documents issued (document-service listIssued: type, number,
// client's name); orders: the workshop's orders (number, client, finished);
// clientOf(number): the client sheet of a WhatsApp number, or null; pieces:
// where the photos, documents and voice notes received are kept
// (receipt-store.js), removed with their link.
export function createWhatsAppDossiers({ book = createMemoryWhatsAppDossierBook(), clock = () => new Date(), issued = async () => [], orders = async () => [], clientOf = async () => null, pieces = null }) {
  async function find(dossier) {
    const documents = await issued();
    return documents.find((entry) => entry.type === dossier.type && String(Number(entry.number)) === String(dossier.number)) ?? null;
  }

  // What a line of the inbox is about, and how sure the cockpit is.
  async function judge(line, links) {
    const from = line.number;
    const ours = line.direction === "out" || line.sender === "direction" || line.sender === "equipe";
    const sheet = ours ? null : await clientOf(from);
    const confirmedFor = (dossier) => links.some((link) => link.number === from && link.status === "confirme" && sameDossier(link.dossier, dossier));
    for (const named of dossiersNamed(line.text)) {
      const record = await find(named);
      if (!record) {
        continue;
      }
      const dossier = { type: named.type, number: named.number };
      if (ours) {
        return { dossier, status: "sur", reason: line.direction === "out" ? "nommé dans le message envoyé" : "nommé par la direction ou l'équipe" };
      }
      if (confirmedFor(dossier)) {
        return { dossier, status: "sur", reason: "déjà confirmé pour ce numéro" };
      }
      if (sheet && sameName(record.client, sheet.name)) {
        return { dossier, status: "sur", reason: `établi au nom de ${record.client}` };
      }
      return {
        dossier,
        status: "a_confirmer",
        reason: sheet ? `${dossierLabel(dossier)} est établi au nom de ${record.client || "un autre client"}, pas de ${sheet.name}` : `numéro sans fiche client ; ${dossierLabel(dossier)} est au nom de ${record.client || "un client"}`
      };
    }
    // Nothing named: the exchange of the same number goes on.
    const since = clock().getTime() - FOLLOW_HOURS * 3600 * 1000;
    const before = links.findLast((link) => link.number === from && link.dossier && link.status !== "detache" && Date.parse(link.at) >= since);
    if (before) {
      return { dossier: before.dossier, status: before.status === "a_confirmer" ? "a_confirmer" : "sur", reason: `suite de l'échange sur ${dossierLabel(before.dossier)}` };
    }
    // A client with one order in progress: most likely that one, to confirm.
    if (sheet && !ours) {
      const open = (await orders()).filter((order) => !order.finished && sameName(order.client, sheet.name));
      if (open.length === 1) {
        return { dossier: { type: "purchase_order", number: String(open[0].number) }, status: "a_confirmer", reason: "seule commande en cours de ce client" };
      }
    }
    return { dossier: null, status: "sur", reason: "" };
  }

  return Object.freeze({
    // A line the inbox kept (whatsapp-inbox.js): received, sent or held.
    async link(line) {
      if (!line?.id || !line.number) {
        return null;
      }
      const links = (await book.load()).links;
      const verdict = await judge(line, links);
      return book.change((state) => {
        if (state.links.some((link) => link.id === line.id)) {
          return null;
        }
        const link = {
          id: line.id,
          at: line.at ?? clock().toISOString(),
          number: line.number,
          direction: line.direction,
          sender: line.sender ?? null,
          type: line.type ?? "text",
          excerpt: clip(line.text),
          dossier: verdict.dossier ? { ...verdict.dossier, label: dossierLabel(verdict.dossier) } : null,
          status: verdict.status,
          reason: verdict.reason
        };
        state.links.push(link);
        if (state.links.length > MAX_LINKS) {
          state.links.splice(0, state.links.length - MAX_LINKS);
        }
        return link;
      });
    },

    // The file received with a message (a photo, a document, a voice note):
    // { id, name, mimeType, size }, or { error } when it could not be kept.
    async attach(id, piece) {
      return book.change((state) => {
        const link = state.links.find((entry) => entry.id === id);
        if (!link) {
          return null;
        }
        link.piece = { ...piece };
        return { ...link };
      });
    },

    // A piece kept, by its id, with the link it came with.
    async pieceOf(pieceId) {
      const link = (await book.load()).links.find((entry) => entry.piece?.id === pieceId);
      return link ? { piece: link.piece, link } : null;
    },

    // The links of some lines of the inbox, by their id.
    async of(ids) {
      const wanted = new Set(ids);
      return Object.fromEntries((await book.load()).links.filter((link) => wanted.has(link.id)).map((link) => [link.id, link]));
    },

    // Newest first. numbers: the WhatsApp numbers of a person; dossiers: some
    // documents ([{type, number}]); status: one of LINK_STATUSES.
    async list({ numbers = null, dossiers = null, status = null, limit = 100 } = {}) {
      const kept = (await book.load()).links.filter((link) => (!numbers || numbers.includes(link.number))
        && (!dossiers || dossiers.some((dossier) => sameDossier(link.dossier, dossier) && link.status !== "detache"))
        && (!status || link.status === status));
      return kept.reverse().slice(0, Math.max(1, Math.min(500, limit)));
    },

    // « confirmer » the document proposed, « changer » for another one,
    // « detacher » from any. The other lines of the same number waiting for
    // the same document follow the decision.
    async decide(id, { action, dossier = null, by = "direction" } = {}) {
      if (!DECISIONS.includes(action)) {
        throw new WhatsAppDossierError("Choisissez : confirmer, changer ou détacher.", "WHATSAPP_LINK_ACTION");
      }
      let chosen = null;
      if (action === "changer") {
        // « devis 172 » as written, or { type, number }.
        const named = typeof dossier === "string"
          ? dossiersNamed(dossier)[0] ?? null
          : DOSSIER_LABELS[dossier?.type] && /^\d{1,6}$/.test(String(dossier?.number ?? "")) ? { type: dossier.type, number: String(Number(dossier.number)) } : null;
        if (!named) {
          throw new WhatsAppDossierError("Indiquez le document : son type et son numéro (devis 172, BC 165…).", "WHATSAPP_LINK_DOSSIER");
        }
        const record = await find(named);
        if (!record) {
          throw new WhatsAppDossierError(`${dossierLabel(named)} n'existe pas au registre des documents.`, "WHATSAPP_LINK_UNKNOWN");
        }
        chosen = { ...named, label: dossierLabel(named) };
      }
      return book.change((state) => {
        const link = state.links.find((entry) => entry.id === id);
        if (!link) {
          throw new WhatsAppDossierError("Ce message n'est plus au journal WhatsApp.", "WHATSAPP_LINK_NOT_FOUND");
        }
        if (action !== "changer" && !link.dossier) {
          throw new WhatsAppDossierError("Ce message n'est rattaché à aucun document : choisissez-en un.", "WHATSAPP_LINK_DOSSIER");
        }
        const before = link.dossier;
        const group = link.status === "a_confirmer"
          ? state.links.filter((entry) => entry.number === link.number && entry.status === "a_confirmer" && sameDossier(entry.dossier, before))
          : [link];
        const at = clock().toISOString();
        for (const entry of group) {
          if (action === "changer") {
            entry.dossier = { ...chosen };
          }
          entry.status = action === "detacher" ? "detache" : "confirme";
          entry.reason = action === "detacher" ? `détaché de ${dossierLabel(before)} par ${by}` : `confirmé par ${by}`;
          entry.decidedBy = by;
          entry.decidedAt = at;
        }
        return { link: { ...link }, changed: group.length, before };
      });
    },

    // The company's retention (retention.js): what is older leaves for good.
    async purgeBefore(before) {
      const gone = await book.change((state) => {
        const old = state.links.filter((link) => link.at < before);
        state.links = state.links.filter((link) => link.at >= before);
        return old;
      });
      for (const link of gone.filter((entry) => entry.piece?.id)) {
        await pieces?.remove(link.piece.id);
      }
      return gone.length;
    }
  });
}

// The inbox, whose every line received, sent or held is linked as it is kept.
// The retention removes the links with the lines.
export function withDossiers(inbox, dossiers, { log = () => {} } = {}) {
  const linked = (keep) => async (...args) => {
    const line = await keep(...args);
    if (line) {
      await dossiers.link(line).catch(log);
    }
    return line;
  };
  return Object.freeze({
    ...inbox,
    receive: linked(inbox.receive),
    sent: linked(inbox.sent),
    hold: linked(inbox.hold),
    async purgeBefore(before) {
      const removed = await inbox.purgeBefore(before);
      await dossiers.purgeBefore(before).catch(log);
      return removed;
    }
  });
}
