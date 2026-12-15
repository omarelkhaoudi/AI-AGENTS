import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { InMemoryRepository } from "../src/index.js";
import { WELCOME_GREETING, createMemoryOnboardingBook, sectionsFor, welcomeConversation } from "../src/company/onboarding.js";
import { answerText, answered, conversationProgress, conversationQuestions, nextQuestion, openQuestions, openingLines, proposalFor } from "../src/frontend/welcome.js";
import { buildAuthenticatedApi } from "../test-support/api-auth.js";

// The start of a company as a conversation with Le Gérant, on the briefing
// (cahier des charges de refonte, section 6): which question comes, what a
// passed question becomes, how the conversation is taken up again, and what the
// cockpit serves for it. Invented company only.

const clock = () => new Date("2026-12-16T09:00:00Z");
const TEAM = { active: ["commercial", "finance", "hr", "administration"], allowed: ["commercial", "finance", "hr", "marketing", "administration"] };

// What /api/company/onboarding answers, built from the questionnaire itself.
async function viewOf(book) {
  const state = await book.state();
  return { sections: sectionsFor(state.sector), answers: state.answers, welcome: welcomeConversation(state, { team: TEAM, company: "Cabinet Exemple" }) };
}

test("the conversation asks one question at a time, in its own order, and stops when none is left", async () => {
  const book = createMemoryOnboardingBook({ clock, sector: "services" });
  let view = await viewOf(book);
  const questions = conversationQuestions(view);
  assert.equal(questions.length, view.sections.reduce((count, section) => count + section.questions.length, 0), "every question of the form, once");
  assert.equal(questions[0].key, "activite.description");
  assert.ok(questions[0].opens && !questions[1].opens, "the first of a rubric opens it");
  const keys = questions.map((entry) => entry.key);
  assert.ok(keys.indexOf("fonctionnement.difficultes") < keys.indexOf("agents.souhaites"), "what weighs on the company before the team he recommends");
  assert.ok(keys.indexOf("agents.souhaites") < keys.indexOf("vente.prix"), "its rules after");

  assert.equal(nextQuestion(view).key, "activite.description");
  assert.deepEqual(conversationProgress(view), { answered: 0, total: questions.length, percent: 0 });
  await book.answer({ "activite.description": "Conseil en organisation", "activite.offre": "na" });
  view = await viewOf(book);
  assert.equal(nextQuestion(view).key, "activite.clientele", "« non applicable » is an answer");
  assert.equal(conversationProgress(view).answered, 2);

  const everything = Object.fromEntries(questions.map((entry) => [entry.key, "na"]));
  await book.answer(everything);
  view = await viewOf(book);
  assert.equal(nextQuestion(view), null);
  assert.equal(conversationProgress(view).percent, 100);
});

test("a passed question is left open, and one taken back is asked again though answered", async () => {
  const book = createMemoryOnboardingBook({ clock, sector: "services" });
  await book.answer({ "activite.description": "Conseil en organisation" });
  const view = await viewOf(book);
  const passed = new Set(["activite.offre", "activite.clientele"]);
  assert.equal(nextQuestion(view, { passed }).key, "activite.zones", "passed questions are not asked again in this visit");
  assert.deepEqual(openQuestions(view, passed).map((entry) => entry.key), ["activite.offre", "activite.clientele"]);
  assert.deepEqual(view.answers["activite.offre"], undefined, "passing fills nothing in");
  assert.equal(nextQuestion(view, { passed, again: "activite.description" }).key, "activite.description");
  assert.deepEqual(openQuestions(view, new Set(["activite.description"])), [], "an answered question is no longer open");
  assert.equal(nextQuestion(view, { passed: new Set() }).key, "activite.offre", "seen again once the person asks for them");

  // A rubric the order does not name is asked last, never dropped.
  const partial = { ...view, welcome: { ...view.welcome, order: ["organisation"] } };
  assert.equal(conversationQuestions(partial)[0].key, "organisation.effectif");
  assert.equal(conversationQuestions(partial).length, conversationQuestions(view).length);
  assert.deepEqual(conversationQuestions(null), []);
});

