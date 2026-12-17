import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { HKIDS_DOCUMENT_TYPES } from "../documents/document-schema.js";
import { dossierOf, latestIssued } from "../documents/document-ledger.js";
import { validateAndPrepareDocument } from "../documents/document-validation.js";
import { HKIDS_FIXED_IDENTITY } from "../documents/hkids-template.js";
import { parseReferenceImage } from "../documents/purchase-order.js";
import { renderSignedPdf } from "../documents/signed-pdf.js";
import { tradeOf } from "../company/trades.js";
import { createRepositoryJsonBook } from "./json-book.js";
import { normalizeWhatsAppNumber } from "./whatsapp.js";
import { fabricationArtifacts, fingerprint, safeReference, sheetQuestions, technicalArtifacts } from "./fabrication.js";
import { QualityError, failedPoints, readQualityResults } from "./quality-control.js";
import { paidOn } from "./business-analysis.js";

// The workshop book: every purchase order validated in the cockpit follows the
// manufacturing route of the specification (section 5), from the technical
// study to delivery and installation. Each step has a status, a person in
// charge, a planned date, an actual date and a note; a journal says who moved
// what, and when.
//
// The progress of an order is the share of steps actually finished, never an
// estimate. An order is flagged when a step is blocked or past its planned date,
// and once installed while part of the sale is still to invoice.
//
// The orders themselves are the purchase orders issued by the cockpit; only
// what happened in the workshop is stored here, as one JSON file under data/
// (ignored by git), like the Director's plans. The photos published for the
// client sit beside it, one file each.
//
// The client follows the order through a link of its own (section 5, client
// access): an unguessable token the direction creates and can switch off. What
// the client sees is built by clientView and nothing else: progress, finished
// steps, the planned delivery, the payment schedule, the published photos and
// the documents of the sale. Never a note, a person in charge or a blocking
// reason: those stay inside the company.
//
// The client signs the delivery note on that same link (section 7: « bon de
// livraison — signature électronique »): their name and the signature they
// drew, once per note. The drawn signature and the note exactly as it was
// signed are kept, and the signed PDF is the note followed by a page saying
// who signed and when. It is an acknowledgement of receipt, not a certified
// signature.
//
// The design office (Hiba's request of 09/11/2026): each order has a chef de
// charge who answers for it, the client's architect when there is one and the
// member of the team who deals with them, and the draughtsman who turns the
// technical sheet into the files of the CNC machine. Those files (G-code, DXF)
// are kept with the order and only reach the machine once the direction has
// validated them: the CNC cut cannot start before. None of this is shown to
// the client.

const PROJECT_ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));
export const DEFAULT_WORKSHOP_PATH = join(PROJECT_ROOT, "data", "atelier.json");

// The manufacturing route by trade (company/trades.js; cahier des charges
// plateforme, section 13). Every trade has the same eight steps, in the same
// order and under the same ids, so what is kept of an order (its steps, its
// time, its controls, its CNC files) reads the same whatever the trade; only
// their names change, and whether the two CNC steps are on the route of an
// order that has no technical sheet yet. An order whose sheet names a CNC
// operation always has them; one whose sheet names none never has them.
const step = (id, label, detail) => Object.freeze({ id, label, detail });
const QUALITY_STEP = step("controle_qualite", "Contrôle qualité", "validation avant expédition");
const FURNITURE_ROUTE = [
  step("etude_technique", "Étude technique", "plans et fiche de fabrication"),
  step("dessin_cnc", "Dessin CNC", "DXF validés, puis G-code simulé et validé par l'atelier"),
  step("approvisionnement", "Approvisionnement", "vérification des matières"),
  step("decoupe_cnc", "Découpe CNC", "découpe des panneaux"),
  step("assemblage", "Assemblage", "montage en atelier"),
  step("finition", "Peinture et finition", "contrôle des finitions"),
  QUALITY_STEP,
  step("livraison_installation", "Livraison et installation", "confirmation client")
];
export const WORKSHOP_ROUTES = Object.freeze({
  mobilier_enfant: Object.freeze({ cnc: true, steps: Object.freeze(FURNITURE_ROUTE) }),
  menuiserie: Object.freeze({ cnc: true, steps: Object.freeze(FURNITURE_ROUTE.map((entry) => (entry.id === "finition" ? step("finition", "Finition", "vernis, laque ou peinture ; contrôle des finitions") : entry))) }),
  metallerie: Object.freeze({ cnc: true, steps: Object.freeze([
    step("etude_technique", "Étude technique", "plans et fiche de fabrication"),
    step("dessin_cnc", "Programmation de découpe", "DXF validés, puis programme simulé et validé par l'atelier"),
    step("approvisionnement", "Approvisionnement", "tôles, profilés et quincaillerie"),
    step("decoupe_cnc", "Découpe numérique", "laser, plasma ou poinçonneuse"),
    step("assemblage", "Soudure et assemblage", "montage en atelier"),
    step("finition", "Traitement et peinture", "galvanisation, primaire ou thermolaquage"),
    QUALITY_STEP,
    step("livraison_installation", "Livraison et pose", "confirmation client")
  ]) }),
  confection: Object.freeze({ cnc: false, steps: Object.freeze([
    step("etude_technique", "Patronage", "patron, gradation et fiche technique"),
    step("dessin_cnc", "Placement de coupe", "fichier de placement validé pour la table de coupe"),
    step("approvisionnement", "Tissus et fournitures", "vérification des matières"),
    step("decoupe_cnc", "Coupe automatique", "table de coupe numérique"),
    step("assemblage", "Coupe et couture", "montage à l'atelier"),
    step("finition", "Finitions et repassage", "contrôle des finitions"),
    QUALITY_STEP,
    step("livraison_installation", "Livraison", "remise au client")
  ]) }),
  general: Object.freeze({ cnc: false, steps: Object.freeze([
    step("etude_technique", "Étude technique", "plans et fiche de fabrication"),
    step("dessin_cnc", "Programmation machine", "fichiers validés pour la machine à commande numérique"),
    step("approvisionnement", "Approvisionnement", "vérification des matières"),
    step("decoupe_cnc", "Usinage numérique", "machine à commande numérique"),
    step("assemblage", "Fabrication", "en atelier"),
    step("finition", "Finition", "contrôle des finitions"),
    QUALITY_STEP,
    step("livraison_installation", "Livraison", "confirmation client")
  ]) })
});

// The route of the company, read when the cockpit starts (its trade comes from
// the activity of its sheet; a change takes effect at the next start).
export const WORKSHOP_TRADE = tradeOf();
const ROUTE = WORKSHOP_ROUTES[WORKSHOP_TRADE] ?? WORKSHOP_ROUTES.general;
export const WORKSHOP_CNC_BY_DEFAULT = ROUTE.cnc;
// Every id the route can hold, whatever the company keeps of it: what is
// recorded of an order stays readable when a step is set aside.
export const WORKSHOP_STEP_IDS = Object.freeze(ROUTE.steps.map((entry) => entry.id));

// The route as the company names it (cahier des charges de refonte, section
// 8 « processus de travail »): the direction renames a step, says what it
// covers, and sets aside one its workshop does not go through. The ids stay,
// so what was recorded of an order keeps its meaning; a step set aside is
// only no longer on the route of an order, and comes back with its records
// when it is taken again. The technical study, the quality check and the
// delivery hold the sheets, the quality grid and the client's link: they
// stay on the route.
export const WORKSHOP_FIXED_STEPS = Object.freeze(["etude_technique", "controle_qualite", "livraison_installation"]);
export const MAX_STEP_LABEL = 40;
export const MAX_STEP_DETAIL = 120;
let named = {};
// The steps an order goes through today, live: modules that import it read
// the route as the company last set it.
export let WORKSHOP_STEPS = ROUTE.steps;

const tidyText = (value) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "");

// { stepId: { label, detail, off } } checked and kept as given: "" keeps the
// trade's words. Throws on an unknown step, a word too long, a fixed step set
// aside, or a route left without a step of work.
export function readWorkshopRoute(settings = {}) {
  const route = {};
  for (const [id, value] of Object.entries(settings ?? {})) {
    const base = ROUTE.steps.find((entry) => entry.id === id);
    if (!base) {
      throw new WorkshopError(`Étape inconnue : ${id}.`, "WORKSHOP_STEP_UNKNOWN");
    }
    const label = tidyText(value?.label);
    const detail = tidyText(value?.detail);
    if (label.length > MAX_STEP_LABEL || detail.length > MAX_STEP_DETAIL) {
      throw new WorkshopError(`« ${label || base.label} » : ${MAX_STEP_LABEL} caractères au plus pour le nom, ${MAX_STEP_DETAIL} pour ce qu'elle couvre.`, "WORKSHOP_STEP_TOO_LONG");
    }
    const off = value?.off === true;
    if (off && WORKSHOP_FIXED_STEPS.includes(id)) {
      throw new WorkshopError(`« ${label || base.label} » reste sur le parcours : les fiches, le contrôle et la livraison en dépendent.`, "WORKSHOP_STEP_FIXED");
    }
    const entry = { ...(label && label !== base.label ? { label } : {}), ...(detail && detail !== base.detail ? { detail } : {}), ...(off ? { off } : {}) };
    if (Object.keys(entry).length > 0) {
      route[id] = entry;
    }
  }
  const labels = ROUTE.steps.filter((entry) => !route[entry.id]?.off).map((entry) => (route[entry.id]?.label ?? entry.label).toLowerCase());
  if (new Set(labels).size !== labels.length) {
    throw new WorkshopError("Deux étapes portent le même nom : donnez à chacune le sien.", "WORKSHOP_STEP_TWICE");
  }
  if (ROUTE.steps.every((entry) => WORKSHOP_FIXED_STEPS.includes(entry.id) || route[entry.id]?.off)) {
    throw new WorkshopError("Gardez au moins une étape de fabrication entre l'étude et le contrôle.", "WORKSHOP_ROUTE_EMPTY");
  }
  return route;
}

