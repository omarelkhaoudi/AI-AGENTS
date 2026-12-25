import { randomUUID } from "node:crypto";
import { saidIn } from "./languages.js";
import { join } from "node:path";
import { DATA_DIR, createFileJsonBook, createMemoryJsonBook } from "./json-book.js";

// Continuous improvement (Hiba's request of 09/11/2026): when something goes
// wrong, such as an order running late, the agent in charge understands why and
// puts a rule in place so that it does not happen again.
//
// An anomaly is a fact: a workshop step blocked or past its planned date, found
// in the workshop book, or a problem the direction reports. The agent in charge
// analyses it: its cause, and the rule that would have prevented it. A rule is
// only a proposal until the direction validates it; once validated it is given
// to its agent, and to the Director, with every mission from then on. If the
// same kind of anomaly comes back under an active rule, the rule is counted as
// not having held, so it can be strengthened.
//
// Each anomaly is also a task (CDC V1.1, section 12 and recette scenario 5):
// it has a severity, the direction assigns it to a trade and a person with a
// deadline, the person takes it and says when it is resolved, and only the
// direction confirms the closure. The task carries the anomaly's number.
//
// Its ten statuses (cahier des charges WhatsApp of 17/12/2026, section 8):
// prepared by an agent, it waits for a person's validation (à valider); then
// it is to send, sent, received on the phone (Meta's receipt), accepted, in
// progress, blocked (with the reason), late (its deadline passed while it is
// worked: worked out, never stored), finished with its proof (what was done,
// a photo or a document), and verified by the direction. Reading a message is
// no proof: Meta's « read » only notes the reading.

export const DEFAULT_IMPROVEMENT_PATH = join(DATA_DIR, "amelioration.json");

export const ANOMALY_STATUSES = Object.freeze({ a_analyser: "à analyser", analysee: "analysée", levee: "levée" });
export const RULE_STATUSES = Object.freeze({ proposee: "à valider", active: "active", refusee: "refusée", retiree: "retirée" });
export const SEVERITIES = Object.freeze({ faible: "faible", moyenne: "moyenne", haute: "haute" });
export const TASK_STATUSES = Object.freeze({
  a_valider: "à valider",
  a_envoyer: "à envoyer",
  envoyee: "envoyée",
  recue: "reçue",
  acceptee: "acceptée",
  en_cours: "en cours",
  bloquee: "bloquée",
  en_retard: "en retard",
  terminee: "terminée, à vérifier",
  verifiee: "vérifiée"
});
// The statuses of a task being worked: past its deadline, it is late.
export const TASK_WORKING = Object.freeze(["a_envoyer", "envoyee", "recue", "acceptee", "en_cours", "bloquee"]);
// What a task may become, from where. « rouvrir » takes it back in progress.
const TASK_MOVES = Object.freeze({
  valider: ["a_valider"],
  envoyee: ["a_envoyer"],
  recue: ["envoyee"],
  acceptee: ["a_envoyer", "envoyee", "recue"],
  en_cours: ["a_envoyer", "envoyee", "recue", "acceptee", "bloquee"],
  bloquee: ["a_envoyer", "envoyee", "recue", "acceptee", "en_cours"],
  terminee: ["a_envoyer", "envoyee", "recue", "acceptee", "en_cours", "bloquee"],
  verifiee: ["terminee"],
  rouvrir: ["terminee", "verifiee"]
});
// The words of the four statuses before (and of the WhatsApp answers).
const TASK_ACTION_ALIASES = Object.freeze({ prise_en_charge: "acceptee", resolue: "terminee", cloturer: "verifiee" });
const LEGACY_TASK_STATUSES = Object.freeze({ prise_en_charge: "acceptee", resolue: "terminee", cloturee: "verifiee" });
// What a move writes in the task's history.
const TASK_MOVE_TEXTS = Object.freeze({
  valider: "Attribution validée",
  envoyee: "Tâche remise à la personne",
  acceptee: "Tâche acceptée",
  en_cours: "Tâche en cours",
  bloquee: "Tâche bloquée",
  terminee: "Tâche terminée",
  verifiee: "Vérifiée et clôturée par la direction",
  rouvrir: "Tâche rouverte"
});

// The status a person reads: « en retard » once the deadline passed while the
// task is still worked.
export function taskStatus(task, today = new Date()) {
  if (!task) {
    return null;
  }
  const status = storedStatus(task);
  return TASK_WORKING.includes(status) && task.dueDate && task.dueDate < isoDay(today) ? "en_retard" : status;
}

// A task of before the ten statuses reads as it would have been written now:
// open is sent when it had a number, to send otherwise.
function storedStatus(task) {
  if (task?.status === "ouverte") {
    return task.phone ? "envoyee" : "a_envoyer";
  }
  return LEGACY_TASK_STATUSES[task?.status] ?? task?.status;
}

function upgradeTask(task) {
  if (task) {
    task.status = storedStatus(task);
  }
  return task;
}

function upgraded(book) {
  const upgrade = (state) => {
    for (const anomaly of state.anomalies ?? []) {
      upgradeTask(anomaly.task);
    }
    return state;
  };
  return Object.freeze({
    load: async () => upgrade(await book.load()),
    change: (fn) => book.change((state) => fn(upgrade(state)))
  });
}

// The message that gives the task to its person on WhatsApp.
// In the person's language (languages.js): the greeting and how to answer;
// what the direction wrote stays as it wrote it.
export function taskMessageText(anomaly, answers = [], { language = "fr" } = {}) {
  const { task } = anomaly;
  // A linked task says what the tasks it waited for found.
  const known = answers.length > 0 ? `\n\nCe qu'on sait déjà : ${answers.map((answer) => `tâche n° ${answer.number} (${answer.fact}) : ${answer.result}`).join(" ; ")}.` : "";
  const what = `${anomaly.fact}${task.instruction ? ` — ${task.instruction}` : ""}`;
  const opening = {
    darija: `Salam${task.person ? ` ${task.person}` : ""}, l'idara 3tatek lmohima ${anomaly.number} : ${what}. Khassha tsala 9bel ${frenchDay(task.dueDate)}.`,
    arabe: `السلام${task.person ? ` ${task.person}` : ""}، الإدارة عطاتك المهمة ${anomaly.number} : ${what}. خاصها تسالا قبل ${frenchDay(task.dueDate)}.`
  }[language] ?? `Bonjour${task.person ? ` ${task.person}` : ""}, la direction vous confie la tâche n° ${anomaly.number} (${anomaly.source === "instruction" ? "priorité" : "gravité"} ${anomaly.severity ?? "moyenne"}) : ${what}. À régler avant le ${frenchDay(task.dueDate)}.`;
  return `${opening}${known}\n\n${saidIn("consigne", language, { number: anomaly.number })}`;
}

