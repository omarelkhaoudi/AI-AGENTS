import { constants } from "node:fs";
import { access, readFile } from "node:fs/promises";
import { PDFDocument, rgb } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { DELIVERY_NOTE_PROFILES, HKIDS_DOCUMENT_TYPES } from "./document-schema.js";
import {
  HKIDS_FIXED_IDENTITY,
  companyLogoPath,
  companySeal,
  documentAccent,
  documentFontFamily,
  documentLanguage,
  documentModel,
  documentSecondAccent,
  embedLogo,
  invoiceBankLine,
  deliveryNoteReferences,
  documentTitleFor,
  invoiceUpstreamReference,
  isSettlementDocument,
  purchaseOrderQuoteReference,
  settlementReferences
} from "./hkids-template.js";
import { amountInArabicWords, amountInWords } from "./amount-in-words.js";
import { hasArabic, visualRuns } from "./arabic-text.js";
import { documentLabels, optionDesignation, subtotalLabel, vatPercent } from "./document-labels.js";
import { lotRuns } from "./document-calculations.js";
import { documentCurrency, printedDocumentNumber } from "../company/company-profile.js";
import { computeInstalments, parseReferenceImage, purchaseOrderPaymentPlan } from "./purchase-order.js";

// pdf-lib embeds a real font file, so rendering needs a .ttf that exists on the
// machine doing the rendering. The two variables below are the way to name one.
export const DOCUMENT_FONT_VARIABLES = Object.freeze({
  regular: "HKIDS_DOCUMENT_FONT_PATH",
  bold: "HKIDS_DOCUMENT_BOLD_FONT_PATH"
});

// Candidates, never assumptions. Each path is probed and the first readable one
// wins, so a machine that has none of them gets a refusal naming the variable to
// set rather than an ENOENT on a path this file invented. The Windows entries
// come first because the reference documents were produced with Arial and must
// keep rendering identically there.
const FONT_CANDIDATES = Object.freeze({
  regular: Object.freeze([
    "C:\\Windows\\Fonts\\arial.ttf",
    "/System/Library/Fonts/Supplemental/Arial.ttf",
    "/Library/Fonts/Arial.ttf",
    // Liberation Sans is metric-compatible with Arial; DejaVu is the fallback
    // present on almost every Linux install.
    "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
    "/usr/share/fonts/liberation/LiberationSans-Regular.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "/usr/share/fonts/dejavu/DejaVuSans.ttf"
  ]),
  bold: Object.freeze([
    "C:\\Windows\\Fonts\\arialbd.ttf",
    "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
    "/Library/Fonts/Arial Bold.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    "/usr/share/fonts/liberation/LiberationSans-Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf"
  ])
});

// A serif face for a company that chose one (its sheet): Times New Roman on
// Windows and macOS, Liberation Serif, its metric twin, on Linux. Without one,
// the sans-serif candidates.
const SERIF_CANDIDATES = Object.freeze({
  regular: Object.freeze([
    "C:\\Windows\\Fonts\\times.ttf",
    "/System/Library/Fonts/Supplemental/Times New Roman.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSerif-Regular.ttf",
    "/usr/share/fonts/liberation/LiberationSerif-Regular.ttf"
  ]),
  bold: Object.freeze([
    "C:\\Windows\\Fonts\\timesbd.ttf",
    "/System/Library/Fonts/Supplemental/Times New Roman Bold.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSerif-Bold.ttf",
    "/usr/share/fonts/liberation/LiberationSerif-Bold.ttf"
  ])
});

// A face that holds the Arabic letters in their joined forms, for a company
// whose documents are in Arabic: Arial on Windows, DejaVu Sans (or Noto Sans
// Arabic) on Linux. Each is checked for the glyphs before it is used.
const ARABIC_CANDIDATES = Object.freeze({
  regular: Object.freeze([
    "C:\\Windows\\Fonts\\arial.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "/usr/share/fonts/truetype/noto/NotoSansArabic-Regular.ttf",
    "/Library/Fonts/Arial Unicode.ttf"
  ]),
  bold: Object.freeze([
    "C:\\Windows\\Fonts\\arialbd.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/truetype/noto/NotoSansArabic-Bold.ttf"
  ])
});

// Lam-alef and the initial lam: a face without them cannot write Arabic.
async function holdsArabic(path) {
  try {
    const face = fontkit.create(await readFile(path));
    return [0xfefb, 0xfedf, 0xfe8d].every((code) => face.hasGlyphForCodePoint(code));
  } catch {
    return false;
  }
}

export async function resolveArabicFontPath(variant) {
  for (const candidate of ARABIC_CANDIDATES[variant]) {
    if (await isReadableFile(candidate) && await holdsArabic(candidate)) {
      return candidate;
    }
  }
  if (variant === "bold") {
    // A face with no bold Arabic: the regular one, rather than no document.
    return resolveArabicFontPath("regular");
  }
  throw new DocumentFontError("Aucune police arabe sur ce serveur (DejaVu Sans ou Noto Sans Arabic) : les documents en arabe ne peuvent pas être produits.", "DOCUMENT_FONT_ARABIC_MISSING", { variant, candidates: [...ARABIC_CANDIDATES[variant]] });
}

export class DocumentFontError extends Error {
  constructor(message, code, details = {}) {
    super(message);
    this.name = "DocumentFontError";
    this.code = code;
    this.details = Object.freeze({ ...details });
  }
}

