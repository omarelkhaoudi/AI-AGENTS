import assert from "node:assert/strict";
import test from "node:test";
import { InMemoryRepository } from "../src/index.js";
import { FEW_CASES, performanceRecommendations, performanceReport } from "../src/agent/performance.js";
import { buildAuthenticatedApi } from "../test-support/api-auth.js";

// The performances over a period (cahier des charges WhatsApp, P2): counted
// on the cockpit's books, each figure with its number of cases, the
// direction's only. Invented people, numbers and figures only.

const FROM = "2026-11-01";
const TO = "2026-11-30";
const done = (id, label, startedDate, doneDate, plannedDate) => ({ id, label, status: "terminee", startedDate, doneDate, plannedDate });

test("the workshop by step, the team by person, the agents and the follow-ups, each with its cases", () => {
  const orders = [
    { number: "171", steps: [done("assemblage", "Assemblage", "2026-11-02", "2026-11-05", "2026-11-05"), done("finition", "Finition", "2026-11-06", "2026-11-09", "2026-11-07")] },
    { number: "172", steps: [done("assemblage", "Assemblage", "2026-11-10", "2026-11-15", "2026-11-12"), { id: "finition", label: "Finition", status: "en_cours", startedDate: "2026-11-16" }] },
    { number: "173", steps: [done("assemblage", "Assemblage", "2026-11-16", "2026-11-18", "2026-11-20"), done("finition", "Finition", null, "2026-10-20", "2026-10-20")] }
  ];
  const task = (person, sentAt, takenAt, resolvedAt, dueDate, extra = {}) => ({ person, agent: "production", sentAt, takenAt, resolvedAt, dueDate, ...extra });
  const anomalies = [
    { number: 1, owner: "production", detectedAt: "2026-11-02T08:00:00Z", status: "levee", liftedAt: "2026-11-04T08:00:00Z", task: task("Samir", "2026-11-02T08:00:00Z", "2026-11-02T12:00:00Z", "2026-11-03T08:00:00Z", "2026-11-04") },
    { number: 2, owner: "production", detectedAt: "2026-11-05T08:00:00Z", status: "a_analyser", task: task("Samir", "2026-11-05T08:00:00Z", null, null, "2026-11-06", { blockedAt: "2026-11-06T09:00:00Z" }) },
    { number: 3, owner: "purchasing", detectedAt: "2026-11-07T08:00:00Z", status: "levee", liftedAt: "2026-11-08T08:00:00Z" },
    { number: 4, owner: "purchasing", detectedAt: "2026-11-07T08:00:00Z", status: "levee", liftedAt: "2026-11-08T08:00:00Z", falseAlarm: { at: "2026-11-07" } },
    { number: 5, owner: "commercial", detectedAt: "2026-09-01T08:00:00Z", status: "a_analyser" }
  ];
  const followUps = { done: { "relance_devis:170": { count: 2, last: "2026-11-10" }, "relance_devis:180": { count: 1, last: "2026-11-12" }, "relance_devis:190": { count: 1, last: "2026-10-01" }, "relance_paiement:12": { count: 1, last: "2026-11-15" }, "relance_paiement:13": { count: 3, last: "2026-11-20" } } };
  const quotes = [{ number: "170", status: "commande" }, { number: "180", status: "perdu" }, { number: "190", status: "commande" }];
  const owed = [{ due: 1500, invoices: ["13"] }, { due: 0, invoices: ["12"] }];
  const report = performanceReport({ orders, planned: { assemblage: 3 }, anomalies, followUps, quotes, owed, from: FROM, to: TO, labels: { assemblage: "Assemblage", finition: "Finition" }, agents: { production: "Production", purchasing: "Achats" } });

  const [assembly, finish] = report.workshop;
  assert.deepEqual({ ...assembly }, { id: "assemblage", label: "Assemblage", done: 3, averageDays: 4.3, measured: 3, plannedDays: 3, onTimePercent: 67, dated: 3, averageLateDays: 3, fewCases: false });
  assert.equal(finish.done, 1, "a step finished before the period is not counted");
  assert.equal(finish.plannedDays, null, "no planned duration is invented");
  assert.equal(finish.fewCases, true);
  assert.equal(FEW_CASES, 3);

  const [samir] = report.team;
  assert.deepEqual({ ...samir }, { person: "Samir", given: 2, taken: 1, finished: 1, averageHoursToTake: 4, averageDaysToFinish: 1, onTimePercent: 100, dueKnown: 1, blocked: 1, fewCases: false });

  assert.deepEqual(report.agents.map((row) => [row.label, row.followed, row.tasks, row.lifted, row.averageDaysToLift]), [["Production", 2, 2, 1, 2], ["Achats", 1, 0, 1, 1]], "a false alarm and an old alert are left out");

  assert.deepEqual({ ...report.followUps.quotes }, { documents: 2, sent: 3, succeeded: 1, lost: 1, percent: 50, fewCases: true });
  assert.deepEqual({ ...report.followUps.invoices }, { documents: 2, sent: 4, succeeded: 1, lost: 0, percent: 50, fewCases: true });

  const none = performanceReport({ from: FROM, to: TO });
  assert.deepEqual([none.workshop.length, none.team.length, none.agents.length, none.followUps.quotes.percent], [0, 0, 0, null], "nothing to count: nothing said");
});