// The sources whose facts sync reads, beside the workshop book: what their
// journal says when an alert is found and when its fact is gone.
const SOURCE_TEXTS = Object.freeze({
  atelier: { found: "Anomalie détectée au carnet d'atelier.", gone: "Le carnet ne la signale plus : anomalie levée." },
  commercial: { found: "Alerte commerciale relevée sur les documents émis.", gone: "Les documents ne la montrent plus : alerte levée." },
  stock: { found: "Alerte de stock relevée au registre de stock.", gone: "Le registre de stock ne la montre plus : alerte levée." },
  budget: { found: "Alerte budgétaire relevée sur la caisse et les budgets de la direction.", gone: "La caisse ne la montre plus : alerte levée." },
  planning: { found: "Date promise intenable d'après la charge de l'atelier.", gone: "La charge de l'atelier permet de nouveau la date promise : alerte levée." },
  rh: { found: "Alerte RH relevée au carnet RH.", gone: "Le carnet RH ne la montre plus : alerte levée." },
  administratif: { found: "Alerte relevée au registre administratif.", gone: "Le registre administratif ne la montre plus : alerte levée." },
  anticipation: { found: "Risque de retard relevé avant la date (delay-risks.js).", gone: "Le risque n'est plus là : alerte levée." }
});

export class ImprovementError extends Error {
  constructor(message, code) {
    super(message);
    this.name = "ImprovementError";
    this.code = code;
  }
}

const EMPTY = Object.freeze({ anomalies: [], rules: [], notified: {} });

export function createMemoryImprovementBook({ clock = () => new Date() } = {}) {
  return createImprovementBook({ book: createMemoryJsonBook(EMPTY), clock });
}

export function createFileImprovementBook({ path = DEFAULT_IMPROVEMENT_PATH, clock = () => new Date() } = {}) {
  return createImprovementBook({ book: createFileJsonBook(path, EMPTY), clock });
}

