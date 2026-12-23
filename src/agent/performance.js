// The performances over a period (cahier des charges WhatsApp, P2 « analyse
// des performances »): what the cockpit's own books show, never an estimate.
//
// - the workshop, by step: real days against the days the direction planned,
//   the share finished on its day, the days late when it was;
// - the team, by person: the tasks given, taken, finished, how long before
//   they were taken and finished, the share finished before the deadline, the
//   blockings;
// - the agents, by trade: the alerts and tasks they follow, the days to lift;
// - the follow-ups: sent, and the quotes signed or invoices settled since.
//
// Each figure says how many cases it rests on, is null with none, and is
// flagged « trop peu de cas » under three. Facts, not a ranking: read by the
// direction, sent to nobody.

export const FEW_CASES = 3;
const DAY_MS = 86_400_000;

const day = (stamp) => (typeof stamp === "string" && /^\d{4}-\d{2}-\d{2}/.test(stamp) ? stamp.slice(0, 10) : null);
const daysBetween = (from, to) => Math.max(0, Math.round((Date.parse(`${to.slice(0, 10)}T00:00:00Z`) - Date.parse(`${from.slice(0, 10)}T00:00:00Z`)) / DAY_MS));
const hoursBetween = (from, to) => Math.max(0, (Date.parse(to) - Date.parse(from)) / 3_600_000);
const round1 = (value) => Math.round(value * 10) / 10;
const average = (values) => (values.length > 0 ? round1(values.reduce((sum, value) => sum + value, 0) / values.length) : null);
const share = (part, whole) => (whole > 0 ? Math.round((part / whole) * 100) : null);
const few = (count) => count > 0 && count < FEW_CASES;

