// How a company numbers its documents (cahier des charges plateforme,
// section 4, « préfixes et numérotation » ; CDC section 7, « chaque entreprise
// doit pouvoir paramétrer […] sa numérotation »).
//
// Inside the cockpit a document keeps the number of its series, a plain
// integer: 172. It is what names it everywhere (its files, its references,
// the sale it belongs to), and it never changes. What the company sets is how
// that number is printed on the document it hands over, and where each series
// starts:
//
//   facture : FA-{annee}-{numero:4}, à partir de 120
//   devis : DEV-{numero}
//
// {numero} is the number of the series, {numero:4} the same on four digits
// (0172), {annee} the year of the document's date. « à partir de 120 » is the
// first number of a series that has issued nothing yet, for a company that
// carries on from the numbers of the tool it used before. A type the company
// says nothing of prints its bare number, as before.

export const NUMBERED_TYPES = Object.freeze({
  quote: "devis",
  purchase_order: "bon de commande",
  invoice: "facture",
  delivery_note: "bon de livraison",
  credit_note: "avoir",
  payment_receipt: "reçu"
});

const TYPE_BY_WORD = Object.freeze(Object.fromEntries(Object.entries(NUMBERED_TYPES).map(([type, word]) => [plain(word), type])));
const MAX_FORMAT = 40;
const MAX_FIRST = 9_999_999;
const TOKEN = /\{(numero)(?::(\d))?\}|\{(annee)\}/g;

export class NumberingError extends Error {
  constructor(message, code = "NUMBERING_INVALID") {
    super(message);
    this.name = "NumberingError";
    this.code = code;
  }
}

function plain(value) {
  return String(value ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[\s_-]+/g, " ").trim();
}

// The text of the sheet, read: { invoice: { format, first }, … }. Null when
// it says nothing. A line that cannot be read is refused with its reason.
export function parseNumbering(text) {
  const lines = String(text ?? "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length === 0) {
    return null;
  }
  const series = {};
  for (const line of lines) {
    const at = line.indexOf(":");
    const type = at === -1 ? undefined : TYPE_BY_WORD[plain(line.slice(0, at))];
    if (!type) {
      throw new NumberingError(`Numérotation : « ${line} » ne commence pas par un type de document (${Object.values(NUMBERED_TYPES).join(", ")}) suivi de deux-points.`);
    }
    if (series[type]) {
      throw new NumberingError(`Numérotation : le type « ${NUMBERED_TYPES[type]} » est écrit deux fois.`);
    }
    let rest = line.slice(at + 1).trim();
    let first = null;
    const from = /(?:^|,)\s*(?:à|a)\s+partir\s+de\s+(\d+)\s*$/i.exec(rest);
    if (from) {
      first = Number(from[1]);
      rest = rest.slice(0, from.index).trim();
      if (!Number.isInteger(first) || first < 1 || first > MAX_FIRST) {
        throw new NumberingError(`Numérotation (${NUMBERED_TYPES[type]}) : le premier numéro va de 1 à ${MAX_FIRST}.`);
      }
    }
    const format = rest.replace(/,\s*$/, "").trim();
    if (format !== "") {
      if (format.length > MAX_FORMAT) {
        throw new NumberingError(`Numérotation (${NUMBERED_TYPES[type]}) : ${MAX_FORMAT} caractères au plus.`);
      }
      if ((format.match(/\{numero(?::\d)?\}/g) ?? []).length !== 1) {
        throw new NumberingError(`Numérotation (${NUMBERED_TYPES[type]}) : le format contient {numero} une fois, par exemple FA-{annee}-{numero:4}.`);
      }
      if (/[{}]/.test(format.replace(TOKEN, "")) || /\{numero:0\}/.test(format)) {
        throw new NumberingError(`Numérotation (${NUMBERED_TYPES[type]}) : seuls {numero}, {numero:4} (nombre de chiffres, de 1 à 9) et {annee} se remplacent.`);
      }
      if (!/^[\p{L}\p{N} ./_{}:-]+$/u.test(format)) {
        throw new NumberingError(`Numérotation (${NUMBERED_TYPES[type]}) : lettres, chiffres, espaces, tirets, points et barres obliques seulement.`);
      }
    }
    if (format === "" && first === null) {
      throw new NumberingError(`Numérotation (${NUMBERED_TYPES[type]}) : écrire un format, « à partir de N », ou les deux.`);
    }
    series[type] = Object.freeze({ format, first });
  }
  return Object.freeze(series);
}

// The same, written back the one way the sheet keeps it.
export function writeNumbering(series) {
  return Object.entries(NUMBERED_TYPES)
    .filter(([type]) => series?.[type])
    .map(([type, word]) => `${word} : ${[series[type].format, series[type].first ? `à partir de ${series[type].first}` : ""].filter(Boolean).join(", ")}`)
    .join("\n");
}

// A number as the company prints it. `date` is the document's, JJ/MM/AAAA.
// Anything that is not a number of the series (empty, already written out) is
// given back as it came.
export function printedNumber(series, type, number, date = "") {
  const format = series?.[type]?.format;
  const bare = String(number ?? "").trim();
  if (!format || !/^\d+$/.test(bare)) {
    return bare;
  }
  const year = /(\d{4})\s*$/.exec(String(date ?? ""))?.[1] ?? "";
  return format.replace(TOKEN, (_, numero, width) => (numero ? bare.padStart(Number(width ?? 0), "0") : year)).replace(/--+/g, "-").replace(/^-|-$/g, "");
}

// The first number of a series that has issued nothing, or null.
export function firstNumber(series, type) {
  return series?.[type]?.first ?? null;
}
