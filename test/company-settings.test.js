import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { crc32, deflateSync } from "node:zlib";
import { HkidsDocumentService, InMemoryRepository } from "../src/index.js";
import { COMPANY, PILOT_COMPANY, applyCompanySettings, missingForIssue, profileWithSettings } from "../src/company/company-profile.js";
import { composeLegalLine, createCompanySettingsBook, imageSize, parseLegalLine, readLogoUpload, readSettings } from "../src/company/company-settings.js";
import { HKIDS_FIXED_IDENTITY, companySeal, documentAccent, documentFontFamily, documentSecondAccent, invoiceBankLine } from "../src/documents/hkids-template.js";
import { renderHkidsPdf, resolveDocumentFontPath } from "../src/documents/pdf-renderer.js";
import { pdfText } from "../test-support/document-text.js";
import { PDFDocument, PDFName } from "pdf-lib";
import { renderHkidsDocx } from "../src/documents/docx-renderer.js";
import { buildAuthenticatedApi } from "../test-support/api-auth.js";

// The company's sheet (cahier des charges plateforme, sections 3 to 6): set by
// its direction in the cockpit, printed on the next documents, never made up.
// The pilot's documents stay exactly as they were until its sheet changes.
// Invented companies and identifiers only.

async function tempDir(t) {
  const dir = await mkdtemp(join(tmpdir(), "hkids-company-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

// A real PNG of one colour, width × height.
function png(width, height) {
  const chunk = (type, data) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, "ascii");
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, "ascii"), data])), 0);
    return Buffer.concat([head, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, 0x40)]);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(Buffer.concat(Array.from({ length: height }, () => row)))),
    chunk("IEND", Buffer.alloc(0))
  ]);
}
const dataUrl = (bytes, type = "image/png") => `data:${type};base64,${bytes.toString("base64")}`;

const quote = {
  documentType: "quote",
  documentNumber: "170",
  date: "02/11/2026",
  object: "Lit cabane",
  client: { name: "Client Exemple", address: "Marrakech" },
  items: [{ designation: "Lit cabane 90x190", unit: "U", quantity: 1, unitPriceHt: 3750, amountHt: 3750 }],
  totals: { totalHt: 3750, tva: 750, totalTtc: 4500 },
  payment: { method: "virement bancaire", termsRule: "hkids-60-20-20-2026" }
};

test("the pilot's line of identifiers is read into its parts and written back the same", () => {
  const parts = parseLegalLine(PILOT_COMPANY.legalLine);
  assert.deepEqual(parts, { ice: "002635757000066", if: "47322069", rc: "109155", patente: "47952443", cnss: "2305083", website: "www.hkids.store" });
  assert.equal(composeLegalLine(parts), PILOT_COMPANY.legalLine);
  assert.equal(composeLegalLine({ ice: "001234567000089", rc: "5521" }), "ICE:001234567000089 - RC 5521");
});

test("a sheet's fields are checked; nothing wrong is kept", () => {
  assert.deepEqual(readSettings({ name: "  Atelier  Élan ", addressLines: "12 rue des Arts\n\nFès", leaders: "Sara, Karim", primaryColor: "#1F6B4F" }), {
    name: "Atelier Élan", addressLines: ["12 rue des Arts", "Fès"], leaders: ["Sara", "Karim"], primaryColor: "#1f6b4f"
  });
  const code = (input) => {
    try {
      readSettings(input);
      return null;
    } catch (error) {
      return [error.code, error.field];
    }
  };
  assert.deepEqual(code({ ice: "12345" }), ["ICE_INVALID", "ice"]);
  assert.deepEqual(code({ if: "IF-12" }), ["IDENTIFIER_INVALID", "if"]);
  assert.deepEqual(code({ email: "pas-une-adresse" }), ["EMAIL_INVALID", "email"]);
  assert.deepEqual(code({ name: "" }), ["NAME_REQUIRED", "name"]);
  assert.deepEqual(code({ addressLines: ["a", "b", "c", "d"] }), ["ADDRESS_TOO_LONG", "addressLines"]);
  assert.deepEqual(code({ primaryColor: "vert" }), ["COLOR_INVALID", "primaryColor"]);
  assert.deepEqual(code({ primaryColor: "#f5f5dc" }), ["COLOR_TOO_LIGHT", "primaryColor"], "white text would not be read on it");
  assert.deepEqual(readSettings({ ice: "", unknown: "x" }), { ice: "" }, "an empty field clears it; an unknown one is ignored");
});

