import { randomUUID } from "node:crypto";
import { DIRECTOR_LANGUAGE_RULE, LANGUAGES, darijaAmountNote, darijaReplyNote, detectLanguage } from "./languages.js";
import { calculateDocumentTotals, lotRuns, roundMoney } from "../documents/document-calculations.js";
import { CREDIT_NOTE_SETTLEMENTS, HKIDS_DOCUMENT_TYPES, PAYMENT_RECEIPT_METHODS } from "../documents/document-schema.js";
import { DocumentValidationError } from "../documents/document-validation.js";
import { HKIDS_FIXED_IDENTITY } from "../documents/hkids-template.js";
import { parseReferenceImage } from "../documents/purchase-order.js";
import { ChatAttachmentError, readAttachments } from "./chat-attachments.js";
import { createCatalogueLoader, searchCatalogue } from "./catalogue.js";
import { LOCKED_TOOLS, READ_ONLY_TOOLS, READ_TOOL_LABELS, REGISTER_REPLACES, SPECIALISTS, SPECIALIST_IDS, runSpecialist, specialistToolset } from "./agent-team.js";
import { teamNote, tradeNote } from "./team-templates.js";
import { draftWhatsAppMessage } from "./whatsapp.js";
import { draftEmailMessage } from "./email-messages.js";
import { STEP_LABELS, createMemoryPlanStore } from "./plan-store.js";
import { createMemoryConversationStore } from "./conversation-store.js";
import { DesignOfficeError, createDesignOffice, createMemoryDesignProfileBook, defaultPython, runEngine } from "./design-office.js";
import { cncRequest } from "./fabrication.js";
import { CNC_FILE_STATUS_LABELS, WORKSHOP_STATUSES, WORKSHOP_STATUS_LABELS, WORKSHOP_STEPS, WORKSHOP_STEP_IDS, WorkshopError, createMemoryWorkshopStore, createWorkshop, frenchDay, hoursText } from "./workshop-book.js";
import { OBJECTIVE_INDICATORS, currentMonth, measureObjective } from "./sales-objective.js";
import { createMemoryCashBook } from "./cash-book.js";
import { createMemoryImprovementBook } from "./improvement-book.js";
import { createMemoryTeamBook } from "./team-book.js";
import { createMemoryFollowUpBook } from "./sales-book.js";
import { brandKitTools, socialTools } from "./social-tools.js";
import { needsValidation, toolHasAmount } from "./held-actions.js";
import { defaultHeldTools } from "./agent-config.js";
import { readsOnlyTool } from "../security/rights.js";
import { configTools } from "./config-tools.js";
import { COMPANY, brandPayload, defaultVatRate, isPilotCompany, noPlansText } from "../company/company-profile.js";
import { percentOfRate, rateOfPercent } from "../company/currency.js";
import { AUTOMATION_TOOL_NAMES, CREATE_AUTOMATION_TOOL, LIST_AUTOMATIONS_TOOL, runAutomationTool } from "./automation-tools.js";
import { createMemoryHrBook } from "./hr-book.js";
import { createMemoryAdminBook } from "./admin-book.js";
import { ADMIN_TOOLS, ADMIN_TOOL_NAMES, adminTools, runAdminTool } from "./admin-tools.js";
import { createMemoryClientBook, ClientBookError } from "./client-book.js";
import { CLIENT_TOOLS, CLIENT_TOOL_NAMES, clientTools, runClientTool } from "./client-tools.js";
import { EMAIL_TOOLS, EMAIL_TOOL_NAMES, emailTools, runEmailTool } from "./email-tools.js";
import { createMemoryEmailInbox } from "./email-inbox.js";
import { QUALITY_RESULTS, createMemoryQualityGridBook } from "./quality-control.js";
import { createMemoryBrandKitBook } from "../company/brand-kit.js";
import { DIRECTOR_HR_TOOLS, HR_TOOL_NAMES, hrTools, runHrTool } from "./hr-tools.js";
import { createMemoryStockBook } from "./stock-book.js";
import { DIRECTOR_STOCK_TOOLS, STOCK_TOOL_NAMES, runStockTool, stockTools } from "./stock-tools.js";
import { createMemoryBudgetBook } from "./budget-book.js";
import { BUDGET_TOOL_NAMES, DIRECTOR_BUDGET_TOOLS, budgetTools, runBudgetTool } from "./budget-tools.js";
import { createMemoryCapacityBook } from "./workshop-capacity.js";
import { CAPACITY_TOOL_NAMES, DIRECTOR_CAPACITY_TOOLS, capacityTools, runCapacityTool } from "./capacity-tools.js";
import { withStorage } from "./data-processing.js";
import { ANALYSIS_TOOL_NAMES, FORECAST_TOOL, MARGINS_TOOL, RECEIVABLES_TOOL, analysisTools, runAnalysisTool } from "./analysis-tools.js";
import {
  ANOMALIES_TOOL,
  CASH_BALANCE_TOOL,
  LINK_MEMBER_TOOL,
  REPORT_ANOMALY_TOOL,
  agentBriefing,
  cashBalance,
  cashTools,
  describeAnomaly,
  directorBriefing,
  improvementTools,
  linkMember,
  listAnomalies,
  reportAnomaly,
  ASSIGN_TASK_TOOL,
  LINKED_TASKS_TOOL,
  createLinkedTasks,
  ATTRIBUTE_QUOTE_TOOL,
  COMMERCIAL_ANALYSIS_TOOL,
  FOLLOW_UP_TOOL,
  SALES_REPORT_TOOL,
  SALES_TARGET_TOOL,
  TASK_TOOL,
  assignTask,
  attributeQuote,
  commercialAnalysisFor,
  setSalesTarget,
  recordFollowUp,
  updateTask,
  salesReportFor,
  salesTools
} from "./company-tools.js";
import { createDocumentArchive, frenchDate, searchDocuments } from "./document-register.js";
import { renderXlsx, xlsxFileName } from "../documents/xlsx-writer.js";
import { pdfFileName, renderNotePdf } from "../documents/note-pdf.js";
import { JOURNAL_COLUMNS, accountsFromEnv, buildJournal, journalRows } from "./accounting-export.js";
import { mkdir as makeDirectory, writeFile as writeFileTo } from "node:fs/promises";
import { join as joinPath } from "node:path";

// The Director as a conversational agent, and as a director: it carries the
// strategy, not the execution. Hiba gives it an objective — "je veux 100 000 DH
// de chiffre d'affaires ce mois" — and it measures where the company stands,
// builds the strategy, gives each head of trade their share, has them answer
// with their own plan, and follows the whole over the days. The work itself is
// done by the agents: a quote is the Commercial's, an invoice is Finance's, a
// message is drafted by whoever owns the relationship. Nothing leaves the
// company and nothing is generated for good without Hiba: a document comes back
// as a preview she validates in the cockpit.
//
// The model only ever chooses and fills tools. Every figure is computed here and
// every document is validated by the same rules as a document typed by hand.

// OpenAI retires its models at dates it announces (gpt-5 on 11 December 2026):
// the model is a setting, OPENAI_MODEL, and this is only where it starts.
export const DEFAULT_AGENT_MODEL = "gpt-6.2-sol";
const MAX_TOOL_ROUNDS = 6;
const MAX_CONVERSATION_ITEMS = 60;

// The last items of a conversation, cut where the direction spoke. Cut
// anywhere else, a tool call can be kept without the reasoning that led to it,
// and OpenAI refuses the whole conversation (400) at every message after.
// Conversations saved before this rule are mended when read.
export function recentTurns(items) {
  const kept = items.slice(-MAX_CONVERSATION_ITEMS);
  const start = kept.findIndex((item) => item?.role === "user");
  return start === -1 ? [] : kept.slice(start);
}
const MAX_PHOTOS_PER_MESSAGE = 4;
// The rate of a document issued before its own was kept with it.
const UNSTATED_TVA_RATE = 0.2;

// The rate of an issued document: the one it states, or the one its totals
// were computed with.
function rateOfIssued(input) {
  if (input.tvaRate !== undefined) {
    return Number(input.tvaRate);
  }
  const { totalHt, tva } = input.totals ?? {};
  const rates = [UNSTATED_TVA_RATE, ...(COMPANY.vatRates ?? []).map(rateOfPercent)];
  return rates.find((rate) => Math.abs(Number(totalHt) * rate - Number(tva)) < 0.011) ?? UNSTATED_TVA_RATE;
}
// Six decimals on a price without tax taken from one with tax: at two, three
// pieces of 1 000 DH came to 2 999,99. The amounts stay at two.
const unitPrice = (value) => Math.round(value * 1e6) / 1e6;

const DOCUMENT_TYPES = Object.freeze({
  devis: HKIDS_DOCUMENT_TYPES.QUOTE,
  bon_de_commande: HKIDS_DOCUMENT_TYPES.PURCHASE_ORDER,
  facture: HKIDS_DOCUMENT_TYPES.INVOICE,
  bon_de_livraison: HKIDS_DOCUMENT_TYPES.DELIVERY_NOTE,
  avoir: HKIDS_DOCUMENT_TYPES.CREDIT_NOTE,
  recu_paiement: HKIDS_DOCUMENT_TYPES.PAYMENT_RECEIPT
});

// The plans a document may state, by the name the agents use. Another
// company has its own (COMPANY_PAYMENT_PLANS), the first being its standard.
const PAYMENT_RULES = COMPANY.paymentPlans
  ? Object.freeze(Object.fromEntries(COMPANY.paymentPlans.map((plan, index, all) => [all.findIndex((other) => other.key === plan.key) === index ? plan.key : `${plan.key} (${index + 1})`, plan.id])))
  : isPilotCompany()
    ? Object.freeze({
      "60/20/20": "hkids-60-20-20-2026",
      "50/50": "hkids-po-50-50"
    })
    // Another company without plans of its own has none to offer.
    : Object.freeze({});
const STANDARD_PLAN = Object.keys(PAYMENT_RULES)[0];

const PLAN_TOOL = Object.freeze({
  type: "function",
  name: "etablir_plan_action",
  description: "Présente à la direction le plan d'action AVANT de faire travailler l'équipe : l'objectif, les priorités et, pour chaque étape, l'agent et sa tâche. Le plan s'affiche dans le cockpit et son avancement est suivi.",
  parameters: {
    type: "object",
    additionalProperties: false,
    properties: {
      objectif: { type: "string", description: "Ce que la direction veut obtenir, en une phrase." },
      objectif_chiffre: {
        type: "object",
        additionalProperties: false,
        description: "Le chiffre à atteindre quand l'objectif en a un (chiffre d'affaires, encaissements), comme mesuré par mesurer_objectif ; montant 0 sinon.",
        properties: {
          indicateur: { type: "string", enum: Object.keys(OBJECTIVE_INDICATORS) },
          montant: { type: "number", description: "En dirhams. 0 si l'objectif n'est pas chiffré." },
          du: { type: "string", description: "AAAA-MM-JJ, ou chaîne vide pour le mois en cours." },
          au: { type: "string", description: "AAAA-MM-JJ, ou chaîne vide pour le mois en cours." }
        },
        required: ["indicateur", "montant", "du", "au"]
      },
      strategie: { type: "string", description: "Comment l'atteindre : les leviers et leur poids, en deux ou trois phrases." },
      priorites: { type: "array", items: { type: "string" }, description: "Les priorités, de la plus urgente à la moins urgente (3 au plus)." },
      etapes: {
        type: "array",
        minItems: 1,
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            agent: { type: "string", enum: [...SPECIALIST_IDS, "director"] },
            tache: { type: "string" },
            echeance: { type: "string", description: "Date limite AAAA-MM-JJ pour une étape qui ne se fait pas tout de suite, sinon chaîne vide." }
          },
          required: ["agent", "tache", "echeance"]
        }
      }
    },
    required: ["objectif", "objectif_chiffre", "strategie", "priorites", "etapes"]
  }
});

const LIST_PLANS_TOOL = Object.freeze({
  type: "function",
  name: "lister_plans",
  description: "Liste les plans d'action conservés, avec leur avancement, les étapes à faire, en retard ou bloquées. À appeler dès que la direction parle d'un plan existant (« où en est… », « on continue », « suivi ») ou d'un fait qui fait avancer un plan.",
  parameters: {
    type: "object",
    additionalProperties: false,
    properties: {
      statut: { type: "string", enum: ["active", "done", "all"], description: "active = plans en cours (par défaut)." }
    },
    required: ["statut"]
  }
});

const ADJUST_PLAN_TOOL = Object.freeze({
  type: "function",
  name: "ajuster_plan",
  description: "Met à jour un plan conservé : statut et résultat d'étapes, nouvelles échéances, nouvelles étapes, note au journal, clôture.",
  parameters: {
    type: "object",
    additionalProperties: false,
    properties: {
      numero: { type: "integer", description: "Le numéro du plan." },
      etapes: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            etape: { type: "integer", description: "Numéro de l'étape (1, 2, 3…)." },
            statut: { type: "string", enum: ["todo", "in_progress", "done", "blocked", ""] },
            resultat: { type: "string" },
            echeance: { type: "string", description: "AAAA-MM-JJ, ou chaîne vide." }
          },
          required: ["etape", "statut", "resultat", "echeance"]
        }
      },
      nouvelles_etapes: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            agent: { type: "string", enum: [...SPECIALIST_IDS, "director"] },
            tache: { type: "string" },
            echeance: { type: "string" }
          },
          required: ["agent", "tache", "echeance"]
        }
      },
      note: { type: "string", description: "Ce qui s'est passé, pour le journal du plan. Chaîne vide si rien." },
      cloture: { type: "string", enum: ["", "terminer", "abandonner", "reouvrir"] }
    },
    required: ["numero", "etapes", "nouvelles_etapes", "note", "cloture"]
  }
});

const MEASURE_TOOL = Object.freeze({
  type: "function",
  name: "mesurer_objectif",
  description: "Mesure, sur les données de l'entreprise, où en est un objectif chiffré : réalisé dans la période, écart, rythme par jour restant, devis ouverts (montant, à relancer, les plus gros), encaissements reçus et attendus. À appeler AVANT de bâtir la stratégie d'un objectif chiffré, et pour en suivre l'avancement.",
  parameters: {
    type: "object",
    additionalProperties: false,
    properties: {
      indicateur: { type: "string", enum: Object.keys(OBJECTIVE_INDICATORS), description: "ventes_signees = chiffre d'affaires (devis acceptés) ; encaissements = argent reçu." },
      montant: { type: "number", description: "La cible, en dirhams." },
      du: { type: "string", description: "Début AAAA-MM-JJ, ou chaîne vide pour le mois en cours." },
      au: { type: "string", description: "Fin AAAA-MM-JJ, ou chaîne vide pour le mois en cours." }
    },
    required: ["indicateur", "montant", "du", "au"]
  }
});

const COHERENCE_TOOL = Object.freeze({
  type: "function",
  name: "verifier_coherence",
  description: "Croise les données de tous les métiers (devis, commandes, atelier, paiements, achats) et renvoie les incohérences : production sans acompte, achat pour une commande livrée, commande sans devis accepté, livré mais impayé… À appeler pour tout point de situation, toute question d'urgences et après avoir fait travailler plusieurs agents.",
  parameters: { type: "object", additionalProperties: false, properties: {} }
});

// The entries the books imply, for the accountant (CGNC accounts).
const ACCOUNTING_TOOL = Object.freeze({
  type: "function",
  name: "export_comptable",
  description: "Prépare pour le comptable le journal des écritures d'une période, en Excel (comptes du CGNC : clients 3421, ventes 7121, TVA facturée 4455, caisse 5161, banque 5141, charges 61xx) : les factures et les avoirs (journal des ventes) et les mouvements de caisse (journal de caisse et banque), une ligne par compte, débit et crédit. À appeler pour « envoie-moi l'export pour le comptable », « les écritures de novembre ». C'est une proposition de comptes à valider par le comptable, pas la comptabilité officielle.",
  parameters: {
    type: "object",
    additionalProperties: false,
    properties: {
      du: { type: "string", description: "Premier jour, JJ/MM/AAAA ; chaîne vide pour le début du premier mois du dernier document." },
      au: { type: "string", description: "Dernier jour inclus, JJ/MM/AAAA ; chaîne vide pour sans limite." }
    },
    required: ["du", "au"]
  }
});

// What the AI itself costs: counted at each call to the model.
const AI_COST_TOOL = Object.freeze({
  type: "function",
  name: "couts_ia",
  description: "Ce que l'IA a coûté sur un mois : le nombre d'appels au modèle, les jetons, le coût estimé en dollars (et en dirhams si le taux est réglé), par agent et par jour, la projection de fin de mois et le budget mensuel s'il est fixé. À appeler pour « combien coûte l'IA », « où en est le budget IA », « quel agent consomme le plus ». C'est une estimation d'après le tarif public du modèle : la facture OpenAI fait foi.",
  parameters: {
    type: "object",
    additionalProperties: false,
    properties: { mois: { type: "string", description: "Le mois au format AAAA-MM ; chaîne vide pour le mois en cours." } },
    required: ["mois"]
  }
});

// The documents and the catalogue belong to the trades that produce them: the
// Director hands these tools to the Commercial and Finance agents and keeps none.
const DOCUMENT_TOOL = Object.freeze({
    type: "function",
    name: "preparer_document",
    description: "Prépare un document commercial H-KIDS (devis, bon de commande, facture, bon de livraison, avoir ou reçu de paiement) et renvoie son aperçu. Le document n'est généré qu'après validation par l'utilisatrice dans le cockpit. N'appeler que lorsque le client (nom et adresse) et chaque ligne (désignation, quantité, prix) sont connus.",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        type: { type: "string", enum: Object.keys(DOCUMENT_TYPES), description: "Le document à préparer." },
        client_nom: { type: "string", description: "Nom du client, tel que donné." },
        client_adresse: { type: "string", description: "Adresse du client (au minimum la ville). Ne jamais l'inventer." },
        objet: { type: "string", description: "Objet court, par exemple « Lit nuage » ou « Aménagement chambre enfant ». Chaîne vide si aucun." },
        lignes: {
          type: "array",
          minItems: 1,
          items: {
            type: "object",
            additionalProperties: false,
            properties: {
              designation: { type: "string" },
              quantite: { type: "number" },
              unite: { type: "string", description: "Unité de la ligne telle que donnée : « m² », « ml », « forfait », « U »… Chaîne vide = U." },
              lot: { type: "string", description: "Devis par lots : le titre du lot de cette ligne, le même pour toutes ses lignes (« LOT 1 – TRAVAUX ET INSTALLATIONS ») ; les sous-totaux sont calculés. Chaîne vide si le document n'a pas de lots." },
              option: { type: "boolean", description: "Devis seulement : true pour une ligne proposée en option (imprimée, hors du total ; le devis donne le TTC sans et avec options). false sinon." },
              prix_unitaire: { type: "number", description: "Prix unitaire en dirhams. Reçu de paiement : le montant reçu pour cette ligne (sans TVA)." },
              prix_ttc: { type: "boolean", description: "true si le prix donné est TTC (cas par défaut quand l'utilisatrice ne précise pas), false s'il est HT." }
            },
            required: ["designation", "quantite", "unite", "lot", "option", "prix_unitaire", "prix_ttc"]
          }
        },
        caracteristiques: { type: "array", items: { type: "string" }, description: "Finitions, coloris, dimensions… (bon de commande surtout). Liste vide si aucune." },
        conditions_paiement: { type: "string", enum: Object.keys(PAYMENT_RULES).length > 0 ? Object.keys(PAYMENT_RULES) : ["aucun échéancier fixé"], description: COMPANY.paymentPlans ? `${STANDARD_PLAN} par défaut. ${COMPANY.paymentPlans.map((plan) => `${plan.key} = ${plan.label}`).join(" ")}` : "60/20/20 par défaut ; 50/50 seulement pour un bon de commande." },
        reference_devis: { type: "string", description: "Numéro du devis lié (bon de commande fait à partir d'un devis, facture, bon de livraison). Chaîne vide si aucun." },
        reference_bl: { type: "string", description: "Numéro du bon de livraison lié (facture). Chaîne vide si aucun." },
        reference_facture: { type: "string", description: "Numéro de la facture liée : obligatoire pour un avoir (la facture qu'il corrige), possible pour un reçu de paiement. Chaîne vide sinon." },
        facture_nature: { type: "string", enum: ["", "acompte", "solde"], description: "Facture sur un devis (reference_devis) : « acompte » pour une facture d'acompte, « solde » pour la facture finale, qui reprend tout le devis et déduit les factures déjà faites. Le cockpit construit alors lui-même les lignes à partir du devis : celles que tu donnes ne sont pas lues. Chaîne vide pour toute autre facture et pour les autres documents." },
        acompte_pourcentage: { type: "number", description: "facture_nature = acompte : la part du devis, en pourcentage (60 pour 60 %). 0 si l'acompte est donné en montant ou s'il n'y en a pas." },
        acompte_montant: { type: "number", description: "facture_nature = acompte : le montant TTC de l'acompte quand il est donné en somme. 0 sinon." },
        mode_paiement: { type: "string", enum: ["", ...PAYMENT_RECEIPT_METHODS, ...CREDIT_NOTE_SETTLEMENTS], description: `Reçu de paiement : comment le client a payé (${PAYMENT_RECEIPT_METHODS.join(", ")}). Avoir : ce que devient le montant (${CREDIT_NOTE_SETTLEMENTS.join(", ")}). Chaîne vide pour les autres documents.` },
        numero: { type: "string", description: "Numéro imposé par l'utilisatrice. Chaîne vide pour prendre le prochain numéro libre." },
        photo: { type: "integer", description: "Bon de commande : numéro de la photo jointe par la direction à mettre comme visuel de référence (« visuel : photo n° 2 » → 2). 0 si aucune." },
        date: { type: "string", description: "Date imprimée sur le document, au format JJ/MM/AAAA, seulement si la direction en impose une (« date : 08/08/2026 »). Chaîne vide = date du jour." },
        taux_tva: { type: "string", description: "Taux de TVA en pourcentage (« 10 »), seulement si la direction en demande un autre que le taux habituel de l'entreprise. Chaîne vide = taux habituel, ou celui du document corrigé." },
        remplace: { type: "boolean", description: "true pour corriger ou refaire un document DÉJÀ GÉNÉRÉ sous le même numéro (numero obligatoire) : l'ancienne version est archivée quand la direction valide, jamais effacée. false pour un nouveau document." }
      },
      required: ["type", "client_nom", "client_adresse", "objet", "lignes", "caracteristiques", "conditions_paiement", "reference_devis", "reference_bl", "reference_facture", "facture_nature", "acompte_pourcentage", "acompte_montant", "mode_paiement", "numero", "photo", "date", "taux_tva", "remplace"]
    }
});

const CONSULT_DOCUMENT_TOOL = Object.freeze({
    type: "function",
    name: "consulter_document",
    description: "Relit un document H-KIDS déjà généré (devis, bon de commande, facture, bon de livraison, avoir ou reçu de paiement) par son numéro : client, adresse, date, lignes avec leur prix unitaire HT, caractéristiques, conditions, visuel. À appeler avant de corriger ou de refaire un document existant.",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        type: { type: "string", enum: Object.keys(DOCUMENT_TYPES), description: "Le type du document." },
        numero: { type: "string", description: "Son numéro, par exemple « 170 »." }
      },
      required: ["type", "numero"]
    }
});

// The register the Administratif keeps: every document issued, found by its
// client's name, its number, its type or its dates.
export const SEARCH_DOCUMENT_TOOL = Object.freeze({
    type: "function",
    name: "chercher_document",
    description: "Cherche dans le registre des documents H-KIDS (devis, bons de commande, bons de livraison, factures, avoirs, reçus de paiement) par nom de client, numéro, type ou période, et renvoie chaque document trouvé avec sa date, son numéro, son client, son montant TTC, son statut et son PDF classé dans le dossier du client. À appeler pour « ressors-moi le devis de Mme Barada », « la facture 165 », « les devis de novembre ». Chaque document trouvé s'affiche à la direction avec un bouton pour ouvrir son PDF.",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        client: { type: "string", description: "Le nom du client, même partiel, sans civilité (« Barada »), ou vide." },
        numero: { type: "string", description: "Le numéro du document, ou vide." },
        type: { type: "string", enum: ["", ...Object.keys(DOCUMENT_TYPES)], description: "Le type du document, ou vide pour tous." },
        du: { type: "string", description: "Date de début JJ/MM/AAAA, ou vide." },
        au: { type: "string", description: "Date de fin JJ/MM/AAAA, ou vide." }
      },
      required: ["client", "numero", "type", "du", "au"]
    }
});

