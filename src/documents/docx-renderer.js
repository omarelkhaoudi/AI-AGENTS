import { readFile } from "node:fs/promises";
import yazl from "yazl";
import { COMPANY, printedDocumentNumber } from "../company/company-profile.js";
import { imageSize } from "../company/company-settings.js";
import { DELIVERY_NOTE_PROFILES, HKIDS_DOCUMENT_TYPES } from "./document-schema.js";
import {
  HKIDS_FIXED_IDENTITY,
  companyLogoPath,
  deliveryNoteReferences,
  documentLanguage,
  documentTitleFor,
  invoiceBankLine,
  referenceLabelFor
} from "./hkids-template.js";
import { documentLabels, vatPercent } from "./document-labels.js";
import { SETTLEMENT_WORDING, amountInWordsSentence, amountInWordsSentenceArabic, formatMoney, invoiceDiscountLabel, invoiceShowsLineTaxes } from "./pdf-renderer.js";
import { createQuotePresentation } from "./quote-presentation.js";

// The logo's part in the package and its height (EMU), set for each render.
const LOGO_WIDTH = 1944000;
const LOGO_HEIGHT = 1260000;
let logoPart = { name: "hkids-logo.jpg", cy: LOGO_HEIGHT };

// The language of the copy, set for each render as its PDF's: in Arabic the
// words the document prints of its own are said in Arabic (document-labels.js)
// and every paragraph, run and table is written right to left; what the
// company and its clients wrote stays as they wrote it.
let rtl = false;
let labels = documentLabels("fr");

// The French words of the Word copy and their Arabic, taken from the labels
// the PDF prints, so both files say the same thing.
function arabicWords() {
  const ar = documentLabels("ar");
  const fr = documentLabels("fr");
  const words = new Map();
  for (const key of Object.keys(fr.columns)) {
    words.set(fr.columns[key], ar.columns[key]);
  }
  for (const key of ["totalHt", "totalTtc", "totalBrutHt", "totalNetHt", "optionsHt", "totalTtcWithoutOptions", "totalTtcWithOptions", "received", "specifications", "paymentTerms", "paymentMethod", "note", "addressedTo"]) {
    words.set(fr[key], ar[key]);
  }
  for (const type of Object.keys(fr.closing)) {
    words.set(fr.closing[type].title, ar.closing[type].title);
  }
  for (const type of Object.keys(fr.settlement)) {
    words.set(fr.settlement[type].title, ar.settlement[type].title);
    words.set(fr.settlement[type].method, ar.settlement[type].method);
  }
  for (const [label, arabic] of [
    ["Pu HT", ar.columns.unitPriceHtShort], ["Pu Brut", ar.columns.unitPriceHtShort], ["Remise", "الخصم"], ["Montant TTC", "المبلغ مع الرسوم"],
    ["Part", "الحصة"], ["Condition", "الشرط"], ["MENTIONS", "ملاحظات"], ["Objet", "الموضوع"], ["Date", ar.date],
    ["Moyen de paiement", ar.paymentMethod], ["Conditions de règlement", ar.paymentTerms], ["Échéancier : non défini.", "جدول الأداء : غير محدد."]
  ]) {
    words.set(label, arabic);
  }
  return words;
}
const ARABIC_WORDS = arabicWords();

// A word the copy prints of its own, in the document's language.
function say(french) {
  if (!rtl) {
    return french;
  }
  const exact = ARABIC_WORDS.get(french);
  if (exact) {
    return exact;
  }
  // « TOTAL TVA 20 % », « TVA 20 % »
  const vat = /^(?:TOTAL )?TVA (\d+(?:[.,]\d+)?) %$/.exec(french);
  return vat ? labels.totalTva(vat[1]) : french;
}

// « Référence devis: 170 — Référence facture: 80 » in the document's language.
function sayReferences(text) {
  if (!rtl || !text) {
    return text;
  }
  return Object.entries(labels.references)
    .sort((a, b) => b[0].length - a[0].length)
    .reduce((line, [french, arabic]) => line.split(`${french}:`).join(`${arabic} :`), text);
}

function titleOf(type) {
  return rtl ? labels.titles[type] ?? documentTitleFor(type) : documentTitleFor(type);
}

function numberWord() {
  return rtl ? labels.number : "N°";
}