test("the sheet changes only what it gives, and the mentions follow the new name", () => {
  const same = profileWithSettings(PILOT_COMPANY, {});
  for (const key of ["name", "shortName", "legalLine", "footerMention", "tagline", "email", "phone", "activity", "commercialRules"]) {
    assert.deepEqual(same[key], PILOT_COMPANY[key], key);
  }
  assert.equal(same.customized, false);

  const renamed = profileWithSettings(PILOT_COMPANY, { fields: { name: "H KIDS SARL", ice: "001234567000089", primaryColor: "#1f6b4f" } });
  assert.equal(renamed.name, "H KIDS SARL");
  assert.equal(renamed.footerMention, "Les produits H KIDS SARL deviennent la propriété du client uniquement après le règlement intégral de la facture.");
  assert.equal(renamed.legalLine, "ICE:001234567000089 - IF 47322069 - RC 109155 - PATENTE 47952443 - CNSS 2305083 - www.hkids.store", "the other identifiers are kept");
  assert.equal(renamed.primaryColor, "#1f6b4f");
  assert.equal(renamed.customized, true);
});

test("a document is not issued while the sheet lacks what it must say", () => {
  assert.deepEqual(missingForIssue(PILOT_COMPANY), []);
  const bare = profileWithSettings({ ...PILOT_COMPANY, addressLines: [], legalLine: "", email: "", phone: "" }, {});
  assert.deepEqual(missingForIssue(bare), ["adresse", "ICE", "e-mail ou téléphone"]);
});

test("a logo is a real PNG or JPEG of 1 Mo at most, whatever its name says", () => {
  assert.deepEqual(imageSize(png(200, 80)), { format: "png", width: 200, height: 80 });
  assert.equal(readLogoUpload(dataUrl(png(200, 80))).format, "png");
  const code = (content) => {
    try {
      readLogoUpload(content);
      return null;
    } catch (error) {
      return error.code;
    }
  };
  assert.equal(code("data:image/gif;base64,R0lGODlh"), "LOGO_INVALID");
  assert.equal(code(dataUrl(Buffer.from("not an image at all"), "image/png")), "LOGO_INVALID", "a renamed file is refused");
  assert.equal(code(dataUrl(png(40, 20))), "LOGO_TOO_SMALL");
  assert.equal(code(Buffer.alloc(1024 * 1024 + 1, 0x89)), "LOGO_TOO_LARGE");
});

test("the sheet survives a restart, keeps its file tag, and its logo is a file beside it", async (t) => {
  const path = join(await tempDir(t), "entreprise.json");
  const applied = [];
  const book = createCompanySettingsBook({ path, clock: () => new Date("2026-12-04T09:00:00Z"), apply: (state) => applied.push(state) });
  await book.update({ name: "Atelier Élan", city: "Fès" }, { by: "sara", fileTag: "ATELIERELAN" });
  await book.update({ city: "", phone: "0522000000" }, { fileTag: "AUTRE" });
  const again = await createCompanySettingsBook({ path }).load();
  assert.deepEqual(again.fields, { name: "Atelier Élan", phone: "0522000000" }, "an emptied field is gone");
  assert.equal(again.fileTag, "ATELIERELAN", "the first tag stays");
  assert.equal(applied.length, 2, "each change is applied at once");

  await book.setLogo(dataUrl(png(300, 100)));
  const logo = await book.logo();
  assert.equal(logo.format, "png");
  assert.deepEqual(await readFile(join(dirname(path), "entreprise-logo.png")), logo.bytes, "kept as a file beside the sheet");
  await book.removeLogo();
  assert.equal(await book.logo(), null);
  assert.equal((await book.load()).logo, null);
});