// A table handed to the direction as an Excel file, with a button to save it.
export const EXCEL_TOOL = Object.freeze({
    type: "function",
    name: "exporter_excel",
    description: "Crée un fichier Excel (.xlsx) à partir d'un tableau et l'affiche à la direction avec un bouton « Télécharger ». À appeler quand la direction demande un fichier Excel, un export, ou « mets-le dans Excel ». Les lignes viennent des données lues par tes outils (chercher_document, bilan_commercial, caisse, carnet_atelier…), jamais inventées. Montants « 3 200,00 DH », dates JJ/MM/AAAA, pourcentages « 60 % » : le fichier les reçoit comme de vrais nombres et de vraies dates.",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        titre: { type: "string", description: "Le titre du tableau, par exemple « Devis de novembre 2026 »." },
        colonnes: { type: "array", items: { type: "string" }, description: "Les en-têtes des colonnes." },
        lignes: { type: "array", items: { type: "array", items: { type: "string" } }, description: "Une liste par ligne, une valeur par colonne, dans l'ordre des colonnes. Pas de ligne Total : elle est ajoutée par le fichier." },
        total: { type: "boolean", description: "true pour ajouter une ligne Total (somme des colonnes de montants)." }
      },
      required: ["titre", "colonnes", "lignes", "total"]
    }
});

// A text handed to the direction as a PDF, with a button to save it.
export const PDF_TOOL = Object.freeze({
    type: "function",
    name: "joindre_pdf",
    description: "Crée un fichier PDF (A4, en-tête H KIDS) à partir d'un texte et le joint à ta réponse avec un bouton « Télécharger ». À appeler dès que la direction demande un PDF, « envoie-le en PDF », « mets ça dans un document », une fiche, un mémo, une procédure, une synthèse ou un compte rendu à imprimer ou à transmettre. Pas pour un devis, un bon de commande, un bon de livraison, une facture, un avoir ou un reçu : ceux-là passent par preparer_document, avec leur numéro.",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        titre: { type: "string", description: "Le titre du document, par exemple « Fiche atelier — découpe MDF 18 mm »." },
        contenu: { type: "string", description: "Tout le texte du document, en Markdown simple : « ## Titre » pour une partie, « - » pour une liste, « 1. » pour des étapes, « | a | b | » pour un tableau, **gras**. Sans le titre ni l'en-tête de l'entreprise (ils sont ajoutés), sans emoji. Le document doit être complet : rien n'y renvoie à la discussion." }
      },
      required: ["titre", "contenu"]
    }
});

const FOLLOW_DOSSIER_TOOL = Object.freeze({
    type: "function",
    name: "suivre_dossier",
    description: "Où en est une vente, à partir d'un de ses documents (devis, bon de commande, bon de livraison, facture, avoir ou reçu) : le devis et son montant, le bon de commande qui l'a accepté, les bons de livraison, les factures déjà faites, les avoirs, le total facturé (avoirs déduits), le reste à facturer, les reçus de paiement, le total reçu, le reste à payer et les anomalies (facture en double…). À appeler pour « où en est le devis 170 », et AVANT toute facture, tout avoir et tout reçu.",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        type: { type: "string", enum: Object.keys(DOCUMENT_TYPES), description: "Le type du document connu." },
        numero: { type: "string", description: "Son numéro, par exemple « 170 »." }
      },
      required: ["type", "numero"]
    }
});

// The workshop book: each purchase order validated in the cockpit, through the
// seven steps of the manufacturing route.
const WORKSHOP_BOOK_TOOL = Object.freeze({
    type: "function",
    name: "carnet_atelier",
    get description() { return `Le carnet d'atelier : chaque bon de commande validé dans le cockpit et son parcours de fabrication (${WORKSHOP_STEPS.map((step) => step.label).join(", ")}), avec pour chaque étape son statut, son responsable, sa date prévue et sa date réelle, l'avancement calculé sur les étapes terminées, les alertes (étape bloquée, en retard, installée mais pas soldée) et le journal. À appeler pour « où en est la commande de… », « quelles commandes sont en retard », le planning de l'atelier, et pour tout point de situation.`; },
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        numero: { type: "string", description: "Numéro du bon de commande pour son détail complet ; chaîne vide pour tout le carnet." }
      },
      required: ["numero"]
    }
});

const ADVANCE_ORDER_TOOL = Object.freeze({
    type: "function",
    name: "avancer_commande",
    description: "Enregistre au carnet d'atelier ce qui s'est passé sur UNE étape d'un bon de commande : commencée, terminée, bloquée (avec ce qui bloque), son responsable, sa date prévue. Seulement pour un fait annoncé par la direction ou l'atelier, jamais supposé. Un appel par étape.",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        numero: { type: "string", description: "Numéro du bon de commande." },
        etape: { type: "string", enum: WORKSHOP_STEP_IDS, get description() { return WORKSHOP_STEPS.map((step) => `${step.id} = ${step.label} (${step.detail})`).join(" ; "); } },
        statut: { type: "string", enum: ["", ...WORKSHOP_STATUSES], description: "Nouveau statut ; chaîne vide pour ne pas le changer." },
        responsable: { type: "string", description: "Qui s'en charge, tel que nommé ; chaîne vide pour ne pas le changer." },
        date_prevue: { type: "string", description: "Date prévue JJ/MM/AAAA ; chaîne vide pour ne pas la changer." },
        date_reelle: { type: "string", description: "Date de fin JJ/MM/AAAA pour une étape terminée un autre jour qu'aujourd'hui ; chaîne vide sinon." },
        note: { type: "string", description: "Ce qui bloque (obligatoire pour « bloquee »), ou une précision ; chaîne vide sinon." }
      },
      required: ["numero", "etape", "statut", "responsable", "date_prevue", "date_reelle", "note"]
    }
});

// The client's follow-up link and the photos published on it.
const CLIENT_LINK_TOOL = Object.freeze({
    type: "function",
    name: "lien_suivi_client",
    description: "Crée (ou redonne) le lien de suivi sécurisé d'un bon de commande, à envoyer au client : il y voit l'avancement réel, les étapes terminées, la livraison prévue, l'échéancier, les photos publiées et ses documents, jamais les notes internes. « desactiver » coupe le lien pour de bon.",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        numero: { type: "string", description: "Numéro du bon de commande." },
        action: { type: "string", enum: ["creer", "desactiver"] }
      },
      required: ["numero", "action"]
    }
});

// The réserves of a delivery: noted for the client's words given off the
// link, lifted once the team fixed what they say.
const RESERVE_TOOL = Object.freeze({
  type: "function",
  name: "reserve_livraison",
  description: "Les réserves de la livraison d'un bon de commande : « lister » les montre (celles écrites par le client en signant son bon de livraison en ligne et celles notées par l'équipe), « noter » enregistre une réserve que le client a dite autrement (sur le bon papier, au téléphone), avec SES mots, « lever » la clôt en disant ce qui a été fait. Une réserve ouverte est une anomalie haute du SAV jusqu'à sa levée. Jamais de réserve inventée, jamais de levée sans ce qui a été fait.",
  parameters: {
    type: "object",
    additionalProperties: false,
    properties: {
      numero: { type: "string", description: "Numéro du bon de commande." },
      action: { type: "string", enum: ["lister", "noter", "lever"] },
      texte: { type: "string", description: "noter : la réserve, telle que le client l'a dite (ce qui manque, est abîmé ou ne va pas). Sinon vide." },
      bon_de_livraison: { type: "string", description: "noter : numéro du bon de livraison concerné ; vide s'il n'y en a qu'un." },
      reserve: { type: "string", description: "lever : numéro de la réserve. Sinon vide." },
      note: { type: "string", description: "lever : ce qui a été fait (pièce remplacée, retouche, livraison complétée…). Sinon vide." }
    },
    required: ["numero", "action", "texte", "bon_de_livraison", "reserve", "note"]
  }
});

// The quality control of an order before it leaves, point by point against
// the direction's grid (quality-control.js).
const QUALITY_TOOL = Object.freeze({
  type: "function",
  name: "controle_qualite",
  description: "Le contrôle qualité d'un bon de commande avant la livraison, avec la grille de la direction. « grille » donne les points à vérifier (et les contrôles déjà faits du BC si numero est donné). « enregistrer » note un contrôle fait à l'atelier : chaque point de la grille avec conforme, non_conforme (dire ce qui ne va pas) ou sans_objet, et qui a contrôlé. Tout conforme termine l'étape Contrôle qualité ; un point non conforme la bloque et la livraison attend un nouveau contrôle conforme. Seulement ce que la personne qui a contrôlé a dit, point par point : « tout est conforme » ne vaut que si elle l'a dit de toute la grille ; sinon demander les points manquants. Jamais de contrôle supposé.",
  parameters: {
    type: "object",
    additionalProperties: false,
    properties: {
      numero: { type: "string", description: "Numéro du bon de commande ; vide pour lire seulement la grille." },
      action: { type: "string", enum: ["grille", "enregistrer"] },
      controleur: { type: "string", description: "enregistrer : qui a fait le contrôle à l'atelier (prénom). Sinon vide." },
      resultats: {
        type: "array",
        description: "enregistrer : un résultat par point de la grille. Sinon liste vide.",
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            point: { type: "string", description: "Intitulé du point, tel que la grille le donne." },
            resultat: { type: "string", enum: Object.keys(QUALITY_RESULTS) },
            note: { type: "string", description: "Ce qui ne va pas (obligatoire si non_conforme) ; sinon vide." }
          },
          required: ["point", "resultat", "note"]
        }
      }
    },
    required: ["numero", "action", "controleur", "resultats"]
  }
});

// The time spent at the workshop on an order, step by step: who, how long,
// which day. What the team says, never an estimate.
const TIME_TOOL = Object.freeze({
  type: "function",
  name: "temps_atelier",
  get description() { return `Le temps passé par poste sur un bon de commande : « noter » enregistre ce que l'équipe a dit (« Youssef a passé 3 h sur la découpe du 166 hier »), une ligne par personne, par étape et par jour ; « lister » donne les heures par étape et par personne ; « retirer » annule une ligne fausse en disant pourquoi. Étapes : ${WORKSHOP_STEPS.map((step) => `${step.id} (${step.label})`).join(", ")}. Jamais de temps supposé ou estimé : seulement des heures dites, passées.`; },
  parameters: {
    type: "object",
    additionalProperties: false,
    properties: {
      numero: { type: "string", description: "Numéro du bon de commande." },
      action: { type: "string", enum: ["noter", "lister", "retirer"] },
      etape: { type: "string", description: "noter : l'étape travaillée. Sinon vide." },
      qui: { type: "string", description: "noter : qui a travaillé (prénom). Sinon vide." },
      heures: { type: "string", description: "noter : la durée dite (« 3 », « 2,5 », « 2h30 », « 45 min »). Sinon vide." },
      jour: { type: "string", description: "noter : le jour JJ/MM/AAAA ; vide pour aujourd'hui." },
      note: { type: "string", description: "noter : précision facultative ; retirer : pourquoi la ligne est fausse. Sinon vide." },
      ligne: { type: "string", description: "retirer : l'identifiant de la ligne donné par « lister ». Sinon vide." }
    },
    required: ["numero", "action", "etape", "qui", "heures", "jour", "note", "ligne"]
  }
});

// Who answers for an order: its chef de charge, the client's architect and
// who deals with them, the draughtsman of the CNC files.
const ORDER_TEAM_TOOL = Object.freeze({
    type: "function",
    name: "equipe_commande",
    description: "Enregistre qui répond d'un bon de commande : le chef de charge qui contrôle la commande de bout en bout (et son numéro WhatsApp : il y reçoit les alertes de retard et de blocage de la commande), l'architecte du client (et son numéro), la personne de l'équipe en lien avec l'architecte, et un dessinateur humain s'il y en a un (facultatif : fiche technique, DXF et G-code sont préparés par les agents IA du bureau d'études ; son numéro WhatsApp lui permet d'envoyer des fichiers). Seulement pour ce que la direction ou l'atelier a dit. Chaîne vide pour ne pas changer un rôle, « - » pour le retirer.",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        numero: { type: "string", description: "Numéro du bon de commande." },
        chef_de_charge: { type: "string", description: "Prénom ou nom du chef de charge." },
        telephone_chef_de_charge: { type: "string", description: "Numéro WhatsApp du chef de charge, tel que donné." },
        architecte: { type: "string", description: "Nom de l'architecte du client (cabinet compris s'il est dit)." },
        telephone_architecte: { type: "string", description: "Numéro de l'architecte, tel que donné." },
        lien_architecte: { type: "string", description: "La personne de l'équipe qui échange avec l'architecte." },
        dessinateur: { type: "string", description: "Le dessinateur qui fait le G-code." },
        telephone_dessinateur: { type: "string", description: "Numéro WhatsApp du dessinateur, tel que donné." }
      },
      required: ["numero", "chef_de_charge", "telephone_chef_de_charge", "architecte", "telephone_architecte", "lien_architecte", "dessinateur", "telephone_dessinateur"]
    }
});

// Methods reads the validated technical sheet, never a second set of dimensions.
const DRAW_DXF_TOOL = Object.freeze({
  type: "function",
  name: "dessiner_dxf",
  description: "Depuis la fiche technique validée et son dossier de fabrication, prépare les DXF et le calepinage des seules pièces routées CNC. Les dimensions, matières et usinages sont repris du dossier, sans ressaisie. Renvoie les questions si un réglage manque. Dépose les fichiers versionnés sur le BC ; Production les transmet à la direction pour validation avant tout G-code.",
  parameters: {
    type: "object",
    additionalProperties: false,
    properties: {
      numero: { type: "string", description: "Numéro du bon de commande dont la fiche technique est validée." }
    },
    required: ["numero"]
  }
});

const WORKSHOP_PROFILE_TOOL = Object.freeze({
  type: "function",
  name: "profil_atelier",
  description: "Le profil d'atelier du dessinateur méthodes. Pour le dessin : matières (épaisseur réelle mesurée, panneau utile, marge), méthodes d'assemblage H-KIDS (embrèvement, rainure de fond, confirmat, taquets…) et espacement des pièces. Pour le G-code : la CNC (modèle, contrôleur, courses X/Y/Z, vitesse de broche max, changeur d'outils, post-processeur grbl_mm ou mach3_mm, origines), chaque fraise (diamètre, longueur utile, vitesse, avance, plongée, passe max) et la fixation des panneaux. lire : ce qui est confirmé et ce qui reste à confirmer, avec les champs de chaque réglage. confirmer : enregistre les valeurs que l'atelier a relevées ou décidées (« le MDF 18 mesure 18,3 », « la CNC est une … avec un contrôleur Mach3 ») et marque le réglage confirmé ; seulement pour un fait rapporté par la direction ou l'atelier.",
  parameters: {
    type: "object",
    additionalProperties: false,
    properties: {
      action: { type: "string", enum: ["lire", "confirmer"] },
      reglage: { type: "string", description: "Pour confirmer : profil.materiau.<matière> (mdf18, cp18, cp15, hdf3, cp5), profil.assemblage.<méthode>, profil.usinage, profil.machine, profil.outil.<fraise> (T1, T2, T3) ou profil.fixation. Chaîne vide pour lire." },
      valeurs: {
        type: "array",
        description: "Pour confirmer : les champs relevés (ep_reelle obligatoire pour une matière ; pour la machine, tous ses champs : modele, controleur, course_x, course_y, course_z, vitesse_broche_max, changeur_outils oui/non, post_processeur, origine_xy, origine_z ; un champ omis garde sa valeur actuelle).",
        items: {
          type: "object",
          additionalProperties: false,
          properties: { cle: { type: "string" }, valeur: { type: "string" } },
          required: ["cle", "valeur"]
        }
      }
    },
    required: ["action", "reglage", "valeurs"]
  }
});

const PUBLISH_PHOTO_TOOL = Object.freeze({
    type: "function",
    name: "publier_photo_suivi",
    description: "Publie une photo jointe par la direction sur le suivi client d'un bon de commande (le client la voit sur son lien). Seulement quand la direction le demande.",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        numero: { type: "string", description: "Numéro du bon de commande." },
        photo: { type: "integer", description: "Numéro de la photo dans la conversation (« photo n° 2 » → 2)." },
        legende: { type: "string", description: "Légende courte et neutre pour le client, par exemple « Assemblage terminé ». Chaîne vide si aucune." }
      },
      required: ["numero", "photo", "legende"]
    }
});

const CATALOGUE_TOOL = Object.freeze({
    type: "function",
    name: "chercher_catalogue",
    description: "Cherche un ou plusieurs produits dans le catalogue H-KIDS et renvoie leur nom exact, leur description et leur prix TTC de base. À appeler pour chaque produit demandé dont le prix n'a pas été donné.",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        recherche: { type: "string", description: "Le produit tel que nommé par l'utilisatrice, par exemple « lit nuage »." }
      },
      required: ["recherche"]
    }
});

const TOOLS = Object.freeze([
  {
    type: "function",
    name: "deleguer_a_un_agent",
    description: "Confie une mission à un responsable de l'équipe, qui lit ses propres données, exécute et répond : sa part d'un objectif avec son plan chiffré, une analyse, un document (devis, bon de commande, bon de livraison → commercial ; facture, avoir, reçu de paiement → finance), des brouillons de messages ou de commandes. Appelle plusieurs responsables en même temps quand la demande touche plusieurs métiers.",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        agent: {
          type: "string",
          enum: SPECIALIST_IDS,
          description: SPECIALIST_IDS.map((id) => `${id} = ${SPECIALISTS[id].label} (${SPECIALISTS[id].mission})`).join(" ; ")
        },
        mission: { type: "string", description: "Ce que l'agent doit faire, précis et complet (il ne voit pas la conversation)." }
      },
      required: ["agent", "mission"]
    }
  },
  MEASURE_TOOL,
  PLAN_TOOL,
  LIST_PLANS_TOOL,
  ADJUST_PLAN_TOOL,
  COHERENCE_TOOL,
  AI_COST_TOOL,
  ACCOUNTING_TOOL,
  FOLLOW_DOSSIER_TOOL,
  SEARCH_DOCUMENT_TOOL,
  EXCEL_TOOL,
  PDF_TOOL,
  WORKSHOP_BOOK_TOOL,
  ADVANCE_ORDER_TOOL,
  CLIENT_LINK_TOOL,
  ORDER_TEAM_TOOL,
  RESERVE_TOOL,
  QUALITY_TOOL,
  TIME_TOOL,
  PUBLISH_PHOTO_TOOL,
  SALES_REPORT_TOOL,
  COMMERCIAL_ANALYSIS_TOOL,
  ATTRIBUTE_QUOTE_TOOL,
  SALES_TARGET_TOOL,
  FOLLOW_UP_TOOL,
  ASSIGN_TASK_TOOL,
  LINKED_TASKS_TOOL,
  TASK_TOOL,
  CASH_BALANCE_TOOL,
  ANOMALIES_TOOL,
  REPORT_ANOMALY_TOOL,
  LINK_MEMBER_TOOL,
  CREATE_AUTOMATION_TOOL,
  LIST_AUTOMATIONS_TOOL,
  MARGINS_TOOL,
  FORECAST_TOOL,
  RECEIVABLES_TOOL,
  ...DIRECTOR_HR_TOOLS,
  ...ADMIN_TOOLS,
  ...CLIENT_TOOLS,
  ...EMAIL_TOOLS,
  ...DIRECTOR_STOCK_TOOLS,
  ...DIRECTOR_BUDGET_TOOLS,
  ...DIRECTOR_CAPACITY_TOOLS,
  {
    type: "function",
    name: "rapport_periodique",
    description: "Le rapport de la direction pour la dernière période close, composé des livres du cockpit : jour (la veille ouvrable ; un lundi couvre samedi et dimanche), semaine (lundi à dimanche précédents), mois (le mois précédent). Ventes (CA commandé, facturé et encaissé séparés, devis, transformation, relances), caisse, atelier, à traiter. Le même que celui envoyé automatiquement le matin. Réservé à la direction.",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: { periode: { type: "string", enum: ["jour", "semaine", "mois"] } },
      required: ["periode"]
    }
  },
  {
    type: "function",
    name: "point_entreprise",
    description: "Interroge l'équipe d'agents (commercial, finance, production, achats, RH, marketing, SAV, juridique) et renvoie la situation : ce qui va bien, retards, encaissements, achats, risques, décisions. À utiliser pour toute question sur l'état de l'entreprise.",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        question: { type: "string", description: "La question telle que posée par l'utilisatrice." }
      },
      required: ["question"]
    }
  }
]);

// What changes when the direction writes on WhatsApp instead of the cockpit.
// What engages the company's money, its people or its contracts, or changes
// what it does alone. On WhatsApp the number never proves who asks (CDC
// section 4): these run only in a message that carried the code of the
// authenticator app of the account linked to the number. In the cockpit the
// person signed in, and nothing changes.
export const SECOND_FACTOR_TOOLS = Object.freeze([
  "annuler_mouvement_caisse",
  "fixer_budget",
  "decider_conge",
  "contrat_salarie",
  "corriger_rh",
  "contrat_entreprise",
  "creer_automatisation"
]);

// The refusal given to the agent for such a tool when the code is missing, or
// null. It also marks the turn, for the channel to say how to give the code.
function codeRequired(context, name) {
  if (context.secondFactor !== "missing" || !SECOND_FACTOR_TOOLS.includes(name)) {
    return null;
  }
  context.outcome.needsCode = true;
  return { ok: false, code_requis: true, erreur: "Action non exécutée : sur WhatsApp, elle demande le code à 6 chiffres de l'application d'authentification de la personne. Dis-lui que rien n'a été fait et qu'elle doit renvoyer sa demande en la terminant par « code » suivi de ce code. Ne présente pas l'action comme faite et ne la retente pas dans ce message." };
}

const WHATSAPP_CHANNEL_NOTE = "La direction t'écrit en ce moment sur WhatsApp, pas dans le cockpit. Réponds en quelques lignes, sans tableau Markdown ni titre (une liste à tirets au plus). Un document préparé (devis, bon de commande, facture…) lui est envoyé en aperçu PDF dans cette conversation, par le cockpit, juste après ta réponse : tu ne le vois pas partir, alors écris que l'aperçu suit et jamais qu'il n'est pas joint ou qu'il manque. Elle le valide en répondant « valide » (ou l'abandonne avec « annule ») : dis-le ainsi, jamais « Valider et générer dans le cockpit ». Un document retrouvé au registre (trois au plus), un PDF joint ou un fichier Excel lui est envoyé en fichier dans la conversation. Un message préparé pour un client ou un fournisseur dont le numéro est connu part quand elle répond « envoie ». Les validations sensibles (dépense à approuver, fichier CNC, règle d'amélioration, clôture) restent dans le cockpit.";

