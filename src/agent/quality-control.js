import { join } from "node:path";
import { DATA_DIR, createFileJsonBook, createMemoryJsonBook } from "./json-book.js";

// The quality-control grid of the workshop (CDC V1, production; CDC V2,
// section 5): the points checked on each order before it leaves, set by the
// direction (data/controle-qualite.json). A control answers every point of
// the grid: conforme, non conforme (saying what is wrong) or sans objet. Who
// checked is named: a person of the workshop, never an agent.
//
// A control where every point is conforme or sans objet finishes the
// « Contrôle qualité » step; one with a point non conforme blocks it, and the
// delivery cannot start until a new control is conforme (workshop-book.js).

export const DEFAULT_QUALITY_GRID_PATH = join(DATA_DIR, "controle-qualite.json");

export const QUALITY_RESULTS = Object.freeze({ conforme: "conforme", non_conforme: "non conforme", sans_objet: "sans objet" });
export const MAX_QUALITY_POINTS = 30;
const MAX_LABEL = 120;
const MAX_DETAIL = 240;
const MAX_NOTE = 500;

// The grid of a children's furniture workshop, until the direction sets its own.
export const DEFAULT_QUALITY_POINTS = Object.freeze([
  { id: "dimensions", label: "Dimensions conformes", detail: "au plan, à la fiche technique et au devis" },
  { id: "pieces", label: "Pièces complètes", detail: "toutes les pièces, en quantité, avec leur quincaillerie" },
  { id: "assemblage", label: "Assemblage solide", detail: "rien ne bouge, ne grince ni ne force ; vis et tourillons serrés" },
  { id: "aretes", label: "Arêtes et angles adoucis", detail: "arrondis, poncés, sans écharde ni bord coupant" },
  { id: "finition", label: "Peinture et finition", detail: "sans coulure, éclat ni rayure ; couleurs conformes au devis" },
  { id: "securite_enfant", label: "Sécurité enfant", detail: "pas de point de pincement, d'espace où coincer un doigt ou la tête, ni de petite pièce qui se détache ; barrières et échelle d'un lit en hauteur" },
  { id: "stabilite", label: "Stabilité", detail: "le meuble ne bascule pas ; fixation murale prévue et fournie quand il en faut une" },
  { id: "emballage", label: "Propreté et emballage", detail: "propre, protégé pour le transport, notice jointe" }
].map((point) => Object.freeze(point)));

export class QualityError extends Error {
  constructor(message, code) {
    super(message);
    this.name = "QualityError";
    this.code = code;
  }
}

const EMPTY = { points: null, updatedAt: null, updatedBy: null };

export function createMemoryQualityGridBook({ clock = () => new Date() } = {}) {
  return qualityGridBook(createMemoryJsonBook(EMPTY), clock);
}

export function createFileQualityGridBook({ path = DEFAULT_QUALITY_GRID_PATH, clock = () => new Date() } = {}) {
  return qualityGridBook(createFileJsonBook(path, EMPTY), clock);
}

const text = (value) => (typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "");

// An id from a label: « Sécurité enfant » → securite_enfant.
export function pointId(label) {
  return text(label).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "point";
}

function gridOf(state) {
  const custom = Array.isArray(state.points) && state.points.length > 0;
  return Object.freeze({
    points: Object.freeze((custom ? state.points : DEFAULT_QUALITY_POINTS).map((point) => Object.freeze({ ...point }))),
    custom,
    updatedAt: custom ? state.updatedAt : null,
    updatedBy: custom ? state.updatedBy : null
  });
}

