import { roundMoney } from "../documents/document-calculations.js";
import { HKIDS_DOCUMENT_TYPES } from "../documents/document-schema.js";
import { SPECIALISTS, SPECIALIST_IDS } from "./agent-team.js";
import { brandKitBriefing } from "../company/brand-kit.js";
import { CASH_CATEGORIES, CASH_METHODS, CONFIDENTIAL_CATEGORIES, CashBookError, OPENING_CATEGORY } from "./cash-book.js";
import { ANOMALY_STATUSES, ImprovementError, RULE_STATUSES, SEVERITIES, TASK_STATUSES, instructionGroups, rulesInstruction, taskBoard, taskMessageText, taskStatus } from "./improvement-book.js";
import { normalizeWhatsAppNumber, whatsAppLink } from "./whatsapp.js";
import { TeamBookError } from "./team-book.js";
import { quantityText as stockQuantity } from "./stock-book.js";
import { REPORT_AXES, UNLINKED, UNSET, commercialReport, describeRow } from "./commercial-report.js";
import { FOLLOW_UP_CHANNELS, QUOTE_STATES, SALE_CHANNELS, SalesBookError, frenchDay as salesDay, isoDay, quotePipeline, salesReport } from "./sales-book.js";

// The tools of Hiba's three requests of 09/11/2026, as the Director and its
// agents call them: the cash book Finance keeps, the anomalies each head of
// trade analyses into a rule, and the people the agents are tied to. Each
// handler answers in the agents' words and never throws a book's own error:
// the agent reads what went wrong and says it.

const CATEGORY_KEYS = [...new Set([...Object.keys(CASH_CATEGORIES.entree), ...Object.keys(CASH_CATEGORIES.sortie), OPENING_CATEGORY])];
const OWNERS = [...SPECIALIST_IDS, "director"];

export const CASH_RECORD_TOOL = Object.freeze({
  type: "function",
  name: "enregistrer_mouvement_caisse",
  description: "Enregistre au journal de caisse UNE entrée ou sortie d'argent annoncée par la direction (acompte reçu, achat payé, salaire versé…). Seulement un fait rapporté, jamais une estimation ni un paiement attendu. Renvoie le mouvement enregistré et le bilan du jour.",
  parameters: {
    type: "object",
    additionalProperties: false,
    properties: {
      sens: { type: "string", enum: ["entree", "sortie"], description: "entree = argent reçu ; sortie = argent payé." },
      montant: { type: "number", description: "Montant en dirhams, positif." },
      categorie: {
        type: "string",
        enum: CATEGORY_KEYS,
        description: [
          ...Object.entries(CASH_CATEGORIES.entree).map(([key, label]) => `${key} = ${label} (entrée)`),
          ...Object.entries(CASH_CATEGORIES.sortie).map(([key, label]) => `${key} = ${label} (sortie)`),
          `${OPENING_CATEGORY} = solde de départ de la caisse, quand la direction donne ce qu'il y a au départ (entrée)`
        ].join(" ; ")
      },
      libelle: { type: "string", description: "Ce que c'est, en quelques mots : « Acompte 60 % lit cabane », « Laque blanche 5 L »." },
      moyen: { type: "string", enum: Object.keys(CASH_METHODS), description: "Comment l'argent a circulé ; autre si non précisé." },
      tiers: { type: "string", description: "Qui a payé ou a été payé (client, fournisseur, salarié) ; chaîne vide si non précisé." },
      reference_devis: { type: "string", description: "Numéro du devis de la vente concernée ; chaîne vide sinon." },
      reference_bc: { type: "string", description: "Numéro du bon de commande concerné ; chaîne vide sinon." },
      campagne: { type: "string", description: "Pour une dépense publicite : la campagne qu'elle paie, telle que la direction la nomme (« rentrée 2026 », « Instagram lits cabane ») ; chaîne vide sinon. Ne jamais l'inventer." },
      date: { type: "string", description: "JJ/MM/AAAA seulement si le mouvement n'a pas eu lieu aujourd'hui ; chaîne vide sinon." },
      annonce_par: { type: "string", description: "Qui l'a annoncé (« Hiba », « Omar », « la direction »)." },
      confirme_doublon: { type: "boolean", description: "true seulement si la mission dit clairement que c'est un second paiement identique le même jour." },
      confidentiel: { type: "boolean", description: "true si la direction dit que cette dépense est confidentielle (un salaire l'est toujours) : seule la direction en verra le détail." }
    },
    required: ["sens", "montant", "categorie", "libelle", "moyen", "tiers", "reference_devis", "reference_bc", "campagne", "date", "annonce_par", "confirme_doublon", "confidentiel"]
  }
});

export const CASH_CANCEL_TOOL = Object.freeze({
  type: "function",
  name: "annuler_mouvement_caisse",
  description: "Annule un mouvement du journal de caisse enregistré par erreur. Il reste au journal, barré, avec la raison, et ne compte plus.",
  parameters: {
    type: "object",
    additionalProperties: false,
    properties: {
      numero: { type: "integer", description: "Le numéro du mouvement." },
      raison: { type: "string", description: "Pourquoi il est annulé." }
    },
    required: ["numero", "raison"]
  }
});

export const CASH_BALANCE_TOOL = Object.freeze({
  type: "function",
  name: "bilan_caisse",
  description: "Le bilan de caisse d'un jour (solde d'ouverture, entrées, sorties, solde de clôture, dont espèces et banque, et chaque mouvement) et le résumé du mois. À appeler pour « où en est la caisse », « bilan du jour », et pour tout point de situation.",
  parameters: {
    type: "object",
    additionalProperties: false,
    properties: {
      date: { type: "string", description: "JJ/MM/AAAA, ou chaîne vide pour aujourd'hui." },
      mois: { type: "string", description: "AAAA-MM, ou chaîne vide pour le mois de la date." }
    },
    required: ["date", "mois"]
  }
});

export const RECEIPT_TOOL = Object.freeze({
  type: "function",
  name: "joindre_justificatif",
  description: "Joint au journal de caisse le justificatif d'une dépense (photo du reçu, du ticket ou de la facture) que la direction a envoyé dans la conversation : la mission dit « justificatif : photo n° X ». Sans photo, ne pas appeler : demander le justificatif.",
  parameters: {
    type: "object",
    additionalProperties: false,
    properties: {
      numero: { type: "integer", description: "Le numéro du mouvement de caisse." },
      photo: { type: "integer", description: "Le numéro de la photo dans la conversation (photo n° X)." }
    },
    required: ["numero", "photo"]
  }
});

export const ANOMALIES_TOOL = Object.freeze({
  type: "function",
  name: "lister_anomalies",
  description: "Les anomalies de l'entreprise (étapes d'atelier bloquées ou en retard, problèmes signalés), leur cause quand elles sont analysées, les règles d'amélioration (actives, à valider par la direction), et les instructions de la direction découpées en tâches liées : T1, T2, T3… avec où en est chacune, ce qu'elle attend et ce qui la retient.",
  parameters: {
    type: "object",
    additionalProperties: false,
    properties: {
      statut: { type: "string", enum: ["ouvertes", "a_analyser", "analysee", "toutes"], description: "ouvertes = pas encore levées (par défaut)." }
    },
    required: ["statut"]
  }
});

export const ANALYSE_TOOL = Object.freeze({
  type: "function",
  name: "analyser_anomalie",
  description: "Enregistre la cause d'une anomalie et la règle qui empêchera qu'elle se reproduise. La règle est proposée à la direction et ne s'applique qu'une fois validée. Si une règle active couvre déjà la cause, la citer (regle_existante) : elle est alors marquée comme n'ayant pas suffi.",
  parameters: {
    type: "object",
    additionalProperties: false,
    properties: {
      anomalie: { type: "integer", description: "Numéro de l'anomalie." },
      cause: { type: "string", description: "La cause réelle, telle que les données la montrent." },
      regle_existante: { type: "integer", description: "Numéro d'une règle déjà active qui couvre cette cause ; 0 pour en proposer une nouvelle." },
      titre: { type: "string", description: "Nouvelle règle : son nom court (« Commander la laque à l'étude technique ») ; chaîne vide si regle_existante." },
      quand: { type: "string", description: "Nouvelle règle : quand elle s'applique (« à chaque BC avec finition laquée ») ; chaîne vide si regle_existante." },
      action: { type: "string", description: "Nouvelle règle : ce qui doit être fait, concrètement, et avant quand ; chaîne vide si regle_existante." },
      responsable: { type: "string", enum: OWNERS, description: "L'agent qui applique la règle." }
    },
    required: ["anomalie", "cause", "regle_existante", "titre", "quand", "action", "responsable"]
  }
});