// Puts the company's route in place, for every module that reads it.
export function applyWorkshopRoute(settings = {}) {
  named = readWorkshopRoute(settings);
  WORKSHOP_STEPS = Object.freeze(ROUTE.steps.filter((entry) => !named[entry.id]?.off).map((entry) => Object.freeze({ id: entry.id, label: named[entry.id]?.label ?? entry.label, detail: named[entry.id]?.detail ?? entry.detail })));
  return WORKSHOP_STEPS;
}

// The whole route, steps set aside included, for the direction's settings.
export function workshopRoute() {
  return ROUTE.steps.map((entry) => ({
    id: entry.id,
    label: named[entry.id]?.label ?? entry.label,
    detail: named[entry.id]?.detail ?? entry.detail,
    tradeLabel: entry.label,
    tradeDetail: entry.detail,
    off: named[entry.id]?.off === true,
    fixed: WORKSHOP_FIXED_STEPS.includes(entry.id)
  }));
}

// A step's name as the company gives it, also for a step set aside.
export function workshopStepLabel(id) {
  return named[id]?.label ?? ROUTE.steps.find((entry) => entry.id === id)?.label ?? id;
}
const CNC_STEPS = Object.freeze(["dessin_cnc", "decoupe_cnc"]);
// The steps an order goes through: by its technical sheet when it has one,
// by the trade otherwise, and with the CNC steps once a file for the machine
// was given.
export function routeOf(record) {
  const sheet = record?.technicalSheets?.at(-1);
  const cnc = sheet ? sheet.data.parts.some((part) => part.operations.some((op) => op.type === "cnc")) : WORKSHOP_CNC_BY_DEFAULT || (record?.cnc?.length ?? 0) > 0;
  return cnc ? WORKSHOP_STEPS : WORKSHOP_STEPS.filter((entry) => !CNC_STEPS.includes(entry.id));
}
export const WORKSHOP_STATUSES = Object.freeze(["a_faire", "en_cours", "bloquee", "terminee"]);
export const WORKSHOP_STATUS_LABELS = Object.freeze({ a_faire: "à faire", en_cours: "en cours", bloquee: "bloquée", terminee: "terminée" });

// Who answers for an order, beside the person in charge of each step.
export const ORDER_ROLES = Object.freeze([
  Object.freeze({ id: "lead", label: "Chef de charge" }),
  Object.freeze({ id: "leadPhone", label: "Téléphone du chef de charge" }),
  Object.freeze({ id: "architect", label: "Architecte" }),
  Object.freeze({ id: "architectPhone", label: "Téléphone de l'architecte" }),
  Object.freeze({ id: "liaison", label: "Lien avec l'architecte" }),
  Object.freeze({ id: "drafter", label: "Dessinateur" }),
  Object.freeze({ id: "drafterPhone", label: "Téléphone du dessinateur" })
]);
const PHONE_ROLES = Object.freeze(["leadPhone", "architectPhone", "drafterPhone"]);
export const ORDER_ROLE_IDS = Object.freeze(ORDER_ROLES.map((role) => role.id));

// The machine files of an order, by extension.
export const CNC_FORMATS = Object.freeze({
  gcode: Object.freeze(["nc", "gcode", "ngc", "tap", "cnc", "gc", "iso"]),
  dxf: Object.freeze(["dxf"])
});
export const MAX_CNC_FILE_BYTES = 8 * 1024 * 1024;
export const CNC_FILE_STATUSES = Object.freeze(["a_valider", "valide", "refuse"]);
export const CNC_FILE_STATUS_LABELS = Object.freeze({ a_valider: "à valider", valide: "validé", refuse: "refusé" });

export class WorkshopError extends Error {
  constructor(message, code) {
    super(message);
    this.name = "WorkshopError";
    this.code = code;
  }
}

export function createMemoryWorkshopStore({ clock = () => new Date() } = {}) {
  let orders = {};
  return createWorkshopStore({
    clock,
    load: async () => orders,
    save: async (next) => {
      orders = next;
    },
    photoFiles: memoryFolder(),
    cncFiles: memoryFolder(),
    signatureFiles: memoryFolder(),
    manufacturingFiles: memoryFolder()
  });
}

export function createFileWorkshopStore({ path = DEFAULT_WORKSHOP_PATH, photosDir = join(dirname(path), "atelier-photos"), cncDir = join(dirname(path), "atelier-cnc"), signaturesDir = join(dirname(path), "atelier-signatures"), clock = () => new Date() } = {}) {
  return createWorkshopStore({
    clock,
    photoFiles: diskFolder(photosDir),
    cncFiles: diskFolder(cncDir),
    signatureFiles: diskFolder(signaturesDir),
    manufacturingFiles: diskFolder(join(dirname(path), "commandes")),
    load: async () => {
      try {
        return JSON.parse(await readFile(path, "utf8"));
      } catch (error) {
        if (error.code === "ENOENT") {
          return {};
        }
        throw error;
      }
    },
    // Written to a temporary file and renamed, so a crash never leaves half a file.
    save: async (orders) => {
      await mkdir(dirname(path), { recursive: true });
      const temporary = `${path}.tmp`;
      await writeFile(temporary, JSON.stringify(orders, null, 2));
      await rename(temporary, path);
    }
  });
}

// The workshop book kept in the database (cockpit_books, « atelier »):
// data/atelier.json copied in once at the first start and left where it was.
// The photos, machine files, signatures and fabrication files stay files
// beside it, in the nightly backup of data/.
export const WORKSHOP_BOOK_NAME = "atelier";
export function createDatabaseWorkshopStore({ repository, path = DEFAULT_WORKSHOP_PATH, photosDir = join(dirname(path), "atelier-photos"), cncDir = join(dirname(path), "atelier-cnc"), signaturesDir = join(dirname(path), "atelier-signatures"), clock = () => new Date(), onImport = () => {} } = {}) {
  const book = createRepositoryJsonBook({ repository, name: WORKSHOP_BOOK_NAME, empty: {}, importFrom: path, onImport });
  return createWorkshopStore({
    clock,
    photoFiles: diskFolder(photosDir),
    cncFiles: diskFolder(cncDir),
    signatureFiles: diskFolder(signaturesDir),
    manufacturingFiles: diskFolder(join(dirname(path), "commandes")),
    load: () => book.load(),
    save: (orders) => repository.writeBook(WORKSHOP_BOOK_NAME, orders)
  });
}

// Where the files of the orders are kept: photos and machine files, one each.
function memoryFolder() {
  const files = new Map();
  return {
    write: async (name, bytes) => {
      files.set(name, bytes);
    },
    read: async (name) => files.get(name) ?? null,
    remove: async (name) => {
      files.delete(name);
    }
  };
}

function diskFolder(dir) {
  return {
    write: async (name, bytes) => {
      await mkdir(dirname(join(dir, name)), { recursive: true });
      await writeFile(join(dir, name), bytes);
    },
    read: async (name) => {
      try {
        return await readFile(join(dir, name));
      } catch (error) {
        if (error.code === "ENOENT") {
          return null;
        }
        throw error;
      }
    },
    remove: async (name) => {
      await unlink(join(dir, name)).catch((error) => {
        if (error.code !== "ENOENT") {
          throw error;
        }
      });
    }
  };
}

