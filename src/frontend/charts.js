// The month in figures, beside the conversation of the briefing: the cash as a
// curve with the day's entries and exits under it, the month's sales as four
// bars, the workshop's orders by the step they stand at.
//
// A presentation layer and nothing else. Every amount drawn here is one the API
// answered: a day without movement shows the balance of the day before, which
// is that same figure. Nothing is added, multiplied or estimated.
//
// The curve is drawn by Chart.js, served by the cockpit itself
// (/app/vendor/chart.umd.min.js, copied by scripts/vendor-frontend.mjs) and
// fetched only when there is a curve to draw. The bars are plain HTML. Colours
// are read from the stylesheet's tokens (--viz-*), which were checked for
// colour-blind readers and for contrast in both themes: a chart never carries
// its own palette. Each figure is also readable without the drawing — as text
// beside its bar, or in the table the card's button opens.

const VENDOR = "/app/vendor/chart.umd.min.js";
const SVG = "http://www.w3.org/2000/svg";

// --- what the drawings are computed from (pure, tested) -------------------------

// One point per day of the month, from the 1st to today (or to the month's last
// day): the days the API lists carry their figures, the others the balance
// that was standing.
export function monthSeries(month, today = "") {
  if (!month?.month) {
    return [];
  }
  const [year, number] = month.month.split("-").map(Number);
  const last = today.startsWith(month.month) ? Number(today.slice(8, 10)) : new Date(Date.UTC(year, number, 0)).getUTCDate();
  const listed = new Map((month.days ?? []).map((entry) => [entry.day, entry]));
  let closing = month.opening ?? 0;
  const series = [];
  for (let day = 1; day <= last; day += 1) {
    const iso = `${month.month}-${String(day).padStart(2, "0")}`;
    const entry = listed.get(iso);
    if (entry) {
      closing = entry.closing;
    }
    series.push({ day: iso, closing, totalIn: entry?.totalIn ?? 0, totalOut: entry?.totalOut ?? 0, moved: Boolean(entry) });
  }
  return series;
}

// The path of a small curve in a box of width × height: the highest value at
// the top, the lowest at the bottom, a flat series through the middle.
export function sparklinePath(values, width = 120, height = 32, pad = 2) {
  const points = values.filter((value) => Number.isFinite(value));
  if (points.length < 2) {
    return "";
  }
  const low = Math.min(...points);
  const span = Math.max(...points) - low;
  const step = (width - pad * 2) / (points.length - 1);
  return points.map((value, index) => {
    const x = pad + index * step;
    const y = span === 0 ? height / 2 : pad + (1 - (value - low) / span) * (height - pad * 2);
    return `${index === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`;
  }).join(" ");
}

// The orders still in the workshop, counted by the step each one stands at, in
// the order of the route. A step keeps its place on the scale of colours
// whatever the other steps hold (position: 0 for the first step, 1 for the last).
export function workshopStages(orders) {
  const stages = new Map();
  let watch = 0;
  let total = 0;
  for (const order of orders ?? []) {
    if (order.finished) {
      continue;
    }
    const steps = order.steps ?? [];
    const index = steps.findIndex((step) => step.status !== "terminee");
    if (index < 0) {
      continue;
    }
    total += 1;
    if ((order.alerts ?? []).length > 0) {
      watch += 1;
    }
    const step = steps[index];
    const stage = stages.get(step.id) ?? { id: step.id, label: step.label, count: 0, sum: 0 };
    stage.count += 1;
    stage.sum += steps.length > 1 ? index / (steps.length - 1) : 0;
    stages.set(step.id, stage);
  }
  return {
    total,
    watch,
    stages: [...stages.values()]
      .map(({ id, label, count, sum }) => ({ id, label, count, position: sum / count }))
      .sort((a, b) => a.position - b.position)
  };
}

// --- the page's side ---------------------------------------------------------

function h(tag, attributes = {}, ...children) {
  const node = tag === "svg" || tag === "path" || tag === "use" ? document.createElementNS(SVG, tag) : document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (value === false || value === null || value === undefined) {
      continue;
    }
    if (name === "class") {
      node.setAttribute("class", value);
    } else if (name === "text") {
      node.textContent = value;
    } else if (name === "style") {
      node.style.cssText = value;
    } else {
      node.setAttribute(name, value === true ? "" : value);
    }
  }
  for (const child of children.flat()) {
    if (child !== null && child !== undefined && child !== false) {
      node.append(child);
    }
  }
  return node;
}

