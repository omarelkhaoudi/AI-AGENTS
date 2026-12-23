import { join } from "node:path";
import { HKIDS_DOCUMENT_TYPES } from "../documents/document-schema.js";
import { latestIssued } from "../documents/document-ledger.js";
import { OPENING_CATEGORY, localDay } from "./cash-book.js";
import { isHoliday } from "./hr-book.js";
import { taskBoard } from "./improvement-book.js";
import { DATA_DIR, createFileJsonBook, createMemoryJsonBook } from "./json-book.js";
import { salesReport } from "./sales-book.js";

// The direction's scheduled reports (CDC V2 sections 5 and 6): each working
// morning the report of the day before, each Monday the week before, on the
// first working day of a month the month before. They are composed from the
// books only (documents issued, follow-ups, cash book, workshop book,
// Amélioration, stock): every figure can be checked in the cockpit, and a
// figure the books do not have is said to be missing, never guessed.
//
// Each report is kept, so the cockpit shows it, and sent to the direction on
// WhatsApp when the number is connected. The direction turns each kind on or
// off. CA commandé, facturé and encaissé are three separate figures.

export const DEFAULT_REPORTS_PATH = join(DATA_DIR, "rapports.json");
export const REPORT_KINDS = Object.freeze({ jour: "Rapport du jour", semaine: "Rapport de la semaine", mois: "Rapport du mois" });
const KEPT = 120;
// The parts of a report the direction may keep or leave out (cahier des
// charges WhatsApp, section 13: « résumé quotidien personnalisable »).
export const REPORT_SECTIONS = Object.freeze({ ventes: "Ventes", caisse: "Caisse", atelier: "Atelier", a_traiter: "À traiter", whatsapp: "WhatsApp et équipe" });
// Complete: every line; short: what presses, in a few lines.
export const REPORT_FORMS = Object.freeze({ complet: "complète", court: "courte" });
// Who receives it on WhatsApp: every number of the direction, some of them,
// or nobody (kept in the cockpit only).
export const REPORT_FIRST_HOUR = 8;
export const REPORT_LAST_HOUR = 19;
// The short form keeps at most two lines a part, ten in all: every part
// chosen is heard from.
const SHORT_PER_PART = 2;
const SHORT_LINES = 10;
export const DEFAULT_REPORT_OPTIONS = Object.freeze({ sections: Object.freeze(Object.keys(REPORT_SECTIONS)), hour: REPORT_FIRST_HOUR, form: "complet", recipients: "tous" });
const PAID_CATEGORIES = Object.freeze(["acompte_client", "solde_client", "vente_comptant"]);

export class ReportError extends Error {
  constructor(message, code) {
    super(message);
    this.name = "ReportError";
    this.code = code;
  }
}

const EMPTY = { settings: { jour: true, semaine: true, mois: true }, options: DEFAULT_REPORT_OPTIONS, reports: [], updatedAt: null, updatedBy: null };

// The options checked: an unknown part, an hour out of the day, a form or a
// number not of the direction is refused; a field left out stays as it was.
function checkedOptions(current, input, ownerNumbers) {
  const options = { ...DEFAULT_REPORT_OPTIONS, ...current };
  if (input.sections !== undefined) {
    if (!Array.isArray(input.sections) || input.sections.some((id) => !REPORT_SECTIONS[id])) {
      throw new ReportError(`Parties : ${Object.keys(REPORT_SECTIONS).join(", ")}.`, "REPORT_SECTION_UNKNOWN");
    }
    if (input.sections.length === 0) {
      throw new ReportError("Gardez au moins une partie, ou arrêtez le rapport.", "REPORT_SECTIONS_EMPTY");
    }
    options.sections = Object.keys(REPORT_SECTIONS).filter((id) => input.sections.includes(id));
  }
  if (input.hour !== undefined) {
    const hour = Number(input.hour);
    if (!Number.isInteger(hour) || hour < REPORT_FIRST_HOUR || hour > REPORT_LAST_HOUR) {
      throw new ReportError(`Heure d'envoi : de ${REPORT_FIRST_HOUR} h à ${REPORT_LAST_HOUR} h.`, "REPORT_HOUR_INVALID");
    }
    options.hour = hour;
  }
  if (input.form !== undefined) {
    if (!REPORT_FORMS[input.form]) {
      throw new ReportError("Forme : complète ou courte.", "REPORT_FORM_UNKNOWN");
    }
    options.form = input.form;
  }
  if (input.recipients !== undefined) {
    const value = input.recipients;
    if (value === "tous" || value === "cockpit") {
      options.recipients = value;
    } else if (Array.isArray(value) && value.length > 0 && value.every((number) => ownerNumbers.includes(number))) {
      options.recipients = [...new Set(value)];
    } else {
      throw new ReportError("Destinataires : tous les numéros de la direction, certains d'entre eux, ou le cockpit seulement.", "REPORT_RECIPIENTS_INVALID");
    }
  }
  return options;
}

