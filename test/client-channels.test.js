import assert from "node:assert/strict";
import test from "node:test";
import { createClientFollowUps, followUpCandidates } from "../src/agent/client-follow-ups.js";
import { clientExchanges } from "../src/agent/client-exchanges.js";

// The coordination of the channels (cahier des charges WhatsApp, P2): a client
// who answered on one channel is not followed up on another, the follow-up
// goes where they last wrote, and the sheet shows every channel together.
// Invented people and documents.
const PHONE = "212661000099";
const TODAY = new Date("2026-12-21T10:00:00Z");
const quote = { number: "25", date: "2026-12-02", client: "Mme Test", object: "Meuble", totalTtc: 3000, status: "ouvert", lastContact: "2026-12-02" };
const sheet = { number: 7, name: "Mme Test", phone: PHONE, email: "mme.test@example.com", prospect: "P-004" };

test("a client who answered by e-mail or on the networks is not followed up on WhatsApp, and the follow-up goes where they last wrote", async () => {
  const book = createClientFollowUps({ clock: () => TODAY });
  await book.set("relance_devis", { active: true });
  const candidate = async (extra = {}) => followUpCandidates({ state: await book.state(), pipeline: [quote], sheets: [sheet], today: TODAY, company: "Atelier Test", ...extra })[0];

  const silent = await candidate();
  assert.deepEqual([silent.status, silent.channel, silent.wroteOn], ["a_relancer", "whatsapp", null]);
  const byEmail = await candidate({ heardEmail: { "mme.test@example.com": "2026-12-19" } });
  assert.deepEqual([byEmail.status, byEmail.wroteOn], ["plus_tard", "email"], "an e-mail two days ago is an answer");
  const onNetworks = await candidate({ heardSocial: { "P-004": "2026-12-20" } });
  assert.deepEqual([onNetworks.status, onNetworks.wroteOn], ["plus_tard", "reseaux"]);
  const longAgo = await candidate({ heard: { [PHONE]: "2026-12-03" }, heardEmail: { "mme.test@example.com": "2026-12-05" } });
  assert.deepEqual([longAgo.status, longAgo.wroteOn, longAgo.channel], ["a_relancer", "email", "email"], "she last wrote by e-mail: followed up by e-mail");
});

test("a client's sheet shows every channel newest first, what waits for them, and hides a channel the person may not read", () => {
  const input = {
    client: { ...sheet, reference: "C-007" },
    whatsapp: [
      { direction: "in", number: PHONE, text: "Bonjour, le devis ?", at: "2026-12-10T09:00:00Z" },
      { direction: "out", number: PHONE, text: "Le voici.", status: "delivered", at: "2026-12-10T09:05:00Z" },
      { direction: "in", number: "212600000000", text: "Autre client", at: "2026-12-11T09:00:00Z" }
    ],
    received: [{ from: { address: "MME.TEST@example.com" }, subject: "Re: Devis n° 25", text: "Je confirme.", receivedAt: "2026-12-12T08:00:00Z" }],
    sent: [{ to: "mme.test@example.com", subject: "Devis n° 25", text: "Ci-joint.", status: "envoye", at: "2026-12-11T08:00:00Z" }],
    socialItems: [{ id: "s1", prospect: "P-004", platform: "instagram", text: "Vous livrez ?", at: "2026-12-09T08:00:00Z" }],
    socialReplies: [{ itemId: "s1", platform: "instagram", text: "Oui.", status: "envoyee", decidedAt: "2026-12-09T09:00:00Z" }],
    drafts: [{ number: 3, channel: "email", email: "mme.test@example.com", recipient: "Mme Test", kind: "relance_devis", subject: "Devis n° 25", message: "Relance", status: "a_valider" }]
  };
  const all = clientExchanges(input);
  assert.deepEqual(all.exchanges.map((line) => `${line.channel}:${line.direction}`), ["email:in", "email:out", "whatsapp:out", "whatsapp:in", "reseaux:out", "reseaux:in"]);
  assert.deepEqual([all.lastChannel, all.lastHeard, all.waiting.length, all.hidden.length], ["email", "2026-12-12T08:00:00Z", 1, 0]);

  const salesOnly = clientExchanges({ ...input, can: (channel) => channel !== "reseaux" && channel !== "whatsapp" });
  assert.deepEqual([...new Set(salesOnly.exchanges.map((line) => line.channel))], ["email"]);
  assert.deepEqual(salesOnly.hidden, ["whatsapp", "reseaux"]);
});

test("the server answers a client's exchanges on every channel, with where they last wrote", async (t) => {
  const { buildAuthenticatedApi } = await import("../test-support/api-auth.js");
  const { InMemoryRepository } = await import("../src/index.js");
  const { app, inject } = await buildAuthenticatedApi({ repository: new InMemoryRepository(), directorAgent: { isConfigured: () => false, chat: async () => ({}) }, whatsAppTranscriber: null });
  t.after(() => app.close());
  const created = await inject({ method: "POST", url: "/api/clients", payload: { name: "Mme Test", phone: "0661000099", email: "mme.test@example.com" } });
  assert.equal(created.statusCode, 201, created.body);
  const reference = JSON.parse(created.body).client.reference;
  const answer = await inject({ method: "GET", url: `/api/clients/${reference}/exchanges` });
  assert.equal(answer.statusCode, 200, answer.body);
  const body = JSON.parse(answer.body);
  assert.deepEqual([body.reference, body.exchanges, body.lastChannel, body.waiting], [reference, [], null, []]);
  assert.equal((await inject({ method: "GET", url: "/api/clients/C-999/exchanges" })).statusCode, 404);
});