function icon(name) {
  return h("svg", { class: "i", "aria-hidden": "true" }, h("use", { href: `#i-${name}` }));
}

let library = null;
function loadChartLibrary() {
  library ??= new Promise((resolve, reject) => {
    if (globalThis.Chart) {
      resolve(globalThis.Chart);
      return;
    }
    const script = h("script", { src: VENDOR });
    script.addEventListener("load", () => (globalThis.Chart ? resolve(globalThis.Chart) : reject(new Error("Chart.js absent"))));
    script.addEventListener("error", () => reject(new Error("Chart.js introuvable")));
    document.head.append(script);
  });
  return library;
}

function tokens() {
  const style = getComputedStyle(document.documentElement);
  const read = (name) => style.getPropertyValue(name).trim();
  return {
    ink: read("--ink"), muted: read("--muted"), line: read("--line"), lineStrong: read("--line-strong"), surface: read("--surface"),
    series1: read("--viz-1"), series2: read("--viz-2"), font: getComputedStyle(document.body).fontFamily
  };
}

// "#1f4fff" at 10 % → the wash under a curve.
function wash(hex, alpha) {
  const value = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((at) => Number.parseInt(value.slice(at, at + 2), 16));
  return `rgb(${r} ${g} ${b} / ${alpha})`;
}

const compact = new Intl.NumberFormat("fr-FR", { notation: "compact", maximumFractionDigits: 1 });
const dayLabel = new Intl.DateTimeFormat("fr-FR", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const shortDay = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", timeZone: "UTC" });
// In a table the unit is said once, by its caption: the cells hold the number alone.
const plain = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 });
const monthLabel = new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" });
const dateOf = (iso) => new Date(`${iso}T12:00:00Z`);

// A card of the column: its title, what it shows, and a body.
function card(id, { title, note, view, viewLabel, onOpen }) {
  const body = h("div", { class: "chart-body" });
  const noteNode = h("p", { class: "chart-note", text: note });
  const actions = h("div", { class: "chart-actions" });
  if (view) {
    const open = h("button", { type: "button", class: "chart-open", title: viewLabel }, icon("arrow-up-right"), h("span", { class: "visually-hidden", text: viewLabel }));
    open.addEventListener("click", () => onOpen(view));
    actions.append(open);
  }
  const node = h("figure", { class: "chart-card", id, "aria-busy": "true" },
    h("header", { class: "chart-head" }, h("div", {}, h("h3", { text: title }), noteNode), actions),
    body);
  return { node, body, note: noteNode, actions };
}

function emptyPlot(text) {
  return h("p", { class: "chart-empty", text });
}

