import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createDashboard, monthSeries, sparklinePath, workshopStages } from "../src/frontend/charts.js";
import { commandScore, initShell, plain } from "../src/frontend/shell.js";
import { InMemoryRepository } from "../src/index.js";
import { buildAuthenticatedApi } from "../test-support/api-auth.js";

// The briefing's figures and the shell: what the drawings are computed from,
// what the command palette finds, and what the cockpit serves for them — its
// own fonts and its own copy of the chart library, never another site's.

test("the month's curve shows the API's figures and nothing else: a day without movement keeps the balance standing", () => {
  const month = {
    month: "2026-03", opening: 1000, totalIn: 700, totalOut: 250, closing: 1450,
    days: [{ day: "2026-03-02", totalIn: 500, totalOut: 0, closing: 1500 }, { day: "2026-03-04", totalIn: 200, totalOut: 250, closing: 1450 }]
  };
  const series = monthSeries(month, "2026-03-05");
  assert.equal(series.length, 5, "from the 1st to today");
  assert.deepEqual(series.map((point) => point.closing), [1000, 1500, 1500, 1450, 1450]);
  assert.deepEqual(series.map((point) => point.moved), [false, true, false, true, false]);
  assert.deepEqual(series[3], { day: "2026-03-04", closing: 1450, totalIn: 200, totalOut: 250, moved: true });
  // Every balance drawn is one the API gave: the opening, or a listed day's closing.
  const given = new Set([month.opening, ...month.days.map((entry) => entry.closing)]);
  assert.ok(series.every((point) => given.has(point.closing)));

  assert.equal(monthSeries(month, "2026-04-10").length, 31, "a month that is over is drawn to its last day");
  assert.equal(monthSeries({ month: "2028-02", opening: 0, days: [] }, "2028-03-01").length, 29, "February of a leap year");
  assert.deepEqual(monthSeries(null), []);
  assert.deepEqual(monthSeries({}), []);
});

test("the small curve of the cash tile stays inside its box, and a flat month runs through its middle", () => {
  assert.equal(sparklinePath([]), "");
  assert.equal(sparklinePath([5]), "", "one point draws no curve");
  const path = sparklinePath([0, 50, 100], 120, 32, 2);
  assert.equal(path, "M2.0 30.0 L60.0 16.0 L118.0 2.0", "the lowest at the bottom, the highest at the top");
  assert.equal(sparklinePath([7, 7, 7], 120, 32, 2), "M2.0 16.0 L60.0 16.0 L118.0 16.0");
  for (const [, x, y] of sparklinePath([3, -8, 12, 4, 40, 1], 120, 32, 2).matchAll(/[ML]([\d.]+) ([\d.]+)/g)) {
    assert.ok(Number(x) >= 2 && Number(x) <= 118 && Number(y) >= 2 && Number(y) <= 30);
  }
});

test("the workshop's orders are counted by the step each stands at, in the order of the route", () => {
  const step = (id, status) => ({ id, label: id[0].toUpperCase() + id.slice(1), status });
  const route = (...statuses) => ["etude", "decoupe", "assemblage", "finition", "livraison"].map((id, index) => step(id, statuses[index] ?? "a_faire"));
  const orders = [
    { number: "1", finished: false, alerts: [], steps: route("terminee", "terminee", "en_cours") },
    { number: "2", finished: false, alerts: ["Assemblage bloquée : vis manquantes"], steps: route("terminee", "terminee", "bloquee") },
    { number: "3", finished: false, alerts: [], steps: route() },
    { number: "4", finished: false, alerts: [], steps: route("terminee", "terminee", "terminee", "terminee", "en_cours") },
    { number: "5", finished: true, alerts: ["Installée, reste à facturer 400 DH"], steps: route("terminee", "terminee", "terminee", "terminee", "terminee") }
  ];
  const { total, watch, stages } = workshopStages(orders);
  assert.equal(total, 4, "an installed order is no longer in the workshop");
  assert.equal(watch, 1);
  assert.deepEqual(stages.map((stage) => [stage.id, stage.count]), [["etude", 1], ["assemblage", 2], ["livraison", 1]]);
  // A step keeps its place on the scale whatever the others hold.
  assert.deepEqual(stages.map((stage) => stage.position), [0, 0.5, 1]);
  assert.deepEqual(workshopStages([]), { total: 0, watch: 0, stages: [] });
  assert.deepEqual(workshopStages(undefined), { total: 0, watch: 0, stages: [] });
});

