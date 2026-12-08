import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { HkidsDocumentService, InMemoryRepository, buildApi } from "../src/index.js";
import { approvedContent, contentFingerprint, discountOf, needsDiscountApproval } from "../src/documents/discount-approval.js";
import { createMemoryRightsBook, rightsFor } from "../src/security/rights.js";
import { createSecurityConfig } from "../src/security/security-config.js";
import { generatePortalKeys, signPortalTicket } from "../src/security/portal-token.js";

// Cahier des charges plateforme, sections 7 and 9: a salesperson grants a
// discount up to their limit; past it, the document is not issued but waits
// for the direction in Validations, with what it says and who asked; the
// approval issues it exactly as it was asked, and a changed content is not
// issued. Invented clients and figures only.

const keys = generatePortalKeys();
const quote = (number, percent) => ({
  documentType: "quote", documentNumber: String(number), date: "08/12/2026", object: "Bureau sur mesure",
  client: { name: "Client Exemple", address: "5 avenue Hassan II, Fès" },
  items: [{ designation: "Bureau sur mesure", unit: "U", quantity: 1, unitPriceHt: 10000, amountHt: 10000 }],
  ...(percent ? { discount: { percent, appliesToIndexes: [0], label: "Remise" } } : {}),
  totals: { totalHt: 10000 * (1 - percent / 100), tva: 2000 * (1 - percent / 100), totalTtc: 12000 * (1 - percent / 100) },
  payment: { method: "virement bancaire", termsRule: "hkids-60-20-20-2026" }
});

test("a discount is read in percent of the gross, and only a priced document has one", () => {
  assert.deepEqual(discountOf(quote(1, 15)), { percent: 15, amount: 1500, gross: 10000, totalTtc: 10200 });
  assert.equal(discountOf(quote(1, 0)).percent, 0);
  assert.equal(needsDiscountApproval(quote(1, 15), 10)?.percent, 15);
  assert.equal(needsDiscountApproval(quote(1, 10), 10), null, "the limit itself is allowed");
  assert.equal(needsDiscountApproval(quote(1, 15), null), null, "no limit, no approval");
  assert.equal(discountOf({ documentType: "delivery_note" }), null);
  assert.equal(contentFingerprint({ ...quote(1, 15), previewToken: "a", userConfirmation: true }), contentFingerprint(quote(1, 15)), "the screen's steps are not the content");
  assert.throws(() => approvedContent({ metadata: { input: quote(1, 15), fingerprint: contentFingerprint(quote(1, 12)) } }), { code: "DISCOUNT_CONTENT_CHANGED" });
});

test("the owner sets each role's limit; owner and administrators have none", async () => {
  assert.equal(rightsFor({}, "sales").discountLimit, 10);
  assert.equal(rightsFor({}, "owner").discountLimit, null);
  const book = createMemoryRightsBook();
  const sales = rightsFor({}, "sales");
  await book.set({ sales: { modules: sales.modules, agents: sales.agents, scope: sales.scope, discountLimit: 20 } });
  assert.equal(rightsFor(await book.state(), "sales").discountLimit, 20);
  await book.set({ sales: { modules: sales.modules, agents: sales.agents, scope: sales.scope, discountLimit: null } });
  assert.equal(rightsFor(await book.state(), "sales").discountLimit, null, "empty: no limit");
  await assert.rejects(book.set({ sales: { modules: sales.modules, agents: sales.agents, discountLimit: 150 } }), /Seuil de remise/);
});

test("past a salesperson's limit the quote waits for the direction, which issues exactly it", async (t) => {
  const outputDir = await mkdtemp(join(tmpdir(), "remise-"));
  t.after(() => rm(outputDir, { recursive: true, force: true }));
  const repository = new InMemoryRepository();
  const documentService = new HkidsDocumentService({ repository, outputDir });
  const app = buildApi({
    repository,
    documentService,
    rightsBook: createMemoryRightsBook(),
    portalPublicKey: keys.publicKey,
    portalUrl: "https://portail.exemple.ma",
    security: createSecurityConfig({ NODE_ENV: "production", RATE_LIMIT_LOGIN_MAX: "100", DIRECTION_TWO_FACTOR: "off" })
  });
  t.after(() => app.close());
  const enter = async (account, role) => {
    const response = await app.inject({ method: "POST", url: "/api/auth/portal", payload: { token: signPortalTicket({ account, company: "hkids", role, now: new Date() }, keys.privateKey) } });
    const token = JSON.parse(response.body).token;
    return (options) => app.inject({ ...options, headers: { authorization: `Bearer ${token}`, ...(options.headers ?? {}) } });
  };
  const karim = await enter({ id: "compte-karim", email: "karim@exemple.ma", name: "Karim" }, "sales");
  const owner = await enter({ id: "compte-sara", email: "sara@exemple.ma", name: "Sara" }, "owner");
  const issue = async (as, input) => {
    const preview = JSON.parse((await as({ method: "POST", url: "/api/documents/preview", payload: input })).body);
    const generated = await as({ method: "POST", url: "/api/documents/generate", payload: { ...input, previewToken: preview.previewToken, userConfirmation: true } });
    return { preview, generated };
  };

  // Within the limit: issued as before.
  const within = await issue(karim, quote(1, 10));
  assert.equal(within.generated.statusCode, 201, within.generated.body);
  assert.equal(within.preview.discountApproval, undefined);

  // Past it: the preview says so, nothing is issued, the direction is asked.
  const past = await issue(karim, quote(2, 15));
  assert.deepEqual(past.preview.discountApproval, { percent: 15, limit: 10 });
  assert.equal(past.generated.statusCode, 202);
  const asked = JSON.parse(past.generated.body);
  assert.equal(asked.status, "pending_approval");
  assert.match(asked.message, /15 % au-delà de votre seuil de 10 %/);
  assert.equal((await documentService.listIssued()).some((entry) => entry.number === "2"), false, "nothing issued before the approval");
  assert.equal((await issue(karim, quote(2, 15))).generated.statusCode, 202);
  const pending = (await repository.listPendingApprovals({})).filter((approval) => approval.metadata?.kind === "document_discount");
  assert.equal(pending.length, 1, "the same document is not asked twice");
  assert.match(pending[0].reason, /Devis n° 2 pour Client Exemple/);
  assert.match(pending[0].reason, /Remise de 15 % .* au-delà du seuil de 10 % de Karim/);

  // The salesperson does not decide; the owner does, and the quote is issued as asked.
  assert.equal((await karim({ method: "POST", url: `/api/approvals/${pending[0].id}/approve`, payload: {} })).statusCode, 403);
  const approved = await owner({ method: "POST", url: `/api/approvals/${pending[0].id}/approve`, payload: {} });
  assert.equal(approved.statusCode, 200, approved.body);
  const issued = JSON.parse(approved.body).document;
  assert.equal(issued.document.documentNumber, "2");
  assert.equal(issued.document.totals.totalDiscount, 1500);
  assert.equal(JSON.parse(approved.body).approval.status, "approved");

  // The owner has no limit.
  assert.equal((await issue(owner, quote(3, 30))).generated.statusCode, 201);

  // A refusal issues nothing.
  await issue(karim, quote(4, 25));
  const second = (await repository.listPendingApprovals({})).find((approval) => approval.metadata?.input?.documentNumber === "4");
  const refused = await owner({ method: "POST", url: `/api/approvals/${second.id}/reject`, payload: { decisionReason: "Remise trop forte" } });
  assert.equal(refused.statusCode, 200, refused.body);
  assert.equal((await documentService.listIssued()).some((entry) => entry.number === "4"), false);
});
