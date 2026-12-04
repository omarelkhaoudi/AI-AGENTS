import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DATA_DIR } from "../agent/json-book.js";
import { PaymentPlanError, parsePaymentPlans, writePaymentPlans } from "./payment-plans.js";

// The company's own sheet, set by its direction in the cockpit (cahier des
// charges plateforme, sections 4 to 6): its names, address, contacts, legal
// identifiers, the mentions of its documents, its logo and its colour. Kept in
// data/entreprise.json, the logo beside it; what the sheet leaves empty is
// taken from the instance's settings (COMPANY_*), H-KIDS' for the pilot.
//
// Nothing is made up: an identifier not given stays empty, and a document is
// not issued while one it needs is missing (missingForIssue).

export const DEFAULT_SETTINGS_PATH = join(DATA_DIR, "entreprise.json");
export const MAX_LOGO_BYTES = 1024 * 1024;
// The green of the documents until the company chooses its own.
export const DEFAULT_PRIMARY_COLOR = "#80a697";

const LIMITS = Object.freeze({
  name: 160, shortName: 80, city: 80, email: 160, phone: 40, website: 120,
  ice: 15, if: 20, rc: 20, patente: 20, cnss: 20,
  activity: 200, tagline: 200, footerMention: 400, leaders: 200, bankName: 80
});
const ADDRESS_LINES = 3;
const ADDRESS_LINE = 120;

// The editable fields, in the order of the screen.
export const SETTING_FIELDS = Object.freeze([
  "name", "shortName", "addressLines", "city", "email", "phone", "website",
  "ice", "if", "rc", "patente", "cnss", "activity", "tagline", "footerMention", "leaders", "primaryColor",
  "paymentPlans", "bankName", "rib", "printBankOnInvoices"
]);
// What only the direction reads: the bank details.
export const CONFIDENTIAL_FIELDS = Object.freeze(["bankName", "rib", "printBankOnInvoices"]);

export class CompanySettingsError extends Error {
  constructor(message, code, field = null) {
    super(message);
    this.name = "CompanySettingsError";
    this.code = code;
    this.field = field;
  }
}

const text = (value) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "");

// « ICE:002635757000066 - IF 47322069 - RC 109155 - PATENTE 47952443 -
// CNSS 2305083 - www.hkids.store »: the line of identifiers printed under the
// company's name, written as the pilot's always was.
export function composeLegalLine({ ice = "", if: fiscal = "", rc = "", patente = "", cnss = "", website = "" }) {
  return [
    ice && `ICE:${ice}`,
    fiscal && `IF ${fiscal}`,
    rc && `RC ${rc}`,
    patente && `PATENTE ${patente}`,
    cnss && `CNSS ${cnss}`,
    website
  ].filter(Boolean).join(" - ");
}

// The same line read back into its parts, for a sheet first opened.
export function parseLegalLine(line) {
  const value = String(line ?? "");
  const find = (pattern) => pattern.exec(value)?.[1] ?? "";
  return {
    ice: find(/ICE\s*:?\s*(\d{15})/i),
    if: find(/\bIF\s*:?\s*(\d+)/i),
    rc: find(/\bRC\s*:?\s*([\w/-]+)/i),
    patente: find(/PATENTE\s*:?\s*(\d+)/i),
    cnss: find(/CNSS\s*:?\s*(\d+)/i),
    website: find(/((?:https?:\/\/)?(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/\S*)?)\s*$/i)
  };
}

