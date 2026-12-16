import assert from "node:assert/strict";
import test from "node:test";
import { createMemoryPlatformStore } from "../src/platform/memory-store.js";
import { createPlatformMailer, createTestInbox } from "../src/platform/mailer.js";
import { buildPlatform, readCookie, SESSION_COOKIE } from "../src/platform/server.js";
import { adminEmailsFrom } from "../src/platform/administration.js";
import { CONTACT_MESSAGE, MAX_PER_DAY, createContactService } from "../src/platform/contact.js";

// The portal's public page (cahier des charges plateforme: « la première
// page », asked by Hiba on 13 December 2026): what the platform does, its
// offers, and a question form for someone who has no account. Invented people
// only.

const BASE_URL = "https://portail.exemple.ma";
const PASSWORD = "example-atelier-26";
const ADMIN = "admin@plateforme.example";
const QUESTION = { name: " Salma  Idrissi ", email: "Salma@Exemple.ma", company: "Menuiserie Exemple", message: "Bonjour,\r\n\r\n\r\n\r\nPeut-on   essayer avant de choisir une offre ?" };

function setUp({ rateLimits = { auth: 1000, other: 1000 }, admins = `${ADMIN}, autre@plateforme.example` } = {}) {
  let now = new Date("2026-12-13T09:00:00Z");
  const clock = () => now;
  const store = createMemoryPlatformStore({ clock });
  const inbox = createTestInbox({ clock });
  const mailer = createPlatformMailer({ env: {}, inbox });
  const app = buildPlatform({ store, mailer, baseUrl: BASE_URL, clock, rateLimits, adminEmails: adminEmailsFrom(admins) });
  const post = (url, payload, headers = {}) => app.inject({ method: "POST", url, payload, headers: { "content-type": "application/json", origin: BASE_URL, ...headers } });
  const get = (url, cookie = "") => app.inject({ method: "GET", url, headers: cookie ? { cookie } : {} });
  async function person(name, email) {
    await post("/api/auth/signup", { name, email, password: PASSWORD });
    const mail = (await inbox.messages({ limit: 50 })).find((message) => message.to === email);
    await post("/api/auth/verify-email", { token: new URL(mail.text.match(/https:\/\/\S+/)[0].replace("/#/", "/")).searchParams.get("jeton") });
    const login = await post("/api/auth/login", { email, password: PASSWORD });
    return `${SESSION_COOKIE}=${readCookie(login.headers["set-cookie"], SESSION_COOKIE)}`;
  }
  return { app, store, inbox, mailer, clock, post, get, person, advance: (hours) => { now = new Date(now.getTime() + hours * 3600 * 1000); } };
}

test("a question from the public page needs no account: it is kept, tidied, and sent to each administrator", async () => {
  const context = setUp();
  const sent = await context.post("/api/contact", QUESTION);
  assert.equal(sent.statusCode, 201);
  assert.deepEqual(sent.json(), { received: true });

  const [event] = await context.store.events({ type: CONTACT_MESSAGE });
  assert.equal(event.accountId, null);
  assert.deepEqual(event.metadata, {
    name: "Salma Idrissi",
    email: "salma@exemple.ma",
    language: "fr",
    company: "Menuiserie Exemple",
    message: "Bonjour,\n\nPeut-on essayer avant de choisir une offre ?"
  });

  const mails = (await context.inbox.messages({ limit: 10 })).filter((mail) => mail.kind === CONTACT_MESSAGE);
  assert.deepEqual(mails.map((mail) => mail.to).sort(), ["admin@plateforme.example", "autre@plateforme.example"]);
  assert.equal(mails[0].subject, "Question reçue sur le portail : Salma Idrissi");
  assert.match(mails[0].text, /^De : Salma Idrissi <salma@exemple\.ma>\nEntreprise : Menuiserie Exemple\n\nBonjour,/);
  // Nothing goes back to the person on its own: the answer is a person's.
  assert.equal(mails.some((mail) => mail.to === "salma@exemple.ma"), false);
});