export const REPORT_ANOMALY_TOOL = Object.freeze({
  type: "function",
  name: "signaler_anomalie",
  description: "Enregistre un problème que la direction rapporte (client mécontent, fournisseur en retard, erreur de livraison, paiement oublié…) pour qu'il soit analysé et ne se reproduise pas. Les retards et blocages du carnet d'atelier sont déjà détectés seuls.",
  parameters: {
    type: "object",
    additionalProperties: false,
    properties: {
      fait: { type: "string", description: "Ce qui s'est passé, précisément (qui, quoi, quand)." },
      domaine: { type: "string", enum: ["atelier", "achats", "commercial", "finance", "sav", "autre"] },
      numero_bc: { type: "string", description: "Bon de commande concerné ; chaîne vide sinon." },
      responsable: { type: "string", enum: OWNERS, description: "L'agent responsable du domaine, qui analysera." },
      gravite: { type: "string", enum: Object.keys(SEVERITIES), description: "haute : client ou argent en jeu, ou production arrêtée (la direction est prévenue tout de suite) ; moyenne par défaut." }
    },
    required: ["fait", "domaine", "numero_bc", "responsable", "gravite"]
  }
});

export const LINK_MEMBER_TOOL = Object.freeze({
  type: "function",
  name: "relier_responsable",
  description: "Relie un agent à la vraie personne de l'équipe qui en est responsable (« Youssef, le chef d'atelier, s'occupe de la production, son numéro est 06… ») : elle recevra les tâches de cet agent par WhatsApp et lui rendra compte. Nom vide pour défaire le lien.",
  parameters: {
    type: "object",
    additionalProperties: false,
    properties: {
      agent: { type: "string", enum: SPECIALIST_IDS, description: SPECIALIST_IDS.map((id) => `${id} = ${SPECIALISTS[id].label}`).join(" ; ") },
      nom: { type: "string" },
      role: { type: "string", description: "Sa fonction (« chef d'atelier ») ; chaîne vide si non dite." },
      telephone: { type: "string", description: "Son numéro WhatsApp tel que donné ; chaîne vide si non donné. Ne jamais l'inventer." }
    },
    required: ["agent", "nom", "role", "telephone"]
  }
});

// The Commercial's report and follow-ups, on the quotes the cockpit issued.
export const SALES_REPORT_TOOL = Object.freeze({
  type: "function",
  name: "bilan_commercial",
  description: "Bilan commercial chiffré et vérifiable d'une période, calculé sur les documents générés par le cockpit : devis émis, ventes signées (devis → BC), taux de transformation, devis perdus et pourquoi, devis ouverts, devis à relancer (sans nouvelles depuis 5 jours ou plus) et livraisons en retard. Chaque chiffre cite ses numéros de documents. À appeler pour « le bilan commercial », « quels devis relancer », « où en sont les ventes ».",
  parameters: {
    type: "object",
    additionalProperties: false,
    properties: {
      du: { type: "string", description: "Début JJ/MM/AAAA ; chaîne vide pour le mois en cours." },
      au: { type: "string", description: "Fin JJ/MM/AAAA ; chaîne vide pour le mois en cours." }
    },
    required: ["du", "au"]
  }
});

export const FOLLOW_UP_TOOL = Object.freeze({
  type: "function",
  name: "enregistrer_relance",
  description: "Enregistre une relance FAITE d'un devis (« j'ai relancé Mme Alami pour le devis 170 au téléphone, elle réfléchit »), un devis refusé par le client (perdu, avec le motif), ou un devis remis au client pour la première fois (envoi : « j'ai envoyé le devis 170 sur WhatsApp »). Seulement pour un fait annoncé : un message préparé n'est ni une relance faite ni un envoi.",
  parameters: {
    type: "object",
    additionalProperties: false,
    properties: {
      devis: { type: "string", description: "Numéro du devis." },
      canal: { type: "string", enum: Object.keys(FOLLOW_UP_CHANNELS) },
      date: { type: "string", description: "Jour de la relance JJ/MM/AAAA ; chaîne vide pour aujourd'hui." },
      note: { type: "string", description: "Ce que le client a répondu ; chaîne vide sinon." },
      perdu: { type: "boolean", description: "true si le client refuse le devis." },
      motif: { type: "string", description: "Pourquoi le devis est perdu (obligatoire si perdu) ; chaîne vide sinon." },
      envoi: { type: "boolean", description: "true si c'est l'envoi du devis au client, et non une relance." }
    },
    required: ["devis", "canal", "date", "note", "perdu", "motif", "envoi"]
  }
});

// The complete commercial report (commercial-report.js): by product,
// channel, client, seller and campaign, against the period before and the
// month's target.
export const COMMERCIAL_ANALYSIS_TOOL = Object.freeze({
  type: "function",
  name: "analyse_commerciale",
  description: "Rapport commercial complet et vérifiable d'une période : prospects, devis émis, taux de transformation, CA commandé, CA facturé (avoirs déduits) et CA encaissé, trois chiffres séparés, comparés à la période précédente de même durée et à l'objectif du mois ; analysés par produit, canal, client, vendeur ou campagne. Chaque chiffre cite ses documents. À appeler pour « quels produits se vendent le mieux », « d'où viennent mes clients », « pourquoi les ventes ont baissé », « où en est l'objectif ».",
  parameters: {
    type: "object",
    additionalProperties: false,
    properties: {
      du: { type: "string", description: "Début JJ/MM/AAAA ; chaîne vide pour le mois en cours." },
      au: { type: "string", description: "Fin JJ/MM/AAAA ; chaîne vide pour le mois en cours." },
      axe: { type: "string", enum: ["produit", "canal", "client", "vendeur", "campagne", "tous"], description: "L'axe d'analyse ; tous pour chacun." }
    },
    required: ["du", "au", "axe"]
  }
});

export const ATTRIBUTE_QUOTE_TOOL = Object.freeze({
  type: "function",
  name: "qualifier_devis",
  description: `Note d'où vient une vente, seulement quand la direction ou le Commercial le dit (« le devis 170 vient d'Instagram, campagne rentrée scolaire, vendu par Nadia ») : canal (${Object.keys(SALE_CHANNELS).join(", ")}), vendeur, campagne. Jamais deviné : un champ non dit reste vide.`,
  parameters: {
    type: "object",
    additionalProperties: false,
    properties: {
      devis: { type: "string", description: "Numéro du devis." },
      canal: { type: "string", description: `Un de : ${Object.keys(SALE_CHANNELS).join(", ")} ; chaîne vide si non dit ; « - » pour l'effacer.` },
      vendeur: { type: "string", description: "Prénom de la personne qui a vendu ; chaîne vide si non dit." },
      campagne: { type: "string", description: "Nom de la campagne (publicité, promotion, salon) ; chaîne vide si non dite." }
    },
    required: ["devis", "canal", "vendeur", "campagne"]
  }
});

export const SALES_TARGET_TOOL = Object.freeze({
  type: "function",
  name: "objectif_commercial",
  description: "Fixe, seulement quand la DIRECTION le dit, l'objectif de CA commandé d'un mois (« objectif de 100 000 DH de ventes en décembre ») ; montant vide ou 0 pour l'enlever. analyse_commerciale le compare ensuite aux ventes signées.",
  parameters: {
    type: "object",
    additionalProperties: false,
    properties: {
      mois: { type: "string", description: "MM/AAAA ; chaîne vide pour le mois en cours." },
      montant: { type: "string", description: "Montant TTC en DH." }
    },
    required: ["mois", "montant"]
  }
});

