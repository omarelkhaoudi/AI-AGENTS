import { randomUUID } from "node:crypto";
import { AccountError } from "./accounts.js";
import { signPortalTicket } from "../security/portal-token.js";

// The support's access to a company's data (cahier des charges plateforme,
// section 10): « exceptionnel, limité dans le temps, autorisé par un
// responsable habilité et journalisé ». The company's owner or one of its
// administrators opens it for a few hours with its reason, and may close it
// before; while it is open, the platform's administrators may enter the
// company's cockpit in reading only, under an account of the support's own.
// Each opening, each closing and each entry is in the portal's journal, and
// each entry in the cockpit's audit journal too.

export const MAX_SUPPORT_HOURS = 72;
const MANAGERS = new Set(["owner", "admin"]);

export function createSupportAccess({ store, administration, signingKey = null, clock = () => new Date() }) {
  async function managed(account, slug) {
    const entry = (await store.listMemberships(account.id)).find((membership) => membership.company.slug === slug);
    if (!entry || entry.status !== "active" || !MANAGERS.has(entry.role)) {
      throw new AccountError("Réservé au propriétaire et aux administrateurs de l'entreprise.", "NOT_A_MANAGER", 403);
    }
    return entry.company;
  }

  async function companyOf(slug) {
    const company = await store.findCompanyBySlug(slug);
    if (!company) {
      throw new AccountError(`Aucune entreprise ${slug}.`, "COMPANY_UNKNOWN", 404);
    }
    return company;
  }

  // The access open now, or null.
  async function activeGrant(company) {
    const now = clock().toISOString();
    return (await store.listSupportGrants(company.id)).find((grant) => !grant.revokedAt && grant.expiresAt > now) ?? null;
  }

  const shown = (grant) => (grant ? { id: grant.id, reason: grant.reason, expiresAt: grant.expiresAt, createdAt: grant.createdAt, revokedAt: grant.revokedAt ?? null } : null);

  return Object.freeze({
    // The company's direction sees the access open now and the last ones.
    async status(account, slug) {
      const company = await managed(account, slug);
      const history = await store.listSupportGrants(company.id);
      return { active: shown(await activeGrant(company)), history: history.slice(0, 10).map(shown), maxHours: MAX_SUPPORT_HOURS };
    },

    // Opens it for so many hours (1 to 72), with its reason; one at a time:
    // a new one replaces the one open.
    async grant(account, slug, { hours, reason } = {}) {
      const company = await managed(account, slug);
      const duration = Number(hours);
      if (!Number.isInteger(duration) || duration < 1 || duration > MAX_SUPPORT_HOURS) {
        throw new AccountError(`Durée : de 1 à ${MAX_SUPPORT_HOURS} heures.`, "SUPPORT_HOURS_INVALID");
      }
      const said = String(reason ?? "").replace(/\s+/g, " ").trim();
      if (said.length < 5 || said.length > 300) {
        throw new AccountError("Raison : ce que le support doit regarder, en 5 à 300 caractères.", "SUPPORT_REASON_INVALID");
      }
      const now = clock();
      await store.revokeSupportGrants(company.id, { revokedBy: account.id, at: now.toISOString() });
      const grant = await store.addSupportGrant({ id: randomUUID(), companyId: company.id, grantedBy: account.id, reason: said, expiresAt: new Date(now.getTime() + duration * 3600 * 1000).toISOString() });
      await store.record({ type: "support_access_granted", accountId: account.id, metadata: { slug, grantId: grant.id, hours: duration, reason: said, until: grant.expiresAt } });
      return { active: shown(grant) };
    },

    // Closes it now.
    async revoke(account, slug) {
      const company = await managed(account, slug);
      const closed = await store.revokeSupportGrants(company.id, { revokedBy: account.id, at: clock().toISOString() });
      if (closed > 0) {
        await store.record({ type: "support_access_revoked", accountId: account.id, metadata: { slug } });
      }
      return { active: null, closed };
    },

    // For the platform's administrators: until when each company lets them in.
    async openUntil(company) {
      return (await activeGrant(company))?.expiresAt ?? null;
    },

    // A platform administrator enters a company whose direction let the
    // support in: a ticket in reading only, its access's end in it.
    async enter(account, slug) {
      if (!administration.isAdmin(account)) {
        throw new AccountError("Réservé à l'administration de la plateforme.", "NOT_PLATFORM_ADMIN", 403);
      }
      const company = await companyOf(slug);
      const grant = await activeGrant(company);
      if (!grant) {
        await store.record({ type: "support_access_refused", accountId: account.id, metadata: { slug } });
        throw new AccountError("La direction de cette entreprise n'a pas ouvert d'accès au support, ou il a pris fin.", "SUPPORT_NOT_GRANTED", 403);
      }
      if (!company.cockpitUrl) {
        throw new AccountError("Le cockpit de cette entreprise n'est pas encore créé.", "COMPANY_CLOSED", 409);
      }
      if (!signingKey) {
        throw new AccountError("L'entrée par le portail n'est pas encore configurée.", "PORTAL_KEY_MISSING", 503);
      }
      const ticket = signPortalTicket({ account, company: company.slug, role: "viewer", support: { grant: grant.id, until: grant.expiresAt }, now: clock() }, signingKey);
      await store.record({ type: "support_access_entered", accountId: account.id, metadata: { slug, grantId: grant.id, until: grant.expiresAt } });
      return { url: `${company.cockpitUrl}/#portail=${ticket}`, until: grant.expiresAt };
    }
  });
}
