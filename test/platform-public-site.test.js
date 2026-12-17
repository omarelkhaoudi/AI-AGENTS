import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { buildPlatform } from "../src/platform/server.js";
import { createMemoryPlatformStore } from "../src/platform/memory-store.js";
import { createPlatformMailer, createTestInbox } from "../src/platform/mailer.js";
import { createAccountService } from "../src/platform/accounts.js";
import { createAudienceService, cleanSource } from "../src/platform/audience.js";
import { applyRetention } from "../src/platform/retention.js";
import { createSiteService } from "../src/platform/site.js";
import { PAGE_TEXTS, SCRIPT_TEXTS, SERVER_PATTERNS, SERVER_TEXTS } from "../src/platform/languages/texts.js";
import { untranslated } from "../src/platform/languages/index.js";

// The public site (cahier des charges de refonte, section 10): three
// languages, the legal pages, the search engines, the count of the visits.

const PASSWORD = "example-atelier-26";
const IDENTITY = { legalName: "Société Exemple SARL", capital: "100 000 DH", address: "1, rue de l'Exemple, Casablanca", tradeRegister: "Casablanca 000000", taxId: "00000000", phone: "+212 500 000 000", email: "contact@exemple.ma" };
// What the test inbox kept, newest last.
const createTestMailer = () => createPlatformMailer({ env: {}, inbox: createTestInbox() });
const read = (path) => readFile(new URL(`../src/platform/${path}`, import.meta.url), "utf8");

async function portal(t, options = {}) {
  const store = options.store ?? createMemoryPlatformStore();
  const mailer = createTestMailer();
  const app = await buildPlatform({ store, mailer, baseUrl: "https://portail.example", ...options });
  t.after(() => app.close());
  return { app, store, mailer };
}

test("every text has its English and its Arabic, with the same values inside", () => {
  const values = (text) => [...text.matchAll(/\{\w+\}|\$1/g)].map(([value]) => value).sort().join();
  const seen = new Set();
  for (const line of [...PAGE_TEXTS, ...SCRIPT_TEXTS, ...SERVER_TEXTS]) {
    assert.equal(line.length, 3, line[0]);
    assert.ok(line.every((text) => text.trim()), line[0]);
    assert.match(line[2], /[؀-ۿ]|^\{name\}: \{role\}\.$|^Le Gérant/u, `no Arabic for: ${line[0]}`);
    assert.equal(values(line[1]), values(line[0]), line[0]);
    assert.equal(values(line[2]), values(line[0]), line[0]);
    seen.add(line[0]);
  }
  for (const [pattern, english, arabic] of SERVER_PATTERNS) {
    assert.doesNotThrow(() => new RegExp(pattern));
    assert.ok(english.includes("$1") && arabic.includes("$1"), pattern);
  }
});

