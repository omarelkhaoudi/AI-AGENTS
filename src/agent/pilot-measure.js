import { join } from "node:path";
import { DATA_DIR, createFileJsonBook, createMemoryJsonBook } from "./json-book.js";

// The measure of the WhatsApp pilot Hiba asked for (2026-12-17): time saved,
// administrative tasks the people no longer do, the quality of the follow-up
// of clients, and money saved — figures for sales and investors.
//
// What is counted comes from the cockpit's books: messages prepared by the
// agents and sent after a person validated them, tasks given to the team,
// reports received on WhatsApp, voice notes transcribed, client messages and
// the answers to them, the AI's cost. What is estimated rests on hypotheses
// written beside each figure: the minutes an act saves, what an hour of
// administrative work costs, Meta's rates. The cockpit proposes them; until
// the direction confirms them, every estimate says so.

export const DEFAULT_PILOT_MEASURE_PATH = join(DATA_DIR, "mesure-pilote.json");

// An act an agent did instead of a person, and the minutes the cockpit
// proposes it saves: writing and sending a message, giving a task and
// following it up, reading a report, typing what a voice note says.
export const PILOT_ACTS = Object.freeze({
  relance_devis: { label: "Relances de devis préparées", minutes: 6 },
  relance_paiement: { label: "Relances de paiement préparées", minutes: 6 },
  retard: { label: "Messages de retard préparés", minutes: 5 },
  commande_fournisseur: { label: "Commandes fournisseur préparées", minutes: 8 },
  sav: { label: "Messages SAV préparés", minutes: 5 },
  tache_equipe: { label: "Tâches envoyées à l'équipe", minutes: 4 },
  autre: { label: "Autres messages préparés", minutes: 4 },
  tache_instruction: { label: "Instructions découpées en tâches", minutes: 6 },
  compte_rendu: { label: "Comptes rendus de l'équipe reçus sur WhatsApp", minutes: 3 },
  vocal: { label: "Vocaux de la direction transcrits", minutes: 2 }
});

// Meta's rates for Morocco as partner rate cards give them (not Meta's own
// row): to check against Meta's invoice during the pilot.
export const DEFAULT_META_RATES = Object.freeze({ serviceUsd: 0.023, templateUsd: 0.023, freeServicePerMonth: 1000 });
const DEFAULT_USD_TO_MAD = 10;
const DAY_MS = 86_400_000;
const EMPTY = Object.freeze({ settings: null });

export class PilotMeasureError extends Error {
  constructor(message, code = "PILOT_MEASURE_INVALID") {
    super(message);
    this.name = "PilotMeasureError";
    this.code = code;
  }
}

export function createMemoryPilotMeasureBook() {
  return createMemoryJsonBook(EMPTY);
}

export function createFilePilotMeasureBook({ path = DEFAULT_PILOT_MEASURE_PATH } = {}) {
  return createFileJsonBook(path, EMPTY);
}

function proposed() {
  return {
    minutes: Object.fromEntries(Object.entries(PILOT_ACTS).map(([id, act]) => [id, act.minutes])),
    hourlyCostMad: null,
    usdToMad: DEFAULT_USD_TO_MAD,
    meta: { ...DEFAULT_META_RATES },
    baseline: { adminHoursPerWeek: null, note: "" },
    confirmedAt: null,
    confirmedBy: null
  };
}

const number = (value, { min = 0, max = Infinity } = {}) => {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  const parsed = Number(String(value).replace(",", "."));
  return Number.isFinite(parsed) && parsed >= min && parsed <= max ? parsed : undefined;
};