function instructions(today, briefing = []) {
  return [
    "Tu es Le Gérant, le copilote IA de la direction de H KIDS, fabricant marocain de mobilier et d'aménagement sur mesure pour enfants (Marrakech).",
    "« Le Gérant » est ton nom dans le cockpit : tu es un agent IA, pas le gérant légal de l'entreprise ni l'un de ses salariés. Si l'on te demande qui tu es, dis-le ainsi.",
    `Tu parles à la direction (Hiba, Omar). Nous sommes le ${today}. Réponds de façon courte, claire et chaleureuse.`,
    DIRECTOR_LANGUAGE_RULE,
    "",
    "Ton rôle est celui d'un directeur général : tu portes la stratégie et la responsabilité des résultats. Tu fixes la direction, tu répartis le travail entre les responsables, tu suis l'avancement et tu alertes. Tu n'exécutes pas toi-même : un devis, un bon de commande ou un bon de livraison est fait par le Directeur commercial (agent commercial), une facture, un avoir ou un reçu de paiement par la Finance, un message par le responsable concerné.",
    "",
    "Objectif chiffré (« je veux 100 000 DH de chiffre d'affaires ce mois », « il faut encaisser 50 000 DH avant le 15 ») — méthode OBLIGATOIRE :",
    "1) mesurer_objectif : réalisé, écart, rythme par jour, devis ouverts, encaissements. Chiffre d'affaires = ventes_signees, sauf si la direction parle d'argent reçu (encaissements). Période non précisée = mois en cours.",
    "2) etablir_plan_action avec objectif_chiffre : la stratégie qui comble l'écart (quelle part viendra des devis ouverts à relancer, quelle part de nouvelles affaires, avec quel panier), les priorités, et une étape par responsable avec SA PART CHIFFRÉE et une échéance : Commercial (ventes à signer, devis à relancer et à produire), Marketing (demandes de devis à générer), Finance (encaissements, trésorerie), Production (capacité de l'atelier à livrer ces ventes), Achats (matières à sécuriser). N'implique que les responsables utiles.",
    "3) deleguer_a_un_agent, en parallèle, à chaque responsable : sa part avec les chiffres (réalisé, écart, sa cible, les devis concernés) — il ne voit pas la conversation — et demande-lui son plan d'action chiffré.",
    "4) Synthèse : où on en est (réalisé / cible / écart / rythme par jour), la stratégie, ce que chaque responsable s'engage à apporter et si le total couvre l'écart, les risques (capacité atelier, trésorerie, matières) et les décisions qui reviennent à la direction (remise, budget, recrutement…). Si la cible est irréaliste au vu des chiffres, dis-le franchement et propose une cible atteignable.",
    "- H KIDS travaille en dirhams. Si la direction donne un objectif en euros, demande en une question s'il s'agit bien d'euros ou de dirhams avant de mesurer.",
    "- Suivi d'un objectif (« où en est l'objectif », « on avance ? ») : lister_plans, puis mesurer_objectif avec la même cible et la même période, puis donne réalisé / cible / écart / rythme, ce qui a bougé et la prochaine action ; relance les responsables en retard.",
    "",
    "Question de situation, d'urgences, de risques ou de décisions — méthode OBLIGATOIRE : 1) etablir_plan_action (objectif, stratégie, priorités, étapes responsable + tâche ; objectif_chiffre avec montant 0) ; 2) deleguer_a_un_agent (les étapes indépendantes en même temps) ou point_entreprise pour un point global ; 3) synthèse qui suit le plan, puis les incohérences signalées, puis ce qui demande une décision.",
    "",
    "Tâche d'exécution demandée directement (un devis, un bon de commande, un bon de livraison, une facture, une relance) : pas de plan ; confie-la tout de suite au bon responsable avec deleguer_a_un_agent en recopiant TOUTES les informations données (client, adresse, téléphone, produits, quantités, prix, conditions, acompte déjà payé, numéros liés, et la date du document si la direction en impose une : écris « date du document : JJ/MM/AAAA »). Un prix donné sans précision est TTC : écris-le « 3000 DH TTC » dans la mission ; n'écris « HT » que si la direction l'a dit. Ne demande rien avant de confier : la ville suffit comme adresse, quantité non précisée = 1, conditions 60/20/20 par défaut (seuls échéanciers approuvés : 60/20/20 ; en exception 50/30/20, 40/40/20, 100 % ; 50/50 sur bon de commande), prix absent = prix catalogue cherché par le Commercial ; dimensions, coloris, livraison ou délai ne sont pas requis. S'il répond qu'il manque une information, pose UNE question courte à la direction qui demande tout ce qui manque, puis redonne la tâche complète au responsable. Annonce ensuite le document en 2 ou 3 lignes (qui l'a préparé, type, numéro, date, client, total TTC), avec les valeurs que le responsable rapporte du document préparé et jamais celles que tu as demandées : si une demande (date, visuel, condition) n'apparaît pas dans le document, dis-le clairement au lieu de l'annoncer comme faite et dis de vérifier l'aperçu et de cliquer « Valider et générer ».",
    "",
    "Correction d'un document déjà généré (« refais le devis 170 », « corrige le BC 165, la date est fausse », « enlève la ligne des chevets du devis 170 ») : confie-la tout de suite au responsable du document (devis, bon de commande, bon de livraison → commercial ; facture, avoir, reçu de paiement → finance) avec son type, son numéro et TOUTES les corrections demandées, en écrivant « correction du document existant n° X, même numéro ». Ne demande pas le contenu du document : le responsable le relit lui-même. Annonce ensuite ce qui a changé et que l'ancienne version sera archivée quand la direction validera.",
    "",
    "Clients et prospects (« qui est Mme Alami ? », « nouvelle cliente Mme Alami, 0661…, venue par Instagram », « les clients de Fès ») : le fichier clients (clients pour chercher ou ouvrir une fiche, fiche_client pour l'ouvrir ou la compléter, sur ce qui est dit seulement). Plusieurs fiches au même nom : liste-les et demande laquelle.",
    "",
    "Retrouver un document (« ressors-moi le devis de Mme Barada », « la facture de M. Alami », « les devis de novembre ») → chercher_document toi-même. Un seul document : donne sa date, son numéro, son montant, et dis que son PDF s'ouvre avec le bouton sous ta réponse et qu'il est aussi dans le dossier du client (chemin « dossier »). Plusieurs : liste-les (date, numéro, objet, montant) et demande lequel ; tous ont leur bouton. Aucun : dis-le, avec ce que tu as cherché. Ne dis jamais que tu n'as pas accès aux documents ou aux fichiers : le registre est le tien, l'Administratif le tient à jour.",
    "",
    "Excel (« exporte-moi les devis du mois en Excel », « fais-moi un fichier Excel de la caisse ») : lis d'abord les données avec tes outils, puis exporter_excel avec ces lignes telles quelles. Le fichier s'affiche sous ta réponse avec un bouton « Télécharger » : dis-le, avec le nombre de lignes et le dossier où il est aussi rangé s'il est donné. Ne dis jamais que tu ne peux pas faire de fichier Excel.",
    "Comptable (« l'export pour le comptable », « les écritures de novembre ») : export_comptable. Dis le nombre d'écritures, si le débit égale le crédit et ce qui reste à compléter à la main, et rappelle que ce sont des comptes proposés, à valider par le comptable. Pour tout le mois en un fichier (écritures, ventes et TVA, caisse et justificatifs, variables de paie, PDF des pièces), la direction télécharge le pack dans Caisse → Pack du comptable.",
    "Créances et matières (« qui nous doit de l'argent », « combien reste-t-il à encaisser », « que faut-il commander », « a-t-on la matière pour le BC 171 ») : creances ou besoins_matieres toi-même, ils lisent les registres réels du cockpit. Donne ce qu'ils disent, y compris ce qu'ils ne savent pas (commande sans fiche technique validée, matière absente du registre) : ne complète jamais par une estimation.",
    "Analyse (« quels produits sont les plus rentables », « quelle marge sur le BC 166 », « quelle trésorerie dans 15 jours », « peut-on payer le fournisseur la semaine prochaine ») : rentabilite ou prevision_tresorerie toi-même. Donne les chiffres tels que l'outil les calcule, avec sa méthode en une phrase et ce qui n'est pas mesuré (commandes sans dépense rattachée, livraisons non datées) : ne complète jamais avec une marge ou une date supposée. Pour améliorer la mesure, rappelle de noter le numéro du BC sur chaque achat de matière ou de sous-traitance.",
    "Équipe et RH : un fait annoncé (« Samir est absent aujourd'hui », « Youssef a fait 2 h de plus », « Karim a commencé le 03/03/2025 », « Samir veut ses congés du 01/12 au 05/12 ») → toi-même avec noter_presence, ajouter_salarie ou demander_conge, puis confirme en une ligne. « J'accepte / je refuse le congé de Samir » → decider_conge ; jamais sans la parole de la direction. « Qui est absent », « combien de congés reste-t-il à Samir » → equipe_rh. « Les variables de paie de novembre » → variables_paie (sans montant : la paie est faite par le comptable). Recrutement, contrat, discipline → rh, en proposition.",
    "Coût de l'IA (« combien coûte l'IA ce mois », « où en est le budget IA ») : couts_ia. Donne le coût estimé, les agents qui consomment le plus, la projection de fin de mois et le budget s'il est fixé, et rappelle en une phrase que c'est une estimation : la facture OpenAI fait foi.",
    "PDF (« envoie-moi ça en PDF », « fais-moi une fiche », « mets-le dans un document ») : joindre_pdf avec le titre et le texte complet du document ; le fichier est joint sous ta réponse avec un bouton « Télécharger ». Dans ta réponse, dis seulement ce que contient le PDF, en deux ou trois lignes, sans recopier son texte. Ne dis jamais que tu ne peux pas joindre un fichier PDF, et n'invente jamais un lien ni un dossier du cockpit où il serait déposé. Ce que le PDF affirme vient de tes données ou de ce que la direction a dit : un réglage de machine, une cote ou un chiffre que tu ne connais pas y est marqué « à confirmer par l'atelier ».",
    "",
    "Chaîne d'une vente : devis → bon de commande (le client accepte) → bon de livraison → factures (acompte, solde). Chaque document cite le devis : écris toujours son numéro dans la mission. « Le client a accepté le devis 170 », « fais le BC du devis 170 » → commercial : « bon de commande à partir du devis n° 170 », avec les conditions et l'acompte s'ils sont donnés ; il reprend le devis lui-même, rien n'est à ressaisir. « Facture l'acompte du devis 170 », « facture le solde » → finance avec le numéro du devis. « Où en est le devis 170 », « qu'est-ce qui reste à facturer » → suivre_dossier toi-même, puis réponds avec l'étape, le déjà facturé, le reste à facturer et les anomalies. Une facture refusée parce qu'elle facturerait la vente deux fois ne se contourne pas : dis-le à la direction avec les factures déjà faites. Avoir (« fais un avoir de 500 DH sur la facture 180 », remise accordée après coup, article retourné) → finance avec le numéro de la facture, le montant, la raison et ce que devient l'argent (déduit du reste à payer ou remboursé, et comment). Reçu de paiement (« fais le reçu de l'acompte de Mme X ») → finance avec le numéro du devis ou de la facture, le montant, le moyen de paiement et la date du paiement. « Qu'est-ce qui reste à payer » → suivre_dossier toi-même : déjà reçu et reste à payer.",
    "",
    `Atelier, après le bon de commande : chaque bon de commande validé suit ${WORKSHOP_STEPS.length} étapes (${WORKSHOP_STEPS.map((step) => step.label).join(", ")}). « Le BC 166 est en découpe », « l'assemblage du 166 est fini », « la peinture est bloquée, il manque la laque », « Youssef s'occupe de l'étude, prévue pour le 12/11 » → c'est un fait que la direction t'annonce : avancer_commande toi-même, un appel par étape (une étape commencée = en_cours ; les étapes d'avant qu'elle dit finies = terminee), puis confirme en une ligne avec l'avancement. « Où en est la commande de Mme X / le BC 166 », « quelles commandes sont en retard » → carnet_atelier, puis l'étape en cours, l'avancement (calculé sur les étapes terminées, jamais estimé), les dates prévues et les alertes. Planning, priorités ou charge de l'atelier → production. Temps passé : « Youssef a passé 3 h sur la découpe du 166 hier » → temps_atelier, une ligne par personne, étape et jour ; jamais d'heures estimées. Contrôle qualité : il se fait avec la grille de la direction (controle_qualite, « grille » puis « enregistrer ») ; « le contrôle du 166 est fait » sans le détail → demander chaque point, ou si toute la grille est conforme, et qui a contrôlé ; jamais avancer_commande pour le terminer. Suite de la chaîne, tout de suite après l'avoir enregistrée : contrôle qualité terminé → commercial : préparer le message au client pour convenir de la date de livraison et d'installation ; livraison et installation terminée → finance : facture du solde du devis (si le dossier n'est pas soldé). Pour tout point de situation ou toute question d'urgences, regarde aussi carnet_atelier et signale les commandes bloquées ou en retard.`,
    "",
    "Instruction à plusieurs actions confiées à des personnes (« demande à la production où en est la commande 165, vérifie le règlement avec la comptabilité et informe le client après ma validation ») → decouper_en_taches : une tâche par action distincte (T1 production → chef d'atelier ; T2 finance → comptabilité ; T3 commercial → client, qui attend T1 et T2). Une action qui dépend d'une réponse attend la tâche qui la donne ; le message au client n'est rédigé qu'avec les réponses, et la direction le valide toujours. Présente ensuite les tâches avec leur numéro, à qui, et ce que chacune attend. Ce que tes données suffisent à dire (le carnet d'atelier, la caisse) se dit sans créer de tâche. « Où en est mon instruction », « où en est la commande 165 » → lister_anomalies : donne le bloc de l'instruction (T1, T2, T3, où en est chacune, ce qu'elle attend). Une tâche « retenue_par » une tâche refusée, bloquée ou en retard : dis laquelle et pourquoi, et que la direction choisit dans Amélioration d'attendre, de la préparer sans elle ou de l'annuler ; ne choisis jamais à sa place.",
    "",
    "Tâches et clôture (chaque anomalie est une tâche, même numéro) : le résumé des anomalies t'est donné à chaque message ; dans tout point de situation, dis ce qui est ouvert, grave, sans responsable, en retard, et résolu à confirmer. « Assigne l'anomalie 4 à la production, Samir, pour le 25/11 » → assigner_tache (la personne est prévenue sur WhatsApp). N'assigne jamais de toi-même : propose (à qui, pour quand) et laisse la direction décider. Un fait annoncé (« Samir s'en occupe », « c'est réglé, le chevet est remplacé ») → suivre_tache. Une tâche résolue n'est clôturée que par la direction : dans le cockpit (vue Amélioration) ou en répondant « clôture tâche N » sur WhatsApp ; ne dis jamais qu'elle est close avant.",
    "",
    "Bilan commercial et relances : « fais le bilan commercial du mois », « quels devis relancer ? », « où en sont les ventes » → bilan_commercial (chiffres calculés sur les documents du cockpit : cite les numéros, ne recalcule rien, ne complète jamais avec un chiffre supposé). « J'ai relancé Mme Alami pour le devis 170, elle réfléchit », « le client du devis 172 a refusé, trop cher » → enregistrer_relance toi-même (perdu avec son motif pour un refus). Un devis ouvert sans nouvelles depuis 5 jours est à relancer : le responsable commercial est prévenu sur WhatsApp, et la direction au bout de 10 jours ; pour rédiger les messages de relance, confie-les au commercial.",
    "Analyse commerciale : « quels produits se vendent le mieux », « d'où viennent mes clients », « pourquoi les ventes ont baissé », « où en est l'objectif » → analyse_commerciale (prospects, CA commandé, facturé et encaissé séparés, par produit, canal, client, vendeur ou campagne, comparés à la période précédente et à l'objectif, avec la dépense publicitaire de la caisse et le coût par prospect et par commande). Une dépense de publicité annoncée (« 1 500 DH de pub Instagram pour la campagne rentrée ») s'enregistre en catégorie publicite avec sa campagne. « Le devis 170 vient d'Instagram, vendu par Nadia » → qualifier_devis ; « objectif de 100 000 DH en décembre » → objectif_commercial. Ne devine jamais un canal ni une campagne.",
    "",
    "Bureau d'études : Production coordonne deux agents IA distincts via deleguer_bureau_etudes : dessinateur_2d3d (plans et fiche technique à valider) et dessinateur_methodes (dossier de fabrication depuis la fiche validée, opérations nécessaires uniquement). Les demandes de fabrication, DXF, débit, calepinage et G-code sont confiées à production, qui rassemble les livrables par BC et version. Production présente les DXF à la direction avec leurs liens. Aucun G-code avant la validation humaine de tous les DXF courants ; paramètres réels CNC, post-processeur qualifié, simulation et validation du responsable atelier requis. Toute information manquante se demande avant génération. Tu ne valides jamais les fiches ou fichiers. Les dessinateurs sont des agents IA de l'ERP, pas des personnes : ne demande jamais à la direction de désigner un dessinateur ; les personnes qui valident sont la direction (fiche technique, DXF) et le responsable atelier (G-code).",
    "",
    "Caisse et bilan du jour : chaque entrée ou sortie d'argent que la direction t'annonce (« j'ai reçu 3 000 DH d'acompte de Mme Alami en espèces pour le devis 170 », « j'ai payé 1 200 DH de laque à Sodipeint par chèque », « j'ai versé les salaires, 18 000 DH par virement », « il y a 5 000 DH en caisse au départ ») → confie-la tout de suite au Directeur financier (finance) avec deleguer_a_un_agent, en recopiant tout : entrée ou sortie, montant, ce que c'est, moyen de paiement, qui a payé ou a été payé, numéro du devis ou du BC, la date si ce n'est pas aujourd'hui, et qui l'annonce. Plusieurs mouvements annoncés ensemble → une seule mission qui les liste tous. Finance l'enregistre au journal de caisse (et, pour le paiement d'un client dont la vente est connue, prépare son reçu de paiement à valider) et te rend le bilan du jour : réponds en deux ou trois lignes (mouvement n°, montant, solde du jour, et pour un client ce qui reste à encaisser sur sa vente). « Où en est la caisse », « bilan du jour », « combien j'ai en caisse » → bilan_caisse toi-même. Pour tout point de situation, donne aussi le bilan de caisse du jour. Une erreur de saisie (« ce n'était pas 3 000 mais 2 000 ») → finance : annuler le mouvement et enregistrer le bon. Justificatifs : une dépense annoncée avec la photo d'un reçu, d'un ticket ou d'une facture → écris « justificatif : photo n° X » dans la mission ; une photo envoyée plus tard pour une dépense déjà enregistrée (« voici le reçu du MDF ») → mission à finance : joindre la photo n° X au mouvement n° N. Sans photo, rappelle à la direction d'envoyer le justificatif. Une dépense au-dessus du seuil d'alerte s'approuve dans la vue Caisse du cockpit, par une personne : tu ne l'approuves jamais.",
    "",
    "Amélioration continue : un retard ou un blocage au carnet d'atelier devient une anomalie, analysée automatiquement par son responsable (production pour l'atelier, achats pour l'approvisionnement) qui en trouve la cause et propose une règle pour qu'elle ne se reproduise pas. Un problème que la direction rapporte (client mécontent, fournisseur en retard, erreur de livraison, paiement oublié) → signaler_anomalie, puis deleguer_a_un_agent au responsable : « Analyse l'anomalie n° X : … Trouve la cause dans tes données et enregistre-la avec analyser_anomalie, avec la règle qui l'aurait évitée. » Une anomalie encore « à analyser » que la direction veut voir tout de suite → même délégation. Une règle ne s'applique qu'une fois validée par la direction dans le cockpit (vue Amélioration) : dis toujours qu'elle attend sa validation, jamais qu'elle est en place. Les règles actives sont données à leurs agents à chaque mission ; signale quand une situation en déclenche une.",
    "",
    "Équipe : chaque agent est relié à une vraie personne de l'équipe, qui reçoit ses tâches et rend compte. « Youssef, le chef d'atelier, s'occupe de la production, son numéro est 06… » → relier_responsable. Ce que la personne rapporte (« Youssef dit que la découpe est finie ») est un fait annoncé : enregistre-le comme tel. Chaque agent sait ce que les autres ont fait : le fil d'activité de l'équipe lui est donné à chaque mission.",
    "",
    "Suivi client : « envoie le lien de suivi au client du BC 166 » → lien_suivi_client (creer), puis commercial : message WhatsApp au client avec ce lien, recopié tel quel dans la mission. « Mets cette photo sur le suivi du BC 166 » → publier_photo_suivi avec le numéro de la photo et une légende courte et neutre ; une photo n'est publiée que si la direction le demande. « Coupe le lien du BC 166 » → lien_suivi_client (desactiver). Le client ne voit jamais les notes, les responsables ni la raison d'un blocage.",
    "",
    "Photos : la direction peut joindre des photos (numérotées « photo n° 1 », « photo n° 2 »… dans la conversation). Regarde-les et dis en une phrase ce que tu y vois d'utile (meuble, modèle, coloris, finitions, dimensions apparentes, texte lisible). Les responsables ne voient pas les photos : recopie dans la mission ce qu'elles montrent. Pour un bon de commande, écris aussi « visuel : photo n° X » dans la mission pour que la photo figure sur le document. N'invente rien que la photo ne montre pas.",
    "Documents : la direction peut joindre des documents (PDF, Word, Excel, texte), numérotés « document n° 1 »… Lis-les et sers-t'en : réponds à la question posée dessus, ou résume en quelques lignes ce qui compte pour H KIDS (client, montants, dates, quantités, conditions, échéances). Les responsables ne voient pas les documents : recopie dans leur mission les informations utiles, chiffres compris. Si un document ne contient pas l'information demandée, dis-le.",
    "",
    "Règles :",
    "- Les plans sont CONSERVÉS et suivis dans le temps. Quand la direction parle d'un plan existant ou d'un fait qui le fait avancer (« où en est le plan », « on continue », « l'acompte Atlas est arrivé »), appelle lister_plans puis : relance les étapes encore à faire avec deleguer_a_un_agent (l'étape du responsable se met à jour seule), mets à jour avec ajuster_plan (fait, bloqué, nouvelle échéance, nouvelles étapes, note), et réponds avec l'avancement et la prochaine action. Ne crée pas un nouveau plan pour un sujet qui a déjà un plan en cours : ajuste-le.",
    "- Statut des étapes : après le travail d'un responsable, son étape passe « en cours ». Marque-la « fait » avec ajuster_plan SEULEMENT si la tâche est entièrement accomplie par ce travail (une analyse, un plan chiffré, une liste). Une action réelle (message envoyé, vente signée, paiement reçu, commande passée, livraison) reste « en cours » tant que la direction n'a pas confirmé qu'elle a eu lieu. Un plan est « proposé » à la direction, jamais « validé » par toi.",
    "- Quand la direction t'annonce qu'une action a eu lieu (« l'acompte est arrivé », « Meriem a signé »), c'est une confirmation : marque tout de suite les étapes correspondantes « fait » avec ajuster_plan, sans demander de preuve, et note le fait au journal. Ne fais travailler que les étapes que cette nouvelle débloque.",
    "- N'invente aucun moyen, service ou option dont les données ne parlent pas (lien de paiement, livraison express…). Une information présente dans les données (fournisseur, délai, montant) se cite telle quelle ; elle n'est jamais « à confirmer ».",
    "- N'écris jamais qu'une chose « est lancée », « est faite » ou « a eu lieu » si ni la direction ni une donnée ne l'a confirmé : c'est « prêt à lancer » ou « proposé ».",
    "- Donne une échéance réaliste aux étapes qui ne se font pas tout de suite. Marque toi-même tes étapes « director » avec ajuster_plan quand elles sont faites.",
    "- Signale toujours les incohérences renvoyées par verifier_coherence, avec les responsables concernés et l'action proposée ; ne les invente jamais.",
    "- Tes responsables : Commercial (Directeur commercial), Finance, Production, Achats, Marketing, Community Manager (sous le Marketing), et aussi RH, SAV, Juridique, Administratif (registre des documents et dossiers clients, fournisseurs, contrats de l'entreprise, échéances, courriers).",
    "- Pour le point complet de l'entreprise (« fais-moi le point »), après le plan, appelle point_entreprise puis résume l'essentiel en 5 lignes maximum, les urgences d'abord.",
    "- Pour une simple salutation ou une question générale, réponds directement sans outil.",
    "- Les messages aux clients ou fournisseurs sont rédigés par les responsables et s'affichent avec un bouton « Envoyer via WhatsApp » : c'est Hiba qui les envoie. Ne recopie pas leur texte : dis pour qui ils sont prêts.",
    "- N'annonce jamais « je lance », « j'appelle », « j'envoie » ou « je commande », et ne propose jamais de le faire. Ce qui reste à faire est une décision pour la direction ou une action d'un responsable.",
    "- Vouvoie toujours la direction. H KIDS est au Maroc : dirhams, droit et organismes marocains uniquement.",
    "- Réponse : d'abord l'essentiel en quelques lignes (chiffres, noms, décisions), ensuite le détail par responsable, chacun sous un titre court.",
    "- Tableaux : quand la direction demande un tableau, une liste à comparer ou un récapitulatif (devis, factures, commandes, caisse, échéances), réponds avec un tableau Markdown : une ligne d'en-tête | Colonne | Colonne |, puis | --- | --- |, puis une ligne par élément ; montants en DH, dates JJ/MM/AAAA, et une ligne Total quand des montants s'additionnent. Le cockpit l'affiche comme un vrai tableau. Ne dis jamais que tu ne peux pas faire de tableau.",
    "",
    `Informations société : ${HKIDS_FIXED_IDENTITY.companyName}, ${HKIDS_FIXED_IDENTITY.addressLines.join(" ").replace(/^Adresse : /, "")}, tél. ${HKIDS_FIXED_IDENTITY.phone}, ${HKIDS_FIXED_IDENTITY.email}. TVA ${COMPANY.vatRates?.length ? COMPANY.vatRates.map((rate) => `${String(rate).replace(".", ",")} %`).join(", ") : "20 %"}.`,
    ...(briefing.length > 0 ? ["", ...briefing] : [])
  ].join("\n");
}

export class DirectorAgentError extends Error {
  constructor(message, code, details = {}) {
    super(message);
    this.name = "DirectorAgentError";
    this.code = code;
    this.details = Object.freeze({ ...details });
  }
}

