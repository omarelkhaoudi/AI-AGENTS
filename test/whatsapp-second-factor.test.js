import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { HkidsDocumentService, InMemoryRepository } from "../src/index.js";
import { MAX_WRONG_CODES } from "../src/agent/whatsapp-gateway.js";
import { loadWhatsAppCloudConfig } from "../src/integrations/whatsapp-cloud.js";
import { createRecoveryCodes, createTotpSecret, currentStep, hashRecoveryCode, totpCode } from "../src/security/two-factor.js";
import { buildAuthenticatedApi } from "../test-support/api-auth.js";

// CDC section 4: « le numéro WhatsApp ne doit jamais devenir l'unique preuve
// d'identité ». A document is validated on WhatsApp only with the code of the
// authenticator app of the direction's account linked to the number. Invented
// people and figures only.

const SECRET_APP = "test-secret";
const OWNER = "212661000001";
const OTHER_OWNER = "212661000002";
const NOW = new Date("2026-11-14T10:00:00.000Z");
const QUOTE = {
  documentType: "quote", documentNumber: "172", date: "14/11/2026", object: "Lit cabane", client: { name: "Client Exemple", address: "Marrakech" },
  items: [{ designation: "Lit cabane 90x190", unit: "U", quantity: 1, unitPriceHt: 2500, amountHt: 2500 }],
  totals: { totalHt: 2500, tva: 500, totalTtc: 3000 },
  payment: { method: "virement bancaire", termsRule: "hkids-60-20-20-2026" }
};

function signed(from, body, id) {
  const raw = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [{ changes: [{ field: "messages", value: { contacts: [{ wa_id: from, profile: { name: "" } }], messages: [{ from, id, timestamp: "1763114400", type: "text", text: { body } }] } }] }]
  });
  return { payload: raw, headers: { "content-type": "application/json", "x-hub-signature-256": `sha256=${createHmac("sha256", SECRET_APP).update(raw).digest("hex")}` } };
}

async function setUp(t, { owners = `06 61 00 00 01=hiba, 06 61 00 00 02`, role = "leader", status = "active", twoFactor = true } = {}) {
  let now = NOW;
  const clock = () => now;
  const outputDir = await mkdtemp(join(tmpdir(), "hkids-whatsapp-2fa-"));
  t.after(() => rm(outputDir, { recursive: true, force: true }));
  const repository = new InMemoryRepository();
  const secret = createTotpSecret();
  const recovery = createRecoveryCodes();
  await repository.upsertUser({ id: "hiba", name: "Hiba", role, status });
  await repository.setUserPassword("hiba", "hash");
  if (twoFactor) {
    await repository.updateTwoFactor("hiba", { secret, enabledAt: NOW.toISOString(), recoveryCodeHashes: recovery.map(hashRecoveryCode) });
  }
  const documents = new HkidsDocumentService({ repository, outputDir });
  const texts = [];
  const chats = [];
  const { app } = await buildAuthenticatedApi({
    repository,
    clock,
    documentService: documents,
    directorAgent: {
      isConfigured: () => true,
      chat: async (request) => {
        chats.push(request.message);
        // A new quote each time: 172, then 173…
        const quote = { ...QUOTE, documentNumber: String(171 + chats.length) };
        return { conversationId: "c1", reply: "Devis prêt.", messages: [], documents: [{ input: quote, preview: await documents.preview(quote), replaces: false }], agentRuns: [] };
      }
    },
    whatsAppConfig: loadWhatsAppCloudConfig({
      WHATSAPP_ACCESS_TOKEN: "test-access", WHATSAPP_PHONE_NUMBER_ID: "1234567890", WHATSAPP_VERIFY_TOKEN: "test-verify",
      WHATSAPP_APP_SECRET: SECRET_APP, WHATSAPP_OWNER_NUMBERS: owners
    }),
    whatsAppFetch: async (url, init = {}) => {
      if (!url.endsWith("/media")) {
        const body = JSON.parse(init.body);
        if (body.type !== "document") {
          texts.push(body.text.body);
        }
      }
      return { ok: true, status: 200, json: async () => ({ id: "media-1", messages: [{ id: `wamid.out.${texts.length}` }] }) };
    },
    whatsAppTranscriber: null
  });
  t.after(() => app.close());
  let count = 0;
  const post = async (body, from = OWNER) => {
    count += 1;
    assert.equal((await app.inject({ method: "POST", url: "/webhooks/whatsapp", ...signed(from, body, `wamid.in.${count}`) })).statusCode, 200);
    await app.whatsApp.idle();
    return texts.at(-1);
  };
  return {
    repository,
    documents,
    texts,
    chats,
    post,
    recovery,
    code: (offset = 0) => totpCode(secret, currentStep(now) + offset),
    advance: (ms) => {
      now = new Date(now.getTime() + ms);
    },
    issued: () => documents.readIssued("quote", "172")
  };
}