test("the direction edits the sheet in the cockpit; the next documents print it, and an incomplete one issues nothing", async (t) => {
  t.after(() => applyCompanySettings({ fields: {} }));
  const repository = new InMemoryRepository();
  const documents = new HkidsDocumentService({ repository, outputDir: await tempDir(t) });
  const { app, inject } = await buildAuthenticatedApi({ repository, documentService: documents });
  t.after(() => app.close());
  const operator = await buildAuthenticatedApi({ repository, documentService: documents, role: "operator", userId: "operateur" });
  t.after(() => operator.app.close());

  const read = JSON.parse((await inject({ method: "GET", url: "/api/company/profile" })).body);
  assert.equal(read.profile.name, "H KIDS");
  assert.equal(read.profile.ice, "002635757000066");
  assert.deepEqual(read.missing, []);
  assert.equal(read.canDecide, true);
  assert.equal(JSON.parse((await operator.inject({ method: "GET", url: "/api/company/profile" })).body).canDecide, false);

  assert.equal((await operator.inject({ method: "PUT", url: "/api/company/profile", payload: { name: "Autre" } })).statusCode, 403);
  const refused = await inject({ method: "PUT", url: "/api/company/profile", payload: { ice: "123" } });
  assert.equal(refused.statusCode, 400);
  assert.deepEqual(JSON.parse(refused.body).details, { code: "ICE_INVALID", field: "ice" });

  const saved = JSON.parse((await inject({ method: "PUT", url: "/api/company/profile", payload: { name: "H KIDS SARL", primaryColor: "#1f6b4f" } })).body);
  assert.equal(saved.profile.name, "H KIDS SARL");
  assert.deepEqual(saved.saved.sort(), ["name", "primaryColor"]);
  assert.equal(HKIDS_FIXED_IDENTITY.companyName, "H KIDS SARL", "read when a document is drawn");
  assert.equal(COMPANY.name, "H KIDS SARL");
  assert.deepEqual(documentAccent().map((value) => Math.round(value * 255)), [0x1f, 0x6b, 0x4f]);

  const logo = await inject({ method: "POST", url: "/api/company/logo", payload: { image: dataUrl(png(240, 120)) } });
  assert.equal(logo.statusCode, 201);
  assert.deepEqual(JSON.parse(logo.body).logo, { format: "png", width: 240, height: 120, uploadedAt: JSON.parse(logo.body).logo.uploadedAt });
  const served = await inject({ method: "GET", url: "/api/company/logo" });
  assert.equal(served.headers["content-type"], "image/png");

  // The quote prints the new name; the sheet cleared of its ICE stops the next one.
  const preview = await documents.preview(quote);
  const issued = await documents.generate({ ...quote, previewToken: preview.previewToken, userConfirmation: true });
  assert.equal(issued.status, "generated");
  const cleared = JSON.parse((await inject({ method: "PUT", url: "/api/company/profile", payload: { ice: "" } })).body);
  assert.equal(cleared.profile.ice, "002635757000066", "an emptied identifier goes back to the instance's");
  applyCompanySettings({ fields: { name: "H KIDS SARL", addressLines: [] } });
  assert.deepEqual(missingForIssue(), ["adresse"]);
  const second = { ...quote, documentNumber: "171" };
  const blockedPreview = await documents.preview(second);
  assert.deepEqual(blockedPreview.companyMissing, ["adresse"], "the preview shows what is missing");
  const blocked = await inject({ method: "POST", url: "/api/documents/generate", payload: { ...second, previewToken: blockedPreview.previewToken, userConfirmation: true } });
  assert.equal(blocked.statusCode, 409);
  assert.equal(JSON.parse(blocked.body).details.code, "COMPANY_PROFILE_INCOMPLETE");
  assert.deepEqual(JSON.parse(blocked.body).details.missing, ["adresse"]);
});

