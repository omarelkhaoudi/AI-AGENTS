import { calculateDocumentTotals, roundMoney } from "./document-calculations.js";
import { HKIDS_DOCUMENT_TYPES } from "./document-schema.js";

// The documents that follow a quote, built from the quote itself (CDC
// section 7): the purchase order of an accepted quote, the deposit invoice
// and the balance invoice. Nothing is typed again: the client, the object,
// the lines, their rebates and the VAT rate are the quote's own, read from
// the content kept at its issue. A person or an agent only says what the
// quote cannot know: the number, the date, the share of the deposit.
//
// Each function returns the input of a document, to preview and validate as
// any other. The ledger then holds it to the sale as it does every invoice.

const { PURCHASE_ORDER, INVOICE } = HKIDS_DOCUMENT_TYPES;

export const INVOICE_KINDS = Object.freeze({ DEPOSIT: "acompte", BALANCE: "solde" });
// The unit of a line that is a share or a deduction, not a quantity of goods.
const LUMP_UNIT = "Forfait";

export class SaleDocumentError extends Error {
  constructor(message, code, details = {}) {
    super(message);
    this.name = "SaleDocumentError";
    this.code = code;
    this.details = Object.freeze({ ...details });
  }
}

function text(value) {
  return typeof value === "string" ? value.trim() : value === undefined || value === null ? "" : String(value).trim();
}

// The positions of the quote's lines that are sold: a line the quote offered as
// an option was never in its price, and does not pass to the order or the
// invoices.
function soldIndexes(quote) {
  return (Array.isArray(quote.items) ? quote.items : []).flatMap((item, index) => (item?.option === true ? [] : [index]));
}

// The quote's lines as it stated them: what is sold, its lot, and each line's
// own rebate when it has one.
function quoteLines(quote) {
  return soldIndexes(quote).map((index) => quote.items[index]).map((item) => ({
    designation: text(item.designation),
    ...(text(item.lot) ? { lot: text(item.lot) } : {}),
    unit: text(item.unit) || "U",
    quantity: Number(item.quantity),
    unitPriceHt: Number(item.unitPriceHt),
    ...(item.discountPercent === undefined ? {} : { discountPercent: Number(item.discountPercent) }),
    ...(item.discountAmount === undefined ? {} : { discountAmount: Number(item.discountAmount) })
  }));
}

// The quote's rebate as it stated it: a percentage on named lines, or a fixed
// amount. The engine's own figures (base, amount) are left out: it recomputes.
function quoteDiscount(quote) {
  const discount = quote.discount;
  if (!discount || typeof discount !== "object") {
    return null;
  }
  const label = text(discount.label);
  if (discount.fixedAmount !== undefined && discount.fixedAmount !== null && discount.fixedAmount !== "") {
    return { fixedAmount: Number(discount.fixedAmount), ...(label ? { label } : {}) };
  }
  if (discount.percent !== undefined && discount.percent !== null && discount.percent !== "") {
    // Positions among the lines sold, once the options are set aside.
    const position = new Map(soldIndexes(quote).map((original, sold) => [original, sold]));
    const targets = (discount.appliesToIndexes ?? []).filter((index) => position.has(Number(index))).map((index) => position.get(Number(index)));
    return { percent: Number(discount.percent), appliesToIndexes: targets, ...(label ? { label } : {}) };
  }
  return null;
}

function quoteRate(quote, defaultRate) {
  const rate = quote.tvaRate === undefined ? defaultRate : Number(quote.tvaRate);
  if (!Number.isFinite(rate) || rate < 0) {
    throw new SaleDocumentError("The quote's VAT rate cannot be read.", "QUOTE_CONTENT_UNKNOWN", {});
  }
  return rate;
}

function priced(items, rate, discount) {
  const calculated = calculateDocumentTotals(items, rate, discount ? { discount } : {});
  return {
    items: calculated.items.map((item, index) => ({ ...items[index], amountHt: item.amountHt })),
    totals: { totalHt: calculated.totals.totalHt, tva: calculated.totals.tva, totalTtc: calculated.totals.totalTtc }
  };
}

function header(quote, { documentType, documentNumber, date, object }) {
  return {
    documentType,
    documentNumber: text(documentNumber),
    date: text(date),
    object,
    client: { name: text(quote.client?.name), address: text(quote.client?.address) },
    quoteReference: text(quote.documentNumber)
  };
}

