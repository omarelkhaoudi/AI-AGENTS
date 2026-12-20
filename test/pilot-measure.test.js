import assert from "node:assert/strict";
import test from "node:test";
import { InMemoryRepository } from "../src/index.js";
import { PILOT_ACTS, createPilotMeasureSettings, pilotMeasure } from "../src/agent/pilot-measure.js";
import { buildAuthenticatedApi } from "../test-support/api-auth.js";

// The measure of the WhatsApp pilot Hiba asked for: time saved, fewer
// administrative tasks, the follow-up of clients, money saved. Counted from
// the books, estimated from hypotheses written beside each figure. Invented
// clients, numbers and figures.

const TODAY = new Date("2026-12-20T18:00:00.000Z");
const FROM = "2026-12-14";
const TO = "2026-12-20";

function facts() {
  const drafts = [
    { number: 1, kind: "relance_devis", status: "envoye", phone: "212600000001", message: "Votre devis 172 vous attend.", settledAt: "2026-12-15T09:00:00Z" },
    { number: 2, kind: "relance_devis", status: "envoye", phone: "212600000002", message: "Votre devis 173 vous attend.", settledAt: "2026-12-15T09:05:00Z" },
    { number: 3, kind: "sav", status: "envoye", edited: true, phone: "212600000003", message: "Le technicien passe demain.", settledAt: "2026-12-16T10:00:00Z" },
    { number: 4, kind: "autre", status: "refuse", phone: "212600000004", message: "Bonjour.", settledAt: "2026-12-16T11:00:00Z" },
    { number: 5, kind: "sav", status: "envoye", phone: "212600000005", message: "Hors période.", settledAt: "2026-12-01T10:00:00Z" },
    { number: 6, kind: "relance_paiement", status: "a_valider", phone: "212600000006", message: "En attente.", createdAt: "2026-12-17T10:00:00Z" }
  ];
  const anomalies = [
    { number: 10, source: "instruction", detectedAt: "2026-12-15T08:00:00Z", task: { assignedAt: "2026-12-15T08:00:00Z", dueDate: "2026-12-16", status: "verifiee", resolvedAt: "2026-12-16T15:00:00Z", closedAt: "2026-12-17T09:00:00Z" } },
    { number: 11, source: "instruction", detectedAt: "2026-12-16T08:00:00Z", task: { assignedAt: "2026-12-16T08:00:00Z", dueDate: "2026-12-17", status: "en_cours" } },
    { number: 12, source: "atelier", kind: "retard", detectedAt: "2026-12-16T08:00:00Z" }
  ];
  const messages = [
    // A client answered in 30 minutes, one left without an answer.
    { direction: "in", sender: "contact", number: "212600000007", type: "text", at: "2026-12-17T09:00:00Z" },
    { direction: "out", number: "212600000007", status: "sent", by: "Salma", kind: "reponse", text: "Bonjour, c'est noté.", at: "2026-12-17T09:30:00Z" },
    { direction: "in", sender: "contact", number: "212600000008", type: "text", at: "2026-12-18T09:00:00Z" },
    // The team's report and the direction's voice note.
    { direction: "in", sender: "equipe", number: "212600000009", type: "text", at: "2026-12-18T16:00:00Z" },
    { direction: "in", sender: "direction", number: "212661000001", type: "audio", transcribed: true, at: "2026-12-19T08:00:00Z" },
    // The validated drafts leaving, one behind the template, one failure, the
    // Director answering the direction.
    { direction: "out", number: "212600000001", status: "sent", by: "La direction", kind: "relance_devis", text: "Votre devis 172 vous attend.", at: "2026-12-15T09:00:00Z" },
    { direction: "out", number: "212600000002", status: "waiting", by: "La direction", kind: "relance_devis", text: "Votre devis 173 vous attend.", at: "2026-12-15T09:05:00Z" },
    { direction: "out", number: "212600000003", status: "sent", by: "La direction", kind: "sav", text: "Le technicien passe demain.", at: "2026-12-16T10:00:00Z" },
    { direction: "out", number: "212600000010", status: "failed", by: "La direction", kind: "autre", text: "Échec.", at: "2026-12-16T12:00:00Z" },
    { direction: "out", number: "212661000001", status: "sent", by: "director", kind: "reponse", text: "Bien noté.", at: "2026-12-19T08:01:00Z" }
  ];
  const aiDays = [{ day: "2026-12-15", costUsd: 0.5 }, { day: "2026-12-16", costUsd: 1.5 }, { day: "2026-12-01", costUsd: 9 }];
  return { drafts, anomalies, messages, aiDays };
}