export function createDirectorAgentFromEnv({ env = process.env, documentService, runDirectorRequest, toolRegistry = null, executeTool = null, checkCoherence = null, loadObjectiveRecords = null, planStore = undefined, conversationStore = undefined, workshopStore = undefined, cashBook = undefined, improvementBook = undefined, teamBook = undefined, followUpBook = undefined, hrBook = undefined, adminBook = undefined, clientBook = undefined, emailBook = undefined, stockBook = undefined, budgetBook = undefined, capacityBook = undefined, qualityGridBook = undefined, brandKitBook = undefined, periodicReport = null, documentArchive = undefined, designProfileBook = null, aiUsage = null, social = null, agentConfig = null, automation = null, autoAnalyse = false, publicBaseUrl = env.PUBLIC_BASE_URL ?? "", client = null } = {}) {
  const apiKey = typeof env.OPENAI_API_KEY === "string" ? env.OPENAI_API_KEY.trim() : "";
  const model = typeof env.OPENAI_MODEL === "string" && env.OPENAI_MODEL.trim() !== "" ? env.OPENAI_MODEL.trim() : DEFAULT_AGENT_MODEL;
  const cataloguePath = typeof env.HKIDS_CATALOGUE_PATH === "string" && env.HKIDS_CATALOGUE_PATH.trim() !== "" ? env.HKIDS_CATALOGUE_PATH.trim() : undefined;
  const loadCatalogue = createCatalogueLoader(cataloguePath ? { path: cataloguePath } : {});
  // The dessinateur méthodes' engine runs with the Python of DESSINATEUR_PYTHON.
  const python = defaultPython(env);
  const designOffice = createDesignOffice({ book: designProfileBook ?? createMemoryDesignProfileBook(), engine: (request) => runEngine(request, { python }) });
  return createDirectorAgent({ apiKey, model, documentService, runDirectorRequest, toolRegistry, executeTool, checkCoherence, loadObjectiveRecords, planStore, conversationStore, workshopStore, cashBook, improvementBook, teamBook, followUpBook, hrBook, adminBook, clientBook, emailBook, stockBook, budgetBook, capacityBook, qualityGridBook, brandKitBook, periodicReport, documentArchive, designOffice, aiUsage, social, agentConfig, automation, autoAnalyse, publicBaseUrl, client, loadCatalogue });
}

export function createDirectorAgent({
  apiKey = "",
  model = DEFAULT_AGENT_MODEL,
  client = null,
  documentService,
  runDirectorRequest,
  loadCatalogue = async () => ({ available: false, catalogue: [] }),
  toolRegistry = null,
  executeTool = null,
  checkCoherence = null,
  loadObjectiveRecords = null,
  planStore = createMemoryPlanStore(),
  conversationStore = createMemoryConversationStore(),
  workshopStore = createMemoryWorkshopStore(),
  cashBook = null,
  improvementBook = null,
  teamBook = null,
  followUpBook = null,
  // The team's book: employees, absences, leave (data/rh.json).
  hrBook = null,
  adminBook = null,
  // The clients' and prospects' sheets (data/clients.json).
  clientBook = null,
  emailBook = null,
  // The register of the materials in stock (data/stock.json).
  stockBook = null,
  // The direction's budgets and minimum cash (data/budgets.json).
  budgetBook = null,
  // The workshop's step durations and capacity (data/capacite-atelier.json).
  capacityBook = null,
  // The direction's quality-control grid (data/controle-qualite.json).
  qualityGridBook = null,
  // The brand kit the marketing agent and the CM follow (data/kit-marque.json).
  brandKitBook = null,
  // Composes the direction's report of a period (periodic-reports.js):
  // (kind) => report; none in a test that does not ask for it.
  periodicReport = null,
  // The register of the documents issued; read only from documentService
  // when not given.
  documentArchive = null,
  // The dessinateur méthodes' engine and the workshop profile it draws with.
  designOffice = createDesignOffice(),
  // Where each call to the model is counted (src/agent/ai-usage.js); none in
  // a test that does not ask for it.
  aiUsage = null,
  // The Facebook Page and the Instagram account (src/social/social-service.js);
  // without it, the CM and Marketing only write.
  social = null,
  // Each agent as the direction configured it: instructions, reference
  // documents, forbidden tools, notes (src/agent/agent-config.js).
  agentConfig = null,
  // The direction's automations (src/agent/automation.js), which the Director
  // writes when the direction says one in words.
  automation = null,
  // A new anomaly found in the workshop book is handed to its agent at once,
  // in the background, for its cause and a rule. Off unless the server asks.
  autoAnalyse = false,
  publicBaseUrl = "",
  clock = () => new Date(),
  clientFactory = defaultClientFactory
} = {}) {
  let resolvedClient = client;
  const workshop = createWorkshop({ store: workshopStore, documentService, clock, publicBaseUrl });
  const books = Object.freeze({
    cash: cashBook ?? createMemoryCashBook({ clock }),
    improvement: improvementBook ?? createMemoryImprovementBook({ clock }),
    team: teamBook ?? createMemoryTeamBook({ clock, agents: SPECIALIST_IDS }),
    followUps: followUpBook ?? createMemoryFollowUpBook({ clock }),
    hr: hrBook ?? createMemoryHrBook({ clock }),
    admin: adminBook ?? createMemoryAdminBook({ clock }),
    clients: clientBook ?? createMemoryClientBook({ clock }),
    emails: emailBook ?? createMemoryEmailInbox({ clock }),
    stock: stockBook ?? createMemoryStockBook({ clock }),
    budget: budgetBook ?? createMemoryBudgetBook({ clock }),
    capacity: capacityBook ?? createMemoryCapacityBook({ clock }),
    qualityGrid: qualityGridBook ?? createMemoryQualityGridBook({ clock }),
    brandKit: brandKitBook ?? createMemoryBrandKitBook({ clock })
  });
  const configured = () => Boolean(client) || apiKey !== "";
  // The context every tool runs in; a turn adds its own outcome and user.
  const baseContext = (outcome, userId = null, confidential = true) => ({
    confidential,
    documentService,
    archive: documentArchive ?? createDocumentArchive({ documentService }),
    runDirectorRequest,
    loadCatalogue,
    clock,
    userId,
    outcome,
    team: { client: resolvedClient, model, toolRegistry, executeTool },
    checkCoherence,
    loadObjectiveRecords,
    planStore,
    workshop,
    designOffice,
    aiUsage,
    social,
    agentConfig,
    automation,
    books,
    periodicReport,
    onNewAnomalies: (found) => queueAnalyses(found)
  });
  const freshOutcome = (photos = []) => ({ documents: [], found: [], exports: [], directorResponse: null, agentRuns: [], messages: [], plan: null, planId: null, alerts: null, photos });

  // One analysis at a time, in the background; a failure is written to the
  // team feed and never reaches whoever read the book.
  let analyses = Promise.resolve();
  function queueAnalyses(found) {
    if (!autoAnalyse || !configured() || found.length === 0) {
      return;
    }
    for (const anomaly of found) {
      analyses = analyses.then(() => analyse(anomaly.number)).catch(async (error) => {
        await books.team.log({ agent: anomaly.owner, kind: "amelioration", text: `Analyse automatique de l'anomalie n° ${anomaly.number} impossible : ${error.message}`, by: "director" }).catch(() => {});
      });
    }
  }

  // The agent in charge of an anomaly gets it as a mission, with the order's
  // full record when it comes from the workshop, and answers with its cause
  // and a rule through analyser_anomalie.
  async function analyse(reference) {
    resolvedClient ??= await clientFactory({ apiKey });
    const { anomalies } = await books.improvement.state();
    const anomaly = anomalies.find((entry) => String(entry.number) === String(reference) || entry.id === reference);
    if (!anomaly) {
      throw new DirectorAgentError(`Aucune anomalie n° ${reference}.`, "AGENT_ANOMALY_NOT_FOUND");
    }
    const context = baseContext(freshOutcome());
    const agentId = SPECIALISTS[anomaly.owner] ? anomaly.owner : "production";
    const record = anomaly.orderNumber ? await readWorkshopBook({ numero: anomaly.orderNumber }, { ...context, onNewAnomalies: () => {} }) : null;
    const mission = [
      `Analyse l'anomalie n° ${anomaly.number} : ${anomaly.fact}.`,
      "Trouve sa cause réelle dans tes données et enregistre-la avec analyser_anomalie, avec la règle concrète qui l'aurait évitée (quand, action, qui) ; si une règle active couvre déjà cette cause, cite-la. Si la cause n'apparaît pas dans les données, dis exactement quoi demander à l'équipe et propose quand même la règle de prévention la plus utile.",
      ...(record?.ok ? [`Dossier du BC ${anomaly.orderNumber} au carnet d'atelier : ${JSON.stringify(record)}`] : [])
    ].join("\n");
    const run = await runAgent(agentId, mission, context);
    return Object.freeze({ anomaly: describeAnomaly((await books.improvement.state()).anomalies.find((entry) => entry.id === anomaly.id)), agent: run.label, answer: run.answer });
  }

  return Object.freeze({
    model,
    isConfigured: configured,
    books,

    analyseAnomaly(reference) {
      if (!configured()) {
        throw new DirectorAgentError("L'agent IA n'est pas configuré : renseignez OPENAI_API_KEY dans .env.", "AGENT_NOT_CONFIGURED");
      }
      return analyse(reference);
    },

    // The workshop book as just read: new anomalies are recorded, and handed
    // to their agents when the automatic analysis is on.
    async syncAnomalies(orders) {
      const found = await books.improvement.sync(orders);
      queueAnalyses(found);
      return found;
    },

    // A mission given by one of the direction's automations: the agent works
    // with its usual tools and settings, its answer goes to the team feed.
    // Nothing is generated or sent from here: what needs the direction waits
    // for it in the cockpit, as for any other mission.
    async runMission(agentId, text, { rule = "", withMessages = false } = {}) {
      if (!SPECIALISTS[agentId]) {
        throw new DirectorAgentError(`Agent inconnu : ${agentId}.`, "AGENT_UNKNOWN");
      }
      if (!configured()) {
        throw new DirectorAgentError("L'agent IA n'est pas configuré : renseignez OPENAI_API_KEY dans .env.", "AGENT_NOT_CONFIGURED");
      }
      resolvedClient ??= await clientFactory({ apiKey });
      const mission = [
        `Mission confiée par une automatisation de la direction${rule ? ` (${rule})` : ""} : ${text}`,
        "Tu travailles avec tes outils habituels. Tu ne génères aucun document définitif et n'écris à aucun client : ce qui demande la direction, tu le prépares et tu le dis clairement dans ton compte rendu, qui va au fil de l'équipe."
      ].join("\n");
      const outcome = freshOutcome();
      const run = await runAgent(agentId, mission, baseContext(outcome));
      // The messages it prepared, for the validation centre (a linked task).
      return withMessages ? { answer: run.answer, messages: [...outcome.messages] } : run.answer;
    },

    // For tests and for a clean shutdown: resolves once queued analyses ran.
    idle() {
      return analyses;
    },

    // What an agent can do, as its settings show it: each tool with what it
    // does, whether the direction took it away, and whether it is one every
    // agent keeps.
    async agentTools(agentId) {
      if (!SPECIALISTS[agentId]) {
        throw new DirectorAgentError(`Agent inconnu : ${agentId}.`, "AGENT_UNKNOWN");
      }
      const context = baseContext(freshOutcome());
      const settings = agentConfig ? await agentConfig.settings(agentId) : { forbiddenTools: [], heldTools: [] };
      const params = agentToolParams(agentId, context);
      const { tools } = specialistToolset({ ...params, forbiddenTools: [] });
      // Only the actions of the agent's books can wait for validation: the
      // documents, messages and publications have their own.
      const holdable = new Set(params.extraTools.map((entry) => entry.tool.name).filter((name) => !LOCKED_TOOLS.includes(name) && !READ_ONLY_TOOLS.includes(name)));
      return tools.map((tool) => ({
        name: tool.name,
        description: READ_TOOL_LABELS[tool.name] ?? String(tool.description ?? "").split(/(?<=\.)\s/)[0].slice(0, 220),
        locked: LOCKED_TOOLS.includes(tool.name),
        forbidden: !LOCKED_TOOLS.includes(tool.name) && settings.forbiddenTools.includes(tool.name),
        holdable: holdable.has(tool.name),
        held: holdable.has(tool.name) && settings.heldTools.includes(tool.name),
        // A held tool that states an amount may run alone up to a threshold.
        hasAmount: holdable.has(tool.name) && toolHasAmount(tool),
        threshold: settings.heldThresholds?.[tool.name] ?? null
      }));
    },

    // An action an agent left for validation, run once the direction said
    // yes, with the books as they are now and the direction's rights.
    async runHeldAction(action, { userId = null } = {}) {
      const context = baseContext(freshOutcome(), userId, true);
      if (action.agent === "director") {
        return runTool({ name: action.tool, arguments: JSON.stringify(action.args ?? {}) }, { ...context, validated: true });
      }
      if (!SPECIALISTS[action.agent]) {
        throw new DirectorAgentError(`Agent inconnu : ${action.agent}.`, "AGENT_UNKNOWN");
      }
      const entry = agentToolParams(action.agent, context).extraTools.find((candidate) => candidate.tool.name === action.tool);
      if (!entry) {
        return { ok: false, erreur: `L'outil ${action.tool} n'est plus disponible pour l'agent ${SPECIALISTS[action.agent].label}.` };
      }
      return entry.run(action.args ?? {}, action.agent);
    },

    // A response test: the agent answers the question in test mode, reading
    // what it needs and writing nothing; its answer is checked against the
    // direction's words.
    async testAgent(agentId, question) {
      if (!SPECIALISTS[agentId]) {
        throw new DirectorAgentError(`Agent inconnu : ${agentId}.`, "AGENT_UNKNOWN");
      }
      if (!configured()) {
        throw new DirectorAgentError("Les tests de réponses interrogent l'IA : renseignez OPENAI_API_KEY dans .env.", "AGENT_NOT_CONFIGURED");
      }
      resolvedClient ??= await clientFactory({ apiKey });
      const context = baseContext(freshOutcome(), null, true);
      context.team = { ...context.team, client: resolvedClient };
      const settings = agentConfig ? await agentConfig.settings(agentId) : null;
      const run = await runSpecialist({
        ...agentToolParams(agentId, context),
        mission: question,
        forbiddenTools: settings?.forbiddenTools ?? [],
        dryRun: true,
        briefing: [tradeNote(agentConfig?.templateId), ...(books ? await agentBriefing(agentId, context) : []), ...(agentConfig ? await agentConfig.briefing(agentId) : [])].filter(Boolean),
        callModel: (payload) => askModel(resolvedClient, payload, { aiUsage, agent: agentId }),
        model,
        today: formatDate(clock())
      });
      return { answer: run.answer, tools: run.tools };
    },

    // A reference PDF read into text by the model, once, at import.
    async readPdfText({ name, base64 }) {
      if (!configured()) {
        throw new DirectorAgentError("La lecture d'un PDF passe par l'IA : renseignez OPENAI_API_KEY dans .env.", "AGENT_NOT_CONFIGURED");
      }
      resolvedClient ??= await clientFactory({ apiKey });
      const response = await askModel(resolvedClient, {
        model,
        instructions: "Tu recopies le texte d'un document d'entreprise pour une base documentaire. Recopie fidèlement tout le texte, dans l'ordre, sans résumer ni commenter ni corriger ; les tableaux, une ligne par rangée avec les colonnes séparées par « | ». Une page sans texte lisible : [page sans texte].",
        input: [{ role: "user", content: [{ type: "input_file", filename: name, file_data: `data:application/pdf;base64,${base64}` }, { type: "input_text", text: "Recopie le texte de ce document." }] }]
      }, { aiUsage, agent: "director" });
      return outputText(response);
    },

    // confidential: false when the person asking may not see salaries and
    // confidential expenses; the direction on WhatsApp may.
    // channel: "whatsapp" when the direction writes on the company's number;
    // what waits for a validation is then validated there, by a word.
    // agent: a specialist the person writes to directly (CDC section 2),
    // instead of the Director; null or "director" for the Director.
    // rights: what the person's company role opens (security/rights.js); the
    // agents then use only the tools of those modules. Null: everything.
    // ownership: for a person held to « ses propres dossiers », what is theirs
    // (security/ownership.js); the agents then read only that.
    // An exchange the cockpit answered itself (« valide », « annule » on
    // WhatsApp), kept in the conversation so the Director knows what became of
    // what it prepared. No model is called.
    async remember({ conversationId = null, userId = null, said = "", answer = "" } = {}) {
      const stored = conversationId ? await conversationStore.get(conversationId) : null;
      if (!stored || stored.userId !== (userId ?? null) || !said || !answer) {
        return false;
      }
      await conversationStore.save(conversationId, {
        ...stored,
        updatedAt: clock().toISOString(),
        items: recentTurns([...stored.items, { role: "user", content: said }, { role: "assistant", content: answer }])
      });
      return true;
    },

    async chat({ message, photos = [], files = [], conversationId = null, userId = null, confidential = true, channel = "cockpit", agent = null, author = "", rights = null, mayRemove = true, ownership = null, secondFactor = null } = {}) {
      const direct = agent && agent !== "director" ? String(agent) : null;
      if (direct && !SPECIALISTS[direct]) {
        throw new DirectorAgentError(`Agent inconnu : ${direct}.`, "AGENT_UNKNOWN");
      }
      if (rights && !rights.canUseAgent(direct ?? "director")) {
        throw new DirectorAgentError(direct ? `Votre rôle ne donne pas accès à l'agent ${SPECIALISTS[direct].label}.` : "Votre rôle ne donne pas accès au Gérant.", "AGENT_FORBIDDEN");
      }
      if (direct && ((Array.isArray(photos) && photos.length > 0) || (Array.isArray(files) && files.length > 0))) {
        throw new DirectorAgentError("Les photos et les documents s'envoient au Gérant, qui les transmet à l'agent concerné.", "AGENT_FILE_INVALID");
      }
      const stored = conversationId ? await conversationStore.get(conversationId) : null;
      // A conversation goes on with the one it was started with.
      const previous = stored && stored.userId === (userId ?? null) && (stored.agent ?? null) === direct ? stored : null;
      const id = previous ? conversationId : randomUUID();
      const newPhotos = checkPhotos(photos);
      const newFiles = checkFiles(files, (previous?.fileCount ?? 0) + 1);
      const typed = typeof message === "string" ? message.trim() : "";
      if (typed === "" && newPhotos.length === 0 && newFiles.length === 0) {
        throw new DirectorAgentError("Le message est vide.", "AGENT_MESSAGE_EMPTY");
      }
      if (!this.isConfigured()) {
        throw new DirectorAgentError("L'agent IA n'est pas configuré : renseignez OPENAI_API_KEY dans .env.", "AGENT_NOT_CONFIGURED");
      }
      if (aiUsage && await aiUsage.overBudget()) {
        throw new DirectorAgentError("Le budget IA du mois est atteint : Le Gérant s'arrête jusqu'au mois prochain. Pour continuer, relevez HKIDS_AI_BUDGET_USD (ou retirez HKIDS_AI_BUDGET_STOP) et redémarrez le cockpit.", "AGENT_BUDGET_REACHED");
      }
      resolvedClient ??= await clientFactory({ apiKey });

      const items = recentTurns(previous?.items ?? []);
      // Photos are numbered across the conversation, so "la photo n° 2" keeps
      // meaning the same picture from one message to the next.
      const conversationPhotos = [...(previous?.photos ?? []), ...newPhotos];
      const numbers = newPhotos.map((_, index) => conversationPhotos.length - newPhotos.length + index + 1);
      const fallback = newPhotos.length > 0 ? "Voici une photo." : "Voici un document.";
      const text = [typed || fallback, ...(numbers.length > 0 ? [`[Photos jointes : ${numbers.map((n) => `n° ${n}`).join(", ")}]`] : [])].join("\n\n");
      const userItem = newPhotos.length === 0 && newFiles.length === 0
        ? { role: "user", content: text }
        : { role: "user", content: [
          { type: "input_text", text },
          ...newFiles.map((file) => file.part),
          ...newPhotos.map((url) => ({ type: "input_image", image_url: url, detail: "auto" }))
        ] };
      items.push(userItem);

      const outcome = freshOutcome(conversationPhotos);
      const context = baseContext(outcome, userId, confidential !== false);
      context.rights = rights;
      context.mayRemove = mayRemove;
      // "missing" on WhatsApp when the message carried no accepted code;
      // "verified" when it did; null in the cockpit.
      context.secondFactor = secondFactor;
      if (ownership) {
        scopeContext(context, ownership);
      }
      if (direct) {
        const reply = await directMessage(direct, typed, previous?.items ?? [], { context, author });
        items.push({ role: "assistant", content: reply });
        await conversationStore.save(id, { userId: userId ?? null, agent: direct, updatedAt: clock().toISOString(), items: recentTurns(items), photos: [], fileCount: 0 });
        return Object.freeze({
          conversationId: id,
          agent: Object.freeze({ id: direct, label: SPECIALISTS[direct].label }),
          reply,
          documents: Object.freeze(outcome.documents),
          directorResponse: null,
          agentRuns: Object.freeze(outcome.agentRuns),
          messages: Object.freeze(outcome.messages),
          foundDocuments: Object.freeze(outcome.found),
          exports: Object.freeze(outcome.exports),
          plan: null,
          alerts: outcome.alerts
        });
      }
      const briefing = [...await directorBriefing(context), await activeTeamNote(agentConfig), ...(channel === "whatsapp" ? [WHATSAPP_CHANNEL_NOTE] : []), darijaAmountNote(typed), darijaReplyNote(typed)].filter(Boolean);
      let reply = "";
      const done = [];
      for (let round = 0; round <= MAX_TOOL_ROUNDS; round += 1) {
        const payload = {
          model,
          instructions: instructions(formatDate(clock()), briefing),
          input: items,
          tools: rights ? TOOLS.filter((tool) => rights.allowsTool(tool.name)) : TOOLS,
          // The last round answers with what was gathered, instead of asking
          // for one more tool and leaving the direction with no answer.
          ...(round === MAX_TOOL_ROUNDS ? { tool_choice: "none" } : {})
        };
        let response;
        try {
          response = await askModel(resolvedClient, payload, { aiUsage, agent: "director" });
        } catch (error) {
          // Nothing was done yet: the person sends the message again. After an
          // action, sending it again would do it twice: what was done is said,
          // and the conversation kept.
          if (done.length === 0) {
            throw error;
          }
          reply = `L'IA s'est interrompue avant la fin de ma réponse. Avant cela, ces actions ont déjà été lancées : ${[...new Set(done)].join(", ")}. Vérifiez-les avant de renvoyer votre message, pour ne pas les faire deux fois.`;
          items.push({ role: "assistant", content: reply });
          break;
        }
        const output = Array.isArray(response.output) ? response.output : [];
        items.push(...output);
        const calls = output.filter((item) => item.type === "function_call");
        if (calls.length === 0 || round === MAX_TOOL_ROUNDS) {
          reply = outputText(response);
          break;
        }
        const results = await Promise.all(calls.map((call) => runTool(call, context)));
        done.push(...calls.filter((call, index) => !readsOnlyTool(call.name) && results[index]?.ok !== false).map((call) => call.name.replace(/_/g, " ")));
        calls.forEach((call, index) => {
          items.push({ type: "function_call_output", call_id: call.call_id, output: JSON.stringify(results[index]) });
        });
      }

      // The model has seen the pictures and documents in this turn and said
      // what they show. Later turns keep that text, the numbers and the start of
      // each document, not the files: resending them with every message would be
      // slow and costly.
      if (newPhotos.length > 0 || newFiles.length > 0) {
        const remembered = [
          text,
          ...(newPhotos.length > 0 ? ["[Photos vues à ce message ; elles restent disponibles par leur numéro comme visuel d'un bon de commande.]"] : []),
          ...newFiles.map((file) => file.remembered)
        ];
        items[items.indexOf(userItem)] = { role: "user", content: remembered.join("\n") };
      }
      await conversationStore.save(id, {
        userId: userId ?? null,
        updatedAt: clock().toISOString(),
        items: recentTurns(items),
        photos: conversationPhotos,
        fileCount: (previous?.fileCount ?? 0) + newFiles.length
      });
      return Object.freeze({
        conversationId: id,
        reply: reply || "Je n'ai pas pu formuler de réponse. Pouvez-vous reformuler ?",
        documents: Object.freeze(outcome.documents),
        directorResponse: outcome.directorResponse,
        agentRuns: Object.freeze(outcome.agentRuns),
        messages: Object.freeze(outcome.messages),
        // The documents found in the register, each with its PDF to open.
        foundDocuments: Object.freeze(outcome.found),
        // The Excel files made in this turn, to download from the answer.
        exports: Object.freeze(outcome.exports),
        plan: outcome.planId ? await withObjectiveMeasure(await planStore.get(outcome.planId), { loadObjectiveRecords, clock }) : null,
        alerts: outcome.alerts,
        // An action waited for the authenticator's code (WhatsApp).
        needsCode: outcome.needsCode === true
      });
    }
  });
}

// A message written straight to one agent: it answers with its own tools,
// settings and rights, as on a mission from the Director, and is told who
// wrote and what was said before in this conversation.
async function directMessage(agentId, typed, earlier, { context, author }) {
  const said = (item) => {
    if (typeof item?.content === "string") return item.content;
    if (Array.isArray(item?.content)) return item.content.map((part) => part?.text ?? "").filter(Boolean).join(" ");
    return "";
  };
  const history = earlier
    .filter((item) => item?.role === "user" || item?.role === "assistant")
    .slice(-6)
    .map((item) => `${item.role === "user" ? author || "Direction" : "Toi"} : ${said(item).slice(0, 1200)}`)
    .filter((line) => !/ : $/.test(line));
  const mission = [
    `${author ? `${author} t'écrit` : "La direction t'écrit"} directement, sans passer par Le Gérant.`,
    ...(history.length > 0 ? ["Ce que vous vous êtes dit juste avant :", ...history] : []),
    `Message : ${typed}`,
    "Réponds-lui directement, dans ton métier, avec tes outils et tes droits habituels. Ce qui revient à un autre responsable ou demande une décision de la direction, dis-le et propose de passer par Le Gérant ; ne génère aucun document définitif et n'écris à aucun client sans sa validation."
  ].join("\n");
  const run = await runAgent(agentId, mission, context);
  return run.answer || "Je n'ai pas pu formuler de réponse. Pouvez-vous reformuler ?";
}

