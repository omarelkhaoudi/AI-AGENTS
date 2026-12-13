import assert from "node:assert/strict";
import test from "node:test";
import { HkidsDocumentService, InMemoryRepository } from "../src/index.js";
import { createAiUsage, createAiUsageFromEnv, createMemoryAiUsageBook } from "../src/agent/ai-usage.js";
import { createDirectorAgent } from "../src/agent/director-agent.js";
import { DEFAULT_TRANSCRIBE_MODEL, createOpenAiTranscriber } from "../src/agent/transcriber.js";
import { buildAuthenticatedApi } from "../test-support/api-auth.js";

// CDC sections 11 and 14: the cost of the AI is followed and controlled. Each
// call to the model is counted for its agent; the cost is an estimate from the
// public price of the model; a monthly budget alerts at 80 % and 100 %.

const clock = () => new Date("2026-11-16T10:00:00Z");
// 1 000 000 tokens read, 400 000 of them cached, 200 000 written, on gpt-5:
// 0,6 × 1,25 + 0,4 × 0,125 + 0,2 × 10 = 2,80 $.
const USAGE = Object.freeze({ input_tokens: 1_000_000, input_tokens_details: { cached_tokens: 400_000 }, output_tokens: 200_000 });

test("each call is counted for its agent and priced from the model's public price", async () => {
  const usage = createAiUsage({ clock, usdToMad: 10 });
  await usage.record({ agent: "director", model: "gpt-5", usage: USAGE });
  await usage.record({ agent: "commercial", model: "gpt-5-2025-08-07", usage: { input_tokens: 100_000, output_tokens: 10_000 } });
  await usage.record({ agent: "finance", model: "modele-inconnu", usage: { input_tokens: 5_000, output_tokens: 1_000 } });
  await usage.recordTranscription({ model: "gpt-4o-transcribe", usage: { type: "tokens", input_tokens: 10_000, input_token_details: { audio_tokens: 9_000 }, output_tokens: 1_000 } });
  await usage.record({ agent: "director", model: "gpt-5", usage: null });

  const month = await usage.summary();
  assert.equal(month.month, "2026-11");
  assert.equal(month.calls, 4, "a call with no usage reported is not counted");
  assert.deepEqual(month.byAgent.map((line) => [line.agent, line.calls, line.costUsd]), [["director", 1, 2.8], ["commercial", 1, 0.23], ["transcription", 1, 0.07], ["finance", 1, 0]]);
  assert.equal(month.costUsd, 3.09);
  assert.equal(month.costMad, 30.9, "in dirhams at the rate given");
  assert.equal(month.unpricedCalls, 1, "a model with no known price is counted, never priced by guess");
  assert.equal(month.projectedUsd, 5.79, "16 days elapsed of 30");
  assert.equal(month.budget, null);
  assert.equal((await usage.summary({ month: "2026-10" })).calls, 0);
});