function createWorkshopStore({ load, save, clock, photoFiles, cncFiles, signatureFiles, manufacturingFiles }) {
  // Changes are applied one at a time, so two requests never overwrite each other.
  let queue = Promise.resolve();
  const exclusive = (work) => {
    const run = queue.then(work, work);
    queue = run.catch(() => {});
    return run;
  };
  // One order's record, changed and saved with a journal line.
  const mutate = (number, change) => exclusive(async () => {
    const orders = structuredClone(await load());
    const key = String(number);
    const order = orders[key] ?? { steps: {}, journal: [] };
    const at = clock().toISOString();
    const outcome = await change(order, at);
    orders[key] = order;
    await save(orders);
    return outcome;
  });

  async function keepArtifacts(number, section, version, artifacts, at) {
    const files = [];
    for (const artifact of artifacts) {
      const name = `BC${safeReference(number)}_${section}_v${version}_${artifact.name}`;
      const file = `BC${safeReference(number)}/${section}/v${version}/${name}`;
      const bytes = Buffer.from(artifact.content, "utf8");
      await manufacturingFiles.write(file, bytes);
      files.push({ id: randomUUID(), name, file, size: bytes.length, hash: fingerprint(artifact.content), createdAt: at });
    }
    return files;
  }

  return Object.freeze({
    async all() {
      return load();
    },

    async saveTechnicalSheet(number, data, { by = "dessinateur_2d3d" } = {}) {
      const questions = sheetQuestions(data);
      if (questions.length) return { ok: false, questions };
      return mutate(number, async (order, at) => {
        const sheets = order.technicalSheets ??= [];
        const hash = fingerprint(data);
        const previous = sheets.at(-1);
        if (previous?.hash === hash && previous.status !== "refuse") return { ok: true, sheet: previous, unchanged: true };
        const version = sheets.length + 1;
        const files = await keepArtifacts(number, "FT", version, technicalArtifacts(number, version, data), at);
        const sheet = { id: randomUUID(), version, hash, data: structuredClone(data), status: "a_valider", by, createdAt: at, files };
        sheets.push(sheet);
        for (const entry of order.cnc ?? []) entry.obsolete = true;
        order.steps.etude_technique = { ...order.steps.etude_technique, status: "en_cours", doneDate: null };
        order.journal.push({ at, by, text: `Fiche technique v${version} préparée : validation humaine requise ; les anciens livrables restent archivés.` });
        return { ok: true, sheet };
      });
    },

    async decideTechnicalSheet(number, id, { approve, reason = "", by = "direction" }) {
      return mutate(number, (order, at) => {
        const sheet = order.technicalSheets?.at(-1);
        if (!sheet || sheet.id !== id) throw new WorkshopError("Seule la fiche technique courante peut être validée.", "WORKSHOP_TECHNICAL_SHEET_STALE");
        if (sheet.status !== "a_valider") throw new WorkshopError("Cette fiche technique a déjà été décidée.", "WORKSHOP_TECHNICAL_SHEET_DECIDED");
        if (!approve && !text(reason)) throw new WorkshopError("Préciser la correction demandée.", "WORKSHOP_TECHNICAL_SHEET_REASON");
        Object.assign(sheet, { status: approve ? "valide" : "refuse", decidedBy: by, decidedAt: at, reason: text(reason) });
        order.steps.etude_technique = { ...order.steps.etude_technique, status: approve ? "terminee" : "en_cours", doneDate: approve ? at.slice(0, 10) : null };
        order.journal.push({ at, by, text: `Fiche technique v${sheet.version} ${approve ? "validée" : `refusée : ${text(reason)}`}.` });
        return sheet;
      });
    },

    async prepareFabrication(number, { by = "dessinateur_methodes" } = {}) {
      return mutate(number, async (order, at) => {
        const sheet = order.technicalSheets?.at(-1);
        if (sheet?.status !== "valide") throw new WorkshopError("Fournir et valider la fiche technique globale avant le dossier de fabrication.", "WORKSHOP_TECHNICAL_SHEET_NOT_VALIDATED");
        const dossiers = order.fabricationDossiers ??= [];
        if (dossiers.at(-1)?.technicalSheetId === sheet.id) return dossiers.at(-1);
        const version = dossiers.length + 1;
        let built;
        try { built = fabricationArtifacts(number, version, sheet); } catch (error) { throw new WorkshopError(error.message, "WORKSHOP_NESTING_INVALID"); }
        const files = await keepArtifacts(number, "FAB", version, built.files, at);
        const dossier = { id: randomUUID(), version, technicalSheetId: sheet.id, technicalSheetVersion: sheet.version, operations: built.operations, files, by, createdAt: at };
        dossiers.push(dossier);
        order.journal.push({ at, by, text: `Dossier de fabrication v${version} rattaché à la fiche technique v${sheet.version} : ${built.operations.length} fiches d'opération.` });
        return dossier;
      });
    },

    async readManufacturingFile(number, id) {
      const order = (await load())[String(number)];
      const file = [...(order?.technicalSheets ?? []), ...(order?.fabricationDossiers ?? [])].flatMap((item) => item.files).find((item) => item.id === id);
      const bytes = file ? await manufacturingFiles.read(file.file) : null;
      return bytes ? { ...file, bytes } : null;
    },

    async addFabricationFiles(number, dossierId, artifacts) {
      return mutate(number, async (order, at) => {
        const dossier = order.fabricationDossiers?.at(-1);
        if (!dossier || dossier.id !== dossierId || dossier.technicalSheetId !== order.technicalSheets?.at(-1)?.id) throw new WorkshopError("Le dossier de fabrication a changé : reprendre la version courante.", "WORKSHOP_DOSSIER_REQUIRED");
        const pending = artifacts.filter((a) => !dossier.files.some((f) => f.name.endsWith(`_${a.name}`)));
        if (pending.some((a) => !/^[a-zA-Z0-9_.-]+$/.test(a.name))) throw new WorkshopError("Nom de livrable invalide.", "WORKSHOP_FILE_NAME_INVALID");
        dossier.files.push(...await keepArtifacts(number, "FAB", dossier.version, pending, at));
        return dossier;
      });
    },

    // The link of the order's client: the active one, or a new token. A link
    // switched off is never switched back on: a new one is made instead.
    async openPortal(number, { by = "direction" } = {}) {
      return mutate(number, (order, at) => {
        if (!order.portal?.active) {
          order.portal = { token: randomBytes(24).toString("base64url"), active: true, createdAt: at, createdBy: by };
          order.journal.push({ at, by, text: "Lien de suivi client créé." });
        }
        return order.portal.token;
      });
    },

    async closePortal(number, { by = "direction" } = {}) {
      return mutate(number, (order, at) => {
        if (order.portal?.active) {
          order.portal = { ...order.portal, active: false, closedAt: at, closedBy: by };
          order.journal.push({ at, by, text: "Lien de suivi client désactivé." });
        }
      });
    },

    // The order an active link belongs to, or null. Compared in constant time.
    async numberForToken(token) {
      const presented = Buffer.from(String(token ?? ""));
      for (const [number, order] of Object.entries(await load())) {
        const known = Buffer.from(order.portal?.active ? order.portal.token : "");
        if (known.length > 0 && known.length === presented.length && timingSafeEqual(known, presented)) {
          return number;
        }
      }
      return null;
    },

    async addPhoto(number, { bytes, format, caption = "", by = "direction" }) {
      const id = randomUUID();
      const file = `${String(number).replace(/[^0-9A-Za-z_-]/g, "_")}_${id}.${format === "png" ? "png" : "jpg"}`;
      await photoFiles.write(file, bytes);
      return mutate(number, (order, at) => {
        order.photos = [...(order.photos ?? []), { id, file, format: format === "png" ? "png" : "jpeg", caption: text(caption), publishedAt: at, by }];
        order.journal.push({ at, by, text: `Photo publiée pour le client${text(caption) ? ` : ${text(caption)}` : ""}.` });
        return id;
      });
    },

    async removePhoto(number, id, { by = "direction" } = {}) {
      const removed = await mutate(number, (order, at) => {
        const photo = (order.photos ?? []).find((entry) => entry.id === id);
        if (photo) {
          order.photos = order.photos.filter((entry) => entry !== photo);
          order.journal.push({ at, by, text: `Photo retirée du suivi client${photo.caption ? ` : ${photo.caption}` : ""}.` });
        }
        return photo ?? null;
      });
      if (removed) {
        await photoFiles.remove(removed.file);
      }
      return Boolean(removed);
    },

    async readPhoto(number, id) {
      const photo = ((await load())[String(number)]?.photos ?? []).find((entry) => entry.id === id);
      const bytes = photo ? await photoFiles.read(photo.file) : null;
      return bytes ? { bytes, format: photo.format } : null;
    },

    // A delivery note the client signed on their link: the drawn signature
    // and the note exactly as it was signed are kept, one file each. A note is
    // signed once.
    async addSignature(number, { type, documentNumber, name, png, pdf, ip = "", userAgent = "", reserves = "" }) {
      return mutate(number, async (order, at) => {
        if ((order.signatures ?? []).some((entry) => entry.type === type && entry.number === documentNumber)) {
          throw new WorkshopError("Ce bon de livraison est déjà signé.", "WORKSHOP_ALREADY_SIGNED");
        }
        const id = randomUUID();
        const file = `${String(number).replace(/[^0-9A-Za-z_-]/g, "_")}_${id}`;
        await signatureFiles.write(`${file}.png`, png);
        await signatureFiles.write(`${file}.pdf`, pdf);
        const entry = { id, type, number: documentNumber, name, signedAt: at, file, ip, userAgent: text(userAgent).slice(0, 200), reserves };
        order.signatures = [...(order.signatures ?? []), entry];
        order.journal.push({ at, by: "client", text: `Bon de livraison n° ${documentNumber} signé en ligne par ${name}${reserves ? ", avec réserves" : ""}.` });
        if (reserves) {
          pushReserve(order, at, { deliveryNote: documentNumber, said: reserves, source: "client", by: name });
        }
        return entry;
      });
    },

    // A réserve written at the delivery by the team, for the client's words
    // given another way (on the paper note, by phone). It stays open until
    // the team lifts it, saying what was done.
    async addReserve(number, { deliveryNote = "", said, by = "direction" }) {
      return mutate(number, async (order, at) => pushReserve(order, at, { deliveryNote, said, source: "equipe", by }));
    },

    async liftReserve(number, reserveNumber, { note, by = "direction" }) {
      const said = reserveText(note, 500);
      if (said.length < 3) {
        throw new WorkshopError("Dites ce qui a été fait pour lever la réserve.", "WORKSHOP_RESERVE_NOTE_MISSING");
      }
      return mutate(number, async (order, at) => {
        const reserve = (order.reserves ?? []).find((entry) => String(entry.number) === String(reserveNumber).trim());
        if (!reserve) {
          throw new WorkshopError(`Réserve n° ${reserveNumber} introuvable sur ce bon de commande.`, "WORKSHOP_RESERVE_NOT_FOUND");
        }
        if (reserve.status === "levee") {
          throw new WorkshopError(`La réserve n° ${reserve.number} est déjà levée.`, "WORKSHOP_RESERVE_LIFTED");
        }
        Object.assign(reserve, { status: "levee", liftedAt: at, liftedBy: by, liftNote: said });
        order.journal.push({ at, by, text: `Réserve n° ${reserve.number} levée : ${said}` });
        return { ...reserve };
      });
    },

    // A quality control, as read against the grid (quality-control.js): kept
    // with the grid's labels of the day, so a later grid never rewrites it.
    async addQualityControl(number, { controller, results, verdict, by = "direction" }) {
      return mutate(number, async (order, at) => {
        order.qualityControls ??= [];
        const control = { number: order.qualityControls.length + 1, at, by, controller, results: structuredClone(results), verdict };
        order.qualityControls.push(control);
        const failed = results.filter((entry) => entry.result === "non_conforme");
        order.journal.push({ at, by, text: `Contrôle qualité n° ${control.number} par ${controller} : ${verdict === "conforme" ? `conforme (${results.length} points)` : `non conforme — ${failed.map((entry) => `${entry.label} : ${entry.note}`).join(" ; ")}`}.` });
        return structuredClone(control);
      });
    },

    // Time spent on a step of the order: who, how long, which day. A line is
    // never rewritten; a wrong one is withdrawn, saying why, and stays in
    // the journal.
    async addTime(number, { step, who, hours, day = "", note = "", by = "direction" }) {
      const entry = readTimeEntry({ step, who, hours, day, note }, clock().toISOString().slice(0, 10));
      return mutate(number, (order, at) => {
        order.timeEntries ??= [];
        const line = { id: randomUUID(), ...entry, by, at, removed: false };
        order.timeEntries.push(line);
        order.journal.push({ at, by, text: `Temps noté : ${hoursText(line.hours)} de ${line.who} en ${stepLabel(line.step)} le ${frenchDay(line.day)}${line.note ? ` (${line.note})` : ""}.` });
        return { ...line };
      });
    },

    async removeTime(number, id, { reason = "", by = "direction" } = {}) {
      if (text(reason).length < 3) {
        throw new WorkshopError("Dire pourquoi ce temps est retiré (erreur de saisie, mauvaise commande…).", "WORKSHOP_TIME_REASON_MISSING");
      }
      return mutate(number, (order, at) => {
        const line = (order.timeEntries ?? []).find((entry) => entry.id === id);
        if (!line) {
          throw new WorkshopError("Temps introuvable sur ce bon de commande.", "WORKSHOP_TIME_NOT_FOUND");
        }
        if (line.removed) {
          throw new WorkshopError("Ce temps est déjà retiré.", "WORKSHOP_TIME_REMOVED");
        }
        Object.assign(line, { removed: true, removedAt: at, removedBy: by, removedReason: text(reason) });
        order.journal.push({ at, by, text: `Temps retiré : ${hoursText(line.hours)} de ${line.who} en ${stepLabel(line.step)} le ${frenchDay(line.day)} — ${text(reason)}.` });
        return { ...line };
      });
    },

    async readSignature(number, id) {
      const entry = ((await load())[String(number)]?.signatures ?? []).find((candidate) => candidate.id === id);
      if (!entry) {
        return null;
      }
      const [png, pdf] = await Promise.all([signatureFiles.read(`${entry.file}.png`), signatureFiles.read(`${entry.file}.pdf`)]);
      return png && pdf ? { entry, png, pdf } : null;
    },

    // Who answers for the order. Only the roles given change; an empty name
    // removes one.
    // The direction's word: this order starts though nothing was received.
    async allowWithoutDeposit(number, { reason, by = "direction" } = {}) {
      if (!text(reason)) {
        throw new WorkshopError("Dire pourquoi cette commande démarre sans acompte.", "WORKSHOP_DEPOSIT_REASON_MISSING");
      }
      return mutate(number, (order, at) => {
        order.depositWaiver = { at, by, reason: text(reason) };
        order.journal.push({ at, by, text: `Lancement sans acompte autorisé par la direction : ${text(reason)}` });
        return order.depositWaiver;
      });
    },

    async setTeam(number, roles = {}, { by = "direction" } = {}) {
      const next = {};
      for (const role of ORDER_ROLES) {
        if (typeof roles[role.id] !== "string") {
          continue;
        }
        let value = text(roles[role.id]);
        if (PHONE_ROLES.includes(role.id) && value) {
          value = normalizeWhatsAppNumber(value);
          if (value === null) {
            throw new WorkshopError(`Numéro illisible (${role.label.toLowerCase()}) : écrire par exemple 06 12 34 56 78 ou +212 6 12 34 56 78.`, "WORKSHOP_PHONE_INVALID");
          }
        }
        next[role.id] = value;
      }
      return mutate(number, (order, at) => {
        const team = { ...order.team };
        const changes = [];
        for (const role of ORDER_ROLES) {
          if (!(role.id in next) || next[role.id] === (team[role.id] ?? "")) {
            continue;
          }
          if (next[role.id]) {
            team[role.id] = next[role.id];
            changes.push(`${role.label.toLowerCase()} : ${next[role.id]}`);
          } else {
            delete team[role.id];
            changes.push(`${role.label.toLowerCase()} retiré(e)`);
          }
        }
        if (changes.length === 0) {
          return false;
        }
        order.team = team;
        order.journal.push({ at, by, text: `Équipe de la commande : ${changes.join(" ; ")}.` });
        return true;
      });
    },

    // A machine file from the draughtsman, once the technical sheet is done.
    // It waits for the direction's validation; the drawing step is under way
    // until then.
    async addCncFile(number, { bytes, name, format, note = "", by = "direction", designHash = null, technicalSheetId = null, dossierId = null, simulation = null, sourceDxfIds = [], expectedGcodeNames = [], camHash = null }) {
      return mutate(number, async (order, at) => {
        if (order.steps.etude_technique?.status !== "terminee") {
          throw new WorkshopError("La fiche technique vient d'abord : terminez l'étude technique avant de déposer le dessin CNC.", "WORKSHOP_STUDY_NOT_DONE");
        }
        const sheet = order.technicalSheets?.at(-1);
        if (sheet && (sheet.status !== "valide" || sheet.id !== technicalSheetId)) throw new WorkshopError("La fiche technique courante doit être validée et rattachée au fichier CNC.", "WORKSHOP_TECHNICAL_SHEET_NOT_VALIDATED");
        const dossier = order.fabricationDossiers?.at(-1);
        if (sheet && (!dossier || dossier.id !== dossierId || dossier.technicalSheetId !== sheet.id)) throw new WorkshopError("Préparer le dossier de fabrication courant avant les DXF.", "WORKSHOP_DOSSIER_REQUIRED");
        if (format === "gcode") {
          const dxfs = (order.cnc ?? []).filter((f) => f.format === "dxf" && !f.obsolete && (!sheet || f.technicalSheetId === sheet.id));
          if (!dxfs.length || dxfs.some((f) => f.status !== "valide") || (designHash && dxfs.some((f) => f.designHash !== designHash))) throw new WorkshopError("Tous les DXF de la version courante doivent être validés avant le G-code.", "WORKSHOP_DXF_NOT_VALIDATED");
          if (sheet && (!sourceDxfIds.length || dxfs.some((f) => !sourceDxfIds.includes(f.id)))) throw new WorkshopError("Le G-code doit référencer tous ses DXF validés.", "WORKSHOP_DXF_NOT_VALIDATED");
          if (camHash) for (const entry of order.cnc ?? []) if (entry.format === "gcode" && entry.camHash !== camHash) entry.obsolete = true;
        }
        if (format === "dxf") for (const entry of order.cnc ?? []) {
          if (entry.format === "gcode" || (entry.name === name && entry.status === "refuse") || (designHash && entry.designHash && entry.designHash !== designHash)) entry.obsolete = true;
        }
        const id = randomUUID();
        const file = `${String(number).replace(/[^0-9A-Za-z_-]/g, "_")}_${id}.${extensionOf(name)}`;
        await cncFiles.write(file, bytes);
        const version = sheet?.version ?? 1;
        const archiveName = `BC${safeReference(number)}_v${version}_${id}_${name}`;
        const archivePath = `BC${safeReference(number)}/CNC/v${version}/${archiveName}`;
        await manufacturingFiles.write(archivePath, bytes);
        order.cnc = [...(order.cnc ?? []), { id, file, name, format, size: bytes.length, note: text(note), status: "a_valider", depositedAt: at, by, version, archivePath, designHash, technicalSheetId, dossierId, simulation, sourceDxfIds, expectedGcodeNames, camHash, obsolete: false }];
        const drawing = { status: "a_faire", responsible: "", plannedDate: null, startedDate: null, doneDate: null, note: "", ...order.steps.dessin_cnc };
        if (drawing.status !== "en_cours") {
          drawing.status = "en_cours";
          drawing.startedDate ??= at.slice(0, 10);
          drawing.doneDate = null;
        }
        drawing.responsible ||= order.team?.drafter ?? "";
        drawing.updatedAt = at;
        order.steps.dessin_cnc = drawing;
        order.journal.push({ at, by, text: `Dessin CNC : fichier « ${name} » déposé, à valider par ${format === "gcode" ? "le responsable atelier" : "la direction"}${text(note) ? ` (${text(note)})` : ""}.` });
        return id;
      });
    },

    // The direction's word on a machine file. Once every file is decided and
    // one is valid, the drawing is finished; a refused file says why.
    async decideCncFile(number, id, { approve, reason = "", by = "direction", workshopValidation = "" }) {
      if (!approve && !text(reason)) {
        throw new WorkshopError("Un fichier CNC refusé doit dire pourquoi, pour que le dessinateur le corrige.", "WORKSHOP_CNC_REASON_MISSING");
      }
      return mutate(number, (order, at) => {
        const entry = (order.cnc ?? []).find((candidate) => candidate.id === id);
        if (!entry) {
          throw new WorkshopError("Fichier CNC introuvable.", "WORKSHOP_CNC_NOT_FOUND");
        }
        if (entry.status !== "a_valider") {
          throw new WorkshopError(`Ce fichier est déjà ${CNC_FILE_STATUS_LABELS[entry.status]}.`, "WORKSHOP_CNC_ALREADY_DECIDED");
        }
        if (entry.obsolete) throw new WorkshopError("Ce fichier est obsolète : contrôler la version courante.", "WORKSHOP_CNC_OBSOLETE");
        if (approve && entry.format === "gcode" && (!text(workshopValidation) || !entry.simulation?.ok)) throw new WorkshopError("Le G-code exige une simulation sans erreur et la validation explicite du responsable atelier.", "WORKSHOP_CNC_SIMULATION_REQUIRED");
        if (approve && entry.format === "gcode") entry.workshopValidation = { by, at, notes: text(workshopValidation) };
        Object.assign(entry, { status: approve ? "valide" : "refuse", decidedAt: at, decidedBy: by, ...(approve ? {} : { reason: text(reason) }) });
        order.journal.push({ at, by, text: approve ? `Dessin CNC : fichier « ${entry.name} » validé pour la machine.` : `Dessin CNC : fichier « ${entry.name} » refusé : ${text(reason)}.` });
        const files = order.cnc.filter((f) => !f.obsolete);
        if (files.some((candidate) => candidate.status === "valide") && !files.some((candidate) => candidate.status === "a_valider")) {
          const drawing = order.steps.dessin_cnc ?? { status: "a_faire", responsible: "", plannedDate: null, startedDate: null, note: "" };
          if (drawing.status !== "terminee") {
            order.steps.dessin_cnc = { ...drawing, status: "terminee", doneDate: at.slice(0, 10), updatedAt: at };
            order.journal.push({ at, by, text: "Dessin CNC : en cours → terminée." });
          }
        }
        return { ...entry };
      });
    },

    async readCncFile(number, id) {
      const entry = ((await load())[String(number)]?.cnc ?? []).find((candidate) => candidate.id === id);
      const bytes = entry ? await cncFiles.read(entry.file) : null;
      return bytes ? { bytes, name: entry.name, format: entry.format, status: entry.status } : null;
    },

    // One step of one order. Only the fields given change; dates are JJ/MM/AAAA
    // or AAAA-MM-JJ. A finished step without a date is finished today, a blocked
    // one says why.
    async updateStep(number, stepId, { status = "", responsible = "", plannedDate = "", doneDate = "", note = "", by = "direction" } = {}) {
      const step = WORKSHOP_STEPS.find((entry) => entry.id === stepId);
      if (!step && WORKSHOP_STEP_IDS.includes(stepId)) {
        throw new WorkshopError(`« ${workshopStepLabel(stepId)} » n'est plus sur le parcours de votre atelier : la direction l'a retirée.`, "WORKSHOP_STEP_SET_ASIDE");
      }
      if (!step) {
        throw new WorkshopError(`Étape inconnue : ${stepId}. Étapes : ${WORKSHOP_STEP_IDS.join(", ")}.`, "WORKSHOP_STEP_UNKNOWN");
      }
      if (status && !WORKSHOP_STATUSES.includes(status)) {
        throw new WorkshopError(`Statut inconnu : ${status}. Statuts : ${WORKSHOP_STATUSES.join(", ")}.`, "WORKSHOP_STATUS_UNKNOWN");
      }
      if (status === "bloquee" && !text(note)) {
        throw new WorkshopError("Une étape bloquée doit dire ce qui la bloque (note).", "WORKSHOP_BLOCK_REASON_MISSING");
      }
      const planned = plannedDate ? isoDay(plannedDate) : null;
      const done = doneDate ? isoDay(doneDate) : null;
      if ((plannedDate && !planned) || (doneDate && !done)) {
        throw new WorkshopError("Date illisible : écrire JJ/MM/AAAA.", "WORKSHOP_DATE_INVALID");
      }

      return exclusive(async () => {
        const orders = await load();
        const key = String(number);
        const order = orders[key] ?? { steps: {}, journal: [] };
        if (!routeOf(order).some((entry) => entry.id === stepId)) {
          throw new WorkshopError(`« ${step.label} » n'est pas sur le parcours de cette commande : aucune opération à commande numérique n'y est prévue.`, "WORKSHOP_STEP_NOT_ON_ROUTE");
        }
        const current = { status: "a_faire", responsible: "", plannedDate: null, startedDate: null, doneDate: null, note: "", ...order.steps[stepId] };
        refuseWithoutValidatedFile(order, stepId, current.status, status);
        const at = clock().toISOString();
        const today = at.slice(0, 10);
        const changes = [];
        const previousStatus = current.status;
        if (status && status !== current.status) {
          changes.push(`${WORKSHOP_STATUS_LABELS[current.status]} → ${WORKSHOP_STATUS_LABELS[status]}`);
          // What blocked the step no longer describes it once it moves on.
          if (current.status === "bloquee" && !text(note)) {
            current.note = "";
          }
          current.status = status;
          if (status === "en_cours" && !current.startedDate) {
            current.startedDate = today;
          }
          if (status === "terminee") {
            current.doneDate = done ?? today;
          } else {
            current.doneDate = null;
          }
        } else if (done && current.status === "terminee" && done !== current.doneDate) {
          current.doneDate = done;
          changes.push(`terminée le ${frenchDay(done)}`);
        }
        if (text(responsible) && text(responsible) !== current.responsible) {
          current.responsible = text(responsible);
          changes.push(`responsable : ${current.responsible}`);
        }
        if (planned && planned !== current.plannedDate) {
          current.plannedDate = planned;
          changes.push(`prévue le ${frenchDay(planned)}`);
        }
        if (text(note) && text(note) !== current.note) {
          current.note = text(note);
          changes.push(`note : ${current.note}`);
        }
        if (changes.length === 0) {
          return { order, changed: false };
        }
        current.updatedAt = at;
        order.steps[stepId] = current;
        order.journal.push({ at, by, text: `${step.label} : ${changes.join(" ; ")}.` });
        orders[key] = order;
        await save(orders);
        // What moved, for whoever follows the steps (the automations).
        return { order, changed: true, statusChange: previousStatus !== current.status ? { step: stepId, from: previousStatus, to: current.status, note: current.note } : null };
      });
    }
  });
}