// orders: the workshop book; planned: { stepId: days } from the capacity
// settings; anomalies: the improvement book's; followUps: the follow-up
// book's state ({ done: { "relance_devis:170": { count, last } } });
// quotes: quotePipeline(…) lines; owed: receivables(…).lines; labels:
// { stepId: label }, agents: { agentId: label }.
export function performanceReport({ orders = [], planned = {}, anomalies = [], followUps = {}, quotes = [], owed = [], from, to, labels = {}, agents = {} }) {
  const inPeriod = (stamp) => {
    const value = day(stamp);
    return value !== null && value >= from && value <= to;
  };

  // --- The workshop, by step -------------------------------------------------
  const steps = new Map();
  for (const order of orders) {
    for (const step of order.steps ?? []) {
      if (step.status !== "terminee" || !inPeriod(step.doneDate)) {
        continue;
      }
      const entry = steps.get(step.id) ?? { id: step.id, label: step.label ?? labels[step.id] ?? step.id, durations: [], onTime: 0, dated: 0, lateDays: [] };
      if (day(step.startedDate)) {
        entry.durations.push(daysBetween(step.startedDate, step.doneDate) + 1);
      }
      if (day(step.plannedDate)) {
        entry.dated += 1;
        if (step.doneDate <= step.plannedDate) {
          entry.onTime += 1;
        } else {
          entry.lateDays.push(daysBetween(step.plannedDate, step.doneDate));
        }
      }
      entry.count = (entry.count ?? 0) + 1;
      steps.set(step.id, entry);
    }
  }
  const order = Object.keys(labels);
  const workshop = [...steps.values()]
    .sort((a, b) => (order.indexOf(a.id) + 1 || 99) - (order.indexOf(b.id) + 1 || 99))
    .map((entry) => Object.freeze({
      id: entry.id,
      label: entry.label,
      done: entry.count,
      averageDays: average(entry.durations),
      measured: entry.durations.length,
      plannedDays: Number.isFinite(planned[entry.id]) ? planned[entry.id] : null,
      onTimePercent: share(entry.onTime, entry.dated),
      dated: entry.dated,
      averageLateDays: average(entry.lateDays),
      fewCases: few(entry.count)
    }));

  // --- The team, by person -----------------------------------------------------
  const tasks = anomalies.filter((anomaly) => anomaly.task && anomaly.task.person && (inPeriod(anomaly.task.sentAt) || inPeriod(anomaly.task.resolvedAt)));
  const people = new Map();
  for (const anomaly of tasks) {
    const task = anomaly.task;
    const entry = people.get(task.person) ?? { person: task.person, given: 0, taken: 0, finished: 0, toTake: [], toFinish: [], dueKept: 0, dueKnown: 0, blocked: 0 };
    if (inPeriod(task.sentAt)) {
      entry.given += 1;
    }
    if (task.takenAt) {
      entry.taken += 1;
      if (task.sentAt) {
        entry.toTake.push(hoursBetween(task.sentAt, task.takenAt));
      }
    }
    if (task.resolvedAt && inPeriod(task.resolvedAt)) {
      entry.finished += 1;
      if (task.sentAt) {
        entry.toFinish.push(hoursBetween(task.sentAt, task.resolvedAt) / 24);
      }
      if (day(task.dueDate)) {
        entry.dueKnown += 1;
        if (task.resolvedAt.slice(0, 10) <= task.dueDate) {
          entry.dueKept += 1;
        }
      }
    }
    if (task.blockedAt || (anomaly.journal ?? []).some((line) => /^Tâche bloquée/.test(line.text ?? ""))) {
      entry.blocked += 1;
    }
    people.set(task.person, entry);
  }
  const team = [...people.values()]
    .sort((a, b) => a.person.localeCompare(b.person, "fr"))
    .map((entry) => Object.freeze({
      person: entry.person,
      given: entry.given,
      taken: entry.taken,
      finished: entry.finished,
      averageHoursToTake: average(entry.toTake),
      averageDaysToFinish: average(entry.toFinish),
      onTimePercent: share(entry.dueKept, entry.dueKnown),
      dueKnown: entry.dueKnown,
      blocked: entry.blocked,
      fewCases: few(entry.given + entry.finished)
    }));

  // --- The agents, by trade -------------------------------------------------------
  const trades = new Map();
  for (const anomaly of anomalies.filter((entry) => !entry.falseAlarm && (inPeriod(entry.detectedAt) || inPeriod(entry.liftedAt)))) {
    const id = anomaly.task?.agent || anomaly.owner;
    if (!id) {
      continue;
    }
    const entry = trades.get(id) ?? { id, followed: 0, tasks: 0, lifted: 0, toLift: [] };
    entry.followed += 1;
    if (anomaly.task) {
      entry.tasks += 1;
    }
    if (anomaly.status === "levee" && anomaly.liftedAt && inPeriod(anomaly.liftedAt)) {
      entry.lifted += 1;
      entry.toLift.push(hoursBetween(anomaly.detectedAt, anomaly.liftedAt) / 24);
    }
    trades.set(id, entry);
  }
  const agentRows = [...trades.values()]
    .sort((a, b) => b.followed - a.followed || a.id.localeCompare(b.id))
    .map((entry) => Object.freeze({ id: entry.id, label: agents[entry.id] ?? entry.id, followed: entry.followed, tasks: entry.tasks, lifted: entry.lifted, averageDaysToLift: average(entry.toLift), fewCases: few(entry.followed) }));

  // --- The follow-ups ----------------------------------------------------------------
  const done = Object.entries(followUps.done ?? {}).filter(([, value]) => value?.count > 0 && inPeriod(value.last));
  const quoteStatus = new Map(quotes.map((quote) => [String(quote.number), quote.status]));
  const unpaid = new Set(owed.filter((line) => line.due > 0).flatMap((line) => (line.invoices ?? []).map((number) => String(Number(number)))));
  const outcome = (kind) => {
    const entries = done.filter(([key]) => key.startsWith(`${kind}:`)).map(([key, value]) => ({ number: key.slice(kind.length + 1), count: value.count }));
    const succeeded = entries.filter((entry) => (kind === "relance_devis" ? quoteStatus.get(entry.number) === "commande" : !unpaid.has(String(Number(entry.number)))));
    const lost = kind === "relance_devis" ? entries.filter((entry) => quoteStatus.get(entry.number) === "perdu").length : 0;
    return Object.freeze({ documents: entries.length, sent: entries.reduce((sum, entry) => sum + entry.count, 0), succeeded: succeeded.length, lost, percent: share(succeeded.length, entries.length), fewCases: few(entries.length) });
  };

  return Object.freeze({
    period: Object.freeze({ from, to }),
    fewCases: FEW_CASES,
    workshop: Object.freeze(workshop),
    team: Object.freeze(team),
    agents: Object.freeze(agentRows),
    followUps: Object.freeze({ quotes: outcome("relance_devis"), invoices: outcome("relance_paiement") })
  });
}