test("a Word document carries a PNG logo at its own proportions", async () => {
  const dir = await mkdtemp(join(tmpdir(), "hkids-docx-logo-"));
  try {
    const book = createCompanySettingsBook({ path: join(dir, "entreprise.json"), apply: applyCompanySettings });
    await book.setLogo(dataUrl(png(400, 100)));
    const docx = await renderHkidsDocx({ ...quote, documentTitle: "Devis" });
    assert.ok(docx.includes(Buffer.from("word/media/hkids-logo.png")), "the logo goes in as a PNG");
    assert.ok(!docx.includes(Buffer.from("word/media/hkids-logo.jpg")));
  } finally {
    applyCompanySettings({ fields: {} });
    await rm(dir, { recursive: true, force: true });
  }
});

test("the plans of the sheet are checked, a plan replaced stays known, and the bank details stay the direction's", async (t) => {
  const code = (input) => {
    try {
      readSettings(input);
      return null;
    } catch (error) {
      return error.code;
    }
  };
  assert.equal(code({ paymentPlans: "50 % à la commande ; 40 % à la livraison" }), "PAYMENT_PLAN_INVALID", "90 % is no plan");
  assert.equal(code({ paymentPlans: "50 % demain ; 50 % à la livraison" }), "PAYMENT_PLAN_INVALID");
  assert.equal(code({ rib: "0117800000123" }), "RIB_INVALID");
  assert.deepEqual(readSettings({ paymentPlans: "60 % À LA COMMANDE ; 40 % à la livraison.|100 % à la commande", rib: "011 780 0000123456789012 34", printBankOnInvoices: "on" }), {
    paymentPlans: "60 % à la commande ; 40 % à la livraison\n100 % à la commande", rib: "011780000012345678901234", printBankOnInvoices: true
  });

  const path = join(await tempDir(t), "entreprise.json");
  const book = createCompanySettingsBook({ path });
  await book.update({ paymentPlans: "100 % à la commande" });
  await book.update({ paymentPlans: "50 % à la commande ; 50 % à la livraison" });
  const state = await book.load();
  assert.deepEqual(state.retiredPaymentPlans, ["100 % à la commande"], "the plan replaced is kept for the documents that named it");

  const profile = profileWithSettings({ ...PILOT_COMPANY, paymentPlans: null }, state);
  assert.deepEqual(profile.paymentPlans.map((plan) => plan.key), ["50/50"]);
  assert.match(profile.paymentPlans[0].id, /^plan-50-50-[0-9a-f]{6}$/, "an id from the plan itself, not its place");
  assert.deepEqual(profile.retiredPaymentPlans.map((plan) => plan.key), ["100"]);
  assert.match(profile.commercialRules, /échéanciers approuvés uniquement — 50 % à la commande ; 50 % à la livraison \(standard\)/);
});

test("saved plans wait for the next start; the bank line prints on invoices only when asked", async (t) => {
  t.after(() => applyCompanySettings({ fields: {} }));
  const before = COMPANY.paymentPlans;
  applyCompanySettings({ fields: { paymentPlans: "100 % à la commande", rib: "011780000012345678901234", bankName: "Banque Exemple" } });
  assert.equal(COMPANY.paymentPlans, before, "the plans in force stay those of the start");
  assert.equal(COMPANY.paymentPlansPending, true);
  assert.equal(invoiceBankLine({ documentType: "invoice" }), "", "not printed unless the direction asks");
  applyCompanySettings({ fields: { rib: "011780000012345678901234", bankName: "Banque Exemple", printBankOnInvoices: true } });
  assert.equal(COMPANY.paymentPlansPending, false);
  assert.equal(invoiceBankLine({ documentType: "invoice" }), "Virement : Banque Exemple — RIB 011 780 0000123456789012 34");
  assert.equal(invoiceBankLine({ documentType: "quote" }), "", "an invoice only");
});