test("outside a page the dashboard and the shell do nothing, so the cockpit's script still loads in a test", () => {
  const dashboard = createDashboard({ root: {} });
  assert.doesNotThrow(() => {
    dashboard.cash({ month: { month: "2026-03", days: [] }, today: "2026-03-05" });
    dashboard.sales({ totals: {} });
    dashboard.orders([]);
    initShell();
  });
});

test("the command palette finds a view by the start of a word, without accents, and ranks a label above a keyword", () => {
  assert.equal(plain("  Équipe RH "), "equipe rh");
  const team = { label: "Équipe RH", keywords: "hr" };
  assert.ok(commandScore(team, "equ") > 0);
  assert.ok(commandScore(team, "rh") > 0);
  assert.ok(commandScore(team, "équipe") > 0);
  assert.equal(commandScore(team, "stock"), 0);
  assert.equal(commandScore(team, "equipe stock"), 0, "every word typed must be found");
  assert.equal(commandScore(team, ""), 1, "nothing typed: everything is listed");
  const theme = { label: "Changer de thème", keywords: "sombre clair nuit" };
  const cash = { label: "Caisse", keywords: "cash" };
  assert.ok(commandScore(cash, "c") > commandScore(theme, "sombre"), "a label that starts with what was typed comes first");
  assert.ok(commandScore(theme, "sombre") > 0, "a keyword is enough to be found");
});

test("the cockpit serves its own fonts and its own chart library, and its pages call no other site for them", async (t) => {
  const { app } = await buildAuthenticatedApi({ repository: new InMemoryRepository() });
  t.after(() => app.close());

  const font = await app.inject({ method: "GET", url: "/app/fonts/inter-latin.woff2" });
  assert.equal(font.statusCode, 200);
  assert.equal(font.headers["content-type"], "font/woff2");
  assert.equal(font.rawPayload.subarray(0, 4).toString("latin1"), "wOF2");
  assert.match(font.headers["cache-control"], /max-age=\d{6,}/);
  for (const name of ["inter-latin-ext.woff2", "noto-sans-arabic.woff2"]) {
    assert.equal((await app.inject({ method: "GET", url: `/app/fonts/${name}` })).statusCode, 200, name);
  }
  // Only the listed files are served: nothing else of the folder, nothing above it.
  for (const url of ["/app/fonts/LICENSE-inter.txt", "/app/fonts/..%2Fapp.js", "/app/fonts/%2e%2e%2f%2e%2e%2fpackage.json", "/app/vendor/..%2Fapp.js", "/app/vendor/LICENSE-chart.js.md"]) {
    const refused = await app.inject({ method: "GET", url });
    assert.ok(refused.statusCode === 404 || refused.statusCode === 400, `${url} → ${refused.statusCode}`);
  }

  const library = await app.inject({ method: "GET", url: "/app/vendor/chart.umd.min.js" });
  assert.equal(library.statusCode, 200);
  assert.match(library.headers["content-type"], /javascript/);
  assert.match(library.payload.slice(0, 400), /Chart\.js v4\./);

  for (const url of ["/app/shell.js", "/app/charts.js"]) {
    const module = await app.inject({ method: "GET", url });
    assert.equal(module.statusCode, 200, url);
    assert.match(module.headers["content-type"], /javascript/);
  }

  const pages = await Promise.all(["index.html", "suivi.html", "tailwind.css", "styles.css", "app.js", "shell.js", "charts.js"].map((name) => readFile(new URL(`../src/frontend/${name}`, import.meta.url), "utf8")));
  for (const page of pages) {
    assert.doesNotMatch(page, /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/);
  }
  assert.match(pages[3], /\/app\/fonts\/inter-latin\.woff2/, "the stylesheet names the cockpit's own font");
});

test("each icon the pages use is drawn in the page's own set", async () => {
  const [page, script, shell, charts] = await Promise.all(["index.html", "app.js", "shell.js", "charts.js"].map((name) => readFile(new URL(`../src/frontend/${name}`, import.meta.url), "utf8")));
  const drawn = new Set([...page.matchAll(/<symbol id="i-([a-z0-9-]+)"/g)].map((match) => match[1]));
  assert.ok(drawn.size >= 60);
  const used = new Set([
    ...[...page.matchAll(/href="#i-([a-z0-9-]+)"/g)].map((match) => match[1]),
    ...[script, shell, charts].flatMap((source) => [...source.matchAll(/\bicon(?:\(|: )"([a-z0-9-]+)"/g)].map((match) => match[1]))
  ]);
  assert.ok(used.size >= 50, "the icons named in the scripts are read too");
  assert.deepEqual([...used].filter((name) => !drawn.has(name)), [], "an icon named in a page or a script is missing from the set");
});