// The direction's numbers a report goes to.
export function reportRecipients(options, ownerNumbers) {
  const chosen = options?.recipients ?? "tous";
  if (chosen === "cockpit") {
    return [];
  }
  return chosen === "tous" ? [...ownerNumbers] : ownerNumbers.filter((number) => chosen.includes(number));
}

export function createMemoryReportBook({ clock = () => new Date() } = {}) {
  return reportBook(createMemoryJsonBook(EMPTY), clock);
}

export function createFileReportBook({ path = DEFAULT_REPORTS_PATH, clock = () => new Date() } = {}) {
  return reportBook(createFileJsonBook(path, EMPTY), clock);
}

function reportBook(book, clock) {
  return Object.freeze({
    async state() {
      const state = await book.load();
      return { ...state, settings: { ...EMPTY.settings, ...state.settings }, options: { ...DEFAULT_REPORT_OPTIONS, ...state.options } };
    },

    // The parts, the hour, the form and the recipients; ownerNumbers are the
    // direction's numbers, the only ones it may choose.
    async setOptions(input = {}, { by = "direction", ownerNumbers = [] } = {}) {
      return book.change((state) => {
        state.options = checkedOptions(state.options, input ?? {}, ownerNumbers);
        state.updatedAt = clock().toISOString();
        state.updatedBy = String(by || "direction");
        return structuredClone({ ...state, settings: { ...EMPTY.settings, ...state.settings } });
      });
    },

    // { jour, semaine, mois }: true or false; a kind left out stays as it was.
    async setSettings(settings = {}, { by = "direction" } = {}) {
      const changes = {};
      for (const [kind, value] of Object.entries(settings ?? {})) {
        if (!REPORT_KINDS[kind]) {
          throw new ReportError(`Rapport inconnu : « ${kind} ».`, "REPORT_KIND_UNKNOWN");
        }
        if (typeof value !== "boolean") {
          throw new ReportError(`${REPORT_KINDS[kind]} : oui ou non attendu.`, "REPORT_SETTING_INVALID");
        }
        changes[kind] = value;
      }
      return book.change((state) => {
        state.settings = { ...EMPTY.settings, ...state.settings, ...changes };
        state.updatedAt = clock().toISOString();
        state.updatedBy = String(by || "direction");
        return structuredClone(state);
      });
    },

    // Keeps a report once per kind and period: null when it was already kept,
    // so it is never sent twice.
    async keep(report, { sentBy = "cockpit" } = {}) {
      return book.change((state) => {
        state.reports ??= [];
        if (state.reports.some((entry) => entry.key === report.key)) {
          return null;
        }
        const kept = { ...report, at: clock().toISOString(), sentBy };
        state.reports.unshift(kept);
        state.reports = state.reports.slice(0, KEPT);
        return structuredClone(kept);
      });
    },

    async markSent(key, channel) {
      return book.change((state) => {
        const entry = (state.reports ?? []).find((candidate) => candidate.key === key);
        if (entry) entry.sentBy = channel;
        return entry ? structuredClone(entry) : null;
      });
    }
  });
}