test("the bank details are hidden from all but the direction, and the cockpit restarts only where it can", async (t) => {
  t.after(() => applyCompanySettings({ fields: {} }));
  const repository = new InMemoryRepository();
  const documents = new HkidsDocumentService({ repository, outputDir: await tempDir(t) });
  let restarted = 0;
  const { app, inject } = await buildAuthenticatedApi({ repository, documentService: documents, restart: () => { restarted += 1; } });
  t.after(() => app.close());
  const operator = await buildAuthenticatedApi({ repository, documentService: documents, role: "operator", userId: "operateur" });
  t.after(() => operator.app.close());

  const saved = JSON.parse((await inject({ method: "PUT", url: "/api/company/profile", payload: { rib: "011780000012345678901234", paymentPlans: "60 % à la commande ; 20 % avant livraison ; 20 % après installation\n100 % à la commande" } })).body);
  assert.equal(saved.profile.rib, "011780000012345678901234");
  assert.equal(saved.paymentPlansPending, true);
  assert.equal(saved.canRestart, true);
  const seen = JSON.parse((await operator.inject({ method: "GET", url: "/api/company/profile" })).body);
  assert.equal("rib" in seen.profile, false, "never sent to the others");
  assert.equal("bankName" in seen.profile, false);
  assert.equal(seen.canRestart, false);

  assert.equal((await operator.inject({ method: "POST", url: "/api/company/restart", payload: {} })).statusCode, 403);
  assert.equal((await inject({ method: "POST", url: "/api/company/restart", payload: {} })).statusCode, 202);
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.equal(restarted, 1);
  const without = await operator.app.inject({ method: "POST", url: "/api/company/restart", payload: {} });
  assert.notEqual(without.statusCode, 202);
});

test("a cockpit started with the sheet's plans keeps the pilot's ids for the same plans and still reads the others", async (t) => {
  const dir = await tempDir(t);
  const path = join(dir, "entreprise.json");
  await createCompanySettingsBook({ path }).update({ paymentPlans: "60 % à la commande ; 20 % avant livraison ; 20 % après installation\n50 % à la commande ; 50 % à la livraison" });
  const script = `
    const schedule = await import(${JSON.stringify(new URL("../src/documents/payment-schedule.js", import.meta.url).href)});
    const orders = await import(${JSON.stringify(new URL("../src/documents/purchase-order.js", import.meta.url).href)});
    console.log(JSON.stringify({
      standard: schedule.STANDARD_PAYMENT_SCHEDULE_RULE_ID,
      active: Object.keys(schedule.ACTIVE_PAYMENT_SCHEDULE_RULES),
      retired: Object.values(schedule.PAYMENT_SCHEDULE_RULES).filter((rule) => rule.retired).map((rule) => rule.id),
      oldOrderPlan: Boolean(orders.purchaseOrderPaymentPlan("hkids-po-50-50"))
    }));`;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", script], { env: { ...process.env, COMPANY_SETTINGS_PATH: path, COMPANY_NAME: "" }, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  const seen = JSON.parse(run.stdout.trim().split("\n").at(-1));
  assert.equal(seen.standard, "hkids-60-20-20-2026", "the pilot's standard keeps its id");
  assert.equal(seen.active.length, 2);
  assert.match(seen.active[1], /^plan-50-50-/);
  assert.deepEqual(seen.retired.sort(), ["hkids-100-exception", "hkids-40-40-20-exception", "hkids-50-30-20-exception"]);
  assert.equal(seen.oldOrderPlan, true, "an order issued with the pilot's 50/50 is still read");
});