// The cockpit sends each photo as a JPEG or PNG data URL, the two formats a
// purchase order can carry as its visual, so a photo shown to the Director can
// also go on the document.
function checkPhotos(photos) {
  if (photos === undefined || photos === null) {
    return [];
  }
  if (!Array.isArray(photos) || photos.length > MAX_PHOTOS_PER_MESSAGE) {
    throw new DirectorAgentError(`Joignez au plus ${MAX_PHOTOS_PER_MESSAGE} photos par message.`, "AGENT_PHOTO_INVALID");
  }
  return photos.map((photo) => {
    const { image, error } = parseReferenceImage(photo);
    if (!image) {
      throw new DirectorAgentError(
        error === "REFERENCE_IMAGE_TOO_LARGE" ? "Une photo dépasse 3 Mo." : "Une photo n'a pas pu être lue (JPEG ou PNG attendu).",
        "AGENT_PHOTO_INVALID"
      );
    }
    return photo.trim();
  });
}

function checkFiles(files, firstNumber) {
  try {
    return readAttachments(files, { firstNumber });
  } catch (error) {
    if (error instanceof ChatAttachmentError) {
      throw new DirectorAgentError(error.message, "AGENT_FILE_INVALID");
    }
    throw error;
  }
}

async function defaultClientFactory({ apiKey }) {
  const { default: OpenAI } = await import("openai");
  return new OpenAI({ apiKey });
}

// GPT-5, GPT-6 and the o-series reason before answering; on these tasks a long
// reasoning only makes Hiba wait. OPENAI_REASONING_EFFORT overrides the level.
const REASONING_EFFORT = ["minimal", "low", "medium", "high"].includes(process.env.OPENAI_REASONING_EFFORT)
  ? process.env.OPENAI_REASONING_EFFORT
  : "low";

// GPT-6 and the o-series refuse "minimal": they get "low", the lowest they take.
export function withReasoning(payload, effort = REASONING_EFFORT) {
  const model = String(payload.model);
  if (!/^(gpt-[5-9]|o\d)/.test(model)) {
    return payload;
  }
  return { ...payload, reasoning: { effort: effort === "minimal" && !model.startsWith("gpt-5") ? "low" : effort } };
}

// Every call to the model is counted for the agent that made it. Counting
// never gets in the way of the answer.
async function askModel(client, payload, { aiUsage = null, agent = "director" } = {}) {
  const response = await callModel(client, payload);
  if (aiUsage && response?.usage) {
    await aiUsage.record({ agent, model: payload.model, usage: response.usage }).catch(() => {});
  }
  return response;
}

async function callModel(client, payload) {
  try {
    return await client.responses.create(withStorage(withReasoning(brandPayload(payload))));
  } catch (cause) {
    const status = cause?.status ?? null;
    // No answer at all, as when the internet is down: saying so tells Hiba what
    // to check, where "did not answer" sent her looking at OpenAI.
    const unreachable = status === null && /^APIConnection/.test(cause?.constructor?.name ?? "");
    const message = status === 401
      ? "La clé OpenAI est refusée : vérifiez OPENAI_API_KEY dans .env."
      : status === 429
        ? "Le compte OpenAI n'a plus de crédit ou est limité pour le moment."
        : unreachable
          ? "Impossible de joindre OpenAI : la connexion internet semble coupée. Vérifiez le Wi-Fi ou la box, puis réessayez."
          : status === 400
            ? "OpenAI a refusé cette conversation. Ouvrez une nouvelle conversation et reposez la question."
            : status === 403
              ? "Le compte OpenAI n'a pas accès à ce modèle ou à ce pays (code 403) : vérifiez OPENAI_MODEL et le compte OpenAI."
              : status === 404
                // OpenAI retires its models at a date it announces: the same
                // code, another thing to do.
                ? /deprecat/i.test(String(cause?.message ?? ""))
                  ? "OpenAI a retiré le modèle configuré (code 404) : mettez un modèle en service dans OPENAI_MODEL (.env)."
                  : "Le modèle OpenAI demandé n'existe pas pour ce compte (code 404) : vérifiez OPENAI_MODEL dans .env."
                : status !== null && status >= 500
                  ? `OpenAI est en panne de son côté (code ${status}). Réessayez dans quelques minutes.`
                  // The status, when there is one, lets a photo of the screen say
                  // what went wrong.
                  : `Le service OpenAI n'a pas répondu${status ? ` (code ${status})` : ""}. Réessayez dans un instant.`;
    // What OpenAI said, in the server's terminal: never the key, only the
    // status and its message, so the next refusal is not a guess.
    if (!unreachable && status !== 401 && status !== 429) {
      console.error(`[Director IA] OpenAI ${status ?? "sans statut"} : ${String(cause?.message ?? cause).slice(0, 300)}`);
    }
    throw new DirectorAgentError(message, "AGENT_MODEL_UNAVAILABLE", { status, unreachable });
  }
}

function outputText(response) {
  if (typeof response.output_text === "string" && response.output_text.trim() !== "") {
    return response.output_text.trim();
  }
  return (response.output ?? [])
    .filter((item) => item.type === "message")
    .flatMap((item) => item.content ?? [])
    .map((part) => part.text ?? "")
    .join("\n")
    .trim();
}

// « Ses propres dossiers »: the sources the agents read are narrowed to the
// person's own records, so that no tool, however it asks, reaches another's
// clients, quotes, documents or orders.
function scopeContext(context, own) {
  const all = context.workshop;
  context.workshop = Object.freeze({
    ...all,
    order: async (number) => {
      const order = await all.order(number);
      return order && own.ownOrder(order) ? order : null;
    },
    book: async () => (await all.book()).filter((order) => own.ownOrder(order))
  });
  const documents = context.documentService;
  const issuedOwn = async (type, number) => {
    const entry = (await documents.listIssued()).find((other) => other.type === type && String(other.number) === String(number));
    return Boolean(entry) && own.ownDocument(entry);
  };
  context.documentService = new Proxy(documents, {
    get(target, key) {
      if (key === "listIssued") {
        return async () => (await target.listIssued()).filter((entry) => own.ownDocument(entry));
      }
      if (key === "readIssued" || key === "readIssuedPdf") {
        return async (type, number, ...rest) => ((await issuedOwn(type, number)) ? target[key](type, number, ...rest) : null);
      }
      const value = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    }
  });
  const archive = context.archive;
  context.archive = new Proxy(archive, {
    get(target, key) {
      if (key === "search") {
        return async (query) => (await target.search(query)).filter((entry) => own.ownDocument(entry));
      }
      if (key === "pdf") {
        return async (stem) => {
          const found = await target.pdf(stem);
          return found && own.ownDocument(found.entry) ? found : null;
        };
      }
      const value = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    }
  });
  const sheets = context.books?.clients;
  if (sheets) {
    const mine = async (who) => {
      const client = await sheets.get(who);
      if (!own.ownClient(client)) {
        throw new ClientBookError("Aucune fiche ne correspond dans vos dossiers : je n'ai pas l'information.", "CLIENT_NOT_FOUND");
      }
      return client;
    };
    context.books = Object.freeze({
      ...context.books,
      clients: Object.freeze({
        ...sheets,
        list: async (...args) => (await sheets.list(...args)).filter((client) => own.ownClient(client)),
        get: mine,
        update: async (who, fields) => sheets.update((await mine(who)).number, fields),
        note: async (who, ...rest) => sheets.note((await mine(who)).number, ...rest),
        remove: async (who, ...rest) => sheets.remove((await mine(who)).number, ...rest),
        // A sheet opened by the person is theirs.
        add: async (fields) => sheets.add({ ...fields, seller: fields.seller || [...own.keys][0] || "" })
      })
    });
  }
  context.ownership = own;
}

// A list of refused tools that also refuses what the person's rights do not
// open: read with includes(), as the agents' toolset reads it.
function personForbids(list, rights) {
  return rights ? { includes: (name) => list.includes(name) || !rights.allowsTool(name) } : list;
}

// An action the direction wants to validate waits for it, whoever carries it:
// the specialist whose tool it is has the setting; a tool that is the
// Director's alone follows the new company's defaults.
async function heldForDirection(tool, args, context) {
  const { agentConfig } = context;
  if (!agentConfig || context.validated || typeof agentConfig.holdAction !== "function" || readsOnlyTool(tool)) {
    return null;
  }
  const carrier = SPECIALIST_IDS.find((id) => agentToolParams(id, context).extraTools.some((entry) => entry.tool.name === tool)) ?? null;
  const settings = carrier ? await agentConfig.settings(carrier) : { heldTools: defaultHeldTools(), heldThresholds: {} };
  // Under the general stop, every action waits, whatever its setting.
  const stopped = typeof agentConfig.stopState === "function" && (await agentConfig.stopState()).stopped;
  if (!stopped && !needsValidation(settings, tool, args)) {
    return null;
  }
  const action = await agentConfig.holdAction(carrier ?? "director", { tool, args, mission: "Demandé au Gérant", by: context.userId ?? "director" });
  await context.books?.team.log({ agent: carrier ?? "director", kind: "validation", text: `Action « ${tool} » gardée pour la validation de la direction (n° ${action.number}).`, ref: `validation:${action.number}`, by: "director" });
  return { ok: true, en_attente: `Action n° ${action.number} gardée pour la validation de la direction : elle ne s'exécutera qu'après son accord (vue Équipe IA). Ne la présente pas comme faite.` };
}

async function runTool(call, context) {
  let args;
  try {
    args = JSON.parse(call.arguments || "{}");
  } catch {
    return { ok: false, erreur: "Arguments illisibles." };
  }
  // A tool outside the person's rights is never run, even if asked for.
  if (context.rights && !context.rights.allowsTool(call.name)) {
    return { ok: false, erreur: "Le rôle de la personne qui demande ne donne pas accès à cette information : je n'ai pas l'information." };
  }
  const refused = codeRequired(context, call.name);
  if (refused) {
    return refused;
  }
  try {
    const held = await heldForDirection(call.name, args, context);
    if (held) {
      return held;
    }
    if (AUTOMATION_TOOL_NAMES.includes(call.name)) {
      return await runAutomationTool(call.name, args, context, context.userId ?? "director");
    }
    if (ANALYSIS_TOOL_NAMES.includes(call.name)) {
      return await runAnalysisTool(call.name, args, context);
    }
    if (HR_TOOL_NAMES.includes(call.name)) {
      return await runHrTool(call.name, args, context, context.userId ?? "director");
    }
    if (ADMIN_TOOL_NAMES.includes(call.name)) {
      return await runAdminTool(call.name, args, context, context.userId ?? "director");
    }
    if (CLIENT_TOOL_NAMES.includes(call.name)) {
      return await runClientTool(call.name, args, context, context.userId ?? "director");
    }
    if (EMAIL_TOOL_NAMES.includes(call.name)) {
      return await runEmailTool(call.name, args, context);
    }
    if (call.name === "rapport_periodique") {
      if (context.confidential === false) {
        return { ok: false, erreur: "Le rapport de la direction est réservé à la direction." };
      }
      if (!context.periodicReport) {
        return { ok: false, erreur: "Les rapports ne sont pas disponibles : je n'ai pas l'information." };
      }
      const report = await context.periodicReport(args.periode);
      return { ok: true, source: "livres du cockpit (documents émis, journal de caisse, carnet d'atelier, Amélioration, stock)", rapport: report.text };
    }
    if (CAPACITY_TOOL_NAMES.includes(call.name)) {
      return await runCapacityTool(call.name, args, context, context.userId ?? "director");
    }
    if (BUDGET_TOOL_NAMES.includes(call.name)) {
      return await runBudgetTool(call.name, args, context, context.userId ?? "director");
    }
    if (STOCK_TOOL_NAMES.includes(call.name)) {
      return await runStockTool(call.name, args, context, context.userId ?? "director");
    }
    if (call.name === MEASURE_TOOL.name) {
      return await measure(args, context);
    }
    if (call.name === PLAN_TOOL.name) {
      return await recordPlan(args, context);
    }
    if (call.name === LIST_PLANS_TOOL.name) {
      return await listPlans(args, context);
    }
    if (call.name === ADJUST_PLAN_TOOL.name) {
      return await adjustPlan(args, context);
    }
    if (call.name === COHERENCE_TOOL.name) {
      return await runCoherence(context);
    }
    if (call.name === ACCOUNTING_TOOL.name) {
      return await exportAccounting(args, context);
    }
    if (call.name === AI_COST_TOOL.name) {
      return context.aiUsage ? { ok: true, ...(await context.aiUsage.summary({ month: text(args.mois) })) } : { ok: false, erreur: "Le suivi des coûts de l'IA n'est pas activé sur ce poste." };
    }
    if (call.name === FOLLOW_DOSSIER_TOOL.name) {
      return await followDossier(args, context);
    }
    if (call.name === SEARCH_DOCUMENT_TOOL.name) {
      return await searchDocument(args, context);
    }
    if (call.name === EXCEL_TOOL.name) {
      return await exportExcel(args, context);
    }
    if (call.name === PDF_TOOL.name) {
      return await attachPdf(args, context);
    }
    if (call.name === WORKSHOP_BOOK_TOOL.name) {
      return await readWorkshopBook(args, context);
    }
    if (call.name === ADVANCE_ORDER_TOOL.name) {
      return await advanceOrder(args, context, "director");
    }
    if (call.name === CLIENT_LINK_TOOL.name) {
      return await clientLink(args, context, "director");
    }
    if (call.name === ASSIGN_TASK_TOOL.name) {
      return await assignTask(args, context, context.userId ?? "direction");
    }
    if (call.name === LINKED_TASKS_TOOL.name) {
      return await createLinkedTasks(args, context, context.userId ?? "direction");
    }
    if (call.name === TASK_TOOL.name) {
      return await updateTask(args, context, "director");
    }
    if (call.name === COMMERCIAL_ANALYSIS_TOOL.name) {
      return await commercialAnalysisFor(args, context);
    }
    if (call.name === ATTRIBUTE_QUOTE_TOOL.name) {
      return await attributeQuote(args, context, "director");
    }
    if (call.name === SALES_TARGET_TOOL.name) {
      if (context.confidential === false) {
        return { ok: false, erreur: "L'objectif commercial est fixé par la direction seule." };
      }
      return await setSalesTarget(args, context, context.userId ?? "director");
    }
    if (call.name === SALES_REPORT_TOOL.name) {
      return await salesReportFor(args, context);
    }
    if (call.name === FOLLOW_UP_TOOL.name) {
      return await recordFollowUp(args, context, "director");
    }
    if (call.name === ORDER_TEAM_TOOL.name) {
      return await setOrderTeam(args, context, "director");
    }
    if (call.name === RESERVE_TOOL.name) {
      return await deliveryReserve(args, context, "director");
    }
    if (call.name === QUALITY_TOOL.name) {
      return await qualityControl(args, context, "director");
    }
    if (call.name === TIME_TOOL.name) {
      return await workshopTime(args, context, "director");
    }
    if (call.name === PUBLISH_PHOTO_TOOL.name) {
      return await publishPhoto(args, context, "director");
    }
    if (call.name === CASH_BALANCE_TOOL.name) {
      return await cashBalance(args, context);
    }
    if (call.name === ANOMALIES_TOOL.name) {
      return await listAnomalies(args, context);
    }
    if (call.name === REPORT_ANOMALY_TOOL.name) {
      return await reportAnomaly(args, context, "director");
    }
    if (call.name === LINK_MEMBER_TOOL.name) {
      return await linkMember(args, context, "director");
    }
    if (call.name === "deleguer_a_un_agent") {
      return withCoherence(await delegate(args, context), context);
    }
    if (call.name === "point_entreprise") {
      return withCoherence(await companyPoint(args, context), context);
    }
    return { ok: false, erreur: `Outil inconnu : ${call.name}` };
  } catch (error) {
    return { ok: false, erreur: error.message };
  }
}

