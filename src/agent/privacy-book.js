import { join } from "node:path";
import { DATA_DIR, createFileJsonBook, createMemoryJsonBook } from "./json-book.js";
import { frenchDay, isoDay } from "./sales-book.js";

// Personal data (loi 09-08, CDC section 14 ; cahier des charges plateforme,
// section 10) : what the company owes the people whose data it holds.
//
// - The requests of a person about their data (to read it, to have it
//   corrected, to oppose a use, to have it erased) : each is written when it
//   comes, with who asked and how, and closed with what was done. Nothing is
//   done by itself: erasing a sheet or correcting it stays a person's act, in
//   the registers that hold the data.
// - The register of the processing: what this cockpit really does with
//   personal data, read from its configuration, for the company to check and
//   to carry to its own declaration. It is a description of the tool, not
//   legal advice: what the company does outside the cockpit is not in it.

export const DEFAULT_PRIVACY_PATH = join(DATA_DIR, "privacy.json");
export const PRIVACY_REQUEST_KINDS = Object.freeze({
  acces: "Accès : lire les données détenues",
  rectification: "Rectification : corriger une donnée",
  opposition: "Opposition : refuser un usage (prospection)",
  suppression: "Suppression : effacer les données"
});
export const PRIVACY_REQUEST_STATUSES = Object.freeze({ ouverte: "à traiter", traitee: "traitée", refusee: "refusée" });
const MAX_TEXT = 600;

export class PrivacyBookError extends Error {
  constructor(message, code) {
    super(message);
    this.name = "PrivacyBookError";
    this.code = code;
  }
}

const EMPTY = { requests: [] };
const text = (value) => (typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "");

export function createMemoryPrivacyBook({ clock = () => new Date() } = {}) {
  return privacyBook(createMemoryJsonBook(EMPTY), clock);
}

// In the database when the cockpit has one (json-book.js), else in data/.
export function createFilePrivacyBook({ path = DEFAULT_PRIVACY_PATH, clock = () => new Date() } = {}) {
  return privacyBook(createFileJsonBook(path, EMPTY), clock);
}