function qualityGridBook(book, clock) {
  return Object.freeze({
    async grid() {
      return gridOf(await book.load());
    },

    // The whole grid, in its order: [{ label, detail }]. A point keeps its id
    // when its label stays the same; an empty list puts back the default grid.
    async set(points, { by = "direction" } = {}) {
      if (!Array.isArray(points)) {
        throw new QualityError("La grille est une liste de points de contrôle.", "QUALITY_GRID_INVALID");
      }
      const written = points.map((point) => ({ label: text(point?.label), detail: text(point?.detail) })).filter((point) => point.label || point.detail);
      if (written.length > MAX_QUALITY_POINTS) {
        throw new QualityError(`La grille tient en ${MAX_QUALITY_POINTS} points au plus.`, "QUALITY_GRID_TOO_LONG");
      }
      const ids = new Set();
      const next = written.map((point, index) => {
        if (point.label.length < 3 || point.label.length > MAX_LABEL) {
          throw new QualityError(`Point ${index + 1} : un intitulé de 3 à ${MAX_LABEL} caractères est attendu.`, "QUALITY_POINT_INVALID");
        }
        if (point.detail.length > MAX_DETAIL) {
          throw new QualityError(`Point ${index + 1} : le détail tient en ${MAX_DETAIL} caractères.`, "QUALITY_POINT_INVALID");
        }
        let id = pointId(point.label);
        for (let n = 2; ids.has(id); n += 1) id = `${pointId(point.label)}_${n}`;
        ids.add(id);
        return { id, label: point.label, detail: point.detail };
      });
      return book.change((state) => {
        state.points = next.length > 0 ? next : null;
        state.updatedAt = clock().toISOString();
        state.updatedBy = text(by) || "direction";
        return gridOf(state);
      });
    }
  });
}

// What the controller said, point by point, read against the grid: every
// point answered once, a point non conforme saying what is wrong. A point is
// named by its id or its label.
export function readQualityResults(points, answers, controller) {
  const who = text(controller);
  if (who.length < 2 || who.length > 80) {
    throw new QualityError("Nommer qui a fait le contrôle à l'atelier.", "QUALITY_CONTROLLER_MISSING");
  }
  if (!Array.isArray(answers)) {
    throw new QualityError("Le contrôle répond à chaque point de la grille.", "QUALITY_RESULTS_INVALID");
  }
  const byKey = new Map();
  for (const point of points) {
    byKey.set(point.id, point);
    byKey.set(pointId(point.label), point);
  }
  const given = new Map();
  for (const answer of answers) {
    const point = byKey.get(text(answer?.point)) ?? byKey.get(pointId(answer?.point));
    if (!point) {
      throw new QualityError(`Point inconnu de la grille : « ${text(answer?.point)} ». Points : ${points.map((entry) => entry.label).join(", ")}.`, "QUALITY_POINT_UNKNOWN");
    }
    if (given.has(point.id)) {
      throw new QualityError(`Le point « ${point.label} » est donné deux fois.`, "QUALITY_POINT_TWICE");
    }
    const result = text(answer?.result);
    if (!QUALITY_RESULTS[result]) {
      throw new QualityError(`« ${point.label} » : ${Object.keys(QUALITY_RESULTS).join(", ")} attendu.`, "QUALITY_RESULT_INVALID");
    }
    const note = text(answer?.note).slice(0, MAX_NOTE);
    if (result === "non_conforme" && note.length < 3) {
      throw new QualityError(`« ${point.label} » non conforme : dire ce qui ne va pas.`, "QUALITY_NOTE_MISSING");
    }
    given.set(point.id, { id: point.id, label: point.label, result, note });
  }
  const missing = points.filter((point) => !given.has(point.id));
  if (missing.length > 0) {
    throw new QualityError(`Il manque ${missing.length === 1 ? "un point" : `${missing.length} points`} au contrôle : ${missing.map((point) => point.label).join(", ")}. Chaque point de la grille est vérifié.`, "QUALITY_POINTS_MISSING");
  }
  const results = points.map((point) => given.get(point.id));
  return { controller: who, results, verdict: results.some((entry) => entry.result === "non_conforme") ? "non_conforme" : "conforme" };
}

// The points that failed, in a line: « Finition : coulure sur la porte ; … ».
export function failedPoints(control) {
  return control.results.filter((entry) => entry.result === "non_conforme").map((entry) => `${entry.label} : ${entry.note}`).join(" ; ");
}