test("the recommendations say why and where, from three cases, and none without a clear gap", () => {
  const step = (id, label, averageDays, plannedDays, onTimePercent, measured = 4) => ({ id, label, done: measured, averageDays, measured, plannedDays, onTimePercent, dated: measured, averageLateDays: onTimePercent < 100 ? 2 : null, fewCases: false });
  const person = (name, extra) => ({ person: name, given: 4, taken: 4, finished: 4, averageHoursToTake: 2, averageDaysToFinish: 1, onTimePercent: 100, dueKnown: 4, blocked: 0, fewCases: false, ...extra });
  const report = {
    workshop: [step("assemblage", "Assemblage", 4.2, 3, 50), step("finition", "Finition", 1.5, 4, 100), step("etude", "Étude", 3.1, 3, 100), { ...step("pose", "Pose", 9, 2, 0), measured: 2, dated: 2 }],
    team: [person("Samir", { averageHoursToTake: 50, onTimePercent: 25, blocked: 2 }), person("Nadia", {}), person("Karim", { taken: 2, averageHoursToTake: 80 })],
    agents: [{ id: "purchasing", label: "Achats", followed: 5, tasks: 3, lifted: 3, averageDaysToLift: 8.5 }, { id: "production", label: "Production", followed: 5, tasks: 3, lifted: 2, averageDaysToLift: 20 }],
    followUps: { quotes: { documents: 6, sent: 9, succeeded: 1, lost: 2, percent: 17 }, invoices: { documents: 4, sent: 4, succeeded: 0, lost: 0, percent: 0 } }
  };
  const advice = performanceRecommendations(report);
  assert.deepEqual(advice.map((entry) => entry.id), ["etape-longue:assemblage", "etape-retard:assemblage", "etape-courte:finition", "acceptation:Samir", "echeance:Samir", "blocages:Samir", "levee:purchasing", "relance-devis"]);
  const said = (id) => advice.find((entry) => entry.id === id);
  assert.equal(said("etape-longue:assemblage").title, "Prévoir 5 j pour « Assemblage » au lieu de 3 j");
  assert.match(said("etape-longue:assemblage").why, /4,2 j, sur 4 cas/);
  assert.equal(said("etape-longue:assemblage").where, "Commandes → Charge de l'atelier → Durée des étapes");
  assert.equal(said("etape-courte:finition").title, "Prévoir 2 j pour « Finition » au lieu de 4 j");
  assert.match(said("acceptation:Samir").why, /2,1 j avant d'être acceptées, sur 4 cas/);
  assert.match(said("relance-devis").why, /17 % des devis relancés/);
  assert.ok(advice.every((entry) => entry.title && entry.why && entry.where));
  assert.deepEqual(performanceRecommendations(performanceReport({ from: FROM, to: TO })), [], "nothing counted: nothing recommended");
});

test("only the direction reads the performances", async (t) => {
  const options = { repository: new InMemoryRepository(), clock: () => new Date("2026-11-30T10:00:00Z"), whatsAppTranscriber: null };
  const { app, inject } = await buildAuthenticatedApi(options);
  t.after(() => app.close());
  const operator = await buildAuthenticatedApi({ ...options, repository: new InMemoryRepository(), role: "operator", userId: "autre" });
  t.after(() => operator.app.close());
  const read = await inject({ method: "GET", url: `/api/performance?from=${FROM}&to=${TO}` });
  assert.equal(read.statusCode, 200);
  const { performance } = JSON.parse(read.body);
  assert.deepEqual(performance.period, { from: FROM, to: TO });
  assert.ok(Array.isArray(performance.workshop) && Array.isArray(performance.team));
  assert.deepEqual(JSON.parse(read.body).recommendations, []);
  assert.equal((await operator.inject({ method: "GET", url: "/api/performance" })).statusCode, 403);
});