function amountSentence(document) {
  return rtl ? amountInWordsSentenceArabic(document) : amountInWordsSentence(document);
}

export async function renderHkidsDocx(document) {
  rtl = documentLanguage() === "ar";
  labels = documentLabels(rtl ? "ar" : "fr");
  const zip = new yazl.ZipFile();
  const logoBytes = await extractLogoBytes();
  // The company's logo, PNG or JPEG, at its own proportions (the pilot's is
  // drawn as it always was).
  const size = logoBytes ? imageSize(logoBytes) : null;
  logoPart = {
    name: `hkids-logo.${size?.format === "png" ? "png" : "jpg"}`,
    cy: size && size.width > 0 && (COMPANY.logoFile || !COMPANY.pilot) ? Math.round(LOGO_WIDTH * size.height / size.width) : LOGO_HEIGHT
  };
  const documentXml = createDocumentXml(document);

  zip.addBuffer(Buffer.from(contentTypes()), "[Content_Types].xml");
  zip.addBuffer(Buffer.from(rootRels()), "_rels/.rels");
  zip.addBuffer(Buffer.from(documentRels()), "word/_rels/document.xml.rels");
  zip.addBuffer(Buffer.from(stylesXml()), "word/styles.xml");
  zip.addBuffer(Buffer.from(documentXml), "word/document.xml");
  if (logoBytes) {
    zip.addBuffer(logoBytes, `word/media/${logoPart.name}`);
  }
  zip.end();

  return new Promise((resolve, reject) => {
    const chunks = [];
    zip.outputStream.on("data", (chunk) => chunks.push(chunk));
    zip.outputStream.on("end", () => resolve(Buffer.concat(chunks)));
    zip.outputStream.on("error", reject);
  });
}

function isGoodsOnlyDeliveryNote(document) {
  return document.documentType === HKIDS_DOCUMENT_TYPES.DELIVERY_NOTE
    && document.deliveryNoteProfile === DELIVERY_NOTE_PROFILES.GOODS_ONLY;
}