// The company's look (cahier des charges plateforme, Lot 1, identité visuelle):
// a second colour, a typeface, a stamp drawn from the sheet or imported, and a
// signature imported, printed in its box of the documents.
test("the look of the documents is checked: a typeface and a stamp among those offered, a second colour as a code", () => {
  assert.deepEqual(readSettings({ secondaryColor: "#1D4E89", fontFamily: "serif", stampMode: "genere" }), { secondaryColor: "#1d4e89", fontFamily: "serif", stampMode: "genere" });
  const code = (input) => {
    try {
      readSettings(input);
      return null;
    } catch (error) {
      return [error.code, error.field];
    }
  };
  assert.deepEqual(code({ secondaryColor: "bleu" }), ["COLOR_INVALID", "secondaryColor"]);
  assert.deepEqual(code({ fontFamily: "comic" }), ["CHOICE_INVALID", "fontFamily"]);
  assert.deepEqual(code({ stampMode: "tampon" }), ["CHOICE_INVALID", "stampMode"]);
  const plain = profileWithSettings(PILOT_COMPANY, {});
  assert.equal(plain.fontFamily, "sans");
  assert.equal(plain.stampMode, "aucun");
  const looked = profileWithSettings(PILOT_COMPANY, { fields: { fontFamily: "serif", stampMode: "genere", secondaryColor: "#1d4e89" } });
  assert.equal(looked.customized, false, "the look alone does not change what the documents say");
});

async function pdfImages(bytes) {
  const pdf = await PDFDocument.load(bytes);
  return pdf.context.enumerateIndirectObjects().filter(([, object]) => String(object?.dict?.get?.(PDFName.of("Subtype"))) === "/Image").length;
}

async function pdfFontNames(bytes) {
  const pdf = await PDFDocument.load(bytes);
  return pdf.context.enumerateIndirectObjects()
    .filter(([, object]) => String(object?.get?.(PDFName.of("Type"))) === "/FontDescriptor")
    .map(([, object]) => String(object.get(PDFName.of("FontName"))));
}

test("the company's box prints the stamp drawn from its sheet, or the stamp and signature it imported", async (t) => {
  t.after(() => applyCompanySettings({ fields: {} }));
  const dir = await tempDir(t);
  const book = createCompanySettingsBook({ path: join(dir, "entreprise.json"), apply: applyCompanySettings });

  const plain = await renderHkidsPdf({ ...quote, documentTitle: "Devis" });
  const plainImages = await pdfImages(plain);
  assert.equal(companySeal().mode, "aucun");
  assert.ok(!(await pdfText(plain)).includes("ICE 002635757000066"), "no stamp unless chosen");

  await book.update({ stampMode: "genere", secondaryColor: "#1d4e89" });
  assert.deepEqual(companySeal().lines, ["H KIDS", "Marrakech — 0524018420", "ICE 002635757000066"]);
  assert.deepEqual(documentSecondAccent().map((value) => Math.round(value * 255)), [0x1d, 0x4e, 0x89]);
  const generated = await pdfText(await renderHkidsPdf({ ...quote, documentTitle: "Devis" }));
  assert.ok(generated.includes("ICE 002635757000066"), "the stamp carries the company's ICE");

  // An image stamp chosen before any is imported prints none.
  await book.update({ stampMode: "image" });
  assert.equal(companySeal().mode, "aucun");
  await book.setImage("cachet", dataUrl(png(160, 120)));
  await book.setImage("signature", dataUrl(png(200, 60)));
  assert.deepEqual(await readFile(join(dir, "entreprise-cachet.png")), (await book.image("cachet")).bytes, "kept as a file beside the sheet");
  assert.equal(companySeal().mode, "image");
  const sealed = await renderHkidsPdf({ ...quote, documentTitle: "Devis" });
  assert.equal(await pdfImages(sealed), plainImages + 2, "the stamp and the signature are in the document");

  await book.removeImage("signature");
  await book.removeImage("cachet");
  assert.equal(companySeal().mode, "aucun");
  assert.equal(companySeal().signatureFile, null);
  assert.equal(await pdfImages(await renderHkidsPdf({ ...quote, documentTitle: "Devis" })), plainImages);
});

