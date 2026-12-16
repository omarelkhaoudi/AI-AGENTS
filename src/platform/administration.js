import { AccountError, normalizeEmail } from "./accounts.js";
import { COMPANY_STATUSES } from "./companies.js";
import { AGENT_SCOPES, createOfferService } from "./offers.js";
import { JOB_KINDS, createProvisioningService, offerAdjustments } from "./provisioning.js";
import { createPromoCodeService } from "./promo-codes.js";

// The offer of a company, for its direction, and the platform's own
// administration (cahier des charges plateforme, sections 11 and 12, screens 9
// and 11).
//
// A company's owner and administrators see its offer, its state, what it
// includes and what it uses of it, the other offers, and ask for another one;
// the change itself is the platform's. The platform's administrators, named by
// their e-mail (PLATFORM_ADMIN_EMAILS), see every company and every offer,
// change a company's state or offer, start a failed creation again and set the
// offers. Every change is in the portal's journal.

// What each state means for the company, told on its offer screen.
export const STATUS_EXPLANATIONS = Object.freeze({
  provisioning: "Le cockpit de l'entreprise est en cours de création.",
  trial: "Période d'essai : tout fonctionne. À sa fin, l'abonnement est à régler pour continuer.",
  active: "Abonnement actif.",
  payment_pending: "Paiement en attente : le cockpit fonctionne encore quelques jours, puis il passe en lecture seule.",
  suspended: "Suspendu : le cockpit est en lecture seule. Les données sont gardées ; la direction peut les exporter (Sécurité du compte, Données de l'entreprise), et tout revient dès le paiement.",
  terminated: "Résilié : le cockpit est fermé. Les données sont remises à l'entreprise selon son contrat."
});

const MANAGERS = new Set(["owner", "admin"]);
const MAX_NOTE = 500;

// What moving up costs for the rest of the month (cahier des charges
// plateforme, Lot 2: « évolutions d'offre »): the difference of the monthly
// prices, for the days left, today included, rounded to the centime. Nothing
// when moving down (the new price applies from the next invoice, with no
// refund), during a trial, or when a price is « sur devis ».
export function prorataOf({ fromPrice, toPrice, status, now }) {
  if (status === "trial" || !(Number(fromPrice) > 0) || !(Number(toPrice) > 0) || Number(toPrice) <= Number(fromPrice)) {
    return 0;
  }
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const left = days - now.getUTCDate() + 1;
  return Math.round(((Number(toPrice) - Number(fromPrice)) * left / days) * 100) / 100;
}

export function adminEmailsFrom(value) {
  return String(value ?? "").split(/[,;\s]+/).map((email) => normalizeEmail(email)).filter((email) => email.includes("@"));
}

// An offer as the platform sets it, every limit included.
function offerDetail(offer) {
  return {
    id: offer.id,
    label: offer.label,
    priceMad: offer.priceMad,
    agentScope: offer.agentScope,
    agents: AGENT_SCOPES[offer.agentScope]?.label ?? offer.agentScope,
    maxUsers: offer.maxUsers,
    maxAgents: offer.maxAgents,
    aiBudgetUsd: offer.aiBudgetUsd,
    // null: every module, no storage limit.
    modules: offer.modules ?? null,
    storageMb: offer.storageMb ?? null,
    trialDays: offer.trialDays,
    open: offer.open,
    position: offer.position
  };
}