// The workshop of the cockpit: the issued purchase orders, read from the
// document service, and what happened to them, read from the store. A step is
// only moved for an order that was actually issued.
// depositRequired() says whether the company starts no order before a first
// payment; cashEntries() gives the lines of the cash book. Without them
// nothing is refused.
export function createWorkshop({ store, documentService, clock = () => new Date(), publicBaseUrl = "", depositRequired = () => false, cashEntries = null }) {
  const book = async () => buildWorkshopBook(await documentService.listIssued(), await store.all(), clock());
  const order = async (number) => (await book()).find((entry) => entry.number === String(number).trim()) ?? null;
  const issuedOrder = async (number) => {
    const found = await order(number);
    if (!found) {
      throw new WorkshopError(`Aucun bon de commande n° ${number} n'a été généré par le cockpit.`, "WORKSHOP_ORDER_NOT_FOUND");
    }
    return found;
  };
  // A link that does not exist and a link switched off get the same answer, so
  // nothing can be learnt by trying links.
  const clientOrder = async (token) => {
    const number = await store.numberForToken(token);
    return number ? order(number) : null;
  };

  async function clientView(token) {
    const current = await clientOrder(token);
    if (!current) {
      return null;
    }
    const issued = await documentService.listIssued();
    const dossier = dossierOf(issued, { type: HKIDS_DOCUMENT_TYPES.PURCHASE_ORDER, number: current.number });
    const delivery = current.steps.at(-1);
    const record = (await store.all())[current.number];
    return Object.freeze({
      company: Object.freeze({ name: HKIDS_FIXED_IDENTITY.companyName, phone: HKIDS_FIXED_IDENTITY.phone, email: HKIDS_FIXED_IDENTITY.email, privacy: HKIDS_FIXED_IDENTITY.privacyMention }),
      order: Object.freeze({ number: current.number, date: current.date, object: current.object, client: current.client }),
      progress: current.progress,
      finished: current.finished,
      // A blocked step is a step under way for the client: why it is blocked
      // stays inside the company.
      steps: Object.freeze(current.steps.map((step) => Object.freeze({
        label: step.label,
        state: step.status === "terminee" ? "terminee" : step.status === "a_faire" ? "a_venir" : "en_cours",
        doneDate: step.status === "terminee" ? step.doneDate : null
      }))),
      plannedDelivery: delivery.status === "terminee" ? null : delivery.plannedDate,
      schedule: await paymentSchedule(current.number),
      photos: Object.freeze((record?.photos ?? []).map((photo) => Object.freeze({ id: photo.id, caption: photo.caption, publishedAt: photo.publishedAt }))),
      // A delivery note says whether the client signed it, and by which name.
      documents: Object.freeze(clientDocuments(dossier, current.number).map((entry) => {
        if (entry.type !== HKIDS_DOCUMENT_TYPES.DELIVERY_NOTE) {
          return entry;
        }
        const signed = (record?.signatures ?? []).find((candidate) => candidate.number === entry.number);
        return Object.freeze({ ...entry, signature: signed ? Object.freeze({ name: signed.name, signedAt: signed.signedAt, reserves: signed.reserves ?? "" }) : null });
      })),
      // The réserves of the delivery and whether they were lifted; how the
      // team lifted one stays inside the company.
      reserves: Object.freeze((record?.reserves ?? []).map((reserve) => Object.freeze({ number: reserve.number, deliveryNote: reserve.deliveryNote, text: reserve.text, source: reserve.source, at: reserve.at, status: reserve.status, liftedAt: reserve.liftedAt }))),
      // What the client has paid, from the receipts H-KIDS gave them, and what
      // remains. Only when the amount of the sale is known.
      payments: dossier && dossier.ceiling !== null
        ? Object.freeze({ total: dossier.payable, received: dossier.received, remaining: dossier.remainingToPay })
        : null
    });
  }

  // The instalments printed on the order, when its content was kept.
  async function paymentSchedule(number) {
    const issued = await documentService.readIssued(HKIDS_DOCUMENT_TYPES.PURCHASE_ORDER, number);
    if (issued?.source !== "content") {
      return Object.freeze([]);
    }
    try {
      const prepared = validateAndPrepareDocument(issued.input);
      return Object.freeze((prepared.payment?.instalments ?? []).map((part) => Object.freeze({ percent: part.percent, due: part.due, amount: part.amount })));
    } catch {
      return Object.freeze([]);
    }
  }

  // The signed delivery note: the note as it was signed, then the page of the
  // signature.
  async function signedPdf(current, signatureId) {
    const kept = await store.readSignature(current.number, signatureId);
    if (!kept) {
      return null;
    }
    const bytes = await renderSignedPdf({
      pdfBytes: kept.pdf,
      signaturePng: kept.png,
      name: kept.entry.name,
      signedAt: kept.entry.signedAt,
      reserves: kept.entry.reserves ?? "",
      documentLabel: `Bon de livraison n° ${kept.entry.number}`,
      orderNumber: current.number,
      client: current.client,
      ip: kept.entry.ip
    });
    return { name: `bon-de-livraison-${kept.entry.number}-signe.pdf`, bytes };
  }

  return Object.freeze({
    book,
    order,
    async saveTechnicalSheet(number, data, options) {
      await issuedOrder(number);
      return store.saveTechnicalSheet(String(number).trim(), data, options);
    },
    async decideTechnicalSheet(number, id, fields) {
      await issuedOrder(number);
      return store.decideTechnicalSheet(String(number).trim(), id, fields);
    },
    async prepareFabrication(number, fields) {
      await issuedOrder(number);
      return store.prepareFabrication(String(number).trim(), fields);
    },
    async readManufacturingFile(number, id) {
      await issuedOrder(number);
      return store.readManufacturingFile(String(number).trim(), id);
    },
    async addFabricationFiles(number, dossierId, files) {
      await issuedOrder(number);
      return store.addFabricationFiles(String(number).trim(), dossierId, files);
    },
    async advance(number, stepId, fields) {
      const found = await issuedOrder(number);
      // An order nothing was received for does not start (CDC, « blocage
      // d'une commande sans acompte »), unless the direction said so. An
      // order already started is left alone.
      if (["en_cours", "terminee"].includes(fields?.status) && found.status === "à lancer" && !found.depositWaiver && cashEntries && depositRequired()
        && paidOn(found, await cashEntries()) <= 0) {
        throw new WorkshopError(`Aucun acompte n'est enregistré pour le BC n° ${found.number} (${found.client}) : la commande ne démarre pas. Enregistrer l'acompte reçu (reçu de paiement ou ligne de caisse sur ce BC), ou la direction autorise le lancement sans acompte depuis le cockpit (vue Atelier).`, "WORKSHOP_DEPOSIT_MISSING");
      }
      const { changed } = await store.updateStep(String(number).trim(), stepId, fields);
      return { changed, order: await order(number) };
    },

    // The address of the client's link: absolute when the site's address is
    // known (PUBLIC_BASE_URL), a path otherwise.
    async openPortal(number, { by = "direction" } = {}) {
      await issuedOrder(number);
      return portalLink(await store.openPortal(String(number).trim(), { by }), publicBaseUrl);
    },

    async closePortal(number, { by = "direction" } = {}) {
      await issuedOrder(number);
      await store.closePortal(String(number).trim(), { by });
      return order(number);
    },

    async publishPhoto(number, dataUrl, { caption = "", by = "direction" } = {}) {
      await issuedOrder(number);
      const { image, error } = parseReferenceImage(dataUrl);
      if (!image) {
        throw new WorkshopError(error === "REFERENCE_IMAGE_TOO_LARGE" ? "La photo dépasse 3 Mo." : "La photo n'a pas pu être lue (JPEG ou PNG attendu).", "WORKSHOP_PHOTO_INVALID");
      }
      return store.addPhoto(String(number).trim(), { bytes: image.bytes, format: image.format, caption, by });
    },

    async removePhoto(number, id, { by = "direction" } = {}) {
      await issuedOrder(number);
      return store.removePhoto(String(number).trim(), id, { by });
    },

    async allowWithoutDeposit(number, { reason = "", by = "direction" } = {}) {
      await issuedOrder(number);
      await store.allowWithoutDeposit(String(number).trim(), { reason, by });
      return order(number);
    },

    async setTeam(number, roles, { by = "direction" } = {}) {
      await issuedOrder(number);
      const changed = await store.setTeam(String(number).trim(), roles, { by });
      return { changed, order: await order(number) };
    },

    // content: the file as base64 (or bytes), name: its name with extension.
    async depositCncFile(number, { content, name, note = "", by = "direction", ...metadata }) {
      await issuedOrder(number);
      const upload = readCncUpload(content, name);
      return store.addCncFile(String(number).trim(), { ...upload, note, by, ...metadata });
    },

    async decideCncFile(number, id, { approve, reason = "", by = "direction", workshopValidation = "" }) {
      await issuedOrder(number);
      return store.decideCncFile(String(number).trim(), id, { approve, reason, by, workshopValidation });
    },

    async readCncFile(number, id) {
      await issuedOrder(number);
      return store.readCncFile(String(number).trim(), id);
    },

    clientView,

    async clientPhoto(token, id) {
      const current = await clientOrder(token);
      return current ? store.readPhoto(current.number, id) : null;
    },

    // The client signs a delivery note of their own sale: their name and the
    // signature drawn on the page, as a PNG data URL.
    async signDeliveryNote(token, number, { name, signature, reserves = "", ip = "", userAgent = "" } = {}) {
      const view = await clientView(token);
      const listed = view?.documents.find((entry) => entry.type === HKIDS_DOCUMENT_TYPES.DELIVERY_NOTE && entry.number === String(number).trim());
      if (!listed) {
        throw new WorkshopError("Ce bon de livraison n'existe pas pour cette commande.", "WORKSHOP_DOCUMENT_NOT_FOUND");
      }
      const signer = text(name).replace(/\s+/g, " ");
      if (signer.length < 3 || signer.length > 80) {
        throw new WorkshopError("Écrivez votre nom et votre prénom.", "WORKSHOP_SIGNER_INVALID");
      }
      const png = readSignatureImage(signature);
      if (typeof reserves === "string" && reserves.trim().length > MAX_RESERVE_LENGTH) {
        throw new WorkshopError(`Les réserves tiennent en ${MAX_RESERVE_LENGTH} caractères.`, "WORKSHOP_RESERVE_TOO_LONG");
      }
      const written = reserveText(reserves);
      if (typeof reserves === "string" && reserves.trim() !== "" && written.length < 3) {
        throw new WorkshopError("Écrivez la réserve : ce qui manque, ce qui est abîmé ou ce qui ne va pas.", "WORKSHOP_RESERVE_INVALID");
      }
      const issued = await documentService.readIssuedPdf(HKIDS_DOCUMENT_TYPES.DELIVERY_NOTE, listed.number);
      if (!issued) {
        throw new WorkshopError("Ce bon de livraison n'existe pas pour cette commande.", "WORKSHOP_DOCUMENT_NOT_FOUND");
      }
      const entry = await store.addSignature(view.order.number, { type: HKIDS_DOCUMENT_TYPES.DELIVERY_NOTE, documentNumber: listed.number, name: signer, png, pdf: issued.bytes, ip: text(ip).slice(0, 64), userAgent, reserves: written });
      return Object.freeze({ order: await order(view.order.number), signature: Object.freeze({ id: entry.id, number: entry.number, name: entry.name, signedAt: entry.signedAt, reserves: entry.reserves }) });
    },

    // The signed delivery note, for the client who signed it and for the cockpit.
    async clientSignedDocument(token, number) {
      const current = await clientOrder(token);
      const entry = current?.signatures.find((candidate) => candidate.number === String(number).trim());
      return entry ? signedPdf(current, entry.id) : null;
    },

    async signedDocument(number, id) {
      return signedPdf(await issuedOrder(number), id);
    },

    // A réserve of the order's delivery, noted by the team: on one of its
    // delivery notes, or the only one when there is one.
    async addReserve(number, { deliveryNote = "", text: said, by = "direction" } = {}) {
      const current = await issuedOrder(number);
      const note = text(deliveryNote);
      if (note && !current.deliveryNotes.includes(note)) {
        throw new WorkshopError(`Le bon de livraison n° ${note} n'est pas celui de ce bon de commande${current.deliveryNotes.length ? ` (bons de livraison : ${current.deliveryNotes.join(", ")})` : ""}.`, "WORKSHOP_RESERVE_NOTE_UNKNOWN");
      }
      const reserve = await store.addReserve(current.number, { deliveryNote: note || (current.deliveryNotes.length === 1 ? current.deliveryNotes[0] : ""), said, by });
      return Object.freeze({ reserve, order: await order(current.number) });
    },

    async liftReserve(number, reserveNumber, { note, by = "direction" } = {}) {
      const current = await issuedOrder(number);
      const reserve = await store.liftReserve(current.number, reserveNumber, { note, by });
      return Object.freeze({ reserve, order: await order(current.number) });
    },

    async addTime(number, fields) {
      const current = await issuedOrder(number);
      const line = await store.addTime(current.number, fields);
      return Object.freeze({ line, order: await order(current.number) });
    },

    async removeTime(number, id, fields) {
      const current = await issuedOrder(number);
      const line = await store.removeTime(current.number, id, fields);
      return Object.freeze({ line, order: await order(current.number) });
    },

    // A quality control of the order, against the grid of the day: every
    // point answered, and who checked. Conforme finishes the step, non
    // conforme blocks it with what is wrong; both through updateStep, so the
    // rules that wait for the step start.
    async controlQuality(number, { points, answers, controller, by = "direction" } = {}) {
      const current = await issuedOrder(number);
      let read;
      try {
        read = readQualityResults(points, answers, controller);
      } catch (error) {
        throw error instanceof QualityError ? new WorkshopError(error.message, error.code) : error;
      }
      const control = await store.addQualityControl(current.number, { ...read, by });
      const step = current.steps.find((entry) => entry.id === "controle_qualite");
      if (control.verdict === "conforme") {
        if (step?.status !== "terminee") {
          await store.updateStep(current.number, "controle_qualite", { status: "terminee", by });
        }
      } else {
        await store.updateStep(current.number, "controle_qualite", { status: "bloquee", note: `Contrôle n° ${control.number} non conforme : ${failedPoints(control)}`, by });
      }
      return Object.freeze({ control, order: await order(current.number) });
    },

    // A document of the client's sale, and no other: what the view lists is
    // all the link opens.
    async clientDocument(token, type, number) {
      const view = await clientView(token);
      const listed = view?.documents.find((entry) => entry.type === type && entry.number === String(number));
      return listed ? documentService.readIssuedPdf(type, listed.number) : null;
    }
  });
}