test("nothing a person reads on the page, in its script or in a refusal stays untranslated", async () => {
  const page = (await read("frontend/index.html")).replace(/\r\n/g, "\n").replace(/^[\s\S]*?<body/, "<body");
  assert.deepEqual(untranslated(page, "en").filter((text) => !["Le Gérant", "H-KIDS", "TEST30"].includes(text)), []);

  const known = new Set([...PAGE_TEXTS, ...SCRIPT_TEXTS, ...SERVER_TEXTS].map(([text]) => text));
  const script = (await read("frontend/portail.js")).split("// --- The platform's administration (screen 11)")[0];
  const asked = [...script.matchAll(/\bt\(([^\n]*)/g)].flatMap(([, rest]) => [...rest.matchAll(/"((?:[^"\\]|\\.)*[A-Za-zÀ-ÿ]{3}(?:[^"\\]|\\.)*)"/g)].map(([, text]) => text)).filter((text) => /[ À-ÿ]|^[A-Z]/.test(text) && !/^#|^ /.test(text));
  assert.ok(asked.length > 60);
  assert.deepEqual([...new Set(asked)].filter((text) => !known.has(text)), []);

  const refusals = [];
  for (const file of ["accounts.js", "members.js", "companies.js", "contact.js", "support.js", "server.js"]) {
    const code = await read(file);
    refusals.push(...[...code.matchAll(/new AccountError\("((?:[^"\\]|\\.)+)"/g)].map(([, text]) => text));
  }
  const missing = [...new Set(refusals)].filter((text) => !known.has(text) && !SERVER_PATTERNS.some(([pattern]) => new RegExp(pattern).test(text)));
  // Said to the platform's administrators or to another server only.
  assert.deepEqual(missing.filter((text) => !/plateforme|facturation|Introuvable|clé|dresse du cockpit|^Identifiant d'entreprise|^Aucun compte du portail|^La direction de cette entreprise n'a pas ouvert/i.test(text)), []);
});

test("each language has its address, its direction, and says where the others are", async (t) => {
  const { app } = await portal(t);
  const french = await app.inject({ url: "/" });
  assert.match(french.body, /<html lang="fr" dir="ltr">/);
  assert.match(french.body, /<link rel="canonical" href="https:\/\/portail\.example\/">/);
  assert.doesNotMatch(french.body, /<!-- (head|languages|script) -->/);
  const english = await app.inject({ url: "/en" });
  assert.match(english.body, /<html lang="en" dir="ltr">/);
  assert.match(english.body, /Meet Le Gérant/);
  assert.match(english.body, /<script src="\/langues\/en\.js" defer><\/script>\s*<script src="\/portail\.js" defer>/);
  const arabic = await app.inject({ url: "/ar" });
  assert.match(arabic.body, /<html lang="ar" dir="rtl">/);
  assert.match(arabic.body, /تعرّف على مسيّرك الذكي/);
  // The platform's own screen keeps its French.
  assert.match(arabic.body, /lang="fr" dir="ltr" hidden>[\s\S]*Visites et inscriptions/);
  for (const page of [french, english, arabic]) {
    for (const [code, path] of [["fr", "/"], ["en", "/en"], ["ar", "/ar"], ["x-default", "/"]]) {
      assert.ok(page.body.includes(`hreflang="${code}" href="https://portail.example${path}"`), `${code} missing`);
    }
  }
  const words = await app.inject({ url: "/langues/ar.js" });
  assert.match(words.headers["content-type"], /javascript/);
  assert.match(words.body, /^globalThis\.PORTAL_TEXTS = \{/);
});

test("a page the browser has is not sent again; an open session does not see the public page first", async (t) => {
  const { app } = await portal(t);
  for (const url of ["/", "/portail.css", "/portail.js", "/langues/en.js", "/confidentialite"]) {
    const first = await app.inject({ url });
    assert.match(first.headers.etag, /^W\/"/, url);
    const again = await app.inject({ url, headers: { "if-none-match": first.headers.etag } });
    assert.equal(again.statusCode, 304, url);
    assert.equal(again.body, "");
  }
  const signedIn = await app.inject({ url: "/", headers: { cookie: "portal_session=quelconque" } });
  assert.match(signedIn.body, /<html data-entry="app" lang="fr"/);
  assert.equal(signedIn.headers.vary, "Cookie");
  assert.equal((await app.inject({ url: "/api/config" })).json().session, false);
});

test("the legal pages are read without a script, and invent nothing", async (t) => {
  const { app, store } = await portal(t);
  for (const url of ["/mentions-legales", "/confidentialite", "/en/legal-notice", "/en/privacy", "/ar/legal-notice", "/ar/privacy"]) {
    const page = await app.inject({ url });
    assert.equal(page.statusCode, 200, url);
    assert.match(page.body, /<main class="legal">/);
    assert.doesNotMatch(page.body, /<script|<!-- |\{\w+\}/, url);
    assert.match(page.headers["x-robots-tag"], /noindex/);
  }
  assert.match((await app.inject({ url: "/mentions-legales" })).body, /en cours de publication/);
  await store.setSetting("public_site", { identity: { ...IDENTITY, legalName: "Exemple <b>SARL</b>" }, indexable: false });
  const { app: other } = await portal(t, { store });
  const notice = await other.inject({ url: "/mentions-legales" });
  assert.match(notice.body, /Exemple &lt;b&gt;SARL&lt;\/b&gt;/);
  assert.doesNotMatch(notice.body, /en cours de publication/);
  const privacy = (await other.inject({ url: "/confidentialite" })).body;
  assert.match(privacy, /mailto:contact@exemple\.ma/);
  assert.match(privacy, /après 24 mois/);
  assert.match(privacy, /CNDP/);
});

test("search engines list the site only once its identity is complete and the platform opens it", async (t) => {
  const store = createMemoryPlatformStore();
  const admin = { id: "a1", email: "admin@exemple.ma" };
  const site = createSiteService({ store, assertAdmin: (account) => assert.equal(account, admin) });
  await assert.rejects(site.save(admin, { identity: { legalName: "Société Exemple" }, indexable: true }), /complétez : Capital social/);
  await assert.rejects(site.save(admin, { identity: { email: "pas une adresse" } }), /e-mail de contact/);
  const { app } = await portal(t, { store });
  assert.equal((await app.inject({ url: "/sitemap.xml" })).statusCode, 404);
  assert.doesNotMatch((await app.inject({ url: "/robots.txt" })).body, /Sitemap/);

  await site.save(admin, { identity: IDENTITY, indexable: true });
  const { app: open } = await portal(t, { store });
  const home = await open.inject({ url: "/en" });
  assert.equal(home.headers["x-robots-tag"], "index, follow");
  const data = JSON.parse(/<script type="application\/ld\+json">(.+?)<\/script>/.exec(home.body)[1]);
  assert.equal(data["@graph"][0].name, "Société Exemple SARL");
  assert.equal(JSON.stringify(data).includes("price"), false);
  assert.equal((await open.inject({ url: "/sitemap.xml" })).body.match(/<loc>/g).length, 9);
  assert.match((await open.inject({ url: "/robots.txt" })).body, /Sitemap: https:\/\/portail\.example\/sitemap\.xml/);
  // What is not a public page never is listed.
  assert.match((await open.inject({ url: "/api/config" })).headers["x-robots-tag"], /noindex/);
});

test("an address that does not exist is said in the page's language, in JSON to a script", async (t) => {
  const { app } = await portal(t);
  const person = await app.inject({ url: "/en/nothing", headers: { accept: "text/html" } });
  assert.equal(person.statusCode, 404);
  assert.match(person.body, /This page does not exist/);
  const script = await app.inject({ url: "/api/nothing", headers: { accept: "text/html" } });
  assert.equal(script.statusCode, 404);
  assert.equal(script.json().details.code, "NOT_FOUND");
});

test("the e-mails are written in the language of the page they were asked from", async () => {
  const store = createMemoryPlatformStore();
  const mailer = createTestMailer();
  const accounts = createAccountService({ store, mailer, baseUrl: "https://portail.example" });
  await accounts.signUp({ name: "Salma", email: "salma@exemple.ma", password: PASSWORD, language: "ar", source: "https://www.Google.com/search?q=x" });
  const mail = (await mailer.inbox.messages({ limit: 1 }))[0];
  assert.match(mail.text, /https:\/\/portail\.example\/ar#\/verifier\?jeton=/);
  assert.match(mail.subject, /[؀-ۿ]/);
  const [created] = await store.events({ type: "account_created" });
  assert.deepEqual(created.metadata, { language: "ar", source: "google.com" });
  await accounts.requestPasswordReset({ email: "salma@exemple.ma", language: "en" });
  assert.match((await mailer.inbox.messages({ limit: 1 }))[0].subject, /password/);
});

test("the visits are counted without saying who came", async (t) => {
  assert.equal(cleanSource("https://www.Instagram.com/p/abc?x=1"), "instagram.com");
  assert.equal(cleanSource("<script>"), "direct");
  const { app, store } = await portal(t);
  const send = (payload) => app.inject({ method: "POST", url: "/api/audience", headers: { origin: "https://portail.example" }, payload });
  const answer = await send({ event: "visit", language: "ar", source: "facebook.com" });
  assert.equal(answer.statusCode, 202);
  assert.equal(answer.headers["set-cookie"], undefined);
  await send({ event: "visit", language: "ar", source: "facebook.com" });
  await send({ event: "autre", language: "fr" });
  const all = await store.counts({ from: "2000-01-01", to: "2999-12-31" });
  assert.equal(all.length, 1);
  assert.deepEqual(Object.keys(all[0]).sort(), ["count", "day", "language", "name", "source"]);
  assert.equal(all[0].count, 2);
  assert.equal((await app.inject({ url: "/api/admin/audience" })).statusCode, 401);
});

test("the report follows a visit up to a company, and bounds the invented sources", async () => {
  const now = new Date("2026-12-16T10:00:00Z");
  const store = createMemoryPlatformStore({ clock: () => now });
  const audience = createAudienceService({ store, clock: () => now });
  for (let index = 0; index < 60; index += 1) {
    await audience.count({ event: "visit", language: "fr", source: `site-${index}.ma` });
  }
  await store.record({ type: "account_created", accountId: null, metadata: { language: "en", source: "google.com" } });
  const report = await audience.report(30);
  assert.equal(report.totals.visit, 60);
  assert.equal(report.totals.account, 1);
  assert.equal(report.previous.visit, 0);
  assert.equal(report.languages.find((entry) => entry.name === "en").accounts, 1);
  const sources = new Set((await store.counts({ from: "2026-12-16", to: "2026-12-16" })).map((entry) => entry.source));
  assert.ok(sources.size <= 41 && sources.has("autres"));
});

test("what the portal no longer needs goes; what proves a company's life stays", async () => {
  let now = new Date("2024-01-10T10:00:00Z");
  const store = createMemoryPlatformStore({ clock: () => now });
  for (const type of ["contact_message", "login_succeeded", "company_created"]) {
    await store.record({ type, accountId: null, metadata: {} });
  }
  now = new Date("2025-06-10T10:00:00Z");
  assert.deepEqual(await applyRetention({ store, clock: () => now }), { questions: 0, signIns: 1, expired: 0 });
  now = new Date("2026-02-10T10:00:00Z");
  assert.equal((await applyRetention({ store, clock: () => now })).questions, 1);
  assert.deepEqual((await store.events({})).map((event) => event.type), ["company_created"]);
});

test("the public page shows the journey of an order with its profitability, on invented data, and names the backups", async () => {
  const page = await readFile(new URL("../src/platform/frontend/index.html", import.meta.url), "utf8");
  const journey = page.slice(page.indexOf('<ol class="journey">'), page.indexOf("</ol>", page.indexOf('<ol class="journey">')));
  assert.equal(journey.match(/<li>/g).length, 6);
  assert.match(journey, /Le calcul de la rentabilité/);
  assert.match(page, /Exemple avec des données fictives : ni client réel, ni chiffre de H-KIDS/);
  assert.match(page.slice(page.indexOf('data-section="securite"')), /Des sauvegardes chaque nuit/);
});

test("each agent's card says what it really does, and the presentation video plays in pieces", async (t) => {
  const page = await read("frontend/index.html");
  const team = page.slice(page.indexOf('<ul class="agents">'), page.indexOf("<!-- 4. How it starts. -->"));
  assert.equal(team.match(/<ul class="agent-skills">/g).length, 7, "one list of capabilities per card");
  assert.match(team, /Calcule la marge de chaque commande/);
  assert.match(page, /<video class="film-player" controls preload="none"[^>]*poster="\/le-gerant-presentation\.jpg"/);

  const { app } = await portal(t);
  const whole = await app.inject({ url: "/le-gerant-presentation.mp4" });
  assert.equal(whole.statusCode, 200);
  assert.equal(whole.headers["accept-ranges"], "bytes");
  const size = whole.rawPayload.length;
  assert.ok(size > 1_000_000);
  const first = await app.inject({ url: "/le-gerant-presentation.mp4", headers: { range: "bytes=0-1023" } });
  assert.equal(first.statusCode, 206);
  assert.equal(first.headers["content-range"], `bytes 0-1023/${size}`);
  assert.equal(first.rawPayload.length, 1024);
  assert.equal(first.rawPayload.subarray(4, 8).toString("latin1"), "ftyp", "an MP4 from its first bytes");
  const rest = await app.inject({ url: "/le-gerant-presentation.mp4", headers: { range: `bytes=${size - 10}-` } });
  assert.equal(rest.rawPayload.length, 10);
  assert.equal((await app.inject({ url: "/le-gerant-presentation.mp4", headers: { range: `bytes=${size}-` } })).statusCode, 416);
  const poster = await app.inject({ url: "/le-gerant-presentation.jpg" });
  assert.equal(poster.statusCode, 200);
  assert.equal(poster.headers["content-type"], "image/jpeg");
});
