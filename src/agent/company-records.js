import { HKIDS_DOCUMENT_TYPES } from "../documents/document-schema.js";
import { owedOn, paidOn } from "./business-analysis.js";
import { localDay } from "./cash-book.js";
import { quotePipeline } from "./sales-book.js";

// The company's own books, read as the records the cross-check
// (consistency.js) and the objectives (sales-objective.js) work on: the quotes
// and orders issued, the workshop, the money received and the purchases. What
// a book does not say is left out, never supposed: an amount that cannot be
// read stays unknown, and a deposit is not called late, since no book gives
// the day it was due.

export const COMPANY_RECORDS_SOURCE = "cockpit";

const CLIENT_MONEY = Object.freeze(["acompte_client", "solde_client", "vente_comptant"]);
const quoteId = (number) => `devis ${number}`;
const orderId = (number) => `bc ${number}`;
const money = (value) => `${new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 }).format(value).replace(/\s/g, " ")} DH`;
const record = (id, status, data) => Object.freeze({ id, status, source: COMPANY_RECORDS_SOURCE, data: Object.freeze(data) });

export function companyRecords({ issued = [], followUpState = undefined, followUpDays = undefined, orders = [], entries = [], purchases = [], today = new Date() } = {}) {
  const day = localDay(today);
  const pipeline = quotePipeline(issued, followUpState, { today, ...(followUpDays ? { days: followUpDays } : {}) });
  const named = (order) => `n° ${order.number}${order.client ? ` (${order.client})` : ""}`;
  const known = new Map(orders.map((order) => [String(order.number), order]));

  const quotes = pipeline.map((quote) => {
    // A refusal written after the order wins over it: the two contradict.
    const refused = Boolean(quote.lost) && (!quote.order || !quote.order.date || quote.lost.day >= quote.order.date);
    return record(quoteId(quote.number), refused ? "lost" : quote.order ? "accepted" : "pending_customer_reply", {
      label: `n° ${quote.number}`,
      statusLabel: refused ? "refusé" : quote.order ? "accepté" : "en attente",
      customerId: quote.client,
      amount: quote.order?.totalTtc ?? quote.totalTtc ?? null,
      issuedAt: quote.date,
      noResponseDays: quote.daysSilent
    });
  });
  // An order signed without a quote is a sale all the same.
  const quoted = new Set(pipeline.map((quote) => quote.order?.number).filter(Boolean).map(String));
  const directSales = orders.filter((order) => !quoted.has(String(order.number)) && !pipeline.some((quote) => String(quote.number) === String(order.quoteNumber ?? "")));
  for (const order of directSales) {
    quotes.push(record(orderId(order.number), "accepted", { label: `BC ${named(order)}`, customerId: order.client, amount: order.totalTtc ?? null, linkedOrderId: orderId(order.number) }));
  }

  const dated = new Map(issued.filter((entry) => entry.type === HKIDS_DOCUMENT_TYPES.PURCHASE_ORDER).map((entry) => [String(entry.number), entry]));
  const orderDay = (order) => pipeline.find((quote) => String(quote.order?.number) === String(order.number))?.order.date ?? frenchToIso(order.date ?? dated.get(String(order.number))?.date);
  const orderRecords = orders.map((order) => record(orderId(order.number), order.finished ? "delivered" : "confirmed", {
    label: named(order),
    statusLabel: order.status,
    quoteId: order.quoteNumber ? quoteId(order.quoteNumber) : null,
    orderedAt: orderDay(order)
  }));

  const production = orders
    .filter((order) => !order.finished && order.status !== "à lancer")
    .map((order) => record(`atelier ${order.number}`, order.status === "bloquée" ? "blocked" : "in_production", { orderId: orderId(order.number), statusLabel: order.status }));

  const payments = [];
  for (const entry of entries) {
    if (!entry.cancelled && entry.kind === "entree" && CLIENT_MONEY.includes(entry.category)) {
      payments.push(record(`caisse ${entry.number}`, "received", { type: "cash", amount: entry.amount, paidAt: entry.day }));
    }
  }
  for (const order of orders) {
    if (!order.finished && !order.depositWaiver && paidOn(order, entries) === 0 && owedOn(order, entries) !== 0) {
      payments.push(record(`acompte ${order.number}`, "pending", { type: "deposit", orderId: orderId(order.number), statement: "aucun règlement du client n'est enregistré" }));
    }
    const owed = order.finished ? owedOn(order, entries) : 0;
    if (owed > 0) {
      payments.push(record(`solde ${order.number}`, "pending", { type: "balance", orderId: orderId(order.number), dueStatus: "overdue", amount: owed, expectedPaymentDate: day, statement: `il reste ${money(owed)} à encaisser` }));
    }
  }

  const purchaseNeeds = purchases
    .filter((purchase) => purchase.open && purchase.orderNumber)
    .map((purchase) => record(`cf ${purchase.number}`, "medium", {
      item: `n° ${purchase.number}${purchase.supplier ? ` (${purchase.supplier})` : ""}`,
      linkedOrderId: known.has(String(purchase.orderNumber)) ? orderId(purchase.orderNumber) : `n° ${purchase.orderNumber}`
    }));

  return Object.freeze({ quotes, orders: orderRecords, production, payments, purchase_needs: purchaseNeeds });
}

function frenchToIso(value) {
  const french = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(value ?? "").trim());
  return french ? `${french[3]}-${french[2]}-${french[1]}` : /^\d{4}-\d{2}-\d{2}/.test(String(value ?? "")) ? String(value).slice(0, 10) : null;
}