// Time spent at the workshop: a line is one person, one step, one day.
export const MAX_HOURS_PER_LINE = 16;
const stepLabel = (id) => workshopStepLabel(id);

// « 1,5 », « 1h30 », « 2 h », « 45 min », or a number: hours, to the minute.
export function readHours(value) {
  if (typeof value === "number") {
    return Number.isFinite(value) ? Math.round(value * 60) / 60 : null;
  }
  const said = text(value).toLowerCase().replace(/\s+/g, "");
  let match = said.match(/^(\d+)h(\d{1,2})?(min)?$/);
  if (match) {
    return Number(match[1]) + (match[2] ? Number(match[2]) / 60 : 0);
  }
  match = said.match(/^(\d+)(min|mn)$/);
  if (match) {
    return Math.round((Number(match[1]) / 60) * 60) / 60;
  }
  match = said.match(/^(\d+(?:[.,]\d+)?)(h|heures?)?$/);
  return match ? Math.round(Number(match[1].replace(",", ".")) * 60) / 60 : null;
}

export function hoursText(hours) {
  const whole = Math.floor(hours);
  const minutes = Math.round((hours - whole) * 60);
  return minutes === 0 ? `${whole} h` : whole === 0 ? `${minutes} min` : `${whole} h ${String(minutes).padStart(2, "0")}`;
}