export async function commercialAnalysisFor(args, { books, documentService, social = null, clock = () => new Date() }) {
  const today = clock();
  const month = isoDay(today).slice(0, 7);
  const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
  const from = isoDay(text(args.du)) ?? `${month}-01`;
  const to = isoDay(text(args.au)) ?? `${month}-${String(last).padStart(2, "0")}`;
  if (from > to) {
    return { ok: false, erreur: "Le début de la période est après sa fin." };
  }
  const [issued, followUps, entries, prospects] = await Promise.all([
    documentService.listIssued(),
    books.followUps.state(),
    books.cash?.entries?.() ?? [],
    social?.prospects?.({ limit: 5000 }).catch(() => []) ?? []
  ]);
  const report = commercialReport({ issued, followUps, entries, prospects, from, to, today, days: books.followUps.days });
  const axes = text(args.axe) && text(args.axe) !== "tous" ? [text(args.axe)] : Object.keys(REPORT_AXES);
  const variation = (now, before) => (before === 0 ? (now === 0 ? "stable" : "nouveau") : `${now >= before ? "+" : ""}${Math.round(((now - before) / before) * 100)} %`);
  const t = report.totals;
  const p = report.previous.totals;
  return {
    ok: true,
    periode: `du ${salesDay(from)} au ${salesDay(to)}`,
    periode_precedente: `du ${salesDay(report.previous.from)} au ${salesDay(report.previous.to)}`,
    source: "documents générés par le cockpit (devis, BC, factures, avoirs), journal de caisse (acomptes, soldes, ventes au comptant), fiches prospects des réseaux ; un document fait hors cockpit n'est pas compté",
    totaux: {
      prospects: `${t.prospects} (avant : ${p.prospects})`,
      devis_emis: `${t.issued.count} pour ${formatDh(t.issued.totalTtc)} (avant : ${p.issued.count} pour ${formatDh(p.issued.totalTtc)})`,
      taux_de_transformation: t.conversion === null ? "aucun devis émis" : `${t.conversion} % (avant : ${p.conversion === null ? "aucun devis" : `${p.conversion} %`})`,
      ca_commande: `${formatDh(t.signed.totalTtc)}, ${t.signed.count} BC, ${variation(t.signed.totalTtc, p.signed.totalTtc)} (avant : ${formatDh(p.signed.totalTtc)}) — ${t.signed.refs.join(", ") || "aucun"}`,
      ca_facture: `${formatDh(t.invoiced.totalTtc)}, ${variation(t.invoiced.totalTtc, p.invoiced.totalTtc)} (avant : ${formatDh(p.invoiced.totalTtc)}) — ${t.invoiced.refs.join(", ") || "aucun"}`,
      ca_encaisse: `${formatDh(t.paid.total)}, ${variation(t.paid.total, p.paid.total)} (avant : ${formatDh(p.paid.total)})`,
      devis_perdus: `${t.lost.count} pour ${formatDh(t.lost.totalTtc)}`,
      depense_publicitaire: t.adSpend.total > 0
        ? `${formatDh(t.adSpend.total)} (avant : ${formatDh(p.adSpend.total)})${t.costPerLead === null ? "" : `, coût par prospect ${formatDh(t.costPerLead)}`}${t.costPerSale === null ? "" : `, coût par commande ${formatDh(t.costPerSale)}`}`
        : "aucune dépense de publicité au journal de caisse sur la période (catégorie publicite, avec sa campagne)"
    },
    objectif: report.objective ? `${formatDh(report.objective.target)} de CA commandé pour ${salesDay(`${report.objective.month}-01`).slice(3)} : ${formatDh(report.objective.achieved)} atteints, soit ${report.objective.percent} %` : "aucun objectif fixé pour cette période (objectif_commercial quand la direction en donne un)",
    analyse: Object.fromEntries(axes.map((axis) => [axis, report.axes[axis].map((row) => `${row.label} : ${describeRow(row)}${row.signed.refs.length > 0 ? ` [${row.signed.refs.join(", ")}]` : ""}`)])),
    ...(report.unattributed.quotes.length > 0 ? { canal_inconnu: `devis n° ${report.unattributed.quotes.slice(0, 15).join(", ")} : canal non renseigné (qualifier_devis quand on le sait ; ne jamais le deviner)` } : {}),
    rappel: `« ${UNLINKED} » : facture ou encaissement sans devis du cockpit ; « ${UNSET} » : information jamais donnée.`
  };
}

export async function attributeQuote(args, { books, documentService, clock = () => new Date() }, by) {
  const number = text(args.devis);
  const quote = quotePipeline(await documentService.listIssued(), await books.followUps.state(), { today: clock() }).find((entry) => entry.number === number);
  if (!quote) {
    return { ok: false, erreur: `Aucun devis n° ${number} n'a été généré par le cockpit : je n'ai pas l'information.` };
  }
  try {
    const saved = await books.followUps.attribute(number, { channel: text(args.canal), seller: text(args.vendeur), campaign: text(args.campagne) }, { by });
    const line = `Devis n° ${number} (${quote.client}) : canal ${saved.channel ? SALE_CHANNELS[saved.channel] : UNSET}, vendeur ${saved.seller || UNSET}, campagne ${saved.campaign || `${UNSET}e`}.`;
    await books.team?.log({ agent: "commercial", kind: "equipe", text: line, ref: `devis:${number}`, by }).catch(() => {});
    return { ok: true, enregistre: line };
  } catch (error) {
    if (error instanceof SalesBookError) {
      return { ok: false, erreur: error.message };
    }
    throw error;
  }
}

export async function setSalesTarget(args, { books, clock = () => new Date() }, by) {
  const given = text(args.mois);
  const match = /^(\d{1,2})\/(\d{4})$/.exec(given);
  const month = given ? (match ? `${match[2]}-${match[1].padStart(2, "0")}` : given) : isoDay(clock()).slice(0, 7);
  try {
    const targets = await books.followUps.setTarget(month, text(args.montant), { by });
    const set = targets[month];
    return { ok: true, enregistre: set ? `Objectif de CA commandé ${salesDay(`${month}-01`).slice(3)} : ${formatDh(set.amount)}.` : `Objectif de ${salesDay(`${month}-01`).slice(3)} retiré.` };
  } catch (error) {
    if (error instanceof SalesBookError) {
      return { ok: false, erreur: error.message };
    }
    throw error;
  }
}

export function salesTools(context, agentId) {
  return [
    { tool: SALES_REPORT_TOOL, run: (args) => salesReportFor(args, context) },
    { tool: COMMERCIAL_ANALYSIS_TOOL, run: (args) => commercialAnalysisFor(args, context) },
    { tool: ATTRIBUTE_QUOTE_TOOL, run: (args) => attributeQuote(args, context, agentId) },
    { tool: FOLLOW_UP_TOOL, run: (args) => recordFollowUp(args, context, agentId) }
  ];
}

export async function salesReportFor(args, { books, documentService, workshop = null, clock = () => new Date() }) {
  const today = clock();
  const month = isoDay(today).slice(0, 7);
  const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
  const from = isoDay(text(args.du)) ?? `${month}-01`;
  const to = isoDay(text(args.au)) ?? `${month}-${String(last).padStart(2, "0")}`;
  const report = salesReport(await documentService.listIssued(), await books.followUps.state(), {
    from, to, today, days: books.followUps.days, workshopOrders: workshop ? await workshop.book() : []
  });
  // The commercial alerts still open (expired quote, discount over the
  // ceiling, margin under the floor, order not matching its quote, client
  // written several ways), as the improvement book keeps them.
  const alerts = books.improvement ? (await books.improvement.state()).anomalies.filter((anomaly) => anomaly.source === "commercial" && anomaly.status !== "levee") : [];
  const rules = typeof books.followUps.rules === "function" ? await books.followUps.rules() : {};
  return {
    ok: true,
    periode: `du ${salesDay(from)} au ${salesDay(to)}`,
    source: "documents générés par le cockpit et relances enregistrées ; un devis fait à la main hors cockpit n'est pas compté",
    devis_emis: { nombre: report.issued.count, montant_ttc: formatDh(report.issued.totalTtc), numeros: report.issued.numbers },
    ventes_signees: { nombre: report.signed.count, montant_ttc: formatDh(report.signed.totalTtc), documents: report.signed.pairs },
    taux_de_transformation: report.conversion === null ? "aucun devis émis dans la période" : `${report.conversion} % des devis émis dans la période sont commandés`,
    devis_perdus: { nombre: report.lost.count, montant_ttc: formatDh(report.lost.totalTtc), motifs: report.lost.quotes.map((quote) => `devis ${quote.number} : ${quote.reason}`) },
    devis_ouverts: { nombre: report.open.count, montant_ttc: formatDh(report.open.totalTtc), numeros: report.open.numbers },
    a_relancer: report.toFollowUp.map(describeQuote),
    livraisons_en_retard: report.lateDeliveries.map((order) => `BC ${order.number} (${order.client}) prévue le ${salesDay(order.plannedDate)}`),
    ...(report.unknownAmounts.length > 0 ? { montants_inconnus: `devis n° ${report.unknownAmounts.join(", ")} : montant illisible, non compté` } : {}),
    regle_de_relance: `un devis ouvert sans nouvelles depuis ${report.followUpDays} jours est à relancer ; depuis ${report.followUpDays * 2} jours, la direction est prévenue`,
    alertes_commerciales: alerts.length > 0 ? alerts.map((anomaly) => `anomalie n° ${anomaly.number} (gravité ${anomaly.severity}) : ${anomaly.fact}`) : "aucune",
    regles_commerciales: {
      validite_devis: Number.isFinite(rules.validityDays) ? `${rules.validityDays} jours` : "non fixée : pas d'alerte de devis expiré",
      remise_maximale: Number.isFinite(rules.maxDiscountPercent) ? `${rules.maxDiscountPercent} %` : "non fixée : pas d'alerte de remise",
      marge_minimale: Number.isFinite(rules.marginFloorPercent) ? `${rules.marginFloorPercent} %` : "non fixée : pas d'alerte de marge",
      delai_de_confirmation: Number.isFinite(rules.confirmationDays) ? `${rules.confirmationDays} jours pour recevoir l'acompte d'une commande` : "non fixé : pas d'alerte de commande non confirmée"
    }
  };
}