test("a question that cannot be answered is refused with what is missing, and nothing is kept", async () => {
  const context = setUp();
  const cases = [
    [{ ...QUESTION, name: "  " }, "NAME_REQUIRED"],
    [{ ...QUESTION, name: "a".repeat(121) }, "NAME_TOO_LONG"],
    [{ ...QUESTION, email: "salma@" }, "EMAIL_INVALID"],
    [{ ...QUESTION, email: undefined }, "EMAIL_INVALID"],
    [{ ...QUESTION, company: "b".repeat(121) }, "COMPANY_TOO_LONG"],
    [{ ...QUESTION, message: "Bonjour" }, "MESSAGE_TOO_SHORT"],
    [{ ...QUESTION, message: "c".repeat(2001) }, "MESSAGE_TOO_LONG"],
    [{ ...QUESTION, message: { text: "un objet" } }, "MESSAGE_TOO_SHORT"]
  ];
  for (const [payload, code] of cases) {
    const refused = await context.post("/api/contact", payload);
    assert.equal(refused.statusCode, 400, code);
    assert.equal(refused.json().details.code, code);
  }
  assert.equal((await context.store.events({ type: CONTACT_MESSAGE })).length, 0);
  assert.equal((await context.inbox.messages({ limit: 10 })).length, 0);

  // A name cannot carry a second line into the e-mail's subject.
  await context.post("/api/contact", { ...QUESTION, name: "Salma\r\nBcc: tous@exemple.ma" });
  const [mail] = await context.inbox.messages({ limit: 1 });
  assert.equal(mail.subject, "Question reçue sur le portail : Salma Bcc: tous@exemple.ma");
});

test("a robot that fills the hidden field is told what a person is told, and is not heard", async () => {
  const context = setUp();
  const robot = await context.post("/api/contact", { ...QUESTION, website: "https://exemple.invalid" });
  assert.equal(robot.statusCode, 201);
  assert.deepEqual(robot.json(), { received: true });
  assert.equal((await context.store.events({ type: CONTACT_MESSAGE })).length, 0);
  assert.equal((await context.inbox.messages({ limit: 10 })).length, 0);
});

test("the question form is counted with the sign-in routes, refuses another site, and takes a bounded number a day", async () => {
  const limited = setUp({ rateLimits: { auth: 2, other: 1000 } });
  assert.equal((await limited.post("/api/contact", QUESTION)).statusCode, 201);
  assert.equal((await limited.post("/api/contact", QUESTION)).statusCode, 201);
  const third = await limited.post("/api/contact", QUESTION);
  assert.equal(third.statusCode, 429);
  assert.equal(third.json().details.code, "RATE_LIMITED");
  // The reading routes are counted apart.
  assert.equal((await limited.get("/api/config")).statusCode, 200);

  const context = setUp();
  assert.equal((await context.post("/api/contact", QUESTION, { origin: "https://ailleurs.exemple" })).statusCode, 403);
  assert.equal((await context.app.inject({ method: "POST", url: "/api/contact", payload: "name=x", headers: { "content-type": "application/x-www-form-urlencoded" } })).statusCode, 415);

  for (let index = 0; index < MAX_PER_DAY; index += 1) {
    await context.store.record({ type: CONTACT_MESSAGE, metadata: { name: "x", email: "x@exemple.ma", company: "", message: "déjà reçu" } });
  }
  const full = await context.post("/api/contact", QUESTION);
  assert.equal(full.statusCode, 429);
  assert.equal(full.json().details.code, "CONTACT_FULL");
  context.advance(25);
  assert.equal((await context.post("/api/contact", QUESTION)).statusCode, 201);
});