test("a company that chose a serif typeface gets its documents in one, where the server has it", async (t) => {
  t.after(() => applyCompanySettings({ fields: {} }));
  applyCompanySettings({ fields: { fontFamily: "serif" } });
  assert.equal(documentFontFamily(), "serif");
  const path = await resolveDocumentFontPath("regular");
  if (!/times|serif/i.test(path)) {
    t.skip("no serif font on this machine: the sans-serif one is kept");
    return;
  }
  const names = await pdfFontNames(await renderHkidsPdf({ ...quote, documentTitle: "Devis" }));
  assert.ok(names.some((name) => /Times|Serif/i.test(name)), names.join(", "));
  applyCompanySettings({ fields: {} });
  assert.ok(!/times|serif/i.test(await resolveDocumentFontPath("regular")), "back to the sans-serif");
});

test("the direction imports and removes the stamp and the signature in the cockpit; the others only see them", async (t) => {
  t.after(() => applyCompanySettings({ fields: {} }));
  const repository = new InMemoryRepository();
  // One sheet for both, as in one cockpit.
  const companySettingsBook = createCompanySettingsBook({ apply: applyCompanySettings });
  const { app, inject } = await buildAuthenticatedApi({ repository, companySettingsBook });
  t.after(() => app.close());
  const operator = await buildAuthenticatedApi({ repository, companySettingsBook, role: "operator", userId: "operateur" });
  t.after(() => operator.app.close());

  const read = JSON.parse((await inject({ method: "GET", url: "/api/company/profile" })).body);
  assert.equal(read.profile.fontFamily, "sans");
  assert.equal(read.profile.stampMode, "aucun");
  assert.equal(read.cachet, null);
  assert.ok(read.stampModes.genere);

  assert.equal((await inject({ method: "GET", url: "/api/company/images/cachet" })).statusCode, 404, "none imported yet");
  assert.equal((await inject({ method: "GET", url: "/api/company/images/autre" })).statusCode, 404);
  assert.equal((await operator.inject({ method: "POST", url: "/api/company/images/cachet", payload: { image: dataUrl(png(160, 120)) } })).statusCode, 403);
  const tooSmall = await inject({ method: "POST", url: "/api/company/images/signature", payload: { image: dataUrl(png(30, 10)) } });
  assert.equal(tooSmall.statusCode, 400);
  assert.match(JSON.parse(tooSmall.body).error, /^La signature est trop petite pour/);

  const imported = await inject({ method: "POST", url: "/api/company/images/cachet", payload: { image: dataUrl(png(160, 120)) } });
  assert.equal(imported.statusCode, 201);
  assert.equal(JSON.parse(imported.body).cachet.width, 160);
  const served = await operator.inject({ method: "GET", url: "/api/company/images/cachet" });
  assert.equal(served.statusCode, 200);
  assert.equal(served.headers["content-type"], "image/png");

  const chosen = JSON.parse((await inject({ method: "PUT", url: "/api/company/profile", payload: { stampMode: "image", fontFamily: "serif", secondaryColor: "#1d4e89" } })).body);
  assert.equal(chosen.profile.stampMode, "image");
  assert.equal(chosen.profile.fontFamily, "serif");
  assert.equal((await operator.inject({ method: "DELETE", url: "/api/company/images/cachet" })).statusCode, 403);
  const removed = JSON.parse((await inject({ method: "DELETE", url: "/api/company/images/cachet" })).body);
  assert.equal(removed.cachet, null);
  assert.equal((await inject({ method: "GET", url: "/api/company/images/cachet" })).statusCode, 404);
});
