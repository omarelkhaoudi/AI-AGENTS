import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { HkidsDocumentService, InMemoryRepository } from "../src/index.js";
import { brandPayload, setAgentBrief } from "../src/company/company-profile.js";
import { ONBOARDING_STEPS, agentBrief, createFileOnboardingBook, createMemoryOnboardingBook, onboardingProgress, sectionsFor, sectorOf } from "../src/company/onboarding.js";
import { buildAuthenticatedApi } from "../test-support/api-auth.js";

// The start of a company in its cockpit (cahier des charges plateforme,
// sections 3 and 4): a questionnaire saved as it is answered, « non
// applicable » allowed, questions of its sector, the steps done and what is
// missing, and its answers told to its agents. Invented company only.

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
  const sent = brandPayload({ instructions: "Tu es le Director IA.", tools: [] });
  assert.ok(sent.instructions.startsWith("Tu es le Director IA."));
  assert.ok(sent.instructions.endsWith(brief), "told after the agent's own instructions");
  setAgentBrief("");
  assert.equal(brandPayload({ instructions: "Tu es le Director IA." }).instructions, "Tu es le Director IA.", "nothing added while nothing is answered");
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
