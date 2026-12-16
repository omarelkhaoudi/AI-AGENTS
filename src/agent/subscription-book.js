import { join } from "node:path";
import { DATA_DIR, createFileJsonBook, createMemoryJsonBook } from "./json-book.js";
import { isoDay } from "./sales-book.js";
import { PLANS } from "../company/plans.js";
import { roundMoney } from "../documents/document-calculations.js";

// The subscriptions of the SaaS (CDC section 13 and phase 4), kept by the
// company that sells the cockpit: H-KIDS. Each client company has its own
// isolated cockpit (scripts/tenant.sh); this book, in H-KIDS' cockpit, says
// what each one pays and whether it paid.
//
// Each month, an invoice per active company is prepared, to be issued by the
// direction: it goes through H-KIDS' own invoice chain (same series, same
// identity), citing the contract « ABO-<company> ». Nothing is issued, sent or
// suspended on its own: the book proposes, the direction decides.
//
// Prices are HT, as in the plans; TVA 20 % is added on the invoice.

export const DEFAULT_SUBSCRIPTION_PATH = join(DATA_DIR, "abonnements.json");
export const SUBSCRIPTION_TVA_RATE = 20;
export const CLIENT_STATUSES = Object.freeze({ essai: "en essai", actif: "actif", suspendu: "suspendu", resilie: "résilié" });

// A company of the portal, as its state there reads here: in its trial, it is
// not invoiced; active or awaiting its payment, it is; suspended or ended, not.
export const PORTAL_STATUS_TO_CLIENT = Object.freeze({ trial: "essai", active: "actif", payment_pending: "actif", suspended: "suspendu", terminated: "resilie" });

// What an invoice cannot print without: a client of the portal comes without
// its registered address nor its ICE, which the direction adds.
export function missingDetails(client) {
  return [!text(client.address) ? "adresse du siège" : "", !(client.priceHt > 0) ? "prix mensuel" : ""].filter(Boolean);
}
export const DEFAULT_SUBSCRIPTION_SETTINGS = Object.freeze({
  // Days to pay after the invoice date (contractual; within loi 69-21's 60 days).
  dueDays: 30,
  // Reminders proposed this many days after the due date.
  reminderDays: Object.freeze([7, 15]),
  // Suspension proposed this many days after the due date of an unpaid invoice.
  suspendAfterDays: 30
});

const MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];

export class SubscriptionError extends Error {
  constructor(message, code) {
    super(message);
    this.name = "SubscriptionError";
    this.code = code;
  }
}

const EMPTY = { clients: [], invoices: [] };

export function createMemorySubscriptionBook({ clock = () => new Date(), settings = {} } = {}) {
  return subscriptionBook(createMemoryJsonBook(EMPTY), clock, settings);
}

export function createFileSubscriptionBook({ path = DEFAULT_SUBSCRIPTION_PATH, clock = () => new Date(), settings = {} } = {}) {
  return subscriptionBook(createFileJsonBook(path, EMPTY), clock, settings);
}

const text = (value) => (typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "");

export function monthLabel(period) {
  const [year, month] = String(period).split("-").map(Number);
  return `${MONTHS[month - 1]} ${year}`;
}

