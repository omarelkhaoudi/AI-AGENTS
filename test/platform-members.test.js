import assert from "node:assert/strict";
import test from "node:test";
import { InMemoryRepository, buildApi } from "../src/index.js";
import { createMemoryPlatformStore } from "../src/platform/memory-store.js";
import { createPlatformMailer, createTestInbox } from "../src/platform/mailer.js";
import { buildPlatform, readCookie, SESSION_COOKIE } from "../src/platform/server.js";
import { createCompanyService } from "../src/platform/companies.js";
import { INVITATION_DAYS } from "../src/platform/members.js";
import { createSecurityConfig } from "../src/security/security-config.js";
import { generatePortalKeys, signPortalNotice, signPortalTicket } from "../src/security/portal-token.js";

// The people of a company in the portal (cahier des charges plateforme,
// sections 2 and 7): invited by e-mail by its owner or an administrator, given
// a role, suspended, removed, the company handed over; and the cockpit closing
// the access the portal closed. Invented people and companies only.

const BASE_URL = "https://portail.exemple.ma";
const PASSWORD = "example-atelier-26";

async function setUp() {
  const now = { value: new Date("2026-12-01T09:00:00Z") };
  const clock = () => now.value;
  const store = createMemoryPlatformStore({ clock });
  const inbox = createTestInbox({ clock });
  const told = [];
  const keys = generatePortalKeys();
  const app = buildPlatform({
    store,
    mailer: createPlatformMailer({ env: {}, inbox }),
    baseUrl: BASE_URL,
    signingKey: keys.privateKey,
    clock,
    rateLimits: { auth: 1000, other: 1000 },
    notifyCockpit: async ({ company, accountId }) => {
      told.push({ slug: company.slug, accountId });
      return true;
    }
  });
  const post = (url, payload, cookie = "") =>
    app.inject({ method: "POST", url, payload, headers: { "content-type": "application/json", origin: BASE_URL, ...(cookie ? { cookie } : {}) } });
  const get = (url, cookie = "") => app.inject({ method: "GET", url, headers: cookie ? { cookie } : {} });
  const lastLink = async (to) => {
    const mail = (await inbox.messages({ limit: 50 })).find((message) => message.to === to);
    return new URL(mail.text.match(/https:\/\/\S+/)[0].replace("/#/", "/")).searchParams.get("jeton");
  };

  async function person(name, email) {
    await post("/api/auth/signup", { name, email, password: PASSWORD });
    await post("/api/auth/verify-email", { token: await lastLink(email) });
    const login = await post("/api/auth/login", { email, password: PASSWORD });
    const cookie = `${SESSION_COOKIE}=${readCookie(login.headers["set-cookie"], SESSION_COOKIE)}`;
    const id = (await store.findAccountByEmail(email)).id;
    return { cookie, id, email };
  }

  // A company with its cockpit, owned by owner, on the offer given.
  async function company(owner, { slug = "atelier", offerId = null } = {}) {
    const linked = await createCompanyService({ store }).link({
      slug, legalName: "Atelier Élan SARL", tradeName: "Atelier Élan", country: "MA", sector: "fabrication",
      contactEmail: "contact@exemple.ma", cockpitUrl: `https://${slug}.exemple.ma`, ownerEmail: owner.email
    });
    if (offerId) {
      await store.updateCompany(linked.id, { offerId });
    }
    return linked;
  }

  // Invited, signed up with the invited address, invitation taken.
  async function join(inviter, name, email, role, slug = "atelier") {
    assert.equal((await post(`/api/companies/${slug}/invitations`, { email, role }, inviter.cookie)).statusCode, 201);
    const token = await lastLink(email);
    const member = await person(name, email);
    const accepted = await post("/api/invitations/accept", { token }, member.cookie);
    assert.equal(accepted.statusCode, 200);
    return member;
  }

  return { app, store, inbox, post, get, person, company, join, lastLink, told, now, keys };
}