function describeQuote(quote) {
  const last = quote.followUps.at(-1);
  return {
    devis: quote.number,
    client: quote.client,
    montant_ttc: quote.totalTtc === null ? "inconnu" : formatDh(quote.totalTtc),
    emis_le: salesDay(quote.date),
    sans_nouvelles_depuis: `${quote.daysSilent} jours`,
    derniere_relance: last ? `${salesDay(last.day)} par ${FOLLOW_UP_CHANNELS[last.channel]}${last.note ? ` : ${last.note}` : ""}` : "aucune",
    urgence: quote.level === 2 ? "en retard : la direction est prévenue" : "à relancer"
  };
}

export async function recordFollowUp(args, { books, documentService, clock = () => new Date() }, by) {
  const number = text(args.devis);
  try {
    const quote = quotePipeline(await documentService.listIssued(), await books.followUps.state(), { today: clock() }).find((entry) => entry.number === number);
    if (!quote) {
      return { ok: false, erreur: `Aucun devis n° ${number} n'a été généré par le cockpit : je n'ai pas l'information.` };
    }
    if (quote.status === "commande") {
      return { ok: false, erreur: `Le devis n° ${number} est déjà commandé (BC n° ${quote.order.number}) : plus de relance à faire.` };
    }
    if (args.envoi === true && args.perdu !== true) {
      const sent = await books.followUps.markSent(number, { channel: text(args.canal) || "autre", day: text(args.date), by });
      const line = `Devis n° ${number} (${quote.client}) remis au client par ${FOLLOW_UP_CHANNELS[sent.channel]} le ${sent.day.split("-").reverse().join("/")}.`;
      await books.team.log({ agent: "commercial", kind: "relance", text: line, ref: `devis:${number}`, by });
      return { ok: true, enregistre: line, statut: "envoyé" };
    }
    await books.followUps.record(number, { channel: text(args.canal) || "autre", day: text(args.date), note: text(args.note), lost: args.perdu === true, reason: text(args.motif), by });
    const line = args.perdu === true
      ? `Devis n° ${number} (${quote.client}) perdu : ${text(args.motif)}.`
      : `Relance du devis n° ${number} (${quote.client}) par ${FOLLOW_UP_CHANNELS[text(args.canal) || "autre"]}${text(args.note) ? ` : ${text(args.note)}` : ""}.`;
    await books.team.log({ agent: "commercial", kind: "relance", text: line, ref: `devis:${number}`, by });
    return { ok: true, enregistre: line, statut: QUOTE_STATES[args.perdu === true ? "perdu" : "ouvert"] };
  } catch (error) {
    if (error instanceof SalesBookError) {
      return { ok: false, erreur: error.message };
    }
    throw error;
  }
}

// The direction gives an anomaly to a trade and a person, and follows it.
export const ASSIGN_TASK_TOOL = Object.freeze({
  type: "function",
  name: "assigner_tache",
  description: "Confie une anomalie à un métier et à une personne, avec une échéance (« assigne l'anomalie 4 à la production, Samir, pour le 25/11 »). Le message qui prévient la personne sur WhatsApp attend la validation d'une personne autorisée dans le centre de validation ; elle répond ensuite quand elle l'accepte, quand elle est bloquée, puis quand c'est terminé, avec une preuve. Seulement sur décision de la direction.",
  parameters: {
    type: "object",
    additionalProperties: false,
    properties: {
      anomalie: { type: "string", description: "Numéro de l'anomalie (c'est aussi le numéro de la tâche)." },
      agent: { type: "string", enum: OWNERS, description: "Le métier responsable." },
      personne: { type: "string", description: "Qui s'en charge ; chaîne vide pour la personne reliée à ce métier." },
      telephone: { type: "string", description: "Son numéro WhatsApp s'il est donné ; chaîne vide sinon." },
      echeance: { type: "string", description: "Date limite JJ/MM/AAAA." },
      gravite: { type: "string", enum: ["", ...Object.keys(SEVERITIES)], description: "Nouvelle gravité si la direction la donne ; chaîne vide sinon." },
      consigne: { type: "string", description: "Ce qu'il faut faire, si la direction le dit ; chaîne vide sinon." }
    },
    required: ["anomalie", "agent", "personne", "telephone", "echeance", "gravite", "consigne"]
  }
});

// An instruction of the direction with several actions, some waiting for
// others (CDC section 3: « demande à la production où en est la commande 165,
// vérifie le règlement avec la comptabilité et informe le client après ma
// validation »): one task per action, linked.
export const LINKED_TASKS_TOOL = Object.freeze({
  type: "function",
  name: "decouper_en_taches",
  description: "Découpe une instruction de la direction en tâches liées, une par action distincte, chacune confiée à un métier et à une personne (ou au client), et dont certaines attendent la fin d'autres (« informe le client après » attend les réponses). Les tâches sans attente partent en validation tout de suite ; une tâche qui attend est préparée par son agent avec les réponses des tâches dont elle dépend, puis validée par la direction. Un message au client attend toujours au moins une tâche. À n'utiliser que quand la direction demande des actions à des personnes (« demande à… », « vérifie avec… », « informe… ») ; pour une question à laquelle tes données répondent, réponds toi-même.",
  parameters: {
    type: "object",
    additionalProperties: false,
    properties: {
      instruction: { type: "string", description: "L'instruction de la direction, telle qu'elle l'a donnée." },
      commande: { type: "string", description: "Numéro de la commande ou du dossier concerné ; chaîne vide sinon." },
      taches: {
        type: "array",
        minItems: 1,
        maxItems: 8,
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            etiquette: { type: "string", description: "T1, T2, T3… dans l'ordre." },
            agent: { type: "string", enum: OWNERS, description: "Le métier qui porte la tâche (commercial pour un message au client)." },
            destinataire: { type: "string", enum: ["equipe", "client"], description: "equipe = une personne de l'entreprise qui exécute et répond ; client = un message au client, rédigé quand les tâches attendues ont répondu." },
            personne: { type: "string", description: "Qui s'en charge (ou le nom du client) ; chaîne vide pour la personne reliée au métier." },
            telephone: { type: "string", description: "Son numéro WhatsApp s'il est donné ; chaîne vide sinon." },
            demande: { type: "string", description: "Ce que la tâche demande, précis : « Dire où en est la commande 165 et sa date de livraison »." },
            depend_de: { type: "array", items: { type: "string" }, description: "Les étiquettes des tâches qu'elle attend (« T1 », « T2 ») ; liste vide si aucune." },
            echeance: { type: "string", description: "Date limite JJ/MM/AAAA." },
            priorite: { type: "string", enum: Object.keys(SEVERITIES) }
          },
          required: ["etiquette", "agent", "destinataire", "personne", "telephone", "demande", "depend_de", "echeance", "priorite"]
        }
      }
    },
    required: ["instruction", "commande", "taches"]
  }
});

