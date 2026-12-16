import assert from "node:assert/strict";
import test from "node:test";
import { createMemoryPlatformStore } from "../src/platform/memory-store.js";
import { createPostgresPlatformStore } from "../src/platform/postgres-store.js";

// The same answers from both stores: the memory one the tests run on, the
// PostgreSQL one the portal runs on. The second needs a database of its own:
//   RUN_POSTGRES_INTEGRATION=true PLATFORM_TEST_DATABASE_URL=postgresql://… node --test test/platform-store.test.js
// It creates an account with a random address and leaves it there.

const postgresUrl = process.env.PLATFORM_TEST_DATABASE_URL;
const postgresSkip = process.env.RUN_POSTGRES_INTEGRATION === "true" && postgresUrl
  ? false
  : "Set RUN_POSTGRES_INTEGRATION=true and PLATFORM_TEST_DATABASE_URL to run the portal's PostgreSQL store.";

async function contract(store) {
  const email = `essai-${Date.now()}-${Math.random().toString(36).slice(2)}@exemple.ma`;
  const account = await store.createAccount({ email, name: "Essai", passwordHash: "scrypt$x" });
  assert.equal(account.email, email);
  assert.equal(account.emailVerifiedAt, null);
  assert.equal(await store.createAccount({ email, name: "Doublon", passwordHash: "scrypt$y" }), null);
  assert.equal((await store.findAccountByEmail(email)).id, account.id);

  const future = new Date(Date.now() + 3600_000).toISOString();
  const past = new Date(Date.now() - 1000).toISOString();
  await store.createToken({ accountId: account.id, kind: "verify_email", hash: `${email}-a`, expiresAt: future });
  await store.createToken({ accountId: account.id, kind: "verify_email", hash: `${email}-old`, expiresAt: past });
  assert.equal(await store.consumeToken({ kind: "reset_password", hash: `${email}-a` }), null);
  assert.equal(await store.consumeToken({ kind: "verify_email", hash: `${email}-old` }), null);
  const [first, second] = await Promise.all([
    store.consumeToken({ kind: "verify_email", hash: `${email}-a` }),
    store.consumeToken({ kind: "verify_email", hash: `${email}-a` })
  ]);
  assert.deepEqual([first, second].filter(Boolean), [account.id]);

  const verified = await store.markEmailVerified(account.id);
  assert.ok(verified.emailVerifiedAt);
  assert.equal((await store.markEmailVerified(account.id)).emailVerifiedAt, verified.emailVerifiedAt);

  await store.createSession({ accountId: account.id, hash: `${email}-s1`, expiresAt: future });
  await store.createSession({ accountId: account.id, hash: `${email}-s2`, expiresAt: future });
  await store.createSession({ accountId: account.id, hash: `${email}-s3`, expiresAt: past });
  assert.equal((await store.findSession(`${email}-s1`)).accountId, account.id);
  assert.equal(await store.findSession(`${email}-s3`), null);
  await store.deleteSessions(account.id);
  assert.equal(await store.findSession(`${email}-s2`), null);

  const slug = `essai-${Math.random().toString(36).slice(2, 10)}`;
  const fields = { legalName: "Essai SARL", tradeName: "Essai", country: "MA", sector: "autre", contactEmail: email, language: "fr", status: "provisioning", ownerAccountId: account.id };
  const created = await store.createCompany({ ...fields, slug });
  assert.equal(created.slug, slug);
  assert.equal((await store.createCompany({ ...fields, slug })).slug, `${slug}-2`);
  assert.equal(await store.createCompany({ ...fields, slug, exact: true }), null);
  assert.equal(await store.countCompaniesCreatedBy(account.id), 2);
  assert.deepEqual((await store.listMemberships(account.id)).map((entry) => [entry.company.slug, entry.role]).sort(), [[slug, "owner"], [`${slug}-2`, "owner"]]);
  assert.deepEqual(await store.setMembership({ accountId: account.id, companyId: created.id, role: "admin" }), { refused: "LAST_OWNER" });
  const other = await store.createAccount({ email: `autre-${email}`, name: "Autre", passwordHash: "scrypt$z" });
  assert.equal((await store.setMembership({ accountId: other.id, companyId: created.id, role: "owner" })).membership.role, "owner");
  assert.equal((await store.setMembership({ accountId: account.id, companyId: created.id, role: "admin" })).membership.role, "admin");
  assert.deepEqual((await store.listMembers(created.id)).map((member) => member.role).sort(), ["admin", "owner"]);

  // Suspended or removed, but never the last active owner, even two at once.
  assert.deepEqual(await store.setMemberStatus({ accountId: other.id, companyId: created.id, status: "suspended" }), { refused: "LAST_OWNER" });
  assert.equal((await store.setMemberStatus({ accountId: account.id, companyId: created.id, status: "suspended" })).membership.status, "suspended");
  assert.equal((await store.setMemberStatus({ accountId: account.id, companyId: created.id, status: "active" })).membership.status, "active");
  assert.deepEqual(await store.removeMembership({ accountId: other.id, companyId: created.id }), { refused: "LAST_OWNER" });
  assert.deepEqual(await store.setMemberStatus({ accountId: "00000000-0000-4000-8000-000000000000", companyId: created.id, status: "suspended" }), { refused: "NOT_A_MEMBER" });

  // An invitation: one waiting per address, renewed, taken once, cancelled.
  const third = await store.createAccount({ email: `trois-${email}`, name: "Trois", passwordHash: "scrypt$t" });
  const firstInvite = await store.createInvitation({ companyId: created.id, email: third.email, role: "sales", hash: `${email}-i1`, invitedBy: account.id, expiresAt: future });
  const secondInvite = await store.createInvitation({ companyId: created.id, email: third.email, role: "viewer", hash: `${email}-i2`, invitedBy: account.id, expiresAt: future });
  assert.equal((await store.findInvitation(firstInvite.id)).status, "cancelled", "the new one replaces it");
  assert.equal((await store.renewInvitation(secondInvite.id, { hash: `${email}-i3`, expiresAt: future })).hash, `${email}-i3`);
  assert.equal(await store.findInvitationByHash(`${email}-i2`), null);
  assert.deepEqual(await store.acceptInvitation({ hash: `${email}-i1`, accountId: third.id }), { refused: "INVITATION_INVALID" });
  const accepted = await Promise.all([store.acceptInvitation({ hash: `${email}-i3`, accountId: third.id }), store.acceptInvitation({ hash: `${email}-i3`, accountId: third.id })]);
  assert.equal(accepted.filter((result) => result.membership).length, 1, "taken once even by two clicks at once");
  assert.equal(accepted.find((result) => result.membership).membership.role, "viewer");
  assert.equal((await store.listInvitations(created.id)).find((entry) => entry.id === secondInvite.id).acceptedBy, third.id);
  const expiredInvite = await store.createInvitation({ companyId: created.id, email: `quatre-${email}`, role: "sales", hash: `${email}-i4`, invitedBy: account.id, expiresAt: past });
  assert.deepEqual(await store.acceptInvitation({ hash: `${email}-i4`, accountId: third.id }), { refused: "INVITATION_INVALID" });
  assert.equal((await store.cancelInvitation(expiredInvite.id)).status, "cancelled");
  assert.equal(await store.cancelInvitation(expiredInvite.id), null);
  assert.equal((await store.removeMembership({ accountId: third.id, companyId: created.id })).membership.accountId, third.id);
  assert.deepEqual((await store.listMembers(created.id)).map((member) => member.role).sort(), ["admin", "owner"]);

  // The offers: the limits come back as numbers, « no limit » as null.
  const offerId = `essai-${Math.random().toString(36).slice(2, 10)}`;
  const offer = { id: offerId, label: "Essai", priceMad: 999, agentScope: "team", maxUsers: 5, maxAgents: null, aiBudgetUsd: 12.5, trialDays: 14, open: true, position: 9, modules: null, storageMb: null };
  assert.deepEqual(await store.saveOffer(offer), offer);
  assert.deepEqual(await store.saveOffer({ ...offer, maxUsers: null, open: false }), { ...offer, maxUsers: null, open: false });
  assert.deepEqual(await store.findOffer(offerId), { ...offer, maxUsers: null, open: false });
  assert.equal(await store.findOffer("inconnue"), null);
  assert.ok((await store.listOffers()).some((entry) => entry.id === offerId));

  // A code for a longer trial: made once, counted with the companies created
  // with it, and its last use given once.
  const promo = `ESSAI-${Math.random().toString(36).slice(2, 10).toUpperCase()}`;
  const made = await store.createPromoCode({ code: promo, trialDays: 30, maxUses: 1, expiresAt: future, note: "essai" });
  assert.deepEqual([made.code, made.trialDays, made.maxUses, made.active, made.note, made.uses, made.companies], [promo, 30, 1, true, "essai", 0, []]);
  assert.equal(made.expiresAt, future);
  assert.equal(await store.createPromoCode({ code: promo, trialDays: 60 }), null);
  assert.equal(await store.findPromoCode(`${promo}-X`), null);
  const withCode = await store.createCompany({ ...fields, slug: `${slug}-promo`, promoCode: promo, promoTrialDays: 30 });
  assert.deepEqual([withCode.promoCode, withCode.promoTrialDays], [promo, 30]);
  assert.deepEqual([created.promoCode, created.promoTrialDays], [null, null]);
  await assert.rejects(store.createCompany({ ...fields, slug: `${slug}-promo-b`, promoCode: promo, promoTrialDays: 30 }), { code: "PROMO_EXHAUSTED" });
  assert.equal(await store.findCompanyBySlug(`${slug}-promo-b`), null, "nothing is left of the company refused");
  const used = await store.findPromoCode(promo);
  assert.deepEqual([used.uses, used.companies], [1, [`${slug}-promo`]]);
  assert.ok((await store.listPromoCodes()).some((entry) => entry.code === promo && entry.uses === 1));
  assert.equal((await store.setPromoCodeActive(promo, false)).active, false);
  assert.equal((await store.findPromoCode(promo)).active, false);
  assert.equal(await store.setPromoCodeActive(`${promo}-X`, false), null);

  // A company and its job are written together; it has one at most waiting or
  // running, and a job is taken once even by two services at the same time.
  const queued = await store.createCompany({ ...fields, slug: `${slug}-file`, reserved: [`${slug}-file`], offerId, job: "create" });
  assert.equal(queued.slug, `${slug}-file-2`, "a reserved address is not given");
  assert.equal(queued.offerId, offerId);
  assert.equal(await store.enqueueJob({ companyId: queued.id, kind: "suspend" }), null);
  const staleBefore = new Date(Date.now() - 60_000).toISOString();
  const claimed = (await Promise.all([store.claimJob({ staleBefore }), store.claimJob({ staleBefore })])).filter((entry) => entry?.companyId === queued.id);
  assert.deepEqual(claimed.map((entry) => [entry.kind, entry.status, entry.attempts]), [["create", "running", 1]]);
  assert.equal((await store.findJob(claimed[0].id)).status, "running");
  assert.equal((await store.finishJob(claimed[0].id, { status: "failed", error: "essai" })).error, "essai");
  assert.equal(await store.finishJob(claimed[0].id, { status: "done" }), null, "ended once");
  assert.ok((await store.listJobs({ status: "failed" })).some((entry) => entry.id === claimed[0].id));
  const again = await store.enqueueJob({ companyId: queued.id, kind: "create" });
  assert.equal((await store.claimJob({ staleBefore })).id, again.id);
  await store.claimJob({ staleBefore: new Date(Date.now() + 60_000).toISOString() });
  assert.deepEqual([(await store.findJob(again.id)).status, (await store.findJob(again.id)).error], ["failed", "interrompu"]);

  const trialEndsAt = new Date(Date.now() + 86_400_000).toISOString();
  const updated = await store.updateCompany(queued.id, { status: "trial", cockpitUrl: "https://essai.exemple.ma", trialEndsAt });
  assert.deepEqual([updated.status, updated.cockpitUrl, updated.trialEndsAt], ["trial", "https://essai.exemple.ma", trialEndsAt]);
  assert.equal((await store.updateCompany(queued.id, { status: "active", trialEndsAt: null })).trialEndsAt, null);
  assert.equal((await store.findCompanyById(queued.id)).status, "active");
  assert.ok((await store.listCompanies()).some((entry) => entry.id === queued.id));

  await store.record({ type: "essai", accountId: account.id, metadata: { n: 1 } });
  const events = await store.events({ accountId: account.id });
  assert.deepEqual(events.map((event) => [event.type, event.metadata]), [["essai", { n: 1 }]]);

  // The public site: its settings, its counted visits, and what goes in time.
  assert.deepEqual((await store.events({ type: "essai", since: new Date(Date.now() + 60_000).toISOString() })), []);
  const setting = `essai-${slug}`;
  assert.equal(await store.getSetting(setting), null);
  await store.setSetting(setting, { open: false });
  await store.setSetting(setting, { open: true });
  assert.deepEqual(await store.getSetting(setting), { open: true });
  const visit = { day: "2001-02-03", name: "visit", language: "fr", source: slug };
  await Promise.all([store.addCount(visit), store.addCount(visit)]);
  assert.deepEqual((await store.counts({ from: "2001-02-03", to: "2001-02-03" })).filter((entry) => entry.source === slug), [{ ...visit, count: 2 }]);
  assert.equal(await store.deleteEvents({ types: ["essai"], before: new Date(Date.now() - 60_000).toISOString() }), 0);
  assert.ok(await store.deleteEvents({ types: ["essai"], before: new Date(Date.now() + 60_000).toISOString() }) >= 1);
  assert.deepEqual(await store.events({ accountId: account.id, type: "essai" }), []);
}

test("the memory store keeps the portal's contract", async () => {
  await contract(createMemoryPlatformStore());
});

test("the PostgreSQL store keeps the portal's contract", { skip: postgresSkip }, async () => {
  const store = await createPostgresPlatformStore({ connectionString: postgresUrl });
  try {
    await contract(store);
  } finally {
    await store.close();
  }
});
