import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { HkidsDocumentService, InMemoryRepository } from "../src/index.js";
import { SECOND_FACTOR_TOOLS } from "../src/agent/director-agent.js";
import { actionCode, withoutCode } from "../src/agent/whatsapp-gateway.js";
import { loadWhatsAppCloudConfig } from "../src/integrations/whatsapp-cloud.js";
import { createTotpSecret, currentStep, totpCode } from "../src/security/two-factor.js";
import { buildAuthenticatedApi } from "../test-support/api-auth.js";

// CDC section 4: on WhatsApp the person is identified with their rights, and
// the number is never the only proof of identity for a sensitive operation.
// The Director works within the rights of the account linked to the number,
// and what engages the company's money, people or contracts runs only in a
// message that ends with the code of that account's authenticator app. The
// real Director here, with a model that calls the tool it is told to. Invented
// people and figures only.

const SECRET_APP = "test-secret";
const LINKED = "212661000001";
const UNLINKED = "212661000002";
const NOW = new Date("2026-12-10T10:00:00.000Z");
const DIRECTOR = "Tu es le Director IA";
const FINANCE = "Tu es l'agent Administration / Finance.";

function signed(from, body, id) {
  const raw = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [{ changes: [{ field: "messages", value: { contacts: [{ wa_id: from, profile: { name: "" } }], messages: [{ from, id, timestamp: "1765360800", type: "text", text: { body } }] } }] }]
  });
  return { payload: raw, headers: { "content-type": "application/json", "x-hub-signature-256": `sha256=${createHmac("sha256", SECRET_APP).update(raw).digest("hex")}` } };
}

async function setUp(t, { role = "leader", status = "active", companyRole = null } = {}) {
  let now = NOW;
  const clock = () => now;
  const outputDir = await mkdtemp(join(tmpdir(), "whatsapp-rights-"));
  t.after(() => rm(outputDir, { recursive: true, force: true }));
  const repository = new InMemoryRepository();
  const secret = createTotpSecret();
  await repository.upsertUser({ id: "sara", name: "Sara", role, status, metadata: companyRole ? { companyRole } : {} });
  await repository.setUserPassword("sara", "hash");
  await repository.updateTwoFactor("sara", { secret, enabledAt: NOW.toISOString(), recoveryCodeHashes: [] });
  const texts = [];
  // What the model is told to call at its next turn, and what it was given.
  const script = [];
  const seen = [];
  const api = await buildAuthenticatedApi({
    repository,
    clock,
    documentService: new HkidsDocumentService({ repository, outputDir }),
    agentClient: { responses: { create: async (payload) => {
      seen.push(JSON.parse(JSON.stringify(payload.input)));
      const outputs = payload.input.filter((item) => item.type === "function_call_output");
      // The next call told to whoever is asked now (the Director, or the
      // agent it gave a mission to), unless it already made it.
      const next = script.find((entry) => payload.instructions.includes(entry.who));
      if (next && !outputs.some((item) => item.call_id === next.call.call_id)) {
        return { output: [next.call] };
      }
      if (next) {
        script.splice(script.indexOf(next), 1);
      }
      return { output_text: outputs.length > 0 ? outputs.at(-1).output : "Rien à faire.", output: [] };
    } } },
    whatsAppConfig: loadWhatsAppCloudConfig({
      WHATSAPP_ACCESS_TOKEN: "test-access", WHATSAPP_PHONE_NUMBER_ID: "1234567890", WHATSAPP_VERIFY_TOKEN: "test-verify",
      WHATSAPP_APP_SECRET: SECRET_APP, WHATSAPP_OWNER_NUMBERS: "06 61 00 00 01=sara, 06 61 00 00 02"
    }),
    whatsAppFetch: async (url, init = {}) => {
      const body = JSON.parse(init.body);
      if (body.type === "text") {
        texts.push(body.text.body);
      }
      return { ok: true, status: 200, json: async () => ({ messages: [{ id: `wamid.out.${texts.length}` }] }) };
    },
    whatsAppTranscriber: null
  });
  t.after(() => api.app.close());
  let count = 0;
  let calls = 0;
  return {
    api,
    seen,
    // The model will call this tool when the next message comes.
    willCall: (name, args, who = DIRECTOR) => {
      calls += 1;
      script.push({ who, call: { type: "function_call", name, call_id: `call-${calls}-${name}`, arguments: JSON.stringify(args) } });
    },
    async post(body, from = LINKED) {
      count += 1;
      const before = texts.length;
      assert.equal((await api.app.inject({ method: "POST", url: "/webhooks/whatsapp", ...signed(from, body, `wamid.in.${count}`) })).statusCode, 200);
      await api.app.whatsApp.idle();
      return texts.slice(before).join("\n");
    },
    code: () => totpCode(secret, currentStep(now)),
    advance: (ms) => {
      now = new Date(now.getTime() + ms);
    },
    async cashEntry() {
      const made = await api.inject({ method: "POST", url: "/api/cash", payload: { kind: "sortie", amount: 300, category: "transport", label: "Livraison exemple", method: "espèces", party: "Transporteur Exemple" } });
      assert.equal(made.statusCode, 201, made.body);
      return made.json().entry.number;
    },
    cashFloor: async () => (await api.inject({ method: "GET", url: "/api/budgets" })).json(),
    async cancelled(number) {
      const entry = (await api.inject({ method: "GET", url: "/api/cash" })).json().day.entries.find((candidate) => candidate.number === number);
      assert.ok(entry, "the entry is in the day's book");
      return Boolean(entry.cancelled);
    }
  };
}