export function addDays(iso, days) {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

function daysBetween(from, to) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

function frenchDay(iso) {
  const [year, month, day] = String(iso ?? "").split("-");
  return day ? `${day}/${month}/${year}` : "";
}

function amountsOf(priceHt) {
  const totalHt = roundMoney(priceHt);
  const tva = roundMoney((totalHt * SUBSCRIPTION_TVA_RATE) / 100);
  return { totalHt, tva, totalTtc: roundMoney(totalHt + tva) };
}

// The month before « AAAA-MM »: an AI pack added in it is invoiced with the
// next month's subscription.
export function previousMonth(period) {
  const [year, month] = period.split("-").map(Number);
  return month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, "0")}`;
}

// A company pays each month, or once for twelve months (cahier des charges
// plateforme, section 11 : « facturation mensuelle, annuelle »).
export const BILLING_CYCLES = Object.freeze({ mensuel: "mensuel", annuel: "annuel" });

// « AAAA-MM » some months later.
export function addMonths(period, months) {
  const [year, month] = period.split("-").map(Number);
  const index = year * 12 + (month - 1) + months;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

// The last month a company already paid for: the end of its latest annual
// invoice; null when it has none.
export function coveredUntil(invoices, slug) {
  return invoices.filter((invoice) => invoice.slug === slug && invoice.cycle === "annuel" && invoice.coversUntil).map((invoice) => invoice.coversUntil).sort().at(-1) ?? null;
}

export function contractReference(slug) {
  return `ABO-${slug}`;
}

function subscriptionBook(book, clock, overrides) {
  const settings = { ...DEFAULT_SUBSCRIPTION_SETTINGS, ...overrides };
  const today = () => isoDay(clock());
  const findClient = (state, slug) => {
    const client = state.clients.find((entry) => entry.slug === text(slug));
    if (!client) {
      throw new SubscriptionError(`Aucune entreprise cliente « ${text(slug)} » dans les abonnements.`, "SUBSCRIPTION_CLIENT_NOT_FOUND");
    }
    return client;
  };
  const findInvoice = (state, slug, period) => {
    const invoice = state.invoices.find((entry) => entry.slug === text(slug) && entry.period === text(period));
    if (!invoice) {
      throw new SubscriptionError(`Aucune facture d'abonnement de ${monthLabel(period)} pour « ${text(slug)} ».`, "SUBSCRIPTION_INVOICE_NOT_FOUND");
    }
    return invoice;
  };
  const planOf = (id) => {
    const plan = PLANS[text(id).toLowerCase()];
    if (!plan) {
      throw new SubscriptionError(`Offre inconnue « ${text(id)} » : starter, business ou enterprise.`, "SUBSCRIPTION_PLAN_UNKNOWN");
    }
    return plan;
  };
  const priceOf = (value, plan) => {
    if (value === undefined || value === null || text(value) === "") {
      return plan.priceMad;
    }
    const price = Number(String(value).replace(",", "."));
    if (!(price > 0) || price > 1_000_000) {
      throw new SubscriptionError("Le prix mensuel HT doit être un montant en dirhams supérieur à zéro.", "SUBSCRIPTION_PRICE_INVALID");
    }
    return roundMoney(price);
  };

  return Object.freeze({
    settings: Object.freeze({ ...settings }),

    async state() {
      return book.load();
    },

    // A client company, under the identifier of its cockpit (tenant.sh). Its
    // name and address are those printed on its invoices: its registered ones.
    async addClient({ slug, name, address, plan, priceHt, since = "", ice = "", email = "", by = "direction" }) {
      const id = text(slug).toLowerCase();
      if (!/^[a-z0-9][a-z0-9-]{1,29}$/.test(id) || id === "hkids") {
        throw new SubscriptionError("Identifiant : celui de son cockpit (2 à 30 caractères, minuscules, chiffres, tirets).", "SUBSCRIPTION_SLUG_INVALID");
      }
      if (!text(name) || !text(address)) {
        throw new SubscriptionError("Le nom légal et l'adresse du siège sont obligatoires : ils sont imprimés sur ses factures.", "SUBSCRIPTION_IDENTITY_MISSING");
      }
      const chosen = planOf(plan);
      const start = text(since) ? isoDay(text(since)) : today();
      if (!start) {
        throw new SubscriptionError(`Date de début illisible « ${text(since)} » : écrire JJ/MM/AAAA.`, "SUBSCRIPTION_DATE_INVALID");
      }
      return book.change((state) => {
        if (state.clients.some((client) => client.slug === id)) {
          throw new SubscriptionError(`« ${id} » est déjà dans les abonnements.`, "SUBSCRIPTION_CLIENT_EXISTS");
        }
        const client = {
          slug: id, name: text(name), address: text(address), ice: text(ice), email: text(email),
          plan: chosen.id, priceHt: priceOf(priceHt, chosen), since: start, status: "actif",
          history: [{ at: clock().toISOString(), by: text(by), change: `abonnement ${chosen.label} ouvert` }]
        };
        state.clients.push(client);
        return Object.freeze({ ...client });
      });
    },

    // A change of plan or price applies from the next invoice prepared.
    // The legal name, address, ICE and e-mail an invoice prints, set by the
    // direction (a client of the portal comes without its address).
    async updateClient(slug, { name, address, ice, email, priceHt, by = "direction" } = {}) {
      return book.change((state) => {
        const client = findClient(state, slug);
        for (const [key, value] of Object.entries({ name, address, ice, email })) {
          if (value !== undefined) {
            client[key] = text(value);
          }
        }
        if (priceHt !== undefined && text(priceHt) !== "") {
          client.priceHt = priceOf(priceHt, planOf(client.plan));
        }
        if (!client.name) {
          throw new SubscriptionError("Le nom légal est obligatoire : il est imprimé sur ses factures.", "SUBSCRIPTION_IDENTITY_MISSING");
        }
        client.history.push({ at: clock().toISOString(), by: text(by), change: "coordonnées de facturation complétées" });
        return Object.freeze({ ...client });
      });
    },

    // The companies of the portal (platform/billing.js), each as the portal
    // sees it: a new one is added, its offer and state followed. What the
    // direction completed (address, ICE) is kept; a company added by hand is
    // never touched. Returns what changed.
    async syncFromPortal(companies, { by = "portail" } = {}) {
      return book.change((state) => {
        const changes = [];
        for (const company of Array.isArray(companies) ? companies : []) {
          const slug = text(company?.slug).toLowerCase();
          const status = PORTAL_STATUS_TO_CLIENT[company?.status];
          if (!/^[a-z0-9][a-z0-9-]{1,29}$/.test(slug) || slug === "hkids" || !status) {
            continue;
          }
          const plan = PLANS[text(company.offer?.cockpitPlan).toLowerCase()] ?? PLANS.starter;
          const price = Number(company.offer?.priceMad) > 0 ? roundMoney(Number(company.offer.priceMad)) : 0;
          const existing = state.clients.find((client) => client.slug === slug);
          // The AI packs its direction added (null when its cockpit did not
          // answer: the last ones known are kept).
          const packs = Array.isArray(company.packs)
            ? company.packs.filter((pack) => /^\d{4}-\d{2}$/.test(text(pack?.month)) && Number(pack?.mad) > 0).map((pack) => ({ month: text(pack.month), mad: roundMoney(Number(pack.mad)), at: text(pack.at) }))
            : null;
          if (existing && packs) {
            existing.packs = packs;
          }
          // The prorata of an offer moved up to, accepted on the portal.
          const prorata = Array.isArray(company.prorata)
            ? company.prorata.filter((entry) => /^\d{4}-\d{2}$/.test(text(entry?.month)) && Number(entry?.mad) > 0).map((entry) => ({ month: text(entry.month), day: text(entry.day), mad: roundMoney(Number(entry.mad)), fromLabel: text(entry.fromLabel), toLabel: text(entry.toLabel) }))
            : null;
          if (existing && prorata) {
            existing.prorata = prorata;
          }
          if (!existing) {
            state.clients.push({
              slug, name: text(company.legalName) || slug, address: "", ice: "", email: text(company.contactEmail),
              plan: plan.id, offerLabel: text(company.offer?.label), priceHt: price, since: isoDay(text(company.activeSince ?? "")) ?? today(), status, source: "portail", packs: packs ?? [], prorata: prorata ?? [],
              history: [{ at: clock().toISOString(), by: text(by), change: `venue du portail, offre ${text(company.offer?.label) || plan.label}` }]
            });
            changes.push({ slug, change: "ajoutée" });
            continue;
          }
          if (existing.source !== "portail") {
            continue;
          }
          if (existing.plan !== plan.id || existing.priceHt !== price || existing.offerLabel !== text(company.offer?.label)) {
            Object.assign(existing, { plan: plan.id, priceHt: price, offerLabel: text(company.offer?.label) });
            existing.history.push({ at: clock().toISOString(), by: text(by), change: `offre ${text(company.offer?.label) || plan.label} à ${price} DH HT par mois` });
            changes.push({ slug, change: "offre" });
          }
          if (existing.status !== status) {
            // Invoiced from the day it is active: its trial is not.
            if (existing.status === "essai" && status === "actif") {
              existing.since = today();
            }
            existing.status = status;
            existing.history.push({ at: clock().toISOString(), by: text(by), change: CLIENT_STATUSES[status] });
            changes.push({ slug, change: CLIENT_STATUSES[status] });
          }
        }
        return Object.freeze(changes);
      });
    },

    // Monthly, or annual with the price of the twelve months. The yearly
    // price is the direction's: with none given, twelve times the monthly
    // one, and the history says so. A year already invoiced stays paid for:
    // going back to monthly starts after it.
    async setCycle(slug, { cycle, yearlyPriceHt, by = "direction" } = {}) {
      if (!Object.hasOwn(BILLING_CYCLES, cycle)) {
        throw new SubscriptionError("Facturation : mensuel ou annuel.", "SUBSCRIPTION_CYCLE_UNKNOWN");
      }
      return book.change((state) => {
        const client = findClient(state, slug);
        if (cycle === "mensuel") {
          const until = coveredUntil(state.invoices, client.slug);
          Object.assign(client, { cycle: "mensuel", yearlyPriceHt: null });
          client.history.push({ at: clock().toISOString(), by: text(by), change: `facturation mensuelle${until && until >= today().slice(0, 7) ? `, à partir de ${monthLabel(addMonths(until, 1))} (année déjà facturée jusqu'à ${monthLabel(until)})` : ""}` });
          return Object.freeze({ ...client });
        }
        const given = yearlyPriceHt !== undefined && yearlyPriceHt !== null && text(yearlyPriceHt) !== "";
        const yearly = given ? Number(String(yearlyPriceHt).replace(/\s/g, "").replace(",", ".")) : roundMoney(client.priceHt * 12);
        if (!(yearly > 0) || yearly > 12_000_000) {
          throw new SubscriptionError("Le prix annuel HT doit être un montant en dirhams supérieur à zéro.", "SUBSCRIPTION_PRICE_INVALID");
        }
        Object.assign(client, { cycle: "annuel", yearlyPriceHt: roundMoney(yearly) });
        client.history.push({ at: clock().toISOString(), by: text(by), change: `facturation annuelle à ${client.yearlyPriceHt} DH HT par an${given ? "" : " (douze fois le prix mensuel, aucun prix annuel donné)"}` });
        return Object.freeze({ ...client });
      });
    },

    async changePlan(slug, { plan, priceHt, by = "direction" }) {
      const chosen = planOf(plan);
      return book.change((state) => {
        const client = findClient(state, slug);
        client.plan = chosen.id;
        client.priceHt = priceOf(priceHt, chosen);
        client.history.push({ at: clock().toISOString(), by: text(by), change: `offre ${chosen.label} à ${client.priceHt} DH HT par mois` });
        return Object.freeze({ ...client });
      });
    },

    // actif, suspendu (what tenant.sh suspend did) or résilié (no more invoices).
    async setStatus(slug, { status, reason = "", by = "direction" }) {
      if (!Object.hasOwn(CLIENT_STATUSES, status)) {
        throw new SubscriptionError("Statut : actif, suspendu ou resilie.", "SUBSCRIPTION_STATUS_UNKNOWN");
      }
      return book.change((state) => {
        const client = findClient(state, slug);
        client.status = status;
        client.history.push({ at: clock().toISOString(), by: text(by), change: `${CLIENT_STATUSES[status]}${text(reason) ? ` : ${text(reason)}` : ""}` });
        return Object.freeze({ ...client });
      });
    },

    // The month's invoices to issue: one per active company that started on or
    // before this month and has none for it yet. Prepared, never issued here.
    async prepareMonth(period = today().slice(0, 7)) {
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) {
        throw new SubscriptionError("Mois illisible : écrire AAAA-MM.", "SUBSCRIPTION_MONTH_INVALID");
      }
      return book.change((state) => {
        const prepared = [];
        for (const client of state.clients) {
          // Not invoiced: not active, not started, or what its invoice must
          // print still to complete.
          if (client.status !== "actif" || client.since.slice(0, 7) > period || missingDetails(client).length > 0) {
            continue;
          }
          if (state.invoices.some((invoice) => invoice.slug === client.slug && invoice.period === period)) {
            continue;
          }
          // The AI packs added the month before, on this month's invoice.
          const packs = (client.packs ?? []).filter((pack) => pack.month === previousMonth(period));
          const packsHt = roundMoney(packs.reduce((sum, pack) => sum + pack.mad, 0));
          // And the prorata of an offer moved up to the month before.
          // unless that month was invoiced at the new price already.
          const before = state.invoices.find((invoice) => invoice.slug === client.slug && invoice.period === previousMonth(period) && invoice.cycle === "mensuel");
          const prorata = (client.prorata ?? []).filter((entry) => entry.month === previousMonth(period) && !(before && before.subscriptionHt === client.priceHt && String(before.preparedAt ?? "").slice(0, 10) >= entry.day && entry.day));
          const prorataHt = roundMoney(prorata.reduce((sum, entry) => sum + entry.mad, 0));
          // A year already invoiced covers this month: only what was added to
          // it (packs, prorata) is invoiced, and nothing when there is none.
          const until = coveredUntil(state.invoices, client.slug);
          const covered = until !== null && until >= period;
          const annual = !covered && client.cycle === "annuel" && client.yearlyPriceHt > 0;
          if (covered && packsHt + prorataHt === 0) {
            continue;
          }
          const subscriptionHt = covered ? 0 : roundMoney(annual ? client.yearlyPriceHt : client.priceHt);
          const invoice = {
            slug: client.slug, period, plan: client.plan, subscriptionHt, packs, packsHt, prorata, prorataHt, ...amountsOf(subscriptionHt + packsHt + prorataHt),
            // annuel: the twelve months from this one; complement: additions to a year already paid.
            cycle: annual ? "annuel" : covered ? "complement" : "mensuel",
            ...(annual ? { coversUntil: addMonths(period, 11) } : {}),
            status: "a_emettre", preparedAt: clock().toISOString(), reminders: []
          };
          state.invoices.push(invoice);
          prepared.push(Object.freeze({ ...invoice }));
        }
        return Object.freeze(prepared);
      });
    },

    // What H-KIDS' invoice chain is given for one prepared invoice. The number
    // is the next of H-KIDS' own series, given by the caller.
    async invoiceInput(slug, period, { number, date = today() }) {
      const state = await book.load();
      const client = findClient(state, slug);
      const invoice = findInvoice(state, slug, period);
      if (invoice.status !== "a_emettre") {
        throw new SubscriptionError(`La facture de ${monthLabel(period)} de ${client.name} est déjà émise (n° ${invoice.number}).`, "SUBSCRIPTION_INVOICE_ISSUED");
      }
      return invoiceDocument({ client, invoice, number, date, dueDays: settings.dueDays });
    },

    async markIssued(slug, period, { number, date, by = "direction" }) {
      return book.change((state) => {
        const invoice = findInvoice(state, slug, period);
        if (invoice.status !== "a_emettre") {
          throw new SubscriptionError(`Déjà émise (n° ${invoice.number}).`, "SUBSCRIPTION_INVOICE_ISSUED");
        }
        const day = isoDay(text(date)) ?? today();
        Object.assign(invoice, { status: "emise", number: text(number), date: day, dueDate: addDays(day, settings.dueDays), issuedAt: clock().toISOString(), issuedBy: text(by) });
        return Object.freeze({ ...invoice });
      });
    },

    // The money arrived (a transfer seen on the bank statement): the whole
    // invoice is paid. A part payment is not recorded here.
    async markPaid(slug, period, { paidOn = "", note = "", by = "direction" } = {}) {
      return book.change((state) => {
        const invoice = findInvoice(state, slug, period);
        if (invoice.status !== "emise") {
          throw new SubscriptionError(invoice.status === "payee" ? "Cette facture est déjà payée." : "Émettre la facture avant de la marquer payée.", invoice.status === "payee" ? "SUBSCRIPTION_ALREADY_PAID" : "SUBSCRIPTION_INVOICE_NOT_ISSUED");
        }
        const day = text(paidOn) ? isoDay(text(paidOn)) : today();
        if (!day || day > today()) {
          throw new SubscriptionError("Date de paiement illisible ou à venir : écrire JJ/MM/AAAA.", "SUBSCRIPTION_DATE_INVALID");
        }
        Object.assign(invoice, { status: "payee", paidOn: day, paidNote: text(note), paidBy: text(by), paidAt: clock().toISOString() });
        return Object.freeze({ ...invoice });
      });
    },

    // The card payment page made for an issued invoice (integrations/stripe.js).
    async setPaymentLink(slug, period, { sessionId, url, by = "direction" }) {
      return book.change((state) => {
        const invoice = findInvoice(state, slug, period);
        if (invoice.status !== "emise") {
          throw new SubscriptionError(invoice.status === "payee" ? "Cette facture est déjà payée." : "Émettre la facture avant d'en faire payer le montant.", invoice.status === "payee" ? "SUBSCRIPTION_ALREADY_PAID" : "SUBSCRIPTION_INVOICE_NOT_ISSUED");
        }
        invoice.paymentLink = { sessionId: text(sessionId), url: text(url), createdAt: clock().toISOString(), by: text(by) };
        return Object.freeze({ ...invoice });
      });
    },

    // A reminder written by the direction (sent by e-mail or WhatsApp by hand).
    // The payer agreed, on Stripe's page, that its card be kept for the
    // invoices to come: only Stripe's name for that customer is kept here,
    // never a card number. Empty: forgotten.
    async setCard(slug, { customerId = "", by = "direction" } = {}) {
      return book.change((state) => {
        const client = findClient(state, slug);
        const id = text(customerId);
        if (id && !/^cus_[A-Za-z0-9_]{3,80}$/.test(id)) {
          throw new SubscriptionError("Identifiant de client Stripe illisible.", "SUBSCRIPTION_CARD_INVALID");
        }
        if ((client.card?.customerId ?? "") === id) {
          return Object.freeze({ ...client });
        }
        client.card = id ? { customerId: id, since: today() } : null;
        client.history.push({ at: clock().toISOString(), by: text(by), change: id ? "carte gardée chez Stripe pour les prochaines factures" : "carte oubliée" });
        return Object.freeze({ ...client });
      });
    },

    async noteReminder(slug, period, { step, by = "direction" }) {
      return book.change((state) => {
        const invoice = findInvoice(state, slug, period);
        if (invoice.status !== "emise") {
          throw new SubscriptionError("Seule une facture émise et impayée se relance.", "SUBSCRIPTION_NOT_UNPAID");
        }
        if (!invoice.reminders.some((entry) => entry.step === Number(step))) {
          invoice.reminders.push({ step: Number(step), at: clock().toISOString(), by: text(by) });
        }
        return Object.freeze({ ...invoice });
      });
    },

    async overview() {
      return subscriptionOverview(await book.load(), today(), settings);
    }
  });
}

export function invoiceDocument({ client, invoice, number, date, dueDays }) {
  const day = isoDay(text(date));
  const due = addDays(day, dueDays);
  const plan = PLANS[invoice.plan];
  return Object.freeze({
    documentType: "invoice",
    documentNumber: text(number),
    date: frenchDay(day),
    object: "Abonnement au cockpit Le Gérant",
    subscriptionReference: contractReference(client.slug),
    client: { name: client.name, address: client.address },
    items: [...(invoice.cycle === "complement" ? [] : [{
      designation: invoice.cycle === "annuel"
        ? `Abonnement Le Gérant, offre ${plan?.label ?? invoice.plan}, douze mois de ${monthLabel(invoice.period)} à ${monthLabel(invoice.coversUntil)}`
        : `Abonnement Le Gérant, offre ${plan?.label ?? invoice.plan}, ${monthLabel(invoice.period)}`,
      unit: invoice.cycle === "annuel" ? "An" : "Mois",
      quantity: 1,
      unitPriceHt: invoice.subscriptionHt ?? invoice.totalHt,
      amountHt: invoice.subscriptionHt ?? invoice.totalHt
    }]),
    // Each offer moved up to the month before, for the days it was used.
    ...(invoice.prorata ?? []).map((entry) => ({
      designation: `Changement d'offre${entry.fromLabel && entry.toLabel ? ` ${entry.fromLabel} → ${entry.toLabel}` : ""}${entry.day ? `, du ${frenchDay(entry.day)}` : ""} à la fin de ${monthLabel(entry.month)} (prorata)`,
      unit: "Forfait",
      quantity: 1,
      unitPriceHt: entry.mad,
      amountHt: entry.mad
    })),
    // Each AI pack the direction accepted the month before, at its price.
    ...(invoice.packs ?? []).map((pack) => ({
      designation: `Crédit IA supplémentaire${pack.at ? ` (pack accepté le ${frenchDay(pack.at.slice(0, 10))})` : ""}, ${monthLabel(pack.month)}`,
      unit: "Pack",
      quantity: 1,
      unitPriceHt: pack.mad,
      amountHt: pack.mad
    }))],
    totals: { totalHt: invoice.totalHt, tva: invoice.tva, totalTtc: invoice.totalTtc },
    payment: {
      method: "virement bancaire",
      terms: `Abonnement ${invoice.cycle === "annuel" || invoice.cycle === "complement" ? "annuel" : "mensuel"}, payable à réception de la facture et au plus tard le ${frenchDay(due)}.`
    },
    ...(client.ice ? { note: `ICE du client : ${client.ice}` } : {})
  });
}

export function subscriptionOverview(state, today, settings = DEFAULT_SUBSCRIPTION_SETTINGS) {
  const clientOf = (slug) => state.clients.find((client) => client.slug === slug);
  const active = state.clients.filter((client) => client.status === "actif");
  const byPlan = Object.fromEntries(Object.keys(PLANS).map((id) => [id, active.filter((client) => client.plan === id).length]));
  // What the active companies bring each month: an annual one, a twelfth of its year.
  const monthlyHt = roundMoney(active.reduce((sum, client) => sum + (client.cycle === "annuel" && client.yearlyPriceHt > 0 ? client.yearlyPriceHt / 12 : client.priceHt), 0));
  const unpaid = state.invoices
    .filter((invoice) => invoice.status === "emise")
    .map((invoice) => {
      const late = Math.max(0, daysBetween(invoice.dueDate, today));
      const client = clientOf(invoice.slug);
      const due = settings.reminderDays.filter((step) => late >= step && !invoice.reminders.some((entry) => entry.step === step));
      return Object.freeze({
        slug: invoice.slug, name: client?.name ?? invoice.slug, email: client?.email ?? "", period: invoice.period, month: monthLabel(invoice.period),
        number: invoice.number, date: invoice.date, dueDate: invoice.dueDate, totalTtc: invoice.totalTtc, daysLate: late,
        reminderDue: due.length > 0 ? Math.max(...due) : null,
        reminderText: reminderText({ client, invoice, late }),
        paymentUrl: invoice.paymentLink?.url ?? null,
        cardSaved: Boolean(client?.card?.customerId),
        remindersSent: invoice.reminders.map((entry) => entry.step)
      });
    })
    .sort((a, b) => b.daysLate - a.daysLate);
  const toSuspend = active
    .filter((client) => unpaid.some((invoice) => invoice.slug === client.slug && invoice.daysLate >= settings.suspendAfterDays))
    .map((client) => Object.freeze({ slug: client.slug, name: client.name, source: client.source ?? "manuel", command: `sh scripts/tenant.sh suspend ${client.slug}` }));
  return Object.freeze({
    today,
    settings: Object.freeze({ dueDays: settings.dueDays, reminderDays: [...settings.reminderDays], suspendAfterDays: settings.suspendAfterDays }),
    clients: Object.freeze(state.clients.map((client) => Object.freeze({
      slug: client.slug, name: client.name, address: client.address, ice: client.ice, email: client.email,
      plan: client.plan, planLabel: client.offerLabel || (PLANS[client.plan]?.label ?? client.plan), priceHt: client.priceHt, since: client.since, status: client.status,
      cardSaved: Boolean(client.card?.customerId),
      cycle: client.cycle === "annuel" ? "annuel" : "mensuel", yearlyPriceHt: client.cycle === "annuel" ? client.yearlyPriceHt ?? null : null, coveredUntil: coveredUntil(state.invoices, client.slug),
      // Come from the portal, and what its invoice still needs.
      source: client.source ?? "manuel", missing: Object.freeze(missingDetails(client)),
      unpaidTtc: roundMoney(unpaid.filter((invoice) => invoice.slug === client.slug).reduce((sum, invoice) => sum + invoice.totalTtc, 0))
    }))),
    activeCount: active.length,
    byPlan: Object.freeze(byPlan),
    monthlyHt,
    yearlyHt: roundMoney(monthlyHt * 12),
    unpaidTtc: roundMoney(unpaid.reduce((sum, invoice) => sum + invoice.totalTtc, 0)),
    lateTtc: roundMoney(unpaid.filter((invoice) => invoice.daysLate > 0).reduce((sum, invoice) => sum + invoice.totalTtc, 0)),
    toIssue: Object.freeze(state.invoices.filter((invoice) => invoice.status === "a_emettre").map((invoice) => Object.freeze({
      slug: invoice.slug, name: clientOf(invoice.slug)?.name ?? invoice.slug, period: invoice.period, month: monthLabel(invoice.period), cycle: invoice.cycle ?? "mensuel", coversUntil: invoice.coversUntil ?? null, plan: PLANS[invoice.plan]?.label ?? invoice.plan, totalHt: invoice.totalHt, totalTtc: invoice.totalTtc
    }))),
    unpaid: Object.freeze(unpaid),
    // A year that ends this month or the next: its renewal is prepared on its
    // own the month after its last one, and the company is told before.
    renewals: Object.freeze(active.filter((client) => client.cycle === "annuel").map((client) => ({ client, until: coveredUntil(state.invoices, client.slug) })).filter(({ until }) => until && until >= today.slice(0, 7) && until <= addMonths(today.slice(0, 7), 1)).map(({ client, until }) => Object.freeze({
      slug: client.slug, name: client.name, email: client.email, until, untilLabel: monthLabel(until), renewsOn: addMonths(until, 1), yearlyPriceHt: client.yearlyPriceHt,
      text: `Bonjour, l'abonnement annuel Le Gérant de ${client.name} est payé jusqu'à fin ${monthLabel(until)}. Il se renouvelle pour douze mois en ${monthLabel(addMonths(until, 1))}, au prix de ${client.yearlyPriceHt} DH HT ; la facture vous sera envoyée à cette date. Pour passer en mensuel ou changer d'offre, dites-le-nous avant. Cordialement, H-KIDS.`
    }))),
    toSuspend: Object.freeze(toSuspend),
    paidRecently: Object.freeze(state.invoices.filter((invoice) => invoice.status === "payee" && invoice.paidOn > addDays(today, -60)).sort((a, b) => b.paidOn.localeCompare(a.paidOn)).slice(0, 20).map((invoice) => Object.freeze({
      slug: invoice.slug, name: clientOf(invoice.slug)?.name ?? invoice.slug, month: monthLabel(invoice.period), number: invoice.number, totalTtc: invoice.totalTtc, paidOn: invoice.paidOn
    })))
  });
}

// The words of a reminder, for the direction to send by e-mail or WhatsApp.
export function reminderText({ client, invoice, late }) {
  const amount = `${invoice.totalTtc.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/ | /g, " ")} DH TTC`;
  const name = client?.name ?? invoice.slug;
  // With its card payment page, when one was made.
  const card = invoice.paymentLink?.url ? ` Vous pouvez aussi la régler par carte : ${invoice.paymentLink.url}` : "";
  return late > 0
    ? `Bonjour, sauf erreur de notre part, la facture n° ${invoice.number} du ${frenchDay(invoice.date)} (abonnement Le Gérant, ${monthLabel(invoice.period)}, ${amount}) reste impayée depuis le ${frenchDay(invoice.dueDate)}. Merci de procéder au virement ou de nous indiquer s'il a déjà été fait.${card} Cordialement, H-KIDS.`
    : `Bonjour, la facture n° ${invoice.number} de ${name} (abonnement Le Gérant, ${monthLabel(invoice.period)}, ${amount}) est à régler au plus tard le ${frenchDay(invoice.dueDate)}.${card} Cordialement, H-KIDS.`;
}
