import { isHoliday } from "./hr-book.js";

// The risks of a delay, told before the day (cahier des charges WhatsApp, P2
// « anticipation des retards »). From what the cockpit already holds:
//
// - a step due within two working days while the step before is not done;
// - the material of an order that comes too late: a supplier order expected
//   after the day the order needs it, still to validate a few days before, or
//   late already while that day comes;
// - a task tied to the order, due within two working days, that its person
//   has not taken yet;
// - a promise the workshop's load holds with one working day to spare or none.
//
// A risk is not a delay: it goes to Amélioration and the day's brief, never to
// anyone's WhatsApp. Its words follow what is true today, and it is lifted by
// itself when the risk is gone. Nothing is done for the direction.

export const RISK_DAYS = 2;
const TO_VALIDATE_DAYS = 5;
const TIGHT_MARGIN = 1;
const SUPPLY_STEP = "approvisionnement";
const DELIVERY_STEP = "livraison_installation";
const NOT_TAKEN = Object.freeze(["a_envoyer", "envoyee", "recue"]);

const french = (iso) => (iso ? iso.split("-").reverse().join("/") : "");
const addDays = (iso, days) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const isWorking = (iso, holidays) => new Date(`${iso}T00:00:00Z`).getUTCDay() !== 0 && !isHoliday(iso, holidays);

// The working days from today (excluded) to day (included): 0 for today.
export function workingDaysUntil(today, day, holidays = []) {
  if (!day || day <= today) {
    return 0;
  }
  let count = 0;
  for (let cursor = addDays(today, 1); cursor <= day; cursor = addDays(cursor, 1)) {
    if (isWorking(cursor, holidays)) {
      count += 1;
    }
  }
  return count;
}

const orderName = (order) => `BC n° ${order.number}${order.client ? ` (${order.client})` : ""}`;

function base(order, cause, extra = {}) {
  return {
    source: "anticipation",
    kind: "risque_retard",
    severity: "moyenne",
    owner: "production",
    orderNumber: String(order.number),
    client: order.client ?? "",
    reference: `BC n° ${order.number}`,
    key: `anticipation:${order.number}:${cause}`,
    risk: cause,
    ...extra
  };
}

// The day an order needs its material: its supply step's, or else the day of
// its first step not done.
function neededOn(order) {
  const steps = order.steps ?? [];
  const supply = steps.find((step) => step.id === SUPPLY_STEP && step.status !== "terminee");
  if (supply) {
    return supply.plannedDate ? { day: supply.plannedDate, label: supply.label } : null;
  }
  const next = steps.find((step) => step.status !== "terminee" && step.plannedDate);
  return next ? { day: next.plannedDate, label: next.label } : null;
}

// orders: the workshop book; schedule: workshopSchedule(…) or null;
// purchases: supplierOrdersOverview(…).orders or []; anomalies: the
// improvement book's; today: "YYYY-MM-DD" (Casablanca).
export function delayRiskFacts({ orders = [], schedule = null, purchases = [], anomalies = [], today, holidays = [] }) {
  const facts = [];
  for (const order of orders.filter((entry) => !entry.finished)) {
    const steps = order.steps ?? [];

    // 1. A step coming without the step before it done.
    for (const [index, step] of steps.entries()) {
      if (index === 0 || step.status !== "a_faire" || !step.plannedDate || step.late) {
        continue;
      }
      const left = workingDaysUntil(today, step.plannedDate, holidays);
      const before = steps.slice(0, index).reverse().find((candidate) => candidate.status !== "terminee");
      if (left <= RISK_DAYS && before) {
        facts.push({
          ...base(order, `etape:${step.id}`, { step: step.id }),
          fact: `${orderName(order)} : l'étape « ${step.label} » est prévue le ${french(step.plannedDate)}${left === 0 ? " (aujourd'hui)" : ` (dans ${left} jour${left > 1 ? "s" : ""} ouvrable${left > 1 ? "s" : ""})`}, mais l'étape « ${before.label} » n'est pas terminée${before.status === "bloquee" ? " : elle est bloquée" : before.status === "a_faire" ? " : elle n'a pas commencé" : ""}. Risque de retard : voir avec l'atelier s'il faut décaler « ${step.label} » ou renforcer « ${before.label} ».`
        });
        break;
      }
    }

    // 2. The material of the order.
    const needed = neededOn(order);
    if (needed) {
      const left = workingDaysUntil(today, needed.day, holidays);
      for (const purchase of purchases.filter((entry) => entry.open && String(entry.orderNumber ?? "") === String(order.number))) {
        const who = `la commande fournisseur n° ${purchase.number}${purchase.supplier ? ` (${purchase.supplier})` : ""}`;
        let words = null;
        if (purchase.status === "a_valider" && left <= TO_VALIDATE_DAYS) {
          words = `${who} attend encore votre validation, et l'étape « ${needed.label} » est prévue le ${french(needed.day)}`;
        } else if (purchase.late && left <= TO_VALIDATE_DAYS) {
          words = `${who} devait arriver le ${french(purchase.expectedDay)} et n'est pas reçue, pour l'étape « ${needed.label} » prévue le ${french(needed.day)}`;
        } else if (purchase.status !== "a_valider" && purchase.expectedDay && purchase.expectedDay > needed.day && purchase.awaited.length > 0) {
          words = `${who} est attendue le ${french(purchase.expectedDay)}, après l'étape « ${needed.label} » prévue le ${french(needed.day)}`;
        }
        if (words) {
          facts.push({
            ...base(order, `matiere:${purchase.number}`, { owner: "purchasing", step: SUPPLY_STEP }),
            fact: `${orderName(order)} : ${words}. Risque de retard : avancer la livraison avec le fournisseur, ou décaler l'étape.`
          });
        }
      }
    }

    // 4. A promise held with no room left.
    const planned = schedule?.orders?.find((entry) => entry.number === String(order.number) && !entry.extra);
    if (planned?.verdict === "tenable" && planned.promised && planned.end) {
      const margin = workingDaysUntil(planned.end, planned.promised, holidays);
      if (margin <= TIGHT_MARGIN) {
        facts.push({
          ...base(order, "marge", { step: DELIVERY_STEP }),
          fact: `${orderName(order)} : livraison promise le ${french(planned.promised)}, fin estimée le ${french(planned.end)} d'après la charge de l'atelier : ${margin === 0 ? "aucun jour" : "un jour ouvrable"} de marge. Risque de retard au moindre imprévu : surveiller ses étapes.`
        });
      }
    }
  }

  // 3. A task of an order, due soon, not taken yet.
  const open = new Set(orders.filter((entry) => !entry.finished).map((entry) => String(entry.number)));
  for (const anomaly of anomalies) {
    const task = anomaly.task;
    if (anomaly.source === "anticipation" || !task || !anomaly.orderNumber || !open.has(String(anomaly.orderNumber)) || !NOT_TAKEN.includes(task.status) || !task.dueDate) {
      continue;
    }
    const left = workingDaysUntil(today, task.dueDate, holidays);
    if (task.dueDate >= today && left <= RISK_DAYS) {
      const order = orders.find((entry) => String(entry.number) === String(anomaly.orderNumber));
      facts.push({
        ...base(order, `tache:${anomaly.number}`, { owner: task.agent || anomaly.owner || "production" }),
        fact: `${orderName(order)} : la tâche n° ${anomaly.number} (${anomaly.fact.slice(0, 80)}) est à régler avant le ${french(task.dueDate)}, et ${task.person || "la personne"} ne l'a pas encore acceptée. Risque de retard : la relancer, ou la confier à quelqu'un d'autre.`
      });
    }
  }
  return facts;
}