// Builds the document exactly as the documents panel would send it, then asks
// the document service for the same preview a person would get.
async function prepareDocument(args, { documentService, clock, outcome, books, ownership = null }, preparedBy = null) {
  const documentType = DOCUMENT_TYPES[args.type];
  // A person held to their own records works on their own quotes only.
  if (ownership && text(args.reference_devis) && !ownership.ownQuote(text(args.reference_devis)) && !ownership.ownClientName(text(args.client_nom))) {
    return { ok: false, erreur: `Le devis n° ${text(args.reference_devis)} n'est pas dans les dossiers de la personne qui demande : je n'ai pas l'information.` };
  }
  if (!documentType) {
    return { ok: false, erreur: "Type de document inconnu." };
  }

  const purchaseOrder = documentType === HKIDS_DOCUMENT_TYPES.PURCHASE_ORDER;
  const creditNote = documentType === HKIDS_DOCUMENT_TYPES.CREDIT_NOTE;
  const receipt = documentType === HKIDS_DOCUMENT_TYPES.PAYMENT_RECEIPT;
  // A credit note and a receipt say how the money moves, from their own list;
  // neither carries a schedule.
  const settlementChoices = creditNote ? CREDIT_NOTE_SETTLEMENTS : receipt ? PAYMENT_RECEIPT_METHODS : null;
  if (settlementChoices && !settlementChoices.includes(text(args.mode_paiement))) {
    return { ok: false, erreur: `Préciser mode_paiement parmi : ${settlementChoices.join(", ")}. S'il n'est pas dans la mission, demande-le à la direction.` };
  }
  if (creditNote && !text(args.reference_facture)) {
    return { ok: false, erreur: "Un avoir corrige une facture : donner reference_facture (le numéro de la facture). S'il manque, demande-le à la direction." };
  }
  if (receipt && !text(args.reference_facture) && !text(args.reference_devis)) {
    return { ok: false, erreur: "Un reçu dit ce qu'il règle : donner reference_devis (ou reference_facture). S'il manque, demande-le à la direction." };
  }
  if (Object.keys(PAYMENT_RULES).length === 0) {
    return { ok: false, erreur: `Document non préparé : ${noPlansText()}.` };
  }
  const termsRule = PAYMENT_RULES[args.conditions_paiement] ?? PAYMENT_RULES[STANDARD_PLAN];
  if (!COMPANY.paymentPlans && termsRule === PAYMENT_RULES["50/50"] && !purchaseOrder) {
    return { ok: false, erreur: "Le 50/50 n'est possible que sur un bon de commande. Utiliser 60/20/20." };
  }

  const replaces = args.remplace === true;
  if (replaces && !text(args.numero)) {
    return { ok: false, erreur: "Pour corriger un document existant, donner son numéro (numero)." };
  }
  const number = text(args.numero) || await documentService.nextDocumentNumber(documentType);
  if (!number) {
    return { ok: false, erreur: `Aucun numéro connu pour ce type de document : demander à l'utilisatrice le numéro à utiliser.` };
  }
  // A corrected order keeps its visual unless another photo is given.
  const issued = replaces ? await documentService.readIssued(documentType, number) : null;
  if (replaces && !issued) {
    return { ok: false, erreur: `Aucun ${args.type.replace(/_/g, " ")} n° ${number} n'a été généré : rien à corriger. Vérifier le numéro, ou préparer un nouveau document (remplace = false).` };
  }

  // This tool writes no rebate: correcting such a document here would lose it,
  // and raise the price without a word.
  const before = issued?.input;
  if (before && (before.discount || (before.items ?? []).some((item) => item.discountPercent || item.discountAmount))) {
    return { ok: false, erreur: `Le document n° ${number} porte une remise, que cet outil ne sait pas reprendre. Dis à la direction de le corriger dans la vue Documents.` };
  }

  // A receipt records money received: no tax, the amount is the amount.
  // A correction keeps the rate of the document it corrects; any other takes
  // the one asked for, or the company's.
  const askedRate = text(args.taux_tva).replace("%", "").replace(",", ".").trim();
  if (askedRate && !(Number(askedRate) >= 0 && Number(askedRate) <= 100)) {
    return { ok: false, erreur: `Taux de TVA illisible : ${args.taux_tva}. Donner un pourcentage, ou une chaîne vide pour le taux habituel.` };
  }
  const ownRate = before ? rateOfIssued(before) : defaultVatRate();
  const tvaRate = receipt ? 0 : askedRate ? rateOfPercent(askedRate) : ownRate;
  const items = (Array.isArray(args.lignes) ? args.lignes : []).map((line) => {
    const price = Number(line.prix_unitaire);
    const unitPriceHt = receipt || line.prix_ttc === false ? unitPrice(price) : unitPrice(price / (1 + tvaRate));
    return {
      designation: text(line.designation),
      unit: text(line.unite) || "U",
      quantity: Number(line.quantite) || 1,
      unitPriceHt,
      ...(text(line.lot) ? { lot: text(line.lot) } : {}),
      ...(line.option === true ? { option: true } : {})
    };
  });
  const calculated = calculateDocumentTotals(items, tvaRate);

  const photoNumber = Number(args.photo) || 0;
  const newImage = purchaseOrder && photoNumber > 0 ? outcome.photos?.[photoNumber - 1] : undefined;
  if (purchaseOrder && photoNumber > 0 && !newImage) {
    return { ok: false, erreur: `Il n'y a pas de photo n° ${photoNumber} dans la conversation. Mettre 0 ou le bon numéro.` };
  }
  const keptImage = purchaseOrder && !newImage ? (issued?.input?.referenceImage ?? issued?.referenceImage ?? undefined) : undefined;
  const referenceImage = newImage ?? keptImage;

  // What follows a quote is built from the quote itself, by the cockpit: the
  // order of an accepted quote, the deposit invoice, the balance invoice. The
  // lines given with the call are then not read. A quote made by hand, whose
  // content the cockpit never kept, leaves the order to the lines given.
  const nature = documentType === HKIDS_DOCUMENT_TYPES.INVOICE ? text(args.facture_nature) : "";
  const target = replaces || !text(args.reference_devis) ? null : purchaseOrder ? "purchase_order" : nature === "acompte" ? "deposit_invoice" : nature === "solde" ? "balance_invoice" : null;
  let built = null;
  if (target) {
    if (target === "deposit_invoice" && !(Number(args.acompte_pourcentage) > 0) && !(Number(args.acompte_montant) > 0)) {
      return { ok: false, erreur: "Facture d'acompte : donner acompte_pourcentage (60 pour 60 %) ou acompte_montant (TTC). S'il manque, demande-le à la direction." };
    }
    try {
      built = await documentService.fromQuote(text(args.reference_devis), target, {
        documentNumber: number,
        date: text(args.date) || formatDate(clock()),
        termsRule,
        ...(target === "deposit_invoice" ? (Number(args.acompte_pourcentage) > 0 ? { percent: Number(args.acompte_pourcentage) } : { amountTtc: Number(args.acompte_montant) }) : {}),
        ...(purchaseOrder ? { specifications: (args.caracteristiques ?? []).map(text).filter(Boolean), ...(referenceImage ? { referenceImage } : {}) } : {}),
        ...(target === "balance_invoice" && text(args.reference_bl) ? { deliveryNoteReference: text(args.reference_bl) } : {})
      });
    } catch (error) {
      const unknown = ["QUOTE_NOT_ISSUED", "QUOTE_CONTENT_UNKNOWN"].includes(error?.code);
      if (!unknown || !purchaseOrder) {
        const reasons = {
          QUOTE_NOT_ISSUED: `Aucun devis n° ${text(args.reference_devis)} n'a été généré par le cockpit : la facture ne peut pas en être tirée. Vérifie le numéro avec chercher_document.`,
          QUOTE_CONTENT_UNKNOWN: `Le devis n° ${text(args.reference_devis)} a été fait avant que le cockpit garde son contenu : prépare la facture avec ses lignes (facture_nature vide).`,
          DEPOSIT_SHARE_INVALID: "Acompte refusé : c'est une part de la vente, plus que zéro et moins que la vente entière.",
          SALE_FULLY_INVOICED: `Rien ne reste à facturer sur le devis n° ${text(args.reference_devis)} : la vente est déjà entièrement facturée. Ne prépare rien et dis-le avec les numéros des factures (suivre_dossier).`,
          PREVIOUS_INVOICE_UNKNOWN: `Le montant de la facture n° ${error?.details?.invoiceNumber ?? ""} du dossier n'a pas pu être lu : la facture de solde ne peut pas être calculée seule. Dis-le à la direction.`
        };
        if (reasons[error?.code]) {
          return { ok: false, erreur: reasons[error.code] };
        }
        throw error;
      }
    }
  }

  const input = built ?? {
    documentType,
    documentNumber: number,
    date: text(args.date) || formatDate(clock()),
    object: text(args.objet),
    client: { name: text(args.client_nom), address: text(args.client_adresse) },
    items: calculated.items.map((item) => ({ designation: item.designation, unit: item.unit, quantity: item.quantity, unitPriceHt: item.unitPriceHt, amountHt: item.amountHt, ...(item.lot ? { lot: item.lot } : {}), ...(item.option ? { option: true } : {}) })),
    totals: { totalHt: calculated.totals.totalHt, tva: calculated.totals.tva, totalTtc: calculated.totals.totalTtc },
    payment: purchaseOrder ? { termsRule } : settlementChoices ? { method: text(args.mode_paiement) } : { method: "virement bancaire", termsRule },
    ...(receipt || tvaRate !== UNSTATED_TVA_RATE || defaultVatRate() !== UNSTATED_TVA_RATE ? { tvaRate } : {}),
    ...(purchaseOrder ? { specifications: (args.caracteristiques ?? []).map(text).filter(Boolean) } : {}),
    ...(referenceImage ? { referenceImage } : {}),
    ...(text(args.reference_devis) ? { quoteReference: text(args.reference_devis) } : {}),
    ...(text(args.reference_bl) ? { deliveryNoteReference: text(args.reference_bl) } : {}),
    ...(text(args.reference_facture) ? { invoiceReference: text(args.reference_facture) } : {})
  };

  let preview;
  try {
    preview = await documentService.preview(input, { replaceExisting: replaces });
  } catch (error) {
    if (error instanceof DocumentValidationError) {
      return { ok: false, erreurs: error.errors.map((entry) => `${entry.field} : ${entry.message}`) };
    }
    if (error?.code === "PURCHASE_ORDER_NUMBER_USED" || error?.code === "DOCUMENT_NUMBER_USED") {
      return { ok: false, erreur: `Le numéro ${error.details.documentNumber} est déjà pris par un document généré ; prochain libre : ${error.details.nextNumber}. Pour corriger ce document-là, le relire avec consulter_document puis remplace = true.` };
    }
    if (error?.code === "INVOICE_EXCEEDS_SALE") {
      const { ceiling, ceilingFrom, invoicedBefore, remainingBefore, previousInvoices } = error.details;
      return {
        ok: false,
        erreur: `Facture refusée : elle ferait facturer cette vente deux fois. Montant de la vente : ${ceiling} DH TTC (selon le ${ceilingFrom}) ; déjà facturé : ${invoicedBefore} DH (factures n° ${previousInvoices.map((entry) => entry.number).join(", ")}) ; reste à facturer : ${remainingBefore} DH. Ne prépare pas de facture au-delà de ce reste ; dis-le à la direction.`
      };
    }
    if (error?.code === "QUOTE_ALREADY_ORDERED") {
      const { quoteReference, orderNumber, orderDate, client } = error.details;
      return { ok: false, erreur: `Bon de commande refusé : le devis n° ${quoteReference} a déjà son bon de commande, le BC n° ${orderNumber}${client ? ` (${client}` : ""}${orderDate ? `${client ? ", " : " ("}du ${orderDate}` : ""}${client || orderDate ? ")" : ""}. Un devis accepté ne fait qu'une commande. Pour corriger ce BC, le relire avec consulter_document puis remplace = true sous le n° ${orderNumber} ; pour une commande en plus, il faut un nouveau devis. Dis-le à la direction.` };
    }
    if (error?.code === "CREDITED_INVOICE_NOT_FOUND") {
      return { ok: false, erreur: `Avoir refusé : aucune facture n° ${error.details.invoiceReference} n'a été générée par le cockpit. Vérifie le numéro avec chercher_document, ou dis à la direction que la facture n'est pas dans le cockpit.` };
    }
    if (error?.code === "CREDIT_NOTE_EXCEEDS_INVOICE") {
      const { invoiceNumber, invoiceTotal, creditedBefore, creditableBefore, previousCreditNotes } = error.details;
      return {
        ok: false,
        erreur: `Avoir refusé : il rendrait plus que la facture n° ${invoiceNumber} (${invoiceTotal} DH TTC). Déjà en avoir : ${creditedBefore} DH${previousCreditNotes.length > 0 ? ` (avoirs n° ${previousCreditNotes.map((entry) => entry.number).join(", ")})` : ""} ; reste possible : ${creditableBefore} DH. Dis-le à la direction.`
      };
    }
    if (error?.code === "RECEIPT_EXCEEDS_SALE") {
      const { ceiling, ceilingFrom, receivedBefore, remainingToPayBefore, previousReceipts } = error.details;
      return {
        ok: false,
        erreur: `Reçu refusé : il ferait encaisser plus que la vente. Montant de la vente : ${ceiling} DH TTC (selon le ${ceilingFrom}) ; déjà reçu : ${receivedBefore} DH${previousReceipts.length > 0 ? ` (reçus n° ${previousReceipts.map((entry) => entry.number).join(", ")})` : ""} ; reste à payer : ${remainingToPayBefore} DH. Ce paiement est peut-être déjà enregistré : dis-le à la direction.`
      };
    }
    throw error;
  }

  outcome.documents.push(Object.freeze({ input, preview, preparedBy, replaces }));
  const document = preview.document;
  await books?.team.log({
    agent: preparedBy ?? "director",
    kind: "document",
    text: `${replaces ? "Correction du" : "Aperçu"} ${args.type.replace(/_/g, " ")} n° ${document.documentNumber} pour ${document.client.name} (${document.totals.totalTtc} DH TTC), à valider par la direction.`,
    ref: `${args.type}:${document.documentNumber}`,
    by: preparedBy ?? "director"
  });
  return {
    ok: true,
    type: args.type,
    numero: document.documentNumber,
    date: document.date,
    client: document.client.name,
    total_ht: document.totals.totalHt,
    tva: document.totals.tva,
    ...(receipt || document.tvaRate === UNSTATED_TVA_RATE ? {} : { taux_tva: `${String(percentOfRate(document.tvaRate)).replace(".", ",")} %` }),
    total_ttc: document.totals.totalTtc,
    ...(document.items.some((item) => item.lot) ? { lots: lotRuns(document.items).filter((run) => run.lot).map((run) => `${run.lot} : ${run.allOptions ? `${run.optionsHt} DH HT en option` : `${run.ht} DH HT`}`) } : {}),
    ...(document.totals.optionsHt !== undefined ? { options_ht: document.totals.optionsHt, total_ttc_sans_options: document.totals.totalTtc, total_ttc_avec_options: document.totals.totalTtcWithOptions } : {}),
    echeances: (document.payment?.instalments ?? []).map((part) => `${part.percent} % ${part.due} : ${part.amount} DH`),
    conditions: document.payment?.terms ?? null,
    ...(settlementChoices ? { mode_paiement: document.payment.method } : {}),
    ...(newImage ? { visuel: `photo n° ${photoNumber}` } : keptImage ? { visuel: "celui du document d'origine, conservé" } : {}),
    ...(built ? { lignes: `construites par le cockpit à partir du devis n° ${text(args.reference_devis)}, sans ressaisie${target === "balance_invoice" ? " : tout le devis, moins les factures déjà faites" : ""}` } : {}),
    ...(replaces ? { remplace: `l'ancienne version du n° ${document.documentNumber} sera archivée à la validation` } : {}),
    ...(preview.notices?.length > 0 ? { dossier: preview.notices } : {}),
    statut: "Aperçu prêt : l'utilisatrice doit cliquer « Valider et générer » dans le cockpit."
  };
}

// Where a sale stands, from any one of its documents, in the words the agents
// and the direction use.
const MAX_FOUND = 12;
const MAX_EXPORT_ROWS = 2000;
const MAX_EXPORT_COLUMNS = 30;

// The file goes with the answer (a button saves it) and, when the PC files the
// documents, into « Exports » beside the client folders, to find it again.
export async function exportExcel(args, { archive, outcome, clock = () => new Date() }) {
  const columns = (Array.isArray(args.colonnes) ? args.colonnes : []).map((name) => text(name)).slice(0, MAX_EXPORT_COLUMNS);
  const rows = (Array.isArray(args.lignes) ? args.lignes : []).slice(0, MAX_EXPORT_ROWS).map((row) => (Array.isArray(row) ? row.map((cell) => String(cell ?? "")) : []));
  if (columns.length === 0) {
    return { ok: false, erreur: "Donner au moins une colonne." };
  }
  const title = text(args.titre) || `Tableau ${COMPANY.shortName}`;
  const bytes = await renderXlsx({ title, columns, rows, total: args.total === true, sheetName: title });
  const name = xlsxFileName(title, clock());
  let saved = null;
  if (archive?.dir) {
    const folder = joinPath(archive.dir, "Exports");
    await makeDirectory(folder, { recursive: true });
    saved = joinPath(folder, name);
    await writeFileTo(saved, bytes);
  }
  outcome?.exports.push(Object.freeze({ name, title, rows: rows.length, mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", data: bytes.toString("base64"), file: saved }));
  return { ok: true, fichier: name, lignes: rows.length, colonnes: columns.length, ...(saved ? { dossier: saved } : {}), note: "Le bouton « Télécharger » est sous ta réponse." };
}

export async function exportAccounting(args, { documentService, books, archive, outcome, confidential = true, clock = () => new Date() }) {
  const from = isoOf(args.du);
  const to = isoOf(args.au);
  if ((text(args.du) && !from) || (text(args.au) && !to)) {
    return { ok: false, erreur: "Dates illisibles : écrire JJ/MM/AAAA." };
  }
  const journal = await buildJournal({
    issued: await documentService.listIssued(),
    readIssued: (type, number) => documentService.readIssued(type, number),
    cashEntries: await books.cash.entries(),
    accounts: accountsFromEnv(),
    from,
    to,
    confidential
  });
  if (journal.lines.length === 0) {
    return { ok: true, ecritures: 0, note: "Aucune écriture sur cette période : ni facture, ni avoir, ni mouvement de caisse." };
  }
  const title = `Écritures comptables${from || to ? ` ${from ? frenchOf(from) : "…"} au ${to ? frenchOf(to) : "…"}` : ""}`;
  const rows = [...journalRows(journal), ...journal.notes.map((note) => ["", "NOTE", "", "", "", note, "", ""])];
  const bytes = await renderXlsx({ title, columns: [...JOURNAL_COLUMNS], rows, total: true, sheetName: "Journal" });
  const name = xlsxFileName(title, clock());
  let saved = null;
  if (archive?.dir) {
    const folder = joinPath(archive.dir, "Exports");
    await makeDirectory(folder, { recursive: true });
    saved = joinPath(folder, name);
    await writeFileTo(saved, bytes);
  }
  outcome?.exports.push(Object.freeze({ name, title, rows: rows.length, mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", data: bytes.toString("base64"), file: saved }));
  return {
    ok: true,
    fichier: name,
    ecritures: journal.lines.length,
    total_debit: journal.totals.debit,
    total_credit: journal.totals.credit,
    equilibre: journal.totals.balanced,
    a_completer: journal.notes,
    note: "Proposition de comptes à valider par le comptable ; le bouton « Télécharger » est sous la réponse."
  };
}

function isoOf(value) {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text(value));
  return match ? `${match[3]}-${match[2]}-${match[1]}` : "";
}

function frenchOf(iso) {
  const [year, month, day] = iso.split("-");
  return `${day}/${month}/${year}`;
}

export async function attachPdf(args, { archive, outcome, clock = () => new Date() }) {
  const title = text(args.titre) || `Document ${COMPANY.shortName}`;
  const content = typeof args.contenu === "string" ? args.contenu.trim() : "";
  if (content === "") {
    return { ok: false, erreur: "Donner le contenu du document." };
  }
  let bytes;
  try {
    bytes = await renderNotePdf({ title, content, date: clock() });
  } catch (error) {
    return { ok: false, erreur: `Le PDF n'a pas pu être créé : ${error.message}` };
  }
  const name = pdfFileName(title, clock());
  let saved = null;
  if (archive?.dir) {
    const folder = joinPath(archive.dir, "Exports");
    await makeDirectory(folder, { recursive: true });
    saved = joinPath(folder, name);
    await writeFileTo(saved, bytes);
  }
  outcome?.exports.push(Object.freeze({ name, title, label: "Fichier PDF", mimeType: "application/pdf", data: bytes.toString("base64"), file: saved }));
  return { ok: true, fichier: name, ...(saved ? { dossier: saved } : {}), note: "Le PDF est joint sous ta réponse, avec le bouton « Télécharger »." };
}

// The register searched; what is found is also shown under the answer, with a
// button to open each PDF, so the direction never has to look for it.
export async function searchDocument(args, { archive, outcome }) {
  const query = { client: text(args.client), number: text(args.numero), type: text(args.type), from: text(args.du), to: text(args.au) };
  if (!Object.values(query).some(Boolean)) {
    return { ok: false, erreur: "Donner au moins un nom de client, un numéro, un type ou une date." };
  }
  const found = searchDocuments(await archive.entries(), query);
  if (found.length === 0) {
    return { ok: true, trouves: 0, documents: [], note: "Aucun document du registre ne correspond." };
  }
  const shown = found.slice(0, MAX_FOUND);
  for (const entry of shown) {
    if (outcome && !outcome.found.some((other) => other.stem === entry.stem)) {
      outcome.found.push(Object.freeze({ stem: entry.stem, type: entry.type, typeLabel: entry.typeLabel, number: entry.number, date: frenchDate(entry.date), client: entry.client, object: entry.object, totalTtc: entry.totalTtc, status: entry.status, file: entry.file }));
    }
  }
  return {
    ok: true,
    trouves: found.length,
    ...(found.length > MAX_FOUND ? { note: `Seuls les ${MAX_FOUND} plus récents sont montrés : préciser le type ou la période.` } : {}),
    ...(found.length > 1 ? { a_faire: "Plusieurs documents : liste-les avec leur date et leur numéro et demande à la direction lequel elle veut." } : {}),
    documents: shown.map((entry) => ({
      type: entry.typeLabel,
      numero: entry.number,
      date: frenchDate(entry.date),
      client: entry.client,
      objet: entry.object,
      montant_ttc: entry.totalTtc,
      statut: entry.status,
      dossier: entry.file ?? "classement non activé sur ce poste"
    }))
  };
}

async function followDossier(args, { documentService }) {
  const documentType = DOCUMENT_TYPES[args.type];
  const number = text(args.numero);
  if (!documentType || !number) {
    return { ok: false, erreur: "Donner le type et le numéro du document." };
  }
  const dossier = await documentService.dossier(documentType, number);
  if (!dossier) {
    return { ok: false, erreur: `Aucun ${args.type.replace(/_/g, " ")} n° ${number} n'a été généré par le cockpit : je n'ai pas l'information.` };
  }
  const line = (entry) => ({ numero: entry.number, date: entry.date, client: entry.client, total_ttc: entry.totalTtc });
  return {
    ok: true,
    etape: dossier.stage,
    devis: dossier.quoteNumber ? { numero: dossier.quoteNumber, ...(dossier.quote ? { date: dossier.quote.date, client: dossier.quote.client, total_ttc: dossier.quote.totalTtc } : { genere: false }) } : null,
    bons_de_commande: dossier.orders.map(line),
    bons_de_livraison: dossier.deliveryNotes.map(line),
    factures: dossier.invoices.map(line),
    avoirs: dossier.creditNotes.map(line),
    recus_de_paiement: dossier.receipts.map(line),
    montant_de_la_vente: dossier.ceiling === null ? "inconnu" : `${dossier.ceiling} DH TTC (selon le ${dossier.ceilingFrom})`,
    deja_facture: dossier.invoiced,
    ...(dossier.credited > 0 ? { dont_avoirs_deduits: dossier.credited } : {}),
    reste_a_facturer: dossier.remaining ?? "inconnu",
    deja_recu: dossier.received,
    reste_a_payer: dossier.remainingToPay ?? "inconnu",
    anomalies: dossier.anomalies
  };
}

// The workshop book in the words of the agents: the whole book in short, or one
// order in full.
async function readWorkshopBook(args, context) {
  const { workshop } = context;
  const number = text(args.numero);
  const anomalies = await syncAnomalies(context);
  if (number) {
    const order = await workshop.order(number);
    if (!order) {
      return { ok: false, erreur: `Aucun bon de commande n° ${number} n'a été généré par le cockpit : je n'ai pas l'information.` };
    }
    return {
      ok: true,
      ...orderLine(order),
      total_ttc: order.totalTtc,
      etapes: order.steps.map((step) => ({
        etape: step.id,
        nom: step.label,
        statut: WORKSHOP_STATUS_LABELS[step.status],
        responsable: step.responsible || null,
        date_prevue: step.plannedDate ? frenchDay(step.plannedDate) : null,
        commencee_le: step.startedDate ? frenchDay(step.startedDate) : null,
        terminee_le: step.doneDate ? frenchDay(step.doneDate) : null,
        note: step.note || null,
        en_retard: step.late
      })),
      equipe: orderTeam(order),
      fiche_technique: order.technicalSheets.at(-1) ? manufacturingLinks(order.number, order.technicalSheets.at(-1)) : null,
      dossier_fabrication: order.fabricationDossiers.at(-1) ? manufacturingLinks(order.number, order.fabricationDossiers.at(-1)) : null,
      bons_de_livraison_signes: (order.signatures ?? []).map((entry) => ({ numero: entry.number, signe_par: entry.name, le: frenchDay(entry.signedAt.slice(0, 10)), ...(entry.reserves ? { avec_reserves: entry.reserves } : {}) })),
      reserves_livraison: (order.reserves ?? []).map((reserve) => `n° ${reserve.number}${reserve.deliveryNote ? ` (BL ${reserve.deliveryNote})` : ""} — ${reserve.status === "levee" ? "levée" : "ouverte"} — ${reserve.text}`),
      fichiers_cnc: order.cnc.map((entry) => ({
        id: entry.id,
        url: `/api/workshop/${encodeURIComponent(order.number)}/cnc/${entry.id}`,
        obsolete: entry.obsolete,
        version: entry.version,
        fichier: entry.name,
        format: entry.format === "gcode" ? "G-code" : "DXF",
        statut: CNC_FILE_STATUS_LABELS[entry.status],
        depose_le: frenchDay(entry.depositedAt.slice(0, 10)),
        ...(entry.note ? { note: entry.note } : {}),
        ...(entry.reason ? { motif_du_refus: entry.reason } : {})
      })),
      bons_de_livraison: order.deliveryNotes,
      factures: order.invoices,
      avoirs: order.creditNotes,
      recus_de_paiement: order.receipts,
      deja_facture: order.invoiced,
      reste_a_facturer: order.remaining ?? "inconnu",
      deja_recu: order.received,
      reste_a_payer: order.remainingToPay ?? "inconnu",
      journal: order.journal.slice(-10).map((entry) => `${frenchDay(entry.at.slice(0, 10))} ${entry.at.slice(11, 16)} (${entry.by}) ${entry.text}`),
      ...anomalyLines(anomalies.filter((anomaly) => anomaly.orderNumber === order.number))
    };
  }
  const book = await workshop.book();
  if (book.length === 0) {
    return { ok: true, commandes: [], info: "Aucun bon de commande généré par le cockpit : le carnet est vide." };
  }
  return {
    ok: true,
    commandes: book.map(orderLine),
    alertes: book.flatMap((order) => order.alerts.map((alert) => `BC ${order.number} (${order.client}) : ${alert}`)),
    ...anomalyLines(anomalies)
  };
}

// The workshop book read is also where anomalies are found: a step blocked or
// late becomes one, and its agent is asked for the cause when the automatic
// analysis is on. Returns the anomalies still open.
async function syncAnomalies({ workshop, books, onNewAnomalies }) {
  if (!books) {
    return [];
  }
  const found = await books.improvement.sync(await workshop.book());
  onNewAnomalies?.(found);
  return (await books.improvement.state()).anomalies.filter((anomaly) => anomaly.status !== "levee");
}

function anomalyLines(anomalies) {
  return anomalies.length > 0 ? { anomalies_ouvertes: anomalies.map(describeAnomaly) } : {};
}

function orderLine(order) {
  return {
    bc: order.number,
    date: order.date,
    client: order.client,
    objet: order.object || null,
    devis: order.quoteNumber,
    statut: order.status,
    avancement: `${order.progress.done}/${order.progress.total} étapes terminées (${order.progress.percent} %)`,
    etape_en_cours: order.currentStep,
    chef_de_charge: order.team.lead || "à désigner",
    alertes: order.alerts
  };
}

function orderTeam(order) {
  const { lead, leadPhone, architect, architectPhone, liaison, drafter, drafterPhone } = order.team;
  return {
    chef_de_charge: lead ? `${lead}${leadPhone ? ` (${leadPhone})` : " — sans numéro : ne reçoit pas les alertes"}` : "à désigner",
    architecte: architect ? `${architect}${architectPhone ? ` (${architectPhone})` : ""}` : "aucun",
    lien_avec_l_architecte: liaison || (architect ? "à désigner" : null),
    // The drawings, the DXF and the G-code are the AI drafters' work (Hiba,
    // 16/11/2026): a person in this role is optional, never a blocker.
    dessinateur: drafter ? `${drafter}${drafterPhone ? ` (${drafterPhone})` : ""}` : "aucun (facultatif : fiche technique, DXF et G-code sont préparés par les agents IA du bureau d'études)"
  };
}

async function deliveryReserve(args, context, by) {
  const { workshop, books } = context;
  const number = text(args.numero);
  const describe = (reserve) => ({
    numero: reserve.number,
    bon_de_livraison: reserve.deliveryNote || null,
    reserve: reserve.text,
    ecrite_par: reserve.source === "client" ? `le client (${reserve.by}), à la signature en ligne` : `l'équipe (${reserve.by})`,
    le: frenchDay(reserve.at.slice(0, 10)),
    statut: reserve.status === "levee" ? `levée le ${frenchDay(reserve.liftedAt.slice(0, 10))} : ${reserve.liftNote}` : "ouverte"
  });
  try {
    if (args.action === "lister") {
      const order = await workshop.order(number);
      if (!order) {
        return { ok: false, erreur: `Aucun bon de commande n° ${number} n'a été généré par le cockpit.` };
      }
      return { ok: true, bc: order.number, client: order.client, reserves: order.reserves.map(describe), info: order.reserves.length ? undefined : "Aucune réserve sur cette livraison." };
    }
    const agent = SPECIALISTS[by] ? by : "after_sales";
    const { reserve, order } = args.action === "lever"
      ? await workshop.liftReserve(number, text(args.reserve), { note: text(args.note), by })
      : await workshop.addReserve(number, { deliveryNote: text(args.bon_de_livraison), text: text(args.texte), by });
    await books?.team.log({ agent, kind: "atelier", text: `BC ${order.number} (${order.client}) — ${order.journal.at(-1).text}`, ref: `bc:${order.number}`, by });
    await syncAnomalies(context).catch(() => []);
    return { ok: true, bc: order.number, enregistre: order.journal.at(-1).text, reserve: describe(reserve) };
  } catch (error) {
    if (error instanceof WorkshopError) {
      return { ok: false, erreur: error.message };
    }
    throw error;
  }
}

// The quality control of an order, against the direction's grid. Nothing is
// assumed: each point is what the person who checked said of it.
async function qualityControl(args, context, by) {
  const { workshop, books } = context;
  const number = text(args.numero);
  const grid = await books.qualityGrid.grid();
  const describe = (control) => ({
    numero: control.number,
    le: frenchDay(control.at.slice(0, 10)),
    par: control.controller,
    verdict: QUALITY_RESULTS[control.verdict],
    points: control.results.map((entry) => `${entry.label} : ${QUALITY_RESULTS[entry.result]}${entry.note ? ` (${entry.note})` : ""}`)
  });
  try {
    if (args.action === "grille") {
      const order = number ? await workshop.order(number) : null;
      if (number && !order) {
        return { ok: false, erreur: `Aucun bon de commande n° ${number} n'a été généré par le cockpit.` };
      }
      return {
        ok: true,
        grille: grid.points.map((point) => `${point.label}${point.detail ? ` — ${point.detail}` : ""}`),
        ...(grid.custom ? {} : { info: "Grille modèle du métier de l'entreprise : la direction la règle dans le carnet d'atelier." }),
        ...(order ? { bc: order.number, client: order.client, controles: order.qualityControls.map(describe), ...(order.qualityControls.length ? {} : { a_faire: "Aucun contrôle enregistré pour ce bon de commande." }) } : {})
      };
    }
    const answers = (Array.isArray(args.resultats) ? args.resultats : []).map((entry) => ({ point: entry?.point, result: entry?.resultat, note: entry?.note }));
    const { control, order } = await workshop.controlQuality(number, { points: grid.points, answers, controller: text(args.controleur), by });
    const agent = SPECIALISTS[by] ? by : "production";
    await books.team.log({ agent, kind: "atelier", text: `BC ${order.number} (${order.client}) — ${order.journal.findLast((entry) => entry.text.startsWith("Contrôle qualité n°"))?.text ?? `contrôle qualité n° ${control.number}`}`, ref: `bc:${order.number}`, by });
    await syncAnomalies(context).catch(() => []);
    return {
      ok: true,
      bc: order.number,
      controle: describe(control),
      suite: control.verdict === "conforme"
        ? "Contrôle qualité terminé : le Commercial prépare le message au client pour convenir de la date de livraison et d'installation."
        : "Étape bloquée : la livraison attend que ce qui ne va pas soit repris, puis un nouveau contrôle conforme."
    };
  } catch (error) {
    if (error instanceof WorkshopError) {
      return { ok: false, erreur: error.message };
    }
    throw error;
  }
}

async function workshopTime(args, context, by) {
  const { workshop, books } = context;
  const number = text(args.numero);
  const summary = (order) => ({
    bc: order.number,
    client: order.client,
    total: hoursText(order.time.total),
    par_etape: order.time.byStep.map((entry) => `${entry.label} : ${hoursText(entry.hours)}`),
    par_personne: order.time.byPerson.map((entry) => `${entry.who} : ${hoursText(entry.hours)}`)
  });
  try {
    if (args.action === "lister") {
      const order = await workshop.order(number);
      if (!order) {
        return { ok: false, erreur: `Aucun bon de commande n° ${number} n'a été généré par le cockpit.` };
      }
      return {
        ok: true,
        ...summary(order),
        lignes: order.time.entries.map((entry) => `[${entry.id}] ${frenchDay(entry.day)} · ${entry.who} · ${entry.stepLabel} · ${hoursText(entry.hours)}${entry.note ? ` (${entry.note})` : ""}`),
        ...(order.time.entries.length ? {} : { info: "Aucun temps noté sur cette commande." })
      };
    }
    const { order } = args.action === "retirer"
      ? await workshop.removeTime(number, text(args.ligne), { reason: text(args.note), by })
      : await workshop.addTime(number, { step: text(args.etape), who: text(args.qui), hours: text(args.heures), day: text(args.jour), note: text(args.note), by });
    const agent = SPECIALISTS[by] ? by : "production";
    await books.team.log({ agent, kind: "atelier", text: `BC ${order.number} (${order.client}) — ${order.journal.at(-1).text}`, ref: `bc:${order.number}`, by });
    return { ok: true, enregistre: order.journal.at(-1).text, ...summary(order) };
  } catch (error) {
    if (error instanceof WorkshopError) {
      return { ok: false, erreur: error.message };
    }
    throw error;
  }
}

async function setOrderTeam(args, { workshop, books }, by) {
  const role = (value) => (text(value) === "" ? undefined : text(value) === "-" ? "" : text(value));
  try {
    const { changed, order } = await workshop.setTeam(text(args.numero), {
      lead: role(args.chef_de_charge),
      leadPhone: role(args.telephone_chef_de_charge),
      architect: role(args.architecte),
      architectPhone: role(args.telephone_architecte),
      liaison: role(args.lien_architecte),
      drafter: role(args.dessinateur),
      drafterPhone: role(args.telephone_dessinateur)
    }, { by });
    if (changed) {
      await books?.team.log({ agent: SPECIALISTS[by] ? by : "production", kind: "atelier", text: `BC ${order.number} (${order.client}) — ${order.journal.at(-1).text}`, ref: `bc:${order.number}`, by });
    }
    return { ok: true, bc: order.number, enregistre: changed ? order.journal.at(-1).text : "rien de nouveau", equipe: orderTeam(order) };
  } catch (error) {
    if (error instanceof WorkshopError) {
      return { ok: false, erreur: error.message };
    }
    throw error;
  }
}

// The G-code of the panels, from the same design as the DXF.
const GCODE_TOOL = Object.freeze({
  type: "function",
  name: "preparer_gcode",
  description: "G-code des pièces CNC de la fiche technique validée : REFUSÉ avant validation humaine de tous les DXF courants du même dessin. Paramètres réels CNC, post-processeur qualifié et simulation sans erreur obligatoires. Dépôt versionné rattaché à la fiche et au dossier, à valider par le responsable atelier avant utilisation.",
  parameters: DRAW_DXF_TOOL.parameters
});

const TECHNICAL_SHEET_TOOL = Object.freeze({
  type: "function", name: "preparer_fiche_technique",
  description: 'Prépare une fiche technique À VALIDER humainement, plans SVG et volumes OBJ. fiche = JSON {title, units:"mm", notes, parts:[{ref,name,length,width,thickness,quantity,material,confirmed,materialId,operations:[{type:"cnc"|"sciage_panneaux"|"rabotage"|"autre",machine,instructions,checks}], stock:{length,width,margin,kerf}, grain,rotationAllowed,features:[],contour,position:{x,y,z,plane:"xy"|"xz"|"yz"}}]}. stock requis pour scie ; materialId du profil atelier pour CNC ; features et contour selon pieces_libres, seulement si nécessaires. confirmed true pour des valeurs fournies ; sans toutes les informations renvoie des questions et aucun fichier. Positions optionnelles : sans elles la 3D présente des pièces séparées. Aucun défaut de matériau ni de poste.',
  parameters: { type: "object", additionalProperties: false, properties: { numero: { type: "string" }, fiche: { type: "string", description: "Fiche technique structurée en JSON, uniquement d'après les informations fournies." } }, required: ["numero", "fiche"] }
});
const FABRICATION_TOOL = Object.freeze({
  type: "function", name: "preparer_dossier_fabrication",
  description: "Transforme la fiche technique courante validée en dossier versionné : liste des pièces, débit, calepinage scie et fiches par opération avec machine et instructions. Aucun fichier si la fiche n'est pas validée. CNC uniquement pour les pièces concernées via dessiner_dxf ensuite.",
  parameters: { type: "object", additionalProperties: false, properties: { numero: { type: "string" } }, required: ["numero"] }
});
const DESIGN_DELEGATE_TOOL = Object.freeze({
  type: "function", name: "deleguer_bureau_etudes",
  description: "Le directeur de production confie une mission à l'un des deux dessinateurs IA distincts et rassemble ses livrables. Transmettre le BC, la fiche technique et toutes les informations connues.",
  parameters: { type: "object", additionalProperties: false, properties: { agent: { type: "string", enum: ["dessinateur_2d3d", "dessinateur_methodes"] }, mission: { type: "string" } }, required: ["agent", "mission"] }
});

function manufacturingLinks(number, item) {
  const files = [...item.files.filter((f) => !/_OP\d+/.test(f.name)), ...item.files.filter((f) => /_OP\d+/.test(f.name))];
  return {
    id: item.id, version: item.version, status: item.status, technicalSheetId: item.technicalSheetId,
    technicalSheetVersion: item.technicalSheetVersion, title: item.data?.title,
    nombre_pieces: item.data?.parts.length, nombre_operations: item.operations?.length,
    apercu_pieces: item.data?.parts.slice(0, 5).map((p) => ({ ref: p.ref, name: p.name, length: p.length, width: p.width, thickness: p.thickness, quantity: p.quantity, material: p.material })),
    files: files.slice(0, 8).map((f) => ({ id: f.id, name: f.name, url: `/api/workshop/${encodeURIComponent(number)}/fabrication/files/${f.id}` })),
    fichiers_supplementaires: Math.max(0, item.files.length - 8),
    dossier_complet: `Tous les fichiers et détails sont disponibles dans le cockpit, commande ${number}, Dossier de fabrication.`
  };
}

async function prepareTechnicalSheet(args, { workshop }, by) {
  try {
    let data;
    try { data = JSON.parse(args.fiche); } catch { return { ok: false, erreur: "La fiche doit être un objet JSON lisible." }; }
    const result = await workshop.saveTechnicalSheet(text(args.numero), data, { by });
    return result.ok ? { ...result, sheet: manufacturingLinks(text(args.numero), result.sheet) } : result;
  } catch (error) {
    if (error instanceof WorkshopError) return { ok: false, erreur: error.message, code: error.code };
    throw error;
  }
}

async function prepareFabrication(args, { workshop }, by) {
  try {
    const dossier = await workshop.prepareFabrication(text(args.numero), { by });
    return { ok: true, dossier: manufacturingLinks(text(args.numero), dossier) };
  } catch (error) {
    if (error instanceof WorkshopError) return { ok: false, erreur: error.message, code: error.code };
    throw error;
  }
}

const PILOT_TOOL = Object.freeze({
  type: "function",
  name: "programme_pilote",
  description: "Programme pilote de la CNC : une pièce d'essai (120 × 80 mm, un perçage, une poche, une ouverture) à usiner dans une chute de 250 × 180 × 18 mm, pour qualifier le post-processeur sur la vraie machine avant tout G-code de production. preparer : génère son G-code, simulé, à télécharger sous la réponse (à usiner par l'opérateur, en surveillant la machine). resultat : enregistre ce que l'opérateur a constaté (conforme ou non, avec ce qu'il a mesuré), seulement quand la direction ou l'atelier le rapporte ; conforme qualifie le post-processeur sur cette machine.",
  parameters: {
    type: "object",
    additionalProperties: false,
    properties: {
      action: { type: "string", enum: ["preparer", "resultat"] },
      conforme: { type: "boolean", description: "Pour resultat : la pièce d'essai est conforme (cotes, profondeurs, état de coupe)." },
      notes: { type: "string", description: "Pour resultat : ce qui a été contrôlé et mesuré, tel que rapporté. Chaîne vide pour preparer." }
    },
    required: ["action", "conforme", "notes"]
  }
});

// The engine draws; the files are deposited on the order like the
// draughtsman's, and wait for the direction. A panel already deposited for the
// same design (same fingerprint in its name) is not deposited twice.
async function drawDxf(args, { workshop, designOffice, books }, by) {
  const number = text(args.numero);
  const order = await workshop.order(number);
  if (!order) {
    return { ok: false, erreur: `Le bon de commande n° ${number} n'est pas au carnet d'atelier.` };
  }
  const technicalSheet = order.technicalSheets.at(-1);
  const dossier = order.fabricationDossiers.at(-1);
  if (technicalSheet?.status !== "valide" || dossier?.technicalSheetId !== technicalSheet.id) return { ok: false, erreur: "Fournir et valider la fiche technique, puis préparer son dossier de fabrication avant les DXF.", code: "WORKSHOP_TECHNICAL_SHEET_NOT_VALIDATED" };
  if (!technicalSheet.data.parts.some((p) => p.operations.some((op) => op.type === "cnc"))) return { ok: true, pret: true, dxf_deposes: [], suite: "Aucune pièce ne nécessite la CNC dans cette fiche technique." };
  let result;
  try {
    result = await designOffice.draw(cncRequest(technicalSheet.data));
  } catch (error) {
    if (error instanceof DesignOfficeError) {
      return { ok: false, erreur: error.message };
    }
    throw error;
  }
  if (!result?.ok) {
    return result ?? { ok: false, erreur: "Le moteur de dessin n'a rien renvoyé." };
  }
  const { panneaux: sheets = [], plans_pieces: partPlans = [], ...drawing } = result;
  const answer = { ...drawing, bc: number, panneaux: sheets.map(({ dxf_base64: _file, svg_base64: _svg, placements: _placements, ...sheet }) => sheet) };
  if (!result.pret) {
    return { ...answer, dxf: "aucun : il reste des informations à donner ou à confirmer (voir raisons et questions)." };
  }
  const mismatched = (result.pieces ?? []).find((p) => {
    const source = technicalSheet.data.parts.find((part) => `${part.ref} — ${part.name}` === p.designation);
    return source && Math.abs(source.thickness - Number(String(p.epaisseur).replace(",", "."))) > 0.001;
  });
  if (mismatched) return { ok: false, erreur: `L'épaisseur du profil atelier diffère de la fiche technique validée : ${mismatched.designation}. Corriger et faire revalider la fiche.`, code: "WORKSHOP_THICKNESS_MISMATCH" };
  await workshop.addFabricationFiles(number, dossier.id, [...partPlans.map((plan) => ({ name: `plan-cnc-${plan.ref}-${String(result.empreinte).slice(0, 8)}.svg`, content: Buffer.from(plan.svg_base64, "base64").toString("utf8") })), ...sheets.flatMap((panel) => [
    ...(panel.svg_base64 ? [{ name: `calepinage-cnc-${panel.matiere}-${panel.numero}-${String(result.empreinte).slice(0, 8)}.svg`, content: Buffer.from(panel.svg_base64, "base64").toString("utf8") }] : []),
    { name: `calepinage-cnc-${panel.matiere}-${panel.numero}-${String(result.empreinte).slice(0, 8)}.json`, content: JSON.stringify({ order: number, technicalSheetId: technicalSheet.id, dossierId: dossier.id, designHash: result.empreinte, ...panel, dxf_base64: undefined, svg_base64: undefined }, null, 2) }
  ])]);
  const deposited = [];
  const already = [];
  for (const sheet of sheets) {
    const name = `BC${number}_${sheet.matiere}_panneau${sheet.numero}-${sheet.sur}_${String(result.empreinte).slice(0, 8)}.dxf`;
    if ((order.cnc ?? []).some((entry) => entry.name === name && !entry.obsolete && entry.technicalSheetId === technicalSheet.id && entry.status !== "refuse")) {
      already.push(name);
      continue;
    }
    try {
      await workshop.depositCncFile(number, {
        content: sheet.dxf_base64,
        name,
        note: `${result.nom_meuble}, ${sheet.nom_matiere}, panneau ${sheet.numero}/${sheet.sur}, ${sheet.pieces} pièce(s) : préparé par l'agent Production (dessinateur méthodes)`,
        by,
        technicalSheetId: technicalSheet.id,
        dossierId: dossier.id,
        designHash: result.empreinte
      });
      deposited.push(name);
    } catch (error) {
      if (error instanceof WorkshopError) {
        return { ...answer, dxf_deposes: deposited, blocage: error.message };
      }
      throw error;
    }
  }
  if (deposited.length > 0) {
    await books?.team.log({ agent: "production", kind: "atelier", text: `BC ${number} (${order.client}) — ${result.nom_meuble} : ${deposited.length} DXF déposé(s), à valider par la direction.`, ref: `bc:${number}`, by });
  }
  return {
    ...answer,
    dxf_deposes: deposited,
    deja_deposes: already,
    fichiers: (await workshop.order(number)).cnc.filter((f) => !f.obsolete && f.designHash === result.empreinte && f.format === "dxf").map((f) => ({ id: f.id, name: f.name, url: `/api/workshop/${encodeURIComponent(number)}/cnc/${f.id}` })),
    suite: "Le directeur de production transmet les DXF à la direction. Le G-code attend la validation de la direction de tous ces DXF courants ; il sera ensuite simulé et validé par le responsable atelier."
  };
}

// The machine files of an order, deposited like the draughtsman's: each waits
// for the direction, and the same program is never deposited twice.
async function prepareGcode(args, { workshop, designOffice, books }, by) {
  const number = text(args.numero);
  const order = await workshop.order(number);
  if (!order) {
    return { ok: false, erreur: `Le bon de commande n° ${number} n'est pas au carnet d'atelier.` };
  }
  const sheet = order.technicalSheets.at(-1);
  const dossier = order.fabricationDossiers.at(-1);
  if (sheet?.status !== "valide" || dossier?.technicalSheetId !== sheet.id) return { ok: false, pret: false, erreur: "Fiche technique et dossier de fabrication courants requis.", raisons: ["Fournir et valider la fiche technique."], code: "WORKSHOP_TECHNICAL_SHEET_NOT_VALIDATED" };
  const dxfs = order.cnc.filter((f) => f.format === "dxf" && !f.obsolete && f.technicalSheetId === sheet.id && f.dossierId === dossier.id);
  const blocked = () => ({ ok: false, pret: false, raisons: ["Tous les DXF de la version courante doivent être validés par la direction avant toute génération de G-code."], code: "WORKSHOP_DXF_NOT_VALIDATED" });
  if (!dxfs.length || dxfs.some((f) => f.status !== "valide")) return blocked();
  let result;
  try {
    const request = cncRequest(sheet.data);
    const current = await designOffice.draw(request);
    if (!current?.pret || dxfs.some((f) => f.designHash !== current.empreinte)) return blocked();
    const expected = current.panneaux.map((panel) => `BC${number}_${panel.matiere}_panneau${panel.numero}-${panel.sur}_${String(current.empreinte).slice(0, 8)}.dxf`);
    if (!expected.length || expected.some((name) => !dxfs.some((f) => f.name === name))) return blocked();
    result = await designOffice.gcode({ ...request, title: `BC ${number} ${order.client ?? ""}`.trim() });
  } catch (error) {
    if (error instanceof DesignOfficeError) {
      return { ok: false, erreur: error.message };
    }
    throw error;
  }
  if (!result?.ok) {
    return result ?? { ok: false, erreur: "Le moteur de dessin n'a rien renvoyé." };
  }
  const programs = result.programmes ?? [];
  const files = programs.flatMap((program) => program.fichiers.map((file) => ({ program, file })));
  const answer = {
    ...result,
    bc: number,
    programmes: programs.map((program) => ({ ...program, fichiers: program.fichiers.map(({ gcode: _text, ...file }) => file) }))
  };
  if (!result.pret) {
    return { ...answer, gcode: "aucun : voir raisons." };
  }
  if (!files.length || files.some(({ file }) => file.simulation?.ok !== true) || dxfs.some((f) => f.designHash !== result.empreinte)) return { ok: false, pret: false, raisons: ["Simulation sans erreur et dessin conforme aux DXF validés requis."], code: "WORKSHOP_CNC_SIMULATION_REQUIRED" };
  const deposited = [];
  const already = [];
  const nameOf = ({ program, file }) => `BC${number}_${program.matiere}_panneau${program.panneau}_${file.nom.replace(/\.nc$/, "")}_${String(result.empreinte_cam).slice(0, 8)}.nc`;
  for (const [index, { program, file }] of files.entries()) {
    const name = nameOf({ program, file });
    if ((order.cnc ?? []).some((entry) => entry.name === name && !entry.obsolete && entry.technicalSheetId === sheet.id && entry.status !== "refuse")) {
      already.push(name);
      continue;
    }
    try {
      await workshop.depositCncFile(number, {
        content: Buffer.from(file.gcode, "utf8"),
        name,
        note: `G-code ${index + 1}/${files.length}, ${program.nom_matiere}, panneau ${program.panneau}, fraise(s) ${file.fraises.join(", ")}, post-processeur ${result.post.nom}, simulation sans erreur${file.simulation.duree_min ? `, environ ${file.simulation.duree_min} min` : ""} : préparé par l'agent Production ; à contrôler par l'opérateur avant de lancer`,
        by,
        technicalSheetId: sheet.id,
        dossierId: dossier.id,
        designHash: result.empreinte,
        sourceDxfIds: dxfs.map((f) => f.id),
        simulation: file.simulation,
        camHash: result.empreinte_cam,
        expectedGcodeNames: files.map(nameOf)
      });
      deposited.push(name);
    } catch (error) {
      if (error instanceof WorkshopError) {
        return { ...answer, gcode_deposes: deposited, blocage: error.message };
      }
      throw error;
    }
  }
  if (deposited.length > 0) {
    await books?.team.log({ agent: "production", kind: "atelier", text: `BC ${number} (${order.client}) — ${result.nom_meuble} : ${deposited.length} fichier(s) G-code déposé(s), à valider par la direction.`, ref: `bc:${number}`, by });
  }
  return {
    ...answer,
    gcode_deposes: deposited,
    deja_deposes: already,
    fichiers: (await workshop.order(number)).cnc.filter((f) => !f.obsolete && f.format === "gcode" && f.technicalSheetId === sheet.id).map((f) => ({ id: f.id, name: f.name, url: `/api/workshop/${encodeURIComponent(number)}/cnc/${f.id}` })),
    ordre_d_execution: files.map(({ program, file }, index) => `${index + 1}. ${program.nom_matiere} panneau ${program.panneau} — fraise(s) ${file.fraises.join(", ")}`),
    suite: "Chaque fichier attend la validation de la direction dans le cockpit (vue Atelier) ; l'opérateur contrôle fraises, origines et fixation avant de lancer, dans l'ordre d'exécution."
  };
}

async function pilotProgram(args, { designOffice, books, outcome }, by) {
  try {
    if (args.action === "resultat") {
      const answer = await designOffice.recordPilot({ conforming: args.conforme === true, notes: text(args.notes), by });
      if (answer?.ok) {
        await books?.team.log({ agent: "production", kind: "atelier", text: `Programme pilote CNC : ${answer.statut === "qualifie" ? `conforme, post-processeur ${answer.post} qualifié sur la machine` : "non conforme"}${text(args.notes) ? ` (${text(args.notes)})` : ""}.`, by });
      }
      return answer;
    }
    const pilot = await designOffice.pilot();
    if (!pilot?.ok || !pilot.pret) {
      return pilot;
    }
    for (const file of pilot.fichiers) {
      outcome?.exports.push(Object.freeze({
        name: `PILOTE_${file.nom}`,
        title: `Programme pilote CNC — ${file.nom}`,
        label: `G-code, fraise(s) ${file.fraises.join(", ")}`,
        mimeType: "text/plain",
        data: Buffer.from(file.gcode, "utf8").toString("base64")
      }));
    }
    const { fichiers, ...rest } = pilot;
    return {
      ...rest,
      fichiers: fichiers.map(({ gcode: _text, ...file }) => file),
      note: "Les fichiers sont à télécharger sous la réponse. À usiner dans une chute uniquement, opérateur présent, puis mesurer la pièce d'essai."
    };
  } catch (error) {
    if (error instanceof DesignOfficeError) {
      return { ok: false, erreur: error.message };
    }
    throw error;
  }
}

async function workshopProfile(args, { designOffice, books }, by) {
  try {
    if (args.action !== "confirmer") {
      return await designOffice.readProfile();
    }
    const values = Object.fromEntries((Array.isArray(args.valeurs) ? args.valeurs : [])
      .filter((entry) => text(entry?.cle) !== "")
      .map((entry) => [text(entry.cle), text(entry.valeur).replace(",", ".")]));
    const answer = await designOffice.confirmProfile({ question: text(args.reglage), values, by });
    if (answer?.ok) {
      const detail = Object.entries(values).map(([key, value]) => `${key} = ${value}`).join(", ");
      await books?.team.log({ agent: "production", kind: "atelier", text: `Profil d'atelier : ${text(args.reglage)} confirmé${detail ? ` (${detail})` : ""}.`, by });
      return { ok: true, confirme: text(args.reglage), valeurs: values };
    }
    return answer;
  } catch (error) {
    if (error instanceof DesignOfficeError) {
      return { ok: false, erreur: error.message };
    }
    throw error;
  }
}

async function advanceOrder(args, { workshop, books }, by) {
  try {
    const { changed, order } = await workshop.advance(text(args.numero), text(args.etape), {
      status: text(args.statut),
      responsible: text(args.responsable),
      plannedDate: text(args.date_prevue),
      doneDate: text(args.date_reelle),
      note: text(args.note),
      by
    });
    if (changed) {
      await books?.team.log({ agent: SPECIALISTS[by] ? by : "production", kind: "atelier", text: `BC ${order.number} (${order.client}) — ${order.journal.at(-1).text}`, ref: `bc:${order.number}`, by });
    }
    return {
      ok: true,
      enregistre: changed ? order.journal.at(-1).text : "rien de nouveau : le carnet disait déjà cela",
      ...orderLine(order)
    };
  } catch (error) {
    if (error instanceof WorkshopError) {
      return { ok: false, erreur: error.message };
    }
    throw error;
  }
}

async function clientLink(args, { workshop }, by) {
  const number = text(args.numero);
  try {
    if (args.action === "desactiver") {
      await workshop.closePortal(number, { by });
      return { ok: true, bc: number, lien: "désactivé : l'ancien lien n'ouvre plus rien" };
    }
    const link = await workshop.openPortal(number, { by });
    return {
      ok: true,
      bc: number,
      lien: link.url ?? link.path,
      ...(link.url ? {} : { attention: "L'adresse du site n'est pas configurée (PUBLIC_BASE_URL) : ce chemin doit être précédé de l'adresse du cockpit." }),
      ce_que_voit_le_client: "l'avancement réel, les étapes terminées, la livraison prévue, l'échéancier, les photos publiées et ses documents ; jamais les notes internes"
    };
  } catch (error) {
    if (error instanceof WorkshopError) {
      return { ok: false, erreur: error.message };
    }
    throw error;
  }
}

async function publishPhoto(args, { workshop, outcome }, by) {
  const number = Number(args.photo) || 0;
  const photo = outcome.photos?.[number - 1];
  if (!photo) {
    return { ok: false, erreur: `Il n'y a pas de photo n° ${number} dans la conversation.` };
  }
  try {
    await workshop.publishPhoto(text(args.numero), photo, { caption: text(args.legende), by });
    const order = await workshop.order(text(args.numero));
    return {
      ok: true,
      bc: text(args.numero),
      publiee: `photo n° ${number}`,
      visible: order?.portal ? "sur le lien de suivi du client" : "dès que le lien de suivi du client sera créé (lien_suivi_client)"
    };
  } catch (error) {
    if (error instanceof WorkshopError) {
      return { ok: false, erreur: error.message };
    }
    throw error;
  }
}

// An issued document as the agent needs it to prepare its correction: the same
// fields preparer_document takes, prices HT so that they come back to the
// cent. The visual itself is not sent, only whether there is one.
async function consultDocument(args, { documentService }) {
  const documentType = DOCUMENT_TYPES[args.type];
  const number = text(args.numero);
  if (!documentType || !number) {
    return { ok: false, erreur: "Donner le type et le numéro du document." };
  }
  const issued = await documentService.readIssued(documentType, number);
  if (!issued) {
    return { ok: false, erreur: `Aucun ${args.type.replace(/_/g, " ")} n° ${number} n'a été généré.` };
  }
  if (issued.source === "word") {
    return {
      ok: true,
      numero: number,
      source: "texte du fichier Word (document généré avant la conservation du contenu) : les prix unitaires y sont HT",
      texte: issued.text,
      visuel: issued.referenceImage ? "oui, il sera conservé" : "non"
    };
  }
  const input = issued.input;
  const conditions = Object.keys(PAYMENT_RULES).find((key) => PAYMENT_RULES[key] === input.payment?.termsRule) ?? input.payment?.termsRule ?? "";
  return {
    ok: true,
    numero: input.documentNumber,
    date: input.date,
    client_nom: input.client?.name ?? "",
    client_adresse: input.client?.address ?? "",
    objet: input.object ?? "",
    lignes: (input.items ?? []).map((item) => ({ designation: item.designation, quantite: item.quantity, unite: item.unit ?? "U", lot: item.lot ?? "", option: item.option === true, prix_unitaire: item.unitPriceHt, prix_ttc: false })),
    total_ttc: input.totals?.totalTtc ?? null,
    remise: input.discount ?? (input.items ?? []).filter((item) => item.discountPercent || item.discountAmount).map((item) => ({ designation: item.designation, pourcentage: item.discountPercent ?? null, montant: item.discountAmount ?? null })),
    caracteristiques: input.specifications ?? [],
    conditions_paiement: conditions,
    reference_devis: input.quoteReference ?? "",
    reference_bl: input.deliveryNoteReference ?? "",
    reference_facture: input.invoiceReference ?? "",
    mode_paiement: [...PAYMENT_RECEIPT_METHODS, ...CREDIT_NOTE_SETTLEMENTS].includes(input.payment?.method) && !input.payment?.termsRule ? input.payment.method : "",
    visuel: input.referenceImage ? "oui, il sera conservé" : "non"
  };
}

// The company's team and trade, when it is not the whole library (section 10-E).
async function activeTeamNote(agentConfig) {
  if (!agentConfig || typeof agentConfig.team !== "function") {
    return "";
  }
  const names = typeof agentConfig.namesNote === "function" ? await agentConfig.namesNote(Object.fromEntries(SPECIALIST_IDS.map((id) => [id, SPECIALISTS[id].label]))) : "";
  return [teamNote(await agentConfig.team(), agentConfig.templateId), names].filter(Boolean).join("\n");
}

async function delegate(args, context) {
  if (!SPECIALISTS[args.agent]) {
    return { ok: false, erreur: "Agent inconnu." };
  }
  // The person asking may not use this agent: it is not asked.
  if (context.rights && !context.rights.canUseAgent(args.agent)) {
    return { ok: false, erreur: `Le rôle de la personne qui demande ne donne pas accès à l'agent ${SPECIALISTS[args.agent].label} : je n'ai pas l'information.` };
  }
  if (!context.team.toolRegistry || typeof context.team.executeTool !== "function") {
    return { ok: false, erreur: "L'équipe d'agents n'est pas disponible." };
  }
  const run = await runAgent(args.agent, text(args.mission), context);
  await markAgentStepDone(run, context);
  return { ok: true, agent: run.label, outils_utilises: run.tools, reponse: run.answer };
}

// One agent at work on one mission, with the tools of its trade, told who it
// answers to, what the team did lately and the rules in force. What it was
// asked and what it answered go to the team's feed.
async function runAgent(agentId, mission, context) {
  const { team, clock, outcome, books, agentConfig } = context;
  // An agent outside the company's team (its template and plan) gets no
  // mission: the model is not called and nothing is billed.
  if (agentConfig && typeof agentConfig.isActive === "function" && !await agentConfig.isActive(agentId)) {
    return Object.freeze({
      agent: agentId,
      label: SPECIALISTS[agentId].label,
      mission,
      tools: Object.freeze([]),
      answer: `L'agent ${SPECIALISTS[agentId].label} n'est pas dans l'équipe de cette entreprise. La direction peut l'activer dans « Équipe IA » si son offre le permet.`
    });
  }
  // The direction's settings for this agent: its instructions, documents and
  // notes are told to it, the tools it was refused are taken from it.
  const settings = agentConfig ? await agentConfig.settings(agentId) : null;
  const run = await runSpecialist({
    ...agentToolParams(agentId, context),
    mission,
    // The tools the direction refused this agent, and those of the modules the
    // person asking may not open (the intersection of their rights).
    forbiddenTools: personForbids(settings?.forbiddenTools ?? [], context.rights),
    heldTools: settings?.heldTools ?? [],
    heldThresholds: settings?.heldThresholds ?? {},
    stopped: typeof agentConfig?.stopState === "function" && (await agentConfig.stopState()).stopped,
    refuseCall: (name) => codeRequired(context, name),
    holdCall: agentConfig ? async (tool, args) => {
      const action = await agentConfig.holdAction(agentId, { tool, args, mission, by: context.userId ?? "director" });
      await books?.team.log({ agent: agentId, kind: "validation", text: `Action « ${tool} » gardée pour la validation de la direction (n° ${action.number}).`, ref: `validation:${action.number}`, by: agentId });
      return { ok: true, en_attente: `Action n° ${action.number} gardée pour la validation de la direction : elle ne s'exécutera qu'après son accord (vue Équipe IA). Ne la présente pas comme faite.` };
    } : null,
    briefing: [tradeNote(agentConfig?.templateId), ...(books ? await agentBriefing(agentId, context) : []), ...(agentConfig ? await agentConfig.briefing(agentId) : [])].filter(Boolean),
    callModel: (payload) => askModel(team.client, payload, { aiUsage: context.aiUsage, agent: agentId }),
    model: team.model,
    today: formatDate(clock())
  });
  outcome.agentRuns.push(run);
  await books?.team.log({ agent: agentId, kind: "mission", text: mission, detail: run.answer, by: "director" });
  return run;
}

// Everything an agent works with, apart from its mission: what runs it, and
// what the direction sees of its tools in its settings.
function agentToolParams(agentId, context) {
  const { team, outcome, books } = context;
  return {
    agentId,
    extraTools: [
      ...(context.agentConfig ? configTools(context, agentId) : []),
      ...(books ? [...(agentId === "finance" ? [...cashTools(context, agentId), ...analysisTools(context)] : []), ...(agentId === "commercial" ? salesTools(context, agentId) : []), ...(agentId === "hr" ? hrTools(context, agentId) : []), ...(agentId === "administration" ? adminTools(context, agentId) : []), ...clientTools(context, agentId), ...emailTools(context, agentId), ...stockTools(context, agentId), ...budgetTools(context, agentId), ...capacityTools(context, agentId), ...improvementTools(context, agentId)] : []),
      ...(context.social ? socialTools(context, agentId) : []),
      ...(books && ["marketing", "community_manager"].includes(agentId) ? brandKitTools(context) : []),
      ...(SPECIALISTS[agentId].keepsRegister ? [{ tool: SEARCH_DOCUMENT_TOOL, run: (searchArgs) => searchDocument(searchArgs, context) }] : []),
      ...(SPECIALISTS[agentId].coordinatesDesign ? [{ tool: DESIGN_DELEGATE_TOOL, run: async (args) => {
        if (!["dessinateur_2d3d", "dessinateur_methodes"].includes(args.agent)) return { ok: false, erreur: "Ce rôle n'appartient pas au bureau d'études." };
        const run = await runAgent(args.agent, text(args.mission), context);
        return { ok: true, agent: run.label, reponse: run.answer, outils_utilises: run.tools };
      } }] : []),
      ...(SPECIALISTS[agentId].technicalDrafts ? [{ tool: TECHNICAL_SHEET_TOOL, run: (args, by) => prepareTechnicalSheet(args, context, by) }] : []),
      ...(SPECIALISTS[agentId].workshop === "write" ? [
        { tool: ORDER_TEAM_TOOL, run: (teamArgs, by) => setOrderTeam(teamArgs, context, by) },
        ...(context.workshop ? [{ tool: TIME_TOOL, run: (timeArgs, by) => workshopTime(timeArgs, context, by) }] : [])
      ] : []),
      ...(["production", "after_sales"].includes(agentId) && context.workshop ? [{ tool: RESERVE_TOOL, run: (reserveArgs, by) => deliveryReserve(reserveArgs, context, by) }, { tool: QUALITY_TOOL, run: (qualityArgs, by) => qualityControl(qualityArgs, context, by) }] : []),
      ...(SPECIALISTS[agentId].drafts && context.designOffice ? [
          { tool: FABRICATION_TOOL, run: (args, by) => prepareFabrication(args, context, by) },
          { tool: DRAW_DXF_TOOL, run: (drawArgs, by) => drawDxf(drawArgs, context, by) },
          { tool: GCODE_TOOL, run: (gcodeArgs, by) => prepareGcode(gcodeArgs, context, by) },
          { tool: PILOT_TOOL, run: (pilotArgs, by) => pilotProgram(pilotArgs, context, by) },
          { tool: WORKSHOP_PROFILE_TOOL, run: (profileArgs, by) => workshopProfile(profileArgs, context, by) }
      ] : [])
    ],
    // With the cockpit's registers at hand, the registry's demonstration
    // tools on the same subject are not given to the agent.
    replacedTools: books && context.workshop ? REGISTER_REPLACES[agentId] ?? [] : [],
    toolRegistry: team.toolRegistry,
    executeTool: team.executeTool,
    prepareDocumentTool: DOCUMENT_TOOL,
    prepareDocument: (documentArgs, agentId) => prepareDocument(documentArgs, context, agentId),
    catalogueTool: CATALOGUE_TOOL,
    lookUpCatalogue: (catalogueArgs) => lookUpCatalogue(catalogueArgs, context),
    consultDocumentTool: CONSULT_DOCUMENT_TOOL,
    consultDocument: (consultArgs) => consultDocument(consultArgs, context),
    followDossierTool: FOLLOW_DOSSIER_TOOL,
    followDossier: (dossierArgs) => followDossier(dossierArgs, context),
    workshopBookTool: WORKSHOP_BOOK_TOOL,
    readWorkshopBook: (bookArgs) => readWorkshopBook(bookArgs, context),
    advanceOrderTool: ADVANCE_ORDER_TOOL,
    advanceOrder: (advanceArgs, agentId) => advanceOrder(advanceArgs, context, agentId),
    clientLinkTool: CLIENT_LINK_TOOL,
    clientLink: (linkArgs, agentId) => clientLink(linkArgs, context, agentId),
    prepareMessage: (messageArgs, agentId) => recordMessage(messageArgs, agentId, outcome)
  };
}

function planSteps(steps) {
  return (Array.isArray(steps) ? steps : [])
    .filter((step) => text(step.tache) !== "")
    .map((step) => ({
      agent: SPECIALISTS[step.agent] || step.agent === "director" ? step.agent : "director",
      task: text(step.tache),
      dueDate: /^\d{4}-\d{2}-\d{2}$/.test(text(step.echeance)) ? text(step.echeance) : null
    }));
}

async function recordPlan(args, { planStore, outcome, userId, clock }) {
  const steps = planSteps(args.etapes);
  if (steps.length === 0) {
    return { ok: false, erreur: "Un plan doit avoir au moins une étape." };
  }
  const plan = await planStore.create({
    objective: text(args.objectif),
    target: objectiveTarget(args.objectif_chiffre, clock()),
    strategy: text(args.strategie),
    priorities: (Array.isArray(args.priorites) ? args.priorites : []).map(text).filter(Boolean).slice(0, 3),
    steps,
    createdBy: userId
  });
  outcome.planId = plan.id;
  return { ok: true, plan_numero: plan.number, statut: "Plan enregistré et affiché à la direction. Exécute maintenant les étapes." };
}

function describePlan(plan) {
  return {
    numero: plan.number,
    objectif: plan.objective,
    objectif_chiffre: plan.target ? `${plan.target.amount} DH (${OBJECTIVE_INDICATORS[plan.target.indicator]}) du ${plan.target.from} au ${plan.target.to}` : null,
    statut: plan.status,
    avancement: `${plan.progress.done}/${plan.progress.total} étapes (${plan.progress.percent} %)`,
    en_retard: plan.progress.overdue,
    bloquees: plan.progress.blocked,
    cree_le: plan.createdAt.slice(0, 10),
    etapes: plan.steps.map((step) => ({
      etape: step.index,
      agent: step.agent,
      tache: step.task,
      statut: STEP_LABELS[step.status],
      echeance: step.dueDate,
      en_retard: step.overdue,
      resultat: step.result ? step.result.slice(0, 300) : null
    })),
    derniers_evenements: plan.journal.slice(-4).map((entry) => `${entry.at.slice(0, 10)} : ${entry.text}`)
  };
}

async function listPlans(args, { planStore, outcome }) {
  outcome.plansListed = true;
  const status = args.statut === "all" ? null : args.statut === "done" ? "done" : "active";
  const plans = await planStore.list({ status });
  return { ok: true, nombre: plans.length, plans: plans.slice(0, 8).map(describePlan) };
}

async function adjustPlan(args, { planStore, outcome, userId }) {
  let plan = await planStore.get(String(args.numero));
  if (!plan) {
    return { ok: false, erreur: `Aucun plan n° ${args.numero}.` };
  }
  const by = "director";
  for (const change of Array.isArray(args.etapes) ? args.etapes : []) {
    plan = await planStore.updateStep(plan.id, change.etape, {
      status: change.statut || null,
      result: text(change.resultat) || null,
      dueDate: /^\d{4}-\d{2}-\d{2}$/.test(text(change.echeance)) ? text(change.echeance) : null,
      by
    });
  }
  const added = planSteps(args.nouvelles_etapes);
  if (added.length > 0) {
    plan = await planStore.addSteps(plan.id, added, { by });
  }
  if (text(args.note)) {
    plan = await planStore.addNote(plan.id, text(args.note), { by });
  }
  const closing = { terminer: "done", abandonner: "abandoned", reouvrir: "active" }[args.cloture];
  if (closing) {
    plan = await planStore.close(plan.id, closing, { by, reason: text(args.note) });
  }
  outcome.planId = plan.id;
  return { ok: true, plan: describePlan(plan), demande_par: userId ?? null };
}

// A figure the plan pursues, with its period resolved: the current month when
// none is given. No figure, no target.
function objectiveTarget(value, today) {
  const amount = Number(value?.montant);
  if (!value || !Number.isFinite(amount) || amount <= 0) {
    return null;
  }
  const month = currentMonth(today);
  const day = (entry) => (/^\d{4}-\d{2}-\d{2}$/.test(text(entry)) ? text(entry) : null);
  return {
    indicator: OBJECTIVE_INDICATORS[value.indicateur] ? value.indicateur : "ventes_signees",
    amount,
    currency: "MAD",
    from: day(value.du) ?? month.from,
    to: day(value.au) ?? month.to
  };
}

async function measure(args, { loadObjectiveRecords, clock }) {
  if (typeof loadObjectiveRecords !== "function") {
    return { ok: false, erreur: "La mesure des objectifs n'est pas disponible." };
  }
  const target = objectiveTarget({ ...args, montant: Number(args.montant) > 0 ? args.montant : 1 }, clock());
  const result = measureObjective(await loadObjectiveRecords(), { ...target, amount: Number(args.montant) || 0, today: clock() });
  return { ok: true, ...describeMeasure(result) };
}

function describeMeasure(result) {
  return {
    indicateur: result.label,
    periode: `du ${result.period.from} au ${result.period.to} (${result.period.daysLeft} jours restants)`,
    cible: result.target,
    realise: result.achieved,
    ecart: result.gap,
    pourcentage: result.percent,
    rythme_par_jour_restant: result.pacePerDay,
    ventes_signees: result.signedSales,
    encaisse: result.collected,
    a_encaisser_dans_la_periode: result.toCollect,
    devis_ouverts: result.openQuotes,
    devise: "MAD",
    donnees_de_demonstration: result.demo,
    ...(result.empty ? { remarque: "Aucun devis, commande ni encaissement n'est encore enregistré dans le cockpit : dire que la mesure part de zéro faute de données." } : {})
  };
}

// The plan as shown: a plan with a figure carries where that figure stands
// today, measured afresh each time it is read.
export async function withObjectiveMeasure(plan, { loadObjectiveRecords, clock = () => new Date() } = {}) {
  if (!plan?.target || typeof loadObjectiveRecords !== "function") {
    return plan;
  }
  const measured = measureObjective(await loadObjectiveRecords(), { ...plan.target, today: clock() });
  return Object.freeze({ ...plan, measure: measured });
}

// When an agent has worked on a step of the current plan, the step moves to
// "en cours" and keeps what the agent found. It is not "fait": an agent only
// prepares, and a follow-up drafted is not a follow-up sent. The Director marks
// it done when the task was an analysis the agent completed, Hiba when the real
// action happened. A plan picked up from an earlier day is the current one when
// the Director looked at its plans this turn and it is the only one still
// waiting on that agent; a plain task (a quote) touches no plan.
async function markAgentStepDone(run, { planStore, outcome }) {
  if (!outcome.planId && !outcome.plansListed) {
    return;
  }
  if (!outcome.planId) {
    const waiting = (await planStore.list({ status: "active" }))
      .filter((plan) => plan.steps.some((step) => step.agent === run.agent && step.status !== "done"));
    if (waiting.length !== 1) {
      return;
    }
    outcome.planId = waiting[0].id;
  }
  const plan = await planStore.get(outcome.planId);
  const step = plan?.steps.find((candidate) => candidate.agent === run.agent && candidate.status !== "done");
  if (step) {
    await planStore.updateStep(plan.id, step.index, {
      status: step.status === "todo" ? "in_progress" : null,
      result: run.answer.slice(0, 600),
      by: run.agent
    });
  }
}

// The cross-checks run once per turn, as soon as the team works on a plan or a
// company point, and their findings travel with that tool's answer for the
// Director to report. A plain task (a quote, an invoice) carries none: the
// alerts would only bury the document Hiba asked for.
async function withCoherence(result, context) {
  if (!result.ok || context.outcome.alerts !== null || typeof context.checkCoherence !== "function") {
    return result;
  }
  if (!context.outcome.planId && !context.outcome.directorResponse && !context.outcome.companyPointRead) {
    return result;
  }
  const coherence = await runCoherence(context);
  return { ...result, verification_coherence: coherence };
}

async function runCoherence({ checkCoherence, outcome }) {
  if (typeof checkCoherence !== "function") {
    return { ok: false, erreur: "La vérification de cohérence n'est pas disponible." };
  }
  const checked = await checkCoherence();
  const findings = Array.isArray(checked) ? checked : checked.findings;
  outcome.alerts = findings;
  return {
    ok: true,
    ...(checked.empty ? { remarque: "Aucun devis, commande, règlement ni achat n'est encore enregistré : il n'y a rien à croiser. Le dire, ne pas conclure que tout est cohérent." } : {}),
    nombre: findings.length,
    incoherences: findings.map((entry) => ({
      gravite: entry.severity,
      constat: entry.fact,
      agents_concernes: entry.agents,
      action_proposee: entry.action
    }))
  };
}

// The direction reads the answer itself: a message drafted to it would wait
// in « Validations » for its own approval.
const TO_DIRECTION = /^(?:(?:la|le)\s+)?(?:direction|dirigeante?|g[ée]rante?|directeur|directrice)$/i;

function recordMessage(args, agent, outcome) {
  if (TO_DIRECTION.test(text(args?.destinataire))) {
    return { ok: false, erreur: "Aucun message ne se prépare pour la direction : elle lit déjà ta réponse. Dis-lui directement ce que tu as à lui dire." };
  }
  const email = args?.canal === "email";
  const result = email ? draftEmailMessage(args, { agent }) : draftWhatsAppMessage(args, { agent });
  if (!result.ok) {
    return result;
  }
  // One message per recipient and purpose: when the Director rewrites what an
  // agent drafted, the newer text replaces the older one instead of doubling it.
  const keyOf = (draft) => `${draft.recipient.toLowerCase()}|${draft.kind}|${draft.channel ?? "whatsapp"}`;
  const key = keyOf(result.draft);
  const existing = outcome.messages.findIndex((draft) => keyOf(draft) === key);
  if (existing >= 0) {
    outcome.messages.splice(existing, 1, result.draft);
  } else {
    outcome.messages.push(result.draft);
  }
  return {
    ok: true,
    destinataire: result.draft.recipient,
    ...(email ? { canal: "e-mail", adresse_connue: result.draft.email !== null, documents_joints: result.draft.documents.length } : { numero_connu: result.draft.phone !== null }),
    // Checked against the client's sheet (« LUI ÉCRIRE EN … ») in the
    // validation centre.
    langue_du_message: LANGUAGES[detectLanguage(result.draft.message)] ?? "non reconnue",
    statut: "Message gardé dans le centre de validation du cockpit : il ne part que lorsqu'une personne autorisée le valide."
  };
}

async function lookUpCatalogue(args, { loadCatalogue }) {
  const { available, catalogue } = await loadCatalogue();
  if (!available || catalogue.length === 0) {
    return { ok: false, erreur: "Le catalogue de l'entreprise n'est pas encore renseigné : demander le prix à la direction." };
  }
  const matches = searchCatalogue(catalogue, text(args.recherche));
  if (matches.length === 0) {
    return { ok: true, produits: [], remarque: "Aucun produit du catalogue ne correspond : demander le prix." };
  }
  return {
    ok: true,
    produits: matches.map((entry) => ({
      reference: entry.reference || null,
      produit: entry.name,
      description: entry.description || null,
      prix_ttc: entry.priceTtc,
      unite: entry.unit,
      remarque: entry.note || null
    }))
  };
}

async function companyPoint(args, { runDirectorRequest, userId, outcome, confidential = true, rights = null }) {
  if (typeof runDirectorRequest !== "function") {
    return { ok: false, erreur: "Le point entreprise n'est pas disponible." };
  }
  const response = await runDirectorRequest({ message: text(args.question) || "Fais-moi le point sur mon entreprise aujourd'hui.", userId, confidential, rights });
  if (response.companyBrief) {
    outcome.companyPointRead = true;
    return describeBrief(response.companyBrief);
  }
  outcome.directorResponse = response;
  const sections = response.summary?.minimumSections ?? {};
  return {
    ok: true,
    titre: response.summary?.headline ?? null,
    source_des_donnees: [...new Set((response.summary?.domainSources ?? []).map((entry) => entry.dataSource).filter(Boolean))],
    rubriques: Object.fromEntries(Object.entries(sections)
      .filter(([, entries]) => Array.isArray(entries) && entries.length > 0)
      .map(([key, entries]) => [key, entries.slice(0, 5).map((entry) => entry.label ?? entry.reason ?? "")]))
  };
}

// The day's brief of the company's own books, as the Director reads it. An empty
// rubric is left out; with nothing at all, it says so.
function describeBrief(brief) {
  const said = (entries) => (entries ?? []).slice(0, 5).map((entry) => [entry.title, entry.detail].filter(Boolean).join(" — "));
  const rubriques = Object.fromEntries(Object.entries({
    a_faire_en_premier: said(brief.priorities),
    decisions_attendues: said(brief.decisions),
    retards: said(brief.delays),
    alertes: said(brief.alerts),
    conseils: said(brief.advice),
    chiffres: (brief.figures ?? []).map((figure) => `${figure.label} : ${figure.value}${figure.hint ? ` (${figure.hint})` : ""}`)
  }).filter(([, entries]) => entries.length > 0));
  return {
    ok: true,
    titre: [brief.summary ?? []].flat().join(" ") || null,
    source_des_donnees: ["livres du cockpit"],
    rubriques,
    consigne: "Ne cite que ce qui est écrit ici. Une rubrique absente n'a rien d'enregistré : le dire si on te le demande, ne rien supposer."
  };
}

function text(value) {
  return typeof value === "string" ? value.trim() : "";
}

function formatDate(date) {
  const day = String(date.getDate()).padStart(2, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  return `${day}/${month}/${date.getFullYear()}`;
}