test("a mail server that refuses loses no question, and a portal without administrators keeps it too", async () => {
  const store = createMemoryPlatformStore();
  const lines = [];
  const service = createContactService({
    store,
    mailer: { send: async () => { throw new Error("connexion refusée"); } },
    adminEmails: [ADMIN],
    log: (line) => lines.push(line)
  });
  assert.deepEqual(await service.send(QUESTION), { received: true });
  assert.equal((await store.events({ type: CONTACT_MESSAGE })).length, 1);
  assert.match(lines[0], /gardée au journal, e-mail non parti : connexion refusée/);

  const alone = setUp({ admins: "" });
  assert.equal((await alone.post("/api/contact", QUESTION)).statusCode, 201);
  assert.equal((await alone.store.events({ type: CONTACT_MESSAGE })).length, 1);
  assert.equal((await alone.inbox.messages({ limit: 10 })).length, 0);
});

test("the platform's administration reads the questions, newest first; no one else does", async () => {
  const context = setUp();
  await context.post("/api/contact", QUESTION);
  context.advance(1);
  await context.post("/api/contact", { name: "Karim Tazi", email: "karim@exemple.ma", message: "Quel est le prix pour dix personnes ?", language: "Français" });

  const admin = await context.person("Admin Plateforme", ADMIN);
  const overview = (await context.get("/api/admin/overview", admin)).json();
  assert.deepEqual(overview.messages.map((message) => message.name), ["Karim Tazi", "Salma Idrissi"]);
  assert.deepEqual(overview.messages[0], { at: "2026-12-13T10:00:00.000Z", name: "Karim Tazi", email: "karim@exemple.ma", company: "", message: "Quel est le prix pour dix personnes ?", language: "Français" });

  const other = await context.person("Sara Benali", "sara@atelier.ma");
  assert.equal((await context.get("/api/admin/overview", other)).statusCode, 403);
  assert.equal((await context.get("/api/admin/overview")).statusCode, 401);
});

test("the public page is the portal's first page: what it does, its offers and its question form, with no other site", async () => {
  const context = setUp();
  const [page, script, sheet] = await Promise.all(["/", "/portail.js", "/portail.css"].map(async (url) => (await context.get(url)).payload));

  // The page a person lands on, and the three places it leads to.
  assert.match(page, /<section class="landing" data-kind="public" data-view="bienvenue">/);
  assert.match(script, /path: path \|\| "bienvenue"/, "no address after the #: the public page");
  for (const address of ["#/inscription", "#/connexion", "#/bienvenue?voir=offres", "#/bienvenue?voir=contact", "#/bienvenue?voir=fonctions"]) {
    assert.ok(page.includes(`href="${address}"`), address);
  }
  for (const section of ["fonctions", "offres", "contact"]) {
    assert.match(page, new RegExp(`data-section="${section}"`), section);
  }
  // The offers shown are the open ones, read without an account.
  const config = (await context.get("/api/config")).json();
  assert.ok(config.offers.length > 0);
  assert.ok(config.offers.every((offer) => typeof offer.label === "string" && "priceMad" in offer && "trialDays" in offer));
  assert.equal("aiBudgetUsd" in config.offers[0], false, "what an offer costs the platform is not on the public page");

  // The form: its fields are the service's, and the one no person sees.
  const form = page.slice(page.indexOf('data-form="contact"'), page.indexOf("</form>", page.indexOf('data-form="contact"')));
  assert.deepEqual([...form.matchAll(/ name="([a-z]+)"/g)].map((match) => match[1]), ["name", "email", "company", "message", "website"]);
  assert.match(form, /<div class="trap" aria-hidden="true">[\s\S]*name="website" tabindex="-1" autocomplete="off"/);
  assert.match(sheet, /\.trap \{ position: absolute; width: 1px; height: 1px;/);
  assert.match(script, /call\("\/api\/contact", \{ \.\.\.data, language \}\)/);

  // Still nothing from elsewhere, and no style written in the page.
  // Its own address apart: the canonical one, the languages, the shared card.
  const ours = /<link rel="(?:canonical|alternate)"[^>]*>|<meta property="og:[^>]*>|<meta name="twitter:[^>]*>|<script type="application\/ld\+json">.*?<\/script>/gs;
  assert.doesNotMatch(page.replace(ours, ""), /https?:\/\//);
  assert.doesNotMatch(page, /\sstyle="|<style[\s>]/);
});
