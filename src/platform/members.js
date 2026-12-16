import { randomBytes } from "node:crypto";
import { isEmailAddress } from "../integrations/email-smtp.js";
import { AccountError, hashSecret, normalizeEmail } from "./accounts.js";
import { emailText, labelIn } from "./email-texts.js";
import { homeAddress } from "./languages/index.js";
import { COMPANY_ROLES } from "./companies.js";

// The people of a company (cahier des charges plateforme, sections 2 and 7):
// its owner and administrators invite by e-mail, give a role, suspend an
// access, take someone out of the company, and the owner hands the company
// over. Everything is said in the portal's journal.
//
// The rules:
// - the owner and the administrators manage the team; the others only see
//   the companies they belong to;
// - nobody gives more than their own role: an administrator neither invites
//   nor names an administrator, and never acts on the owner or another
//   administrator;
// - one becomes owner only when an owner hands the company over;
// - a company always keeps an active owner, and nobody suspends or removes
//   themselves;
// - an invitation is for one address: the person must sign in with it to
//   take it. It lasts 7 days, works once, and is renewed or cancelled.
// A member suspended or removed is told to their company's cockpit at once
// (notifyCockpit), which closes their sessions; the portal opens it to them no
// more either way.

export const INVITATION_DAYS = 7;
const MANAGERS = new Set(["owner", "admin"]);
const BELOW_ADMIN = ["sales", "production", "finance", "marketing", "viewer"];
const ASSIGNABLE = Object.freeze({ owner: ["admin", ...BELOW_ADMIN], admin: BELOW_ADMIN });
const MEMBER_STATUSES = Object.freeze({ active: "Actif", suspended: "Suspendu" });

const newSecret = () => randomBytes(32).toString("base64url");
const later = (now, days) => new Date(now.getTime() + days * 86_400_000).toISOString();