test("the measure counts what the agents did and estimates the time and money it saved, each estimate with its hypothesis", async () => {
  const settings = createPilotMeasureSettings({ clock: () => TODAY });
  const proposed = await settings.get();
  const measure = pilotMeasure({ from: FROM, to: TO, settings: proposed, ...facts(), today: TODAY });
  assert.equal(measure.confirmed, false, "proposed by the cockpit until the direction confirms");
  assert.equal(measure.period.days, 7);
  const count = Object.fromEntries(measure.timeSaved.acts.map((act) => [act.id, act.count]));
  assert.deepEqual(count, { relance_devis: 2, relance_paiement: 0, retard: 0, commande_fournisseur: 0, sav: 1, tache_equipe: 0, autre: 0, tache_instruction: 2, compte_rendu: 1, vocal: 1 });
  const minutes = 2 * PILOT_ACTS.relance_devis.minutes + PILOT_ACTS.sav.minutes + 2 * PILOT_ACTS.tache_instruction.minutes + PILOT_ACTS.compte_rendu.minutes + PILOT_ACTS.vocal.minutes;
  assert.equal(measure.timeSaved.hours, Math.round((minutes / 60) * 10) / 10);
  assert.equal(measure.timeSaved.shareOfBaseline, null, "nothing declared before: no comparison");

  assert.deepEqual(
    [measure.adminWork.preparedByAgents, measure.adminWork.writtenByPeople, measure.adminWork.validatedAsIs, measure.adminWork.refused],
    [3, 1, 2, 1],
    "the validated drafts are not counted again as written by people; the Director's answers to the direction are not counted"
  );
  assert.equal(measure.adminWork.agentShare, 75);

  assert.deepEqual(
    [measure.clients.received, measure.clients.answered, measure.clients.medianReplyMinutes, measure.clients.over24h, measure.clients.quoteFollowUps, measure.clients.tasksDue, measure.clients.tasksOnTime],
    [2, 1, 30, 1, 2, 2, 1]
  );

  assert.equal(measure.money.timeValueMad, null, "no hourly cost: no money figure passed for a measure");
  assert.equal(measure.money.netMad, null);
  assert.deepEqual([measure.money.aiUsd, measure.money.aiMad], [2, 20], "only the days of the period");
  assert.deepEqual(measure.money.metaMessages, { service: 4, templates: 1, freePerMonth: 1000 }, "the Director's answers to the direction are Meta messages too");
  assert.equal(measure.money.metaUsd, 0.02, "service messages within the free 1 000, one template charged");

  const confirmed = await settings.set({ hourlyCostMad: "60", baseline: { adminHoursPerWeek: 10, note: "Estimé par Hiba" }, minutes: { relance_devis: 10 }, confirm: true }, { by: "Hiba" });
  assert.equal(confirmed.confirmedBy, "Hiba");
  const again = pilotMeasure({ from: FROM, to: TO, settings: confirmed, ...facts(), today: TODAY });
  assert.equal(again.confirmed, true);
  const hours = again.timeSaved.hours;
  assert.equal(again.money.timeValueMad, Math.round(hours * 60));
  assert.equal(again.money.netMad, again.money.timeValueMad - 20 - 0);
  assert.equal(again.timeSaved.shareOfBaseline, Math.round((again.timeSaved.perWeek / 10) * 1000) / 10);
  assert.equal(again.daily.find((day) => day.day === "2026-12-16").failed, 1);
  assert.equal(again.daily.find((day) => day.day === "2026-12-15").aiUsd, 0.5);

  await assert.rejects(settings.set({ minutes: { relance_devis: -1 } }), /de 0 à 240/);
  await assert.rejects(settings.set({ minutes: { inconnu: 3 } }), /Acte inconnu/);
  await assert.rejects(settings.set({ hourlyCostMad: "beaucoup" }), /dirhams/);
});

test("only the direction reads, sets and exports the measure; a change of hypothesis is journaled", async (t) => {
  const options = { repository: new InMemoryRepository(), clock: () => TODAY, whatsAppTranscriber: null };
  const { app, inject } = await buildAuthenticatedApi(options);
  t.after(() => app.close());
  const operator = await buildAuthenticatedApi({ ...options, repository: new InMemoryRepository(), role: "operator", userId: "autre" });
  t.after(() => operator.app.close());

  const read = await inject({ method: "GET", url: `/api/pilot/measure?from=${FROM}&to=${TO}` });
  assert.equal(read.statusCode, 200);
  const payload = JSON.parse(read.body);
  assert.equal(payload.measure.period.days, 7);
  assert.equal(payload.measure.confirmed, false);
  assert.equal((await operator.inject({ method: "GET", url: "/api/pilot/measure" })).statusCode, 403);
  assert.equal((await operator.inject({ method: "GET", url: "/api/pilot/measure/export" })).statusCode, 403);

  const set = await inject({ method: "PUT", url: "/api/pilot/measure/settings", payload: { hourlyCostMad: 55, confirm: true } });
  assert.equal(set.statusCode, 200);
  assert.equal(JSON.parse(set.body).settings.hourlyCostMad, 55);
  assert.equal((await inject({ method: "PUT", url: "/api/pilot/measure/settings", payload: { usdToMad: 0 } })).statusCode, 400);
  const journal = JSON.parse((await inject({ method: "GET", url: "/api/audit?type=pilot_settings_changed" })).body);
  assert.equal(journal.events[0].metadata.confirmed, true);

  const exported = await inject({ method: "GET", url: `/api/pilot/measure/export?from=${FROM}&to=${TO}` });
  assert.equal(exported.statusCode, 200);
  assert.match(exported.headers["content-disposition"], /mesure-pilote-2026-12-14-au-2026-12-20\.csv/);
  const lines = exported.body.replace(/^﻿/, "").split("\r\n");
  assert.match(lines[0], /^Mesure du pilote WhatsApp;du 2026-12-14 au 2026-12-20;7 jours;hypothèses confirmées par/);
  assert.ok(lines.includes("Coût d'une heure de travail administratif (hypothèse);55"));
  assert.equal(lines.filter((line) => /^2026-12-\d\d;/.test(line)).length, 7, "one line per day");
});
