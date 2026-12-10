import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { InMemoryRepository } from "../src/index.js";
import { SPECIALISTS } from "../src/agent/agent-team.js";
import { brandPayload, priceMode, setAgentBrief, setPriceMode } from "../src/company/company-profile.js";
import { VIEW_NAMES, interfaceLanguage, viewLabel, viewTitle } from "../src/frontend/interface-language.js";
import { buildAuthenticatedApi } from "../test-support/api-auth.js";

// What two answers of the start questionnaire change: whether a price said
// without « HT » or « TTC » is before or after tax, and the language of the
// cockpit's menu.

const PRICE_TOOL = { type: "function", name: "preparer_document", description: "Prépare un document.", parameters: { type: "object", properties: { lignes: { type: "array", items: { type: "object", properties: { prix_ttc: { type: "boolean", description: "true si le prix donné est TTC (cas par défaut quand l'utilisatrice ne précise pas), false s'il est HT." } } } } } } };

test("a company that announces its prices before tax has its agents read an unsaid price as HT", (t) => {
  t.after(() => setPriceMode("ttc"));
  const instructions = SPECIALISTS.commercial.instructions.join("\n");
  assert.match(instructions, /Un prix est TTC \(prix_ttc = true\) sauf si la mission écrit explicitement « HT »\./, "the text the rule turns round is still written this way");
  const payload = { instructions, tools: [PRICE_TOOL], input: [] };

  // Nothing answered, or TTC: as it always was.
  assert.equal(priceMode(), "ttc");
  assert.equal(brandPayload(payload), payload);
  setPriceMode("n'importe quoi");
  assert.equal(priceMode(), "ttc");

  setPriceMode("ht");
  const told = brandPayload(payload);
  assert.doesNotMatch(told.instructions, /Un prix est TTC \(prix_ttc = true\) sauf/);
  assert.match(told.instructions, /Un prix est HT \(prix_ttc = false\) sauf si la mission écrit explicitement « TTC » ; un prix lu au catalogue est TTC/);
  assert.match(told.instructions, /elle annonce ses prix HORS TAXES\. Un montant dit sans précision est HT/);
  const description = told.tools[0].parameters.properties.lignes.items.properties.prix_ttc.description;
  assert.match(description, /false s'il est HT \(cas par défaut quand la personne ne précise pas/);
  assert.equal(payload.tools[0].parameters.properties.lignes.items.properties.prix_ttc.description.includes("cas par défaut quand l'utilisatrice"), true, "the tool itself is not changed");
});

test("the menu is told in Arabic or in English; French, or a language unknown, is the page's own", async () => {
  assert.equal(interfaceLanguage("ar"), "ar");
  assert.equal(interfaceLanguage("de"), "fr");
  assert.equal(viewLabel("fr", "stock", "Stock"), "Stock");
  assert.equal(viewTitle("en", "orders", "Carnet d'atelier"), "Workshop book");
  assert.equal(viewLabel("ar", "cash", "Caisse"), "الصندوق");
  assert.equal(viewTitle("en", "vue-inconnue", "Titre"), "Titre");

  // Every view of the page has its name in both languages.
  const page = await readFile(new URL("../src/frontend/index.html", import.meta.url), "utf8");
  const views = [...new Set([...page.matchAll(/data-view="([a-z-]+)"/g)].map((match) => match[1]))];
  assert.ok(views.length >= 15);
  for (const language of ["ar", "en"]) {
    assert.deepEqual(views.filter((view) => !VIEW_NAMES[language][view]), [], language);
    assert.ok(VIEW_NAMES[language].more, "the « Plus » button");
  }
});

test("the cockpit says the company's language and price rule to the page, once the direction answered", async (t) => {
  t.after(() => { setPriceMode("ttc"); setAgentBrief(""); });
  const { app, inject } = await buildAuthenticatedApi({ repository: new InMemoryRepository() });
  t.after(() => app.close());

  let me = JSON.parse((await inject({ method: "GET", url: "/api/auth/me" })).body);
  assert.deepEqual([me.language, me.priceMode], ["fr", "ttc"]);

  const answered = await inject({ method: "PUT", url: "/api/company/onboarding", payload: { answers: { "vente.prix": "ht", "langues.interface": "ar" } } });
  assert.equal(answered.statusCode, 200, answered.body);
  me = JSON.parse((await inject({ method: "GET", url: "/api/auth/me" })).body);
  assert.deepEqual([me.language, me.priceMode], ["ar", "ht"]);
  assert.equal(priceMode(), "ht");

  await inject({ method: "PUT", url: "/api/company/onboarding", payload: { answers: { "vente.prix": "ttc", "langues.interface": "fr" } } });
  me = JSON.parse((await inject({ method: "GET", url: "/api/auth/me" })).body);
  assert.deepEqual([me.language, me.priceMode], ["fr", "ttc"]);

  const script = await inject({ method: "GET", url: "/app/interface-language.js" });
  assert.equal(script.statusCode, 200);
  assert.match(script.headers["content-type"], /text\/javascript/);
  assert.match((await inject({ method: "GET", url: "/app/app.js" })).body, /from "\.\/interface-language\.js"/);
});
