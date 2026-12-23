import { CLIENT_STATUSES, ClientBookError, clientReference, clientView, searchClients } from "./client-book.js";
import { SALE_CHANNELS, frenchDay } from "./sales-book.js";

// The agents' tools on the clients' sheets (client-book.js). The Commercial
// and the Director keep them; Finance and the SAV read them. Each answers in
// the agents' words and never throws the book's own error.

const CLIENTS_TOOL = Object.freeze({
  type: "function",
  name: "clients",
  description: "Le fichier clients réel (CRM) : chercher un client ou un prospect par son nom, son téléphone, son e-mail, sa ville ou son numéro de fiche (C-001), ou ouvrir sa fiche complète avec ses coordonnées, sa source, son vendeur, son historique, ses devis (et où ils en sont), ses bons de commande et ses factures. À lire avant de répondre sur un client ; homonymes : lister et demander lequel.",
  parameters: {
    type: "object",
    additionalProperties: false,
    properties: {
      recherche: { type: "string", description: "Nom, téléphone, e-mail, ville, ou numéro de fiche (C-001) ; chaîne vide pour les plus récents." },
      fiche: { type: "string", description: "Le numéro de fiche (C-001) à ouvrir en entier ; chaîne vide pour chercher." }
    },
    required: ["recherche", "fiche"]
  }
});

const CLIENT_SHEET_TOOL = Object.freeze({
  type: "function",
  name: "fiche_client",
  description: `Ouvre ou complète la fiche d'un client ou d'un prospect sur ce que la direction ou le client a vraiment dit : « nouvelle cliente Mme Alami, 0661…, Marrakech, venue par Instagram ». Modifier ses coordonnées, son statut (${Object.keys(CLIENT_STATUSES).join(", ")}), noter ce qui a été dit, ou retirer la fiche (erreur, ou demande de la personne : loi 09-08). Ne jamais inventer un téléphone, une adresse, un e-mail ou un ICE : chaîne vide s'il n'est pas dit. Chercher d'abord avec clients : un même téléphone ou e-mail ne fait jamais deux fiches.`,
  parameters: {
    type: "object",
    additionalProperties: false,
    properties: {
      action: { type: "string", enum: ["ouvrir", "modifier", "noter", "retirer", "prospection_acceptee", "prospection_refusee"], description: "prospection_acceptee / prospection_refusee : la personne a DIT qu'elle accepte ou refuse de recevoir les offres de l'entreprise (loi 09-08) ; note dit comment elle l'a dit. Ne jamais le supposer." },
      fiche: { type: "string", description: "Numéro de la fiche (C-001) pour modifier, noter ou retirer ; chaîne vide pour ouvrir." },
      nom: { type: "string", description: "Nom du client ou de la société ; chaîne vide si non dit." },
      telephone: { type: "string", description: "Chaîne vide si non dit." },
      email: { type: "string", description: "Chaîne vide si non dit." },
      adresse: { type: "string", description: "Chaîne vide si non dite." },
      ville: { type: "string", description: "Chaîne vide si non dite." },
      ice: { type: "string", description: "ICE à 15 chiffres d'une société s'il est donné ; chaîne vide sinon." },
      source: { type: "string", description: `D'où vient le client : ${Object.keys(SALE_CHANNELS).join(", ")} ; chaîne vide si non dit.` },
      vendeur: { type: "string", description: "Qui suit ce client ; chaîne vide si non dit." },
      statut: { type: "string", description: `${Object.keys(CLIENT_STATUSES).join(", ")} ; chaîne vide pour le laisser. Un client qui a passé commande est client d'office.` },
      note: { type: "string", description: "noter : ce qui a été dit ; retirer : la raison ; prospection_* : comment la personne l'a dit ; sinon chaîne vide. Pour modifier, « - » efface un champ." }
    },
    required: ["action", "fiche", "nom", "telephone", "email", "adresse", "ville", "ice", "source", "vendeur", "statut", "note"]
  }
});

export const CLIENT_TOOLS = Object.freeze([CLIENTS_TOOL, CLIENT_SHEET_TOOL]);
export const CLIENT_TOOL_NAMES = Object.freeze(CLIENT_TOOLS.map((tool) => tool.name));

const AGENT_TOOLS = Object.freeze({
  commercial: CLIENT_TOOLS,
  finance: [CLIENTS_TOOL],
  after_sales: [CLIENTS_TOOL]
});

export function clientTools(context, agentId) {
  return (AGENT_TOOLS[agentId] ?? []).map((tool) => ({ tool, run: (args) => runClientTool(tool.name, args, context, agentId) }));
}

const text = (value) => (typeof value === "string" ? value.trim() : "");

