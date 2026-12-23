import { owedOn } from "./business-analysis.js";
import { dayBalance, localDay } from "./cash-book.js";
import { linkedTroubles, taskBoard } from "./improvement-book.js";
import { DELIVERY_STEP } from "./workshop-capacity.js";

// The day's brief (cahier des charges de refonte, section 7, « tableau de bord
// intelligent »): what the direction reads on opening the cockpit — what to do
// first, the decisions waiting for it, the delays, the alerts, where the money
// and the orders stand, what Le Gérant recommends and what the team did.
//
// It is composed from the books only, as the scheduled reports are
// (periodic-reports.js): every line opens the view it can be checked in, and a
// figure the books do not have is left out, never guessed. Nothing here asks
// the AI model, so the brief is there on every visit and costs nothing.
//
// A book given as null is a book the person may not read (or that could not be
// read): it gives no line and no figure. The server decides what to pass.

// The lines a list shows; its count says how many there are.
export const BRIEF_LISTED = 6;
export const BRIEF_PRIORITIES = 5;

// The module a line of the team's feed belongs to (security/rights.js): a
// person who may not read the module does not read the line.
const ACTIVITY_MODULES = Object.freeze({
  atelier: "atelier", stock: "atelier", caisse: "finance", abonnement: "finance", document: "ventes", relance: "ventes",
  client: "clients", rh: "rh", administratif: "administratif", reseaux: "marketing", validation: "validations"
});
// What is not work done: a setting changed, a person linked, an alert raised.
const NOT_WORK = Object.freeze(["equipe", "alerte"]);
export const activityModule = (kind) => ACTIVITY_MODULES[kind] ?? "pilotage";
// And the module of an anomaly, by the book it was found in.
const ANOMALY_MODULES = Object.freeze({ rh: "rh", administratif: "administratif", stock: "atelier", atelier: "atelier", commercial: "ventes", caisse: "finance", budget: "finance" });
export const anomalyModule = (anomaly) => ANOMALY_MODULES[anomaly?.source] ?? "pilotage";

// What an approval asks, in words, for the ones the cockpit names by a code.
const APPROVAL_LABELS = Object.freeze({ publish_social_publication: "Publication Instagram / Facebook", reply_social_message: "Réponse Instagram / Facebook" });
const approvalLabel = (approval) => APPROVAL_LABELS[approval.requestedAction] ?? (approval.requestedAction || "Action à autoriser");
const firstLine = (value) => String(value ?? "").split(/\r?\n/).map((part) => part.trim()).find(Boolean) ?? "";
const SOURCE_LABELS = Object.freeze({ atelier: "Atelier", commercial: "Commercial", stock: "Stock", budget: "Budget", planning: "Planning", rh: "RH", administratif: "Administratif", anticipation: "Risque de retard", signalee: "Signalée par l'équipe", instruction: "Tâche de la direction" });
// The kinds of message the agents prepare (whatsapp.js MESSAGE_KINDS).
const DRAFT_KINDS = Object.freeze({ relance_devis: "Relance de devis", relance_paiement: "Relance de paiement", retard: "Message de retard", commande_fournisseur: "Commande fournisseur", sav: "Message SAV", tache_equipe: "Tâche d'équipe", autre: "Message" });
const SEVERITY_RANK = Object.freeze({ haute: 0, moyenne: 1, faible: 2 });
// Shown with the delays, when the orders can be read: not twice.
const DELAY_KINDS = Object.freeze(["retard", "date_promise_intenable"]);

const NBSP = " ";
const round = (value) => Math.round((Number(value) || 0) * 100) / 100;
// « 111 068 DH », « 1 250,50 DH »: an amount never breaks across two lines.
export function briefMoney(value) {
  const amount = round(value);
  const digits = Number.isInteger(amount) ? 0 : 2;
  return `${new Intl.NumberFormat("fr-FR", { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(amount).replace(/\s/g, NBSP)}${NBSP}DH`;
}
const french = (iso) => (iso ? String(iso).slice(0, 10).split("-").reverse().join("/") : "");
const count = (number, one, many = `${one}s`) => `${number}${NBSP}${number > 1 ? many : one}`;
const sum = (list, pick) => round(list.reduce((total, entry) => total + (Number(pick(entry)) || 0), 0));
const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
const addDays = (iso, days) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const short = (value, max = 150) => {
  const line = String(value ?? "").replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
};
const orderName = (order) => `BC n°${NBSP}${order.number}${order.client ? ` (${order.client})` : ""}`;
const enumerate = (items, max = 3) => (items.length > max ? `${items.slice(0, max).join(", ")} et ${count(items.length - max, "autre")}` : items.join(", "));
const sentence = (parts) => (parts.length > 1 ? `${parts.slice(0, -1).join(", ")} et ${parts.at(-1)}` : parts[0] ?? "");
// The day in Morocco of a line of the feed; empty when its date cannot be read.
const dayOf = (at) => {
  const date = new Date(at);
  return Number.isNaN(date.getTime()) ? "" : localDay(date);
};

// The readings of a client's message that the direction decides on, and how
// the day's brief says them.
const DECIDED_READINGS = Object.freeze(["accord", "refus", "paiement", "reclamation"]);
const READING_TITLES = Object.freeze({ accord: "accord", refus: "refus", paiement: "paiement annoncé", reclamation: "réclamation" });