function readTimeEntry({ step, who, hours, day, note }, today) {
  if (!WORKSHOP_STEP_IDS.includes(step)) {
    throw new WorkshopError(`Étape inconnue : ${step}. Étapes : ${WORKSHOP_STEP_IDS.join(", ")}.`, "WORKSHOP_STEP_UNKNOWN");
  }
  const person = text(who).replace(/\s+/g, " ");
  if (person.length < 2 || person.length > 80) {
    throw new WorkshopError("Dire qui a travaillé (prénom).", "WORKSHOP_TIME_WHO_MISSING");
  }
  const spent = readHours(hours);
  if (spent === null || spent <= 0 || spent > MAX_HOURS_PER_LINE) {
    throw new WorkshopError(`Durée illisible : de 1 min à ${MAX_HOURS_PER_LINE} h pour une personne et un jour (« 2,5 », « 2h30 », « 45 min »).`, "WORKSHOP_TIME_HOURS_INVALID");
  }
  const when = text(day) ? isoDay(day) : today;
  if (!when) {
    throw new WorkshopError("Date illisible : écrire JJ/MM/AAAA.", "WORKSHOP_DATE_INVALID");
  }
  if (when > today) {
    throw new WorkshopError("Un temps se note une fois passé : pas de date à venir.", "WORKSHOP_TIME_FUTURE");
  }
  return { step, who: person, hours: spent, day: when, note: text(note).slice(0, 300) };
}