function createDocumentXml(document) {
  if (document.documentType === HKIDS_DOCUMENT_TYPES.QUOTE) {
    return wrapDocument(createQuoteBody(document));
  }
  if (isGoodsOnlyDeliveryNote(document)) {
    return wrapDocument(createGoodsOnlyDeliveryNoteBody(document));
  }
  if (document.documentType === HKIDS_DOCUMENT_TYPES.PAYMENT_RECEIPT) {
    return wrapDocument(createReceiptBody(document));
  }

  // A credit note is drawn as an invoice, as its PDF is.
  const invoice = [HKIDS_DOCUMENT_TYPES.INVOICE, HKIDS_DOCUMENT_TYPES.CREDIT_NOTE].includes(document.documentType);
  // An invoice discounted by a fixed amount states its lines in HT only, as its
  // PDF does: invoiceShowsLineTaxes says why.
  const htOnly = invoice && !invoiceShowsLineTaxes(document);
  const headers = (htOnly
    ? ["Désignation", "Qté", "Unité", "PU HT", "Total HT"]
    : invoice
      ? HKIDS_FIXED_IDENTITY.invoiceColumns
      : ["Désignation", "Qté", "Prix unitaire HT", "Montant HT"]).map(say);
  const rows = document.items.map((item) => tr(htOnly
    ? [
      item.designation,
      String(item.quantity),
      item.unit,
      formatMoney(item.unitPriceHt),
      formatMoney(item.netAmountHt)
    ]
    : invoice
    ? [
      item.designation,
      String(item.quantity),
      item.unit,
      formatMoney(item.unitPriceHt),
      formatMoney(item.tva),
      formatMoney(item.unitPriceTtc),
      // The net line amount: on a discounted line the gross stays readable in
      // "Pu Brut", and the rebate is stated in the totals below.
      formatMoney(item.netAmountHt),
      formatMoney(item.totalTtc)
    ]
    : [
      item.designation,
      String(item.quantity),
      formatMoney(item.unitPriceHt),
      formatMoney(item.amountHt)
    ])).join("");

  // A discounted invoice states the gross, the rebate and the net, as the quote
  // does. Every figure is the engine's; an invoice without a rebate keeps its
  // three usual rows.
  const discountLabel = invoiceDiscountLabel(document) && (rtl ? labels.discount(invoiceDiscountLabel(document)) : invoiceDiscountLabel(document));
  const totalRows = discountLabel
    ? [
      [say("TOTAL BRUT HT"), formatMoney(document.totals.totalBrutHt)],
      [discountLabel, formatMoney(document.totals.totalDiscount)],
      [say("TOTAL NET HT"), formatMoney(document.totals.totalHt)],
      [say(`TOTAL TVA ${vatPercent(document)} %`), formatMoney(document.totals.tva)],
      [say("TOTAL TTC"), formatMoney(document.totals.totalTtc)]
    ]
    : [
      [say("TOTAL HT"), formatMoney(document.totals.totalHt)],
      [say(`TOTAL TVA ${vatPercent(document)} %`), formatMoney(document.totals.tva)],
      [say("TOTAL TTC"), formatMoney(document.totals.totalTtc)]
    ];
  const totals = totalRows.map((row, index) => tr(row, { bold: index === totalRows.length - 1 })).join("");

  const objectLine = document.object ? p(`${say("Objet")} : ${document.object}`) : "";
  const noteLine = document.note ? p(`${say("Note")} : ${document.note}`) : "";
  if (document.documentType === HKIDS_DOCUMENT_TYPES.PURCHASE_ORDER) {
    return wrapDocument(purchaseOrderBody(document, { headers, rows, totals, objectLine, noteLine }));
  }
  const settlement = SETTLEMENT_WORDING[document.documentType];
  const method = rtl ? labels.method(document.payment.method) : document.payment.method;
  const paymentLines = settlement
    ? [p(`${amountSentence(document)}.`), p(say(settlement.title), { bold: true }), p(`${say(settlement.method)} : ${method}`), noteLine]
    : [p(say("MENTIONS"), { bold: true }), noteLine, p(`${say("Moyen de paiement")} : ${method}`), p(`${say("Conditions de règlement")} : ${document.payment.terms}`)];
  if (invoiceBankLine(document)) {
    paymentLines.push(p(invoiceBankLine(document)));
  }
  const body = [
    p(HKIDS_FIXED_IDENTITY.legalLine, { align: "center", size: 15 }),
    logo(),
    p(HKIDS_FIXED_IDENTITY.companyName, { bold: true, align: "right" }),
    p(HKIDS_FIXED_IDENTITY.addressLines.join(" "), { align: "right" }),
    ...HKIDS_FIXED_IDENTITY.contactLines.map((line) => p(line, { align: "right" })),
    p(`${titleOf(document.documentType)} ${numberWord()} ${printedDocumentNumber(document)}`, { bold: true, size: 34 }),
    p(`${say("Date")} : ${displayDate(document.date)}`),
    referenceLabelFor(document) ? p(sayReferences(referenceLabelFor(document))) : "",
    p(say("Adressé à :"), { bold: true }),
    p(document.client.name),
    p(document.client.address),
    objectLine,
    table(tr(headers, { bold: true, shade: "7FA696", white: true }) + rows),
    p(""),
    table(totals),
    ...paymentLines,
    p(HKIDS_FIXED_IDENTITY.footerMention, { size: 17 }),
    p(HKIDS_FIXED_IDENTITY.privacyMention, { size: 14 })
  ].join("");

  return wrapDocument(body);
}