test("the owner invites by e-mail; the invited person signs up with that address and joins with the role given", async () => {
  const context = await setUp();
  const hiba = await context.person("Hiba", "hiba@exemple.ma");
  await context.company(hiba);

  const sent = await context.post("/api/companies/atelier/invitations", { email: " Karim@Exemple.ma ", role: "sales" }, hiba.cookie);
  assert.equal(sent.statusCode, 201);
  assert.equal(sent.json().invitation.email, "karim@exemple.ma");
  assert.equal(sent.json().invitation.expiresAt, new Date(context.now.value.getTime() + INVITATION_DAYS * 86_400_000).toISOString());
  const mail = (await context.inbox.messages({ limit: 1 }))[0];
  assert.equal(mail.to, "karim@exemple.ma");
  assert.equal(mail.subject, "Invitation à rejoindre Atelier Élan");
  assert.match(mail.text, /Hiba vous invite à rejoindre l'espace de Atelier Élan, avec le rôle « Commercial »/);
  assert.match(mail.text, /#\/invitation\?jeton=/);

  const token = await context.lastLink("karim@exemple.ma");
  const preview = await context.post("/api/invitations/preview", { token });
  assert.deepEqual(preview.json().invitation, { company: "Atelier Élan", email: "karim@exemple.ma", role: "sales", roleLabel: "Commercial", invitedBy: "Hiba", expiresAt: sent.json().invitation.expiresAt });

  const team = (await context.get("/api/companies/atelier/team", hiba.cookie)).json();
  assert.deepEqual(team.invitations.map((entry) => [entry.email, entry.role, entry.expired]), [["karim@exemple.ma", "sales", false]]);

  const karim = await context.person("Karim", "karim@exemple.ma");
  assert.equal((await context.post("/api/invitations/accept", { token })).statusCode, 401, "taken only once signed in");
  const joined = await context.post("/api/invitations/accept", { token }, karim.cookie);
  assert.equal(joined.statusCode, 200);
  assert.deepEqual(joined.json().joined, { company: "Atelier Élan", role: "sales", roleLabel: "Commercial", already: false });
  assert.deepEqual((await context.get("/api/companies", karim.cookie)).json().companies.map((entry) => [entry.slug, entry.role, entry.canManage]), [["atelier", "sales", false]]);
  assert.equal((await context.post("/api/invitations/accept", { token }, karim.cookie)).json().details.code, "INVITATION_INVALID", "a link works once");

  const after = (await context.get("/api/companies/atelier/team", hiba.cookie)).json();
  assert.deepEqual(after.invitations, []);
  assert.deepEqual(after.members.map((member) => [member.name, member.role, member.status, member.self]), [["Hiba", "owner", "active", true], ["Karim", "sales", "active", false]]);
  assert.ok((await context.store.events()).some((event) => event.type === "invitation_accepted" && event.accountId === karim.id));
});

test("an invitation is for its address alone, lasts seven days, and a new link or a cancellation closes the old one", async () => {
  const context = await setUp();
  const hiba = await context.person("Hiba", "hiba@exemple.ma");
  await context.company(hiba);
  const other = await context.person("Nadia", "nadia@exemple.ma");

  await context.post("/api/companies/atelier/invitations", { email: "karim@exemple.ma", role: "viewer" }, hiba.cookie);
  const first = await context.lastLink("karim@exemple.ma");
  const wrong = await context.post("/api/invitations/accept", { token: first }, other.cookie);
  assert.equal(wrong.statusCode, 403);
  assert.equal(wrong.json().details.code, "INVITATION_OTHER_EMAIL");

  const { id } = (await context.get("/api/companies/atelier/team", hiba.cookie)).json().invitations[0];
  assert.equal((await context.post(`/api/companies/atelier/invitations/${id}/resend`, {}, hiba.cookie)).statusCode, 200);
  const second = await context.lastLink("karim@exemple.ma");
  assert.notEqual(second, first);
  assert.equal((await context.post("/api/invitations/preview", { token: first })).json().details.code, "INVITATION_INVALID", "the old link no longer opens");
  assert.equal((await context.post("/api/invitations/preview", { token: second })).statusCode, 200);

  context.now.value = new Date(context.now.value.getTime() + (INVITATION_DAYS * 86_400_000) + 1000);
  assert.equal((await context.post("/api/invitations/preview", { token: second })).json().details.code, "INVITATION_INVALID", "expired");
  assert.equal((await context.get("/api/companies/atelier/team", hiba.cookie)).json().invitations[0].expired, true, "shown expired, to be sent again");

  await context.post(`/api/companies/atelier/invitations/${id}/resend`, {}, hiba.cookie);
  const third = await context.lastLink("karim@exemple.ma");
  assert.equal((await context.post(`/api/companies/atelier/invitations/${id}/cancel`, {}, hiba.cookie)).statusCode, 200);
  assert.equal((await context.post("/api/invitations/preview", { token: third })).json().details.code, "INVITATION_INVALID");
  assert.deepEqual((await context.get("/api/companies/atelier/team", hiba.cookie)).json().invitations, []);
  assert.equal((await context.post(`/api/companies/atelier/invitations/${id}/cancel`, {}, hiba.cookie)).statusCode, 404);
});

test("nobody gives more than their own role, and only the owner and administrators manage the team", async () => {
  const context = await setUp();
  const hiba = await context.person("Hiba", "hiba@exemple.ma");
  await context.company(hiba);
  const youssef = await context.join(hiba, "Youssef", "youssef@exemple.ma", "admin");
  const karim = await context.join(hiba, "Karim", "karim@exemple.ma", "sales");
  const code = async (response) => (await response).json().details.code;

  assert.equal(await code(context.post("/api/companies/atelier/invitations", { email: "x@exemple.ma", role: "owner" }, hiba.cookie)), "OWNER_BY_TRANSFER");
  assert.equal(await code(context.post("/api/companies/atelier/invitations", { email: "x@exemple.ma", role: "admin" }, youssef.cookie)), "ROLE_TOO_HIGH");
  assert.equal(await code(context.post("/api/companies/atelier/invitations", { email: "x@exemple.ma", role: "chef" }, hiba.cookie)), "ROLE_INVALID");
  assert.equal(await code(context.post("/api/companies/atelier/invitations", { email: "pas-une-adresse", role: "sales" }, hiba.cookie)), "EMAIL_INVALID");
  assert.equal(await code(context.post("/api/companies/atelier/invitations", { email: "karim@exemple.ma", role: "sales" }, hiba.cookie)), "ALREADY_MEMBER");
  assert.equal((await context.post("/api/companies/atelier/invitations", { email: "x@exemple.ma", role: "finance" }, youssef.cookie)).statusCode, 201, "an administrator invites below their role");

  assert.equal((await context.get("/api/companies/atelier/team", karim.cookie)).statusCode, 403);
  assert.equal(await code(context.post("/api/companies/atelier/invitations", { email: "y@exemple.ma", role: "viewer" }, karim.cookie)), "NOT_A_MANAGER");
  const stranger = await context.person("Inconnu", "inconnu@exemple.ma");
  assert.equal((await context.get("/api/companies/atelier/team", stranger.cookie)).statusCode, 404);

  assert.equal(await code(context.post(`/api/companies/atelier/members/${hiba.id}/role`, { role: "viewer" }, youssef.cookie)), "ROLE_TOO_HIGH", "an administrator never touches the owner");
  assert.equal(await code(context.post(`/api/companies/atelier/members/${hiba.id}/status`, { status: "suspended" }, youssef.cookie)), "ROLE_TOO_HIGH");
  assert.equal(await code(context.post(`/api/companies/atelier/members/${youssef.id}/role`, { role: "admin" }, youssef.cookie)), "SELF_CHANGE");
  assert.equal(await code(context.post(`/api/companies/atelier/members/${karim.id}/role`, { role: "admin" }, youssef.cookie)), "ROLE_TOO_HIGH");
  const changed = await context.post(`/api/companies/atelier/members/${karim.id}/role`, { role: "finance" }, youssef.cookie);
  assert.deepEqual(changed.json(), { role: "finance", roleLabel: "Finance" });
  assert.equal(await code(context.post(`/api/companies/atelier/members/${hiba.id}/role`, { role: "admin" }, hiba.cookie)), "SELF_CHANGE");

  const seen = (await context.get("/api/companies/atelier/team", youssef.cookie)).json();
  assert.deepEqual(Object.keys(seen.roles), ["sales", "production", "finance", "marketing", "viewer"]);
  assert.deepEqual(seen.members.map((member) => [member.name, member.changeable]), [["Hiba", false], ["Karim", true], ["Youssef", false]]);
});

test("a suspended member enters no more, and the cockpit is told; the access comes back when reactivated", async () => {
  const context = await setUp();
  const hiba = await context.person("Hiba", "hiba@exemple.ma");
  await context.company(hiba);
  const karim = await context.join(hiba, "Karim", "karim@exemple.ma", "production");
  assert.equal((await context.post("/api/companies/atelier/enter", {}, karim.cookie)).statusCode, 200);

  const suspended = await context.post(`/api/companies/atelier/members/${karim.id}/status`, { status: "suspended" }, hiba.cookie);
  assert.deepEqual(suspended.json(), { status: "suspended", statusLabel: "Suspendu", cockpitNotified: true });
  assert.deepEqual(context.told, [{ slug: "atelier", accountId: karim.id }]);
  const refused = await context.post("/api/companies/atelier/enter", {}, karim.cookie);
  assert.equal(refused.statusCode, 403);
  assert.equal(refused.json().details.code, "MEMBER_SUSPENDED");
  const listed = (await context.get("/api/companies", karim.cookie)).json().companies[0];
  assert.equal(listed.memberStatus, "suspended");
  assert.equal(listed.cockpitUrl, null);

  assert.equal((await context.post(`/api/companies/atelier/members/${karim.id}/status`, { status: "active" }, hiba.cookie)).statusCode, 200);
  assert.equal((await context.post("/api/companies/atelier/enter", {}, karim.cookie)).statusCode, 200);
  assert.equal(context.told.length, 1, "reactivating needs no notice: the next ticket opens the cockpit again");

  assert.equal((await context.post(`/api/companies/atelier/members/${hiba.id}/status`, { status: "suspended" }, hiba.cookie)).json().details.code, "SELF_CHANGE");
});

test("a member taken out of the company loses it, and the last owner is never suspended nor removed", async () => {
  const context = await setUp();
  const hiba = await context.person("Hiba", "hiba@exemple.ma");
  await context.company(hiba);
  const karim = await context.join(hiba, "Karim", "karim@exemple.ma", "viewer");

  const removed = await context.post(`/api/companies/atelier/members/${karim.id}/remove`, {}, hiba.cookie);
  assert.deepEqual(removed.json(), { ok: true, cockpitNotified: true });
  assert.deepEqual((await context.get("/api/companies", karim.cookie)).json().companies, []);
  assert.equal((await context.post("/api/companies/atelier/enter", {}, karim.cookie)).json().details.code, "NOT_A_MEMBER");

  const members = await context.store.listMembers((await context.store.findCompanyBySlug("atelier")).id);
  assert.deepEqual(await context.store.setMemberStatus({ accountId: hiba.id, companyId: members[0].companyId, status: "suspended" }), { refused: "LAST_OWNER" });
  assert.deepEqual(await context.store.removeMembership({ accountId: hiba.id, companyId: members[0].companyId }), { refused: "LAST_OWNER" });
});

test("the owner hands the company over and stays its administrator", async () => {
  const context = await setUp();
  const hiba = await context.person("Hiba", "hiba@exemple.ma");
  await context.company(hiba);
  const youssef = await context.join(hiba, "Youssef", "youssef@exemple.ma", "admin");
  const karim = await context.join(hiba, "Karim", "karim@exemple.ma", "sales");

  assert.equal((await context.post(`/api/companies/atelier/members/${karim.id}/transfer`, {}, youssef.cookie)).json().details.code, "NOT_THE_OWNER");
  await context.post(`/api/companies/atelier/members/${karim.id}/status`, { status: "suspended" }, hiba.cookie);
  assert.equal((await context.post(`/api/companies/atelier/members/${karim.id}/transfer`, {}, hiba.cookie)).json().details.code, "TRANSFER_INVALID", "only to an active member");

  assert.deepEqual((await context.post(`/api/companies/atelier/members/${youssef.id}/transfer`, {}, hiba.cookie)).json(), { ok: true });
  const roles = Object.fromEntries((await context.get("/api/companies/atelier/team", youssef.cookie)).json().members.map((member) => [member.name, member.role]));
  assert.deepEqual(roles, { Hiba: "admin", Karim: "sales", Youssef: "owner" });
  assert.equal((await context.post(`/api/companies/atelier/members/${youssef.id}/status`, { status: "suspended" }, hiba.cookie)).json().details.code, "ROLE_TOO_HIGH", "the former owner, now administrator, cannot touch the new one");
});

test("the offer's seats count members and invitations waiting; a full offer says so", async () => {
  const context = await setUp();
  const hiba = await context.person("Hiba", "hiba@exemple.ma");
  await context.company(hiba, { offerId: "starter" });
  await context.join(hiba, "Karim", "karim@exemple.ma", "sales");
  assert.equal((await context.post("/api/companies/atelier/invitations", { email: "nadia@exemple.ma", role: "viewer" }, hiba.cookie)).statusCode, 201);

  const full = await context.post("/api/companies/atelier/invitations", { email: "sami@exemple.ma", role: "viewer" }, hiba.cookie);
  assert.equal(full.statusCode, 409);
  assert.equal(full.json().details.code, "PLAN_USERS_FULL");
  assert.match(full.json().error, /3 utilisateurs, tous pris/);
  assert.deepEqual((await context.get("/api/companies/atelier/team", hiba.cookie)).json().seats, { used: 3, max: 3 });
  assert.equal((await context.post("/api/companies/atelier/invitations", { email: "nadia@exemple.ma", role: "finance" }, hiba.cookie)).statusCode, 201, "inviting again the address waiting takes no new seat");
});

test("the cockpit closes the access the portal closed, and a ticket opens it again", async (t) => {
  const keys = generatePortalKeys();
  // The sessions are checked against the real time.
  const now = { value: new Date() };
  const repository = new InMemoryRepository();
  const app = buildApi({
    repository,
    portalPublicKey: keys.publicKey,
    portalUrl: BASE_URL,
    clock: () => now.value,
    security: createSecurityConfig({ NODE_ENV: "production", RATE_LIMIT_LOGIN_MAX: "100", DIRECTION_TWO_FACTOR: "off" })
  });
  t.after(() => app.close());
  const karim = { id: "compte-karim", email: "karim@exemple.ma", name: "Karim" };
  const enter = async () => app.inject({ method: "POST", url: "/api/auth/portal", payload: { token: signPortalTicket({ account: karim, company: "hkids", role: "sales", now: now.value }, keys.privateKey) } });
  const revoke = (token) => app.inject({ method: "POST", url: "/api/auth/portal/revoke", payload: { token } });
  const notice = (overrides = {}) => signPortalNotice({ accountId: karim.id, company: "hkids", use: "revoke", now: now.value, ...overrides }, keys.privateKey);

  const entered = JSON.parse((await enter()).body);
  assert.equal(entered.expiresAt, new Date(now.value.getTime() + 12 * 3600_000).toISOString(), "a session from the portal lasts 12 hours");
  const me = () => app.inject({ method: "GET", url: "/api/auth/me", headers: { authorization: `Bearer ${entered.token}` } });
  assert.equal((await me()).statusCode, 200);

  assert.equal((await revoke(notice({ company: "atelier" }))).statusCode, 401, "a notice for another company");
  assert.equal((await revoke(signPortalNotice({ accountId: karim.id, company: "hkids", use: "revoke", now: now.value }, generatePortalKeys().privateKey))).statusCode, 401, "a notice signed by another key");
  assert.equal((await app.inject({ method: "POST", url: "/api/auth/portal", payload: { token: notice() } })).statusCode, 401, "a notice is no ticket");

  const token = notice();
  const closed = await revoke(token);
  assert.equal(closed.statusCode, 200);
  assert.deepEqual(JSON.parse(closed.body), { ok: true, closed: 1 });
  assert.equal((await revoke(token)).statusCode, 401, "a notice works once");
  assert.equal((await me()).statusCode, 401, "the session is closed at once");
  const user = await repository.getUser("portail-compte-karim");
  assert.equal(user.status, "disabled");
  assert.equal(user.metadata.disabledBy, "portail");

  assert.deepEqual(JSON.parse((await revoke(signPortalNotice({ accountId: "compte-inconnu", company: "hkids", use: "revoke", now: now.value }, keys.privateKey))).body), { ok: true, closed: 0 });

  const back = await enter();
  assert.equal(back.statusCode, 200, "the portal lets them back in with a ticket");
  assert.equal((await repository.getUser("portail-compte-karim")).status, "active");
  assert.equal((await repository.getUser("portail-compte-karim")).metadata.disabledBy, undefined);
});