function createImprovementBook({ book: stored, clock }) {
  const book = upgraded(stored);
  const now = () => clock().toISOString();
  const find = (list, reference, label, code) => {
    const found = list.find((entry) => entry.id === reference || String(entry.number) === String(reference));
    if (!found) {
      throw new ImprovementError(`${label} n° ${reference} introuvable.`, code);
    }
    return found;
  };
  const nextNumber = (list) => list.reduce((max, entry) => Math.max(max, entry.number ?? 0), 0) + 1;

  return Object.freeze({
    // The workshop book read afresh: a step blocked or late that has no open
    // anomaly gets one; an open anomaly whose step is back on track is lifted.
    // Returns the anomalies just found, for their agent to analyse.
    //
    // The commercial alerts (commercial-alerts.js), the stock alerts
    // (stock-book.js), the budget alerts (budget-book.js) and the promises
    // the workshop cannot hold (workshop-capacity.js) come with it when
    // given; only the sources given are lifted, so a read of the workshop
    // alone never lifts one of them.
    async sync(orders, sources = {}) {
      const given = Object.entries(sources).filter(([source, facts]) => SOURCE_TEXTS[source] && Array.isArray(facts));
      const facts = [...workshopFacts(orders), ...given.flatMap(([, entries]) => entries)];
      const managed = new Set(["atelier", ...given.map(([source]) => source)]);
      return book.change((state) => {
        const at = now();
        const found = [];
        for (const fact of facts) {
          const open = state.anomalies.find((entry) => entry.key === fact.key && entry.status !== "levee");
          // A false alarm stays dismissed while the book keeps showing the
          // same fact; once the fact is gone, a new one is a new anomaly.
          const dismissed = state.anomalies.some((entry) => entry.key === fact.key && ((entry.falseAlarm && !entry.falseAlarm.endedAt) || entry.heldUntilGone));
          if (!open && !dismissed) {
            const anomaly = { id: randomUUID(), number: nextNumber(state.anomalies), ...fact, severity: fact.severity ?? (fact.kind === "blocage" ? "haute" : "moyenne"), status: "a_analyser", detectedAt: at, journal: [{ at, by: "director", text: (SOURCE_TEXTS[fact.source] ?? SOURCE_TEXTS.atelier).found }] };
            state.anomalies.push(anomaly);
            found.push(Object.freeze({ ...anomaly }));
          } else if (open && ["planning", "commercial", "rh", "administratif", "anticipation"].includes(fact.source) && open.fact !== fact.fact) {
            // The estimated end moves with the workshop's load, a file gets
            // completed, an amount is invoiced: the open alert says what is
            // true today, not what was first found.
            open.fact = fact.fact;
          }
        }
        const current = new Set(facts.map((fact) => fact.key));
        for (const anomaly of state.anomalies) {
          if (!managed.has(anomaly.source) || current.has(anomaly.key)) {
            continue;
          }
          if (anomaly.falseAlarm && !anomaly.falseAlarm.endedAt) {
            anomaly.falseAlarm.endedAt = at;
          }
          if (anomaly.heldUntilGone) {
            anomaly.heldUntilGone = false;
          }
          if (anomaly.status !== "levee") {
            anomaly.status = "levee";
            anomaly.liftedAt = at;
            anomaly.journal.push({ at, by: "director", text: (SOURCE_TEXTS[anomaly.source] ?? SOURCE_TEXTS.atelier).gone });
            // A task given for it is resolved by the book; the direction
            // still confirms its closure.
            if (anomaly.task && ["ouverte", "prise_en_charge"].includes(anomaly.task.status)) {
              Object.assign(anomaly.task, { status: "resolue", resolvedAt: at, resolvedBy: "carnet d'atelier", resolution: "Le carnet d'atelier ne la signale plus." });
              anomaly.journal.push({ at, by: "director", text: "Tâche résolue d'après le carnet : à confirmer par la direction." });
            }
          }
        }
        return found;
      });
    },

    // A problem the direction reports, outside the workshop book: a complaint,
    // a supplier late, a payment forgotten.
    async report({ fact, area = "autre", orderNumber = "", agent = "director", severity = "moyenne", by = "direction" }) {
      if (!text(fact)) {
        throw new ImprovementError("Décrire ce qui s'est passé.", "IMPROVEMENT_FACT_MISSING");
      }
      if (!SEVERITIES[severity]) {
        throw new ImprovementError(`Gravité attendue : ${Object.keys(SEVERITIES).join(", ")}.`, "IMPROVEMENT_SEVERITY_UNKNOWN");
      }
      return book.change((state) => {
        const at = now();
        const anomaly = {
          id: randomUUID(),
          number: nextNumber(state.anomalies),
          key: `signalee:${randomUUID()}`,
          source: "signalee",
          kind: text(area) || "autre",
          fact: text(fact),
          orderNumber: text(orderNumber),
          client: "",
          step: null,
          owner: text(agent) || "director",
          severity,
          status: "a_analyser",
          detectedAt: at,
          journal: [{ at, by: text(by) || "direction", text: "Anomalie signalée." }]
        };
        state.anomalies.push(anomaly);
        return Object.freeze({ ...anomaly });
      });
    },

    // A task of an instruction of the direction (CDC section 3): no anomaly
    // behind it. Tasks of one instruction form a group; a task depending on
    // others waits « à valider » until they are finished, then is prepared
    // with what they found (releaseLinked). A task for a client is a message
    // to write once the others answered: always validated, never a team task.
    async createTask({ fact, agent, person = "", phone = "", dueDate, severity = "moyenne", instruction = "", orderNumber = "", by = "direction", validated = true, group = null, dependsOn = [], client = false }) {
      const due = isoDay(dueDate);
      if (!text(fact)) {
        throw new ImprovementError("Dire ce que la tâche demande.", "IMPROVEMENT_FACT_MISSING");
      }
      if (!due) {
        throw new ImprovementError("Donner une échéance lisible (JJ/MM/AAAA).", "IMPROVEMENT_DUE_DATE_INVALID");
      }
      if (!SEVERITIES[severity]) {
        throw new ImprovementError(`Priorité attendue : ${Object.keys(SEVERITIES).join(", ")}.`, "IMPROVEMENT_SEVERITY_UNKNOWN");
      }
      if (!text(agent)) {
        throw new ImprovementError("Dire à quel métier la tâche est confiée.", "IMPROVEMENT_ASSIGNEE_MISSING");
      }
      return book.change((state) => {
        const needs = [...new Set((dependsOn ?? []).map(Number))];
        for (const number of needs) {
          if (!state.anomalies.some((entry) => entry.number === number && entry.task)) {
            throw new ImprovementError(`La tâche n° ${number} dont elle dépend n'existe pas.`, "IMPROVEMENT_TASK_DEPENDENCY_UNKNOWN");
          }
        }
        const done = (number) => ["terminee", "verifiee"].includes(state.anomalies.find((entry) => entry.number === number)?.task?.status);
        const waitingFor = needs.filter((number) => !done(number));
        const at = now();
        const number = nextNumber(state.anomalies);
        const status = client || waitingFor.length > 0 || (!validated && text(phone)) ? "a_valider" : "a_envoyer";
        const anomaly = {
          id: randomUUID(),
          number,
          key: `instruction:${randomUUID()}`,
          source: "instruction",
          kind: "tache",
          fact: text(fact),
          orderNumber: text(orderNumber),
          client: "",
          step: null,
          owner: text(agent),
          severity,
          status: "analysee",
          detectedAt: at,
          ...(group ? { group: { id: text(group.id) || String(number), instruction: text(group.instruction).slice(0, 1000) } } : {}),
          task: {
            agent: text(agent), person: text(person), phone: text(phone), dueDate: due, instruction: text(instruction), status, assignedBy: by, assignedAt: at, proofs: [],
            ...(needs.length > 0 ? { dependsOn: needs, waitingFor } : {}),
            ...(client ? { client: true } : {})
          },
          journal: [{ at, by, text: `Tâche créée à partir de l'instruction de la direction, confiée à ${text(person) || text(agent)} pour le ${frenchDay(due)}${waitingFor.length > 0 ? ` ; elle attend la fin des tâches n° ${waitingFor.join(", ")}` : ""}.` }]
        };
        state.anomalies.push(anomaly);
        return Object.freeze({ ...anomaly, task: Object.freeze({ ...anomaly.task }) });
      });
    },

    // A task finished (or verified): the tasks waiting for it are told, and
    // those that wait for nothing more come back, each with what the tasks it
    // depended on found, to be prepared.
    async releaseLinked(reference) {
      return book.change((state) => {
        const finished = find(state.anomalies, reference, "Tâche", "IMPROVEMENT_ANOMALY_NOT_FOUND");
        if (!["terminee", "verifiee"].includes(finished.task?.status)) {
          return [];
        }
        const ready = [];
        const at = now();
        for (const anomaly of state.anomalies) {
          const task = anomaly.task;
          if (!task?.waitingFor?.includes(finished.number)) {
            continue;
          }
          task.waitingFor = task.waitingFor.filter((number) => number !== finished.number);
          anomaly.journal.push({ at, by: "cockpit", text: `La tâche n° ${finished.number} est terminée${task.waitingFor.length > 0 ? ` ; elle attend encore les tâches n° ${task.waitingFor.join(", ")}` : " : la tâche peut être préparée"}.` });
          if (task.waitingFor.length === 0 && task.status === "a_valider") {
            ready.push(anomaly.number);
          }
        }
        return ready.map((number) => linkedView(state.anomalies, number));
      });
    },

    // The direction's choice on a task waiting for a task that will not finish
    // as planned (linkedTroubles): « attendre » keeps waiting and stops the
    // alert; « sans » prepares it without the tasks in trouble, with what the
    // others found; « annuler » drops it. Returns the task, and whether it is
    // ready to be prepared.
    async decideLinked(reference, choice, { by = "direction", note = "" } = {}) {
      if (!LINKED_CHOICES.includes(choice)) {
        throw new ImprovementError(`Choix attendu : ${LINKED_CHOICES.join(", ")}.`, "IMPROVEMENT_LINKED_CHOICE_UNKNOWN");
      }
      return book.change((state) => {
        const anomaly = find(state.anomalies, reference, "Tâche", "IMPROVEMENT_ANOMALY_NOT_FOUND");
        const task = anomaly.task;
        if (task?.status !== "a_valider" || !(task.waitingFor?.length > 0)) {
          throw new ImprovementError(`La tâche n° ${anomaly.number} n'attend aucune autre tâche.`, "IMPROVEMENT_LINKED_NOT_WAITING");
        }
        const troubles = linkedTroubles(state.anomalies, anomaly.number, clock(), { all: true });
        const at = now();
        const why = text(note) ? ` (${text(note)})` : "";
        const told = (entries) => entries.map((entry) => `n° ${entry.number} ${entry.reason}`).join(" ; ");
        if (choice === "annuler") {
          delete anomaly.task;
          anomaly.status = "levee";
          anomaly.liftedAt = at;
          anomaly.journal.push({ at, by, text: `Tâche annulée par la direction${why}${troubles.length > 0 ? `, les tâches attendues n'ayant pas abouti : ${told(troubles)}` : ""}.` });
          return { anomaly: Object.freeze({ ...anomaly }), ready: false };
        }
        if (troubles.length === 0) {
          throw new ImprovementError(`Les tâches attendues par la tâche n° ${anomaly.number} suivent leur cours : rien à décider.`, "IMPROVEMENT_LINKED_NO_TROUBLE");
        }
        if (choice === "attendre") {
          task.waitAck = [...new Set([...(task.waitAck ?? []), ...troubles.map((entry) => entry.key)])];
          anomaly.journal.push({ at, by, text: `La direction attend : ${told(troubles)}${why}.` });
          return { anomaly: Object.freeze({ ...anomaly, task: Object.freeze({ ...task }) }), ready: false };
        }
        const dropped = troubles.map((entry) => entry.number);
        const kept = (task.dependsOn ?? []).filter((number) => !dropped.includes(number) && !(task.dropped ?? []).includes(number));
        if (task.client && kept.length === 0) {
          throw new ImprovementError("Un message au client s'écrit avec au moins une réponse : attendez, ou annulez la tâche.", "IMPROVEMENT_LINKED_CLIENT_NEEDS_ANSWER");
        }
        task.dropped = [...new Set([...(task.dropped ?? []), ...dropped])];
        task.waitingFor = task.waitingFor.filter((number) => !dropped.includes(number));
        anomaly.journal.push({ at, by, text: `Préparée sans ${dropped.length === 1 ? "la tâche" : "les tâches"} ${told(troubles)}${why}${task.waitingFor.length > 0 ? ` ; elle attend encore les tâches n° ${task.waitingFor.join(", ")}` : ""}.` });
        return { anomaly: linkedView(state.anomalies, anomaly.number), ready: task.waitingFor.length === 0 };
      });
    },

    // A task finished then reopened: the tasks that waited for it wait for it
    // again. Not yet validated, they lose what was prepared with its old
    // answer; already gone, they are told so the direction checks them.
    async reopenLinked(reference) {
      return book.change((state) => {
        const reopened = find(state.anomalies, reference, "Tâche", "IMPROVEMENT_ANOMALY_NOT_FOUND");
        const at = now();
        const touched = [];
        for (const anomaly of state.anomalies) {
          const task = anomaly.task;
          if (!task?.dependsOn?.includes(reopened.number) || (task.dropped ?? []).includes(reopened.number)) {
            continue;
          }
          if (task.status === "a_valider") {
            const wasPrepared = task.prepared === true;
            task.waitingFor = [...new Set([...(task.waitingFor ?? []), reopened.number])];
            delete task.prepared;
            anomaly.journal.push({ at, by: "cockpit", text: `La tâche n° ${reopened.number} est rouverte : ${wasPrepared ? "ce qui avait été préparé avec son ancienne réponse est retiré, et la" : "la"} tâche sera préparée quand elle sera de nouveau terminée.` });
            touched.push(Object.freeze({ number: anomaly.number, state: "reprise", wasPrepared, client: task.client === true }));
          } else {
            anomaly.journal.push({ at, by: "cockpit", text: `La tâche n° ${reopened.number} est rouverte alors que cette tâche est déjà partie : elle reposait sur son ancienne réponse, à vérifier.` });
            touched.push(Object.freeze({ number: anomaly.number, state: "partie", client: task.client === true, fact: anomaly.fact }));
          }
        }
        return touched;
      });
    },

    // A task waiting for nothing, with what the tasks it depended on found.
    async linked(reference) {
      const state = await book.load();
      return linkedView(state.anomalies, find(state.anomalies, reference, "Tâche", "IMPROVEMENT_ANOMALY_NOT_FOUND").number);
    },

    // A line of a task's history, and whether its message was prepared.
    async taskNote(reference, line, { by = "cockpit", prepared = null } = {}) {
      return book.change((state) => {
        const anomaly = find(state.anomalies, reference, "Tâche", "IMPROVEMENT_ANOMALY_NOT_FOUND");
        anomaly.journal.push({ at: now(), by, text: text(line) });
        if (prepared !== null && anomaly.task) {
          anomaly.task.prepared = prepared === true;
        }
        return Object.freeze({ ...anomaly });
      });
    },

    // The agent's analysis: the cause, and either a new rule proposed to the
    // direction or an active rule this anomaly falls under (then the rule did
    // not hold, and it is counted).
    async analyse(reference, { cause, rule = null, existingRule = "", by }) {
      if (!text(cause)) {
        throw new ImprovementError("Donner la cause de l'anomalie.", "IMPROVEMENT_CAUSE_MISSING");
      }
      if (!existingRule && !(text(rule?.title) && text(rule?.action))) {
        throw new ImprovementError("Proposer une règle (titre, quand, action) ou citer la règle existante.", "IMPROVEMENT_RULE_MISSING");
      }
      return book.change((state) => {
        const at = now();
        const anomaly = find(state.anomalies, reference, "Anomalie", "IMPROVEMENT_ANOMALY_NOT_FOUND");
        let target;
        if (existingRule) {
          target = find(state.rules, existingRule, "Règle", "IMPROVEMENT_RULE_NOT_FOUND");
          if (target.status === "active") {
            target.recurrences = [...(target.recurrences ?? []), { at, anomaly: anomaly.number }];
            target.journal.push({ at, by, text: `L'anomalie n° ${anomaly.number} est revenue alors que la règle était active : à renforcer.` });
          } else {
            target.journal.push({ at, by, text: `Concerne aussi l'anomalie n° ${anomaly.number}.` });
          }
          target.anomalies = [...new Set([...(target.anomalies ?? []), anomaly.number])];
        } else {
          target = {
            id: randomUUID(),
            number: nextNumber(state.rules),
            title: text(rule.title),
            trigger: text(rule.trigger),
            action: text(rule.action),
            owner: text(rule.owner) || by,
            status: "proposee",
            proposedBy: by,
            proposedAt: at,
            anomalies: [anomaly.number],
            recurrences: [],
            journal: [{ at, by, text: `Proposée après l'anomalie n° ${anomaly.number}.` }]
          };
          state.rules.push(target);
        }
        anomaly.cause = text(cause);
        anomaly.rule = target.number;
        anomaly.analysedBy = by;
        anomaly.analysedAt = at;
        if (anomaly.status === "a_analyser") {
          anomaly.status = "analysee";
        }
        anomaly.journal.push({ at, by, text: `Cause : ${anomaly.cause}. Règle n° ${target.number}${existingRule ? " (existante)" : " proposée"}.` });
        return Object.freeze({ anomaly: Object.freeze({ ...anomaly }), rule: Object.freeze({ ...target }) });
      });
    },

    // Only the direction validates, refuses or withdraws a rule.
    async decide(reference, decision, { by = "direction", note = "" } = {}) {
      const next = { valider: "active", refuser: "refusee", retirer: "retiree" }[decision];
      if (!next) {
        throw new ImprovementError("Décision attendue : valider, refuser ou retirer.", "IMPROVEMENT_DECISION_UNKNOWN");
      }
      return book.change((state) => {
        const rule = find(state.rules, reference, "Règle", "IMPROVEMENT_RULE_NOT_FOUND");
        const allowed = { valider: ["proposee"], refuser: ["proposee"], retirer: ["active"] }[decision];
        if (!allowed.includes(rule.status)) {
          throw new ImprovementError(`La règle n° ${rule.number} est ${RULE_STATUSES[rule.status]} : on ne peut pas la ${decision === "retirer" ? "retirer" : decision}.`, "IMPROVEMENT_DECISION_INVALID");
        }
        const at = now();
        rule.status = next;
        rule.decidedBy = by;
        rule.decidedAt = at;
        rule.journal.push({ at, by, text: `${{ active: "Validée", refusee: "Refusée", retiree: "Retirée" }[next]} par la direction${text(note) ? ` : ${text(note)}` : ""}.` });
        return Object.freeze({ ...rule });
      });
    },

    // A reported anomaly is lifted by hand once it is dealt with; the workshop's
    // own are lifted when the book no longer shows them. Lifted by the
    // direction, its task is closed with it.
    async lift(reference, { by = "direction" } = {}) {
      return book.change((state) => {
        const anomaly = find(state.anomalies, reference, "Anomalie", "IMPROVEMENT_ANOMALY_NOT_FOUND");
        const at = now();
        if (anomaly.status !== "levee") {
          anomaly.status = "levee";
          anomaly.liftedAt = at;
          anomaly.journal.push({ at, by, text: "Anomalie levée." });
        }
        // A commercial, stock, budget, planning or RH alert dealt with stays so
        // while the documents, the registers or the cash book show the same
        // fact (a duplicate name cannot be unwritten; a material ordered is
        // still low until it arrives).
        if (["commercial", "stock", "budget", "planning", "rh", "administratif"].includes(anomaly.source)) {
          anomaly.heldUntilGone = true;
        }
        if (anomaly.task && anomaly.task.status !== "verifiee") {
          Object.assign(anomaly.task, { status: "verifiee", closedAt: at, closedBy: by });
        }
        return Object.freeze({ ...anomaly });
      });
    },

    // The direction says an alert was wrong (a date entered late, a step
    // finished but not ticked): it leaves the anomalies, is counted among the
    // pilot's false alarms, and its task, if any, is closed.
    async dismiss(reference, { note = "", by = "direction" } = {}) {
      if (!text(note)) {
        throw new ImprovementError("Dire pourquoi c'est une fausse alerte.", "IMPROVEMENT_FALSE_ALARM_NOTE_MISSING");
      }
      return book.change((state) => {
        const anomaly = find(state.anomalies, reference, "Anomalie", "IMPROVEMENT_ANOMALY_NOT_FOUND");
        if (anomaly.falseAlarm) {
          throw new ImprovementError(`L'anomalie n° ${anomaly.number} est déjà marquée fausse alerte.`, "IMPROVEMENT_FALSE_ALARM_ALREADY");
        }
        const at = now();
        anomaly.falseAlarm = { at, by, note: text(note) };
        if (anomaly.status !== "levee") {
          anomaly.status = "levee";
          anomaly.liftedAt = at;
        }
        if (anomaly.task && anomaly.task.status !== "verifiee") {
          Object.assign(anomaly.task, { status: "verifiee", closedAt: at, closedBy: by });
        }
        anomaly.journal.push({ at, by, text: `Fausse alerte : ${text(note)}.` });
        return Object.freeze({ ...anomaly });
      });
    },

    // The direction gives the anomaly to a trade (agent) and a person, with a
    // deadline. Given again, it goes to the new person, open again.
    // Given by a person in the cockpit, it is to send; prepared by an agent
    // with a number to write to, it waits for a person's validation first.
    async assign(reference, { agent, person = "", phone = "", dueDate, severity = "", instruction = "", by = "direction", validated = true }) {
      const due = isoDay(dueDate);
      if (!due) {
        throw new ImprovementError("Donner une échéance lisible (JJ/MM/AAAA).", "IMPROVEMENT_DUE_DATE_INVALID");
      }
      if (severity && !SEVERITIES[severity]) {
        throw new ImprovementError(`Gravité attendue : ${Object.keys(SEVERITIES).join(", ")}.`, "IMPROVEMENT_SEVERITY_UNKNOWN");
      }
      if (!text(agent)) {
        throw new ImprovementError("Dire à quel métier la tâche est confiée.", "IMPROVEMENT_ASSIGNEE_MISSING");
      }
      return book.change((state) => {
        const anomaly = find(state.anomalies, reference, "Anomalie", "IMPROVEMENT_ANOMALY_NOT_FOUND");
        if (anomaly.task?.status === "verifiee") {
          throw new ImprovementError(`La tâche n° ${anomaly.number} est vérifiée et clôturée : rouvrez-la d'abord.`, "IMPROVEMENT_TASK_CLOSED");
        }
        const at = now();
        if (severity) {
          anomaly.severity = severity;
        }
        const status = !validated && text(phone) ? "a_valider" : "a_envoyer";
        anomaly.task = { agent: text(agent), person: text(person), phone: text(phone), dueDate: due, instruction: text(instruction), status, assignedBy: by, assignedAt: at, proofs: [] };
        anomaly.journal.push({ at, by, text: `Tâche confiée à ${text(person) || text(agent)} pour le ${frenchDay(due)}${text(instruction) ? ` : ${text(instruction)}` : ""}${status === "a_valider" ? " (à valider avant l'envoi)" : ""}.` });
        return Object.freeze({ ...anomaly, task: Object.freeze({ ...anomaly.task }) });
      });
    },

    // The task moves (TASK_MOVES): validated, handed over, accepted, in
    // progress, blocked (saying why), finished with its proof (what was done,
    // or a photo or document), verified by the direction, or opened again
    // (saying why). A file given with any move is kept among its proofs.
    async updateTask(reference, asked, { note = "", by = "direction", proof = null } = {}) {
      const action = TASK_ACTION_ALIASES[asked] ?? asked;
      if (!TASK_MOVES[action] || action === "recue") {
        throw new ImprovementError(`Action attendue : ${Object.keys(TASK_MOVES).filter((move) => move !== "recue").join(", ")}.`, "IMPROVEMENT_TASK_ACTION_UNKNOWN");
      }
      if (["bloquee", "rouvrir"].includes(action) && !text(note)) {
        throw new ImprovementError(action === "bloquee" ? "Dire ce qui bloque la tâche." : "Dire pourquoi la tâche est rouverte.", "IMPROVEMENT_TASK_NOTE_MISSING");
      }
      // Reading a message, or a bare « c'est fait », proves nothing: what was
      // done is said, or shown by a photo or a document.
      if (action === "terminee" && !text(note) && !proof) {
        throw new ImprovementError("Une preuve est demandée : dire ce qui a été fait, ou joindre une photo ou un document.", "IMPROVEMENT_TASK_PROOF_MISSING");
      }
      return book.change((state) => {
        const anomaly = find(state.anomalies, reference, "Anomalie", "IMPROVEMENT_ANOMALY_NOT_FOUND");
        const task = anomaly.task;
        if (!task) {
          throw new ImprovementError(`L'anomalie n° ${anomaly.number} n'est confiée à personne : assignez-la d'abord.`, "IMPROVEMENT_TASK_NOT_ASSIGNED");
        }
        if (!TASK_MOVES[action].includes(task.status)) {
          throw new ImprovementError(`La tâche n° ${anomaly.number} est ${TASK_STATUSES[task.status]}.`, "IMPROVEMENT_TASK_MOVE_INVALID");
        }
        const at = now();
        const said = text(note);
        task.proofs ??= [];
        if (proof || (action === "terminee" && said)) {
          task.proofs.push({ at, by, text: action === "terminee" ? said : "", ...(proof ? { file: { id: String(proof.id), name: text(proof.name) || "preuve", mimeType: text(proof.mimeType) } } : {}) });
        }
        if (action === "valider") {
          Object.assign(task, { status: "a_envoyer", validatedAt: at, validatedBy: by });
        } else if (action === "envoyee") {
          Object.assign(task, { status: "envoyee", sentAt: at, sentBy: by, sentVia: said || "remise en main propre" });
        } else if (action === "acceptee") {
          Object.assign(task, { status: "acceptee", takenAt: at, takenBy: by });
        } else if (action === "en_cours") {
          Object.assign(task, { status: "en_cours", startedAt: task.startedAt ?? at, blockedReason: undefined });
        } else if (action === "bloquee") {
          Object.assign(task, { status: "bloquee", blockedAt: at, blockedBy: by, blockedReason: said });
        } else if (action === "terminee") {
          Object.assign(task, { status: "terminee", resolvedAt: at, resolvedBy: by, resolution: said || `${proof?.name ?? "pièce"} jointe` });
        } else if (action === "verifiee") {
          Object.assign(task, { status: "verifiee", closedAt: at, closedBy: by });
          if (anomaly.status !== "levee") {
            anomaly.status = "levee";
            anomaly.liftedAt = at;
          }
        } else {
          Object.assign(task, { status: "en_cours", reopenedAt: at, reopenedBy: by, reopenReason: said });
          // Kept as history: no longer what the task found.
          task.proofs = task.proofs.map((entry) => ({ ...entry, replaced: true }));
          if (anomaly.status === "levee" && anomaly.source === "signalee") {
            anomaly.status = anomaly.cause ? "analysee" : "a_analyser";
          }
        }
        const file = proof ? ` (pièce jointe : ${text(proof.name) || "preuve"})` : "";
        const detail = !said ? "" : action === "envoyee" ? ` (${said})` : ["bloquee", "terminee", "verifiee", "rouvrir"].includes(action) ? ` : ${said}` : "";
        anomaly.journal.push({ at, by, text: `${TASK_MOVE_TEXTS[action]}${detail}${file}.${action === "terminee" ? " À vérifier par la direction." : ""}` });
        return Object.freeze({ ...anomaly, task: Object.freeze({ ...task }) });
      });
    },

    // The task's message left on WhatsApp (Meta took it): sent, with the
    // message's id for Meta's receipts. A message held behind the template
    // is found by its inbox line when it leaves.
    async taskSent(reference, { messageId = null, by = "direction", lineId = null } = {}) {
      return book.change((state) => {
        const anomaly = lineId ? state.anomalies.find((entry) => entry.task?.heldLine === lineId) : find(state.anomalies, reference, "Anomalie", "IMPROVEMENT_ANOMALY_NOT_FOUND");
        if (!anomaly) {
          return null;
        }
        const task = anomaly.task;
        if (!task || !["a_valider", "a_envoyer"].includes(task.status)) {
          return task ? Object.freeze({ ...anomaly, task: Object.freeze({ ...task }) }) : null;
        }
        const at = now();
        Object.assign(task, { status: "envoyee", sentAt: at, sentBy: by, sentVia: "WhatsApp", messageId });
        anomaly.journal.push({ at, by, text: `Tâche envoyée sur WhatsApp à ${task.person || task.phone}.` });
        return Object.freeze({ ...anomaly, task: Object.freeze({ ...task }) });
      });
    },

    // Outside the person's 24-hour window, the approved template went first:
    // the task stays to send, and leaves when the person answers.
    async taskHeld(reference, lineId) {
      return book.change((state) => {
        const anomaly = find(state.anomalies, reference, "Anomalie", "IMPROVEMENT_ANOMALY_NOT_FOUND");
        if (!anomaly.task || !["a_valider", "a_envoyer"].includes(anomaly.task.status)) {
          return Object.freeze({ ...anomaly });
        }
        Object.assign(anomaly.task, { status: "a_envoyer", heldLine: lineId });
        anomaly.journal.push({ at: now(), by: "WhatsApp", text: `Modèle WhatsApp envoyé : la tâche part dès que ${anomaly.task.person || anomaly.task.phone} répond.` });
        return Object.freeze({ ...anomaly, task: Object.freeze({ ...anomaly.task }) });
      });
    },

    // Meta's receipt for a task's message: delivered makes it received;
    // read is only noted, never taken for a proof.
    async taskReceipt(messageId, { status, at = now(), error = "" } = {}) {
      if (!messageId || !["delivered", "read", "failed"].includes(status)) {
        return null;
      }
      return book.change((state) => {
        const anomaly = state.anomalies.find((entry) => entry.task?.messageId === messageId);
        if (!anomaly) {
          return null;
        }
        const task = anomaly.task;
        if (status === "failed") {
          // Not taken by the person: back to « à envoyer », to give by
          // another way or to send again once the number is checked.
          if (["envoyee", "recue"].includes(task.status)) {
            task.status = "a_envoyer";
            task.deliveryFailedAt = at;
            anomaly.journal.push({ at, by: "WhatsApp", text: `Message non livré à ${task.person || task.phone}${error ? ` : ${error}` : ""}. Tâche à remettre autrement, ou à renvoyer après avoir vérifié le numéro.` });
          }
          return Object.freeze({ ...anomaly, task: Object.freeze({ ...task }) });
        }
        if (!task.deliveredAt) {
          task.deliveredAt = at;
          anomaly.journal.push({ at, by: "WhatsApp", text: `Message reçu sur le téléphone de ${task.person || task.phone}.` });
        }
        if (status === "read" && !task.readAt) {
          task.readAt = at;
          anomaly.journal.push({ at, by: "WhatsApp", text: "Message lu (la lecture n'est pas une preuve d'exécution)." });
        }
        if (task.status === "envoyee") {
          task.status = "recue";
        }
        return Object.freeze({ ...anomaly, task: Object.freeze({ ...task }) });
      });
    },

    // An attribution an agent prepared, refused by the direction: the
    // anomaly is given to nobody again.
    async refuseTask(reference, { reason = "", by = "direction" } = {}) {
      return book.change((state) => {
        const anomaly = find(state.anomalies, reference, "Anomalie", "IMPROVEMENT_ANOMALY_NOT_FOUND");
        if (anomaly.task?.status !== "a_valider") {
          return Object.freeze({ ...anomaly });
        }
        delete anomaly.task;
        anomaly.journal.push({ at: now(), by, text: `Attribution refusée${text(reason) ? ` : ${text(reason)}` : ""}.` });
        // A task of an instruction has no anomaly behind it: refused, it is gone.
        if (anomaly.source === "instruction") {
          anomaly.status = "levee";
          anomaly.liftedAt = now();
        }
        return Object.freeze({ ...anomaly });
      });
    },

    // The notices not yet sent, among those given; marked sent at once, so
    // two sweeps never send the same one.
    async claimNotices(keys) {
      return book.change((state) => {
        state.notified ??= {};
        const fresh = keys.filter((key) => state.notified[key] === undefined);
        for (const key of fresh) {
          state.notified[key] = now();
        }
        return fresh;
      });
    },

    async state() {
      return book.load();
    },

    // The rules in force, for the agents' instructions: an agent gets its own
    // and the Director gets all of them.
    async activeRules(agent = null) {
      return (await book.load()).rules.filter((rule) => rule.status === "active" && (!agent || agent === "director" || rule.owner === agent));
    }
  });
}

// What the workshop book says is wrong: a blocked step, a step past its planned
// date. One fact per order, step and kind, so a late step stays one anomaly
// however many times the book is read.
function workshopFacts(orders) {
  const facts = [];
  for (const order of orders ?? []) {
    for (const step of order.steps ?? []) {
      const base = { source: "atelier", orderNumber: String(order.number), client: order.client ?? "", step: step.id, owner: step.id === "approvisionnement" ? "purchasing" : "production" };
      if (step.status === "bloquee") {
        facts.push({ ...base, key: `atelier:${order.number}:${step.id}:blocage`, kind: "blocage", fact: `BC ${order.number} (${order.client}) : ${step.label} bloquée : ${step.note}` });
      }
      if (step.late) {
        facts.push({ ...base, key: `atelier:${order.number}:${step.id}:retard`, kind: "retard", fact: `BC ${order.number} (${order.client}) : ${step.label} prévue le ${frenchDay(step.plannedDate)}, pas terminée` });
      }
    }
    // A réserve written at the delivery is the SAV's until the team lifts it.
    for (const reserve of order.reserves ?? []) {
      if (reserve.status === "ouverte") {
        facts.push({ source: "atelier", orderNumber: String(order.number), client: order.client ?? "", step: "livraison_installation", owner: "after_sales", severity: "haute", key: `atelier:${order.number}:reserve:${reserve.number}`, kind: "reserve_livraison", reference: reserve.deliveryNote ? `BL ${reserve.deliveryNote}` : "", fact: `BC ${order.number} (${order.client}) : réserve n° ${reserve.number} à la livraison${reserve.deliveryNote ? ` (bon de livraison n° ${reserve.deliveryNote})` : ""}, ${reserve.source === "client" ? "écrite par le client à la signature" : "notée par l'équipe"} : ${reserve.text}` });
      }
    }
  }
  return facts;
}

// The anomalies as the direction follows them: what is open, given to nobody,
// late, and resolved but waiting for its closure to be confirmed.
// What the tasks a linked task depended on found: their resolution and the
// words of their proofs. A task reopened then finished again answers with its
// new words only (a proof older than the reopening, kept before proofs were
// marked, is left out by its date).
function linkedView(anomalies, number) {
  const anomaly = anomalies.find((entry) => entry.number === number);
  const dropped = anomaly.task?.dropped ?? [];
  const answers = (anomaly.task?.dependsOn ?? []).filter((needed) => !dropped.includes(needed)).map((needed) => {
    const before = anomalies.find((entry) => entry.number === needed);
    const said = [before?.task?.resolution, ...(before?.task?.proofs ?? []).filter((proof) => !proof.replaced && !(before.task.reopenedAt && proof.at < before.task.reopenedAt)).map((proof) => proof.text)].map((part) => String(part ?? "").trim()).filter(Boolean);
    return Object.freeze({ number: needed, fact: before?.fact ?? "", person: before?.task?.person ?? "", result: [...new Set(said)].join(" ; ") || "terminée sans précision", corrected: Boolean(before?.task?.reopenedAt) });
  });
  // The tasks the direction chose to do without: what they were to find.
  const without = dropped.map((needed) => Object.freeze({ number: needed, fact: anomalies.find((entry) => entry.number === needed)?.fact ?? "" }));
  return Object.freeze({ ...anomaly, task: Object.freeze({ ...anomaly.task }), answers: Object.freeze(answers), without: Object.freeze(without) });
}

// What the direction may choose on a task waiting for a task in trouble.
export const LINKED_CHOICES = Object.freeze(["attendre", "sans", "annuler"]);
export const LINKED_TROUBLES = Object.freeze({ refusee: "refusée", annulee: "annulée", bloquee: "bloquée", en_retard: "en retard", en_suspens: "en suspens" });

// A task waiting for others (CDC section 9: detect what blocks, escalate the
// exceptions): the tasks it waits for that will not finish as planned —
// refused or cancelled, blocked, late, or themselves waiting for one of those
// — and why. Those the direction chose to wait for are left out, unless all.
export function linkedTroubles(anomalies, reference, today = new Date(), { all = false } = {}, seen = new Set()) {
  const anomaly = anomalies.find((entry) => entry.number === Number(reference));
  const task = anomaly?.task;
  if (!task || task.status !== "a_valider" || !(task.waitingFor?.length > 0) || seen.has(anomaly.number)) {
    return [];
  }
  seen.add(anomaly.number);
  const acknowledged = new Set(task.waitAck ?? []);
  const troubles = [];
  for (const number of task.waitingFor) {
    const before = anomalies.find((entry) => entry.number === number);
    const other = before?.task;
    let trouble = null;
    let reason = "";
    if (!other) {
      const last = [...(before?.journal ?? [])].reverse().find((entry) => /refusée|annulée/i.test(entry.text ?? ""));
      trouble = /annulée/i.test(last?.text ?? "") ? "annulee" : "refusee";
      const said = trouble === "refusee" ? String(last?.text ?? "").split(" : ").slice(1).join(" : ").replace(/\.$/, "").trim() : "";
      reason = trouble === "annulee" ? "annulée par la direction" : `refusée${said ? ` : ${said}` : ""}`;
    } else if (other.status === "bloquee") {
      trouble = "bloquee";
      reason = `bloquée${other.blockedReason ? ` : ${other.blockedReason}` : ""}`;
    } else if (taskStatus(other, today) === "en_retard") {
      trouble = "en_retard";
      reason = `en retard, échéance le ${frenchDay(other.dueDate)}`;
    } else {
      const chain = linkedTroubles(anomalies, number, today, { all: true }, seen);
      if (chain.length > 0) {
        trouble = "en_suspens";
        reason = `en suspens, elle attend la tâche n° ${chain[0].number}, ${chain[0].reason}`;
      }
    }
    if (!trouble) {
      continue;
    }
    const key = `${number}:${trouble}`;
    if (all || !acknowledged.has(key)) {
      troubles.push(Object.freeze({ number, fact: before?.fact ?? "", person: other?.person ?? "", trouble, reason, key, acknowledged: acknowledged.has(key) }));
    }
  }
  return troubles;
}

// The instructions of the direction as one block each (CDC section 3): the
// sentence, its tasks T1, T2… with where each stands, what each waits for,
// and what holds one back. The instructions still open come first.
export function instructionGroups(anomalies, today = new Date()) {
  const groups = new Map();
  for (const anomaly of anomalies) {
    if (anomaly.source !== "instruction" || !anomaly.group?.id) {
      continue;
    }
    if (!groups.has(anomaly.group.id)) {
      groups.set(anomaly.group.id, []);
    }
    groups.get(anomaly.group.id).push(anomaly);
  }
  const finished = ["terminee", "verifiee", "annulee"];
  return [...groups.entries()].map(([id, members]) => {
    const sorted = [...members].sort((a, b) => a.number - b.number);
    const labels = new Map(sorted.map((anomaly, index) => [anomaly.number, `T${index + 1}`]));
    const tasks = sorted.map((anomaly) => Object.freeze({
      number: anomaly.number,
      label: labels.get(anomaly.number),
      fact: anomaly.fact,
      agent: anomaly.task?.agent ?? anomaly.owner ?? "",
      person: anomaly.task?.person ?? "",
      client: anomaly.task?.client === true,
      status: anomaly.task ? taskStatus(anomaly.task, today) : "annulee",
      dueDate: anomaly.task?.dueDate ?? "",
      waitingFor: Object.freeze((anomaly.task?.waitingFor ?? []).map((number) => labels.get(number) ?? `n° ${number}`)),
      dependsOn: Object.freeze((anomaly.task?.dependsOn ?? []).map((number) => labels.get(number) ?? `n° ${number}`)),
      dropped: Object.freeze((anomaly.task?.dropped ?? []).map((number) => labels.get(number) ?? `n° ${number}`)),
      troubles: Object.freeze(linkedTroubles(anomalies, anomaly.number, today, { all: true }).map((entry) => Object.freeze({ ...entry, label: labels.get(entry.number) ?? `n° ${entry.number}` })))
    }));
    const open = tasks.some((task) => !finished.includes(task.status));
    return Object.freeze({
      id,
      instruction: sorted.find((anomaly) => anomaly.group?.instruction)?.group.instruction ?? "",
      orderNumber: sorted.find((anomaly) => anomaly.orderNumber)?.orderNumber ?? "",
      createdAt: sorted[0].detectedAt,
      open,
      held: tasks.filter((task) => task.troubles.some((entry) => !entry.acknowledged)).map((task) => task.number),
      tasks: Object.freeze(tasks)
    });
  }).sort((a, b) => Number(b.open) - Number(a.open) || String(b.createdAt).localeCompare(String(a.createdAt)));
}

export function taskBoard(anomalies, today = new Date()) {
  const day = isoDay(today);
  const status = (anomaly) => storedStatus(anomaly.task);
  const live = anomalies.filter((anomaly) => anomaly.task ? status(anomaly) !== "verifiee" : anomaly.status !== "levee");
  const working = live.filter((anomaly) => anomaly.task && TASK_WORKING.includes(status(anomaly)));
  return Object.freeze({
    open: live,
    severe: live.filter((anomaly) => anomaly.severity === "haute"),
    unassigned: live.filter((anomaly) => !anomaly.task),
    late: working.filter((anomaly) => anomaly.task.dueDate < day),
    blocked: live.filter((anomaly) => anomaly.task && status(anomaly) === "bloquee"),
    toValidate: live.filter((anomaly) => anomaly.task && status(anomaly) === "a_valider"),
    toConfirm: live.filter((anomaly) => anomaly.task && status(anomaly) === "terminee")
  });
}

// The rules as an agent reads them in its instructions.
export function rulesInstruction(rules) {
  if (rules.length === 0) {
    return "";
  }
  return [
    "Règles d'amélioration continue validées par la direction (à appliquer sans exception ; signale quand une situation en déclenche une) :",
    ...rules.map((rule) => `- Règle n° ${rule.number} « ${rule.title} »${rule.trigger ? ` — quand : ${rule.trigger}` : ""} — action : ${rule.action}`)
  ].join("\n");
}

function isoDay(value) {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  }
  const french = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(value ?? "").trim());
  const iso = french ? `${french[3]}-${french[2]}-${french[1]}` : String(value ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    return null;
  }
  const date = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== iso ? null : iso;
}

export function frenchDay(iso) {
  const [year, month, day] = String(iso ?? "").split("-");
  return day ? `${day}/${month}/${year}` : "";
}

function text(value) {
  return typeof value === "string" ? value.trim() : "";
}