// The Word copy of a receipt carries the same text as its PDF: what was paid
// for, the amount received, the sum written out and how it was paid.
function createReceiptBody(document) {
  const rows = document.items.map((item) => tr([item.designation, formatMoney(item.amountHt)])).join("");
  const settlement = SETTLEMENT_WORDING[document.documentType];
  const closing = labels.closing[document.documentType];
  return [
    p(HKIDS_FIXED_IDENTITY.legalLine, { align: "center", size: 15 }),
    logo(),
    p(HKIDS_FIXED_IDENTITY.companyName, { bold: true, align: "right" }),
    p(HKIDS_FIXED_IDENTITY.addressLines.join(" "), { align: "right" }),
    ...HKIDS_FIXED_IDENTITY.contactLines.map((line) => p(line, { align: "right" })),
    p(`${titleOf(document.documentType)} ${numberWord()} ${printedDocumentNumber(document)}`, { bold: true, size: 34 }),
    document.object ? p(`${say("Objet")} : ${document.object}`) : "",
    p(`${say("Date")} : ${displayDate(document.date)}`),
    referenceLabelFor(document) ? p(sayReferences(referenceLabelFor(document))) : "",
    p(say("Adressé à :"), { bold: true }),
    p(document.client.name),
    p(document.client.address),
    table(tr(["Désignation", "Montant"].map(say), { bold: true, shade: "7FA696", white: true }) + rows),
    p(""),
    table(tr([say("MONTANT REÇU"), formatMoney(document.totals.totalTtc)], { bold: true })),
    p(`${amountSentence(document)}.`),
    p(say(settlement.title), { bold: true }),
    p(`${say(settlement.method)} : ${rtl ? labels.method(document.payment.method) : document.payment.method}`),
    document.note ? p(`${say("Note")} : ${document.note}`) : "",
    p(say("POUR ACQUIT"), { bold: true }),
    p(rtl ? `${closing.left(HKIDS_FIXED_IDENTITY.signatureName)} — ${labels.name} ${closing.leftSign}` : `Reçu par ${HKIDS_FIXED_IDENTITY.signatureName} — Nom, signature et cachet :`),
    p(rtl ? `${closing.right} — ${labels.name} ${document.client.name} — ${closing.rightSign}` : `Versé par le client — Nom : ${document.client.name} — Signature :`),
    p(HKIDS_FIXED_IDENTITY.footerMention, { size: 17 }),
    p(HKIDS_FIXED_IDENTITY.privacyMention, { size: 14 })
  ].join("");
}

// The Word copy of a purchase order carries the same text as the PDF. The
// reference visual is left to the PDF.
function purchaseOrderBody(document, { headers, rows, totals, objectLine, noteLine }) {
  const specifications = document.specifications ?? [];
  const instalments = document.payment.instalments ?? [];
  const closing = labels.closing[document.documentType];
  return [
    logo(),
    p(HKIDS_FIXED_IDENTITY.companyName, { bold: true, align: "right" }),
    ...HKIDS_FIXED_IDENTITY.addressLines.map((line) => p(line, { align: "right" })),
    ...HKIDS_FIXED_IDENTITY.contactLines.map((line) => p(line, { align: "right" })),
    p(`${titleOf(document.documentType)} ${numberWord()} ${printedDocumentNumber(document)}`, { bold: true, size: 34 }),
    objectLine,
    p(`${say("Date")} : ${displayDate(document.date)}`),
    referenceLabelFor(document) ? p(sayReferences(referenceLabelFor(document))) : "",
    p(say("Adressé à :"), { bold: true }),
    p(document.client.name),
    p(document.client.address),
    table(tr(headers, { bold: true, shade: "7FA696", white: true }) + rows),
    p(""),
    table(totals),
    ...(specifications.length > 0
      ? [p(say("CARACTÉRISTIQUES ET FINITIONS"), { bold: true }), ...specifications.map((line) => p(`• ${line}`))]
      : []),
    p(say("CONDITIONS DE RÈGLEMENT"), { bold: true }),
    ...instalments.map((instalment) => p(`${instalment.percent} % ${rtl ? labels.due(instalment.due) : instalment.due} : ${formatMoney(instalment.amount)}.`)),
    document.payment.method ? p(`${say("Moyen de paiement")} : ${rtl ? labels.method(document.payment.method) : document.payment.method}`) : "",
    noteLine,
    p(say("BON POUR ACCORD"), { bold: true }),
    p(rtl ? `${closing.left(HKIDS_FIXED_IDENTITY.signatureName)} — ${labels.name} ${closing.leftSign}` : `Pour ${HKIDS_FIXED_IDENTITY.signatureName} — Nom, signature et cachet :`),
    p(rtl ? `${closing.right} — ${labels.name} ${document.client.name} — ${closing.rightSign}` : `Le client — Nom : ${document.client.name} — Signature :`),
    p(HKIDS_FIXED_IDENTITY.footerMention, { size: 17 }),
    p(HKIDS_FIXED_IDENTITY.privacyMention, { size: 14 }),
    p(HKIDS_FIXED_IDENTITY.legalLine, { size: 15 })
  ].join("");
}