function privacyBook(book, clock) {
  const today = () => isoDay(clock());
  const find = (state, reference) => {
    const number = text(reference).replace(/^n°\s*/i, "");
    const request = state.requests.find((entry) => String(entry.number) === number);
    if (!request) {
      throw new PrivacyBookError(`Aucune demande n° ${number || "?"} au registre.`, "PRIVACY_REQUEST_NOT_FOUND");
    }
    return request;
  };

  return Object.freeze({
    async requests() {
      const now = clock().getTime();
      const { requests } = await book.load();
      return requests.map((request) => ({
        ...request,
        kindLabel: PRIVACY_REQUEST_KINDS[request.kind],
        statusLabel: PRIVACY_REQUEST_STATUSES[request.status],
        // Days since it came, while it waits: the direction sees what is old.
        daysOpen: request.status === "ouverte" ? Math.max(0, Math.floor((now - new Date(`${request.receivedDay}T00:00:00Z`).getTime()) / 86_400_000)) : null
      })).sort((a, b) => (a.status === "ouverte") === (b.status === "ouverte") ? b.number - a.number : a.status === "ouverte" ? -1 : 1);
    },

    async record({ person, contact = "", kind, channel = "", detail = "", client = "", receivedDate = "", by = "direction" } = {}) {
      if (!text(person)) {
        throw new PrivacyBookError("Dire qui fait la demande (son nom, tel qu'il s'est présenté).", "PRIVACY_PERSON_MISSING");
      }
      if (!Object.hasOwn(PRIVACY_REQUEST_KINDS, kind)) {
        throw new PrivacyBookError(`Demande attendue : ${Object.keys(PRIVACY_REQUEST_KINDS).join(", ")}.`, "PRIVACY_KIND_UNKNOWN");
      }
      let receivedDay = today();
      if (text(receivedDate)) {
        receivedDay = isoDay(text(receivedDate));
        if (!receivedDay) {
          throw new PrivacyBookError(`Date illisible « ${text(receivedDate)} » : écrire JJ/MM/AAAA.`, "PRIVACY_DATE_INVALID");
        }
        if (receivedDay > today()) {
          throw new PrivacyBookError(`Le ${frenchDay(receivedDay)} n'est pas encore arrivé.`, "PRIVACY_DATE_FUTURE");
        }
      }
      return book.change((state) => {
        const request = {
          number: state.requests.reduce((highest, entry) => Math.max(highest, entry.number), 0) + 1,
          person: text(person).slice(0, 160),
          contact: text(contact).slice(0, 160),
          kind,
          channel: text(channel).slice(0, 80),
          detail: text(detail).slice(0, MAX_TEXT),
          client: text(client).toUpperCase().slice(0, 20),
          receivedDay,
          status: "ouverte",
          at: clock().toISOString(),
          by: text(by) || "direction",
          closed: null
        };
        state.requests.push(request);
        return { ...request };
      });
    },

    // What was done, or why it was refused: a request is never closed silent.
    async close(reference, { outcome, refused = false, by = "direction" } = {}) {
      if (!text(outcome)) {
        throw new PrivacyBookError(refused ? "Dire pourquoi la demande est refusée." : "Dire ce qui a été fait pour la personne.", "PRIVACY_OUTCOME_MISSING");
      }
      return book.change((state) => {
        const request = find(state, reference);
        if (request.status !== "ouverte") {
          throw new PrivacyBookError(`La demande n° ${request.number} est déjà ${PRIVACY_REQUEST_STATUSES[request.status]}.`, "PRIVACY_REQUEST_CLOSED");
        }
        request.status = refused ? "refusee" : "traitee";
        request.closed = { day: today(), at: clock().toISOString(), by: text(by) || "direction", outcome: text(outcome).slice(0, MAX_TEXT) };
        return { ...request };
      });
    }
  });
}