// A configured path is used exactly as given, or refused. Falling back to a
// probed font would render the document in a typeface nobody asked for, and the
// operator would have no way to notice.
export async function resolveDocumentFontPath(variant, configuredPath = null) {
  const variable = DOCUMENT_FONT_VARIABLES[variant];
  if (!variable) {
    throw new DocumentFontError(`Unknown font variant: ${variant}`, "DOCUMENT_FONT_VARIANT_UNKNOWN", { variant });
  }

  const configured = typeof configuredPath === "string" ? configuredPath.trim() : "";
  if (configured !== "") {
    if (await isReadableFile(configured)) {
      return configured;
    }
    throw new DocumentFontError(
      `${variable} points to a font file that cannot be read: ${configured}`,
      "DOCUMENT_FONT_NOT_READABLE",
      { variant, variable, path: configured }
    );
  }

  const candidates = documentFontFamily() === "serif" ? [...SERIF_CANDIDATES[variant], ...FONT_CANDIDATES[variant]] : FONT_CANDIDATES[variant];
  for (const candidate of candidates) {
    if (await isReadableFile(candidate)) {
      return candidate;
    }
  }

  throw new DocumentFontError(
    `No ${variant} font was found on this machine. Set ${variable} to the absolute path of a .ttf file.`,
    "DOCUMENT_FONT_NOT_CONFIGURED",
    { variant, variable, candidates: [...FONT_CANDIDATES[variant]] }
  );
}