function relativeLuminance(hex) {
  const [r, g, b] = [1, 3, 5].map((index) => Number.parseInt(hex.slice(index, index + 2), 16) / 255)
    .map((channel) => (channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// White text sits on the colour (the bands of the documents): it must stay
// readable on it.
export function whiteContrast(hex) {
  return 1.05 / (relativeLuminance(hex) + 0.05);
}

// One field as typed, checked; "" clears it.
function cleanField(field, value) {
  if (field === "printBankOnInvoices") {
    return value === true || value === "true" || value === "on";
  }
  if (field === "paymentPlans") {
    const written = Array.isArray(value) ? value.join("\n") : String(value ?? "");
    try {
      const plans = parsePaymentPlans(written, { ids: "content", source: "Échéanciers" });
      return plans ? writePaymentPlans(plans) : "";
    } catch (error) {
      if (error instanceof PaymentPlanError) {
        throw new CompanySettingsError(error.message, "PAYMENT_PLAN_INVALID", field);
      }
      throw error;
    }
  }
  if (field === "rib") {
    const digits = String(value ?? "").replace(/[\s-]/g, "");
    if (digits !== "" && !/^\d{24}$/.test(digits)) {
      throw new CompanySettingsError("Le RIB compte 24 chiffres (banque, ville, compte, clé).", "RIB_INVALID", field);
    }
    return digits;
  }
  if (field === "addressLines") {
    const lines = (Array.isArray(value) ? value : String(value ?? "").split("\n")).map(text).filter(Boolean);
    if (lines.length > ADDRESS_LINES || lines.some((line) => line.length > ADDRESS_LINE)) {
      throw new CompanySettingsError(`L'adresse tient en ${ADDRESS_LINES} lignes de ${ADDRESS_LINE} caractères au plus.`, "ADDRESS_TOO_LONG", field);
    }
    return lines;
  }
  if (field === "leaders") {
    const names = (Array.isArray(value) ? value : String(value ?? "").split(",")).map(text).filter(Boolean);
    if (names.join(", ").length > LIMITS.leaders) {
      throw new CompanySettingsError("Les noms de la direction sont trop longs.", "FIELD_TOO_LONG", field);
    }
    return names;
  }
  const cleaned = text(value);
  if (field === "primaryColor") {
    if (cleaned === "") {
      return "";
    }
    const color = cleaned.toLowerCase();
    if (!/^#[0-9a-f]{6}$/.test(color)) {
      throw new CompanySettingsError("Couleur illisible : écrire un code comme #1f6b4f.", "COLOR_INVALID", field);
    }
    if (whiteContrast(color) < 2.5) {
      throw new CompanySettingsError("Cette couleur est trop claire : le texte blanc des bandeaux des documents ne se lirait plus. Choisissez une teinte plus soutenue.", "COLOR_TOO_LIGHT", field);
    }
    return color;
  }
  if (cleaned.length > LIMITS[field]) {
    throw new CompanySettingsError(`Champ trop long (${LIMITS[field]} caractères au plus).`, "FIELD_TOO_LONG", field);
  }
  if (field === "ice" && cleaned && !/^\d{15}$/.test(cleaned)) {
    throw new CompanySettingsError("L'ICE compte 15 chiffres.", "ICE_INVALID", field);
  }
  if (["if", "patente", "cnss"].includes(field) && cleaned && !/^\d+$/.test(cleaned)) {
    throw new CompanySettingsError("Cet identifiant s'écrit en chiffres.", "IDENTIFIER_INVALID", field);
  }
  if (field === "email" && cleaned && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleaned)) {
    throw new CompanySettingsError("Cette adresse e-mail n'est pas valide.", "EMAIL_INVALID", field);
  }
  if (field === "name" && cleaned.length < 2) {
    throw new CompanySettingsError("La raison sociale est obligatoire.", "NAME_REQUIRED", field);
  }
  return cleaned;
}

// The fields given, checked; the others are left as they are.
export function readSettings(input = {}) {
  const fields = {};
  for (const field of SETTING_FIELDS) {
    if (Object.hasOwn(input, field)) {
      fields[field] = cleanField(field, input[field]);
    }
  }
  return fields;
}

// A logo as sent from the page (a data: URL or bytes): a real PNG or JPEG,
// 1 Mo at most, whatever its name says.
export function readLogoUpload(content) {
  let bytes = content;
  if (typeof content === "string") {
    const match = /^data:image\/(?:png|jpe?g);base64,([A-Za-z0-9+/=]+)$/.exec(content.trim());
    if (!match) {
      throw new CompanySettingsError("Le logo doit être une image PNG ou JPEG.", "LOGO_INVALID");
    }
    bytes = Buffer.from(match[1], "base64");
  }
  if (!Buffer.isBuffer(bytes) || bytes.length === 0) {
    throw new CompanySettingsError("Le logo doit être une image PNG ou JPEG.", "LOGO_INVALID");
  }
  if (bytes.length > MAX_LOGO_BYTES) {
    throw new CompanySettingsError("Le logo dépasse 1 Mo : réduisez-le avant de l'envoyer.", "LOGO_TOO_LARGE");
  }
  const size = imageSize(bytes);
  if (!size) {
    throw new CompanySettingsError("Le logo doit être une image PNG ou JPEG lisible.", "LOGO_INVALID");
  }
  if (size.width < 80 || size.height < 40) {
    throw new CompanySettingsError("Le logo est trop petit pour être imprimé net (80 × 40 pixels au moins).", "LOGO_TOO_SMALL");
  }
  return { bytes, ...size };
}

// Format and size of a PNG or JPEG from its own bytes, or null.
export function imageSize(bytes) {
  if (bytes.length > 24 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { format: "png", width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  }
  if (bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) {
        return null;
      }
      const marker = bytes[offset + 1];
      const length = bytes.readUInt16BE(offset + 2);
      // Start of frame (baseline, progressive…): its height then width.
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { format: "jpeg", width: bytes.readUInt16BE(offset + 7), height: bytes.readUInt16BE(offset + 5) };
      }
      offset += 2 + length;
    }
  }
  return null;
}

