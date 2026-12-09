import assert from "node:assert/strict";
import test from "node:test";
import { InMemoryRepository } from "../src/index.js";
import { SPECIALIST_IDS } from "../src/agent/agent-team.js";
import { agentBriefing } from "../src/agent/company-tools.js";
import { createMemoryImprovementBook } from "../src/agent/improvement-book.js";
import { createMemorySocialInbox } from "../src/agent/social-inbox.js";
import { brandKitTools, socialTools } from "../src/agent/social-tools.js";
import { createMemoryTeamBook } from "../src/agent/team-book.js";
import { brandKitBriefing, createMemoryBrandKitBook, readBrandKit } from "../src/company/brand-kit.js";
import { applyCompanySettings } from "../src/company/company-profile.js";
import { loadMetaSocialConfig } from "../src/integrations/meta-social.js";
import { toolModule } from "../src/security/rights.js";
import { createSocialService } from "../src/social/social-service.js";
import { buildAuthenticatedApi } from "../test-support/api-auth.js";

// The brand kit (cahier des charges plateforme, Lot 1): what the marketing
// agent and the community manager follow, set by the direction. Invented
// addresses and wording only.

const clock = () => new Date("2026-12-09T09:00:00Z");
const KIT = {
  tone: "Chaleureux, vouvoiement, phrases courtes.",
  avoid: "Jamais « pas cher » ; aucune promesse de délai.",
  mentions: "Fabriqué à Marrakech",
  hashtags: "#meubles_enfants chambre",
  extraColors: "#F2C14E",
  formats: ["instagram_carre", "story"],
  images: [{ url: "https://photos.exemple.ma/lit-cabane.jpg?v=2", label: "Lit cabane blanc" }, { url: "https://photos.exemple.ma/bureau.png", label: "" }],
  onlyAuthorizedImages: true
};

const code = (input) => {
  try {
    readBrandKit(input);
    return null;
  } catch (error) {
    return [error.code, error.field];
  }
};

test("the kit is checked whole; nothing wrong is kept", () => {
  const kit = readBrandKit(KIT);
  assert.deepEqual(kit.hashtags, ["meubles_enfants", "chambre"], "the # is taken off");
  assert.deepEqual(kit.extraColors, ["#f2c14e"]);
  assert.deepEqual(kit.formats, ["instagram_carre", "story"]);
  assert.equal(kit.images.length, 2);
  assert.deepEqual(code({ hashtags: ["pas-bon"] }), ["BRAND_HASHTAG_INVALID", "hashtags"]);
  assert.deepEqual(code({ extraColors: ["jaune"] }), ["BRAND_COLOR_INVALID", "extraColors"]);
  assert.deepEqual(code({ formats: ["affiche"] }), ["BRAND_FORMAT_INVALID", "formats"]);
  assert.deepEqual(code({ images: [{ url: "http://photos.exemple.ma/a.jpg" }] }), ["BRAND_IMAGE_INVALID", "images"], "https only");
  assert.deepEqual(code({ images: [{ url: "https://photos.exemple.ma/a.gif" }] }), ["BRAND_IMAGE_INVALID", "images"]);
  assert.deepEqual(code({ onlyAuthorizedImages: true }), ["BRAND_IMAGES_REQUIRED", "images"], "no image to keep to");
  assert.deepEqual(code({ tone: "x".repeat(601) }), ["BRAND_TEXT_TOO_LONG", "tone"]);
});

test("a kit that keeps the images to its own refuses any other, whatever its query", async () => {
  const book = createMemoryBrandKitBook({ clock });
  assert.equal((await book.kit()).configured, false);
  assert.equal(brandKitBriefing(await book.kit()), "", "nothing told while the kit is empty");
  assert.equal((await book.checkImage("https://ailleurs.exemple.ma/x.jpg")).ok, true, "an empty kit lets any image through");

  const kit = await book.set(KIT, { by: "omar" });
  assert.equal(kit.updatedBy, "omar");
  assert.equal((await book.checkImage("https://photos.exemple.ma/lit-cabane.jpg")).ok, true);
  assert.equal((await book.checkImage("https://PHOTOS.exemple.ma/bureau.png?utm=1")).ok, true);
  assert.equal((await book.checkImage("https://ailleurs.exemple.ma/lit-cabane.jpg")).ok, false);
  assert.equal((await book.checkImage("")).ok, true, "a post without an image is not the kit's business");

  await book.set({ ...KIT, onlyAuthorizedImages: false });
  assert.equal((await book.checkImage("https://ailleurs.exemple.ma/x.jpg")).ok, true);
});