// The time of an order, the lines withdrawn left out: by step of the route,
// by person, and in all.
function timeOf(record) {
  const lines = (record.timeEntries ?? []).filter((entry) => !entry.removed);
  const sum = (entries) => Math.round(entries.reduce((total, entry) => total + entry.hours, 0) * 100) / 100;
  const people = [...new Set(lines.map((entry) => entry.who))];
  return Object.freeze({
    total: sum(lines),
    byStep: Object.freeze(WORKSHOP_STEPS.map((step) => ({ id: step.id, label: step.label, hours: sum(lines.filter((entry) => entry.step === step.id)) })).filter((entry) => entry.hours > 0)),
    byPerson: Object.freeze(people.map((who) => ({ who, hours: sum(lines.filter((entry) => entry.who === who)) })).sort((a, b) => b.hours - a.hours)),
    entries: Object.freeze([...lines].sort((a, b) => (b.day === a.day ? b.at.localeCompare(a.at) : b.day.localeCompare(a.day))).map((entry) => Object.freeze({ id: entry.id, step: entry.step, stepLabel: stepLabel(entry.step), who: entry.who, hours: entry.hours, day: entry.day, note: entry.note, by: entry.by, at: entry.at })))
  });
}

// A réserve of the delivery, numbered within its order.
export const MAX_RESERVE_LENGTH = 1000;

export function reserveText(value, max = MAX_RESERVE_LENGTH) {
  return (typeof value === "string" ? value : "").replace(/\r\n?/g, "\n").split("\n").map((line) => line.replace(/[ \t]+/g, " ").trim()).filter(Boolean).join("\n").slice(0, max);
}

function pushReserve(order, at, { deliveryNote, said, source, by }) {
  const written = reserveText(said);
  if (written.length < 3) {
    throw new WorkshopError("Écrivez la réserve : ce qui manque, ce qui est abîmé ou ce qui ne va pas.", "WORKSHOP_RESERVE_INVALID");
  }
  order.reserves ??= [];
  const reserve = { number: order.reserves.reduce((max, entry) => Math.max(max, entry.number), 0) + 1, deliveryNote: text(deliveryNote), text: written, source, by, at, status: "ouverte", liftedAt: null, liftedBy: null, liftNote: "" };
  order.reserves.push(reserve);
  order.journal.push({ at, by: source === "client" ? "client" : by, text: `Réserve n° ${reserve.number}${reserve.deliveryNote ? ` (bon de livraison n° ${reserve.deliveryNote})` : ""} notée ${source === "client" ? "par le client à la signature" : "par l'équipe"} : ${written}` });
  return { ...reserve };
}

export function portalLink(token, publicBaseUrl = "") {
  const path = `/suivi/${token}`;
  const base = text(publicBaseUrl).replace(/\/+$/, "");
  return Object.freeze({ path, url: base ? `${base}${path}` : null });
}

const CLIENT_DOCUMENT_LABELS = Object.freeze({
  [HKIDS_DOCUMENT_TYPES.QUOTE]: "Devis",
  [HKIDS_DOCUMENT_TYPES.PURCHASE_ORDER]: "Bon de commande",
  [HKIDS_DOCUMENT_TYPES.DELIVERY_NOTE]: "Bon de livraison",
  [HKIDS_DOCUMENT_TYPES.INVOICE]: "Facture",
  [HKIDS_DOCUMENT_TYPES.CREDIT_NOTE]: "Avoir",
  [HKIDS_DOCUMENT_TYPES.PAYMENT_RECEIPT]: "Reçu de paiement"
});

// The documents of the client's own sale: its quote, this order, its delivery
// notes, its invoices, its credit notes and its receipts, once each.
function clientDocuments(dossier, orderNumber) {
  const entries = [
    ...(dossier?.quote ? [dossier.quote] : []),
    { type: HKIDS_DOCUMENT_TYPES.PURCHASE_ORDER, number: orderNumber },
    ...(dossier?.deliveryNotes ?? []),
    ...(dossier?.invoices ?? []),
    ...(dossier?.creditNotes ?? []),
    ...(dossier?.receipts ?? [])
  ];
  const seen = new Set();
  return entries
    .filter((entry) => {
      const key = `${entry.type}:${entry.number}`;
      return seen.has(key) ? false : seen.add(key);
    })
    .map((entry) => Object.freeze({ type: entry.type, number: String(entry.number), label: `${CLIENT_DOCUMENT_LABELS[entry.type]} n° ${entry.number}` }));
}

// The book as the cockpit and the agents read it: one entry per purchase order
// issued, with its route, its progress, the documents of its sale and its alerts.
export function buildWorkshopBook(issued, records, today = new Date()) {
  const day = today.toISOString().slice(0, 10);
  return latestIssued(issued, HKIDS_DOCUMENT_TYPES.PURCHASE_ORDER)
    .map((order) => workshopOrder(order, records[order.number], issued, day))
    .sort((a, b) => (a.finished === b.finished ? Number(b.number) - Number(a.number) : a.finished ? 1 : -1));
}

