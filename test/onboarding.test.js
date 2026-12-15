import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { HkidsDocumentService, InMemoryRepository } from "../src/index.js";
import { brandPayload, setAgentBrief } from "../src/company/company-profile.js";
import { ONBOARDING_STEPS, WELCOME_GREETING, WELCOME_ORDER, agentBrief, createFileOnboardingBook, createMemoryOnboardingBook, onboardingProgress, sectionsFor, sectorOf, welcomeConversation, welcomeRecommendation } from "../src/company/onboarding.js";
import { buildAuthenticatedApi } from "../test-support/api-auth.js";

// The start of a company in its cockpit (cahier des charges plateforme,
// sections 3 and 4): a questionnaire saved as it is answered, « non
// applicable » allowed, questions of its sector, the steps done and what is
// missing, and its answers told to its agents. Invented company only.
//
// The same questionnaire is asked by Le Gérant as a conversation (cahier des
// charges de refonte, section 6): his first words, a question in his own words
// for each, three more of how the company works today, and the team he
// recommends from what it said — a proposal, never an answer given for it.

const clock = () => new Date("2026-12-06T10:00:00Z");

async function tempDir(t) {
  const dir = await mkdtemp(join(tmpdir(), "onboarding-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

const REQUIRED = {
  "activite.description": "Pose de menuiseries aluminium pour particuliers et bureaux.",
  "activite.offre": "Fenêtres\nPortes-fenêtres",
  "organisation.effectif": "6-20",
  "langues.echanges": ["fr", "ar"],
  "vente.prix": "ttc",
  "vente.validite_devis": "30 jours",
  "agents.souhaites": ["commercial", "finance"]
};

test("the questions follow the company's sector, the common base for all", () => {
  const ids = (sector) => sectionsFor(sector).flatMap((section) => section.questions.map((question) => `${section.id}.${question.id}`));
  assert.ok(ids("fabrication").includes("production.etapes") && ids("fabrication").includes("production.machines"));
  assert.ok(!ids("services").includes("production.etapes") && ids("services").includes("production.deroulement"));
  assert.ok(ids("negoce").includes("production.stock"));
  for (const sector of ["fabrication", "services", "negoce"]) {
    assert.ok(ids(sector).includes("activite.description") && ids(sector).includes("vente.prix"), `${sector}: the common base`);
  }
  assert.equal(sectorOf({ template: "fabricant" }), "fabrication");
  assert.equal(sectorOf({ template: "commerce" }), "negoce");
  assert.equal(sectorOf({ template: "" }), "services");
  assert.equal(sectorOf({ pilot: true }), "fabrication");
});

test("answers are saved as they come, « non applicable » counts, and nothing is filled in", async (t) => {
  const path = join(await tempDir(t), "demarrage.json");
  const book = createFileOnboardingBook({ path, clock, sector: "services" });
  const empty = onboardingProgress(await book.state(), { missingForIssue: ["ICE"] });
  assert.equal(empty.steps.find((step) => step.id === "entreprise").done, true);
  assert.equal(empty.steps.find((step) => step.id === "questionnaire").done, false);
  assert.ok(empty.unanswered.length >= 6, "every required question listed");
  assert.deepEqual(empty.sheetMissing, ["ICE"]);
  assert.equal(empty.canComplete, false);
  assert.deepEqual((await book.state()).answers, {}, "no answer made up");

  await book.answer({ "activite.description": "  Conseil en organisation  ", "activite.zones": "na" }, { by: "sara" });
  const again = await createFileOnboardingBook({ path, clock, sector: "services" }).state();
  assert.equal(again.answers["activite.description"], "Conseil en organisation", "kept in its file, to come back to later");
  assert.equal(again.answers["activite.zones"], "na");
  assert.equal(again.updatedBy, "sara");
  await book.answer({ "activite.description": "" });
  assert.equal((await book.state()).answers["activite.description"], undefined, "an empty answer is taken back");

  await assert.rejects(book.answer({ "organisation.effectif": "beaucoup" }), { code: "ONBOARDING_CHOICE_INVALID" });
  await assert.rejects(book.answer({ "production.etapes": "x" }), { code: "ONBOARDING_QUESTION_UNKNOWN" }, "a workshop question is not a services company's");
  await assert.rejects(book.answer({ "activite.description": "x".repeat(601) }), { code: "ONBOARDING_ANSWER_TOO_LONG" });
  await assert.rejects(book.markStep("questionnaire", true), { code: "ONBOARDING_STEP_NOT_MANUAL" });
});

test("the start is validated once its required steps are done, the others may follow", async () => {
  const book = createMemoryOnboardingBook({ clock, sector: "services" });
  await book.answer({ ...REQUIRED, "agents.souhaites": "na" });
  let progress = onboardingProgress(await book.state(), { missingForIssue: [], hasPlans: false });
  assert.equal(progress.steps.find((step) => step.id === "questionnaire").done, true);
  assert.equal(progress.steps.find((step) => step.id === "regles").done, false);
  await assert.rejects(book.complete(progress), { code: "ONBOARDING_INCOMPLETE" });

  progress = onboardingProgress(await book.state(), { missingForIssue: [], hasPlans: true });
  assert.equal(progress.canComplete, true);
  assert.equal(progress.steps.find((step) => step.id === "collaborateurs").done, false, "a step to come after the opening");
  await book.markStep("apercu", true, { by: "sara" });
  assert.equal(onboardingProgress(await book.state(), { hasPlans: true }).steps.find((step) => step.id === "apercu").done, true);
  await book.complete(progress, { by: "sara" });
  assert.equal((await book.state()).completedAt, clock().toISOString());
  assert.equal(ONBOARDING_STEPS.length, 8);
});

test("what the company answered is told to its agents, the « non applicable » left out", async (t) => {
  const book = createMemoryOnboardingBook({ clock, sector: "services" });
  assert.equal(agentBrief(await book.state()), "", "nothing answered, nothing told");
  await book.answer({ ...REQUIRED, "activite.zones": "na", "langues.ton": "cordial" });
  const brief = agentBrief(await book.state());
  assert.match(brief, /Pose de menuiseries aluminium/);
  assert.match(brief, /Français, Arabe/);
  assert.match(brief, /Cordial, vouvoiement/);
  assert.match(brief, /Fenêtres ; Portes-fenêtres/);
  assert.doesNotMatch(brief, /Zones desservies/);

  t.after(() => setAgentBrief(""));
  setAgentBrief(brief);
  const sent = brandPayload({ instructions: "Tu es Le Gérant.", tools: [] });
  assert.ok(sent.instructions.startsWith("Tu es Le Gérant."));
  assert.ok(sent.instructions.endsWith(brief), "told after the agent's own instructions");
  setAgentBrief("");
  assert.equal(brandPayload({ instructions: "Tu es Le Gérant." }).instructions, "Tu es Le Gérant.", "nothing added while nothing is answered");
});

test("the direction answers and validates in the cockpit; another role reads only", async (t) => {
  const repository = new InMemoryRepository();
  const documentService = new HkidsDocumentService({ repository, outputDir: await tempDir(t) });
  const onboardingBook = createMemoryOnboardingBook({ clock, sector: "fabrication" });
  const { app, inject } = await buildAuthenticatedApi({ repository, documentService, onboardingBook, clock });
  t.after(() => app.close());
  const operator = await buildAuthenticatedApi({ repository, documentService, onboardingBook, clock, role: "operator", userId: "operateur" });
  t.after(() => operator.app.close());
  t.after(() => setAgentBrief(""));

  const read = JSON.parse((await inject({ method: "GET", url: "/api/company/onboarding" })).body);
  assert.equal(read.canDecide, true);
  assert.equal(read.progress.sector, "fabrication");
  assert.ok(read.sections.some((section) => section.questions.some((question) => question.id === "etapes")));
  assert.equal(read.progress.steps.find((step) => step.id === "regles").done, true, "the pilot has its plans");

  assert.equal((await operator.inject({ method: "PUT", url: "/api/company/onboarding", payload: { answers: REQUIRED } })).statusCode, 403);
  assert.equal(JSON.parse((await operator.inject({ method: "GET", url: "/api/company/onboarding" })).body).canDecide, false);

  const refused = await inject({ method: "PUT", url: "/api/company/onboarding", payload: { answers: { "vente.prix": "gratuit" } } });
  assert.equal(refused.statusCode, 400);
  assert.equal(JSON.parse(refused.body).details.field, "vente.prix");

  const early = await inject({ method: "POST", url: "/api/company/onboarding/complete" });
  assert.equal(early.statusCode, 400);
  assert.match(JSON.parse(early.body).error, /Questionnaire de présentation/);

  const saved = JSON.parse((await inject({ method: "PUT", url: "/api/company/onboarding", payload: { answers: REQUIRED } })).body);
  assert.equal(saved.progress.steps.find((step) => step.id === "questionnaire").done, true);
  const marked = JSON.parse((await inject({ method: "PUT", url: "/api/company/onboarding/steps/collaborateurs", payload: { done: true } })).body);
  assert.equal(marked.progress.steps.find((step) => step.id === "collaborateurs").done, true);
  const done = JSON.parse((await inject({ method: "POST", url: "/api/company/onboarding/complete" })).body);
  assert.equal(done.progress.completedAt, clock().toISOString());
  const events = await repository.listAuditEvents?.({}) ?? [];
  if (events.length) {
    assert.ok(events.some((event) => event.type === "company_onboarding_completed"));
  }
});

test("Le Gérant asks every question in his own words, and three more of how the company works today", async () => {
  assert.equal(WELCOME_GREETING, "Bonjour, je suis votre Gérant. Je vais vous accompagner dans l'organisation et le développement de votre entreprise. Faisons connaissance.", "the redesign spec's sentence, word for word");
  for (const sector of ["fabrication", "services", "negoce"]) {
    const sections = sectionsFor(sector);
    for (const section of sections) {
      for (const question of section.questions) {
        assert.match(question.ask, /^[A-ZÀ-Ý].+ \?$/, `${sector} ${section.id}.${question.id}: asked as a question`);
        assert.ok(question.label && !question.label.endsWith("?"), "the form keeps its own label");
      }
    }
    const added = sections.find((section) => section.id === "fonctionnement");
    assert.deepEqual(added.questions.map((question) => question.id), ["difficultes", "methodes", "outils"], `${sector}: difficulties, methods and tools`);
    assert.ok(added.questions.every((question) => !question.required), "none is required: a start validated before them stays validated");

    const state = await createMemoryOnboardingBook({ clock, sector }).state();
    const welcome = welcomeConversation(state, { company: "Cabinet Exemple" });
    assert.deepEqual([...welcome.order].sort(), sections.map((section) => section.id).sort(), `${sector}: every rubric is in the conversation, once`);
    assert.equal(welcome.greeting[0], WELCOME_GREETING);
    assert.match(welcome.greeting[1], /Votre espace Cabinet Exemple est prêt/);
    assert.match(welcome.greeting[1], /vous pouvez en passer une, vous arrêter et reprendre plus tard/);
  }
  assert.deepEqual(WELCOME_ORDER.slice(0, 5), ["activite", "organisation", "fonctionnement", "objectifs", "agents"], "who the company is and where it goes, then the team he recommends; its rules after");
  assert.match(welcomeConversation({ sector: "services", answers: {} }).greeting[1], /^Votre espace est prêt/, "no name, no blank in the sentence");
});

test("his recommendation follows what the company said, within its own team, and answers nothing for it", async (t) => {
  t.after(() => setAgentBrief(""));
  const book = createMemoryOnboardingBook({ clock, sector: "services" });
  // A services company: no Production in its team, Marketing open but not switched on.
  const team = { active: ["commercial", "finance", "hr", "administration"], allowed: ["commercial", "finance", "hr", "marketing", "administration"] };

  let advice = welcomeRecommendation(await book.state(), { team });
  assert.equal(advice.basis, "team", "nothing said: the agents its team already counts");
  assert.deepEqual(advice.agents.map((agent) => agent.id), ["commercial", "finance", "rh", "administration"]);
  assert.ok(advice.agents.every((agent) => agent.reasons.length === 0 && agent.status === "active"));
  const unknown = welcomeRecommendation(await book.state());
  assert.equal(unknown.basis, "none", "no team known, nothing said: no agent is named");
  assert.deepEqual(unknown.agents, []);
  assert.equal(unknown.proposals["agents.souhaites"], undefined);

  await book.answer({ "fonctionnement.difficultes": ["devis", "paiements", "tresorerie", "delais", "clients", "temps"], "fonctionnement.outils": ["tableur", "whatsapp"] });
  advice = welcomeRecommendation(await book.state(), { team });
  assert.equal(advice.basis, "difficulties");
  assert.deepEqual(advice.agents.map((agent) => [agent.id, agent.specialist, agent.status]), [["commercial", "commercial", "active"], ["finance", "finance", "active"], ["marketing", "marketing", "available"]]);
  assert.deepEqual(advice.agents.find((agent) => agent.id === "finance").reasons, ["Se faire payer à temps", "Voir clair dans la trésorerie"], "each agent with the difficulties it answers, in the company's words");
  assert.ok(advice.agents.every((agent) => agent.takes && agent.label));
  assert.deepEqual(advice.own, ["Tenir les délais", "Tout passe par moi, je manque de temps"], "what no agent of its team takes stays with Le Gérant");
  assert.deepEqual(advice.proposals["agents.souhaites"], ["commercial", "finance", "marketing"]);
  assert.deepEqual(advice.proposals["agents.accord"], ["messages", "documents", "depenses", "publications"], "everything under the direction's approval to begin with");

  const state = await book.state();
  assert.equal(state.answers["agents.souhaites"], undefined, "a proposal: nothing is answered for the company");
  assert.equal(state.answers["agents.accord"], undefined);
  const brief = agentBrief(state);
  assert.match(brief, /Difficultés rencontrées : Répondre aux demandes et suivre les devis, Se faire payer à temps/, "what weighs on the company is told to its agents");
  assert.match(brief, /Outils déjà utilisés : Excel ou Google Sheets, WhatsApp/);

  await book.answer(advice.proposals);
  assert.deepEqual((await book.state()).answers["agents.souhaites"], ["commercial", "finance", "marketing"], "what he proposes is an answer the questionnaire accepts, once the direction gives it");
  await book.answer({ "fonctionnement.difficultes": "na" });
  assert.equal(welcomeRecommendation(await book.state(), { team }).basis, "team", "« non applicable » names no difficulty");
});

test("the cockpit hands the conversation with the questionnaire, the recommendation drawn from the company's own team", async (t) => {
  const repository = new InMemoryRepository();
  const documentService = new HkidsDocumentService({ repository, outputDir: await tempDir(t) });
  const onboardingBook = createMemoryOnboardingBook({ clock, sector: "fabrication" });
  const { app, inject } = await buildAuthenticatedApi({ repository, documentService, onboardingBook, clock });
  t.after(() => app.close());
  t.after(() => setAgentBrief(""));

  const read = JSON.parse((await inject({ method: "GET", url: "/api/company/onboarding" })).body);
  assert.equal(read.welcome.greeting[0], WELCOME_GREETING);
  assert.deepEqual(read.welcome.order, [...WELCOME_ORDER]);
  assert.equal(read.welcome.recommendation.basis, "team");
  assert.ok(read.sections.every((section) => section.questions.every((question) => question.ask)), "each question comes with the words to ask it");
  const team = JSON.parse((await inject({ method: "GET", url: "/api/agents/config" })).body).team;
  assert.deepEqual(read.welcome.recommendation.agents.map((agent) => agent.specialist).filter((id) => !team.active.includes(id)), [], "only agents of its team");

  const said = JSON.parse((await inject({ method: "PUT", url: "/api/company/onboarding", payload: { answers: { "fonctionnement.difficultes": ["delais", "achats"] } } })).body);
  assert.equal(said.welcome.recommendation.basis, "difficulties");
  assert.deepEqual(said.welcome.recommendation.agents.map((agent) => [agent.id, agent.status]), [["production", "active"], ["achats", "active"]]);
  assert.equal(said.answers["agents.souhaites"], undefined, "saved only once the direction validates it");
  const refused = await inject({ method: "PUT", url: "/api/company/onboarding", payload: { answers: { "fonctionnement.difficultes": ["tout"] } } });
  assert.equal(refused.statusCode, 400);
  assert.equal(JSON.parse(refused.body).details.field, "fonctionnement.difficultes");
});