export function createAdministration({ store, clock = () => new Date(), adminEmails = [] }) {
  const admins = new Set(adminEmails.map((email) => normalizeEmail(email)));
  const offers = createOfferService({ store });
  const provisioning = createProvisioningService({ store, clock });
  const promoCodes = createPromoCodeService({ store, clock });

  const isAdmin = (account) => Boolean(account?.emailVerified) && admins.has(normalizeEmail(account.email));
  const assertAdmin = (account) => {
    if (!isAdmin(account)) {
      throw new AccountError("Réservé à l'administration de la plateforme.", "NOT_PLATFORM_ADMIN", 403);
    }
  };

  // The company's owner or administrator, active in it.
  async function managed(account, slug) {
    const entry = (await store.listMemberships(account.id)).find((membership) => membership.company.slug === slug);
    if (!entry || entry.status !== "active" || !MANAGERS.has(entry.role)) {
      throw new AccountError("Réservé au propriétaire et aux administrateurs de l'entreprise.", "NOT_A_MANAGER", 403);
    }
    return entry.company;
  }

  async function seats(company) {
    const members = (await store.listMembers(company.id)).filter((member) => member.status === "active").length;
    const now = clock().toISOString();
    const invited = (await store.listInvitations(company.id)).filter((entry) => entry.status === "pending" && entry.expiresAt > now).length;
    return { members, invited };
  }

  return Object.freeze({
    isAdmin,
    assertAdmin,

    // Screen 9: the offer of a company, for its direction.
    async offerOf(account, slug) {
      const company = await managed(account, slug);
      const offer = company.offerId ? await store.findOffer(company.offerId) : null;
      const used = await seats(company);
      const requests = (await store.events({ type: "offer_change_requested" }))
        .filter((event) => event.metadata?.slug === slug)
        .slice(-3)
        .map((event) => ({ at: event.at, offerId: event.metadata.offerId, note: event.metadata.note ?? "" }));
      return {
        company: { slug: company.slug, tradeName: company.tradeName, cockpitUrl: company.cockpitUrl ?? null },
        status: company.status,
        statusLabel: COMPANY_STATUSES[company.status] ?? company.status,
        explanation: STATUS_EXPLANATIONS[company.status] ?? "",
        trialEndsAt: company.status === "trial" ? company.trialEndsAt ?? null : null,
        offer: offer ? offerDetail(offer) : null,
        seats: { ...used, max: offer?.maxUsers ?? null },
        // Each other offer with what moving to it costs this month.
        offers: (await offers.list({ openOnly: true })).sort((left, right) => left.position - right.position).map((entry) => ({
          ...offerDetail(entry),
          proratedMad: prorataOf({ fromPrice: offer?.priceMad, toPrice: entry.priceMad, status: company.status, now: clock() }),
          lower: Number(entry.priceMad) > 0 && Number(offer?.priceMad) > 0 && Number(entry.priceMad) < Number(offer.priceMad),
          // What the company would have to adjust, said before it accepts.
          adjustments: entry.id === offer?.id ? [] : offerAdjustments({ from: offer, to: entry, members: used.members, invited: used.invited })
        })),
        canSwitch: ["trial", "active", "payment_pending"].includes(company.status),
        requests,
        // The AI used this month is measured by the cockpit itself (Équipe IA).
        consumptionInCockpit: true
      };
    },

    // The company's direction moves to another offer itself: its cockpit gets
    // the new limits through the queue, its data kept. Moving up costs the
    // prorata of the month, accepted first and invoiced by H-KIDS with the next
    // subscription; moving down applies at once, its price from the next
    // invoice. What goes past the new limits is said, to adjust.
    async switchOffer(account, slug, { offerId, accept = false } = {}) {
      const company = await managed(account, slug);
      if (!["trial", "active", "payment_pending"].includes(company.status)) {
        throw new AccountError("L'offre ne se change pas dans cet état : voyez avec l'administration de la plateforme.", "COMPANY_NOT_CHANGEABLE", 409);
      }
      const chosen = typeof offerId === "string" ? await store.findOffer(offerId) : null;
      if (!chosen?.open) {
        throw new AccountError("Choisissez une des offres proposées.", "OFFER_UNKNOWN");
      }
      if (chosen.id === company.offerId) {
        throw new AccountError("C'est déjà l'offre de l'entreprise.", "OFFER_SAME", 409);
      }
      const current = company.offerId ? await store.findOffer(company.offerId) : null;
      const proratedMad = prorataOf({ fromPrice: current?.priceMad, toPrice: chosen.priceMad, status: company.status, now: clock() });
      if (accept !== true) {
        throw new AccountError(proratedMad > 0 ? `Le changement coûte ${proratedMad} DH HT pour le reste du mois : acceptez ce montant pour continuer.` : "Confirmez le changement d'offre pour continuer.", "OFFER_SWITCH_NOT_ACCEPTED");
      }
      const { offer, adjustments } = await provisioning.changeOffer(slug, chosen.id, { by: account.email });
      const now = clock();
      await store.record({
        type: "offer_switched",
        accountId: account.id,
        metadata: { slug, from: current?.id ?? null, fromLabel: current?.label ?? null, fromPrice: current?.priceMad ?? null, to: offer.id, toLabel: offer.label, toPrice: offer.priceMad ?? null, proratedMad, month: now.toISOString().slice(0, 7), day: now.toISOString().slice(0, 10) }
      });
      return { offerId: offer.id, offerLabel: offer.label, proratedMad, adjustments };
    },

    // Another offer asked by the company's direction: told to the platform,
    // which changes it; nothing changes before.
    async requestOffer(account, slug, { offerId, note = "" } = {}) {
      const company = await managed(account, slug);
      const offer = typeof offerId === "string" ? await store.findOffer(offerId) : null;
      if (!offer?.open) {
        throw new AccountError("Choisissez une des offres proposées.", "OFFER_UNKNOWN");
      }
      if (offer.id === company.offerId) {
        throw new AccountError("C'est déjà l'offre de l'entreprise.", "OFFER_SAME", 409);
      }
      const said = String(note ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_NOTE);
      await store.record({ type: "offer_change_requested", accountId: account.id, metadata: { slug, offerId: offer.id, from: company.offerId ?? null, note: said } });
      return { requested: offer.id };
    },

    // Screen 11: every company, every offer, the queue and what was asked.
    async overview(account) {
      assertAdmin(account);
      const all = await store.listCompanies();
      const offerList = (await store.listOffers()).sort((left, right) => left.position - right.position);
      const labels = new Map(offerList.map((offer) => [offer.id, offer.label]));
      const companies = await Promise.all(all.map(async (company) => ({
        slug: company.slug,
        legalName: company.legalName,
        tradeName: company.tradeName,
        contactEmail: company.contactEmail,
        country: company.country,
        sector: company.sector,
        status: company.status,
        statusLabel: COMPANY_STATUSES[company.status] ?? company.status,
        offerId: company.offerId ?? null,
        offerLabel: labels.get(company.offerId) ?? null,
        trialEndsAt: company.trialEndsAt ?? null,
        promoCode: company.promoCode ?? null,
        createdAt: company.createdAt ?? null,
        cockpitUrl: company.cockpitUrl ?? null,
        seats: await seats(company)
      })));
      const events = await store.events({ type: "offer_change_requested" });
      return {
        companies: companies.sort((left, right) => String(right.createdAt ?? "").localeCompare(String(left.createdAt ?? ""))),
        offers: offerList.map(offerDetail),
        promoCodes: await promoCodes.list(),
        agentScopes: Object.fromEntries(Object.entries(AGENT_SCOPES).map(([id, scope]) => [id, scope.label])),
        statuses: Object.fromEntries(Object.entries(COMPANY_STATUSES).filter(([id]) => id !== "provisioning")),
        jobs: (await provisioning.jobs()).filter((job) => job.status !== "done").slice(0, 20),
        jobKinds: JOB_KINDS,
        requests: events.slice(-20).reverse()
          .map((event) => ({ at: event.at, slug: event.metadata.slug, offerId: event.metadata.offerId, offerLabel: labels.get(event.metadata.offerId) ?? event.metadata.offerId, note: event.metadata.note ?? "" }))
      };
    },

    async setStatus(account, slug, status) {
      assertAdmin(account);
      const company = await provisioning.setStatus(slug, status);
      await store.record({ type: "admin_status_set", accountId: account.id, metadata: { slug, status } });
      return { slug: company.slug, status: company.status };
    },

    async changeOffer(account, slug, offerId) {
      assertAdmin(account);
      const { company, offer, adjustments } = await provisioning.changeOffer(slug, offerId, { by: account.email });
      return { slug: company.slug, offerId: offer.id, adjustments };
    },

    async requeue(account, slug) {
      assertAdmin(account);
      const job = await provisioning.requeue(slug);
      await store.record({ type: "admin_requeued", accountId: account.id, metadata: { slug } });
      return { jobId: job.id };
    },

    // The codes for a longer free trial: made, then stopped or started again.
    async createPromoCode(account, input = {}) {
      assertAdmin(account);
      const saved = await promoCodes.create(input);
      await store.record({ type: "promo_code_created", accountId: account.id, metadata: { code: saved.code, trialDays: saved.trialDays, maxUses: saved.maxUses, expiresAt: saved.expiresAt } });
      return saved;
    },

    async setPromoCodeActive(account, code, active) {
      assertAdmin(account);
      const saved = await promoCodes.setActive(code, active);
      await store.record({ type: "promo_code_set", accountId: account.id, metadata: { code: saved.code, active: saved.active } });
      return saved;
    },

    // An offer set from the screen, as with npm run platform:offer. A change
    // applies to the companies given that offer after it.
    async setOffer(account, id, input = {}) {
      assertAdmin(account);
      const saved = await offers.set(id, input);
      await store.record({ type: "offer_set", accountId: account.id, metadata: { id, fields: Object.keys(input) } });
      return offerDetail(saved);
    }
  });
}