export async function createLinkedTasks(args, context, by) {
  const { books } = context;
  const list = Array.isArray(args.taches) ? args.taches : [];
  const labels = list.map((entry) => text(entry.etiquette).toUpperCase());
  if (list.length === 0) {
    return { ok: false, erreur: "Aucune tâche à créer." };
  }
  if (new Set(labels).size !== labels.length || labels.some((label) => !label)) {
    return { ok: false, erreur: "Chaque tâche a sa propre étiquette (T1, T2…)." };
  }
  // A task waits only for tasks before it: no loop, and each exists when it is created.
  for (const [index, entry] of list.entries()) {
    const unknown = (entry.depend_de ?? []).map((label) => text(label).toUpperCase()).filter((label) => !labels.slice(0, index).includes(label));
    if (unknown.length > 0) {
      return { ok: false, erreur: `${labels[index]} attend ${unknown.join(", ")}, qui doit venir avant elle dans la liste.` };
    }
    if (entry.destinataire === "client" && (entry.depend_de ?? []).length === 0) {
      return { ok: false, erreur: `${labels[index]} : un message au client qui n'attend aucune tâche se prépare avec preparer_message_whatsapp.` };
    }
  }
  const outcome = context.outcome ?? null;
  const numbers = {};
  const created = [];
  try {
    for (const [index, entry] of list.entries()) {
      const agent = OWNERS.includes(entry.agent) ? entry.agent : "director";
      const client = entry.destinataire === "client";
      const member = client ? null : await books.team.member(agent);
      const given = text(entry.telephone) ? normalizeWhatsAppNumber(text(entry.telephone)) : "";
      if (given === null) {
        return { ok: false, erreur: `${labels[index]} : numéro WhatsApp illisible.`, creees: created };
      }
      const person = text(entry.personne) || member?.name || "";
      const phone = given || (client ? "" : !text(entry.personne) || text(entry.personne) === member?.name ? member?.phone ?? "" : "");
      const anomaly = await books.improvement.createTask({
        fact: text(entry.demande),
        agent,
        person,
        phone,
        dueDate: text(entry.echeance),
        severity: SEVERITIES[entry.priorite] ? entry.priorite : "moyenne",
        orderNumber: text(args.commande),
        by,
        validated: !outcome,
        group: { id: created[0]?.numero ? String(created[0].numero) : "", instruction: text(args.instruction) },
        dependsOn: (entry.depend_de ?? []).map((label) => numbers[text(label).toUpperCase()]),
        client
      });
      numbers[labels[index]] = anomaly.number;
      const waiting = anomaly.task.waitingFor?.length > 0;
      if (!client && !waiting && anomaly.task.status === "a_valider" && outcome) {
        const message = taskMessageText(anomaly);
        outcome.messages = [...(outcome.messages ?? []).filter((draft) => draft.task !== anomaly.number), { agent: SPECIALISTS[agent] ? agent : "director", recipient: person || anomaly.task.phone, kind: "tache_equipe", phone: anomaly.task.phone, message, link: whatsAppLink(anomaly.task.phone, message), task: anomaly.number, priority: anomaly.severity === "haute" ? "haute" : "normale" }];
      }
      created.push({
        etiquette: labels[index],
        numero: anomaly.number,
        pour: `${person || (client ? "le client" : agent)}${client ? " (client)" : ` (${SPECIALISTS[agent]?.label ?? agent})`}`,
        etat: waiting
          ? `attend les tâches n° ${anomaly.task.waitingFor.join(", ")} ; ${client ? "le message au client sera rédigé avec leurs réponses, puis validé par la direction" : "son message partira en validation avec leurs réponses"}`
          : anomaly.task.status === "a_valider" ? (phone ? "message en attente dans le centre de validation" : "sans numéro WhatsApp : à remettre en main propre")
            : phone ? "message WhatsApp demandé" : "sans numéro WhatsApp : à remettre en main propre"
      });
    }
    await books.team.log({ agent: "director", kind: "amelioration", text: `Instruction découpée en ${created.length} tâches liées : ${created.map((entry) => `n° ${entry.numero}`).join(", ")}.`, ref: `anomalie:${created[0].numero}`, by });
    return {
      ok: true,
      taches: created,
      rappel: "Rien n'est envoyé sans validation. Présente les tâches avec leur numéro et ce que chacune attend ; ne dis jamais qu'un message est parti ou qu'une réponse est arrivée."
    };
  } catch (error) {
    return { ...bookError(error), ...(created.length > 0 ? { creees: created } : {}) };
  }
}

export const TASK_TOOL = Object.freeze({
  type: "function",
  name: "suivre_tache",
  description: "Enregistre où en est une tâche, pour un fait annoncé : acceptée, en cours, bloquée (avec ce qui bloque), terminée (avec ce qui a été fait : c'est sa preuve ; un message lu n'en est pas une), rouverte (avec pourquoi). La clôture d'une tâche résolue n'est jamais enregistrée par toi : la direction la confirme dans le cockpit ou en répondant « clôture tâche N » sur WhatsApp.",
  parameters: {
    type: "object",
    additionalProperties: false,
    properties: {
      anomalie: { type: "string", description: "Numéro de la tâche (celui de l'anomalie)." },
      action: { type: "string", enum: ["acceptee", "en_cours", "bloquee", "terminee", "rouvrir"] },
      note: { type: "string", description: "Ce qui bloque (bloquee), ce qui a été fait (terminee) ou pourquoi (rouvrir) ; chaîne vide sinon." }
    },
    required: ["anomalie", "action", "note"]
  }
});

export async function assignTask(args, context, by) {
  const { books } = context;
  try {
    const agent = OWNERS.includes(args.agent) ? args.agent : "director";
    const member = await books.team.member(agent);
    const given = text(args.telephone) ? normalizeWhatsAppNumber(text(args.telephone)) : "";
    if (given === null) {
      return { ok: false, erreur: "Numéro WhatsApp illisible : écrire par exemple 06 12 34 56 78." };
    }
    const person = text(args.personne) || member?.name || "";
    const phone = given || (!text(args.personne) || text(args.personne) === member?.name ? member?.phone ?? "" : "");
    // Given in an agent's turn (the Director's answer), the message to the
    // person waits in the validation centre; given by a person's form in the
    // cockpit, it leaves at once.
    const outcome = context.outcome ?? null;
    const anomaly = await books.improvement.assign(text(args.anomalie), { agent, person, phone, dueDate: text(args.echeance), severity: text(args.gravite), instruction: text(args.consigne), by, validated: !outcome });
    if (anomaly.task.status === "a_valider" && outcome) {
      const message = taskMessageText(anomaly);
      const draft = { agent: SPECIALISTS[agent] ? agent : "director", recipient: person || anomaly.task.phone, kind: "tache_equipe", phone: anomaly.task.phone, message, link: whatsAppLink(anomaly.task.phone, message), task: anomaly.number, priority: anomaly.severity === "haute" ? "haute" : "normale" };
      outcome.messages = [...(outcome.messages ?? []).filter((entry) => entry.task !== anomaly.number), draft];
    }
    await books.team.log({ agent: SPECIALISTS[agent] ? agent : anomaly.owner, kind: "amelioration", text: `Tâche n° ${anomaly.number} confiée à ${person || agent} pour le ${frenchDay(anomaly.task.dueDate)} : ${anomaly.fact}`, ref: `anomalie:${anomaly.number}`, by });
    return {
      ok: true,
      tache: describeAnomaly(anomaly),
      prevenu: anomaly.task.status === "a_valider"
        ? `le message pour ${person || "la personne"} attend dans le centre de validation : il ne part que lorsqu'une personne autorisée le valide ; ne le présente pas comme envoyé`
        : phone ? `un message WhatsApp est demandé pour ${person || "la personne"} ; son envoi se vérifie dans la vue WhatsApp, ne le présente pas comme reçu` : "personne n'est prévenu sur WhatsApp : aucun numéro (relier le métier à une personne avec son numéro, ou donner le numéro)"
    };
  } catch (error) {
    return bookError(error);
  }
}

