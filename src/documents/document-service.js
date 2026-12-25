import { createHash, randomUUID } from "node:crypto";
import { FILE_TAG, defaultVatRate, firstDocumentNumber, isPilotCompany, missingForIssue } from "../company/company-profile.js";
import { mkdir, readdir, readFile, rename, rm, rmdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { PDFDocument, PDFName, PDFRawStream } from "pdf-lib";
import { readWordText } from "../agent/chat-attachments.js";
import { validateAndPrepareDocument, DocumentValidationError } from "./document-validation.js";
import { HKIDS_DOCUMENT_TYPES } from "./document-schema.js";
import { logoPath, renderHkidsPdf } from "./pdf-renderer.js";
import { isPurchaseOrderNumberUsed, nextPurchaseOrderNumber } from "./purchase-order.js";
import { renderHkidsDocx } from "./docx-renderer.js";
import { documentLayoutFor } from "./hkids-template.js";
import { checkCreditNote, checkInvoice, checkReceipt, dossierNotices, dossierOf, summarizeIssuedContent, summarizeIssuedWord } from "./document-ledger.js";
import { SaleDocumentError, balanceInvoiceFromQuote, depositInvoiceFromQuote, orderFromQuote } from "./sale-documents.js";

export class DocumentGenerationError extends Error {
  constructor(message, code, details = {}) {
    super(message);
    this.name = "DocumentGenerationError";
    this.code = code;
    this.details = Object.freeze({ ...details });
  }
}

export class HkidsDocumentService {
  #previewTokens = new Map();
  // What an issued document says, read once per file name. A correction that
  // keeps the date is written under the same name, so generate forgets it.
  #summaries = new Map();
  #listeners = new Set();
  // Documents are issued one at a time: checking that a number is free and
  // writing the files must not be interleaved with another issue, or two
  // documents could take one number and the second overwrite the first.
  #issuing = Promise.resolve();
  // The issues a stop cut in the middle, finished or dropped once per start.
  #recovered = null;

  constructor({ repository, outputDir = null } = {}) {
    this.repository = repository;
    this.outputDir = outputDir ?? join(process.cwd(), "assets", "documents", "generated");
  }

  // Called after each document generated for good, with the document.
  onGenerated(listener) {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  // replaceExisting: the document corrects one already issued under the same
  // type and number. It must exist; on generation its files are archived, never
  // deleted. The choice is part of what the preview token confirms.
  async preview(input = {}, { replaceExisting = false } = {}) {
    const document = validateAndPrepareDocument(input);
    if (replaceExisting) {
      await this.#assertIssued(document);
    } else {
      await this.#assertPurchaseOrderNumberFree(document);
      await this.#assertNumberFree(document);
    }
    const chain = await this.#checkChain(document, { replaceExisting });
    const template = await templateFor(document.documentType);
    const previewHash = hashPayload({ document: stripRuntimeFields(document), templateChecksum: template.checksum, replaceExisting });
    const previewToken = randomUUID();
    this.#previewTokens.set(previewToken, previewHash);
    const missing = missingForIssue();
    return Object.freeze({
      status: "ready_for_confirmation",
      template: publicTemplateInfo(template),
      document,
      notices: dossierNotices(document, chain),
      // What the company's sheet still lacks: the preview shows, the issue waits.
      ...(missing.length > 0 ? { companyMissing: missing } : {}),
      previewToken
    });
  }

  async generate(input = {}, { createdById = null, replaceExisting = false, channel = "cockpit" } = {}) {
    assertCompanyComplete();
    const { document, template, pdf, docx } = await this.#oneAtATime(() => this.#issue(input, { createdById, replaceExisting }));

    // Whoever follows the documents (the automations) hears of it; their
    // trouble never undoes a document already written. Told once the issue is
    // over, so a listener may issue a document in turn.
    for (const listener of this.#listeners) {
      try {
        await listener({ document, replaced: replaceExisting, createdById, channel });
      } catch {
        // A listener reports its own failures.
      }
    }
    return Object.freeze({
      status: "generated",
      template: publicTemplateInfo(template),
      document,
      files: Object.freeze({
        pdf: fileResponse(pdf),
        docx: fileResponse(docx)
      })
    });
  }

  #oneAtATime(work) {
    const run = this.#issuing.then(work);
    this.#issuing = run.catch(() => {});
    return run;
  }

  // For whoever writes a document beside this service, in the same directory:
  // write() runs alone, once the document's number and its sale were checked as
  // for a document issued here. Without a number there is nothing to check yet.
  async issueExclusively(document, write) {
    assertCompanyComplete();
    return this.#oneAtATime(async () => {
      if (String(document.documentNumber ?? "").trim() !== "") {
        await this.#assertNumberFree(document);
        await this.#checkChain(document, { replaceExisting: false });
      }
      return write();
    });
  }

  async #issue(input, { createdById, replaceExisting }) {
    this.#recovered = this.#finishInterrupted();
    await this.#recovered;
    const document = validateAndPrepareDocument(input, { requireConfirmation: true });
    const template = await templateFor(document.documentType);
    const expectedHash = this.#previewTokens.get(document.previewToken);
    const actualHash = hashPayload({ document: stripRuntimeFields(document), templateChecksum: template.checksum, replaceExisting });
    if (!expectedHash || expectedHash !== actualHash) {
      throw new DocumentGenerationError("A matching preview validation is required before generation.", "PREVIEW_CONFIRMATION_REQUIRED", {
        field: "previewToken"
      });
    }

    // Checked again at generation: another document may have taken the number
    // between the preview and the confirmation.
    if (replaceExisting) {
      await this.#assertIssued(document);
    } else {
      await this.#assertPurchaseOrderNumberFree(document);
      await this.#assertNumberFree(document);
    }
    await this.#checkChain(document, { replaceExisting });

    const pdfBuffer = await renderHkidsPdf(document);
    const docxBuffer = await renderHkidsDocx(document);
    const stem = safeFileStem(document);
    const pdfStorageKey = resolve(this.outputDir, `${stem}.pdf`);
    const docxStorageKey = resolve(this.outputDir, `${stem}.docx`);
    // Written aside first. The files take their place, and the number with
    // them, only once the database has recorded the document: a failure before
    // that leaves the number free and the version being replaced untouched.
    const staging = join(this.outputDir, STAGING_DIR, stem);
    await rm(staging, { recursive: true, force: true });
    await mkdir(staging, { recursive: true });
    let pdf;
    let docx;
    try {
      await writeFile(join(staging, `${stem}.pdf`), pdfBuffer);
      await writeFile(join(staging, `${stem}.docx`), docxBuffer);
      // What the document says, kept beside its files so that an agent asked to
      // correct it later starts from its exact content, visual included.
      await writeFile(join(staging, `${stem}.json`), JSON.stringify(issuedContent(input), null, 2));
      ({ pdf, docx } = await this.#record({ document, template, createdById, stem, pdfBuffer, docxBuffer, pdfStorageKey, docxStorageKey }));
      // From here the document is issued: a stop is made good at the next start.
      await writeFile(join(staging, STAGED_MARK), JSON.stringify({ documentType: document.documentType, documentNumber: document.documentNumber, stem }));
    } catch (error) {
      await this.#clear(staging).catch(() => {});
      throw error;
    }
    await this.#release(staging);

    this.#previewTokens.delete(document.previewToken);
    return { document, template, pdf, docx };
  }

  async #record({ document, template, createdById, stem, pdfBuffer, docxBuffer, pdfStorageKey, docxStorageKey }) {
    const pdf = await this.repository.createDocument({
      requestId: null,
      uploadedById: createdById,
      name: `${stem}.pdf`,
      mimeType: "application/pdf",
      storageKey: pdfStorageKey,
      checksum: checksumBuffer(pdfBuffer),
      sizeBytes: pdfBuffer.length,
      metadata: { documentType: document.documentType, documentNumber: document.documentNumber, template: publicTemplateInfo(template), format: "pdf" }
    });
    const docx = await this.repository.createDocument({
      requestId: null,
      uploadedById: createdById,
      name: `${stem}.docx`,
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      storageKey: docxStorageKey,
      checksum: checksumBuffer(docxBuffer),
      sizeBytes: docxBuffer.length,
      metadata: { documentType: document.documentType, documentNumber: document.documentNumber, template: publicTemplateInfo(template), format: "docx" }
    });
    return { pdf, docx };
  }

  // Puts the files of a recorded document in place, each one after archiving
  // the version it replaces. Started again after a stop, it goes on from the
  // files still waiting.
  async #release(staging) {
    const { documentType, documentNumber, stem } = JSON.parse(await readFile(join(staging, STAGED_MARK), "utf8"));
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const waiting = await readdir(staging);
    for (const extension of ["pdf", "docx", "json"]) {
      const name = `${stem}.${extension}`;
      if (!waiting.includes(name)) {
        continue;
      }
      const replaced = issuedAmong(await readdir(this.outputDir), documentType, documentNumber).filter((entry) => entry.endsWith(`.${extension}`));
      if (replaced.length > 0) {
        await mkdir(join(this.outputDir, ARCHIVE_DIR), { recursive: true });
      }
      for (const old of replaced) {
        await rename(join(this.outputDir, old), join(this.outputDir, ARCHIVE_DIR, `remplace-${stamp}_${old}`));
      }
      await rename(join(staging, name), join(this.outputDir, name));
    }
    this.#summaries.delete(stem);
    await this.#clear(staging).catch(() => {});
  }

  // The waiting folder goes with its last document.
  async #clear(staging) {
    await rm(staging, { recursive: true, force: true });
    await rmdir(join(this.outputDir, STAGING_DIR)).catch(() => {});
  }

  // An issue cut by a stop: recorded, its files take their place; not yet
  // recorded, it never happened. What cannot be finished now is tried again at
  // the next issue.
  async #finishInterrupted() {
    const root = join(this.outputDir, STAGING_DIR);
    const names = await readdir(root).catch(() => []);
    for (const name of names) {
      const staging = join(root, name);
      const mark = await readFile(join(staging, STAGED_MARK), "utf8").then((text) => JSON.parse(text)).catch(() => null);
      await (mark ? this.#release(staging) : this.#clear(staging)).catch(() => {});
    }
  }

  async nextPurchaseOrderNumber() {
    // Never below the first number the company's sheet gives the series.
    const next = Number(nextPurchaseOrderNumber(await this.#generatedPurchaseOrderNumbers()));
    return String(Math.max(next, firstDocumentNumber(HKIDS_DOCUMENT_TYPES.PURCHASE_ORDER) ?? 0));
  }

  // The next free number of any type, read from the documents already issued:
  // the ones issued by hand before the generator existed, and every file this
  // service wrote. Null when nothing is known for the type, so the caller asks
  // instead of starting a series at an invented number.
  async nextDocumentNumber(documentType) {
    if (documentType === HKIDS_DOCUMENT_TYPES.PURCHASE_ORDER) {
      return this.nextPurchaseOrderNumber();
    }
    const prefix = FILE_PREFIXES[documentType];
    if (!prefix) {
      return null;
    }
    const used = (await this.#outputNames())
      .map((name) => Number(new RegExp(`^${prefix}_${FILE_TAG}_(\\d+)_`).exec(name)?.[1]))
      .filter((number) => Number.isInteger(number) && number > 0);
    const highest = Math.max(ISSUED_BY_HAND[documentType] ?? 0, ...used, 0);
    // The company's sheet may say where the series starts (« à partir de
    // 120 »): its first number, and never one below it.
    const first = firstDocumentNumber(documentType);
    if (first !== null) {
      return String(Math.max(highest + 1, first));
    }
    return highest > 0 ? String(highest + 1) : null;
  }

  // How many times each number of a series was issued: 1, plus each earlier
  // version a correction archived (its PDF in the archive folder). A number
  // issued once is not listed.
  async versionsOf(documentType) {
    const prefix = FILE_PREFIXES[documentType];
    if (!prefix) {
      return {};
    }
    let names = [];
    try {
      names = await readdir(join(this.outputDir, ARCHIVE_DIR));
    } catch (error) {
      if (error.code !== "ENOENT") {
        throw error;
      }
    }
    const pattern = new RegExp(`^remplace-[^_]+_${prefix}_${FILE_TAG}_(\\d+)_.+\\.pdf$`);
    const versions = {};
    for (const name of names) {
      const number = pattern.exec(name)?.[1];
      if (number) {
        versions[number] = (versions[number] ?? 1) + 1;
      }
    }
    return versions;
  }

  async #outputNames() {
    this.#recovered ??= this.#finishInterrupted();
    await this.#recovered;
    try {
      return await readdir(this.outputDir);
    } catch (error) {
      if (error.code !== "ENOENT") {
        throw error;
      }
      return [];
    }
  }

  // Generated orders are read back from the output directory, which survives a
  // restart, so a number handed out once is never handed out again.
  async #generatedPurchaseOrderNumbers() {
    return (await this.#outputNames())
      .map((name) => new RegExp(`^${PURCHASE_ORDER_FILE_PREFIX}_${FILE_TAG}_(\\d+)_`).exec(name)?.[1])
      .filter(Boolean);
  }

  // The files of an issued document, found by type and number whatever its date.
  async #issuedFiles(documentType, documentNumber) {
    return issuedAmong(await this.#outputNames(), documentType, documentNumber);
  }

  // A number already printed on a generated document is never printed on
  // another one by accident: correcting a document is an explicit replacement.
  async #assertNumberFree(document) {
    if ((await this.#issuedFiles(document.documentType, document.documentNumber)).length > 0) {
      throw new DocumentGenerationError("This document number has already been issued.", "DOCUMENT_NUMBER_USED", {
        field: "documentNumber",
        documentNumber: document.documentNumber,
        nextNumber: await this.nextDocumentNumber(document.documentType)
      });
    }
  }

  async #assertIssued(document) {
    if ((await this.#issuedFiles(document.documentType, document.documentNumber)).length === 0) {
      throw new DocumentGenerationError("There is no issued document with this number to replace.", "DOCUMENT_TO_REPLACE_NOT_FOUND", {
        field: "documentNumber",
        documentNumber: document.documentNumber
      });
    }
  }

  // What an issued document says: the content kept at its generation, or, for a
  // document generated before that was kept, the text of its Word file and the
  // visual found in its PDF. Null when no document has this type and number.
  async readIssued(documentType, documentNumber) {
    const names = await this.#issuedFiles(documentType, documentNumber);
    if (names.length === 0) {
      return null;
    }
    const json = names.find((name) => name.endsWith(".json"));
    if (json) {
      return { source: "content", input: JSON.parse(await readFile(join(this.outputDir, json), "utf8")) };
    }
    const docx = names.find((name) => name.endsWith(".docx"));
    const pdf = names.find((name) => name.endsWith(".pdf"));
    return {
      source: "word",
      text: docx ? readWordText(await readFile(join(this.outputDir, docx))) : "",
      referenceImage: pdf && documentType === HKIDS_DOCUMENT_TYPES.PURCHASE_ORDER
        ? await referenceImageFromPdf(await readFile(join(this.outputDir, pdf)))
        : null
    };
  }

  // The PDF of an issued document, as the client receives it. Null when there is
  // none under this type and number.
  async readIssuedPdf(documentType, documentNumber) {
    const name = (await this.#issuedFiles(documentType, documentNumber)).find((entry) => entry.endsWith(".pdf"));
    return name ? { name, bytes: await readFile(join(this.outputDir, name)) } : null;
  }

  // One line per issued document: what it is, for whom, how much, and which
  // document it names before it. Read from its kept content, or from its Word
  // file when it was issued before the content was kept.
  async listIssued() {
    const stems = new Map();
    for (const name of await this.#outputNames()) {
      const match = ISSUED_FILE.exec(name);
      if (match) {
        const [, prefix, number, rest, extension] = match;
        const stem = `${prefix}_${FILE_TAG}_${number}_${rest}`;
        const entry = stems.get(stem) ?? { type: TYPE_BY_PREFIX[prefix], number, stem, extensions: new Set() };
        entry.extensions.add(extension);
        stems.set(stem, entry);
      }
    }
    const summaries = [];
    for (const entry of [...stems.values()].sort((a, b) => a.stem.localeCompare(b.stem))) {
      // Read again when the files of the document changed (its content removed).
      const files = [...entry.extensions].sort().join(",");
      if (this.#summaries.get(entry.stem)?.files !== files) {
        this.#summaries.set(entry.stem, { files, summary: await this.#summarize(entry) });
      }
      summaries.push(this.#summaries.get(entry.stem).summary);
    }
    return summaries;
  }

  async #summarize({ type, number, stem, extensions }) {
    if (extensions.has("json")) {
      return summarizeIssuedContent({ type, number, stem }, JSON.parse(await readFile(join(this.outputDir, `${stem}.json`), "utf8")));
    }
    const text = extensions.has("docx") ? readWordText(await readFile(join(this.outputDir, `${stem}.docx`))) : "";
    return summarizeIssuedWord({ type, number, stem }, text);
  }

  // Where the sale of a document stands: its quote, order, delivery notes and
  // invoices, what is invoiced and what remains. Null if it was never issued.
  async dossier(documentType, documentNumber) {
    return dossierOf(await this.listIssued(), { type: documentType, number: documentNumber });
  }

  // The document that follows an issued quote, built from the quote itself
  // (sale-documents.js): "purchase_order", "deposit_invoice" or
  // "balance_invoice". The lines, the client and the VAT rate are the quote's;
  // options say the rest (documentNumber, date, percent or amountTtc for a
  // deposit, termsRule, method…). Returns the input of the document, to
  // preview and validate as any other; nothing is issued here.
  async fromQuote(quoteNumber, target, options = {}) {
    const number = String(quoteNumber ?? "").trim();
    const issued = number ? await this.readIssued(HKIDS_DOCUMENT_TYPES.QUOTE, number) : null;
    if (!issued) {
      throw new DocumentGenerationError("No quote was issued under this number.", "QUOTE_NOT_ISSUED", { field: "quoteReference", quoteReference: number });
    }
    if (issued.source !== "content") {
      throw new DocumentGenerationError("This quote was issued before its content was kept: its lines cannot be taken from it.", "QUOTE_CONTENT_UNKNOWN", { field: "quoteReference", quoteReference: number });
    }
    const quote = { ...issued.input, documentNumber: number };
    const documentType = target === "purchase_order" ? HKIDS_DOCUMENT_TYPES.PURCHASE_ORDER : HKIDS_DOCUMENT_TYPES.INVOICE;
    const documentNumber = String(options.documentNumber ?? "").trim() || await this.nextDocumentNumber(documentType);
    if (!documentNumber) {
      throw new DocumentGenerationError("No number is known yet for this kind of document: give the first one.", "DOCUMENT_NUMBER_UNKNOWN", { field: "documentNumber", documentType });
    }
    // The pilot's invoices all carry one object; another company's, the quote's.
    const common = { ...options, documentNumber, defaultRate: defaultVatRate(), ...(isPilotCompany() && documentType === HKIDS_DOCUMENT_TYPES.INVOICE ? { object: "Vente de mobilier" } : {}) };
    try {
      if (target === "purchase_order") {
        return orderFromQuote(quote, common);
      }
      if (target === "deposit_invoice") {
        return depositInvoiceFromQuote(quote, common);
      }
      if (target === "balance_invoice") {
        // Each invoice of the sale, net of the credit notes given on it.
        const dossier = dossierOf(await this.listIssued(), { type: HKIDS_DOCUMENT_TYPES.QUOTE, number });
        const invoiced = (dossier?.invoices ?? []).filter((entry) => entry.number !== documentNumber).map((entry) => ({
          number: entry.number,
          date: entry.date,
          netHt: Number.isFinite(entry.netHt)
            ? entry.netHt - dossier.creditNotes.filter((credit) => credit.invoiceReference === entry.number).reduce((sum, credit) => sum + (credit.netHt ?? 0), 0)
            : Number.NaN
        }));
        return balanceInvoiceFromQuote(quote, invoiced, common);
      }
    } catch (error) {
      if (error instanceof SaleDocumentError) {
        throw new DocumentGenerationError(error.message, error.code, error.details);
      }
      throw error;
    }
    throw new DocumentGenerationError("Unknown document to build from a quote.", "FROM_QUOTE_TARGET_UNKNOWN", { target });
  }

  // An invoice that would take the invoices of its sale past the sale itself is
  // refused: the same sale is never invoiced twice. Other documents only learn
  // which sale they belong to.
  async #checkChain(document, { replaceExisting }) {
    if (document.documentType === HKIDS_DOCUMENT_TYPES.CREDIT_NOTE) {
      return this.#checkCreditNote(document, { replaceExisting });
    }
    if (document.documentType === HKIDS_DOCUMENT_TYPES.PAYMENT_RECEIPT) {
      return this.#checkReceipt(document, { replaceExisting });
    }
    if (document.documentType === HKIDS_DOCUMENT_TYPES.PURCHASE_ORDER) {
      return this.#checkOrder(document);
    }
    if (document.documentType !== HKIDS_DOCUMENT_TYPES.INVOICE) {
      return {};
    }
    const check = checkInvoice(await this.listIssued(), document, { replaceExisting });
    if (!check.ok) {
      throw new DocumentGenerationError("This invoice would invoice the sale more than its amount.", "INVOICE_EXCEEDS_SALE", {
        totalTtc: document.totals.totalTtc,
        ceiling: check.dossier.ceiling,
        ceilingFrom: check.dossier.ceilingFrom,
        invoicedBefore: check.invoicedBefore,
        remainingBefore: check.remainingBefore,
        previousInvoices: check.previous.map((entry) => ({ number: entry.number, date: entry.date, totalTtc: entry.totalTtc }))
      });
    }
    return check;
  }

  // An accepted quote makes one order (CDC section 13). A second purchase order
  // on the same quote is refused, naming the first; correcting that order is a
  // replacement of it, under its own number.
  async #checkOrder(document) {
    const quote = String(document.quoteReference ?? "").trim();
    if (!quote) {
      return {};
    }
    const existing = (await this.listIssued()).find((entry) => entry.type === HKIDS_DOCUMENT_TYPES.PURCHASE_ORDER
      && String(entry.quoteReference ?? "").trim() === quote
      && String(entry.number) !== String(document.documentNumber));
    if (existing) {
      throw new DocumentGenerationError("This quote already has its purchase order.", "QUOTE_ALREADY_ORDERED", {
        field: "quoteReference",
        quoteReference: quote,
        orderNumber: String(existing.number),
        orderDate: existing.date ?? "",
        client: existing.client ?? ""
      });
    }
    return {};
  }

  // A credit note corrects an invoice the cockpit issued, and the credit notes on
  // one invoice never come to more than the invoice.
  async #checkCreditNote(document, { replaceExisting }) {
    const check = checkCreditNote(await this.listIssued(), document, { replaceExisting });
    if (check.reason === "invoice_not_issued") {
      throw new DocumentGenerationError("The invoice this credit note corrects was not issued by the cockpit.", "CREDITED_INVOICE_NOT_FOUND", {
        field: "invoiceReference",
        invoiceReference: document.invoiceReference
      });
    }
    if (!check.ok) {
      throw new DocumentGenerationError("This credit note would give back more than the invoice it corrects.", "CREDIT_NOTE_EXCEEDS_INVOICE", {
        totalTtc: document.totals.totalTtc,
        invoiceNumber: check.invoice.number,
        invoiceTotal: check.invoiceTotal,
        creditedBefore: check.creditedBefore,
        creditableBefore: check.creditableBefore,
        previousCreditNotes: check.previous.map((entry) => ({ number: entry.number, date: entry.date, totalTtc: entry.totalTtc }))
      });
    }
    return check;
  }

  // What the client paid on a sale never comes to more than the sale: the same
  // payment is not recorded twice.
  async #checkReceipt(document, { replaceExisting }) {
    const check = checkReceipt(await this.listIssued(), document, { replaceExisting });
    if (!check.ok) {
      throw new DocumentGenerationError("This receipt would record more than the sale was worth.", "RECEIPT_EXCEEDS_SALE", {
        totalTtc: document.totals.totalTtc,
        ceiling: check.dossier.ceiling,
        ceilingFrom: check.dossier.ceilingFrom,
        receivedBefore: check.receivedBefore,
        remainingToPayBefore: check.remainingToPayBefore,
        previousReceipts: check.previous.map((entry) => ({ number: entry.number, date: entry.date, totalTtc: entry.totalTtc }))
      });
    }
    return check;
  }

  async #assertPurchaseOrderNumberFree(document) {
    if (document.documentType !== HKIDS_DOCUMENT_TYPES.PURCHASE_ORDER) {
      return;
    }
    if (isPurchaseOrderNumberUsed(document.documentNumber, await this.#generatedPurchaseOrderNumbers())) {
      throw new DocumentGenerationError("This purchase order number has already been issued.", "PURCHASE_ORDER_NUMBER_USED", {
        field: "documentNumber",
        documentNumber: document.documentNumber,
        nextNumber: await this.nextPurchaseOrderNumber()
      });
    }
  }

  async download(documentId) {
    const document = await this.repository.getDocument(documentId);
    if (!document) {
      throw new DocumentGenerationError("Document not found.", "DOCUMENT_NOT_FOUND", { documentId });
    }
    return Object.freeze({
      metadata: document,
      bytes: await readFile(document.storageKey)
    });
  }
}