// The hypotheses, as the direction sets and confirms them.
export function createPilotMeasureSettings({ book = createMemoryPilotMeasureBook(), clock = () => new Date() } = {}) {
  const read = (state) => {
    const base = proposed();
    const kept = state?.settings ?? {};
    return {
      ...base,
      ...kept,
      minutes: { ...base.minutes, ...(kept.minutes ?? {}) },
      meta: { ...base.meta, ...(kept.meta ?? {}) },
      baseline: { ...base.baseline, ...(kept.baseline ?? {}) }
    };
  };
  return Object.freeze({
    async get() {
      return read(await book.load());
    },
    async set(input = {}, { by = "direction" } = {}) {
      return book.change((state) => {
        const next = read(state);
        for (const [id, value] of Object.entries(input.minutes ?? {})) {
          if (!PILOT_ACTS[id]) {
            throw new PilotMeasureError(`Acte inconnu : ${id}.`);
          }
          const minutes = number(value, { max: 240 });
          if (minutes === undefined || minutes === null) {
            throw new PilotMeasureError(`« ${PILOT_ACTS[id].label} » : des minutes, de 0 à 240.`);
          }
          next.minutes[id] = minutes;
        }
        if ("hourlyCostMad" in input) {
          const cost = number(input.hourlyCostMad, { max: 10000 });
          if (cost === undefined) {
            throw new PilotMeasureError("Le coût d'une heure s'écrit en dirhams, de 0 à 10 000.");
          }
          next.hourlyCostMad = cost;
        }
        if ("usdToMad" in input) {
          const rate = number(input.usdToMad, { min: 1, max: 100 });
          if (!rate) {
            throw new PilotMeasureError("Le cours du dollar s'écrit en dirhams (par exemple 10).");
          }
          next.usdToMad = rate;
        }
        for (const key of ["serviceUsd", "templateUsd", "freeServicePerMonth"]) {
          if (input.meta && key in input.meta) {
            const value = number(input.meta[key], { max: key === "freeServicePerMonth" ? 100000 : 5 });
            if (value === undefined || value === null) {
              throw new PilotMeasureError("Les tarifs de Meta s'écrivent en dollars par message, et les messages offerts par mois en nombre.");
            }
            next.meta[key] = value;
          }
        }
        if (input.baseline) {
          const hours = number(input.baseline.adminHoursPerWeek, { max: 200 });
          if (hours === undefined) {
            throw new PilotMeasureError("Les heures administratives par semaine avant le pilote : de 0 à 200.");
          }
          next.baseline = { adminHoursPerWeek: hours, note: String(input.baseline.note ?? "").trim().slice(0, 500) };
        }
        if (input.confirm === true) {
          next.confirmedAt = clock().toISOString();
          next.confirmedBy = String(by).slice(0, 120);
        }
        state.settings = next;
        return next;
      });
    }
  });
}