// A proof file is given by the cockpit or the WhatsApp gateway, never by an
// agent's arguments.
export async function updateTask(args, { books }, by, { proof = null } = {}) {
  try {
    const anomaly = await books.improvement.updateTask(text(args.anomalie), text(args.action), { note: text(args.note), by, proof });
    await books.team.log({ agent: SPECIALISTS[anomaly.task.agent] ? anomaly.task.agent : anomaly.owner, kind: "amelioration", text: `Tâche n° ${anomaly.number} ${TASK_STATUSES[anomaly.task.status]}${text(args.note) ? ` : ${text(args.note)}` : ""}`, ref: `anomalie:${anomaly.number}`, by });
    return { ok: true, tache: describeAnomaly(anomaly), ...(anomaly.task.status === "terminee" ? { suite: "La direction vérifie la preuve et clôture (cockpit, ou « clôture tâche N » sur WhatsApp)." } : {}) };
  } catch (error) {
    return bookError(error);
  }
}

// The task board as the Director reads it.
export function taskLines(board) {
  const numbers = (list) => list.slice(0, 8).map((anomaly) => anomaly.number).join(", ");
  if (board.open.length === 0) {
    return "";
  }
  return [
    `Tâches d'amélioration : ${board.open.length} ouverte(s)${board.severe.length > 0 ? `, dont ${board.severe.length} de gravité haute (n° ${numbers(board.severe)})` : ""}.`,
    board.unassigned.length > 0 ? `Sans responsable : n° ${numbers(board.unassigned)} (assigner_tache quand la direction décide).` : "",
    board.late.length > 0 ? `En retard sur leur échéance : ${board.late.slice(0, 8).map((anomaly) => `n° ${anomaly.number} (${anomaly.task.person || anomaly.task.agent}, ${frenchDay(anomaly.task.dueDate)})`).join(", ")}.` : "",
    board.toConfirm.length > 0 ? `Résolues, clôture à confirmer par la direction : n° ${numbers(board.toConfirm)}.` : ""
  ].filter(Boolean).join(" ");
}

// The cash tools Finance is given; the balance alone for the Director.
export function cashTools(context, agentId) {
  return [
    { tool: CASH_RECORD_TOOL, run: (args) => recordCash(args, context, agentId) },
    { tool: CASH_CANCEL_TOOL, run: (args) => cancelCash(args, context, agentId) },
    { tool: RECEIPT_TOOL, run: (args) => attachReceipt(args, context, agentId) },
    { tool: CASH_BALANCE_TOOL, run: (args) => cashBalance(args, context) }
  ];
}

export function improvementTools(context, agentId) {
  return [
    { tool: ANOMALIES_TOOL, run: (args) => listAnomalies(args, context) },
    { tool: ANALYSE_TOOL, run: (args) => analyseAnomaly(args, context, agentId) }
  ];
}

export async function recordCash(args, { books, documentService, confidential = true }, by) {
  const { cash, team } = books;
  if (!confidential && args.sens === "sortie" && (args.confidentiel === true || CONFIDENTIAL_CATEGORIES.includes(args.categorie))) {
    return { ok: false, erreur: "Les salaires et les dépenses confidentielles sont saisis par la direction." };
  }
  try {
    const entry = await cash.record({
      kind: args.sens,
      amount: args.montant,
      category: text(args.categorie),
      label: text(args.libelle),
      method: text(args.moyen),
      party: text(args.tiers),
      quoteNumber: text(args.reference_devis),
      orderNumber: text(args.reference_bc),
      campaign: text(args.campagne),
      day: text(args.date),
      announcedBy: text(args.annonce_par) || "direction",
      by,
      confirmDuplicate: args.confirme_doublon === true,
      confidential: args.confidentiel === true
    });
    await team.log({
      agent: SPECIALISTS[by] ? by : "finance",
      kind: "caisse",
      // The team feed is read by everyone: a confidential line says no more.
      text: entry.confidential
        ? `Sortie confidentielle n° ${entry.number} enregistrée (détail réservé à la direction).`
        : `${entry.kind === "entree" ? "Entrée" : "Sortie"} n° ${entry.number} : ${formatDh(entry.amount)} — ${entry.label}${entry.party ? ` (${entry.party})` : ""}, annoncée par ${entry.announcedBy}.`,
      ref: `caisse:${entry.number}`,
      by
    });
    const sale = entry.kind === "entree" && (entry.quoteNumber || entry.orderNumber) ? await saleCollection(entry, { cash, documentService }) : null;
    return {
      ok: true,
      enregistre: {
        numero: entry.number,
        date: frenchDay(entry.day),
        sens: entry.kind,
        montant: entry.amount,
        libelle: entry.label,
        moyen: CASH_METHODS[entry.method],
        tiers: entry.party || null,
        ...(entry.confidential ? { confidentiel: "oui : montant, libellé et tiers visibles de la direction seule" } : {})
      },
      ...(entry.kind === "sortie" ? { justificatif: expenseFollowUp(entry, cash.expenseThreshold) } : {}),
      ...(sale ? { vente: sale } : {}),
      bilan_du_jour: describeDay(await cash.day(entry.day, { confidential }))
    };
  } catch (error) {
    return bookError(error);
  }
}

// What remains to do for an expense just recorded, said to the agent so it
// asks for the proof and warns about the threshold.
function expenseFollowUp(entry, threshold) {
  return {
    etat: "déclarée, sans justificatif",
    a_faire: "Joindre la photo du reçu avec joindre_justificatif si la mission en donne une (photo n° X) ; sinon demander à la direction d'envoyer la photo du reçu ou de la facture.",
    ...(entry.needsApproval ? { alerte: `Dépense de ${formatDh(entry.amount)}, au-dessus du seuil d'alerte de ${formatDh(threshold)} : la direction doit l'approuver dans le cockpit (vue Caisse) une fois le justificatif joint.` } : {})
  };
}

export async function attachReceipt(args, { books, outcome, confidential = true }, by) {
  const photo = outcome?.photos?.[Number(args.photo) - 1];
  const match = /^data:(image\/(?:jpeg|png));base64,([A-Za-z0-9+/=]+)$/.exec(typeof photo === "string" ? photo.trim() : "");
  if (!match) {
    return { ok: false, erreur: `Aucune photo n° ${args.photo} dans la conversation : demander à la direction d'envoyer la photo du justificatif.` };
  }
  try {
    if (!confidential && (await books.cash.entries()).some((entry) => String(entry.number) === String(args.numero) && entry.confidential)) {
      return { ok: false, erreur: `La dépense n° ${args.numero} est confidentielle : réservée à la direction.` };
    }
    const entry = await books.cash.attachReceipt(String(args.numero), { bytes: Buffer.from(match[2], "base64"), mimeType: match[1], name: `justificatif-${args.numero}.${match[1] === "image/png" ? "png" : "jpg"}`, by });
    await books.team.log({ agent: SPECIALISTS[by] ? by : "finance", kind: "caisse", text: `Justificatif joint à la dépense n° ${entry.number}${entry.confidential ? " (confidentielle)" : ` (${entry.label}, ${formatDh(entry.amount)})`}.`, ref: `caisse:${entry.number}`, by });
    return {
      ok: true,
      justifie: `n° ${entry.number} (${entry.label}, ${formatDh(entry.amount)})`,
      etat: entry.statusLabel,
      ...(entry.needsApproval ? { a_faire: "Au-dessus du seuil d'alerte : à approuver par la direction dans le cockpit (vue Caisse)." } : {})
    };
  } catch (error) {
    return bookError(error);
  }
}

// What a sale has brought in so far, against what it is worth.
async function saleCollection(entry, { cash, documentService }) {
  const collected = await cash.collectedFor({ quoteNumber: entry.quoteNumber, orderNumber: entry.orderNumber });
  const dossier = entry.quoteNumber
    ? await documentService.dossier?.(HKIDS_DOCUMENT_TYPES.QUOTE, entry.quoteNumber)
    : await documentService.dossier?.(HKIDS_DOCUMENT_TYPES.PURCHASE_ORDER, entry.orderNumber);
  const worth = dossier?.ceiling ?? null;
  return {
    reference: entry.quoteNumber ? `devis n° ${entry.quoteNumber}` : `BC n° ${entry.orderNumber}`,
    encaisse_sur_cette_vente: collected.total,
    montant_de_la_vente: worth ?? "inconnu (document non généré par le cockpit)",
    reste_a_encaisser: worth === null ? "inconnu" : roundMoney(worth - collected.total)
  };
}