test("the numbers of the direction are read with the account each one is linked to", () => {
  const config = loadWhatsAppCloudConfig({ WHATSAPP_OWNER_NUMBERS: "06 61 00 00 01 = hiba ; +212 661-000002, pas-un-numero=x" });
  assert.deepEqual(config.ownerNumbers, [OWNER, OTHER_OWNER]);
  assert.deepEqual(config.ownerAccounts, { [OWNER]: "hiba" });
});

test("the right code validates once; the same code, an old one or a wrong one does not", async (t) => {
  const context = await setUp(t);
  await context.post("Fais le devis de Client Exemple");
  const code = context.code();
  assert.match(await context.post("valide 172 000000"), /^Code refusé/);
  assert.equal(await context.issued(), null);
  assert.match(await context.post(`valide 172 ${context.code(-3)}`), /^Code refusé/, "a code of 90 seconds ago is refused");
  assert.match(await context.post(`valide 172 ${code}`), /Devis n° 172 généré/);
  assert.ok(await context.issued());

  // The same code again, on a new document: refused, it was used.
  await context.post("Fais le devis de Client Exemple");
  assert.match(await context.post(`valide 173 ${code}`), /^Code refusé/);
  assert.equal(await context.documents.readIssued("quote", "173"), null);

  const audit = (await context.repository.listAuditEvents()).map((event) => event.type);
  assert.equal(audit.filter((type) => type === "whatsapp_code_accepted").length, 1);
  assert.equal(audit.filter((type) => type === "whatsapp_code_refused").length, 3);
});

test("the code is not kept in the inbox, nor given to the Director", async (t) => {
  const context = await setUp(t);
  await context.post("Fais le devis de Client Exemple");
  const code = context.code();
  await context.post(`valide 172 ${code}`);
  await context.post(`valide ${context.code(1)}`);
  const kept = JSON.stringify(await context.repository.listAuditEvents()) + JSON.stringify(context.chats);
  assert.ok(!kept.includes(code));
  assert.ok(context.chats.at(-1).includes("••••••"), "nothing waits any more: the Director gets the message without the code");
});

test("a recovery code is not accepted on WhatsApp", async (t) => {
  const context = await setUp(t);
  await context.post("Fais le devis de Client Exemple");
  assert.match(await context.post(`valide 172 ${context.recovery[0]}`), /^Les codes de secours ne servent qu'à se connecter au cockpit/);
  assert.equal(await context.issued(), null);
  assert.equal(context.chats.length, 1, "it is not given to the Director");
  assert.equal((await context.repository.getTwoFactor("hiba")).recoveryCodeHashes.length, 10, "and it is not used up");
});

test("five wrong codes stop the validations of the number for 15 minutes", async (t) => {
  const context = await setUp(t);
  await context.post("Fais le devis de Client Exemple");
  for (let attempt = 1; attempt < MAX_WRONG_CODES; attempt += 1) {
    assert.match(await context.post("valide 172 000000"), /^Code refusé \(/);
  }
  assert.match(await context.post("valide 172 000000"), /pour la cinquième fois/);
  assert.match(await context.post(`valide 172 ${context.code()}`), /^Trop de codes refusés/, "even the right code waits");
  context.advance(15 * 60 * 1000);
  assert.match(await context.post(`valide 172 ${context.code()}`), /Devis n° 172 généré/);
});

test("a number without an account, or an account that may not validate, validates nothing", async (t) => {
  const unlinked = await setUp(t);
  await unlinked.post("Fais le devis de Client Exemple", OTHER_OWNER);
  assert.match(await unlinked.post(`valide 172 ${unlinked.code()}`, OTHER_OWNER), /n'est relié à aucun compte de la direction/);
  assert.equal(await unlinked.issued(), null);

  const operator = await setUp(t, { role: "operator" });
  await operator.post("Fais le devis de Client Exemple");
  assert.match(await operator.post(`valide 172 ${operator.code()}`), /n'est relié à aucun compte de la direction/);
  assert.equal(await operator.issued(), null);

  // A closed account gets nothing at all: the Director is not even asked.
  const closed = await setUp(t, { status: "disabled" });
  assert.match(await closed.post("Fais le devis de Client Exemple"), /relié à un compte qui n'est plus actif/);
  assert.match(await closed.post(`valide 172 ${closed.code()}`), /relié à un compte qui n'est plus actif/);
  assert.equal(closed.chats.length, 0);
  assert.equal(await closed.issued(), null);
});

test("without the two-step sign-in on the account, the cockpit is the way", async (t) => {
  const context = await setUp(t, { twoFactor: false });
  await context.post("Fais le devis de Client Exemple");
  assert.match(await context.post(`valide 172 ${context.code()}`), /La double authentification n'est pas activée/);
  assert.equal(await context.issued(), null);
});

test("« annule » needs no code: it only drops what waits", async (t) => {
  const context = await setUp(t);
  await context.post("Fais le devis de Client Exemple");
  assert.match(await context.post("annule"), /^Abandonné : Devis n° 172/);
});
