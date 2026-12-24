import { isEmailAddress } from "../integrations/email-smtp.js";
import { MESSAGE_KINDS } from "./whatsapp.js";

// The e-mails the agents prepare (cahier des charges WhatsApp, P2 « email »):
// the same validation centre as their WhatsApp messages. An e-mail waits in
// « Validations » with its address, its subject, its text and the documents
// of the register it joins; it leaves from the company's address once a
// person with the right to send validated it, or alone when an authorisation
// of the level 3 covers it. Nothing here sends.

export const MAX_EMAIL_DOCUMENTS = 5;
const MAX_SUBJECT = 200;
const MAX_TEXT = 20_000;

// The documents an e-mail may join, by the name the agents use.
export const EMAIL_DOCUMENT_TYPES = Object.freeze({
  devis: "quote",
  bon_de_commande: "purchase_order",
  facture: "invoice",
  bon_de_livraison: "delivery_note",
  avoir: "credit_note",
  recu_paiement: "payment_receipt"
});

export const EMAIL_MESSAGE_TOOL = Object.freeze({
  type: "function",
  name: "preparer_email",
  description: "Prépare un e-mail prêt à envoyer depuis l'adresse de l'entreprise (envoi d'un devis ou d'une facture, relance, information de retard, SAV…), avec les documents du registre à joindre en PDF. Il attend dans « Validations » du cockpit, où une personne autorisée le relit et l'envoie. À utiliser quand le destinataire a une adresse e-mail dans les données, ou quand la direction demande un e-mail ; sinon preparer_message_whatsapp. Un appel par destinataire.",
  parameters: {
    type: "object",
    additionalProperties: false,
    properties: {
      destinataire: { type: "string", description: "Nom du client ou du fournisseur." },
      email: { type: "string", description: "Son adresse e-mail si elle figure dans les données, sinon chaîne vide (la direction la complétera). Ne jamais l'inventer." },
      type: { type: "string", enum: MESSAGE_KINDS },
      objet: { type: "string", description: "L'objet de l'e-mail, court : « Devis n° 25 — votre projet »." },
      message: { type: "string", description: "Le texte exact de l'e-mail : poli, vouvoiement, signé au nom de l'entreprise. Il ne cite que ce que les données disent." },
      documents: {
        type: "array",
        description: "Les documents du registre à joindre (au plus 5), vide s'il n'y en a pas.",
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            type: { type: "string", enum: Object.keys(EMAIL_DOCUMENT_TYPES) },
            numero: { type: "string", description: "Son numéro, par exemple « 25 »." }
          },
          required: ["type", "numero"]
        }
      }
    },
    required: ["destinataire", "email", "type", "objet", "message", "documents"]
  }
});

export function normalizeEmailAddress(value) {
  const address = String(value ?? "").trim().toLowerCase();
  return address && isEmailAddress(address) ? address : null;
}

// The documents named, as the register knows them: { type, number }.
export function emailDocuments(list) {
  const seen = new Set();
  const documents = [];
  for (const entry of Array.isArray(list) ? list : []) {
    const type = EMAIL_DOCUMENT_TYPES[entry?.type] ?? (Object.values(EMAIL_DOCUMENT_TYPES).includes(entry?.type) ? entry.type : null);
    const number = String(entry?.numero ?? entry?.number ?? "").trim().replace(/^n°\s*/i, "").slice(0, 40);
    if (!type || !number || seen.has(`${type}:${number}`)) {
      continue;
    }
    seen.add(`${type}:${number}`);
    documents.push(Object.freeze({ type, number }));
  }
  return documents.slice(0, MAX_EMAIL_DOCUMENTS);
}

export function draftEmailMessage(args, { agent = "director" } = {}) {
  const message = typeof args.message === "string" ? args.message.trim().slice(0, MAX_TEXT) : "";
  const recipient = typeof args.destinataire === "string" ? args.destinataire.trim() : "";
  const subject = typeof args.objet === "string" ? args.objet.replace(/\s+/g, " ").trim().slice(0, MAX_SUBJECT) : "";
  if (message === "" || recipient === "" || subject === "") {
    return { ok: false, erreur: "Le destinataire, l'objet et le texte de l'e-mail sont obligatoires." };
  }
  return {
    ok: true,
    draft: Object.freeze({
      agent,
      recipient,
      channel: "email",
      kind: MESSAGE_KINDS.includes(args.type) ? args.type : "autre",
      email: normalizeEmailAddress(args.email),
      phone: null,
      subject,
      message,
      documents: emailDocuments(args.documents),
      link: null
    })
  };
}