export function createMemberService({ store, mailer, clock = () => new Date(), baseUrl, notifyCockpit = async () => false }) {
  // Written in the language of the person who invites.
  const link = (secret, language) => `${homeAddress(baseUrl, language)}#/invitation?jeton=${encodeURIComponent(secret)}`;

  // The company and the role of the person acting, who must manage its team.
  async function managing(account, slug) {
    const company = await store.findCompanyBySlug(String(slug ?? ""));
    const own = company ? (await store.listMembers(company.id)).find((member) => member.accountId === account.id) : null;
    if (!company || !own) {
      throw new AccountError("Vous n'êtes pas membre de cette entreprise.", "NOT_A_MEMBER", 404);
    }
    if (own.status !== "active" || !MANAGERS.has(own.role)) {
      throw new AccountError("Seuls le propriétaire et les administrateurs de l'entreprise gèrent son équipe.", "NOT_A_MANAGER", 403);
    }
    if (company.status === "terminated") {
      throw new AccountError("Cette entreprise est résiliée : son équipe ne change plus.", "COMPANY_TERMINATED", 409);
    }
    return { company, role: own.role };
  }

  // The member acted on, whom the person acting may change.
  async function target(company, actor, actorRole, accountId) {
    const member = (await store.listMembers(company.id)).find((entry) => entry.accountId === accountId);
    if (!member) {
      throw new AccountError("Cette personne n'est pas membre de l'entreprise.", "NOT_A_MEMBER", 404);
    }
    if (actorRole !== "owner" && (member.role === "owner" || member.role === "admin")) {
      throw new AccountError("Un administrateur ne modifie ni le propriétaire ni un autre administrateur.", "ROLE_TOO_HIGH", 403);
    }
    return member;
  }

  function assignable(actorRole, role) {
    if (role === "owner") {
      throw new AccountError("On devient propriétaire seulement quand le propriétaire transmet l'entreprise.", "OWNER_BY_TRANSFER", 403);
    }
    if (!Object.hasOwn(COMPANY_ROLES, role)) {
      throw new AccountError("Choisissez un rôle.", "ROLE_INVALID");
    }
    if (!ASSIGNABLE[actorRole].includes(role)) {
      throw new AccountError("Vous ne pouvez pas donner un rôle plus élevé que le vôtre.", "ROLE_TOO_HIGH", 403);
    }
    return role;
  }

  // The seats of the offer: active members and invitations still waiting.
  async function seats(company) {
    const offer = company.offerId ? await store.findOffer(company.offerId) : null;
    const now = clock().toISOString();
    const members = (await store.listMembers(company.id)).filter((member) => member.status === "active").length;
    const waiting = (await store.listInvitations(company.id)).filter((entry) => entry.status === "pending" && entry.expiresAt > now).length;
    return { used: members + waiting, max: offer?.maxUsers ?? null };
  }

  async function sendInvitation(company, invitation, secret, inviter, language) {
    await mailer.send({
      to: invitation.email,
      ...emailText("invitation", language, {
        inviter: inviter.name,
        company: company.tradeName,
        role: labelIn(COMPANY_ROLES[invitation.role], language),
        link: link(secret, language),
        days: INVITATION_DAYS
      })
    });
  }

  async function tellCockpit(company, accountId) {
    let notified = false;
    try {
      notified = company.cockpitUrl ? await notifyCockpit({ company, accountId }) : false;
    } catch {
      notified = false;
    }
    await store.record({ type: notified ? "cockpit_access_revoked" : "cockpit_revoke_not_delivered", accountId, metadata: { slug: company.slug } });
    return notified;
  }

  return Object.freeze({
    // The team as its managers see it: members, invitations waiting, the roles
    // they may give, the seats of the offer.
    async team(account, slug) {
      const { company, role } = await managing(account, slug);
      const now = clock().toISOString();
      const members = await Promise.all((await store.listMembers(company.id)).map(async (member) => {
        const person = await store.findAccountById(member.accountId);
        const changeable = member.accountId !== account.id && (role === "owner" || !MANAGERS.has(member.role));
        return {
          accountId: member.accountId,
          name: person?.name ?? "",
          email: person?.email ?? "",
          role: member.role,
          roleLabel: COMPANY_ROLES[member.role] ?? member.role,
          status: member.status,
          statusLabel: MEMBER_STATUSES[member.status] ?? member.status,
          self: member.accountId === account.id,
          changeable,
          transferable: role === "owner" && member.accountId !== account.id && member.status === "active" && member.role !== "owner"
        };
      }));
      const invitations = (await store.listInvitations(company.id))
        .filter((entry) => entry.status === "pending")
        .map((entry) => ({ id: entry.id, email: entry.email, role: entry.role, roleLabel: COMPANY_ROLES[entry.role] ?? entry.role, expiresAt: entry.expiresAt, expired: entry.expiresAt <= now }));
      return {
        company: { slug: company.slug, tradeName: company.tradeName },
        role,
        members: members.sort((left, right) => left.name.localeCompare(right.name, "fr")),
        invitations,
        roles: Object.fromEntries(ASSIGNABLE[role].map((id) => [id, COMPANY_ROLES[id]])),
        seats: await seats(company)
      };
    },

    async invite(account, slug, { email, role, language } = {}) {
      const { company, role: actorRole } = await managing(account, slug);
      const address = normalizeEmail(email);
      if (!isEmailAddress(address)) {
        throw new AccountError("Cette adresse e-mail n'est pas valide.", "EMAIL_INVALID");
      }
      const given = assignable(actorRole, role);
      const known = await store.findAccountByEmail(address);
      if (known && (await store.listMembers(company.id)).some((member) => member.accountId === known.id)) {
        throw new AccountError("Cette personne est déjà membre de l'entreprise.", "ALREADY_MEMBER", 409);
      }
      const { used, max } = await seats(company);
      const replacing = (await store.listInvitations(company.id)).some((entry) => entry.status === "pending" && entry.email === address && entry.expiresAt > clock().toISOString());
      if (max !== null && !replacing && used >= max) {
        throw new AccountError(`L'offre de l'entreprise compte ${max} utilisateur${max > 1 ? "s" : ""}, tous pris (invitations en attente comprises). Retirez un accès ou changez d'offre pour inviter quelqu'un.`, "PLAN_USERS_FULL", 409);
      }
      const secret = newSecret();
      const invitation = await store.createInvitation({ companyId: company.id, email: address, role: given, hash: hashSecret(secret), invitedBy: account.id, expiresAt: later(clock(), INVITATION_DAYS) });
      await sendInvitation(company, invitation, secret, account, language);
      await store.record({ type: "invitation_sent", accountId: account.id, metadata: { slug: company.slug, role: given } });
      return { id: invitation.id, email: invitation.email, role: invitation.role, expiresAt: invitation.expiresAt };
    },

    // A new link, valid 7 days from now; the old one no longer opens.
    async resend(account, slug, id, { language } = {}) {
      const { company } = await managing(account, slug);
      const existing = await store.findInvitation(String(id ?? ""));
      if (!existing || existing.companyId !== company.id || existing.status !== "pending") {
        throw new AccountError("Cette invitation n'existe plus.", "INVITATION_UNKNOWN", 404);
      }
      const secret = newSecret();
      const invitation = await store.renewInvitation(existing.id, { hash: hashSecret(secret), expiresAt: later(clock(), INVITATION_DAYS) });
      if (!invitation) {
        throw new AccountError("Cette invitation n'existe plus.", "INVITATION_UNKNOWN", 404);
      }
      await sendInvitation(company, invitation, secret, account, language);
      await store.record({ type: "invitation_resent", accountId: account.id, metadata: { slug: company.slug } });
      return { id: invitation.id, expiresAt: invitation.expiresAt };
    },

    async cancel(account, slug, id) {
      const { company } = await managing(account, slug);
      const existing = await store.findInvitation(String(id ?? ""));
      if (!existing || existing.companyId !== company.id || !(await store.cancelInvitation(existing.id))) {
        throw new AccountError("Cette invitation n'existe plus.", "INVITATION_UNKNOWN", 404);
      }
      await store.record({ type: "invitation_cancelled", accountId: account.id, metadata: { slug: company.slug } });
      return { ok: true };
    },

    // What the link shows before it is taken: which company, which role, for
    // which address. Nothing for a link that no longer works.
    async preview({ token } = {}) {
      const invitation = typeof token === "string" && token ? await store.findInvitationByHash(hashSecret(token)) : null;
      if (!invitation || invitation.status !== "pending" || invitation.expiresAt <= clock().toISOString()) {
        throw new AccountError("Cette invitation n'est plus valable. Demandez-en une nouvelle à la personne qui vous a invité.", "INVITATION_INVALID");
      }
      const company = await store.findCompanyById(invitation.companyId);
      const inviter = invitation.invitedBy ? await store.findAccountById(invitation.invitedBy) : null;
      return { company: company?.tradeName ?? "", email: invitation.email, role: invitation.role, roleLabel: COMPANY_ROLES[invitation.role] ?? invitation.role, invitedBy: inviter?.name ?? "", expiresAt: invitation.expiresAt };
    },

    // Taken by the person signed in with the invited address, and no other.
    async accept(account, { token } = {}) {
      const hash = typeof token === "string" && token ? hashSecret(token) : "";
      const invitation = hash ? await store.findInvitationByHash(hash) : null;
      if (!invitation || invitation.status !== "pending" || invitation.expiresAt <= clock().toISOString()) {
        throw new AccountError("Cette invitation n'est plus valable. Demandez-en une nouvelle à la personne qui vous a invité.", "INVITATION_INVALID");
      }
      if (normalizeEmail(account.email) !== invitation.email) {
        await store.record({ type: "invitation_wrong_account", accountId: account.id });
        throw new AccountError(`Cette invitation est pour l'adresse ${invitation.email}. Connectez-vous avec elle pour l'accepter.`, "INVITATION_OTHER_EMAIL", 403);
      }
      const result = await store.acceptInvitation({ hash, accountId: account.id });
      if (result.refused) {
        throw new AccountError("Cette invitation n'est plus valable. Demandez-en une nouvelle à la personne qui vous a invité.", "INVITATION_INVALID");
      }
      const company = await store.findCompanyById(invitation.companyId);
      await store.record({ type: "invitation_accepted", accountId: account.id, metadata: { slug: company?.slug, role: result.membership.role } });
      return { company: company?.tradeName ?? "", role: result.membership.role, roleLabel: COMPANY_ROLES[result.membership.role], already: result.already };
    },

    async setRole(account, slug, accountId, role) {
      const { company, role: actorRole } = await managing(account, slug);
      if (accountId === account.id) {
        throw new AccountError("Vous ne changez pas votre propre rôle.", "SELF_CHANGE", 403);
      }
      const member = await target(company, account, actorRole, accountId);
      if (member.role === "owner") {
        throw new AccountError("Un propriétaire garde son rôle ; il peut transmettre l'entreprise à un autre membre.", "OWNER_BY_TRANSFER", 403);
      }
      const given = assignable(actorRole, role);
      const result = await store.setMembership({ accountId, companyId: company.id, role: given });
      if (result.refused) {
        throw new AccountError("C'est le dernier propriétaire de l'entreprise : nommez d'abord un autre propriétaire.", "LAST_OWNER", 409);
      }
      await store.record({ type: "membership_set", accountId: account.id, metadata: { slug: company.slug, member: accountId, role: given } });
      // The cockpit closes their sessions: the new rights come with the next
      // entry, at once, rather than when the open one ends.
      if (given !== member.role) {
        await tellCockpit(company, accountId);
      }
      return { role: given, roleLabel: COMPANY_ROLES[given] };
    },

    // Suspended: the portal opens the company to them no more and its cockpit
    // closes their sessions; their account and their work stay.
    async setStatus(account, slug, accountId, status) {
      const { company, role: actorRole } = await managing(account, slug);
      if (!Object.hasOwn(MEMBER_STATUSES, status)) {
        throw new AccountError("État inconnu.", "STATUS_INVALID");
      }
      if (accountId === account.id) {
        throw new AccountError("Vous ne suspendez pas votre propre accès.", "SELF_CHANGE", 403);
      }
      await target(company, account, actorRole, accountId);
      const result = await store.setMemberStatus({ accountId, companyId: company.id, status });
      if (result.refused === "LAST_OWNER") {
        throw new AccountError("C'est le dernier propriétaire de l'entreprise : il ne peut pas être suspendu.", "LAST_OWNER", 409);
      }
      await store.record({ type: status === "active" ? "member_reactivated" : "member_suspended", accountId: account.id, metadata: { slug: company.slug, member: accountId } });
      return { status, statusLabel: MEMBER_STATUSES[status], cockpitNotified: status === "suspended" ? await tellCockpit(company, accountId) : null };
    },

    async remove(account, slug, accountId) {
      const { company, role: actorRole } = await managing(account, slug);
      if (accountId === account.id) {
        throw new AccountError("Vous ne vous retirez pas vous-même de l'entreprise.", "SELF_CHANGE", 403);
      }
      await target(company, account, actorRole, accountId);
      const result = await store.removeMembership({ accountId, companyId: company.id });
      if (result.refused === "LAST_OWNER") {
        throw new AccountError("C'est le dernier propriétaire de l'entreprise : il ne peut pas être retiré.", "LAST_OWNER", 409);
      }
      await store.record({ type: "member_removed", accountId: account.id, metadata: { slug: company.slug, member: accountId } });
      return { ok: true, cockpitNotified: await tellCockpit(company, accountId) };
    },

    // The owner hands the company to an active member, and stays as its
    // administrator. The new owner is named first: the company has an owner
    // at every instant.
    async transfer(account, slug, accountId) {
      const { company, role: actorRole } = await managing(account, slug);
      if (actorRole !== "owner") {
        throw new AccountError("Seul le propriétaire transmet l'entreprise.", "NOT_THE_OWNER", 403);
      }
      const member = await target(company, account, actorRole, accountId);
      if (member.accountId === account.id || member.status !== "active" || member.role === "owner") {
        throw new AccountError("Choisissez un membre actif qui n'est pas déjà propriétaire.", "TRANSFER_INVALID", 409);
      }
      await store.setMembership({ accountId, companyId: company.id, role: "owner" });
      await store.setMembership({ accountId: account.id, companyId: company.id, role: "admin" });
      await store.record({ type: "ownership_transferred", accountId: account.id, metadata: { slug: company.slug, to: accountId } });
      return { ok: true };
    }
  });
}