const EMPTY = Object.freeze({ fields: {}, logo: null, fileTag: null, updatedAt: null, updatedBy: null });

export function readSettingsFileSync(path = DEFAULT_SETTINGS_PATH) {
  try {
    return { ...EMPTY, ...JSON.parse(readFileSync(path, "utf8")) };
  } catch (error) {
    if (error.code === "ENOENT") {
      return { ...EMPTY };
    }
    throw new Error(`${path} illisible : ${error.message}`);
  }
}

// The sheet on disk (or in memory for a test), changed one at a time; apply
// is told each new state, so the cockpit uses it at once.
export function createCompanySettingsBook({ path = null, clock = () => new Date(), apply = () => {} } = {}) {
  let memory = { ...EMPTY, fields: {} };
  let queue = Promise.resolve();
  const load = async () => {
    if (!path) {
      return structuredClone(memory);
    }
    try {
      return { ...EMPTY, ...JSON.parse(await readFile(path, "utf8")) };
    } catch (error) {
      if (error.code === "ENOENT") {
        return { ...EMPTY, fields: {} };
      }
      throw error;
    }
  };
  const save = async (state) => {
    if (!path) {
      memory = structuredClone(state);
      return;
    }
    await mkdir(dirname(path), { recursive: true });
    await writeFile(`${path}.tmp`, JSON.stringify(state, null, 2));
    await rename(`${path}.tmp`, path);
  };
  const logoFile = (format) => (path ? join(dirname(path), `entreprise-logo.${format === "png" ? "png" : "jpg"}`) : null);
  let logoBytes = null;
  const exclusive = (work) => {
    const run = queue.then(work, work);
    queue = run.catch(() => {});
    return run;
  };

  return Object.freeze({
    load,

    // fileTag: the company's tag in its document files, fixed the first time:
    // a new name never hides the files already issued.
    async update(input, { by = "direction", fileTag = null } = {}) {
      const fields = readSettings(input);
      return exclusive(async () => {
        const state = await load();
        // A plan replaced stays known: the documents that named it are still read.
        if (Object.hasOwn(fields, "paymentPlans") && state.fields.paymentPlans && state.fields.paymentPlans !== fields.paymentPlans) {
          state.retiredPaymentPlans = [...new Set([...(state.retiredPaymentPlans ?? []), state.fields.paymentPlans])];
        }
        state.fields = { ...state.fields, ...fields };
        for (const [key, value] of Object.entries(state.fields)) {
          if (value === "" || value === false || (Array.isArray(value) && value.length === 0)) {
            delete state.fields[key];
          }
        }
        state.fileTag ??= fileTag;
        state.updatedAt = clock().toISOString();
        state.updatedBy = text(by) || "direction";
        await save(state);
        apply(state);
        return state;
      });
    },

    async setLogo(content, { by = "direction" } = {}) {
      const logo = readLogoUpload(content);
      return exclusive(async () => {
        const state = await load();
        const file = logoFile(logo.format);
        if (file) {
          for (const format of ["png", "jpeg"]) {
            if (logoFile(format) !== file) {
              await unlink(logoFile(format)).catch(() => {});
            }
          }
          await writeFile(`${file}.tmp`, logo.bytes);
          await rename(`${file}.tmp`, file);
        } else {
          logoBytes = logo.bytes;
        }
        state.logo = { format: logo.format, width: logo.width, height: logo.height, size: logo.bytes.length, file, uploadedAt: clock().toISOString(), by: text(by) || "direction" };
        state.updatedAt = state.logo.uploadedAt;
        await save(state);
        apply(state);
        return state;
      });
    },

    async removeLogo() {
      return exclusive(async () => {
        const state = await load();
        if (state.logo?.file) {
          await unlink(state.logo.file).catch(() => {});
        }
        logoBytes = null;
        state.logo = null;
        state.updatedAt = clock().toISOString();
        await save(state);
        apply(state);
        return state;
      });
    },

    // The bytes of the logo uploaded, or null.
    async logo() {
      const state = await load();
      if (!state.logo) {
        return null;
      }
      const bytes = state.logo.file ? await readFile(state.logo.file).catch(() => null) : logoBytes;
      return bytes ? { bytes, format: state.logo.format } : null;
    }
  });
}