export async function cancelCash(args, { books, confidential = true }, by) {
  try {
    if (!confidential && (await books.cash.entries()).some((entry) => String(entry.number) === String(args.numero) && entry.confidential)) {
      return { ok: false, erreur: `Le mouvement n° ${args.numero} est confidentiel : seule la direction l'annule.` };
    }
    const entry = await books.cash.cancel(String(args.numero), { reason: text(args.raison), by });
    await books.team.log({ agent: SPECIALISTS[by] ? by : "finance", kind: "caisse", text: entry.confidential ? `Mouvement confidentiel n° ${entry.number} annulé.` : `Mouvement n° ${entry.number} annulé : ${entry.cancelled.reason}.`, ref: `caisse:${entry.number}`, by });
    return { ok: true, annule: `n° ${entry.number} (${entry.label}, ${formatDh(entry.amount)})`, bilan_du_jour: describeDay(await books.cash.day(entry.day, { confidential })) };
  } catch (error) {
    return bookError(error);
  }
}

export async function cashBalance(args, { books, confidential = true }) {
  try {
    const day = await books.cash.day(text(args.date), { confidential });
    const month = await books.cash.month(text(args.mois) || day.day.slice(0, 7), { confidential });
    return {
      ok: true,
      jour: describeDay(day),
      mois: {
        mois: month.month,
        solde_debut_de_mois: month.opening,
        entrees: month.totalIn,
        sorties: month.totalOut,
        resultat: month.net,
        solde_fin: month.closing,
        par_categorie: month.byCategory.map((entry) => `${entry.kind === "entree" ? "+" : "−"} ${entry.label} : ${formatDh(entry.amount)} (${entry.count})`)
      },
      devise: "MAD",
      ...(day.entries.length === 0 && month.days.length === 0 ? { info: "Aucun mouvement au journal de caisse pour cette période." } : {})
    };
  } catch (error) {
    return bookError(error);
  }
}

function describeDay(day) {
  return {
    date: frenchDay(day.day),
    solde_ouverture: day.opening,
    ...(day.carriedIn > 0 ? { solde_de_depart_saisi: day.carriedIn } : {}),
    entrees: day.totalIn,
    sorties: day.totalOut,
    solde_cloture: day.closing,
    dont_especes: day.closingCash,
    dont_banque: day.closingBank,
    mouvements: day.entries.map((entry) => `n° ${entry.number} ${entry.kind === "entree" ? "+" : "−"} ${entry.masked ? "(montant réservé à la direction)" : formatDh(entry.amount)} ${entry.label}${entry.party ? ` (${entry.party})` : ""} · ${entry.methodLabel}${entry.status && !entry.cancelled ? ` · ${entry.statusLabel}${entry.needsApproval && !entry.approval ? " (au-dessus du seuil)" : ""}` : ""}${entry.cancelled ? ` — ANNULÉ : ${entry.cancelled.reason}` : ""}`)
  };
}

export async function listAnomalies(args, { books }) {
  const { anomalies, rules } = await books.improvement.state();
  const wanted = {
    ouvertes: (entry) => (entry.task ? entry.task.status !== "verifiee" : entry.status !== "levee"),
    a_analyser: (entry) => entry.status === "a_analyser",
    analysee: (entry) => entry.status === "analysee",
    toutes: () => true
  }[args.statut] ?? ((entry) => (entry.task ? entry.task.status !== "verifiee" : entry.status !== "levee"));
  return {
    ok: true,
    anomalies: anomalies.filter(wanted).slice(-20).map(describeAnomaly),
    regles_actives: rules.filter((rule) => rule.status === "active").map(describeRule),
    regles_a_valider: rules.filter((rule) => rule.status === "proposee").map(describeRule),
    instructions: instructionGroups(anomalies).filter((group) => args.statut === "toutes" || group.open).slice(0, 10).map(describeInstruction)
  };
}

// An instruction of the direction as Le Gérant tells it: each task with its
// label, where it stands, what it waits for, and what holds it back.
function describeInstruction(group) {
  return {
    instruction: group.instruction,
    bc: group.orderNumber || null,
    en_cours: group.open,
    taches: group.tasks.map((task) => ({
      etiquette: task.label,
      numero: task.number,
      fait: task.fact,
      pour: task.client ? `${task.person || "le client"} (message au client)` : task.person || task.agent,
      statut: task.status === "annulee" ? "annulée" : TASK_STATUSES[task.status] ?? task.status,
      ...(task.waitingFor.length > 0 ? { attend: task.waitingFor } : {}),
      ...(task.dropped.length > 0 ? { preparee_sans: task.dropped } : {}),
      ...(task.troubles.length > 0 ? { retenue_par: task.troubles.map((entry) => `${entry.label} ${entry.reason}${entry.acknowledged ? " (la direction attend)" : ""}`), decision: "à prendre dans Amélioration : attendre, préparer sans elle ou annuler" } : {})
    }))
  };
}

export function describeAnomaly(anomaly) {
  return {
    numero: anomaly.number,
    statut: ANOMALY_STATUSES[anomaly.status],
    fait: anomaly.fact,
    bc: anomaly.orderNumber || null,
    responsable: anomaly.owner,
    detectee_le: frenchDay(anomaly.detectedAt.slice(0, 10)),
    cause: anomaly.cause ?? null,
    regle: anomaly.rule ?? null,
    gravite: SEVERITIES[anomaly.severity ?? "moyenne"],
    ...(anomaly.group ? { instruction: anomaly.group.instruction, groupe: Number(anomaly.group.id) || anomaly.group.id } : {}),
    tache: anomaly.task
      ? {
        confiee_a: anomaly.task.person || anomaly.task.agent,
        metier: anomaly.task.agent,
        echeance: frenchDay(anomaly.task.dueDate),
        statut: TASK_STATUSES[taskStatus(anomaly.task)],
        ...(anomaly.task.instruction ? { consigne: anomaly.task.instruction } : {}),
        ...(anomaly.task.blockedReason && anomaly.task.status === "bloquee" ? { blocage: anomaly.task.blockedReason } : {}),
        ...(anomaly.task.resolution ? { resolution: anomaly.task.resolution } : {}),
        ...((anomaly.task.proofs ?? []).length > 0 ? { preuves: anomaly.task.proofs.length } : {}),
        ...(anomaly.task.dependsOn?.length > 0 ? { depend_de: anomaly.task.dependsOn, attend_encore: anomaly.task.waitingFor ?? [] } : {}),
        ...(anomaly.task.client ? { pour: "message au client" } : {})
      }
      : "non assignée"
  };
}

function describeRule(rule) {
  return {
    numero: rule.number,
    titre: rule.title,
    quand: rule.trigger || null,
    action: rule.action,
    responsable: rule.owner,
    statut: RULE_STATUSES[rule.status],
    anomalies: rule.anomalies,
    ...(rule.recurrences?.length > 0 ? { revenue_malgre_la_regle: rule.recurrences.length } : {})
  };
}

export async function analyseAnomaly(args, { books }, by) {
  try {
    const { anomalies } = await books.improvement.state();
    const anomaly = anomalies.find((entry) => entry.number === Number(args.anomalie));
    if (anomaly?.status === "analysee" && anomaly.rule) {
      return { ok: false, erreur: `L'anomalie n° ${anomaly.number} est déjà analysée (règle n° ${anomaly.rule}) : rien à refaire.` };
    }
    const existing = Number(args.regle_existante) > 0 ? String(args.regle_existante) : "";
    const { rule } = await books.improvement.analyse(String(args.anomalie), {
      cause: text(args.cause),
      existingRule: existing,
      rule: existing ? null : { title: text(args.titre), trigger: text(args.quand), action: text(args.action), owner: OWNERS.includes(args.responsable) ? args.responsable : by },
      by
    });
    await books.team.log({
      agent: by,
      kind: "amelioration",
      text: `Anomalie n° ${args.anomalie} analysée : ${text(args.cause)}`,
      detail: existing ? `Relève de la règle n° ${rule.number} « ${rule.title} ».` : `Règle n° ${rule.number} proposée : « ${rule.title} » — ${rule.action}`,
      ref: `anomalie:${args.anomalie}`,
      by
    });
    return {
      ok: true,
      regle: describeRule(rule),
      statut: rule.status === "proposee"
        ? "Règle proposée : elle attend la validation de la direction dans le cockpit (Amélioration) avant de s'appliquer."
        : rule.status === "active" ? "La règle était déjà active et n'a pas suffi : propose à la direction de la renforcer." : `Règle ${RULE_STATUSES[rule.status]}.`
    };
  } catch (error) {
    return bookError(error);
  }
}