function workshopOrder(order, record = { steps: {}, journal: [] }, issued, day) {
  const steps = routeOf(record).map((step) => {
    const state = { status: "a_faire", responsible: "", plannedDate: null, startedDate: null, doneDate: null, note: "", ...record.steps?.[step.id] };
    return Object.freeze({
      id: step.id,
      label: step.label,
      detail: step.detail,
      ...state,
      late: Boolean(state.plannedDate && state.status !== "terminee" && state.plannedDate < day)
    });
  });
  const done = steps.filter((step) => step.status === "terminee").length;
  const current = steps.find((step) => step.status !== "terminee") ?? null;
  const dossier = dossierOf(issued, { type: HKIDS_DOCUMENT_TYPES.PURCHASE_ORDER, number: order.number });
  const finished = done === steps.length;

  const alerts = [];
  for (const step of steps) {
    if (step.status === "bloquee") {
      alerts.push(`${step.label} bloquée : ${step.note}`);
    }
    if (step.late) {
      alerts.push(`${step.label} prévue le ${frenchDay(step.plannedDate)}, pas terminée`);
    }
  }
  const cnc = (record.cnc ?? []).map((entry) => Object.freeze({
    id: entry.id,
    name: entry.name,
    format: entry.format,
    size: entry.size,
    note: entry.note ?? "",
    status: entry.status,
    depositedAt: entry.depositedAt,
    by: entry.by,
    decidedAt: entry.decidedAt ?? null,
    decidedBy: entry.decidedBy ?? null,
    reason: entry.reason ?? "",
    version: entry.version ?? 1,
    archivePath: entry.archivePath ?? null,
    technicalSheetId: entry.technicalSheetId ?? null,
    dossierId: entry.dossierId ?? null,
    designHash: entry.designHash ?? null,
    sourceDxfIds: entry.sourceDxfIds ?? [],
    simulation: entry.simulation ?? null,
    workshopValidation: entry.workshopValidation ?? null,
    obsolete: entry.obsolete === true
  }));
  for (const entry of cnc.filter((candidate) => !candidate.obsolete && candidate.status === "a_valider")) {
    alerts.push(`Fichier CNC « ${entry.name} » à valider par ${entry.format === "gcode" ? "le responsable atelier" : "la direction"} avant la découpe`);
  }
  // Only an order made from a quote can tell: invoices name their quote, never
  // the order.
  if (finished && dossier?.quoteNumber && dossier.remaining > 0) {
    alerts.push(`Installée, reste à facturer ${dossier.remaining} DH`);
  }
  for (const reserve of (record.reserves ?? []).filter((entry) => entry.status === "ouverte")) {
    alerts.push(`Réserve n° ${reserve.number} à la livraison, à lever : ${reserve.text.replace(/\n/g, " ; ")}`);
  }

  return Object.freeze({
    number: order.number,
    date: order.date,
    client: order.client,
    object: order.object ?? "",
    totalTtc: order.totalTtc,
    quoteNumber: dossier?.quoteNumber ?? null,
    deliveryNotes: (dossier?.deliveryNotes ?? []).map((entry) => entry.number),
    invoices: (dossier?.invoices ?? []).map((entry) => entry.number),
    invoiced: dossier?.invoiced ?? 0,
    remaining: dossier?.remaining ?? null,
    creditNotes: (dossier?.creditNotes ?? []).map((entry) => entry.number),
    receipts: (dossier?.receipts ?? []).map((entry) => entry.number),
    received: dossier?.received ?? 0,
    // What the credit notes take off what the client has to pay.
    creditedOff: dossier?.creditedOff ?? 0,
    // Before tax as the order states it, whatever its rate.
    netHt: order.netHt ?? null,
    remainingToPay: dossier?.remainingToPay ?? null,
    depositWaiver: record.depositWaiver ? Object.freeze({ ...record.depositWaiver }) : null,
    steps: Object.freeze(steps),
    progress: Object.freeze({ done, total: steps.length, percent: Math.round((done / steps.length) * 100) }),
    currentStep: current ? current.label : null,
    status: finished ? "livrée et installée"
      : steps.some((step) => step.status === "bloquee") ? "bloquée"
        : steps.some((step) => step.late) ? "en retard"
          : steps.some((step) => step.status !== "a_faire") ? "en cours"
            : "à lancer",
    finished,
    alerts: Object.freeze(alerts),
    team: Object.freeze(Object.fromEntries(ORDER_ROLE_IDS.map((id) => [id, record.team?.[id] ?? ""]))),
    cnc: Object.freeze(cnc),
    technicalSheets: structuredClone(record.technicalSheets ?? []),
    fabricationDossiers: structuredClone(record.fabricationDossiers ?? []),
    portal: record.portal?.active ? Object.freeze({ path: portalLink(record.portal.token).path, createdAt: record.portal.createdAt }) : null,
    photos: Object.freeze((record.photos ?? []).map((photo) => Object.freeze({ id: photo.id, caption: photo.caption, publishedAt: photo.publishedAt }))),
    // The delivery notes the client signed on their link.
    signatures: Object.freeze((record.signatures ?? []).map((entry) => Object.freeze({ id: entry.id, type: entry.type, number: entry.number, name: entry.name, signedAt: entry.signedAt, reserves: entry.reserves ?? "" }))),
    // The réserves of the delivery, the client's and the team's.
    reserves: Object.freeze((record.reserves ?? []).map((reserve) => Object.freeze({ ...reserve }))),
    // The quality controls made with the grid, the latest last.
    qualityControls: structuredClone(record.qualityControls ?? []),
    // The time spent on the order, step by step.
    time: timeOf(record),
    journal: Object.freeze([...(record.journal ?? [])])
  });
}

// The signature drawn on the client's page: a PNG, neither empty nor heavy.
export const MAX_SIGNATURE_BYTES = 400 * 1024;
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function readSignatureImage(dataUrl) {
  const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(typeof dataUrl === "string" ? dataUrl.trim() : "");
  const bytes = match ? Buffer.from(match[1], "base64") : null;
  if (!bytes || bytes.length < 200 || bytes.length > MAX_SIGNATURE_BYTES || !bytes.subarray(0, 8).equals(PNG_MAGIC)) {
    throw new WorkshopError("La signature n'a pas pu être lue : signez à nouveau dans le cadre.", "WORKSHOP_SIGNATURE_INVALID");
  }
  return bytes;
}

// The CNC cut, and the end of the drawing, wait for a machine file the
// direction validated. A cut already under way before this rule may finish.
function refuseWithoutValidatedFile(order, stepId, from, to) {
  const files = (order.cnc ?? []).filter((f) => !f.obsolete);
  const gcode = files.filter((f) => f.format === "gcode");
  const sheet = order.technicalSheets?.at(-1);
  if (stepId === "decoupe_cnc" && ["en_cours", "terminee"].includes(to) && (sheet || !["en_cours", "terminee"].includes(from)) && ((sheet && sheet.status !== "valide") || !gcode.length || gcode.some((f) => f.status !== "valide" || !f.simulation?.ok || !f.workshopValidation || (f.expectedGcodeNames ?? []).some((name) => !gcode.some((candidate) => candidate.name === name && candidate.camHash === f.camHash))) || files.some((f) => f.format === "dxf" && f.status !== "valide"))) {
    throw new WorkshopError("Aucun fichier CNC validé pour cette commande : le G-code du dessinateur doit être validé par la direction avant la découpe.", "WORKSHOP_CNC_NOT_VALIDATED");
  }
  if (stepId === "etude_technique" && to === "terminee" && order.technicalSheets?.length && order.technicalSheets.at(-1).status !== "valide") throw new WorkshopError("Valider la fiche technique dans le bureau d'études avant de terminer l'étude.", "WORKSHOP_TECHNICAL_SHEET_NOT_VALIDATED");
  if (stepId === "dessin_cnc" && to === "terminee" && from !== "terminee" && (!files.some((entry) => entry.status === "valide") || files.some((entry) => entry.status === "a_valider"))) {
    throw new WorkshopError("Le dessin CNC se termine quand la direction a validé son fichier (G-code ou DXF) dans le cockpit.", "WORKSHOP_CNC_NOT_VALIDATED");
  }
  // The quality check is finished by its grid, and a control that failed
  // holds the delivery until a new one is conforme.
  const control = order.qualityControls?.at(-1);
  if (stepId === "controle_qualite" && to === "terminee" && from !== "terminee" && control?.verdict !== "conforme") {
    throw new WorkshopError(control
      ? `Le dernier contrôle qualité (n° ${control.number}) est non conforme : reprendre ce qui ne va pas, puis refaire le contrôle avec la grille.`
      : "Le contrôle qualité se termine par sa grille : enregistrer le contrôle, point par point, dans le carnet d'atelier ou avec controle_qualite.", "WORKSHOP_QUALITY_NOT_CONFORMING");
  }
  if (stepId === "livraison_installation" && ["en_cours", "terminee"].includes(to) && from !== to && control?.verdict === "non_conforme") {
    throw new WorkshopError(`Le contrôle qualité n° ${control.number} est non conforme : la commande ne part pas avant un nouveau contrôle conforme.`, "WORKSHOP_QUALITY_NOT_CONFORMING");
  }
}

// A machine file as sent: its format told by its extension, and its content
// checked to be what the extension says, so a photo or a document renamed .nc
// never reaches the machine.
export function readCncUpload(content, name) {
  const fileName = String(name ?? "").split(/[\\/]/).pop().replace(/[^\p{L}\p{N} ._()-]/gu, "_").trim().slice(-120);
  const extension = extensionOf(fileName);
  const format = Object.entries(CNC_FORMATS).find(([, extensions]) => extensions.includes(extension))?.[0];
  if (!fileName || !format) {
    throw new WorkshopError(`Fichier CNC attendu : G-code (.${CNC_FORMATS.gcode.join(", .")}) ou DXF (.dxf).`, "WORKSHOP_CNC_FORMAT");
  }
  const bytes = Buffer.isBuffer(content) ? content : typeof content === "string" ? Buffer.from(content.replace(/^data:[^,]*,/, ""), "base64") : null;
  if (!bytes || bytes.length === 0) {
    throw new WorkshopError("Le fichier CNC est vide.", "WORKSHOP_CNC_EMPTY");
  }
  if (bytes.length > MAX_CNC_FILE_BYTES) {
    throw new WorkshopError("Le fichier CNC dépasse 8 Mo.", "WORKSHOP_CNC_TOO_LARGE");
  }
  const head = bytes.subarray(0, 64 * 1024);
  const readable = !head.includes(0);
  const looksRight = format === "gcode"
    ? readable && /(^|[\s%(])[GM]\s?\d/im.test(head.toString("latin1"))
    : head.subarray(0, 18).toString("latin1") === "AutoCAD Binary DXF" || (readable && /^\s*0\s*[\r\n]+\s*SECTION/m.test(head.toString("latin1")));
  if (!looksRight) {
    throw new WorkshopError(`« ${fileName} » ne ressemble pas à un fichier ${format === "gcode" ? "G-code" : "DXF"} : vérifiez le fichier du dessinateur.`, "WORKSHOP_CNC_CONTENT");
  }
  return { bytes, name: fileName, format };
}

// Whether a file's name says it is for the CNC machine.
export function isCncFileName(name) {
  return Object.values(CNC_FORMATS).some((extensions) => extensions.includes(extensionOf(name)));
}

function extensionOf(name) {
  const match = /\.([A-Za-z0-9]+)$/.exec(String(name ?? ""));
  return match ? match[1].toLowerCase() : "";
}

function isoDay(value) {
  const french = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(value).trim());
  const iso = french ? `${french[3]}-${french[2]}-${french[1]}` : String(value).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    return null;
  }
  const date = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== iso ? null : iso;
}

export function frenchDay(iso) {
  const [year, month, day] = String(iso ?? "").split("-");
  return day ? `${day}/${month}/${year}` : "";
}

function text(value) {
  return typeof value === "string" ? value.trim() : "";
}