test("a monthly budget alerts at 80 % and at 100 %, each once, and stops the Director only when asked", async () => {
  const alerts = [];
  const usage = createAiUsageFromEnv({ env: { HKIDS_AI_BUDGET_USD: "7", HKIDS_AI_BUDGET_STOP: "on", HKIDS_AI_PRICES: '{"modele-maison":[1,1,1]}' }, clock, onAlert: (alert) => alerts.push(alert) });
  await usage.record({ agent: "director", model: "gpt-5", usage: USAGE });
  assert.equal(alerts.length, 0, "2,80 $ of 7 $");
  assert.equal(await usage.overBudget(), false);
  await usage.record({ agent: "director", model: "gpt-5", usage: USAGE });
  assert.deepEqual(alerts.map((alert) => alert.level), [80], "5,60 $ of 7 $");
  assert.match(alerts[0].text, /utilisé à 80 % : 56 DH sur 70 DH/, "in dirhams, at the indicative 10 DH when no rate is set");
  await usage.record({ agent: "director", model: "modele-maison", usage: { input_tokens: 2_000_000, output_tokens: 0 } });
  assert.deepEqual(alerts.map((alert) => alert.level), [80, 100], "a price given in .env is used");
  assert.match(alerts[1].text, /Crédit IA du mois atteint : 76 DH utilisés sur 70 DH.*Le Director s'arrête.*ajoute un pack/);
  await usage.record({ agent: "director", model: "gpt-5", usage: USAGE });
  assert.equal(alerts.length, 2, "each level is told once a month");
  assert.equal(await usage.overBudget(), true);
  const budget = (await usage.summary()).budget;
  assert.deepEqual([budget.usd, budget.mad, budget.usedPercent, budget.remainingUsd, budget.reached, budget.stops], [7, 70, 149, 0, true, true]);
  assert.deepEqual(budget.pack, { usd: 7, mad: 70 }, "a pack is offered: the offer's credit again");

  const lenient = createAiUsage({ clock, budgetUsd: 1 });
  await lenient.record({ agent: "director", model: "gpt-5", usage: USAGE });
  assert.equal(await lenient.overBudget(), false, "without HKIDS_AI_BUDGET_STOP the Director keeps answering");
});

test("the Director and its agents are counted, answer what the AI cost, and stop at the budget when asked", async (t) => {
  const usage = createAiUsage({ clock, budgetUsd: 5, stopAtBudget: true });
  const calls = [];
  const scripts = {
    "Tu es le Director IA": [
      { usage: USAGE, output: [{ type: "function_call", name: "deleguer_a_un_agent", call_id: "d1", arguments: JSON.stringify({ agent: "commercial", mission: "Où en sont les devis ?" }) }] },
      { usage: { input_tokens: 2_000, output_tokens: 500 }, output: [{ type: "function_call", name: "couts_ia", call_id: "c1", arguments: JSON.stringify({ mois: "" }) }] },
      { usage: USAGE, output_text: "L'IA a coûté environ 3 $ ce mois.", output: [] }
    ],
    "Tu es l'agent Commercial": [{ usage: { input_tokens: 100_000, output_tokens: 10_000 }, output_text: "Aucun devis ouvert.", output: [] }]
  };
  const agent = createDirectorAgent({
    client: { responses: { create: async (payload) => {
      calls.push(JSON.parse(JSON.stringify(payload)));
      return scripts[Object.keys(scripts).find((key) => payload.instructions.includes(key))].shift();
    } } },
    documentService: new HkidsDocumentService({ repository: new InMemoryRepository() }),
    toolRegistry: { list: () => [] },
    executeTool: async () => ({ ok: true, donnees: null }),
    aiUsage: usage,
    clock
  });

  await agent.chat({ message: "Combien coûte l'IA ce mois ?" });
  const told = JSON.parse(calls.at(-1).input.filter((item) => item.type === "function_call_output").at(-1).output);
  assert.equal(told.ok, true);
  assert.deepEqual(told.byAgent.map((line) => line.agent), ["director", "commercial"], "the Commercial's own call is counted for it");
  // 100 000 tokens read and 10 000 written on the default model (gpt-6.2-sol): 0,1 × 2 + 0,01 × 10 = 0,30 $.
  assert.equal(told.byAgent[1].costUsd, 0.3);
  assert.match(told.note, /la facture OpenAI fait foi/);

  const month = await usage.summary();
  assert.equal(month.byAgent[0].calls, 3);
  assert.ok(month.budget.reached);
  await assert.rejects(agent.chat({ message: "Bonjour" }), (error) => error.code === "AGENT_BUDGET_REACHED" && /budget IA du mois est atteint/.test(error.message));
  assert.equal(calls.length, 4, "no call is made to the model once the budget is reached");

  const { inject, app } = await buildAuthenticatedApi({ repository: new InMemoryRepository(), aiUsage: usage, directorAgent: agent });
  t.after(() => app.close());
  const response = await inject({ method: "GET", url: "/api/ai-usage" });
  assert.equal(response.statusCode, 200);
  assert.equal(JSON.parse(response.body).costUsd, month.costUsd);
  const refused = await inject({ method: "POST", url: "/api/agent/chat", payload: { message: "Bonjour" } });
  assert.equal(refused.statusCode, 503);
  assert.equal(JSON.parse(refused.body).details.code, "AGENT_BUDGET_REACHED");
});

test("the model that replaced gpt-5 has its public price, so its calls count against the budget", async () => {
  const usage = createAiUsage({ clock, usdToMad: 10 });
  // The same tokens on gpt-6.2-sol: 0,6 × 2 + 0,4 × 0,1 + 0,2 × 10 = 3,24 $.
  await usage.record({ agent: "director", model: "gpt-6.2-sol", usage: USAGE });
  // A dated version of it is priced as the model it is a version of.
  await usage.record({ agent: "commercial", model: "gpt-6.2-sol-2026-06-11", usage: USAGE });
  // The small ones: 0,6 × 1 + 0,4 × 0,05 + 0,2 × 5 = 1,62 $ ; 0,6 × 0,1 + 0,4 × 0,01 + 0,2 × 0,5 = 0,164 $.
  await usage.record({ agent: "finance", model: "gpt-6.1-terra", usage: USAGE });
  await usage.record({ agent: "production", model: "gpt-6-luna", usage: USAGE });
  const month = await usage.summary();
  const costs = Object.fromEntries(month.byAgent.map((line) => [line.agent, line.costUsd]));
  assert.deepEqual(costs, { director: 3.24, commercial: 3.24, finance: 1.62, production: 0.16 });
});

test("the model that replaced gpt-4o-transcribe is priced by the minute, and the ones it replaced keep their price", async () => {
  const heard = async (model, usage) => {
    const book = createAiUsage({ clock });
    await book.recordTranscription({ model, usage });
    const month = await book.summary();
    return [month.byAgent[0].agent, month.calls, month.costUsd, month.unpricedCalls];
  };
  const fortyMinutes = { type: "duration", seconds: 2400 };
  // 40 minutes of voice notes heard by gpt-transcribe: 40 × 0,0045 = 0,18 $.
  assert.deepEqual(await heard("gpt-transcribe", fortyMinutes), ["transcription", 1, 0.18, 0]);
  // The models that stop on 26 February 2027 keep their price, for the months they heard.
  assert.deepEqual(await heard("gpt-4o-transcribe", fortyMinutes), ["transcription", 1, 0.24, 0]);
  assert.deepEqual(await heard("gpt-4o-mini-transcribe", fortyMinutes), ["transcription", 1, 0.12, 0]);
  assert.deepEqual(await heard("whisper-1", fortyMinutes), ["transcription", 1, 0.24, 0]);
  // OpenAI gives gpt-transcribe no price per token: a note told in tokens is
  // counted, never priced by guess.
  assert.deepEqual(await heard("gpt-transcribe", { type: "tokens", input_tokens: 10_000, input_token_details: { audio_tokens: 9_000 }, output_tokens: 1_000 }), ["transcription", 1, 0, 1]);

  // As the server wires it: what the default model heard goes to the month's cost.
  const usage = createAiUsage({ clock, usdToMad: 10 });
  const transcriber = createOpenAiTranscriber({
    apiKey: "test-key",
    clientFactory: async () => ({ audio: { transcriptions: { create: async () => ({ text: "Bghit devis dyal sarir.", usage: fortyMinutes }) } } }),
    onUsage: (note) => usage.recordTranscription(note)
  });
  assert.equal(DEFAULT_TRANSCRIBE_MODEL, "gpt-transcribe");
  assert.equal(await transcriber.transcribe({ bytes: Buffer.from("OggS"), mimeType: "audio/ogg" }), "Bghit devis dyal sarir.");
  const month = await usage.summary();
  assert.deepEqual([month.calls, month.costUsd, month.costMad, month.unpricedCalls], [1, 0.18, 1.8, 0]);
});
