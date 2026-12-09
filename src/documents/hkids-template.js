import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { HKIDS_DOCUMENT_TYPE_LABELS, HKIDS_DOCUMENT_TYPES } from "./document-schema.js";
import { COMPANY, isPilotCompany, privacyMention } from "../company/company-profile.js";

const PROJECT_ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));

export const HKIDS_LOGO_PATH = join(PROJECT_ROOT, "assets", "documents", "hkids-logo.jpg");
// A white image of the logo's place: another company without its own logo
// never prints H-KIDS'.
export const BLANK_LOGO_PATH = join(PROJECT_ROOT, "assets", "documents", "sans-logo.jpg");

// The logo printed on the documents: the one the direction imported in the
// cockpit (PNG or JPEG), else HKIDS_LOGO_PATH when set (a JPEG; left blank, it
// is not an override), else the pilot's own or the blank one.
export function companyLogoPath(env = process.env) {
  if (COMPANY.logoFile) {
    return COMPANY.logoFile;
  }
  const configured = typeof env.HKIDS_LOGO_PATH === "string" ? env.HKIDS_LOGO_PATH.trim() : "";
  if (configured !== "") {
    return configured;
  }
  return isPilotCompany() ? HKIDS_LOGO_PATH : BLANK_LOGO_PATH;
}

// The bank details on an invoice, when the direction chose to print them
// (its sheet): « Virement : Banque X — RIB 0117… », or "".
export function invoiceBankLine(document) {
  if (document?.documentType !== "invoice" || COMPANY.printBankOnInvoices !== true || !/^\d{24}$/.test(COMPANY.rib ?? "")) {
    return "";
  }
  const rib = COMPANY.rib.replace(/^(\d{3})(\d{3})(\d{16})(\d{2})$/, "$1 $2 $3 $4");
  return `Virement : ${COMPANY.bankName ? `${COMPANY.bankName} — ` : ""}RIB ${rib}`;
}

// A logo's bytes put in a PDF, as the format its own bytes say.
export function embedLogo(pdf, bytes) {
  return bytes[0] === 0x89 && bytes[1] === 0x50 ? pdf.embedPng(bytes) : pdf.embedJpg(bytes);
}

// The main colour of the documents' bands, as red, green and blue from 0 to 1:
// the company's own, or the green they always had.
export function documentAccent() {
  const hex = /^#[0-9a-f]{6}$/i.test(COMPANY.primaryColor ?? "") ? COMPANY.primaryColor : "#80a697";
  return [1, 3, 5].map((index) => Number.parseInt(hex.slice(index, index + 2), 16) / 255);
}

// The layout the company chose for its documents (its sheet): classique, the
// green bands they always had; bandeau, the company's identity on a band of its
// colour; sobre, black and white.
export function documentModel() {
  return ["bandeau", "sobre"].includes(COMPANY.documentModel) ? COMPANY.documentModel : "classique";
}

// The language of the documents: French, or Arabic, drawn right to left.
export function documentLanguage() {
  return COMPANY.documentLanguage === "ar" ? "ar" : "fr";
}

// The typeface the company chose for its documents: sans (Arial) or serif.
export function documentFontFamily() {
  return COMPANY.fontFamily === "serif" ? "serif" : "sans";
}

// The second colour (the stamp drawn from the sheet), as red, green and blue
// from 0 to 1: the company's own, else its main colour.
export function documentSecondAccent() {
  const hex = /^#[0-9a-f]{6}$/i.test(COMPANY.secondaryColor ?? "") ? COMPANY.secondaryColor : null;
  return hex ? [1, 3, 5].map((index) => Number.parseInt(hex.slice(index, index + 2), 16) / 255) : documentAccent();
}

// What the company's box of a document carries beside « Signature / Cachet » :
// the stamp (none, drawn from the sheet, or the image imported) and the
// signature imported. Drawn from the sheet: its name, its city and its ICE.
// Neither is a certified electronic signature.
export function companySeal() {
  const mode = ["genere", "image"].includes(COMPANY.stampMode) ? COMPANY.stampMode : "aucun";
  const stampFile = mode === "image" ? COMPANY.stampFile ?? null : null;
  const ice = COMPANY.identifiers?.ice ?? "";
  return Object.freeze({
    mode: mode === "image" && !stampFile ? "aucun" : mode,
    stampFile,
    signatureFile: COMPANY.signatureFile ?? null,
    lines: Object.freeze([COMPANY.name, [COMPANY.city, COMPANY.phone].filter(Boolean).join(" — "), ice ? `ICE ${ice}` : ""].filter(Boolean))
  });
}

// The identity printed on every document: the company of this instance
// (src/company/company-profile.js), H-KIDS by default. H-KIDS' address is the
// one of the company register, as on the purchase orders and quotes: DOUAR
// HARAKAT, not the Al Mazar shop address the old templates carried.
//
// Documents used to be painted over PDF templates the company supplied. The
// company adopted the design of its purchase orders for every document, which
// is drawn in pdf-renderer.js, so there is no template to configure any more.
// Read when a document is drawn: the sheet the direction saved last.
export const HKIDS_FIXED_IDENTITY = Object.freeze({
  get companyName() { return COMPANY.name; },
  get addressLines() { return COMPANY.addressLines; },
  get email() { return COMPANY.email; },
  get phone() { return COMPANY.phone; },
  get legalLine() { return COMPANY.legalLine; },
  get footerMention() { return COMPANY.footerMention; },
  get privacyMention() { return privacyMention(COMPANY); },
  // The e-mail and phone lines, only those the company gave: never an empty
  // « Tél : ».
  get contactLines() { return Object.freeze([COMPANY.email ? `E-mail : ${COMPANY.email}` : "", COMPANY.phone ? `Tél : ${COMPANY.phone}` : ""].filter(Boolean)); },
  // « Pour H KIDS », « Livré par H KIDS » above the company's signature.
  get signatureName() { return COMPANY.name; },
  get shortName() { return COMPANY.shortName; },
  get tagline() { return COMPANY.tagline; },
  deliveryNoteColumns: Object.freeze(["Désignation", "Qté", "Prix unitaire HT", "Montant HT"]),
  invoiceColumns: Object.freeze(["Désignation", "Qté", "Unité", "PU HT", "TVA", "PU TTC", "Total HT", "Total TTC"]),
  columns: Object.freeze(["Désignation", "Qté", "Prix unitaire HT", "Montant HT"])
});