async function isReadableFile(path) {
  try {
    await access(path, constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

// Every H-KIDS document is drawn here, in one design: the one the company
// adopted with its purchase orders and quotes (BC 163, devis of October 2026).
// Logo and company block at the top, the title and its subject, the number and
// date on the left and the client on the right, a table with a green header,
// the totals on a green band, the terms, then what the type needs: the
// specifications and an agreement block on an order, a receipt block on a
// delivery note. Nothing is painted over a template any more, so a document
// needs the logo and a font and nothing else.
const PAGE = Object.freeze({ width: 595.28, height: 841.89 });
const L = 40;
const R = PAGE.width - 40;
const CONTENT_BOTTOM = 770;
// The tighter layout also lets the content run a little closer to the footer.
const COMPACT_CONTENT_BOTTOM = 780;

// green: the company's main colour (its sheet), read when a document is drawn.
const COLORS = Object.freeze({
  get green() { return rgb(...documentAccent()); },
  ink: rgb(0x17 / 255, 0x21 / 255, 0x29 / 255),
  gray: rgb(0x66 / 255, 0x71 / 255, 0x7a / 255),
  line: rgb(0xcc / 255, 0xd3 / 255, 0xd8 / 255),
  pale: rgb(0xf1 / 255, 0xf5 / 255, 0xf3 / 255),
  white: rgb(1, 1, 1)
});

// Columns per type. `right` aligns a figure on its right edge; the first column
// is the designation, which wraps within its width. An invoice carries the
// eight columns a Moroccan invoice is read by; the other types the four of the
// purchase order.
const TABLE_LAYOUTS = Object.freeze({
  standard: Object.freeze({
    size: 8.5,
    headerSize: 7.8,
    designation: { label: "Désignation", x: L + 6, width: 250 },
    columns: Object.freeze([
      { label: "Qté", key: "quantity", right: 340 },
      { label: "Prix unitaire HT", key: "unitPriceHt", right: 440 },
      { label: "Montant HT", key: "amountHt", right: R - 6 }
    ])
  }),
  // The same, when its lines state their units (m², ml, forfait…).
  standardWithUnit: Object.freeze({
    size: 8.5,
    headerSize: 7.8,
    designation: { label: "Désignation", x: L + 6, width: 212 },
    columns: Object.freeze([
      { label: "Qté", key: "quantity", right: 300 },
      { label: "Unité", key: "unit", right: 348 },
      { label: "Prix unitaire HT", key: "unitPriceHt", right: 440 },
      { label: "Montant HT", key: "amountHt", right: R - 6 }
    ])
  }),
  invoice: Object.freeze({
    size: 7.4,
    headerSize: 7,
    designation: { label: "Désignation", x: L + 6, width: 140 },
    columns: Object.freeze([
      { label: "Qté", key: "quantity", right: 214 },
      { label: "Unité", key: "unit", right: 246 },
      { label: "PU HT", key: "unitPriceHt", right: 306 },
      { label: "TVA", key: "tva", right: 361 },
      { label: "PU TTC", key: "unitPriceTtc", right: 423 },
      { label: "Total HT", key: "amountHt", right: 489 },
      { label: "Total TTC", key: "totalTtc", right: R - 6 }
    ])
  }),
  // An invoice discounted by a fixed amount states its lines in HT only:
  // invoiceShowsLineTaxes says why.
  invoiceHtOnly: Object.freeze({
    size: 8,
    headerSize: 7.4,
    designation: { label: "Désignation", x: L + 6, width: 220 },
    columns: Object.freeze([
      { label: "Qté", key: "quantity", right: 300 },
      { label: "Unité", key: "unit", right: 345 },
      { label: "PU HT", key: "unitPriceHt", right: 440 },
      { label: "Total HT", key: "netAmountHt", right: R - 6 }
    ])
  }),
  // A receipt states what was paid for and how much: no quantity, no tax.
  receipt: Object.freeze({
    size: 8.5,
    headerSize: 7.8,
    designation: { label: "Désignation", x: L + 6, width: 380 },
    columns: Object.freeze([
      { label: "Montant", key: "amountHt", right: R - 6 }
    ])
  }),
  // A delivery note that states only the goods: no price anywhere.
  goodsOnly: Object.freeze({
    size: 8.5,
    headerSize: 7.8,
    designation: { label: "Désignation", x: L + 6, width: 330 },
    columns: Object.freeze([
      { label: "Qté", key: "quantity", right: 440 },
      { label: "Unité", key: "unit", right: R - 6 }
    ])
  })
});

const TAGLINE = HKIDS_FIXED_IDENTITY.tagline;

export async function renderHkidsPdf(document, {
  fontPath = process.env.HKIDS_DOCUMENT_FONT_PATH ?? null,
  boldFontPath = process.env.HKIDS_DOCUMENT_BOLD_FONT_PATH ?? null
} = {}) {
  // Resolved before anything else is read. A missing font is a configuration
  // problem, and reporting it first makes it the error the caller actually sees.
  // Arabic documents need a face that holds Arabic, whatever is configured.
  const language = documentLanguage();
  const resolvedFontPath = language === "ar" ? await resolveArabicFontPath("regular") : await resolveDocumentFontPath("regular", fontPath);
  const resolvedBoldFontPath = language === "ar" ? await resolveArabicFontPath("bold") : await resolveDocumentFontPath("bold", boldFontPath);
  const files = {
    font: await readFile(resolvedFontPath),
    bold: await readFile(resolvedBoldFontPath),
    logo: await readFile(logoPath()),
    // The company's stamp and signature (its sheet), read when there is one.
    seal: companySeal(),
    // Its layout (classique, bandeau, sobre), the same on every page.
    model: documentModel(),
    language
  };
  files.stamp = files.seal.stampFile ? await readFile(files.seal.stampFile).catch(() => null) : null;
  files.signature = files.seal.signatureFile ? await readFile(files.seal.signatureFile).catch(() => null) : null;

  // A document that only just spills onto a second page — the signature block
  // alone, say — is drawn again a little tighter, and kept that way if it then
  // holds on one page: Hiba wants a quote on a single sheet. A long document
  // keeps the regular layout over several pages. The visual of an order always
  // has a page of its own and is not counted.
  const imagePages = parseReferenceImage(document.referenceImage).image ? 1 : 0;
  let pdf = await drawDocument(document, files, { compact: false });
  if (pdf.getPageCount() - imagePages > 1) {
    const compact = await drawDocument(document, files, { compact: true });
    if (compact.getPageCount() - imagePages === 1) {
      pdf = compact;
    }
  }

  assertNoQuestionMarkInPdfText(document);
  return Buffer.from(await pdf.save({ useObjectStreams: false }));
}

async function drawDocument(document, files, { compact }) {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  pdf.setTitle(`${HKIDS_FIXED_IDENTITY.shortName} — ${titleCase(documentTitleFor(document.documentType))} n° ${printedDocumentNumber(document)} — ${document.client.name}`);
  pdf.setAuthor(HKIDS_FIXED_IDENTITY.shortName);
  const font = await pdf.embedFont(files.font, { subset: true });
  const bold = await pdf.embedFont(files.bold, { subset: true });
  const logo = await embedLogo(pdf, files.logo);
  const writer = createWriter(pdf, document, { font, bold, logo, compact, model: files.model, language: files.language });
  writer.seal = {
    mode: files.stamp || files.seal.mode === "genere" ? files.seal.mode : "aucun",
    lines: files.seal.lines,
    stamp: files.stamp ? await embedLogo(pdf, files.stamp) : null,
    signature: files.signature ? await embedLogo(pdf, files.signature) : null
  };

  drawFirstPageHeader(writer, document);
  drawItems(writer, document);
  if (document.documentType === HKIDS_DOCUMENT_TYPES.PAYMENT_RECEIPT) {
    drawReceivedAmount(writer, document);
  } else if (document.totals) {
    drawTotals(writer, document);
    if (document.documentType === HKIDS_DOCUMENT_TYPES.CREDIT_NOTE) {
      drawAmountInWords(writer, document);
    }
  } else {
    drawDeliveryNoteReferences(writer, document);
  }
  drawSpecifications(writer, document);
  if (document.payment) {
    drawPaymentTerms(writer, document);
  }
  drawClosing(writer, document);

  const { image } = parseReferenceImage(document.referenceImage);
  if (image) {
    const embedded = image.format === "png" ? await pdf.embedPng(image.bytes) : await pdf.embedJpg(image.bytes);
    drawReferenceImagePage(writer, document, embedded);
  }
  return pdf;
}

// Coordinates are written from the top of the page, as on the reference
// documents, and converted to pdf-lib's bottom-up frame in one place.
function createWriter(pdf, document, { font, bold, logo, compact = false, model = "classique", language = "fr" }) {
  // Arabic: every position is mirrored (what was on the left goes to the
  // right), the alignments swap, and each line is joined and ordered right to
  // left (arabic-text.js). The layout itself is the French one.
  const rtl = language === "ar";
  const writer = {
    pdf,
    font,
    bold,
    logo,
    compact,
    model,
    rtl,
    t: documentLabels(language),
    // Where a block of this width starting at x lands on the page.
    mx(x, width = 0) {
      return rtl ? PAGE.width - x - width : x;
    },
    bottom: compact ? COMPACT_CONTENT_BOTTOM : CONTENT_BOTTOM,
    page: null,
    y: 0,
    text(value, x, top, { size = 9, isBold = false, color = COLORS.ink, align = "left" } = {}) {
      const usedFont = isBold ? bold : font;
      // A line holding Arabic is drawn run by run, left to right (visualRuns).
      const runs = rtl && hasArabic(value) ? visualRuns(value) : [{ text: String(value) }];
      const gap = runs.length > 1 ? usedFont.widthOfTextAtSize(" ", size) : 0;
      const widths = runs.map((run) => usedFont.widthOfTextAtSize(run.text, size));
      const width = widths.reduce((sum, each) => sum + each, 0) + gap * (runs.length - 1);
      const at = rtl ? PAGE.width - x : x;
      const side = rtl ? { left: "right", right: "left", center: "center" }[align] : align;
      let left = side === "right" ? at - width : side === "center" ? at - width / 2 : at;
      runs.forEach((run, index) => {
        this.page.drawText(run.text, { x: left, y: PAGE.height - top, size, font: usedFont, color });
        left += widths[index] + gap;
      });
    },
    box(x, top, width, height, { fill = null, border = COLORS.line } = {}) {
      this.page.drawRectangle({
        x: this.mx(x, width),
        y: PAGE.height - top - height,
        width,
        height,
        ...(fill ? { color: fill } : { borderColor: border, borderWidth: 0.6 })
      });
    },
    rule(top, { thickness = 0.5, color = COLORS.line } = {}) {
      this.page.drawLine({ start: { x: L, y: PAGE.height - top }, end: { x: R, y: PAGE.height - top }, color, thickness });
    },
    // A total on its band: filled with the company's colour, or outlined in
    // ink on the sober model.
    band(x, top, width, height) {
      if (this.model === "sobre") {
        this.page.drawRectangle({ x: this.mx(x, width), y: PAGE.height - top - height, width, height, borderColor: COLORS.ink, borderWidth: 1.2 });
        return COLORS.ink;
      }
      this.box(x, top, width, height, { fill: COLORS.green });
      return COLORS.white;
    },
    wrap(value, width, size = 9, isBold = false) {
      return wrapText(String(value), isBold ? bold : font, size, width);
    },
    newPage() {
      this.page = pdf.addPage([PAGE.width, PAGE.height]);
      drawFooter(this);
      this.y = 0;
    },
    // Starts a continuation page when the block would cross the footer.
    ensure(height) {
      if (this.y + height > this.bottom) {
        this.newPage();
        drawContinuationHeader(this, document);
      }
    }
  };
  writer.newPage();
  return writer;
}

function drawFirstPageHeader(w, document) {
  // bandeau: the company's identity in white on a band of its colour, the
  // logo on a white tile.
  const band = w.model === "bandeau";
  if (band) {
    w.box(0, 0, PAGE.width, 100, { fill: COLORS.green });
    const height = 100 * w.logo.height / w.logo.width;
    w.box(L - 8, 21, 116, Math.min(height + 16, 72), { fill: COLORS.white });
  }
  drawLogo(w);
  w.text(HKIDS_FIXED_IDENTITY.companyName, 170, 48, { size: 11, isBold: true, color: band ? COLORS.white : COLORS.ink });
  [...HKIDS_FIXED_IDENTITY.addressLines, ...HKIDS_FIXED_IDENTITY.contactLines.map((line) => (w.rtl ? line.replace(/^E-mail :/, "البريد الإلكتروني :").replace(/^Tél :/, "الهاتف :") : line))].slice(0, band ? 4 : 6)
    .forEach((line, index) => w.text(line, 170, 63 + index * 10, { size: 8, color: band ? COLORS.white : COLORS.gray }));

  // The number is part of the title, at the top of the page, where Hiba looks
  // for it first ("DEVIS N° 170"), as on the continuation pages.
  // Below the band, on the bandeau model.
  const dy = band ? 16 : 0;
  w.text(`${titleOf(w, document)} ${w.t.number} ${printedDocumentNumber(document)}`, L, 112 + dy, { size: 18, isBold: true });
  if (document.object) {
    w.wrap(w.rtl ? document.object : document.object.toUpperCase(), 290, 12, true).slice(0, 2)
      .forEach((line, index) => w.text(line, L, 132 + dy + index * 15, { size: 12, isBold: true }));
  }

  w.text(`${w.t.date} : ${displayDate(document.date)}`, L, 166 + dy, { size: 9 });
  const reference = referenceLine(document, w.t);
  if (reference) {
    w.text(reference, L, 182 + dy, { size: 8.5 });
  }

  w.text(w.t.addressedTo, 350, 156 + dy, { size: 9, isBold: true });
  const nameLines = w.wrap(document.client.name, R - 350, 10, true).slice(0, 2);
  nameLines.forEach((line, index) => w.text(line, 350, 173 + dy + index * 13, { size: 10, isBold: true }));
  w.wrap(document.client.address, R - 350, 9).slice(0, 4)
    .forEach((line, index) => w.text(line, 350, 173 + dy + nameLines.length * 13 + 3 + index * 13, { size: 9, color: COLORS.gray }));

  w.y = 236 + dy;
}

// The label follows the reference the invoice actually carries: a quote for the
// commercial file, a delivery note for the historical flow.
function referenceLine(document, t = documentLabels("fr")) {
  const name = (label) => t.references[label] ?? label;
  if (isSettlementDocument(document)) {
    const references = settlementReferences(document);
    return references.length > 0 ? references.map((reference) => `${name(reference.label)} : ${reference.value}`).join("   ·   ") : null;
  }
  if (document.documentType === HKIDS_DOCUMENT_TYPES.INVOICE) {
    const upstream = invoiceUpstreamReference(document);
    if (!upstream) {
      return null;
    }
    const value = upstream.field === "deliveryNoteReference"
      ? String(upstream.value).replace(/^BL\s*n°?\s*/i, "")
      : upstream.value;
    return `${name(upstream.label)} : ${value}`;
  }
  const quote = purchaseOrderQuoteReference(document);
  if (quote) {
    return `${name("Référence devis")} : ${quote}`;
  }
  return document.reference ? `${name("Référence")} : ${document.reference}` : null;
}

// The title of the document in its language: « DEVIS », « عرض سعر ».
function titleOf(w, document) {
  return w.t.titles[document.documentType] ?? documentTitleFor(document.documentType);
}

// A column's head in the document's language.
const COLUMN_KEYS = Object.freeze({ "Désignation": "designation", "Qté": "quantity", "Unité": "unit", "Prix unitaire HT": "unitPriceHt", "PU HT": "unitPriceHtShort", "TVA": "tva", "PU TTC": "unitPriceTtc", "Montant HT": "amountHt", "Total HT": "totalHt", "Total TTC": "totalTtc", "Montant": "amount" });
function columnLabel(w, label) {
  return w.t.columns[COLUMN_KEYS[label]] ?? label;
}

function tableLayout(document) {
  if (document.documentType === HKIDS_DOCUMENT_TYPES.DELIVERY_NOTE
    && document.deliveryNoteProfile === DELIVERY_NOTE_PROFILES.GOODS_ONLY) {
    return TABLE_LAYOUTS.goodsOnly;
  }
  if (document.documentType === HKIDS_DOCUMENT_TYPES.PAYMENT_RECEIPT) {
    return TABLE_LAYOUTS.receipt;
  }
  if (INVOICE_LIKE.includes(document.documentType)) {
    return invoiceShowsLineTaxes(document) ? TABLE_LAYOUTS.invoice : TABLE_LAYOUTS.invoiceHtOnly;
  }
  // « U » on every line says nothing: the column is printed when a line
  // states another unit.
  return document.items.some((item) => !["", "U"].includes(String(item.unit ?? "").trim())) ? TABLE_LAYOUTS.standardWithUnit : TABLE_LAYOUTS.standard;
}

function drawTableHeader(w, layout) {
  // sobre: no fill, the heads in ink between two rules.
  const plain = w.model === "sobre";
  if (plain) {
    w.rule(w.y, { thickness: 1.2, color: COLORS.ink });
    w.rule(w.y + 23, { thickness: 0.8, color: COLORS.ink });
  } else {
    w.box(L, w.y, R - L, 23, { fill: COLORS.green });
  }
  const top = w.y + 15;
  const style = { size: layout.headerSize, isBold: true, color: plain ? COLORS.ink : COLORS.white };
  w.text(columnLabel(w, layout.designation.label), layout.designation.x, top, style);
  for (const column of layout.columns) {
    w.text(columnLabel(w, column.label), column.right, top, { ...style, align: "right" });
  }
  w.y += 23;
}

function drawItems(w, document) {
  const layout = tableLayout(document);
  drawTableHeader(w, layout);
  // Lines grouped by lot: the lot's title, its lines, its sub-total.
  for (const run of lotRuns(document.items)) {
    if (run.lot) {
      drawLotRow(w, layout, run.lot);
    }
    drawItemRows(w, layout, document.items.slice(run.start, run.end + 1));
    if (run.lot) {
      drawLotRow(w, layout, subtotalLabel(run, w.t), run.allOptions ? run.optionsHt : run.ht);
    }
  }
  w.y += 12;
}

// A lot's title (no amount), on a pale band, or its sub-total, in bold.
function drawLotRow(w, layout, label, amount = null) {
  const title = amount === null;
  const height = w.compact ? 20 : 24;
  // A title is not left alone at the foot of a page.
  if (w.y + height + (title ? 33 : 0) > w.bottom) {
    w.ensure(height + (title ? 33 : 0) + 23);
    drawTableHeader(w, layout);
  }
  if (title) {
    w.box(L, w.y, R - L, height, { fill: COLORS.pale, border: null });
  }
  const width = title ? R - L - 12 : layout.columns.at(-1).right - L - 100;
  const [first] = w.wrap(label, width, layout.size + 0.5, true);
  w.text(first ?? "", layout.designation.x, w.y + height - 8, { size: layout.size + 0.5, isBold: true });
  if (!title) {
    w.text(formatMoney(amount), layout.columns.at(-1).right, w.y + height - 8, { size: layout.size + 0.5, isBold: true, align: "right" });
  }
  w.y += height;
  w.rule(w.y);
}

function drawItemRows(w, layout, items) {
  for (const item of items) {
    const lines = w.wrap(item.option === true ? optionDesignation(item.designation, w.t) : item.designation, layout.designation.width, layout.size + 0.5);
    const height = w.compact ? Math.max(24, 10 + lines.length * 12) : Math.max(33, 14 + lines.length * 12);
    const baseline = w.compact ? 15 : 19;
    if (w.y + height > w.bottom) {
      w.ensure(height + 23);
      drawTableHeader(w, layout);
    }
    lines.forEach((line, index) => w.text(line, layout.designation.x, w.y + baseline + index * 12, { size: layout.size + 0.5 }));
    for (const column of layout.columns) {
      w.text(cellValue(item, column.key), column.right, w.y + baseline, { size: layout.size, align: "right" });
    }
    w.y += height;
    w.rule(w.y);
  }
}

function cellValue(item, key) {
  if (key === "quantity") {
    return formatQuantity(item.quantity);
  }
  if (key === "unit") {
    return item.unit || "—";
  }
  // A line rebated on its own states its net; otherwise net and gross agree.
  if (key === "netAmountHt" || key === "amountHt") {
    return formatMoney(item.netAmountHt ?? item.amountHt);
  }
  return formatMoney(item[key]);
}

// A discounted invoice states the gross, the rebate and the net before the tax,
// as the quote does. Every figure is the engine's: nothing here adds anything.
function drawTotals(w, document) {
  const totals = document.totals;
  const discountLabel = invoiceDiscountLabel(document);
  const tvaPercent = vatPercent(document);
  const rows = discountLabel
    ? [[w.t.totalBrutHt, totals.totalBrutHt], [w.t.discount(discountLabel), totals.totalDiscount], [w.t.totalNetHt, totals.totalHt], [w.t.totalTva(tvaPercent), totals.tva]]
    : [[w.t.totalHt, totals.totalHt], [w.t.totalTva(tvaPercent), totals.tva]];
  // A quote with options gives its price without them, then what they come
  // to and the price with them.
  const options = totals.optionsHt !== undefined;
  w.ensure(44 + rows.length * 18 + (options ? 40 : 0));
  const labelX = options ? 316 : 340;
  for (const [label, value] of rows) {
    w.text(label, labelX, w.y + 12, { size: 9, isBold: true });
    w.text(formatMoney(value), R - 10, w.y + 12, { size: 9, align: "right" });
    w.y += 18;
  }
  const ink = w.band(labelX - 10, w.y, R - labelX + 10, 30);
  w.text(options ? w.t.totalTtcWithoutOptions : w.t.totalTtc, labelX, w.y + 19, { size: options ? 9.5 : 10.5, isBold: true, color: ink });
  w.text(formatMoney(document.totals.totalTtc), R - 10, w.y + 20, { size: 12.5, isBold: true, color: ink, align: "right" });
  w.y += options ? 34 : 46;
  if (options) {
    w.text(w.t.optionsHt, labelX, w.y + 12, { size: 9, isBold: true });
    w.text(formatMoney(totals.optionsHt), R - 10, w.y + 12, { size: 9, align: "right" });
    w.y += 18;
    w.text(w.t.totalTtcWithOptions, labelX, w.y + 12, { size: 9.5, isBold: true });
    w.text(formatMoney(totals.totalTtcWithOptions), R - 10, w.y + 12, { size: 10.5, isBold: true, align: "right" });
    w.y += 30;
  }
}

// A receipt carries no tax: what the client paid, on the green band, and the
// sum written out, as a Moroccan receipt states it.
function drawReceivedAmount(w, document) {
  w.ensure(80);
  const labelX = 340;
  const ink = w.band(labelX - 10, w.y, R - labelX + 10, 30);
  w.text(w.t.received, labelX, w.y + 19, { size: 10.5, isBold: true, color: ink });
  w.text(formatMoney(document.totals.totalTtc), R - 10, w.y + 20, { size: 12.5, isBold: true, color: ink, align: "right" });
  w.y += 46;
  drawAmountInWords(w, document);
}

function drawAmountInWords(w, document) {
  const lines = w.wrap(`${w.rtl ? amountInWordsSentenceArabic(document) : amountInWordsSentence(document)}.`, R - L, 9);
  w.ensure(lines.length * 14 + 10);
  lines.forEach((line, index) => w.text(line, L, w.y + index * 14, { size: 9 }));
  w.y += lines.length * 14 + 12;
}

// « Arrêté le présent reçu à la somme de : douze mille dirhams », shared with
// the Word copy so both files say the same thing.
export function amountInWordsSentence(document) {
  const subject = document.documentType === HKIDS_DOCUMENT_TYPES.CREDIT_NOTE ? "le présent avoir" : "le présent reçu";
  const words = amountInWords(document.totals.totalTtc, documentCurrency());
  return `Arrêté ${subject} à la somme de : ${words.charAt(0).toUpperCase()}${words.slice(1)}${document.documentType === HKIDS_DOCUMENT_TYPES.CREDIT_NOTE ? " toutes taxes comprises" : ""}`;
}

// The same sentence in Arabic, the sum written out in Arabic words: « حُدد
// هذا الوصل في مبلغ : ألف ومائتا درهم ». Shared with the Word copy.
export function amountInWordsSentenceArabic(document) {
  const subject = document.documentType === HKIDS_DOCUMENT_TYPES.CREDIT_NOTE ? "حُدد هذا الإشعار في مبلغ" : "حُدد هذا الوصل في مبلغ";
  const words = amountInArabicWords(document.totals.totalTtc, documentCurrency().ar);
  return `${subject} : ${words}${document.documentType === HKIDS_DOCUMENT_TYPES.CREDIT_NOTE ? " مع احتساب الرسوم" : ""}`;
}

// What a delivery note with no price says instead of amounts: the documents
// it refers back to, and when the goods are due, exactly as the document says.
function drawDeliveryNoteReferences(w, document) {
  const lines = deliveryNoteReferences(document).map((reference) => `${w.t.references[reference.label] ?? reference.label} : ${reference.value}`);
  if (document.deliveryDateText) {
    lines.push(document.deliveryDateText);
  }
  if (lines.length === 0) {
    return;
  }
  w.ensure(lines.length * 16 + 10);
  for (const line of lines) {
    w.text(line, L, w.y + 10, { size: 9, isBold: !line.startsWith("Date") });
    w.y += 16;
  }
  w.y += 12;
}

function drawSpecifications(w, document) {
  const specifications = document.specifications ?? [];
  if (specifications.length === 0) {
    return;
  }
  w.ensure(23 + 30);
  w.box(L, w.y, R - L, 23, w.model === "sobre" ? { border: COLORS.ink } : { fill: COLORS.pale });
  w.text(w.t.specifications, L + 8, w.y + 15, { size: 9, isBold: true });
  w.y += 33;
  for (const specification of specifications) {
    const lines = w.wrap(specification, R - L - 30, 9);
    w.ensure(lines.length * 14 + 6);
    w.text("•", L + 8, w.y + 10, { size: 9, color: w.model === "sobre" ? COLORS.ink : COLORS.green });
    lines.forEach((line, index) => w.text(line, L + 21, w.y + 10 + index * 14, { size: 9 }));
    w.y += lines.length * 14 + 6;
  }
  w.y += 8;
}

// An order states its plan as instalments with their amounts; the other types
// state the terms as written, as before.
function drawPaymentTerms(w, document) {
  const instalments = document.payment.instalments ?? quoteInstalments(document);
  const termLines = instalments.length > 0
    ? instalments.map((instalment) => `${instalment.percent} % ${w.t.due(instalment.due)} : ${formatMoney(instalment.amount)}${w.rtl ? "" : "."}`)
    : document.payment.terms ? w.wrap(document.payment.terms, R - L, 9) : [];
  const bank = invoiceBankLine(document);
  const extra = (document.payment.method ? 1 : 0) + (document.note ? 1 : 0) + (bank ? 1 : 0);
  const step = w.compact ? 14 : 18;
  w.ensure(28 + (termLines.length + extra) * step);
  const settlement = w.t.settlement[document.documentType];
  w.text(settlement?.title ?? w.t.paymentTerms, L, w.y + 10, { size: 9, isBold: true });
  w.y += w.compact ? 24 : 28;
  for (const line of termLines) {
    w.text(line, L, w.y, { size: 9 });
    w.y += step;
  }
  if (document.payment.method) {
    w.text(`${settlement?.method ?? w.t.paymentMethod} : ${w.t.method(document.payment.method)}`, L, w.y, { size: 9 });
    w.y += step;
  }
  if (bank) {
    w.text(bank, L, w.y, { size: 9 });
    w.y += step;
  }
  if (document.note) {
    for (const line of w.wrap(`${w.t.note} : ${document.note}`, R - L, 9)) {
      w.ensure(14);
      w.text(line, L, w.y, { size: 9 });
      w.y += 14;
    }
    w.y += 4;
  }
}

// What a credit note and a receipt call their settlement line. Shared with the
// Word copy.
export const SETTLEMENT_WORDING = Object.freeze({
  [HKIDS_DOCUMENT_TYPES.CREDIT_NOTE]: Object.freeze({ title: "RÈGLEMENT DE L'AVOIR", method: "Règlement" }),
  [HKIDS_DOCUMENT_TYPES.PAYMENT_RECEIPT]: Object.freeze({ title: "MODE DE PAIEMENT", method: "Payé par" })
});

// A quote states what each instalment of its plan will be, as the quotes H-KIDS
// sent by hand did; the figures come from the same plan and the same rounding as
// a purchase order's.
function quoteInstalments(document) {
  if (document.documentType !== HKIDS_DOCUMENT_TYPES.QUOTE) {
    return [];
  }
  const plan = purchaseOrderPaymentPlan(document.payment?.termsRule);
  return plan ? computeInstalments(plan, document.totals.totalTtc) : [];
}

// What closes the document depends on what it is for: the client agrees to an
// order, receives a delivery, and settles an invoice, which needs no signature.
function drawClosing(w, document) {
  const wording = w.t.closing[document.documentType];
  const block = wording ? { ...wording, left: wording.left(HKIDS_FIXED_IDENTITY.signatureName) } : null;

  // The company's stamp and signature, when it has them: a taller box.
  const sealed = Boolean(block) && Boolean(w.seal) && (w.seal.mode !== "aucun" || w.seal.signature);
  const boxHeight = sealed ? 62 : 33;
  w.ensure(block ? 110 + boxHeight - 33 : 20);
  if (TAGLINE) {
    w.text(TAGLINE, L, w.y + 4, { size: 8, color: COLORS.gray });
    w.y += 16;
  }
  if (!block) {
    return;
  }
  w.rule(w.y);
  w.text(block.title, L, w.y + 19, { size: 9, isBold: true });
  w.text(block.left, L, w.y + 40, { size: 9, isBold: true });
  w.text(block.right, 310, w.y + 40, { size: 9, isBold: true });
  w.text(`${w.t.name} ______________________________`, L, w.y + 56, { size: 8 });
  w.text(`${w.t.name} ${document.client.name}`, 310, w.y + 56, { size: 8 });
  w.text(block.leftSign, L, w.y + 72, { size: 8 });
  w.text(block.rightSign, 310, w.y + 72, { size: 8 });
  w.box(L, w.y + 80, 245, boxHeight);
  w.box(310, w.y + 80, R - 310, boxHeight);
  if (sealed) {
    drawSeal(w, L, w.y + 80, 245, boxHeight);
  }
  w.y += 120 + boxHeight - 33;
}

// The company's box: its signature on the left, its stamp on the right (the
// image imported, or one drawn from its sheet in its second colour).
function drawSeal(w, x, top, width, height) {
  const fit = (image, left, room) => {
    const scale = Math.min((room - 8) / image.width, (height - 8) / image.height);
    const drawnWidth = image.width * scale;
    const drawnHeight = image.height * scale;
    w.page.drawImage(image, { x: w.mx(left + (room - drawnWidth) / 2, drawnWidth), y: PAGE.height - top - (height + drawnHeight) / 2, width: drawnWidth, height: drawnHeight });
  };
  const half = width / 2;
  if (w.seal.signature) {
    fit(w.seal.signature, x, half);
  }
  if (w.seal.mode === "image" && w.seal.stamp) {
    fit(w.seal.stamp, x + half, half);
  } else if (w.seal.mode === "genere") {
    const ink = rgb(...documentSecondAccent());
    const stampWidth = half - 10;
    const stampHeight = height - 10;
    const left = x + half + 5;
    w.page.drawRectangle({ x: w.mx(left, stampWidth), y: PAGE.height - top - 5 - stampHeight, width: stampWidth, height: stampHeight, borderColor: ink, borderWidth: 1.2 });
    w.page.drawRectangle({ x: w.mx(left + 2.5, stampWidth - 5), y: PAGE.height - top - 7.5 - (stampHeight - 5), width: stampWidth - 5, height: stampHeight - 5, borderColor: ink, borderWidth: 0.4 });
    const lines = w.seal.lines.slice(0, 3);
    const lineHeight = 10;
    const first = top + 5 + (stampHeight - lines.length * lineHeight) / 2 + 7.5;
    lines.forEach((line, index) => {
      const size = index === 0 ? 7.5 : 6.5;
      const face = index === 0 ? w.bold : w.font;
      let shown = String(line);
      while (shown.length > 3 && face.widthOfTextAtSize(shown, size) > stampWidth - 10) {
        shown = `${shown.slice(0, -2)}…`;
      }
      w.text(shown, left + stampWidth / 2, first + index * lineHeight, { size, isBold: index === 0, color: ink, align: "center" });
    });
  }
}

function drawReferenceImagePage(w, document, image) {
  w.newPage();
  drawContinuationHeader(w, document);
  w.text(w.t.referenceImage, L, 132, { size: 12, isBold: true });
  const maxWidth = R - L;
  const maxHeight = CONTENT_BOTTOM - 150 - 10;
  const scale = Math.min(maxWidth / image.width, maxHeight / image.height, 1.5);
  const width = image.width * scale;
  const height = image.height * scale;
  w.page.drawImage(image, { x: (PAGE.width - width) / 2, y: PAGE.height - 150 - height, width, height });
}

// The number is printed once, in the title at the top of the first page: Hiba
// does not want it repeated on the following pages.
function drawContinuationHeader(w, document) {
  drawLogo(w);
  w.text(titleOf(w, document), R, 57, { size: 13, isBold: true, align: "right" });
  w.text(document.client.name, R, 77, { size: 9, color: COLORS.gray, align: "right" });
  w.rule(106);
  w.y = 120;
}

function drawLogo(w) {
  const height = 100 * w.logo.height / w.logo.width;
  w.page.drawImage(w.logo, { x: w.mx(L, 100), y: PAGE.height - 29 - height, width: 100, height });
}

function drawFooter(w) {
  w.text(HKIDS_FIXED_IDENTITY.footerMention, L, 792, { size: 6.5, color: COLORS.gray });
  w.text(HKIDS_FIXED_IDENTITY.legalLine, L, 804, { size: 5.7, color: COLORS.gray });
  w.text(HKIDS_FIXED_IDENTITY.privacyMention, L, 815, { size: 5.4, color: COLORS.gray });
}

function wrapText(value, font, size, width) {
  const lines = [];
  for (const paragraph of value.split(/\r?\n/)) {
    let line = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const candidate = line ? `${line} ${word}` : word;
      if (line && font.widthOfTextAtSize(candidate, size) > width) {
        lines.push(line);
        line = word;
      } else {
        line = candidate;
      }
    }
    lines.push(line);
  }
  return lines;
}

// An override that is set to an empty string is not an override, as for the
// Word renderer.
export function logoPath() {
  return companyLogoPath();
}

function titleCase(value) {
  return String(value ?? "").toLowerCase().replace(/^./, (letter) => letter.toUpperCase());
}

/**
 * How a document's rebate is named on its totals. One wording for the quote and
 * the invoice, the PDF and the Word file: "REMISE 5 %" for a percentage, the
 * rebate's own label for a fixed amount, and "REMISE" otherwise.
 */
export function discountRowLabel(discount) {
  if (discount?.percent) {
    return `REMISE ${discount.percent} %`;
  }
  const label = typeof discount?.label === "string" ? discount.label.trim() : "";
  return isFixedDiscount(discount) && label !== "" ? label.toLocaleUpperCase("fr-FR") : "REMISE";
}

function isFixedDiscount(discount) {
  const amount = discount?.fixedAmount;
  return amount !== undefined && amount !== null && amount !== "";
}

/**
 * Whether an invoice prints a TVA and a TTC on each of its lines. It does,
 * except when its rebate is a fixed amount: that rebate is taken off the total
 * and on no line, so the lines' TTC would add up to more than the invoice
 * charges. The lines then state their HT, and the tax is stated once, on the net.
 */
export function invoiceShowsLineTaxes(document) {
  return !(INVOICE_LIKE.includes(document?.documentType) && isFixedDiscount(document.discount));
}

// A credit note is an invoice in reverse: it is drawn and totalled the same way.
const INVOICE_LIKE = Object.freeze([HKIDS_DOCUMENT_TYPES.INVOICE, HKIDS_DOCUMENT_TYPES.CREDIT_NOTE]);

/**
 * The label of the rebate row of an invoice, or null when the invoice carries
 * no rebate. Shared with the Word renderer so both files say the same thing.
 */
export function invoiceDiscountLabel(document) {
  if (!INVOICE_LIKE.includes(document?.documentType) || !(Number(document.totals?.totalDiscount) > 0)) {
    return null;
  }
  return discountRowLabel(document.discount);
}

export function formatMoney(value) {
  return `${formatMoneyNumber(value)} ${documentCurrency().symbol}`;
}

function formatMoneyNumber(value) {
  return new Intl.NumberFormat("fr-FR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(Number(value)).replace(/\u202f/g, " ");
}

function formatQuantity(value) {
  return new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 }).format(Number(value)).replace(/\u202f/g, " ");
}

function displayDate(value) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [year, month, day] = value.split("-");
    return `${day}/${month}/${year}`;
  }
  return value;
}

function assertNoQuestionMarkInPdfText(document) {
  const { referenceImage, ...rest } = document;
  if (JSON.stringify(rest).includes("?")) {
    throw new Error("Document data contains a forbidden question mark.");
  }
}