export async function runClientTool(name, args, context, by) {
  const clients = context.books?.clients;
  if (!clients) {
    return { ok: false, erreur: "Le fichier clients n'est pas disponible : je n'ai pas l'information." };
  }
  try {
    if (name === CLIENTS_TOOL.name) {
      const view = await viewOf(context);
      if (text(args.fiche)) {
        return { ok: true, source: "fichier clients du cockpit (données réelles)", fiche: describeFull(view(await clients.get(args.fiche))) };
      }
      const found = searchClients(await clients.list(), text(args.recherche)).slice(0, 15);
      if (found.length === 0) {
        return { ok: true, info: text(args.recherche) ? `Aucune fiche ne correspond à « ${text(args.recherche)} » : je n'ai pas l'information. Ouvrir une fiche avec fiche_client si la direction donne ce client.` : "Le fichier clients est vide." };
      }
      return { ok: true, source: "fichier clients du cockpit (données réelles)", fiches: found.map((client) => describeShort(view(client))), ...(found.length > 1 && text(args.recherche) ? { a_preciser: "Plusieurs fiches : demander laquelle avant d'agir." } : {}) };
    }
    if (name === CLIENT_SHEET_TOOL.name) {
      const fields = { name: args.nom, phone: args.telephone, email: args.email, address: args.adresse, city: args.ville, ice: args.ice, source: args.source, seller: args.vendeur, status: args.statut, by };
      let client;
      if (args.action === "ouvrir") {
        client = await clients.add(fields);
      } else if (args.action === "modifier") {
        client = await clients.update(args.fiche, { ...fields, note: args.note });
      } else if (args.action === "noter") {
        client = await clients.note(args.fiche, args.note, { by });
      } else if (args.action === "prospection_acceptee" || args.action === "prospection_refusee") {
        client = await clients.setConsent(args.fiche, { consent: args.action === "prospection_acceptee" ? "accepte" : "refuse", source: args.note, by });
      } else if (args.action !== "retirer") {
        return { ok: false, erreur: "Action inconnue : ouvrir, modifier, noter, retirer, prospection_acceptee ou prospection_refusee." };
      } else if (context.mayRemove === false || (context.rights && !context.rights.can("clients", "supprimer"))) {
        return { ok: false, erreur: "Le rôle de la personne qui demande ne permet pas de retirer une fiche client." };
      } else {
        client = await clients.remove(args.fiche, { by, reason: args.note });
        await context.books.team?.log({ agent: "commercial", kind: "client", text: `Fiche ${clientReference(client.number)} retirée.`, ref: `client:${client.number}`, by }).catch(() => {});
        return { ok: true, retiree: clientReference(client.number) };
      }
      if (args.action === "ouvrir") {
        await context.books.team?.log({ agent: "commercial", kind: "client", text: `Fiche ${clientReference(client.number)} ouverte : ${client.name}.`, ref: `client:${client.number}`, by }).catch(() => {});
      }
      return { ok: true, fiche: describeShort((await viewOf(context))(client)) };
    }
    return { ok: false, erreur: `Outil client inconnu : ${name}.` };
  } catch (error) {
    if (error instanceof ClientBookError) {
      return { ok: false, erreur: error.message };
    }
    throw error;
  }
}

// Each sheet with what the documents say of it.
async function viewOf(context) {
  const today = context.clock ? context.clock() : new Date();
  const issued = typeof context.documentService?.listIssued === "function" ? await context.documentService.listIssued() : [];
  const followUps = context.books?.followUps;
  const [state, rules] = followUps ? await Promise.all([followUps.state(), typeof followUps.rules === "function" ? followUps.rules() : {}]) : [{}, {}];
  return (client) => clientView(client, issued, state, { today, validityDays: rules.validityDays ?? null });
}

function describeShort(view) {
  return [
    `${view.reference} ${view.name}`,
    view.statusLabel,
    phoneText(view.phone),
    view.email,
    view.city,
    view.sourceLabel && `venu par ${view.sourceLabel}`,
    view.seller && `suivi par ${view.seller}`,
    view.replyLanguage && view.replyLanguage !== "fr" && `LUI ÉCRIRE EN ${view.replyLanguageLabel.toUpperCase()}${view.replyLanguageChosen ? " (choix de la direction)" : " (la langue de ses messages)"}`,
    view.marketingConsent?.value === "refuse" && "REFUSE TOUTE PROSPECTION : aucun message d'offre ou de promotion",
    view.orders.length > 0 && `${view.orders.length} commande(s), ${money(view.totals.ordered)}`,
    view.totals.openQuotes > 0 && `${view.totals.openQuotes} devis ouvert(s)`
  ].filter(Boolean).join(" · ");
}

function describeFull(view) {
  return {
    fiche: describeShort(view),
    adresse: view.address || "non renseignée",
    ice: view.ice || undefined,
    prospect_reseaux: view.prospect || undefined,
    devis: view.quotes.map((quote) => `n° ${quote.number} du ${frenchDay(quote.date)} : ${quote.totalTtc === null ? "montant non lu" : money(quote.totalTtc)}, ${quote.stageLabel}`),
    commandes: view.orders.map((order) => `BC n° ${order.number} du ${frenchDay(order.date)} : ${order.totalTtc === null ? "montant non lu" : money(order.totalTtc)}`),
    factures: view.invoices.map((invoice) => `n° ${invoice.number} du ${frenchDay(invoice.date)} : ${invoice.totalTtc === null ? "montant non lu" : money(invoice.totalTtc)}`),
    totaux: `commandé ${money(view.totals.ordered)}, facturé ${money(view.totals.invoiced)} (avoirs déduits)`,
    historique: view.history.slice(-10).map((entry) => `${entry.at.slice(0, 10).split("-").reverse().join("/")} ${entry.by} : ${entry.text}`)
  };
}

function phoneText(number) {
  return /^212\d{9}$/.test(number ?? "") ? `0${number.slice(3)}` : number;
}

function money(value) {
  return `${new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value).replace(/[  ]/g, " ")} DH`;
}