test("the marketing agent and the CM are told the kit before a mission; the others are not", async (t) => {
  t.after(() => applyCompanySettings({ fields: {} }));
  applyCompanySettings({ fields: { primaryColor: "#1f6b4f", secondaryColor: "#1d4e89" } });
  const brandKit = createMemoryBrandKitBook({ clock });
  await brandKit.set(KIT);
  const books = { team: createMemoryTeamBook({ clock, agents: SPECIALIST_IDS }), improvement: createMemoryImprovementBook({ clock }), brandKit };
  const told = (await agentBriefing("marketing", { books })).join("\n");
  assert.match(told, /Ton : Chaleureux, vouvoiement/);
  assert.match(told, /#meubles_enfants #chambre/);
  assert.match(told, /#1f6b4f, #1d4e89, #f2c14e/, "the sheet's colours, then the kit's");
  assert.match(told, /Seules celles-ci peuvent accompagner une publication/);
  assert.match((await agentBriefing("community_manager", { books })).join("\n"), /Kit de marque/);
  assert.doesNotMatch((await agentBriefing("finance", { books })).join("\n"), /Kit de marque/);
});

test("kit_marque reads the kit, and a post with an image outside it never reaches « À valider »", async () => {
  const brandKit = createMemoryBrandKitBook({ clock });
  const books = { brandKit };
  const kitTool = brandKitTools({ books })[0];
  assert.equal(kitTool.tool.name, "kit_marque");
  assert.equal(toolModule("kit_marque"), "marketing");
  assert.equal((await kitTool.run({})).kit, null, "an empty kit says so");

  await brandKit.set(KIT);
  const read = await kitTool.run({});
  assert.deepEqual(read.kit.images_autorisees.map((image) => image.adresse), KIT.images.map((image) => image.url));
  assert.equal(read.kit.images_reservees_au_kit, true);

  const repository = new InMemoryRepository();
  const service = createSocialService({ inbox: createMemorySocialInbox({ clock }), client: null, config: loadMetaSocialConfig({}), repository, teamBook: createMemoryTeamBook({ clock, agents: SPECIALIST_IDS }), clock });
  let proposed = 0;
  const social = { ...service, proposePublication: (input) => { proposed += 1; return service.proposePublication(input); } };
  const tools = Object.fromEntries(socialTools({ social, books }, "marketing").map((entry) => [entry.tool.name, entry.run]));
  const post = { reseau: "facebook", texte: "Nouveau lit cabane", hashtags: ["chambre"], date: "20/12/2026", heure: "10:00" };
  const refused = await tools.preparer_publication({ ...post, image_url: "https://ailleurs.exemple.ma/lit.jpg" });
  assert.equal(refused.ok, false);
  assert.match(refused.erreur, /kit de marque/);
  assert.equal(proposed, 0, "nothing goes to « À valider »");
  const kept = await tools.preparer_publication({ ...post, image_url: "https://photos.exemple.ma/lit-cabane.jpg?v=2" });
  assert.equal(kept.ok, true);
  assert.equal(proposed, 1);
});

test("the direction sets the kit in the cockpit; the others only read it", async (t) => {
  const repository = new InMemoryRepository();
  const brandKitBook = createMemoryBrandKitBook({ clock });
  const { app, inject } = await buildAuthenticatedApi({ repository, brandKitBook });
  t.after(() => app.close());
  const operator = await buildAuthenticatedApi({ repository, brandKitBook, role: "operator", userId: "operateur" });
  t.after(() => operator.app.close());

  const empty = JSON.parse((await operator.inject({ method: "GET", url: "/api/company/brand-kit" })).body);
  assert.equal(empty.kit.configured, false);
  assert.equal(empty.canDecide, false);
  assert.ok(empty.formats.story);
  assert.equal((await operator.inject({ method: "PUT", url: "/api/company/brand-kit", payload: KIT })).statusCode, 403);

  const refused = await inject({ method: "PUT", url: "/api/company/brand-kit", payload: { formats: ["affiche"] } });
  assert.equal(refused.statusCode, 400);
  assert.deepEqual(JSON.parse(refused.body).details, { code: "BRAND_FORMAT_INVALID", field: "formats" });

  const saved = JSON.parse((await inject({ method: "PUT", url: "/api/company/brand-kit", payload: KIT })).body);
  assert.equal(saved.kit.configured, true);
  assert.deepEqual(saved.kit.hashtags, ["meubles_enfants", "chambre"]);
  assert.equal(JSON.parse((await operator.inject({ method: "GET", url: "/api/company/brand-kit" })).body).kit.tone, KIT.tone);
});