function addDays(iso, days) {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

const isWorking = (iso, holidays) => new Date(`${iso}T00:00:00Z`).getUTCDay() !== 0 && !isHoliday(iso, holidays);
const todayOf = (today) => (today instanceof Date ? localDay(today) : String(today).slice(0, 10));

// The period a report covers, sent on day today (Casablanca): the day: from
// the previous working day to yesterday (a Monday covers Saturday and
// Sunday); the week: Monday to Sunday before; the month: the month before.
export function reportPeriod(kind, today, holidays = []) {
  const day = todayOf(today);
  if (kind === "jour") {
    let from = addDays(day, -1);
    while (!isWorking(from, holidays) && from > addDays(day, -10)) from = addDays(from, -1);
    return { from, to: addDays(day, -1) };
  }
  if (kind === "semaine") {
    const weekday = (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
    const monday = addDays(day, -weekday);
    return { from: addDays(monday, -7), to: addDays(monday, -1) };
  }
  if (kind === "mois") {
    const first = `${day.slice(0, 7)}-01`;
    const to = addDays(first, -1);
    return { from: `${to.slice(0, 7)}-01`, to };
  }
  throw new ReportError(`Rapport inconnu : « ${kind} ».`, "REPORT_KIND_UNKNOWN");
}

// Whether the report of this kind goes out today: every working day for the
// day, the first working day of the week or of the month for the others.
export function reportDue(kind, today, holidays = []) {
  const day = todayOf(today);
  if (!isWorking(day, holidays)) {
    return false;
  }
  const firstWorking = (start) => {
    let candidate = start;
    while (!isWorking(candidate, holidays)) candidate = addDays(candidate, 1);
    return candidate === day;
  };
  if (kind === "jour") return true;
  if (kind === "semaine") return firstWorking(addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7)));
  if (kind === "mois") return firstWorking(`${day.slice(0, 7)}-01`);
  return false;
}

// In the short form, the lines that call for something: the money in and the
// cash, then whatever is late, blocked, to follow up, to confirm or to decide.
function pressing(section, line) {
  if (section === "caisse") {
    return /^Solde/.test(line);
  }
  if (section === "ventes") {
    return /^CA encaissé|^Devis à relancer/.test(line);
  }
  return !/^Aucun|^Aucune|^Commandes en cours|^Durées d'étape|^Temps économisé|^Actions des agents/.test(line);
}

export const french = (iso) => (iso ? iso.split("-").reverse().join("/") : "");
const dh = (value) => `${new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 }).format(value).replace(/\s/g, " ")} DH`;
const round = (value) => Math.round(value * 100) / 100;
const total = (entries) => round(entries.reduce((sum, entry) => sum + (Number(entry.totalTtc) || 0), 0));

