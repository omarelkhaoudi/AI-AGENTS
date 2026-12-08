import { createHash, randomUUID } from "node:crypto";
import { HKIDS_DOCUMENT_TYPES } from "./document-schema.js";
import { validateAndPrepareDocument } from "./document-validation.js";

// A discount past a person's limit (cahier des charges plateforme, section 7:
// « soumet les remises dépassant son seuil au dirigeant » ; section 9: the exact
// action shown, the data used, the validator expected, and a change after the
// approval asks for a new one). The document is not issued: it waits in
// Validations with what it says, who asked and why; the direction's approval
// issues it as it was asked, its content checked by its fingerprint, and
// nothing else.

export const DISCOUNT_APPROVAL_KIND = "document_discount";
export const DISCOUNT_ACTION = "Émettre un document au-delà du seuil de remise";
const PRICED_TYPES = new Set([HKIDS_DOCUMENT_TYPES.QUOTE, HKIDS_DOCUMENT_TYPES.INVOICE, HKIDS_DOCUMENT_TYPES.PURCHASE_ORDER]);
const LABELS = Object.freeze({ [HKIDS_DOCUMENT_TYPES.QUOTE]: "Devis", [HKIDS_DOCUMENT_TYPES.INVOICE]: "Facture", [HKIDS_DOCUMENT_TYPES.PURCHASE_ORDER]: "Bon de commande" });

const canonical = (value) => Array.isArray(value) ? `[${value.map(canonical).join(",")}]`
  : value && typeof value === "object" ? `{${Object.keys(value).sort().filter((key) => value[key] !== undefined).map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`
  : JSON.stringify(value);

// What is asked, without the steps of the screen (the preview's token, the
// confirmation): two requests of the same document have the same fingerprint.
export function documentContent(input) {
  const { previewToken: _token, userConfirmation: _confirmation, replaceExisting: _replace, ...content } = input ?? {};
  return content;
}

export function contentFingerprint(input) {
  return createHash("sha256").update(canonical(documentContent(input))).digest("hex");
}

// The discount of a priced document, in percent of its gross amount, or null
// for a document that carries no price.
export function discountOf(input) {
  if (!PRICED_TYPES.has(input?.documentType)) {
    return null;
  }
  // The validated document carries the engine's own totals: the gross, the
  // rebates (its own and the lines'), the net.
  const { totals } = validateAndPrepareDocument(documentContent(input));
  const gross = Number(totals.totalBrutHt ?? totals.totalHt);
  const amount = Number(totals.totalDiscount ?? 0);
  const percent = gross > 0 ? Math.round((amount / gross) * 1000) / 10 : 0;
  return { percent, amount, gross, totalTtc: totals.totalTtc };
}

// Past the limit: limit null means no limit.
export function needsDiscountApproval(input, limit) {
  if (limit === null || limit === undefined) {
    return null;
  }
  const discount = discountOf(input);
  return discount && discount.percent > Number(limit) + 1e-9 ? discount : null;
}

export function isDiscountApproval(approval) {
  return approval?.metadata?.kind === DISCOUNT_APPROVAL_KIND;
}

const money = (value) => `${Number(value).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} DH`;

// The request, as the direction reads it in Validations. A same document
// already waiting is not asked twice.
export async function requestDiscountApproval({ repository, input, discount, limit, principal }) {
  const content = documentContent(input);
  const fingerprint = contentFingerprint(content);
  const waiting = (await repository.listPendingApprovals({})).find((approval) => isDiscountApproval(approval) && approval.metadata.fingerprint === fingerprint);
  if (waiting) {
    return { approval: waiting, already: true };
  }
  const who = principal?.name || principal?.userId || "une personne de l'équipe";
  const label = LABELS[content.documentType] ?? "Document";
  const approval = await repository.createApproval({
    id: randomUUID(),
    requestingAgent: who,
    requestedAction: DISCOUNT_ACTION,
    reason: [
      `${label} n° ${content.documentNumber} pour ${content.client?.name || "client non précisé"}${content.object ? ` — ${content.object}` : ""}.`,
      `Remise de ${discount.percent} % (${money(discount.amount)} sur ${money(discount.gross)} HT), au-delà du seuil de ${limit} % de ${who}.`,
      `Total TTC : ${money(discount.totalTtc)}. Demandé par ${who}.`,
      "L'accord émet ce document tel quel ; tout changement demandera un nouvel accord."
    ].join("\n"),
    affectedResource: `document:${content.documentType}:${content.documentNumber}`,
    risk: "medium",
    status: "pending",
    metadata: { kind: DISCOUNT_APPROVAL_KIND, fingerprint, input: content, percent: discount.percent, limit, requestedBy: principal?.userId ?? null, requestedByName: who }
  });
  return { approval, already: false };
}

// The content the direction approved, as it was asked: a stored request that
// no longer matches its fingerprint is not issued.
export function approvedContent(approval) {
  const content = approval?.metadata?.input;
  if (!content || contentFingerprint(content) !== approval.metadata.fingerprint) {
    throw Object.assign(new Error("Le contenu de ce document a changé depuis la demande : il n'est pas émis. Une nouvelle demande est nécessaire."), { code: "DISCOUNT_CONTENT_CHANGED" });
  }
  return content;
}