test("he greets with the spec's words at the first visit, and more briefly a person who comes back", async () => {
  const book = createMemoryOnboardingBook({ clock, sector: "services" });
  let view = await viewOf(book);
  assert.equal(openingLines(view)[0], WELCOME_GREETING);
  assert.equal(openingLines(view).length, 2);
  assert.match(openingLines(view, { passed: new Set(["activite.description"]) })[0], /reprenons où nous en étions/, "a person who passed a question has been here");

  await book.answer({ "activite.description": "Conseil en organisation" });
  view = await viewOf(book);
  const total = conversationQuestions(view).length;
  assert.deepEqual(openingLines(view), [`Bonjour, reprenons où nous en étions : il reste ${total - 1} questions.`]);
  await book.answer(Object.fromEntries(conversationQuestions(view).map((entry) => [entry.key, "na"])));
  assert.deepEqual(openingLines(await viewOf(book)), ["Bonjour, heureux de vous retrouver."]);
});

test("an answer reads in the words of its choices, and his proposal lasts until the question is answered", async () => {
  const book = createMemoryOnboardingBook({ clock, sector: "services" });
  await book.answer({ "fonctionnement.difficultes": ["devis", "paiements"] });
  let view = await viewOf(book);
  const byKey = new Map(conversationQuestions(view).map((entry) => [entry.key, entry.question]));
  assert.equal(answerText(byKey.get("fonctionnement.difficultes"), ["devis", "paiements"]), "Répondre aux demandes et suivre les devis, Se faire payer à temps");
  assert.equal(answerText(byKey.get("organisation.effectif"), "6-20"), "6 à 20");
  assert.equal(answerText(byKey.get("activite.zones"), "Casablanca"), "Casablanca");
  assert.equal(answerText(byKey.get("activite.zones"), "na"), "Non applicable");
  assert.ok(answered("na") && answered(["fr"]) && answered("x") && !answered([]) && !answered("") && !answered(undefined));

  assert.deepEqual(proposalFor(view, "agents.souhaites"), ["commercial", "finance"]);
  assert.deepEqual(proposalFor(view, "agents.accord"), ["messages", "documents", "depenses", "publications"]);
  assert.equal(proposalFor(view, "activite.zones"), null, "he proposes nothing for a question of the company's own");
  await book.answer({ "agents.souhaites": ["finance"] });
  view = await viewOf(book);
  assert.equal(proposalFor(view, "agents.souhaites"), null, "the direction's answer stands");
});

test("the cockpit serves the conversation: its place on the briefing, its module, the questionnaire's own route", async (t) => {
  const { app, inject } = await buildAuthenticatedApi({ repository: new InMemoryRepository() });
  t.after(() => app.close());

  const page = (await inject({ method: "GET", url: "/" })).body;
  for (const id of ["welcome", "welcome-thread", "welcome-form", "welcome-later", "welcome-count", "welcome-bar", "onboarding-banner", "onboarding-panel"]) {
    assert.match(page, new RegExp(`id="${id}"`), `#${id}: the conversation beside the banner and the form, both kept`);
  }
  assert.match(page, /<section id="welcome"[^>]* hidden>/, "hidden until the cockpit knows the start is not validated");

  const module = await app.inject({ method: "GET", url: "/app/welcome.js" });
  assert.equal(module.statusCode, 200);
  assert.match(module.headers["content-type"], /javascript/);

  const script = (await inject({ method: "GET", url: "/app/app.js" })).body;
  assert.match(script, /from "\.\/welcome\.js"/);
  assert.match(script, /companyRequest\("PUT", "\/api\/company\/onboarding", \{ answers: \{ \[entry\.key\]: value \} \}\)/, "each answer is saved at once, by the questionnaire's own route");
  assert.match(script, /rien n'est enregistré avant votre validation/, "what he proposes is said to be a proposal");
  const source = await readFile(new URL("../src/frontend/welcome.js", import.meta.url), "utf8");
  assert.doesNotMatch(source, /fetch\(|document\.|https?:\/\//, "the module decides, it neither draws nor calls");
});