export const HKIDS_ACTIVE_PAYMENT_TERMS = Object.freeze({
  id: "hkids-60-20-20-2026",
  label: "60 % à la commande ; 20 % avant livraison ; 20 % après installation.",
  parts: Object.freeze([
    Object.freeze({ percent: 60, due: "à la commande" }),
    Object.freeze({ percent: 20, due: "avant livraison" }),
    Object.freeze({ percent: 20, due: "après installation" })
  ])
});

export function documentTitleFor(type) {
  return HKIDS_DOCUMENT_TYPE_LABELS[type] ?? null;
}

/**
 * The upstream document an invoice points at, and how to label it.
 *
 * Two flows exist. The historical invoice follows a delivery note; the invoice
 * of a commercial file follows a quote. Printing "Référence BL" whatever the
 * document carried put that label on a quote number, which is simply wrong.
 *
 * The quote is looked at first because it is the upstream document of the
 * newer flow; an invoice carrying only a delivery note reference keeps its
 * historical label. Returns null when the invoice references nothing: no
 * reference is ever invented, and none is substituted for another.
 */
export function invoiceUpstreamReference(document) {
  const quote = typeof document?.quoteReference === "string" ? document.quoteReference.trim() : "";
  if (quote !== "") {
    return Object.freeze({ field: "quoteReference", label: "Référence devis", value: quote });
  }

  const deliveryNote = typeof document?.deliveryNoteReference === "string"
    ? document.deliveryNoteReference.trim()
    : "";
  if (deliveryNote !== "") {
    return Object.freeze({ field: "deliveryNoteReference", label: "Référence BL", value: deliveryNote });
  }

  const subscription = typeof document?.subscriptionReference === "string" ? document.subscriptionReference.trim() : "";
  if (subscription !== "") {
    return Object.freeze({ field: "subscriptionReference", label: "Référence abonnement", value: subscription });
  }

  return null;
}

/**
 * The documents a delivery note refers back to.
 *
 * The delivery note of a commercial file carries both: the quote the order came
 * from, and the invoice it is billed on. Only the references the document
 * actually holds are returned, so a missing one prints nothing rather than an
 * empty label, and none is ever invented.
 */
export function deliveryNoteReferences(document) {
  const references = [];

  const quote = typeof document?.quoteReference === "string" ? document.quoteReference.trim() : "";
  if (quote !== "") {
    references.push(Object.freeze({ field: "quoteReference", label: "Référence devis", value: quote }));
  }

  const invoice = typeof document?.invoiceReference === "string" ? document.invoiceReference.trim() : "";
  if (invoice !== "") {
    references.push(Object.freeze({ field: "invoiceReference", label: "Référence facture", value: invoice }));
  }

  return Object.freeze(references);
}

// What a credit note or a receipt settles: the invoice first, then the quote,
// as each document actually carries them. None is ever invented.
export function settlementReferences(document) {
  const references = [];
  const invoice = typeof document?.invoiceReference === "string" ? document.invoiceReference.trim() : "";
  if (invoice !== "") {
    references.push(Object.freeze({ field: "invoiceReference", label: "Référence facture", value: invoice }));
  }
  const quote = typeof document?.quoteReference === "string" ? document.quoteReference.trim() : "";
  if (quote !== "") {
    references.push(Object.freeze({ field: "quoteReference", label: "Référence devis", value: quote }));
  }
  return Object.freeze(references);
}

export function isSettlementDocument(document) {
  return [HKIDS_DOCUMENT_TYPES.CREDIT_NOTE, HKIDS_DOCUMENT_TYPES.PAYMENT_RECEIPT].includes(document?.documentType);
}

export function referenceLabelFor(document) {
  if (isSettlementDocument(document)) {
    return settlementReferences(document).map((reference) => `${reference.label}: ${reference.value}`).join(" — ");
  }
  if (document.documentType === HKIDS_DOCUMENT_TYPES.INVOICE) {
    const upstream = invoiceUpstreamReference(document);
    return upstream ? `${upstream.label}: ${upstream.value}` : "";
  }
  const quote = purchaseOrderQuoteReference(document);
  if (quote) {
    return `Référence devis: ${quote}`;
  }
  return document.reference ? `Référence: ${document.reference}` : "";
}

// A purchase order made from a quote names it, so the order on paper says which
// quote the client accepted.
export function purchaseOrderQuoteReference(document) {
  if (document?.documentType !== HKIDS_DOCUMENT_TYPES.PURCHASE_ORDER) {
    return "";
  }
  return typeof document.quoteReference === "string" ? document.quoteReference.trim() : "";
}

// Describes how a document is drawn, in the place the template descriptor used
// to be, so the preview and generation responses keep their shape.
export function documentLayoutFor(type) {
  return Object.freeze({
    id: `hkids-${String(type).replace(/_/g, "-")}-builtin`,
    path: null,
    checksum: null,
    expectedChecksum: null,
    locked: false,
    expectedPageCount: null,
    sizeBytes: null
  });
}