test("a code is read only at the end of a message, after the word", () => {
  assert.equal(actionCode("Annule le mouvement 12, il est en double. Code 482913"), "482913");
  assert.equal(actionCode("annule le mouvement 12 code: 482913."), "482913");
  assert.equal(actionCode("Budget transport 150000 par mois"), null, "an amount is not a code");
  assert.equal(actionCode("Le code 482913 est celui de la porte, rappelle le client"), null, "not in the middle");
  assert.equal(actionCode("code 4829"), null);
  assert.equal(withoutCode("Annule le mouvement 12. Code 482913"), "Annule le mouvement 12. Code ••••••");
  assert.ok(SECOND_FACTOR_TOOLS.includes("annuler_mouvement_caisse") && SECOND_FACTOR_TOOLS.includes("fixer_budget") && SECOND_FACTOR_TOOLS.includes("decider_conge"));
});

test("on the number alone the Director sets no budget; with the code of the linked account it does", async (t) => {
  const context = await setUp(t);
  const floor = { type: "tresorerie_minimale", cible: "", montant: "20000" };
  const before = JSON.stringify(await context.cashFloor());

  context.willCall("fixer_budget", floor);
  const refused = await context.post("Garde toujours 20 000 DH en caisse");
  assert.match(refused, /renvoyez votre demande en la terminant par « code »/);
  assert.match(refused, /Rien n'a été fait./);
  assert.equal(JSON.stringify(await context.cashFloor()), before, "nothing was done");

  context.willCall("fixer_budget", floor);
  const code = context.code();
  const done = await context.post(`Garde toujours 20 000 DH en caisse. Code ${code}`);
  assert.doesNotMatch(done, /renvoyez votre demande/, done);
  assert.match(JSON.stringify(await context.cashFloor()), /20000/);
  assert.equal(JSON.stringify(context.seen).includes(code), false, "the code is never given to the model");

  // The same code a second time is refused before the model is called.
  const asked = context.seen.length;
  assert.match(await context.post(`Garde 30 000 DH en caisse. Code ${code}`), /Code refusé/);
  assert.equal(context.seen.length, asked);
});

test("an agent the Director gives a mission to is held to the same code", async (t) => {
  const context = await setUp(t);
  const number = await context.cashEntry();
  const mission = { agent: "finance", mission: `Annuler le mouvement de caisse ${number}, saisi en double.` };
  const cancel = { numero: number, raison: "en double" };

  context.willCall("deleguer_a_un_agent", mission);
  context.willCall("annuler_mouvement_caisse", cancel, FINANCE);
  assert.match(await context.post(`Annule le mouvement de caisse ${number}, il est en double`), /renvoyez votre demande en la terminant par « code »/);
  assert.equal(await context.cancelled(number), false, "nothing was done");

  context.willCall("deleguer_a_un_agent", mission);
  context.willCall("annuler_mouvement_caisse", cancel, FINANCE);
  await context.post(`Annule le mouvement de caisse ${number}, il est en double. Code ${context.code()}`);
  assert.equal(await context.cancelled(number), true);
});

test("a wrong code stops the message, and a number linked to no account cannot give one", async (t) => {
  const context = await setUp(t);
  const number = await context.cashEntry();
  assert.match(await context.post(`Annule le mouvement ${number}. Code 000000`), /Code refusé .*Rien n'a été fait\./);
  assert.equal(context.seen.length, 0, "the model is not called");

  const floor = { type: "tresorerie_minimale", cible: "", montant: "20000" };
  context.willCall("fixer_budget", floor);
  assert.match(await context.post("Garde toujours 20 000 DH en caisse", UNLINKED), /renvoyez votre demande en la terminant par « code »/);
  assert.match(await context.post(`Garde toujours 20 000 DH en caisse. Code ${context.code()}`, UNLINKED), /n'est relié à aucun compte de la direction/);
  assert.doesNotMatch(JSON.stringify(await context.cashFloor()), /20000/);
});

test("the Director on WhatsApp reads what the person's role opens, no more", async (t) => {
  const sales = await setUp(t, { role: "operator", companyRole: "sales" });
  await sales.cashEntry();
  sales.willCall("bilan_caisse", { date: "", mois: "" });
  await sales.post("Combien reste-t-il en caisse ?");
  const output = sales.seen.at(-1).find((item) => item.type === "function_call_output");
  assert.match(output.output, /Le rôle de la personne qui demande ne donne pas accès/);
  assert.doesNotMatch(output.output, /Livraison exemple/);

  // The direction itself reads the cash book.
  const direction = await setUp(t);
  await direction.cashEntry();
  direction.willCall("bilan_caisse", { date: "", mois: "" });
  await direction.post("Combien reste-t-il en caisse ?");
  const read = direction.seen.at(-1).find((item) => item.type === "function_call_output").output;
  assert.doesNotMatch(read, /Le rôle de la personne/);
  assert.match(read, /Livraison exemple/, read.slice(0, 300));
});

test("a number linked to a closed account gets nothing", async (t) => {
  const context = await setUp(t, { status: "disabled" });
  assert.match(await context.post("Quel est le chiffre du mois ?"), /relié à un compte qui n'est plus actif/);
  assert.equal(context.seen.length, 0, "the model is not called");
});