// The report of a period, from the books. data: { issued, followUps, followUpDays,
// entries (cash book), orders (workshop book), schedule (workshop-capacity),
// anomalies, stockAlerts, pending (expenses to settle) }. Salaries are only
// counted in the totals of the cash book, never named.
export function composeReport(kind, { from, to }, data, { today = new Date(), options = DEFAULT_REPORT_OPTIONS } = {}) {
  const { issued = [], followUps = { quotes: {} }, followUpDays = 5, entries = [], orders = [], schedule = null, anomalies = [], stockAlerts = [], pending = null } = data;
  const inPeriod = (iso) => Boolean(iso) && iso >= from && iso <= to;
  const sales = salesReport(issued, followUps, { from, to, today, days: followUpDays, workshopOrders: orders });
  const dayOf = (value) => {
    const french = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(value ?? ""));
    return french ? `${french[3]}-${french[2]}-${french[1]}` : String(value ?? "").slice(0, 10);
  };
  const invoices = latestIssued(issued, HKIDS_DOCUMENT_TYPES.INVOICE).filter((entry) => inPeriod(dayOf(entry.date)));
  const credits = latestIssued(issued, HKIDS_DOCUMENT_TYPES.CREDIT_NOTE).filter((entry) => inPeriod(dayOf(entry.date)));
  const live = entries.filter((entry) => !entry.cancelled && inPeriod(entry.day));
  const paid = live.filter((entry) => entry.kind === "entree" && PAID_CATEGORIES.includes(entry.category));
  const takings = live.filter((entry) => entry.kind === "entree" && entry.category !== OPENING_CATEGORY);
  const spending = live.filter((entry) => entry.kind === "sortie");
  const amount = (list) => round(list.reduce((sum, entry) => sum + entry.amount, 0));
  const balance = round(entries.filter((entry) => !entry.cancelled && entry.day <= to).reduce((sum, entry) => sum + (entry.kind === "entree" ? entry.amount : -entry.amount), 0));

  const open = orders.filter((order) => !order.finished);
  const step = (order, id) => order.steps?.find((candidate) => candidate.id === id);
  const delivered = orders.filter((order) => inPeriod(step(order, "livraison_installation")?.doneDate ?? ""));
  const late = open.filter((order) => order.steps?.some((candidate) => candidate.late));
  const blocked = open.filter((order) => order.steps?.some((candidate) => candidate.status === "bloquee"));
  const untenable = (schedule?.orders ?? []).filter((entry) => entry.verdict === "intenable" && !entry.extra);
  const name = (order) => `BC n° ${order.number}${order.client ? ` (${order.client})` : ""}`;
  const list = (items, max = 5) => (items.length > max ? `${items.slice(0, max).join(", ")} et ${items.length - max} autre(s)` : items.join(", "));

  const board = taskBoard(anomalies, today);
  const budgetAlerts = board.open.filter((anomaly) => anomaly.source === "budget");
  const risks = board.open.filter((anomaly) => anomaly.source === "anticipation");

  const sections = [
    {
      title: "Ventes",
      lines: [
        `Devis émis : ${sales.issued.count}${sales.issued.count > 0 ? ` (${dh(sales.issued.totalTtc)} TTC)` : ""}`,
        `CA commandé : ${dh(sales.signed.totalTtc)} TTC, ${sales.signed.count} bon(s) de commande signé(s)`,
        `CA facturé : ${dh(round(total(invoices) - total(credits)))} TTC, ${invoices.length} facture(s)${credits.length > 0 ? ` moins ${credits.length} avoir(s) de ${dh(total(credits))}` : ""}`,
        `CA encaissé : ${dh(amount(paid))}, acomptes, soldes et ventes au comptant du journal de caisse`,
        sales.conversion === null ? "Taux de transformation : pas de devis émis sur la période" : `Taux de transformation des devis de la période : ${sales.conversion} %`,
        sales.lost.count > 0 ? `Devis perdus : ${sales.lost.count} (${dh(sales.lost.totalTtc)})` : "",
        sales.toFollowUp.length > 0 ? `Devis à relancer : ${list(sales.toFollowUp.map((quote) => `n° ${quote.number} (${quote.client}, ${quote.daysSilent} j sans nouvelles)`))}` : "",
        sales.unknownAmounts.length > 0 ? `Montant illisible sur le devis n° ${sales.unknownAmounts.join(", ")} : non compté` : ""
      ]
    },
    {
      title: "Caisse",
      lines: [
        `Entrées : ${dh(amount(takings))} ; sorties : ${dh(amount(spending))} ; net : ${dh(round(amount(takings) - amount(spending)))}`,
        entries.length > 0 ? `Solde au ${french(to)} : ${dh(balance)}` : "Journal de caisse vide : aucun solde"
      ]
    },
    {
      title: "Atelier",
      lines: [
        `Commandes en cours : ${open.length}${delivered.length > 0 ? ` ; livrées et installées sur la période : ${list(delivered.map(name))}` : ""}`,
        late.length > 0 ? `En retard sur une date prévue : ${list(late.map(name))}` : "Aucune étape en retard sur sa date prévue",
        blocked.length > 0 ? `Bloquées : ${list(blocked.map(name))}` : "",
        risks.length > 0 ? `Risques de retard, avant la date : ${list(risks.map((anomaly) => `${anomaly.reference || `n° ${anomaly.number}`}`))}, détail dans Amélioration` : "",
        untenable.length > 0 ? `Date promise intenable d'après la charge de l'atelier : ${list(untenable.map((entry) => `BC n° ${entry.number} (promis le ${french(entry.promised)}, fin estimée le ${french(entry.end)})`))}` : "",
        schedule && !schedule.configured && open.length > 0 ? "Durées d'étape non fixées : la charge de l'atelier n'est pas estimée" : ""
      ]
    },
    {
      title: "À traiter",
      lines: [
        board.open.length > 0 ? `Anomalies ouvertes : ${board.open.length}${[board.severe.length > 0 ? `${board.severe.length} de gravité haute` : "", board.unassigned.length > 0 ? `${board.unassigned.length} sans responsable` : ""].filter(Boolean).map((part, index) => `${index === 0 ? ", dont " : " et "}${part}`).join("")}` : "Aucune anomalie ouverte",
        board.late.length > 0 ? `Tâches en retard : ${list(board.late.map((anomaly) => `n° ${anomaly.number}${anomaly.task?.person || anomaly.task?.agent ? ` (${anomaly.task.person || anomaly.task.agent})` : ""}`))}` : "",
        board.toConfirm.length > 0 ? `${board.toConfirm.length} tâche(s) résolue(s) à confirmer par la direction` : "",
        stockAlerts.length > 0 ? `Stock sous le minimum : ${list(stockAlerts.map((item) => item.name))}` : "",
        budgetAlerts.length > 0 ? `Alertes budgétaires : ${budgetAlerts.length}` : "",
        pending && pending.missingReceipt.length > 0 ? `${pending.missingReceipt.length} dépense(s) sans justificatif` : "",
        pending && pending.awaitingApproval.length > 0 ? `${pending.awaitingApproval.length} dépense(s) à approuver par la direction` : ""
      ]
    }
  ];
  // The WhatsApp side (data.whatsapp, read by the server): what waits for the
  // direction on WhatsApp and in the team, as the day's brief shows it.
  const seen = data.whatsapp ?? null;
  if (seen) {
    sections.push({
      id: "whatsapp",
      title: REPORT_SECTIONS.whatsapp,
      lines: [
        seen.drafts > 0 ? `Messages à valider dans « Validations » : ${seen.drafts}` : "Aucun message n'attend votre validation",
        seen.waiting > 0 ? `Contacts sans réponse sur WhatsApp : ${seen.waiting}${seen.urgent > 0 ? `, dont ${seen.urgent} depuis plus de 24 h` : ""}` : "",
        ...(seen.readings ?? []).slice(0, 5).map((entry) => `${entry.name} : ${entry.label}${entry.dossier ? ` (${entry.dossier})` : ""}, à confirmer`),
        seen.held > 0 ? `Tâches retenues par une tâche qui n'a pas abouti : ${seen.held}, à décider dans Amélioration` : "",
        (seen.agents ?? []).length > 0 ? `Actions des agents : ${list(seen.agents.map((entry) => `${entry.label} ${entry.count}`))}` : "",
        seen.timeSaved > 0 ? `Temps économisé depuis le début du pilote (estimation) : ${String(seen.timeSaved).replace(".", ",")} h, hypothèses ${seen.confirmed ? "confirmées" : "à confirmer"}` : ""
      ]
    });
  }
  const ids = ["ventes", "caisse", "atelier", "a_traiter"];
  const kept = sections
    .map((section, index) => ({ id: section.id ?? ids[index], title: section.title, lines: section.lines.filter(Boolean) }))
    .filter((section) => (options.sections ?? DEFAULT_REPORT_OPTIONS.sections).includes(section.id));
  // The short form: what presses, from the parts kept, in a few lines.
  const shown = options.form === "court"
    ? [{ id: "essentiel", title: "L'essentiel", lines: kept.flatMap((section) => section.lines.filter((line) => pressing(section.id, line)).slice(0, SHORT_PER_PART)).slice(0, SHORT_LINES) }]
        .map((section) => (section.lines.length > 0 ? section : { ...section, lines: ["Rien ne presse : aucun retard, aucune alerte, rien à valider."] }))
    : kept;

  const period = from === to ? `du ${french(from)}` : `du ${french(from)} au ${french(to)}`;
  const title = `${REPORT_KINDS[kind]} — ${period}`;
  return Object.freeze({
    key: `${kind}:${from}:${to}`,
    kind,
    from,
    to,
    title,
    form: options.form ?? "complet",
    sections: shown.map(({ title: heading, lines }) => ({ title: heading, lines })),
    text: [`*${title}*`, ...shown.map((section) => [`\n*${section.title}*`, ...section.lines.map((line) => `• ${line}`)].join("\n")), "\nChiffres tirés du cockpit (documents émis, journal de caisse, carnet d'atelier) ; le détail de chacun y est consultable."].join("\n")
  });
}