// The register of the processing, from the notice of the cockpit's real
// configuration (data-processing.js). A processing whose channel is not
// connected is listed as inactive rather than left out, so that the register
// does not change shape when a channel is switched on.
export function processingRegister(notice, { company = {}, cndpNumber = "", hostingCountry = "" } = {}) {
  const provider = (start) => notice.providers.find((entry) => entry.name.startsWith(start));
  const ai = notice.ai.active ? "OpenAI (IA), pour ce que la personne autorisée demande aux agents" : null;
  const host = "Hébergeur du cockpit";
  const conversations = notice.retention.conversationDays
    ? `${notice.retention.conversationDays} jours après le dernier message`
    : "aucune durée fixée par la direction";
  const kept = "tant que la fiche existe ; effacée sur décision de la direction ou demande de la personne";
  const recipients = (...names) => names.filter(Boolean);
  const processings = [
    {
      id: "clients",
      name: "Clients et prospects",
      purpose: "Répondre aux demandes, établir devis, commandes, factures et livraisons, relancer",
      people: "Clients, prospects et leurs contacts",
      data: ["nom", "téléphone", "e-mail", "adresse et ville", "ICE pour une société", "notes de suivi", "documents commerciaux à leur nom"],
      recipients: recipients("Personnel autorisé de l'entreprise", host, ai),
      retention: `Fiche : ${kept}. Documents émis : conservés (obligations comptables).`,
      active: true
    },
    {
      id: "whatsapp",
      name: "Messages WhatsApp",
      purpose: "Recevoir les demandes et y répondre, envoyer les documents validés",
      people: "Direction, collaborateurs et clients qui écrivent au numéro de l'entreprise",
      data: ["numéro de téléphone", "nom de profil", "texte des messages", "notes vocales transcrites", "pièces jointes"],
      recipients: recipients("Meta (WhatsApp Business)", host, ai),
      retention: `Journal WhatsApp et conversations : ${conversations}.`,
      active: provider("Meta")?.active === true
    },
    {
      id: "reseaux",
      name: "Messages et commentaires des réseaux sociaux",
      purpose: "Répondre aux messages privés et commentaires, qualifier les demandes",
      people: "Personnes qui écrivent à la page Instagram ou Facebook de l'entreprise",
      data: ["nom du compte", "texte des messages", "besoin exprimé", "téléphone s'il est donné"],
      recipients: recipients("Meta (Instagram, Facebook)", host, ai),
      retention: "Gardés jusqu'à leur suppression par la direction ; la durée de conservation des conversations ne les couvre pas.",
      active: provider("Meta")?.active === true
    },
    {
      id: "email",
      name: "E-mails de l'entreprise",
      purpose: "Lire les messages reçus à l'adresse de l'entreprise et y répondre",
      people: "Correspondants de l'entreprise",
      data: ["adresse e-mail", "nom", "texte et pièces jointes des messages"],
      recipients: recipients("Fournisseur de messagerie de l'entreprise", host, ai),
      retention: "Gardés jusqu'à leur suppression par la direction ; la durée de conservation des conversations ne les couvre pas.",
      active: provider("Fournisseur de messagerie")?.active === true
    },
    {
      id: "salaries",
      name: "Salariés",
      purpose: "Tenir l'équipe : présences, absences, congés, variables de paie sans montant",
      people: "Salariés de l'entreprise",
      data: ["nom", "poste", "date d'entrée", "numéro WhatsApp", "présences et absences avec un motif en un mot", "soldes de congés"],
      recipients: recipients("Direction", host),
      retention: "Tant que la personne est dans l'équipe, puis selon ce que la direction décide ; ni CIN, ni détail médical, ni salaire dans la fiche.",
      active: true
    },
    {
      id: "candidats",
      name: "Candidats",
      purpose: "Suivre un recrutement",
      people: "Candidats à un poste ouvert",
      data: ["nom", "numéro WhatsApp", "provenance", "une note"],
      recipients: recipients("Direction", host),
      retention: "Effacés sur demande ; signalés à effacer une fois le poste clos depuis plusieurs mois.",
      active: true
    },
    {
      id: "comptes",
      name: "Comptes des utilisateurs du cockpit",
      purpose: "Ouvrir une session, appliquer les droits de chacun, garder la trace des actions",
      people: "Direction et collaborateurs",
      data: ["nom", "e-mail ou identifiant", "rôle", "mot de passe sous forme d'empreinte", "secret de double authentification", "journal des actions"],
      recipients: recipients(host),
      retention: "Compte : tant qu'il est ouvert. Journal d'audit : conservé (preuve).",
      active: true
    }
  ];
  return {
    controller: {
      name: company.name ?? "",
      address: [...(company.addressLines ?? []), company.city].filter(Boolean).join(", "),
      contact: company.email ?? "",
      cndpNumber: cndpNumber || null,
      hostingCountry: hostingCountry || null
    },
    processings,
    security: [
      "accès par compte personnel, droits par rôle, double authentification par application",
      "journal d'audit de chaque action sensible",
      "sauvegardes chiffrées",
      "données d'une entreprise séparées de celles des autres"
    ],
    ai: notice.ai.active ? { provider: notice.ai.provider, storage: notice.ai.storage, decisions: notice.ai.decisions } : null,
    missing: [
      ...(cndpNumber ? [] : ["Numéro de déclaration ou d'autorisation CNDP : non renseigné sur ce cockpit (CNDP_NUMBER)."]),
      ...(hostingCountry ? [] : ["Pays d'hébergement des données : non renseigné sur ce cockpit (DATA_HOSTING_COUNTRY)."]),
      ...(notice.retention.conversationDays ? [] : ["Durée de conservation des conversations : non fixée dans la fiche de l'entreprise."])
    ],
    limits: "Ce registre décrit ce que fait ce cockpit, d'après sa configuration. Il ne couvre pas ce que l'entreprise traite ailleurs (papier, autres logiciels) et ne remplace pas l'avis d'un juriste ni les formalités auprès de la CNDP."
  };
}