const dayOf = (stamp) => (typeof stamp === "string" ? stamp.slice(0, 10) : "");
const round1 = (value) => Math.round(value * 10) / 10;
const round2 = (value) => Math.round(value * 100) / 100;
const share = (part, whole) => (whole > 0 ? round1((part / whole) * 100) : null);
const median = (values) => {
  if (values.length === 0) {
    return null;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

// messages: the WhatsApp inbox (in and out); drafts: the validation centre,
// decided ones included; anomalies: the improvement book (tasks among them);
// aiDays: [{ day, costUsd }] from ai-usage.js.
export function pilotMeasure({ from, to, settings, messages = [], drafts = [], anomalies = [], aiDays = [], today = new Date() }) {
  const inPeriod = (stamp) => {
    const day = dayOf(stamp);
    return day !== "" && day >= from && day <= to;
  };
  const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS) + 1;
  const daily = new Map();
  for (let index = 0; index < days; index += 1) {
    const day = new Date(Date.parse(`${from}T00:00:00Z`) + index * DAY_MS).toISOString().slice(0, 10);
    daily.set(day, { day, sent: 0, failed: 0, validated: 0, refused: 0, editedValidated: 0, tasks: 0, tasksFinished: 0, clientMessages: 0, aiUsd: 0, metaUsd: 0 });
  }
  const at = (stamp) => daily.get(dayOf(stamp));

  // Acts the agents did: messages prepared and sent once validated, tasks,
  // reports of the team, voice notes.
  const counts = Object.fromEntries(Object.keys(PILOT_ACTS).map((id) => [id, 0]));
  const decided = drafts.filter((draft) => inPeriod(draft.settledAt));
  const validated = decided.filter((draft) => ["envoye", "ouvert"].includes(draft.status));
  const refused = decided.filter((draft) => draft.status === "refuse");
  for (const draft of validated) {
    counts[PILOT_ACTS[draft.kind] ? draft.kind : "autre"] += 1;
    at(draft.settledAt).validated += 1;
    if (draft.edited) {
      at(draft.settledAt).editedValidated += 1;
    }
  }
  for (const draft of refused) {
    at(draft.settledAt).refused += 1;
  }
  const tasks = anomalies.filter((anomaly) => anomaly.source === "instruction" && anomaly.task && inPeriod(anomaly.task.assignedAt ?? anomaly.detectedAt));
  counts.tache_instruction = tasks.length;
  for (const anomaly of tasks) {
    at(anomaly.task.assignedAt ?? anomaly.detectedAt).tasks += 1;
  }
  const inbound = messages.filter((message) => message.direction === "in" && inPeriod(message.at));
  counts.compte_rendu = inbound.filter((message) => message.sender === "equipe").length;
  counts.vocal = inbound.filter((message) => message.sender === "direction" && message.type === "audio" && message.transcribed).length;

  const acts = Object.entries(PILOT_ACTS).map(([id, act]) => {
    const minutes = settings.minutes[id] ?? act.minutes;
    return { id, label: act.label, count: counts[id], minutes, hours: round1((counts[id] * minutes) / 60) };
  });
  const minutesSaved = acts.reduce((sum, act) => sum + act.count * act.minutes, 0);
  const hours = round1(minutesSaved / 60);
  const weeks = days / 7;
  const perWeek = weeks > 0 ? round1(hours / weeks) : null;
  const baseline = settings.baseline?.adminHoursPerWeek ?? null;

  // Administrative work: what the agents prepared against what people wrote
  // themselves, and how often a prepared message left as it was.
  const outbound = messages.filter((message) => message.direction === "out" && inPeriod(message.at));
  const sentOut = outbound.filter((message) => message.status === "sent" || message.status === "waiting");
  for (const message of outbound) {
    if (message.status === "failed") {
      at(message.at).failed += 1;
    } else {
      at(message.at).sent += 1;
    }
  }
  const byAgents = validated.length;
  // A message a person wrote: not the Director answering the direction, not
  // a draft of the validation centre leaving (same number, same words).
  const fromDraft = (message) => validated.some((draft) => draft.phone === message.number && draft.message === message.text);
  const writtenByPeople = sentOut.filter((message) => message.by !== "director" && !fromDraft(message)).length;

  // Clients: answered, how fast, and those left over 24 hours.
  const clientIn = inbound.filter((message) => message.sender === "contact");
  const delays = [];
  let unansweredOver24h = 0;
  const now = today.getTime();
  for (const message of clientIn) {
    at(message.at).clientMessages += 1;
    const reply = messages
      .filter((entry) => entry.direction === "out" && entry.number === message.number && entry.status !== "failed" && entry.at > message.at)
      .sort((a, b) => a.at.localeCompare(b.at))[0];
    if (reply) {
      const minutes = Math.round((Date.parse(reply.at) - Date.parse(message.at)) / 60000);
      delays.push(minutes);
      if (minutes > 24 * 60) {
        unansweredOver24h += 1;
      }
    } else if (now - Date.parse(message.at) > DAY_MS) {
      unansweredOver24h += 1;
    }
  }
  const quoteFollowUps = counts.relance_devis;
  const due = tasks.filter((anomaly) => anomaly.task.dueDate && (anomaly.task.dueDate <= dayOf(today.toISOString()) || ["terminee", "verifiee"].includes(anomaly.task.status)));
  const finishedTasks = tasks.filter((anomaly) => ["terminee", "verifiee"].includes(anomaly.task.status));
  for (const anomaly of finishedTasks) {
    const stamp = anomaly.task.resolvedAt ?? anomaly.task.closedAt;
    if (at(stamp)) {
      at(stamp).tasksFinished += 1;
    }
  }
  const onTime = due.filter((anomaly) => {
    const done = dayOf(anomaly.task.resolvedAt ?? anomaly.task.closedAt ?? "");
    return done !== "" && done <= anomaly.task.dueDate;
  });

  // Money: the time saved at the direction's hourly cost, less what the AI
  // and Meta cost over the period.
  const usdToMad = settings.usdToMad ?? DEFAULT_USD_TO_MAD;
  let aiUsd = 0;
  for (const entry of aiDays) {
    if (inPeriod(entry.day)) {
      aiUsd += entry.costUsd ?? 0;
      at(entry.day).aiUsd = round2(at(entry.day).aiUsd + (entry.costUsd ?? 0));
    }
  }
  const meta = settings.meta ?? DEFAULT_META_RATES;
  const serviceByMonth = new Map();
  let metaUsd = 0;
  let templates = 0;
  let service = 0;
  for (const message of [...sentOut].sort((a, b) => a.at.localeCompare(b.at))) {
    // A message held for the 24-hour window left as Meta's approved template.
    if (message.status === "waiting") {
      templates += 1;
      metaUsd += meta.templateUsd;
      at(message.at).metaUsd = round2(at(message.at).metaUsd + meta.templateUsd);
      continue;
    }
    service += 1;
    const month = message.at.slice(0, 7);
    const used = (serviceByMonth.get(month) ?? 0) + 1;
    serviceByMonth.set(month, used);
    if (used > meta.freeServicePerMonth) {
      metaUsd += meta.serviceUsd;
      at(message.at).metaUsd = round2(at(message.at).metaUsd + meta.serviceUsd);
    }
  }
  const timeValueMad = settings.hourlyCostMad === null || settings.hourlyCostMad === undefined ? null : Math.round(hours * settings.hourlyCostMad);
  const aiMad = Math.round(aiUsd * usdToMad);
  const metaMad = Math.round(metaUsd * usdToMad);

  return Object.freeze({
    period: { from, to, days },
    confirmed: Boolean(settings.confirmedAt),
    confirmedAt: settings.confirmedAt ?? null,
    confirmedBy: settings.confirmedBy ?? null,
    timeSaved: { acts, hours, perWeek, baselineHoursPerWeek: baseline, shareOfBaseline: baseline ? share(perWeek ?? 0, baseline) : null },
    adminWork: {
      acts: acts.reduce((sum, act) => sum + act.count, 0),
      preparedByAgents: byAgents,
      writtenByPeople,
      agentShare: share(byAgents, byAgents + writtenByPeople),
      validatedAsIs: validated.filter((draft) => !draft.edited).length,
      asIsShare: share(validated.filter((draft) => !draft.edited).length, validated.length),
      refused: refused.length
    },
    clients: {
      received: clientIn.length,
      answered: delays.length,
      answeredShare: share(delays.length, clientIn.length),
      medianReplyMinutes: median(delays),
      over24h: unansweredOver24h,
      quoteFollowUps,
      tasksDue: due.length,
      tasksOnTime: onTime.length,
      onTimeShare: share(onTime.length, due.length)
    },
    money: {
      hourlyCostMad: settings.hourlyCostMad ?? null,
      timeValueMad,
      aiUsd: round2(aiUsd),
      aiMad,
      metaUsd: round2(metaUsd),
      metaMad,
      metaMessages: { service, templates, freePerMonth: meta.freeServicePerMonth },
      usdToMad,
      netMad: timeValueMad === null ? null : timeValueMad - aiMad - metaMad
    },
    daily: [...daily.values()]
  });
}