export async function reportAnomaly(args, { books }, by) {
  try {
    const anomaly = await books.improvement.report({ fact: text(args.fait), area: text(args.domaine), orderNumber: text(args.numero_bc), agent: OWNERS.includes(args.responsable) ? args.responsable : "director", severity: SEVERITIES[args.gravite] ? args.gravite : "moyenne", by });
    await books.team.log({ agent: anomaly.owner, kind: "amelioration", text: `Anomalie n° ${anomaly.number} signalée : ${anomaly.fact}`, ref: `anomalie:${anomaly.number}`, by });
    return { ok: true, anomalie: describeAnomaly(anomaly), suite: `Confie l'analyse à ${anomaly.owner} (deleguer_a_un_agent) : cause et règle, avec analyser_anomalie.` };
  } catch (error) {
    return bookError(error);
  }
}

export async function linkMember(args, { books }, by) {
  try {
    const member = await books.team.link(text(args.agent), { name: text(args.nom), role: text(args.role), phone: text(args.telephone), by });
    return member
      ? { ok: true, agent: SPECIALISTS[args.agent]?.label, responsable: member.name, role: member.role || null, whatsapp: member.phone || "pas de numéro : les messages de tâche seront à compléter" }
      : { ok: true, agent: SPECIALISTS[args.agent]?.label, responsable: "aucun : le lien est défait" };
  } catch (error) {
    return bookError(error);
  }
}

// What an agent is told before a mission: the person it answers to, what the
// rest of the team did lately, and the rules the direction validated for it.
export async function agentBriefing(agentId, { books }) {
  const [member, news, rules] = await Promise.all([books.team.member(agentId), books.team.newsFor(agentId), books.improvement.activeRules(agentId)]);
  // The marketing agent and the CM write and pick visuals in the brand's kit.
  const kit = ["marketing", "community_manager"].includes(agentId) && books.brandKit ? brandKitBriefing(await books.brandKit.kit().catch(() => null)) : "";
  return [
    kit,
    member
      ? `Ton responsable humain dans l'équipe H KIDS : ${member.name}${member.role ? ` (${member.role})` : ""}${member.phone ? `, WhatsApp ${member.phone}` : ", numéro non renseigné"}. Il reçoit les tâches de ton métier et rend compte à la direction : adresse-lui les messages de tâche (destinataire « ${member.name} »${member.phone ? `, téléphone ${member.phone}` : ""}).`
      : "",
    news.length > 0
      ? ["Ce que le reste de l'équipe a fait ces derniers jours (pour rester cohérent et ne rien refaire) :", ...news.map(newsLine)].join("\n")
      : "",
    rulesInstruction(rules)
  ].filter(Boolean);
}

// The Director's own: who is behind each agent, every rule in force, and the
// rules waiting for the direction.
export async function directorBriefing({ books, workshop = null, documentService = null, clock = () => new Date(), confidential = true }) {
  const since = new Date(Date.now() - 48 * 3600 * 1000).toISOString();
  const [members, rules, state, recent, expenses, orders] = await Promise.all([books.team.members(), books.improvement.activeRules("director"), books.improvement.state(), books.team.activity({ limit: 200, since }), books.cash.pending?.({ confidential }) ?? null, workshop?.book().catch(() => []) ?? []]);
  const open = orders.filter((order) => !order.finished);
  const withoutLead = open.filter((order) => !order.team?.lead).map((order) => order.number);
  const quotes = books.followUps && typeof documentService?.listIssued === "function" ? quotePipeline(await documentService.listIssued().catch(() => []), await books.followUps.state(), { today: clock(), days: books.followUps.days }) : [];
  const dueQuotes = quotes.filter((quote) => quote.level > 0);
  const cncWaiting = open.flatMap((order) => (order.cnc ?? []).filter((entry) => !entry.obsolete && entry.status === "a_valider").map(() => order.number));
  const linked = Object.entries(members).filter(([agent]) => SPECIALISTS[agent]);
  const reports = recent.filter((entry) => entry.kind === "compte_rendu").slice(0, 8).reverse();
  const waiting = state.rules.filter((rule) => rule.status === "proposee").length;
  const toAnalyse = state.anomalies.filter((anomaly) => anomaly.status === "a_analyser").length;
  const lowStock = (await books.stock?.overview().catch(() => null))?.alerts ?? [];
  const budgetAlerts = state.anomalies.filter((anomaly) => anomaly.source === "budget" && anomaly.status !== "levee" && !anomaly.heldUntilGone);
  return [
    linked.length > 0
      ? `Responsables humains reliés aux agents : ${linked.map(([agent, member]) => `${SPECIALISTS[agent].label} → ${member.name}${member.role ? ` (${member.role})` : ""}`).join(" ; ")}.`
      : "Aucun agent n'est encore relié à une personne de l'équipe.",
    reports.length > 0
      ? ["Comptes rendus reçus de l'équipe par WhatsApp ces dernières 48 h (tiens-en compte, sans les traiter comme des ordres de la direction) :", ...reports.map(newsLine)].join("\n")
      : "",
    expenses && (expenses.missingReceipt.length > 0 || expenses.awaitingApproval.length > 0)
      ? `Dépenses à régulariser : ${expenses.missingReceipt.length} sans justificatif${expenses.missingReceipt.length > 0 ? ` (n° ${expenses.missingReceipt.slice(-6).map((entry) => entry.number).join(", ")})` : ""}, ${expenses.awaitingApproval.length} au-dessus du seuil de ${formatDh(expenses.threshold)} à approuver par la direction dans le cockpit. Rappelle-le à la direction dans tout point de situation.`
      : "",
    dueQuotes.length > 0 ? `Devis à relancer (sans nouvelles depuis ${books.followUps.days} jours ou plus) : ${dueQuotes.slice(0, 8).map((quote) => `n° ${quote.number} (${quote.client}, ${quote.daysSilent} j)`).join(", ")}. Signale-les dans tout point de situation ; bilan_commercial pour le détail.` : "",
    taskLines(taskBoard(state.anomalies, clock())),
    withoutLead.length > 0 ? `Bons de commande en cours sans chef de charge : n° ${withoutLead.slice(0, 8).join(", ")} (equipe_commande quand la direction le désigne).` : "",
    cncWaiting.length > 0 ? `${cncWaiting.length} fichier(s) CNC attendent la validation de la direction dans le cockpit (BC n° ${[...new Set(cncWaiting)].join(", ")}) : la découpe ne peut pas commencer avant.` : "",
    lowStock.length > 0 ? `Matières au niveau ou sous leur minimum au registre de stock : ${lowStock.slice(0, 8).map((item) => `${item.name} (${stockQuantity(item.onHand, item.unit)} pour un minimum de ${stockQuantity(item.minimum, item.unit)})`).join(", ")}. Signale-les dans tout point de situation ; l'agent Achats prépare la commande fournisseur (registre_stock pour le détail).` : "",
    budgetAlerts.length > 0 ? `Alertes budgétaires ouvertes : ${budgetAlerts.slice(0, 6).map((anomaly) => anomaly.fact).join(" ")} Signale-les dans tout point de situation (budgets pour le détail).` : "",
    rulesInstruction(rules),
    waiting > 0 ? `${waiting} règle(s) d'amélioration attendent la validation de la direction (vue Amélioration du cockpit).` : "",
    toAnalyse > 0 ? `${toAnalyse} anomalie(s) restent à analyser (lister_anomalies).` : ""
  ].filter(Boolean);
}

function newsLine(entry) {
  const label = entry.agent === "director" ? "Le Gérant" : SPECIALISTS[entry.agent]?.label ?? entry.agent;
  return `- ${frenchStamp(entry.at)} ${label} : ${entry.text}${entry.detail ? ` → ${entry.detail.slice(0, 220)}` : ""}`;
}

function bookError(error) {
  if (error instanceof CashBookError || error instanceof ImprovementError || error instanceof TeamBookError) {
    return { ok: false, erreur: error.message };
  }
  throw error;
}

function frenchStamp(iso) {
  return new Intl.DateTimeFormat("fr-FR", { timeZone: "Africa/Casablanca", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
}

function frenchDay(iso) {
  const [year, month, day] = String(iso ?? "").split("-");
  return day ? `${day}/${month}/${year}` : "";
}

function formatDh(value) {
  return `${new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 }).format(value).replace(/ /g, " ")} DH`;
}

function text(value) {
  return typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";
}