function wrapDocument(body) {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="720" w:right="720" w:bottom="720" w:left="720"/></w:sectPr></w:body></w:document>`;
}

/**
 * The editable quote. It reads the same view as the PDF renderer, so the two
 * files state the same thing by construction rather than by inspection, and
 * neither of them computes an amount.
 */
function createQuoteBody(document) {
  const view = createQuotePresentation(document);

  // A lot's title and its sub-total are set apart, in bold.
  const rows = view.rows.map((row) => tr(row.kind === "line" ? [...row.cells] : [say(row.cells[0]), ...row.cells.slice(1)], { bold: row.kind !== "line", ...(row.kind === "lot" ? { shade: "EEF3F0" } : {}) })).join("");
  const totals = view.totalRows
    .map((row, index) => tr([rtl && /^REMISE\b/.test(row[0]) ? labels.discount(row[0]) : say(row[0]), ...row.slice(1)], { bold: index === view.totalRows.length - 1 }))
    .join("");

  const scheduleBlock = view.scheduleAvailable
    ? table(
      tr(["Part", "Condition", "Montant TTC"].map(say), { bold: true, shade: "7FA696", white: true })
      + view.installments.map((installment) => tr(rtl ? [installment.cells[0], labels.due(installment.cells[1]), installment.cells[2]] : [...installment.cells])).join("")
    )
    // Not filled in with the standard plan: a schedule nobody chose is not a
    // schedule.
    : p(say("Échéancier : non défini."));

  return [
    p(view.issuer.legalLine, { align: "center", size: 15 }),
    logo(),
    p(view.issuer.name, { bold: true, align: "right" }),
    p(view.issuer.addressLines.join(" "), { align: "right" }),
    ...view.issuer.contactLines.map((line) => p(line, { align: "right" })),
    // An assigned number is part of the title; the register's sentence for a
    // number not given yet keeps a line of its own.
    p(view.numberAssigned ? `${titleOf(view.documentType)} ${numberWord()} ${view.numberText}` : titleOf(view.documentType), { bold: true, size: 34 }),
    view.numberAssigned ? "" : p(`${numberWord()} : ${view.numberText}`),
    p(`${say("Date")} : ${view.dateText}`),
    p(say("Adressé à :"), { bold: true }),
    p(view.client.name),
    p(view.client.address),
    table(tr(view.columns.map(say), { bold: true, shade: "7FA696", white: true }) + rows),
    p(""),
    table(totals),
    p(""),
    p(say("CONDITIONS DE RÈGLEMENT"), { bold: true }),
    p(`${say("Moyen de paiement")} : ${rtl ? labels.method(view.paymentMethod) : view.paymentMethod}`),
    p(view.paymentTerms),
    scheduleBlock,
    p(view.footerMention, { size: 17 }),
    p(view.privacyMention, { size: 14 })
  ].join("");
}

/**
 * The delivery note of a commercial file: what is delivered, and nothing about
 * what it costs.
 *
 * No total, no VAT, no payment block and no price column — not hidden, absent.
 * The document itself carries no amount, so there is none to read here: this
 * function never touches document.totals or document.payment.
 */
function createGoodsOnlyDeliveryNoteBody(document) {
  const rows = document.items
    .map((item) => tr([item.designation ?? "", String(item.quantity), item.unit ?? ""]))
    .join("");

  // Only the references the document holds. None is invented, and a missing one
  // prints nothing rather than an empty label.
  const references = deliveryNoteReferences(document)
    .map((reference) => p(`${rtl ? labels.references[reference.label] ?? reference.label : reference.label} : ${reference.value}`))
    .join("");

  return [
    p(HKIDS_FIXED_IDENTITY.legalLine, { align: "center", size: 15 }),
    logo(),
    p(HKIDS_FIXED_IDENTITY.companyName, { bold: true, align: "right" }),
    p(HKIDS_FIXED_IDENTITY.addressLines.join(" "), { align: "right" }),
    ...HKIDS_FIXED_IDENTITY.contactLines.map((line) => p(line, { align: "right" })),
    p(`${titleOf(document.documentType)} ${numberWord()} ${printedDocumentNumber(document)}`, { bold: true, size: 34 }),
    p(say("Adressé à :"), { bold: true }),
    p(document.client.name),
    p(document.client.address),
    references,
    table(tr(["Désignation", "Qté", "Unité"].map(say), { bold: true, shade: "7FA696", white: true }) + rows),
    p(""),
    // Written exactly as the document carries it: a delivery nobody has
    // scheduled reads "Date de livraison : à définir".
    p(document.deliveryDateText, { bold: true }),
    p(HKIDS_FIXED_IDENTITY.footerMention, { size: 17 }),
    p(HKIDS_FIXED_IDENTITY.privacyMention, { size: 14 })
  ].join("");
}

function p(text = "", { bold = false, align = null, size = 20 } = {}) {
  const pPr = rtl || align ? `<w:pPr>${rtl ? "<w:bidi/>" : ""}${align ? `<w:jc w:val="${align}"/>` : ""}</w:pPr>` : "";
  return `<w:p>${pPr}<w:r>${runProperties({ bold, size })}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`;
}

// A run's look; in Arabic its complex-script font, size and weight too, and
// « rtl » so Word lays it right to left.
function runProperties({ bold = false, size = null, white = false } = {}) {
  const b = bold ? `<w:b/>${rtl ? "<w:bCs/>" : ""}` : "";
  const color = white ? '<w:color w:val="FFFFFF"/>' : "";
  const sz = size ? `<w:sz w:val="${size}"/>${rtl ? `<w:szCs w:val="${size}"/>` : ""}` : "";
  const fonts = rtl ? '<w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/>' : '<w:rFonts w:ascii="Arial" w:hAnsi="Arial"/>';
  const direction = rtl ? '<w:rtl/><w:lang w:bidi="ar-MA"/>' : "";
  return `<w:rPr>${fonts}${b}${color}${sz}${direction}</w:rPr>`;
}

function table(rows) {
  return `<w:tbl><w:tblPr>${rtl ? "<w:bidiVisual/>" : ""}<w:tblW w:w="0" w:type="auto"/><w:tblBorders><w:top w:val="single" w:sz="6" w:space="0" w:color="D9D9D9"/><w:left w:val="single" w:sz="6" w:space="0" w:color="D9D9D9"/><w:bottom w:val="single" w:sz="6" w:space="0" w:color="D9D9D9"/><w:right w:val="single" w:sz="6" w:space="0" w:color="D9D9D9"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="E7E7E7"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="E7E7E7"/></w:tblBorders></w:tblPr>${rows}</w:tbl>`;
}

function tr(values, { bold = false, shade = null, white = false } = {}) {
  return `<w:tr>${values.map((value, index) => tc(value, { bold, shade, white, align: index === 0 ? "left" : "center" })).join("")}</w:tr>`;
}

function tc(value, { bold = false, shade = null, white = false, align = "left" } = {}) {
  const shd = shade ? `<w:shd w:fill="${shade}"/>` : "";
  return `<w:tc><w:tcPr><w:tcW w:w="2300" w:type="dxa"/>${shd}</w:tcPr><w:p><w:pPr>${rtl ? "<w:bidi/>" : ""}<w:jc w:val="${align}"/></w:pPr><w:r>${runProperties({ bold, white })}<w:t xml:space="preserve">${escapeXml(value)}</w:t></w:r></w:p></w:tc>`;
}

function logo() {
  return `<w:p><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${LOGO_WIDTH}" cy="${logoPart.cy}"/><wp:docPr id="1" name="Hkids logo"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="0" name="${logoPart.name}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rIdLogo"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${LOGO_WIDTH}" cy="${logoPart.cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
}

// An override that is set to an empty string is not an override. `??` alone let
// HKIDS_LOGO_PATH="" through, and readFile("") fails: a variable left blank in a
// copied .env would have broken every Word document.
async function extractLogoBytes() {
  return readFile(companyLogoPath());
}

function contentTypes() {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpg" ContentType="image/jpeg"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`;
}

function rootRels() {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;
}

function documentRels() {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdLogo" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${logoPart.name}"/></Relationships>`;
}

function stylesXml() {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/>${rtl ? "<w:pPr><w:bidi/></w:pPr>" : ""}<w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/><w:sz w:val="20"/><w:szCs w:val="20"/>${rtl ? '<w:lang w:bidi="ar-MA"/>' : ""}</w:rPr></w:style></w:styles>`;
}

function displayDate(value) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [year, month, day] = value.split("-");
    return `${day}/${month}/${year}`;
  }
  return value;
}

function escapeXml(value) {
  return String(value).replace(/[<>&'"]/g, (char) => ({
    "<": "&lt;",
    ">": "&gt;",
    "&": "&amp;",
    "'": "&apos;",
    "\"": "&quot;"
  })[char]);
}