function stripRuntimeFields(document) {
  const { previewToken, userConfirmation, ...rest } = document;
  return rest;
}

// `version` used to be a field of the built-in lock. Templates are supplied by
// the company now, so there is no version to state; `locked` takes its place and
// says whether a checksum was configured, rather than leaving a reader to guess.
function publicTemplateInfo(template) {
  return Object.freeze({
    id: template.id,
    path: template.path,
    checksum: template.checksum,
    expectedChecksum: template.expectedChecksum,
    locked: template.locked,
    expectedPageCount: template.expectedPageCount,
    sizeBytes: template.sizeBytes
  });
}

function fileResponse(document) {
  return Object.freeze({
    id: document.id,
    name: document.name,
    mimeType: document.mimeType,
    sizeBytes: document.sizeBytes,
    checksum: document.checksum,
    downloadUrl: `/api/documents/${document.id}/download`
  });
}

function hashPayload(value) {
  return checksumBuffer(Buffer.from(JSON.stringify(value)));
}

function checksumBuffer(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

// Every type is drawn in code now; the layout descriptor keeps the place the
// template descriptor had, so the preview hash and the responses keep their shape.
async function templateFor(documentType) {
  return documentLayoutFor(documentType);
}

const PURCHASE_ORDER_FILE_PREFIX = "bon_commande";
// Where a replaced document goes. Inside the output folder, so it stays out of
// the repository, and a folder, so its files never count as issued numbers.
const ARCHIVE_DIR = "annules";
// Where the files of a document wait while it is being issued, and the note
// that says the database has recorded it.
const STAGING_DIR = "en-cours";
const STAGED_MARK = "enregistre.json";

function issuedContent(input) {
  const { previewToken, userConfirmation, ...content } = input;
  return content;
}

// The visual of a purchase order generated before its content was kept: the
// largest JPEG in its PDF that is not the logo.
async function referenceImageFromPdf(bytes) {
  const pdf = await PDFDocument.load(bytes);
  const logo = await readFile(logoPath());
  const images = [];
  for (const [, object] of pdf.context.enumerateIndirectObjects()) {
    if (object instanceof PDFRawStream
      && object.dict.get(PDFName.of("Subtype")) === PDFName.of("Image")
      && object.dict.get(PDFName.of("Filter")) === PDFName.of("DCTDecode")
      && !Buffer.from(object.contents).equals(logo)) {
      images.push(Buffer.from(object.contents));
    }
  }
  const largest = images.sort((a, b) => b.length - a.length)[0];
  return largest ? `data:image/jpeg;base64,${largest.toString("base64")}` : null;
}

const FILE_PREFIXES = Object.freeze({
  [HKIDS_DOCUMENT_TYPES.QUOTE]: "devis",
  [HKIDS_DOCUMENT_TYPES.INVOICE]: "facture",
  [HKIDS_DOCUMENT_TYPES.DELIVERY_NOTE]: "bon_livraison",
  [HKIDS_DOCUMENT_TYPES.PURCHASE_ORDER]: PURCHASE_ORDER_FILE_PREFIX,
  [HKIDS_DOCUMENT_TYPES.CREDIT_NOTE]: "avoir",
  [HKIDS_DOCUMENT_TYPES.PAYMENT_RECEIPT]: "recu"
});

const TYPE_BY_PREFIX = Object.freeze(Object.fromEntries(Object.entries(FILE_PREFIXES).map(([type, prefix]) => [prefix, type])));
// An issued file at the top of the output folder; archived ones live in a
// subfolder and never match.
const ISSUED_FILE = new RegExp(`^(devis|facture|bon_livraison|bon_commande|avoir|recu)_${FILE_TAG}_(\\d+)_(.+)\\.(pdf|docx|json)$`);

// The highest number issued by hand before the generator, per series. H-KIDS
// wrote quotes 160 to 163 by hand; the purchase orders have their own register.
// Another company starts with none: its first number is the one its direction
// gives.
const ISSUED_BY_HAND = Object.freeze(isPilotCompany() ? { [HKIDS_DOCUMENT_TYPES.QUOTE]: 163 } : {});

function issuedAmong(names, documentType, documentNumber) {
  const prefix = FILE_PREFIXES[documentType];
  if (!prefix) {
    return [];
  }
  const pattern = new RegExp(`^${prefix}_${FILE_TAG}_${String(documentNumber).replace(/[^a-zA-Z0-9_-]+/g, "_")}_.+\\.(pdf|docx|json)$`);
  return names.filter((name) => pattern.test(name));
}

function safeFileStem(document) {
  const prefix = FILE_PREFIXES[document.documentType] ?? "document";
  return `${prefix}_${FILE_TAG}_${document.documentNumber}_${document.date}`.replace(/[^a-zA-Z0-9_-]+/g, "_");
}

// A document carries the company's identity: none is issued while its sheet
// lacks what a document must say (cahier des charges plateforme, section 3).
function assertCompanyComplete() {
  const missing = missingForIssue();
  if (missing.length > 0) {
    throw new DocumentGenerationError(`Document non émis : la fiche de l'entreprise est incomplète (${missing.join(", ")}). Complétez-la dans Paramètres de l'entreprise.`, "COMPANY_PROFILE_INCOMPLETE", { missing });
  }
}

export function normalizeDocumentError(error) {
  if (error instanceof DocumentValidationError) {
    return { statusCode: 400, body: { error: error.message, details: { code: error.code, errors: error.errors } } };
  }
  if (error instanceof DocumentGenerationError) {
    const statusCode = error.code === "DOCUMENT_NOT_FOUND" ? 404 : 409;
    return { statusCode, body: { error: error.message, details: { code: error.code, ...error.details } } };
  }
  return null;
}
