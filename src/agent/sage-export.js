// The entries of the cockpit in a file Sage 100 Comptabilité imports (Lot 2,
// the accounting connector): its « format paramétrable », one line per entry
// line, the fields separated by « ; », in this order:
//
//   Code journal ; Date (JJMMAA) ; N° de pièce ; N° compte général ;
//   N° compte tiers ; Libellé écriture ; Débit ; Crédit
//
// written in Windows-1252 with CRLF line ends, the amounts with a comma and no
// thousands separator, as Sage reads them. The accountant describes this format
// once in Sage (Fichier > Format import/export paramétrable), then imports the
// file each month (Fichier > Import/Export > Import paramétrable). The entries
// are those of the existing export (accounting-export.js), on the CGNC accounts:
// the same proposal, for the accountant to check.
//
// Sage refuses a piece whose debit and credit differ: such a piece (an invoice
// issued before its content was kept) is left out of the file and listed, to be
// entered by hand.

export const SAGE_FIELDS = Object.freeze(["Code journal", "Date (JJMMAA)", "N° de pièce", "N° compte général", "N° compte tiers", "Libellé écriture", "Débit", "Crédit"]);

// Sage 100's field lengths.
const LIMITS = Object.freeze({ journal: 6, piece: 13, account: 13, tiers: 17, label: 35 });

// journal: buildJournal's result; accounts: the CGNC accounts (the client's
// line carries the client's third-party code).
export function sageExport(journal, { accounts }) {
  const pieces = new Map();
  for (const line of journal.lines) {
    const key = `${line.journal}|${line.piece}`;
    const piece = pieces.get(key) ?? { lines: [], debit: 0, credit: 0 };
    piece.lines.push(line);
    piece.debit += Math.round(line.debit * 100);
    piece.credit += Math.round(line.credit * 100);
    pieces.set(key, piece);
  }
  const rows = [];
  const skipped = [];
  const tiers = new Map();
  for (const [key, piece] of pieces) {
    if (piece.debit !== piece.credit || piece.debit === 0) {
      skipped.push(key.split("|")[1]);
      continue;
    }
    for (const line of piece.lines) {
      const code = line.account === accounts.client[0] && line.party ? tiersCode(line.party) : "";
      if (code) {
        tiers.set(code, line.party);
      }
      rows.push([
        field(line.journal, LIMITS.journal),
        sageDate(line.day),
        field(line.piece, LIMITS.piece),
        field(line.account, LIMITS.account),
        code,
        field(line.label, LIMITS.label),
        line.debit > 0 ? amount(line.debit) : "",
        line.credit > 0 ? amount(line.credit) : ""
      ].join(";"));
    }
  }
  const text = rows.length > 0 ? `${rows.join("\r\n")}\r\n` : "";
  return Object.freeze({
    bytes: windows1252(text),
    lines: rows.length,
    skipped: Object.freeze(skipped),
    // The client accounts the file uses, for the accountant to create them in
    // Sage if they are not there yet (or to tick « créer les comptes absents »).
    tiers: Object.freeze([...tiers].map(([code, name]) => Object.freeze({ code, name })))
  });
}

// « ATELIER EXEMPLE SARL » → « CATELIEREXEMPLESA »: C, then the name's letters
// and figures, without accents, 17 characters at most.
export function tiersCode(name) {
  const plain = String(name ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  return plain ? `C${plain}`.slice(0, LIMITS.tiers) : "";
}

// What the accountant reads to describe the format in Sage once.
export function sageFormatNote() {
  return [
    "Import dans Sage 100 Comptabilité — fichier ecritures-sage.txt",
    "",
    "Une seule fois, dans Sage : Fichier > Format import/export paramétrable > Nouveau.",
    "  Type de fichier : délimité, séparateur « ; », sans ligne de titre.",
    "  Champs, dans cet ordre :",
    ...SAGE_FIELDS.map((name, index) => `    ${index + 1}. ${name}`),
    "  Dates au format JJMMAA ; montants avec une virgule, sans séparateur de milliers.",
    "",
    "Chaque mois : Fichier > Import/Export > Import paramétrable, choisir ce format",
    "et le fichier ecritures-sage.txt. Cocher « Créer les comptes absents » si les",
    "comptes clients (compte tiers commençant par C) ne sont pas encore dans Sage.",
    "",
    "Les écritures sont une proposition, sur les comptes CGNC habituels : le",
    "comptable les vérifie avant de les valider."
  ].join("\r\n");
}

function field(value, length) {
  return String(value ?? "").replace(/[;\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, length);
}

function sageDate(day) {
  const [year, month, date] = String(day).split("-");
  return `${date}${month}${String(year).slice(2)}`;
}

function amount(value) {
  return value.toFixed(2).replace(".", ",");
}

// Windows-1252, the code page Sage reads; a character it lacks becomes « ? ».
const CP1252_EXTRA = new Map([["€", 0x80], ["‚", 0x82], ["ƒ", 0x83], ["„", 0x84], ["…", 0x85], ["†", 0x86], ["‡", 0x87], ["ˆ", 0x88], ["‰", 0x89], ["Š", 0x8a], ["‹", 0x8b], ["Œ", 0x8c], ["Ž", 0x8e], ["‘", 0x91], ["’", 0x92], ["“", 0x93], ["”", 0x94], ["•", 0x95], ["–", 0x96], ["—", 0x97], ["˜", 0x98], ["™", 0x99], ["š", 0x9a], ["›", 0x9b], ["œ", 0x9c], ["ž", 0x9e], ["Ÿ", 0x9f]]);

export function windows1252(text) {
  const bytes = [];
  for (const char of String(text)) {
    const code = char.codePointAt(0);
    if (code < 0x80 || (code >= 0xa0 && code <= 0xff)) {
      bytes.push(code);
    } else {
      bytes.push(CP1252_EXTRA.get(char) ?? 0x3f);
    }
  }
  return Buffer.from(bytes);
}
