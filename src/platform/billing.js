import { timingSafeEqual } from "node:crypto";
import { AccountError } from "./accounts.js";
import { AGENT_SCOPES } from "./offers.js";
import { createProvisioningService } from "./provisioning.js";
import { signPortalNotice } from "../security/portal-token.js";

// The portal's side of the subscriptions' billing (cahier des charges
// plateforme, Lot 2): H-KIDS sells the platform and invoices each company in
// its own series, from its cockpit (agent/subscription-book.js). That cockpit
// reads here the companies, their offer and their state, and tells here what
// its invoices decide: paid, the company is active again; unpaid past the
// time allowed, it is suspended. A key shared by the two alone
// (PLATFORM_BILLING_KEY) opens these routes; without it, they do not exist.

export const BILLING_STATUSES = Object.freeze(["active", "suspended"]);

export function billingKeyMatches(header, key) {
  const given = String(header ?? "").replace(/^Bearer\s+/i, "");
  if (!key || !given) {
    return false;
  }
  const left = Buffer.from(given);
  const right = Buffer.from(key);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function createBillingService({ store, clock = () => new Date(), signingKey = null, fetchImpl = globalThis.fetch }) {
  const provisioning = createProvisioningService({ store, clock });
  // The AI packs a company's direction added, asked of its cockpit with a
  // notice signed for it; null when its cockpit does not answer.
  async function packsOf(company) {
    if (!signingKey || !company.cockpitUrl || typeof fetchImpl !== "function") {
      return null;
    }
    try {
      const response = await fetchImpl(`${company.cockpitUrl}/api/auth/portal/ai-packs`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: signPortalNotice({ accountId: "facturation", company: company.slug, use: "packs", now: clock() }, signingKey) }),
        signal: AbortSignal.timeout(5000)
      });
      return response.ok ? ((await response.json()).packs ?? []) : null;
    } catch {
      return null;
    }
  }
  return Object.freeze({
    // Every company with its cockpit, as its invoices need it.
    async companies() {
      const offers = new Map((await store.listOffers()).map((offer) => [offer.id, offer]));
      const companies = (await store.listCompanies()).filter((company) => company.status !== "provisioning");
      // The offers a company moved up to itself, with the prorata it accepted.
      const switches = (await store.events({ type: "offer_switched" })).filter((event) => Number(event.metadata?.proratedMad) > 0);
      return Promise.all(companies.map(async (company) => {
          const offer = offers.get(company.offerId) ?? null;
          return {
            packs: company.slug === "hkids" ? [] : await packsOf(company),
            prorata: switches.filter((event) => event.metadata.slug === company.slug).map((event) => ({ month: event.metadata.month, day: event.metadata.day, mad: Number(event.metadata.proratedMad), fromLabel: event.metadata.fromLabel, toLabel: event.metadata.toLabel })),
            slug: company.slug,
            legalName: company.legalName,
            tradeName: company.tradeName,
            contactEmail: company.contactEmail,
            country: company.country,
            status: company.status,
            trialEndsAt: company.trialEndsAt ?? null,
            activeSince: company.status === "active" ? company.statusChangedAt ?? null : null,
            offer: offer ? { id: offer.id, label: offer.label, cockpitPlan: AGENT_SCOPES[offer.agentScope]?.cockpitPlan ?? "starter", priceMad: offer.priceMad ?? null } : null
          };
        }));
    },

    // What H-KIDS' invoices decided: active again, or suspended.
    async setStatus(slug, status, { reason = "" } = {}) {
      if (!BILLING_STATUSES.includes(status)) {
        throw new AccountError("État : active ou suspended.", "STATUS_INVALID");
      }
      const company = await store.findCompanyBySlug(slug);
      if (!company) {
        throw new AccountError(`Aucune entreprise ${slug}.`, "COMPANY_UNKNOWN", 404);
      }
      if (company.status === status) {
        return { slug, status, changed: false };
      }
      if (company.status === "terminated" || company.status === "provisioning") {
        throw new AccountError("Cette entreprise ne change pas d'état par sa facturation.", "COMPANY_NOT_CHANGEABLE", 409);
      }
      await provisioning.setStatus(slug, status);
      await store.record({ type: "billing_status_set", metadata: { slug, from: company.status, status, reason: String(reason ?? "").slice(0, 200), by: "facturation H-KIDS" } });
      return { slug, status, changed: true };
    }
  });
}