// only: the cards wanted (cash, sales, workshop), for a view that shows one
// of them at the head of its own page; such a card does not open the view it
// is already in.
export function createDashboard({ root, money, signedMoney = money, variation, onOpen = () => {}, only = null } = {}) {
  // Not a page (a test that loads the cockpit's script with a stand-in document).
  if (!root || typeof document === "undefined" || typeof globalThis.HTMLElement !== "function" || !(root instanceof globalThis.HTMLElement)) {
    return { cash() {}, sales() {}, orders() {} };
  }
  const reduced = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
  const id = (name) => (only ? `${root.id}-${name}` : `chart-${name}`);
  const view = (name) => (only ? null : name);
  const all = {
    cash: card(id("cash"), { title: only ? "Le mois" : "Trésorerie", note: "Solde en fin de journée", view: view("cash"), viewLabel: "Ouvrir la caisse", onOpen }),
    sales: card(id("sales"), { title: only ? "Du devis à l'encaissement" : "Ventes", note: "Du devis à l'encaissement", view: view("quotes"), viewLabel: "Ouvrir le bilan commercial", onOpen }),
    workshop: card(id("workshop"), { title: only ? "Où en sont les commandes" : "Atelier", note: "Commandes en cours, par étape", view: view("orders"), viewLabel: "Ouvrir les commandes", onOpen })
  };
  const cards = Object.fromEntries(Object.entries(all).filter(([name]) => !only || only.includes(name)));
  for (const entry of Object.values(cards)) {
    entry.body.append(h("div", { class: "chart-skeleton", "aria-hidden": "true" }));
    root.append(entry.node);
  }
  // A card whose figures this person may not read leaves the column; an empty
  // column leaves the page (the stylesheet gives its room back to the conversation).
  const settle = (entry, shown) => {
    entry.node.hidden = !shown;
    entry.node.removeAttribute("aria-busy");
    root.hidden = Object.values(cards).every((each) => each.node.hidden);
  };

  // --- the cash of the month ---------------------------------------------------
  let chart = null;
  let cashSeries = [];
  const applyTheme = () => {
    if (!chart) {
      return;
    }
    const theme = tokens();
    const [balance, entries, exits] = chart.data.datasets;
    balance.borderColor = theme.series1;
    balance.backgroundColor = wash(theme.series1, 0.1);
    balance.pointBackgroundColor = theme.series1;
    balance.pointBorderColor = theme.surface;
    entries.backgroundColor = theme.series1;
    exits.backgroundColor = theme.series2;
    for (const scale of ["x", "balance", "flow", "gap"]) {
      chart.options.scales[scale].ticks.color = theme.muted;
      chart.options.scales[scale].ticks.font = { family: theme.font, size: 11 };
    }
    chart.options.scales.x.border.color = theme.lineStrong;
    chart.options.scales.balance.grid.color = theme.line;
    chart.options.scales.flow.grid.color = (context) => (context.tick.value === 0 ? theme.lineStrong : "transparent");
    chart.$crosshair = theme.lineStrong;
    chart.update("none");
  };
  // The theme may change under the drawing: by the button, or with the system.
  new MutationObserver(applyTheme).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  globalThis.matchMedia?.("(prefers-color-scheme: dark)").addEventListener?.("change", applyTheme);

  function cashTable(series) {
    const moved = series.filter((point) => point.moved);
    const rows = moved.map((point) => h("tr", {},
      h("td", { text: shortDay.format(dateOf(point.day)) }),
      h("td", { class: "num", text: point.totalIn > 0 ? plain.format(point.totalIn) : "—" }),
      h("td", { class: "num", text: point.totalOut > 0 ? plain.format(point.totalOut) : "—" }),
      h("td", { class: "num", text: plain.format(point.closing) })));
    return h("div", { class: "chart-table answer-table" }, h("table", {},
      h("caption", { text: "Jours avec mouvement, montants en DH" }),
      h("thead", {}, h("tr", {}, h("th", { text: "Jour" }), h("th", { class: "num", text: "Entrées" }), h("th", { class: "num", text: "Sorties" }), h("th", { class: "num", text: "Solde" }))),
      h("tbody", {}, rows)));
  }

  function tooltipFor(plot) {
    const tip = h("div", { class: "chart-tip", role: "status", hidden: true });
    plot.append(tip);
    return ({ chart: drawn, tooltip }) => {
      const index = tooltip.dataPoints?.[0]?.dataIndex;
      const point = cashSeries[index];
      if (tooltip.opacity === 0 || !point) {
        tip.hidden = true;
        return;
      }
      const row = (key, label, value) => h("p", {}, h("i", { class: `chart-key ${key}`, "aria-hidden": "true" }), h("span", { text: label }), h("strong", { text: value }));
      tip.replaceChildren(
        h("p", { class: "chart-tip-title", text: dayLabel.format(dateOf(point.day)) }),
        row("is-line", "Solde", money(point.closing)),
        row("is-in", "Entrées", point.totalIn > 0 ? signedMoney(point.totalIn) : "—"),
        row("is-out", "Sorties", point.totalOut > 0 ? signedMoney(-point.totalOut) : "—"));
      tip.hidden = false;
      // Beside the hairline, on the side that has room for it.
      const x = tooltip.caretX;
      const right = x + 12 + tip.offsetWidth > drawn.width;
      tip.style.left = `${right ? x - 12 - tip.offsetWidth : x + 12}px`;
    };
  }

  async function drawCash(plot, series) {
    const Chart = await loadChartLibrary();
    const canvas = h("canvas", { role: "img", tabindex: "0", "aria-label": `Solde de caisse jour par jour, du ${dayLabel.format(dateOf(series[0].day))} au ${dayLabel.format(dateOf(series.at(-1).day))}. Les chiffres sont dans le tableau de cette carte.` });
    plot.replaceChildren(canvas);
    const last = series.length - 1;
    // The bars' scale: the largest day, rounded up to a figure easy to read.
    const largest = Math.max(1, ...series.map((point) => Math.max(point.totalIn, point.totalOut)));
    const magnitude = 10 ** Math.floor(Math.log10(largest));
    const reach = [1, 2, 2.5, 5, 10].map((factor) => factor * magnitude).find((value) => value >= largest);
    chart?.destroy();
    // The series wear their colours from the first frame (the library's own
    // palette is switched off below, so nothing fades in from another hue).
    const theme = tokens();
    chart = new Chart(canvas, {
      data: {
        labels: series.map((point) => String(Number(point.day.slice(8, 10)))),
        datasets: [
          {
            type: "line", yAxisID: "balance", label: "Solde", data: series.map((point) => point.closing), borderWidth: 2, borderJoinStyle: "round", borderCapStyle: "round",
            borderColor: theme.series1, backgroundColor: wash(theme.series1, 0.1), pointBackgroundColor: theme.series1, pointBorderColor: theme.surface,
            fill: "origin", pointRadius: (context) => (context.dataIndex === last ? 4 : 0), pointHoverRadius: 4, pointBorderWidth: 2, pointHoverBorderWidth: 2
          },
          { type: "bar", yAxisID: "flow", label: "Entrées", data: series.map((point) => point.totalIn || null), stack: "flow", maxBarThickness: 12, borderRadius: 3, borderSkipped: "start", backgroundColor: theme.series1 },
          { type: "bar", yAxisID: "flow", label: "Sorties", data: series.map((point) => (point.totalOut ? -point.totalOut : null)), stack: "flow", maxBarThickness: 12, borderRadius: 3, borderSkipped: "start", backgroundColor: theme.series2 }
        ]
      },
      options: {
        responsive: true, maintainAspectRatio: false, animation: reduced ? false : { duration: 420 },
        interaction: { mode: "index", intersect: false },
        layout: { padding: { top: 6, right: 6 } },
        plugins: { colors: { enabled: false }, legend: { display: false }, tooltip: { enabled: false, external: tooltipFor(plot) } },
        scales: {
          x: { stacked: true, grid: { display: false }, border: { display: true }, ticks: { maxRotation: 0, autoSkip: true, maxTicksLimit: 8, padding: 2 } },
          flow: {
            position: "left", stack: "cash", stackWeight: 2, stacked: true, border: { display: false }, min: -reach, max: reach,
            grid: { drawTicks: false }, afterFit: (scale) => { scale.width = 44; },
            // The line of zero and the lowest mark: the scale is the same above and below.
            ticks: { stepSize: reach, padding: 6, callback: (value) => (value > 0 ? "" : compact.format(value)) }
          },
          gap: { position: "left", stack: "cash", stackWeight: 0.55, min: 0, max: 1, border: { display: false }, grid: { display: false }, ticks: { display: false }, afterFit: (scale) => { scale.width = 44; } },
          balance: {
            position: "left", stack: "cash", stackWeight: 5, beginAtZero: true, border: { display: false }, grace: "6%",
            grid: { drawTicks: false }, ticks: { maxTicksLimit: 4, padding: 6, callback: (value) => compact.format(value) }, afterFit: (scale) => { scale.width = 44; }
          }
        }
      },
      plugins: [{
        id: "crosshair",
        beforeDatasetsDraw(drawn) {
          const active = drawn.getActiveElements()[0];
          if (!active) {
            return;
          }
          const { ctx, chartArea } = drawn;
          ctx.save();
          ctx.beginPath();
          ctx.moveTo(Math.round(active.element.x) + 0.5, chartArea.top);
          ctx.lineTo(Math.round(active.element.x) + 0.5, chartArea.bottom);
          ctx.lineWidth = 1;
          ctx.strokeStyle = drawn.$crosshair;
          ctx.stroke();
          ctx.restore();
        }
      }]
    });
    applyTheme();
    // The arrows read the curve day by day, as the pointer does.
    canvas.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") {
        return;
      }
      event.preventDefault();
      const current = chart.getActiveElements()[0]?.index ?? (event.key === "ArrowLeft" ? last + 1 : -1);
      const index = Math.min(last, Math.max(0, current + (event.key === "ArrowRight" ? 1 : -1)));
      const elements = [0, 1, 2].map((datasetIndex) => ({ datasetIndex, index }));
      const anchor = chart.getDatasetMeta(0).data[index];
      chart.setActiveElements(elements);
      chart.tooltip.setActiveElements(elements, { x: anchor.x, y: anchor.y });
      chart.update("none");
    });
    canvas.addEventListener("blur", () => {
      chart.setActiveElements([]);
      chart.tooltip.setActiveElements([], { x: 0, y: 0 });
      chart.update("none");
    });
  }

  let showTable = false;
  function cash(data) {
    const entry = cards.cash;
    if (!entry) {
      return;
    }
    if (!data?.month) {
      settle(entry, false);
      return;
    }
    const { month, today } = data;
    cashSeries = monthSeries(month, today);
    entry.note.textContent = `${monthLabel.format(dateOf(`${month.month}-01`))} · solde en fin de journée`;
    const flow = (key, label, value) => h("div", {}, h("dt", {}, h("i", { class: `chart-key ${key}`, "aria-hidden": "true" }), label), h("dd", { text: value }));
    const figures = h("div", { class: "chart-figures is-cash" },
      h("div", { class: "chart-figure" }, h("span", { text: "Solde" }), h("strong", { text: money(month.closing) })),
      h("dl", { class: "chart-flows" },
        flow("is-in", "Entrées", month.totalIn > 0 ? signedMoney(month.totalIn) : money(0)),
        flow("is-out", "Sorties", month.totalOut > 0 ? signedMoney(-month.totalOut) : money(0))));
    const plot = h("div", { class: "chart-plot is-cash" });
    const table = cashTable(cashSeries);
    const moved = cashSeries.some((point) => point.moved);
    entry.actions.querySelector(".chart-toggle")?.remove();
    if (moved) {
      const toggle = h("button", { type: "button", class: "chart-toggle", "aria-pressed": String(showTable), title: "Voir les chiffres en tableau" }, icon("table"), h("span", { class: "visually-hidden", text: "Voir les chiffres en tableau" }));
      toggle.addEventListener("click", () => {
        showTable = !showTable;
        toggle.setAttribute("aria-pressed", String(showTable));
        plot.hidden = showTable;
        table.hidden = !showTable;
      });
      entry.actions.prepend(toggle);
      plot.hidden = showTable;
      table.hidden = !showTable;
      entry.body.replaceChildren(figures, plot, table);
      drawCash(plot, cashSeries).catch(() => {
        // Without the library the figures stay, as the table.
        plot.hidden = true;
        table.hidden = false;
      });
    } else {
      chart?.destroy();
      chart = null;
      entry.body.replaceChildren(figures, emptyPlot("Aucun mouvement ce mois-ci. La courbe se dessine dès la première écriture de caisse."));
    }
    settle(entry, true);
  }

  // --- the sales of the period -------------------------------------------------
  function sales(report) {
    const entry = cards.sales;
    if (!entry) {
      return;
    }
    if (!report?.totals) {
      settle(entry, false);
      return;
    }
    const { totals, previous } = report;
    const before = previous?.totals;
    const period = (from, to) => `du ${shortDay.format(dateOf(from))} au ${shortDay.format(dateOf(to))}`;
    entry.note.textContent = `${period(report.from, report.to)} · TTC`;
    // Four amounts in the order a sale goes through: one hue, a step deeper each time.
    const rows = [
      { label: "Devis émis", amount: totals.issued.totalTtc, detail: `${totals.issued.count} devis`, before: before?.issued.totalTtc, step: 1 },
      { label: "Devis signés", amount: totals.signed.totalTtc, detail: `${totals.signed.count} signé${totals.signed.count > 1 ? "s" : ""}`, before: before?.signed.totalTtc, step: 3 },
      { label: "Facturé", amount: totals.invoiced.totalTtc, detail: "", before: before?.invoiced.totalTtc, step: 5 },
      { label: "Encaissé", amount: totals.paid.total, detail: "", before: before?.paid.total, step: 7, compared: true }
    ];
    const top = Math.max(...rows.map((row) => row.amount));
    if (top <= 0) {
      entry.body.replaceChildren(emptyPlot("Aucun devis ni encaissement sur la période. Les barres se dessinent dès le premier devis émis."));
      settle(entry, true);
      return;
    }
    const list = h("ul", { class: "bar-list" }, rows.map((row) => {
      // What was collected is set against the period before: the one figure
      // of the four the direction follows from month to month.
      const change = row.compared && typeof row.before === "number" && variation ? variation(row.amount, row.before) : "";
      const direction = /^\+[1-9]/.test(change) ? "up" : /^-/.test(change) ? "down" : "";
      const said = /^[+-]/.test(change) ? `${change} par rapport à la période précédente` : change === "nouveau" ? "rien d'encaissé sur la période précédente" : change === "stable" ? "comme sur la période précédente" : "";
      const title = `${row.label} : ${money(row.amount)}${row.detail ? `, ${row.detail}` : ""}${typeof row.before === "number" ? ` — période précédente : ${money(row.before)}` : ""}`;
      return h("li", { class: "bar-row", title },
        h("span", { class: "bar-name" }, row.label, row.detail ? h("small", { text: row.detail }) : null),
        h("strong", { class: "bar-value", text: money(row.amount) }),
        h("span", { class: "bar-track", "aria-hidden": "true" }, h("i", { style: `width:${Math.max((row.amount / top) * 100, row.amount > 0 ? 1.5 : 0)}%;background:var(--viz-ramp-${row.step})` })),
        said ? h("span", { class: `bar-delta ${direction ? `is-${direction}` : ""}` }, direction ? icon(direction === "up" ? "arrow-up-right" : "arrow-down-right") : null, said) : null);
    }));
    entry.body.replaceChildren(list);
    settle(entry, true);
  }

  // --- the workshop, by step -----------------------------------------------------
  function orders(list) {
    const entry = cards.workshop;
    if (!entry) {
      return;
    }
    if (!Array.isArray(list)) {
      settle(entry, false);
      return;
    }
    const { total, watch, stages } = workshopStages(list);
    if (total === 0) {
      entry.body.replaceChildren(emptyPlot(list.length > 0 ? "Toutes les commandes du carnet sont livrées et installées." : "Aucune commande au carnet. Un bon de commande émis ouvre la sienne."));
      settle(entry, true);
      return;
    }
    const step = (stage) => 1 + Math.round(stage.position * 7);
    const share = (stage) => `${stage.label} : ${stage.count} commande${stage.count > 1 ? "s" : ""} sur ${total}`;
    const bar = h("div", { class: "segment-bar", role: "img", "aria-label": stages.map(share).join(" ; ") },
      stages.map((stage) => h("i", { style: `flex-grow:${stage.count};background:var(--viz-ramp-${step(stage)})`, title: share(stage) })));
    const rows = h("ul", { class: "segment-list" }, stages.map((stage) => h("li", { title: share(stage) },
      h("i", { class: "chart-key", style: `background:var(--viz-ramp-${step(stage)})`, "aria-hidden": "true" }),
      h("span", { text: stage.label }),
      h("strong", { text: String(stage.count) }))));
    const head = h("div", { class: "chart-figures" },
      h("div", { class: "chart-figure" }, h("span", { text: "En cours" }), h("strong", { text: String(total) })),
      h("div", { class: "chart-figure" }, h("span", { text: "À surveiller" }), h("strong", { class: watch > 0 ? "is-alert" : "", text: String(watch) })));
    const status = h("p", { class: `chart-status ${watch > 0 ? "is-alert" : "is-good"}` }, icon(watch > 0 ? "alert" : "check-circle"),
      watch > 0 ? `${watch} commande${watch > 1 ? "s" : ""} en retard, bloquée${watch > 1 ? "s" : ""} ou avec une alerte` : "Aucune alerte sur les commandes en cours");
    entry.body.replaceChildren(head, bar, rows, status);
    settle(entry, true);
  }

  return { cash, sales, orders };
}