function line(id, fields) {
  return Object.freeze({ id, title: "", detail: "", tone: "info", view: null, filter: null, agent: null, prompt: null, ...fields });
}

// The brief of a day. books: { approvals, held, orders, schedule, entries,
// pending, pipeline, anomalies, rules, stockAlerts, plans, activity }, each
// null when it is not the person's to read. agentLabel names an agent as the
// company calls it (its own name when the direction gave one).
export function composeDayBrief(books = {}, { today = new Date(), agentLabel = (id) => id } = {}) {
  const { approvals = null, held = null, orders = null, schedule = null, entries = null, pending = null, pipeline = null, anomalies = null, rules = null, stockAlerts = null, plans = null, activity = null } = books;
  // The WhatsApp side (cahier des charges WhatsApp, section 13): the messages
  // waiting in « Validations », the contacts whose last word is still
  // unanswered, and the pilot's measure of the time saved (the direction's).
  const { drafts = null, waitingClients = null, measure = null } = books;
  const day = localDay(today);
  const named = (id) => (id ? agentLabel(id) : "");
  const waiting = waitingClients ?? [];
  const waitedHours = (entry) => Math.max(0, Math.floor((today.getTime() - Date.parse(entry.since)) / 3_600_000));
  const waited = (entry) => {
    const hours = waitedHours(entry);
    return hours < 1 ? "moins d'une heure" : hours < 48 ? count(hours, "heure") : count(Math.floor(hours / 24), "jour");
  };
  const longWait = waiting.some((entry) => waitedHours(entry) >= 24);
  const draftKind = (draft) => DRAFT_KINDS[draft.kind] ?? "Message";
  const board = anomalies ? taskBoard(anomalies, today) : null;
  // The tasks held back by a task they wait for that went wrong (refused,
  // blocked, late): the direction decides — wait, go on without it, cancel.
  const heldLinked = (anomalies ?? []).flatMap((anomaly) => {
    const troubles = linkedTroubles(anomalies, anomaly.number, today);
    return troubles.length > 0 ? [{ anomaly, troubles }] : [];
  });

  // --- The orders: late, blocked, promised too early, to invoice, to collect --
  const open = (orders ?? []).filter((order) => !order.finished);
  const late = open
    .map((order) => ({ order, steps: (order.steps ?? []).filter((step) => step.late) }))
    .filter((entry) => entry.steps.length > 0)
    .map(({ order, steps }) => {
      const worst = steps.reduce((first, step) => (step.plannedDate < first.plannedDate ? step : first));
      return { order, worst, days: Math.max(1, daysBetween(worst.plannedDate, day)), more: steps.length - 1, delivery: steps.some((step) => step.id === DELIVERY_STEP) };
    })
    .sort((a, b) => b.days - a.days || Number(a.order.number) - Number(b.order.number));
  const blocked = open
    .map((order) => ({ order, step: (order.steps ?? []).find((step) => step.status === "bloquee") }))
    .filter((entry) => entry.step);
  const lateDelivery = new Set(late.filter((entry) => entry.delivery).map((entry) => String(entry.order.number)));
  // A promise already passed is a delay, said once.
  const untenable = (schedule?.orders ?? []).filter((entry) => entry.verdict === "intenable" && !entry.extra && !lateDelivery.has(String(entry.number)));
  const toLaunch = open.filter((order) => order.status === "à lancer");
  const installed = (orders ?? []).filter((order) => order.finished);
  const toInvoice = installed.filter((order) => order.remaining > 0);
  // Read as the receivables are: receipts or cash, whichever says more, credit
  // notes taken off.
  const owedBy = (order) => owedOn(order, entries ?? []);
  const owing = (orders ?? []).filter((order) => owedBy(order) > 0);
  const due = owing.filter((order) => order.finished);
  const endOfWeek = addDays(day, (7 - new Date(`${day}T00:00:00Z`).getUTCDay()) % 7);
  const deliveries = open
    .map((order) => ({ order, step: (order.steps ?? []).find((step) => step.id === DELIVERY_STEP) }))
    .filter((entry) => entry.step?.plannedDate && entry.step.status !== "terminee" && entry.step.plannedDate >= day && entry.step.plannedDate <= endOfWeek)
    .sort((a, b) => a.step.plannedDate.localeCompare(b.step.plannedDate));
  const cncToValidate = open.flatMap((order) => (order.cnc ?? []).filter((file) => !file.obsolete && file.status === "a_valider").map((file) => ({ order, file })));

  // --- The quotes: open, and those without news ------------------------------
  const openQuotes = (pipeline ?? []).filter((quote) => quote.status === "ouvert");
  const silent = openQuotes.filter((quote) => quote.level > 0).sort((a, b) => b.daysSilent - a.daysSilent);

  // --- The cash ----------------------------------------------------------------
  const cash = entries && entries.length > 0 ? dayBalance(entries, day) : null;
  const cashAnomaly = (board?.open ?? []).some((anomaly) => anomaly.kind === "tresorerie_insuffisante");

  // --- What waits for the direction's yes or no --------------------------------
  const proposed = (rules ?? []).filter((rule) => rule.status === "proposee");
  const heldWaiting = (held ?? []).filter((action) => action.status === "en_attente");
  const toApprove = pending?.awaitingApproval ?? [];
  const decisions = [
    ...(approvals ?? []).map((approval) => {
      const risky = ["high", "critical"].includes(approval.risk);
      return line(`validation:${approval.id}`, {
        title: short(approvalLabel(approval)),
        detail: [short(firstLine(approval.reason), 130).replace(/[.\s]+$/, ""), approval.requestingAgent ? `demandée par ${named(approval.requestingAgent)}` : "", risky ? "risque élevé" : ""].filter(Boolean).join(" · ") || "Rien ne s'exécute sans votre accord.",
        tone: risky ? "danger" : "warn", view: "approvals", agent: approval.requestingAgent ?? null
      });
    }),
    ...heldWaiting.map((action) => line(`action:${action.number}`, {
      title: `Action n°${NBSP}${action.number} de ${named(action.agent)} à valider`,
      detail: short(action.mission || action.tool), tone: "warn", view: "team", agent: action.agent
    })),
    ...(drafts ?? []).map((draft) => line(`message:${draft.number}`, {
      title: `${draftKind(draft)} à ${short(draft.recipient, 60)} à valider`,
      detail: [draft.origin === "regle" ? "préparé par une règle de relance" : draft.agent ? `préparé par ${named(draft.agent)}` : "", "rien ne part sans vous"].filter(Boolean).join(" · "),
      tone: draft.priority === "haute" ? "danger" : "warn", view: "approvals", agent: draft.agent ?? null
    })),
    ...cncToValidate.map(({ order, file }) => line(`cnc:${order.number}:${file.id}`, {
      title: `Fichier CNC « ${short(file.name, 60)} » à valider`,
      detail: `${orderName(order)} · la découpe attend cette validation`, tone: "warn", view: "orders", filter: "watch", agent: "production"
    })),
    ...(toApprove.length > 0 ? [line("depenses", {
      title: `${count(toApprove.length, "dépense")} à approuver`,
      detail: `Au-delà de ${briefMoney(pending.threshold)}, une dépense justifiée attend l'accord de la direction.`, tone: "warn", view: "cash", agent: "finance"
    })] : []),
    ...proposed.map((rule) => line(`regle:${rule.number}`, {
      title: `Règle n°${NBSP}${rule.number} à valider : « ${short(rule.title, 90)} »`,
      detail: rule.owner ? `Proposée par ${named(rule.owner)} après une anomalie` : "Proposée après une anomalie", tone: "info", view: "improvement", agent: rule.owner ?? null
    })),
    // What a waiting client's last message seems to say, when it calls for a
    // decision: an agreement, a refusal, a payment announced, a complaint.
    // Always to confirm: nothing was done from it.
    ...waiting.filter((entry) => DECIDED_READINGS.includes(entry.reading?.intent)).map((entry) => line(`lecture:${entry.number}`, {
      title: `${short(entry.name, 60)} : ${READING_TITLES[entry.reading.intent]}${entry.reading.dossier ? ` (${entry.reading.dossier.label})` : ""}, à confirmer`,
      detail: `« ${short(entry.reading.words, 60)} » · ${entry.reading.intent === "paiement" ? "à vérifier dans la caisse, rien n'est enregistré" : "lu dans son message WhatsApp, rien n'est fait sans vous"}`,
      tone: entry.reading.intent === "reclamation" ? "danger" : "warn", view: entry.reading.intent === "paiement" ? "cash" : "whatsapp", agent: entry.reading.intent === "paiement" ? "finance" : entry.reading.intent === "reclamation" ? "after_sales" : "commercial"
    })),
    ...heldLinked.map(({ anomaly, troubles }) => line(`lien:${anomaly.number}`, {
      title: `Tâche n°${NBSP}${anomaly.number} retenue : elle attend la tâche n°${NBSP}${troubles[0].number}, ${short(troubles[0].reason, 80)}`,
      detail: [anomaly.task.client ? "message au client" : short(anomaly.fact, 80), "attendre, préparer sans elle ou annuler"].join(" · "),
      tone: anomaly.task.client ? "danger" : "warn", view: "improvement", agent: anomaly.task.agent || null
    })),
    ...(board?.toConfirm ?? []).map((anomaly) => line(`cloture:${anomaly.number}`, {
      title: `Tâche n°${NBSP}${anomaly.number} résolue : clôture à confirmer`,
      detail: short(anomaly.fact, 120), tone: "info", view: "improvement", agent: anomaly.task?.agent || anomaly.owner || null
    }))
  ];

  // --- What is late ---------------------------------------------------------------
  const overdueSteps = (plans ?? []).flatMap((plan) => (plan.steps ?? []).filter((step) => step.overdue && step.status !== "done").map((step) => ({ plan, step })));
  const delays = [
    ...late.map(({ order, worst, days, more, delivery }) => ({ days, entry: line(`retard:${order.number}`, {
      title: `${orderName(order)} : ${worst.label}, ${count(days, "jour")} de retard`,
      detail: [`Prévue le ${french(worst.plannedDate)}`, more > 0 ? `${count(more, "autre étape", "autres étapes")} en retard` : ""].filter(Boolean).join(" · "),
      tone: delivery || days >= 7 ? "danger" : "warn", view: "orders", filter: "watch", agent: worst.id === "approvisionnement" ? "purchasing" : "production"
    }) })),
    ...untenable.map((entry) => ({ days: entry.lateBy ?? 0, entry: line(`promesse:${entry.number}`, {
      title: `BC n°${NBSP}${entry.number}${entry.client ? ` (${entry.client})` : ""} : date promise intenable`,
      detail: `Promis le ${french(entry.promised)}, fin estimée le ${french(entry.end)} d'après la charge de l'atelier`,
      tone: "danger", view: "orders", filter: "active", agent: "production"
    }) })),
    ...overdueSteps.map(({ plan, step }) => ({ days: step.dueDate ? Math.max(1, daysBetween(String(step.dueDate).slice(0, 10), day)) : 1, entry: line(`plan:${plan.number}:${short(step.task, 40)}`, {
      title: `Plan n°${NBSP}${plan.number} : « ${short(step.task, 90)} » en retard`,
      detail: [step.agent ? named(step.agent) : "", step.dueDate ? `échéance le ${french(step.dueDate)}` : ""].filter(Boolean).join(" · "),
      tone: "warn", view: "plans", agent: step.agent ?? null
    }) })),
    ...(board?.late ?? []).map((anomaly) => ({ days: Math.max(1, daysBetween(anomaly.task.dueDate, day)), entry: line(`tache:${anomaly.number}`, {
      title: `Tâche n°${NBSP}${anomaly.number} en retard : ${short(anomaly.fact, 90)}`,
      detail: [anomaly.task.person || named(anomaly.task.agent), `échéance le ${french(anomaly.task.dueDate)}`].filter(Boolean).join(" · "),
      tone: "warn", view: "improvement", agent: anomaly.task.agent || anomaly.owner || null
    }) }))
  ].sort((a, b) => b.days - a.days).map((entry) => entry.entry);

  // --- What goes wrong ------------------------------------------------------------
  const watched = (board?.open ?? [])
    .filter((anomaly) => !(orders && DELAY_KINDS.includes(anomaly.kind)))
    .sort((a, b) => (SEVERITY_RANK[a.severity] ?? 1) - (SEVERITY_RANK[b.severity] ?? 1) || String(b.detectedAt ?? "").localeCompare(String(a.detectedAt ?? "")) || b.number - a.number);
  // A blocked step is said with its order when the orders can be read.
  const severe = watched.filter((anomaly) => anomaly.severity === "haute" && (anomaly.kind !== "blocage" || !orders));
  const alerts = [
    ...(cash && cash.closing < 0 && !cashAnomaly ? [line("caisse-negative", {
      title: `Caisse négative : ${briefMoney(cash.closing)}`, detail: "Le solde du journal de caisse est sous zéro aujourd'hui.", tone: "danger", view: "cash", agent: "finance"
    })] : []),
    ...watched.map((anomaly) => line(`anomalie:${anomaly.number}`, {
      title: short(anomaly.fact),
      detail: [SOURCE_LABELS[anomaly.source] ?? anomaly.source, `gravité ${anomaly.severity ?? "moyenne"}`, anomaly.task ? `confiée à ${anomaly.task.person || named(anomaly.task.agent)}` : anomaly.owner ? `suivie par ${named(anomaly.owner)}` : "sans responsable"].filter(Boolean).join(" · "),
      tone: anomaly.severity === "haute" ? "danger" : anomaly.severity === "faible" ? "info" : "warn", view: "improvement", agent: anomaly.task?.agent || anomaly.owner || null
    }))
  ];

  // --- What Le Gérant recommends: each says why, and where to act -------------------
  const unassigned = (board?.unassigned ?? []);
  const missingReceipt = pending?.missingReceipt ?? [];
  const advice = [
    silent.length > 0 ? line("relances", {
      title: `Relancer ${count(silent.length, "devis", "devis")} sans nouvelles (${briefMoney(sum(silent, (quote) => quote.totalTtc))})`,
      detail: `Le plus ancien : devis n°${NBSP}${silent[0].number} (${silent[0].client}), ${count(silent[0].daysSilent, "jour")} sans nouvelles. Un devis relancé tôt se signe plus souvent.`,
      tone: silent.some((quote) => quote.level > 1) ? "warn" : "info", view: "quotes", agent: "commercial",
      prompt: `Prépare les relances des devis sans nouvelles : ${enumerate(silent.map((quote) => `n° ${quote.number}`), 6)}.`
    }) : null,
    toInvoice.length > 0 ? line("facturer", {
      title: `Facturer ${count(toInvoice.length, "commande installée", "commandes installées")} (${briefMoney(sum(toInvoice, (order) => order.remaining))})`,
      detail: `${enumerate(toInvoice.map(orderName))} : livrée et installée, le solde n'est pas encore facturé.`,
      tone: "warn", view: "orders", filter: "done", agent: "finance",
      prompt: `Prépare la facture de solde ${toInvoice.length > 1 ? "des commandes" : "de la commande"} ${enumerate(toInvoice.map((order) => `BC n° ${order.number}`), 6)}.`
    }) : null,
    due.length > 0 ? line("encaisser", {
      title: `Encaisser le solde de ${count(due.length, "commande livrée", "commandes livrées")} (${briefMoney(sum(due, owedBy))})`,
      detail: `${enumerate(due.map(orderName))} : la commande est livrée, le client n'a pas tout réglé.`,
      tone: "warn", view: "orders", filter: "done", agent: "finance",
      prompt: `Prépare un message de relance de paiement pour ${enumerate(due.map(orderName), 6)}.`
    }) : null,
    (stockAlerts ?? []).length > 0 ? line("stock", {
      title: `Commander ${count(stockAlerts.length, "matière")} sous le minimum`,
      detail: `${enumerate(stockAlerts.map((material) => material.name))}${stockAlerts.some((material) => material.status === "rupture") ? " — dont une rupture" : ""}.`,
      tone: stockAlerts.some((material) => material.status === "rupture") ? "danger" : "warn", view: "stock", agent: "purchasing",
      prompt: "Qu'est-ce que je dois commander ?"
    }) : null,
    toLaunch.length > 0 ? line("lancer", {
      title: `Lancer ${count(toLaunch.length, "commande signée", "commandes signées")} pas encore commencée${toLaunch.length > 1 ? "s" : ""}`,
      detail: `${enumerate(toLaunch.map(orderName))} : aucune étape n'est commencée.`, tone: "info", view: "orders", filter: "todo", agent: "production"
    }) : null,
    unassigned.length > 0 ? line("responsables", {
      title: `Donner un responsable à ${count(unassigned.length, "anomalie")}`,
      detail: `Une anomalie sans responsable ni échéance reste ouverte${unassigned.some((anomaly) => anomaly.severity === "haute") ? ` ; ${count(unassigned.filter((anomaly) => anomaly.severity === "haute").length, "est", "sont")} de gravité haute` : ""}.`,
      tone: "info", view: "improvement"
    }) : null,
    missingReceipt.length > 0 ? line("justificatifs", {
      title: `Joindre le justificatif de ${count(missingReceipt.length, "dépense")}`,
      detail: "Une dépense sans pièce ne peut être ni approuvée ni rapprochée.", tone: "info", view: "cash", agent: "finance"
    }) : null,
    schedule && !schedule.configured && open.length > 0 ? line("durees", {
      title: "Fixer les durées d'étape de l'atelier",
      detail: `Sans elles, la charge de l'atelier n'est pas estimée et les dates promises de ${count(open.length, "commande")} ne sont pas vérifiées.`, tone: "info", view: "orders", agent: "production"
    }) : null,
    entries && entries.length === 0 ? line("solde-depart", {
      title: "Saisir le solde de départ de la caisse",
      detail: "Le journal de caisse est vide : avec le solde de départ, chaque entrée et chaque sortie donne le solde du jour.", tone: "info", view: "cash", agent: "finance"
    }) : null,
    pipeline && pipeline.length === 0 && (orders ?? []).length === 0 ? line("premier-devis", {
      title: "Émettre votre premier devis",
      detail: "Aucun document n'est encore émis : le devis ouvre le dossier d'une vente, jusqu'à la facture.", tone: "info", view: "documents", agent: "commercial"
    }) : null,
    plans && plans.length === 0 ? line("objectif", {
      title: "Donner un objectif au Gérant",
      detail: "Aucun plan n'est en cours : avec un objectif, Le Gérant bâtit un plan et répartit le travail entre vos agents.", tone: "info", view: "plans", agent: "director",
      prompt: "Je veux me fixer un objectif pour ce mois : propose-moi un plan d'action."
    }) : null
  ].filter(Boolean);

  // --- What the team did since yesterday ---------------------------------------------
  const yesterday = addDays(day, -1);
  const done = (activity ?? [])
    .filter((entry) => !NOT_WORK.includes(entry.kind) && [day, yesterday].includes(dayOf(entry.at)))
    .sort((a, b) => String(b.at).localeCompare(String(a.at)))
    .map((entry) => Object.freeze({ id: `fil:${entry.id ?? entry.at}`, title: short(entry.text, 180), detail: "", at: entry.at, kind: entry.kind, agent: entry.agent ?? null, tone: "good", view: null, filter: null, prompt: null }));

  // The work of each agent since yesterday, the busiest first.
  const doneByAgent = [...done.filter((entry) => entry.agent).reduce((map, entry) => map.set(entry.agent, (map.get(entry.agent) ?? 0) + 1), new Map())]
    .map(([agent, total]) => ({ agent, count: total }))
    .sort((a, b) => b.count - a.count);

  // --- What to do first: one line per matter, the most pressing first -----------------
  const ranked = [
    cash && cash.closing < 0 ? { score: 99, entry: line("p:caisse", { title: `Renflouer la caisse : le solde est à ${briefMoney(cash.closing)}`, detail: "Le journal de caisse est sous zéro aujourd'hui.", tone: "danger", view: "cash", agent: "finance" }) } : null,
    (approvals ?? []).length > 0 ? { score: 95, entry: line("p:validations", {
      title: `Décider de ${count(approvals.length, "action")} en attente de votre accord`,
      detail: `${enumerate(approvals.map((approval) => short(approvalLabel(approval), 70)), 2)}. Rien ne s'exécute sans vous.`,
      tone: "warn", view: "approvals", agent: approvals[0].requestingAgent ?? null
    }) } : null,
    (drafts ?? []).length > 0 ? { score: 90, entry: line("p:messages", {
      title: `Valider ${count(drafts.length, "message préparé", "messages préparés")} pour WhatsApp`,
      detail: `${draftKind(drafts[0])} à ${short(drafts[0].recipient, 60)}${drafts.length > 1 ? `, et ${count(drafts.length - 1, "autre")}` : ""}. Rien ne part sans vous.`,
      tone: drafts.some((draft) => draft.priority === "haute") ? "danger" : "warn", view: "approvals", agent: drafts[0].agent ?? null
    }) } : null,
    waiting.length > 0 ? { score: longWait ? 89 : 76, entry: line("p:clients", {
      title: `Répondre à ${count(waiting.length, "contact qui attend", "contacts qui attendent")} sur WhatsApp`,
      detail: `${short(waiting[0].name, 60)} attend depuis ${waited(waiting[0])}${waiting.length > 1 ? `, et ${count(waiting.length - 1, "autre")}` : ""}.`,
      tone: longWait ? "danger" : "warn", view: "whatsapp", agent: null
    }) } : null,
    blocked.length > 0 ? { score: 93, entry: line("p:blocages", {
      title: `Débloquer ${count(blocked.length, "commande bloquée", "commandes bloquées")}`,
      detail: `${orderName(blocked[0].order)} : ${blocked[0].step.label} bloquée${blocked[0].step.note ? ` (${short(blocked[0].step.note, 64)})` : ""}${blocked.length > 1 ? `, et ${count(blocked.length - 1, "autre")}` : ""}.`,
      tone: "danger", view: "orders", filter: "watch", agent: "production"
    }) } : null,
    late.length > 0 ? { score: late.some((entry) => entry.delivery) ? 92 : 88, entry: line("p:retards", {
      title: `Rattraper ${count(late.length, "commande")} en retard`,
      detail: `${orderName(late[0].order)} : ${late[0].worst.label} prévue le ${french(late[0].worst.plannedDate)}, ${count(late[0].days, "jour")} de retard${late.length > 1 ? `, et ${count(late.length - 1, "autre")}` : ""}.`,
      tone: late.some((entry) => entry.delivery) ? "danger" : "warn", view: "orders", filter: "watch", agent: "production"
    }) } : null,
    untenable.length > 0 ? { score: 86, entry: line("p:promesses", {
      title: `Revoir ${count(untenable.length, "date promise intenable", "dates promises intenables")}`,
      detail: `BC n°${NBSP}${untenable[0].number} : promis le ${french(untenable[0].promised)}, fin estimée le ${french(untenable[0].end)}${untenable.length > 1 ? `, et ${count(untenable.length - 1, "autre")}` : ""}. Prévenir le client tôt vaut mieux qu'un retard.`,
      tone: "danger", view: "orders", filter: "active", agent: "production"
    }) } : null,
    severe.length > 0 ? { score: 84, entry: line("p:alertes", {
      title: `Traiter ${count(severe.length, "alerte")} de gravité haute`,
      detail: `${short(severe[0].fact, 130)}${severe.length > 1 ? ` Et ${count(severe.length - 1, "autre")}.` : ""}`,
      tone: "danger", view: "improvement", agent: severe[0].task?.agent || severe[0].owner || null
    }) } : null,
    cncToValidate.length > 0 ? { score: 82, entry: line("p:cnc", {
      title: `Valider ${count(cncToValidate.length, "fichier")} CNC avant la découpe`,
      detail: `${enumerate(cncToValidate.map(({ order, file }) => `« ${short(file.name, 40)} » (BC n°${NBSP}${order.number})`), 2)} : l'atelier attend.`,
      tone: "warn", view: "orders", filter: "watch", agent: "production"
    }) } : null,
    heldWaiting.length > 0 ? { score: 80, entry: line("p:actions", {
      title: `Valider ${count(heldWaiting.length, "action préparée", "actions préparées")} par vos agents`,
      detail: `${short(heldWaiting[0].mission || heldWaiting[0].tool, 110)}${heldWaiting.length > 1 ? `, et ${count(heldWaiting.length - 1, "autre")}` : ""}.`,
      tone: "warn", view: "team", agent: heldWaiting[0].agent
    }) } : null,
    silent.length > 0 ? { score: silent.some((quote) => quote.level > 1) ? 74 : 66, entry: line("p:relances", {
      title: `Relancer ${count(silent.length, "devis", "devis")} sans nouvelles (${briefMoney(sum(silent, (quote) => quote.totalTtc))})`,
      detail: `Devis n°${NBSP}${silent[0].number} (${silent[0].client}) : ${count(silent[0].daysSilent, "jour")} sans nouvelles${silent.length > 1 ? `, et ${count(silent.length - 1, "autre")}` : ""}.`,
      tone: "warn", view: "quotes", agent: "commercial", prompt: advice.find((entry) => entry.id === "relances")?.prompt ?? null
    }) } : null,
    toInvoice.length > 0 ? { score: 72, entry: line("p:facturer", {
      title: `Facturer ${count(toInvoice.length, "commande installée", "commandes installées")} (${briefMoney(sum(toInvoice, (order) => order.remaining))})`,
      detail: `${enumerate(toInvoice.map(orderName), 2)} : le solde n'est pas encore facturé.`,
      tone: "warn", view: "orders", filter: "done", agent: "finance", prompt: advice.find((entry) => entry.id === "facturer")?.prompt ?? null
    }) } : null,
    due.length > 0 ? { score: 70, entry: line("p:encaisser", {
      title: `Encaisser le solde de ${count(due.length, "commande livrée", "commandes livrées")} (${briefMoney(sum(due, owedBy))})`,
      detail: `${enumerate(due.map(orderName), 2)} : le client n'a pas tout réglé.`,
      tone: "warn", view: "orders", filter: "done", agent: "finance", prompt: advice.find((entry) => entry.id === "encaisser")?.prompt ?? null
    }) } : null,
    toApprove.length > 0 ? { score: 64, entry: line("p:depenses", { title: `Approuver ${count(toApprove.length, "dépense")} justifiée${toApprove.length > 1 ? "s" : ""}`, detail: `Au-delà de ${briefMoney(pending.threshold)}, elles attendent votre accord.`, tone: "warn", view: "cash", agent: "finance" }) } : null,
    heldLinked.length > 0 ? { score: heldLinked.some(({ anomaly }) => anomaly.task.client) ? 84 : 68, entry: line("p:liens", {
      title: `Décider pour ${count(heldLinked.length, "tâche retenue", "tâches retenues")} par une autre`,
      detail: `Tâche n°${NBSP}${heldLinked[0].anomaly.number}${heldLinked[0].anomaly.task.client ? " (message au client)" : ""} attend la tâche n°${NBSP}${heldLinked[0].troubles[0].number}, ${short(heldLinked[0].troubles[0].reason, 80)}${heldLinked.length > 1 ? `, et ${count(heldLinked.length - 1, "autre")}` : ""}.`,
      tone: heldLinked.some(({ anomaly }) => anomaly.task.client) ? "danger" : "warn", view: "improvement", agent: heldLinked[0].anomaly.task.agent || null
    }) } : null,
    (board?.late ?? []).length > 0 ? { score: 62, entry: line("p:taches", { title: `Relancer ${count(board.late.length, "tâche")} en retard`, detail: `Tâche n°${NBSP}${board.late[0].number} : échéance le ${french(board.late[0].task.dueDate)}${board.late.length > 1 ? `, et ${count(board.late.length - 1, "autre")}` : ""}.`, tone: "warn", view: "improvement", agent: board.late[0].task.agent || null }) } : null,
    proposed.length > 0 ? { score: 60, entry: line("p:regles", { title: `Valider ${count(proposed.length, "règle proposée", "règles proposées")} par vos agents`, detail: `« ${short(proposed[0].title, 100)} »${proposed.length > 1 ? `, et ${count(proposed.length - 1, "autre")}` : ""}. Une règle validée s'applique à chaque mission.`, tone: "info", view: "improvement", agent: proposed[0].owner ?? null }) } : null,
    overdueSteps.length > 0 ? { score: 56, entry: line("p:plans", { title: `Faire avancer ${count(overdueSteps.length, "étape")} de plan en retard`, detail: `Plan n°${NBSP}${overdueSteps[0].plan.number} : « ${short(overdueSteps[0].step.task, 90)} »${overdueSteps.length > 1 ? `, et ${count(overdueSteps.length - 1, "autre")}` : ""}.`, tone: "warn", view: "plans", agent: overdueSteps[0].step.agent ?? null }) } : null,
    (board?.toConfirm ?? []).length > 0 ? { score: 52, entry: line("p:clotures", { title: `Confirmer la clôture de ${count(board.toConfirm.length, "tâche résolue", "tâches résolues")}`, detail: `Tâche n°${NBSP}${board.toConfirm[0].number} : ${short(board.toConfirm[0].fact, 100)}`, tone: "info", view: "improvement", agent: board.toConfirm[0].task?.agent || null }) } : null,
    (stockAlerts ?? []).length > 0 ? { score: stockAlerts.some((material) => material.status === "rupture") ? 78 : 50, entry: line("p:stock", { title: `Commander ${count(stockAlerts.length, "matière")} sous le minimum`, detail: `${enumerate(stockAlerts.map((material) => material.name))}.`, tone: stockAlerts.some((material) => material.status === "rupture") ? "danger" : "warn", view: "stock", agent: "purchasing", prompt: "Qu'est-ce que je dois commander ?" }) } : null,
    toLaunch.length > 0 ? { score: 48, entry: line("p:lancer", { title: `Lancer ${count(toLaunch.length, "commande signée", "commandes signées")}`, detail: `${enumerate(toLaunch.map(orderName), 2)} : aucune étape n'est commencée.`, tone: "info", view: "orders", filter: "todo", agent: "production" }) } : null
  ].filter(Boolean).sort((a, b) => b.score - a.score);
  const priorities = ranked.slice(0, BRIEF_PRIORITIES).map((entry) => entry.entry);

  // --- Where the money and the orders stand, in figures the tiles do not carry ----
  // An empty book gives no figure: a row of zeros says nothing.
  const hasOrders = (orders ?? []).length > 0;
  const figures = [
    hasOrders ? { id: "a-encaisser", label: "Reste à encaisser", value: briefMoney(sum(owing, owedBy)), hint: owing.length > 0 ? `sur ${count(owing.length, "commande")}` : "tout est réglé", tone: due.length > 0 ? "warn" : "info", view: "orders", filter: null } : null,
    hasOrders ? { id: "a-facturer", label: "Reste à facturer", value: briefMoney(sum(toInvoice, (order) => order.remaining)), hint: toInvoice.length > 0 ? count(toInvoice.length, "commande installée", "commandes installées") : "rien d'installé à facturer", tone: toInvoice.length > 0 ? "warn" : "info", view: "orders", filter: toInvoice.length > 0 ? "done" : null } : null,
    pipeline && pipeline.length > 0 ? { id: "devis-ouverts", label: "Devis ouverts", value: briefMoney(sum(openQuotes, (quote) => quote.totalTtc)), hint: openQuotes.length > 0 ? `${count(openQuotes.length, "devis", "devis")}${silent.length > 0 ? ` · ${silent.length} à relancer` : ""}` : "aucun devis en attente", tone: silent.length > 0 ? "warn" : "info", view: "quotes", filter: null } : null,
    hasOrders ? { id: "livraisons", label: "Livraisons cette semaine", value: String(deliveries.length), hint: deliveries.length > 0 ? `la prochaine : BC n°${NBSP}${deliveries[0].order.number}, le ${french(deliveries[0].step.plannedDate)}` : "aucune prévue d'ici dimanche", tone: "info", view: "orders", filter: "active" } : null,
    board && board.open.some((anomaly) => anomaly.task) ? { id: "taches", label: "Tâches en cours", value: String(board.open.filter((anomaly) => anomaly.task).length), hint: board.late.length > 0 ? `dont ${board.late.length} en retard` : "aucune en retard", tone: board.late.length > 0 ? "warn" : "info", view: "improvement" } : null,
    waiting.length > 0 ? { id: "clients-attente", label: "Contacts en attente", value: String(waiting.length), hint: `le plus ancien : ${waited(waiting[0])}`, tone: longWait ? "warn" : "info", view: "whatsapp" } : null,
    doneByAgent.length > 0 ? { id: "actions-agents", label: "Actions des agents", value: String(doneByAgent.reduce((sum, entry) => sum + entry.count, 0)), hint: `depuis hier : ${doneByAgent.slice(0, 3).map((entry) => `${named(entry.agent)} ${entry.count}`).join(" · ")}`, tone: "info", view: "team" } : null,
    measure && measure.timeSaved.hours > 0 ? { id: "temps-gagne", label: "Temps économisé (estimation)", value: `${String(measure.timeSaved.hours).replace(".", ",")}${NBSP}h`, hint: `depuis le ${french(measure.period.from)} · hypothèses ${measure.confirmed ? "confirmées" : "à confirmer"}`, tone: "info", view: "improvement" } : null
  ].filter(Boolean).map((figure) => Object.freeze(figure));

  // --- The brief in a few sentences -----------------------------------------------------
  const pressing = [
    decisions.length > 0 ? `${count(decisions.length, "décision")} ${decisions.length > 1 ? "attendent" : "attend"} votre accord` : "",
    delays.length > 0 ? `${count(delays.length, "retard")} à rattraper` : "",
    alerts.length > 0 ? `${count(alerts.length, "alerte")} à suivre` : ""
  ].filter(Boolean);
  const readsSomething = [approvals, orders, entries, pipeline, anomalies, plans, drafts, waitingClients].some((book) => book !== null);
  const summary = [
    pressing.length > 0 ? `Aujourd'hui : ${sentence(pressing)}.` : readsSomething ? "Rien ne presse aujourd'hui : aucune décision en attente, aucun retard, aucune alerte." : "",
    cash ? `La caisse est à ${briefMoney(cash.closing)}${cash.totalIn > 0 || cash.totalOut > 0 ? ` (+${NBSP}${briefMoney(cash.totalIn)}, −${NBSP}${briefMoney(cash.totalOut)} aujourd'hui)` : ""}${owing.length > 0 ? ` ; ${briefMoney(sum(owing, owedBy))} restent à encaisser sur ${count(owing.length, "commande")}` : ""}.`
      : entries ? "Le journal de caisse est vide : aucun solde à donner." : "",
    orders ? (open.length > 0
      ? `${count(open.length, "commande")} ${open.length > 1 ? "sont" : "est"} en cours${late.length + blocked.length > 0 ? `, dont ${sentence([late.length > 0 ? `${late.length} en retard` : "", blocked.length > 0 ? `${blocked.length} ${blocked.length > 1 ? "bloquées" : "bloquée"}` : ""].filter(Boolean))}` : open.length > 1 ? ", toutes dans les temps" : ", dans les temps"}${deliveries.length > 0 ? ` ; ${count(deliveries.length, "livraison")} ${deliveries.length > 1 ? "sont prévues" : "est prévue"} cette semaine` : ""}.`
      : orders.length > 0 ? "Aucune commande en cours : tout est livré." : "Aucune commande au carnet pour l'instant.") : "",
    pipeline && openQuotes.length > 0 ? `${count(openQuotes.length, "devis", "devis")} ${openQuotes.length > 1 ? "sont ouverts" : "est ouvert"} pour ${briefMoney(sum(openQuotes, (quote) => quote.totalTtc))}${silent.length > 0 ? `, dont ${silent.length} à relancer` : ""}.` : "",
    done.length > 0 ? `Depuis hier, ${count(done.length, "action")} ${done.length > 1 ? "ont été menées" : "a été menée"} par l'équipe.` : ""
  ].filter(Boolean);

  const listed = (list) => Object.freeze(list.slice(0, BRIEF_LISTED));
  return Object.freeze({
    day,
    summary: Object.freeze(summary),
    figures: Object.freeze(figures),
    priorities: Object.freeze(priorities),
    decisions: listed(decisions),
    delays: listed(delays),
    alerts: listed(alerts),
    advice: listed(advice),
    done: Object.freeze(done.slice(0, BRIEF_LISTED + 2)),
    counts: Object.freeze({ priorities: ranked.length, decisions: decisions.length, delays: delays.length, alerts: alerts.length, advice: advice.length, done: done.length })
  });
}