// The purchase order of an accepted quote: the same lines at the same prices.
export function orderFromQuote(quote, { documentNumber, date, termsRule, specifications = [], referenceImage = "", defaultRate } = {}) {
  const rate = quoteRate(quote, defaultRate);
  const discount = quoteDiscount(quote);
  const { items, totals } = priced(quoteLines(quote), rate, discount);
  return {
    ...header(quote, { documentType: PURCHASE_ORDER, documentNumber, date, object: text(quote.object) }),
    items,
    totals,
    tvaRate: rate,
    ...(discount ? { discount } : {}),
    payment: { termsRule: text(termsRule) },
    specifications: specifications.map(text).filter(Boolean),
    ...(referenceImage ? { referenceImage } : {})
  };
}

// The deposit invoice: one line, a share of the quote's net amount. Either
// `percent` of it, or `amountTtc` when the deposit was agreed as a sum.
// object: the invoice's object when the company's invoices all carry the same
// one; the quote's otherwise. What kind of invoice it is, its lines say.
export function depositInvoiceFromQuote(quote, { documentNumber, date, percent = null, amountTtc = null, method = "virement bancaire", termsRule = "", object = "", defaultRate } = {}) {
  const rate = quoteRate(quote, defaultRate);
  const sale = priced(quoteLines(quote), rate, quoteDiscount(quote)).totals;
  const byPercent = percent !== null && percent !== undefined && percent !== "";
  const share = Number(byPercent ? percent : amountTtc);
  if (!Number.isFinite(share) || share <= 0 || (byPercent && share >= 100)) {
    throw new SaleDocumentError("A deposit is a share of the sale: a percentage between 0 and 100, or an amount.", "DEPOSIT_SHARE_INVALID", { percent, amountTtc });
  }
  const amountHt = byPercent ? roundMoney(sale.totalHt * share / 100) : roundMoney(share / (1 + rate));
  if (!(amountHt > 0) || amountHt >= sale.totalHt) {
    throw new SaleDocumentError("A deposit is less than the sale it is taken on.", "DEPOSIT_SHARE_INVALID", { percent, amountTtc, saleHt: sale.totalHt });
  }
  const number = text(quote.documentNumber);
  const what = text(quote.object);
  const line = {
    designation: `${byPercent ? `Acompte de ${String(share).replace(".", ",")} %` : "Acompte"} sur le devis n° ${number}${what ? ` — ${what}` : ""}`,
    unit: LUMP_UNIT,
    quantity: 1,
    unitPriceHt: amountHt
  };
  const { items, totals } = priced([line], rate, null);
  return {
    ...header(quote, { documentType: INVOICE, documentNumber, date, object: text(object) || what }),
    invoiceKind: INVOICE_KINDS.DEPOSIT,
    items,
    totals,
    tvaRate: rate,
    payment: { method: text(method), termsRule: text(termsRule) || text(quote.payment?.termsRule) }
  };
}

// The balance invoice: everything the quote sells, then one line per invoice
// already issued on the sale, taken off. What it totals is what remains.
// `invoiced` are those invoices: { number, date, netHt }, each already net of
// its credit notes.
export function balanceInvoiceFromQuote(quote, invoiced = [], { documentNumber, date, deliveryNoteReference = "", method = "virement bancaire", termsRule = "", object = "", defaultRate } = {}) {
  const rate = quoteRate(quote, defaultRate);
  const discount = quoteDiscount(quote);
  const sold = quoteLines(quote);
  const unread = invoiced.find((entry) => !Number.isFinite(entry.netHt));
  if (unread) {
    throw new SaleDocumentError("An invoice of the sale has no amount that can be read.", "PREVIOUS_INVOICE_UNKNOWN", { invoiceNumber: unread.number });
  }
  const deductions = invoiced.filter((entry) => entry.netHt > 0).map((entry) => ({
    designation: `Acompte déjà facturé — facture n° ${entry.number}${entry.date ? ` du ${entry.date}` : ""}`,
    unit: LUMP_UNIT,
    quantity: 1,
    unitPriceHt: -roundMoney(entry.netHt),
    deduction: true
  }));
  // The rebate's lines are the quote's: the deductions come after them and
  // take no part in it.
  const { items, totals } = priced([...sold, ...deductions], rate, discount);
  if (!(totals.totalTtc > 0)) {
    throw new SaleDocumentError("Nothing remains to invoice on this sale.", "SALE_FULLY_INVOICED", { quoteReference: text(quote.documentNumber) });
  }
  return {
    ...header(quote, { documentType: INVOICE, documentNumber, date, object: text(object) || text(quote.object) }),
    ...(deductions.length > 0 ? { invoiceKind: INVOICE_KINDS.BALANCE } : {}),
    ...(text(deliveryNoteReference) ? { deliveryNoteReference: text(deliveryNoteReference) } : {}),
    items,
    totals,
    tvaRate: rate,
    ...(discount ? { discount } : {}),
    payment: { method: text(method), termsRule: text(termsRule) || text(quote.payment?.termsRule) }
  };
}
