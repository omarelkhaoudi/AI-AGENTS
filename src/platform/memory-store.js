import { randomUUID } from "node:crypto";
import { INITIAL_OFFERS } from "./offers.js";

// The portal's records kept in memory: the tests, and a portal started with no
// PLATFORM_DATABASE_URL to try it out. It answers exactly as postgres-store.js
// does; a record leaves it as a copy, never as the object it keeps.
//
// The portal knows people and their access, never a company's business data:
// accounts, one-time e-mail tokens, sessions, the companies with who belongs
// to each and in which role, and its own journal.

export function createMemoryPlatformStore({ clock = () => new Date() } = {}) {
  const accounts = new Map();
  const tokens = new Map();
  const sessions = new Map();
  const journal = [];
  const companies = new Map();
  const memberships = [];
  const invitations = [];
  const supportGrants = [];
  const offers = new Map(INITIAL_OFFERS.map((offer) => [offer.id, { ...offer }]));
  const jobs = [];
  const promoCodes = new Map();
  const settings = new Map();
  const dailyCounts = new Map();
  // A code with what was made of it: how many companies used it, and which.
  const promoWithUses = (code) => {
    const used = [...companies.values()].filter((company) => company.promoCode === code.code).map((company) => company.slug);
    return { ...code, uses: used.length, companies: used };
  };
  let nextJobId = 1;
  const pending = (companyId) => jobs.some((entry) => entry.companyId === companyId && (entry.status === "queued" || entry.status === "running"));
  const addJob = (companyId, kind) => {
    const entry = { id: nextJobId++, companyId, kind, status: "queued", attempts: 0, error: null, createdAt: clock().toISOString(), startedAt: null, finishedAt: null };
    jobs.push(entry);
    return entry;
  };
  const copy = (record) => (record ? structuredClone(record) : null);

  return Object.freeze({
    kind: "memory",

    async createAccount({ email, name, passwordHash }) {
      if ([...accounts.values()].some((account) => account.email === email)) {
        return null;
      }
      const now = clock().toISOString();
      const account = { id: randomUUID(), email, name, passwordHash, emailVerifiedAt: null, status: "active", createdAt: now, updatedAt: now };
      accounts.set(account.id, account);
      return copy(account);
    },

    async findAccountByEmail(email) {
      return copy([...accounts.values()].find((account) => account.email === email));
    },

    async findAccountById(id) {
      return copy(accounts.get(id));
    },

    async markEmailVerified(id) {
      const account = accounts.get(id);
      if (account && !account.emailVerifiedAt) {
        account.emailVerifiedAt = clock().toISOString();
        account.updatedAt = account.emailVerifiedAt;
      }
      return copy(account);
    },

    async setPasswordHash(id, passwordHash) {
      const account = accounts.get(id);
      if (account) {
        account.passwordHash = passwordHash;
        account.updatedAt = clock().toISOString();
      }
      return copy(account);
    },

    // kind: verify_email or reset_password. Only the hash of the secret is kept.
    async createToken({ accountId, kind, hash, expiresAt }) {
      tokens.set(hash, { hash, accountId, kind, expiresAt, usedAt: null });
    },

    // The account of a token still valid, used up at once: a link works once.
    async consumeToken({ kind, hash }) {
      const token = tokens.get(hash);
      if (!token || token.kind !== kind || token.usedAt || token.expiresAt <= clock().toISOString()) {
        return null;
      }
      token.usedAt = clock().toISOString();
      return token.accountId;
    },

    async deleteTokens({ accountId, kind }) {
      for (const [hash, token] of tokens) {
        if (token.accountId === accountId && token.kind === kind) {
          tokens.delete(hash);
        }
      }
    },

    async createSession({ accountId, hash, expiresAt }) {
      sessions.set(hash, { hash, accountId, expiresAt, createdAt: clock().toISOString() });
    },

    async findSession(hash) {
      const session = sessions.get(hash);
      return session && session.expiresAt > clock().toISOString() ? copy(session) : null;
    },

    async deleteSession(hash) {
      sessions.delete(hash);
    },

    async deleteSessions(accountId) {
      for (const [hash, session] of sessions) {
        if (session.accountId === accountId) {
          sessions.delete(hash);
        }
      }
    },

    // slug: the exact one when exact (a company linked by hand), else the first
    // free one of slug, slug-2, slug-3… The creator becomes its owner.
    async createCompany({ slug, exact = false, reserved = [], legalName, tradeName, country, sector, contactEmail, language, status, cockpitUrl = null, ownerAccountId, offerId = null, job = null, promoCode = null, promoTrialDays = null }) {
      // A code is used once more only while it has uses left.
      const promo = promoCode ? promoCodes.get(promoCode) : null;
      if (promoCode && (!promo || (promo.maxUses !== null && promoWithUses(promo).uses >= promo.maxUses))) {
        throw Object.assign(new Error("Code promo épuisé."), { code: "PROMO_EXHAUSTED" });
      }
      const taken = (candidate) => (!exact && reserved.includes(candidate)) || [...companies.values()].some((company) => company.slug === candidate);
      let chosen = slug;
      for (let index = 2; taken(chosen); index += 1) {
        if (exact) {
          return null;
        }
        chosen = `${slug}-${index}`;
      }
      const now = clock().toISOString();
      const company = { id: randomUUID(), slug: chosen, legalName, tradeName, country, sector, contactEmail, language, status, cockpitUrl, offerId, promoCode, promoTrialDays, trialEndsAt: null, statusChangedAt: now, createdBy: ownerAccountId, createdAt: now, updatedAt: now };
      companies.set(company.id, company);
      memberships.push({ accountId: ownerAccountId, companyId: company.id, role: "owner", status: "active", createdAt: now });
      if (job) {
        addJob(company.id, job);
      }
      return copy(company);
    },

    async findCompanyBySlug(slug) {
      return copy([...companies.values()].find((company) => company.slug === slug));
    },

    async findCompanyById(id) {
      return copy(companies.get(id));
    },

    async listCompanies() {
      return [...companies.values()].map(copy);
    },

    async updateCompany(id, changes) {
      const company = companies.get(id);
      if (!company) {
        return null;
      }
      for (const key of ["status", "cockpitUrl", "trialEndsAt", "offerId"]) {
        if (changes[key] !== undefined) {
          company[key] = changes[key];
        }
      }
      company.updatedAt = clock().toISOString();
      if (changes.status !== undefined) {
        company.statusChangedAt = company.updatedAt;
      }
      return copy(company);
    },

    async listOffers() {
      return [...offers.values()].sort((left, right) => left.position - right.position || left.id.localeCompare(right.id)).map(copy);
    },

    async findOffer(id) {
      return copy(offers.get(id));
    },

    async saveOffer(offer) {
      offers.set(offer.id, { ...offer });
      return copy(offers.get(offer.id));
    },

    // Null when the code exists already.
    async createPromoCode({ code, trialDays, maxUses = null, expiresAt = null, note = "" }) {
      if (promoCodes.has(code)) {
        return null;
      }
      promoCodes.set(code, { code, trialDays, maxUses, expiresAt, active: true, note, createdAt: clock().toISOString() });
      return promoWithUses(promoCodes.get(code));
    },

    async findPromoCode(code) {
      return promoCodes.has(code) ? promoWithUses(promoCodes.get(code)) : null;
    },

    // The newest first.
    async listPromoCodes() {
      return [...promoCodes.values()].map(promoWithUses).sort((left, right) => right.createdAt.localeCompare(left.createdAt) || left.code.localeCompare(right.code));
    },

    async setPromoCodeActive(code, active) {
      const found = promoCodes.get(code);
      if (!found) {
        return null;
      }
      found.active = active;
      return promoWithUses(found);
    },

    async enqueueJob({ companyId, kind }) {
      return pending(companyId) ? null : copy(addJob(companyId, kind));
    },

    async claimJob({ staleBefore }) {
      for (const entry of jobs) {
        if (entry.status === "running" && entry.startedAt < staleBefore) {
          Object.assign(entry, { status: "failed", error: "interrompu", finishedAt: clock().toISOString() });
        }
      }
      const next = jobs.find((entry) => entry.status === "queued");
      if (!next) {
        return null;
      }
      Object.assign(next, { status: "running", attempts: next.attempts + 1, startedAt: clock().toISOString() });
      return copy(next);
    },

    async finishJob(id, { status, error = null }) {
      const entry = jobs.find((candidate) => candidate.id === id && candidate.status === "running");
      if (!entry) {
        return null;
      }
      Object.assign(entry, { status, error, finishedAt: clock().toISOString() });
      return copy(entry);
    },

    async findJob(id) {
      return copy(jobs.find((entry) => entry.id === id));
    },

    async listJobs({ status = null } = {}) {
      return jobs.filter((entry) => status === null || entry.status === status).map(copy);
    },

    async countCompaniesCreatedBy(accountId) {
      return [...companies.values()].filter((company) => company.createdBy === accountId).length;
    },

    async listMemberships(accountId) {
      return memberships
        .filter((membership) => membership.accountId === accountId)
        .map((membership) => ({ role: membership.role, status: membership.status, company: copy(companies.get(membership.companyId)) }))
        .sort((left, right) => left.company.tradeName.localeCompare(right.company.tradeName, "fr"));
    },

    async listMembers(companyId) {
      return memberships.filter((membership) => membership.companyId === companyId).map(copy);
    },

    // A company always keeps an active owner: the last one cannot be given
    // another role (cahier des charges, section 2).
    async setMembership({ accountId, companyId, role }) {
      const existing = memberships.find((membership) => membership.accountId === accountId && membership.companyId === companyId);
      const owners = memberships.filter((membership) => membership.companyId === companyId && membership.role === "owner" && membership.status === "active");
      if (existing?.role === "owner" && role !== "owner" && owners.length <= 1) {
        return { refused: "LAST_OWNER" };
      }
      if (existing) {
        existing.role = role;
      } else {
        memberships.push({ accountId, companyId, role, status: "active", createdAt: clock().toISOString() });
      }
      return { membership: copy(existing ?? memberships.at(-1)) };
    },

    // active or suspended. The last active owner is never suspended.
    async setMemberStatus({ accountId, companyId, status }) {
      const existing = memberships.find((membership) => membership.accountId === accountId && membership.companyId === companyId);
      if (!existing) {
        return { refused: "NOT_A_MEMBER" };
      }
      const owners = memberships.filter((membership) => membership.companyId === companyId && membership.role === "owner" && membership.status === "active");
      if (existing.role === "owner" && status !== "active" && existing.status === "active" && owners.length <= 1) {
        return { refused: "LAST_OWNER" };
      }
      existing.status = status;
      return { membership: copy(existing) };
    },

    async removeMembership({ accountId, companyId }) {
      const index = memberships.findIndex((membership) => membership.accountId === accountId && membership.companyId === companyId);
      if (index === -1) {
        return { refused: "NOT_A_MEMBER" };
      }
      const owners = memberships.filter((membership) => membership.companyId === companyId && membership.role === "owner" && membership.status === "active");
      if (memberships[index].role === "owner" && memberships[index].status === "active" && owners.length <= 1) {
        return { refused: "LAST_OWNER" };
      }
      const [removed] = memberships.splice(index, 1);
      return { membership: copy(removed) };
    },

    // One invitation waiting per address and company: a new one replaces it.
    async createInvitation({ companyId, email, role, hash, invitedBy, expiresAt }) {
      const now = clock().toISOString();
      for (const entry of invitations) {
        if (entry.companyId === companyId && entry.email === email && entry.status === "pending") {
          Object.assign(entry, { status: "cancelled", cancelledAt: now });
        }
      }
      const invitation = { id: randomUUID(), companyId, email, role, hash, invitedBy, status: "pending", expiresAt, createdAt: now, acceptedAt: null, acceptedBy: null, cancelledAt: null };
      invitations.push(invitation);
      return copy(invitation);
    },

    async listInvitations(companyId) {
      return invitations.filter((entry) => entry.companyId === companyId).map(copy);
    },

    async findInvitation(id) {
      return copy(invitations.find((entry) => entry.id === id));
    },

    async findInvitationByHash(hash) {
      return copy(invitations.find((entry) => entry.hash === hash));
    },

    // A new link for the same invitation: the old one stops working.
    async renewInvitation(id, { hash, expiresAt }) {
      const entry = invitations.find((candidate) => candidate.id === id && candidate.status === "pending");
      if (!entry) {
        return null;
      }
      Object.assign(entry, { hash, expiresAt });
      return copy(entry);
    },

    async cancelInvitation(id) {
      const entry = invitations.find((candidate) => candidate.id === id && candidate.status === "pending");
      if (!entry) {
        return null;
      }
      Object.assign(entry, { status: "cancelled", cancelledAt: clock().toISOString() });
      return copy(entry);
    },

    // Used once, before it expires: the person becomes a member with the role
    // the invitation gave, unless they already were one.
    async acceptInvitation({ hash, accountId }) {
      const entry = invitations.find((candidate) => candidate.hash === hash);
      const now = clock().toISOString();
      if (!entry || entry.status !== "pending" || entry.expiresAt <= now) {
        return { refused: "INVITATION_INVALID" };
      }
      const existing = memberships.find((membership) => membership.accountId === accountId && membership.companyId === entry.companyId);
      Object.assign(entry, { status: "accepted", acceptedAt: now, acceptedBy: accountId });
      if (existing) {
        return { invitation: copy(entry), membership: copy(existing), already: true };
      }
      memberships.push({ accountId, companyId: entry.companyId, role: entry.role, status: "active", createdAt: now });
      return { invitation: copy(entry), membership: copy(memberships.at(-1)), already: false };
    },

    // The support's accesses to a company (support.js).
    async addSupportGrant({ id, companyId, grantedBy, reason, expiresAt }) {
      supportGrants.push({ id, companyId, grantedBy, reason, expiresAt, createdAt: clock().toISOString(), revokedAt: null, revokedBy: null });
      return copy(supportGrants.at(-1));
    },

    async listSupportGrants(companyId) {
      return supportGrants.filter((grant) => grant.companyId === companyId).sort((left, right) => right.createdAt.localeCompare(left.createdAt)).map(copy);
    },

    async revokeSupportGrants(companyId, { revokedBy, at }) {
      let count = 0;
      for (const grant of supportGrants) {
        if (grant.companyId === companyId && !grant.revokedAt && grant.expiresAt > at) {
          grant.revokedAt = at;
          grant.revokedBy = revokedBy;
          count += 1;
        }
      }
      return count;
    },

    async record({ type, accountId = null, metadata = {} }) {
      journal.push({ type, accountId, metadata: structuredClone(metadata), at: clock().toISOString() });
    },

    async events({ accountId = null, type = null, since = null } = {}) {
      return journal.filter((event) => (accountId === null || event.accountId === accountId) && (type === null || event.type === type) && (since === null || event.at >= since)).map(copy);
    },

    // Entries older than a date, by type (retention.js): how many went.
    async deleteEvents({ types, before }) {
      const kept = journal.filter((event) => !(types.includes(event.type) && event.at < before));
      const gone = journal.length - kept.length;
      journal.splice(0, journal.length, ...kept);
      return gone;
    },

    // Sessions and one-time links past their date: they opened nothing more.
    async deleteExpired(before) {
      let gone = 0;
      for (const records of [sessions, tokens]) {
        for (const [key, record] of records) {
          if (record.expiresAt < before) {
            records.delete(key);
            gone += 1;
          }
        }
      }
      return gone;
    },

    // What the platform publishes of itself (site.js).
    async getSetting(key) {
      return copy(settings.get(key) ?? null);
    },

    async setSetting(key, value) {
      settings.set(key, copy(value));
    },

    // How many times a day the public page was seen (audience.js).
    async addCount({ day, name, language, source }) {
      const key = [day, name, language, source].join("\n");
      dailyCounts.set(key, { day, name, language, source, count: (dailyCounts.get(key)?.count ?? 0) + 1 });
    },

    async counts({ from, to }) {
      return [...dailyCounts.entries()].filter(([, entry]) => entry.day >= from && entry.day <= to).sort(([left], [right]) => (left < right ? -1 : 1)).map(([, entry]) => copy(entry));
    },

    async close() {}
  });
}
