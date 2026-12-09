import { join } from "node:path";
import { DATA_DIR, createFileJsonBook, createMemoryJsonBook } from "../agent/json-book.js";
import { COMPANY } from "./company-profile.js";

// The brand kit (cahier des charges plateforme, Lot 1, section 7): what the
// marketing agent and the community manager follow for every post and every
// visual: the logo and the colours of the company's sheet, plus its tone, the
// words to avoid, the mentions to carry, its hashtags, the formats it posts in
// and the images it authorised. Set by the direction in the cockpit; whatever
// they prepare still waits for the direction's word in « À valider ».

export const DEFAULT_BRAND_KIT_PATH = join(DATA_DIR, "kit-marque.json");

// The formats a visual is made in.
export const BRAND_FORMATS = Object.freeze({
  instagram_carre: "Instagram carré 1080 × 1080",
  instagram_portrait: "Instagram portrait 1080 × 1350",
  story: "Story / Reel 1080 × 1920",
  facebook_paysage: "Facebook paysage 1200 × 630"
});

export const MAX_BRAND_IMAGES = 30;
const MAX_HASHTAGS = 15;
const MAX_EXTRA_COLORS = 6;
const LIMITS = Object.freeze({ tone: 600, avoid: 400, mentions: 300 });

export class BrandKitError extends Error {
  constructor(message, code, field = null) {
    super(message);
    this.name = "BrandKitError";
    this.code = code;
    this.field = field;
  }
}

const EMPTY = Object.freeze({ tone: "", avoid: "", mentions: "", hashtags: [], formats: [], images: [], extraColors: [], onlyAuthorizedImages: false, updatedAt: null, updatedBy: null });

const text = (value) => (typeof value === "string" ? value.trim() : "");
const line = (value) => text(value).replace(/\s+/g, " ");

// An image's address as the networks fetch it: public https, a JPEG or a PNG.
// Compared without its query or fragment, case kept (paths are case-sensitive).
export function imageKey(url) {
  try {
    const parsed = new URL(text(url));
    return `${parsed.protocol}//${parsed.host.toLowerCase()}${parsed.pathname}`;
  } catch {
    return "";
  }
}

// The kit as sent from the cockpit, checked whole; nothing wrong is kept.
export function readBrandKit(input) {
  const body = input && typeof input === "object" ? input : {};
  const kit = {};
  for (const [field, max] of Object.entries(LIMITS)) {
    const value = text(body[field]).replace(/\r\n/g, "\n");
    if (value.length > max) {
      throw new BrandKitError(`${{ tone: "Le ton", avoid: "Ce qu'il faut éviter", mentions: "Les mentions" }[field]} tient en ${max} caractères au plus.`, "BRAND_TEXT_TOO_LONG", field);
    }
    kit[field] = value;
  }
  const hashtags = (Array.isArray(body.hashtags) ? body.hashtags : text(body.hashtags).split(/[\s,]+/))
    .map((tag) => line(tag).replace(/^#+/, ""))
    .filter(Boolean);
  for (const tag of hashtags) {
    if (!/^[\p{L}\p{N}_]{2,40}$/u.test(tag)) {
      throw new BrandKitError(`Hashtag illisible : #${tag} (lettres, chiffres et _ seulement).`, "BRAND_HASHTAG_INVALID", "hashtags");
    }
  }
  kit.hashtags = [...new Set(hashtags)];
  if (kit.hashtags.length > MAX_HASHTAGS) {
    throw new BrandKitError(`${MAX_HASHTAGS} hashtags au plus.`, "BRAND_HASHTAG_INVALID", "hashtags");
  }
  const formats = Array.isArray(body.formats) ? body.formats.map(text).filter(Boolean) : [];
  for (const format of formats) {
    if (!Object.hasOwn(BRAND_FORMATS, format)) {
      throw new BrandKitError(`Format inconnu : ${format}.`, "BRAND_FORMAT_INVALID", "formats");
    }
  }
  kit.formats = Object.keys(BRAND_FORMATS).filter((format) => formats.includes(format));
  const colors = (Array.isArray(body.extraColors) ? body.extraColors : text(body.extraColors).split(/[\s,]+/)).map((color) => text(color).toLowerCase()).filter(Boolean);
  for (const color of colors) {
    if (!/^#[0-9a-f]{6}$/.test(color)) {
      throw new BrandKitError(`Couleur illisible : ${color} (un code comme #1f6b4f).`, "BRAND_COLOR_INVALID", "extraColors");
    }
  }
  kit.extraColors = [...new Set(colors)];
  if (kit.extraColors.length > MAX_EXTRA_COLORS) {
    throw new BrandKitError(`${MAX_EXTRA_COLORS} couleurs en plus au plus.`, "BRAND_COLOR_INVALID", "extraColors");
  }
  const images = Array.isArray(body.images) ? body.images : [];
  const seen = new Set();
  kit.images = [];
  for (const [index, image] of images.entries()) {
    const url = text(image?.url);
    const label = line(image?.label).slice(0, 120);
    if (!url && !label) {
      continue;
    }
    let parsed = null;
    try {
      parsed = new URL(url);
    } catch {
      parsed = null;
    }
    if (!parsed || parsed.protocol !== "https:" || !/\.(jpe?g|png)$/i.test(parsed.pathname)) {
      throw new BrandKitError(`Image ${index + 1} : une adresse publique https d'un JPEG ou d'un PNG est attendue.`, "BRAND_IMAGE_INVALID", "images");
    }
    const key = imageKey(url);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    kit.images.push({ url, label });
  }
  if (kit.images.length > MAX_BRAND_IMAGES) {
    throw new BrandKitError(`${MAX_BRAND_IMAGES} images au plus.`, "BRAND_IMAGE_INVALID", "images");
  }
  kit.onlyAuthorizedImages = body.onlyAuthorizedImages === true;
  if (kit.onlyAuthorizedImages && kit.images.length === 0) {
    throw new BrandKitError("Pour n'autoriser que les images du kit, ajoutez-en au moins une.", "BRAND_IMAGES_REQUIRED", "images");
  }
  return kit;
}

// The kit as the agents and the cockpit read it: what the direction set, with
// the name, the logo and the colours of the company's sheet, read each time.
function kitOf(state) {
  // The main colour is the documents' green until the sheet gives one.
  const palette = [/^#[0-9a-f]{6}$/i.test(COMPANY.primaryColor ?? "") ? COMPANY.primaryColor : "#80a697", COMPANY.secondaryColor, ...(state.extraColors ?? [])].filter((color) => /^#[0-9a-f]{6}$/i.test(color ?? ""));
  return Object.freeze({
    company: COMPANY.name,
    logo: COMPANY.logoFile ? "logo importé dans la fiche de l'entreprise" : "logo de l'installation",
    palette: Object.freeze([...new Set(palette.map((color) => color.toLowerCase()))]),
    fontFamily: COMPANY.fontFamily === "serif" ? "avec empattement" : "sans empattement",
    tone: state.tone ?? "",
    avoid: state.avoid ?? "",
    mentions: state.mentions ?? "",
    hashtags: Object.freeze([...(state.hashtags ?? [])]),
    formats: Object.freeze([...(state.formats ?? [])]),
    extraColors: Object.freeze([...(state.extraColors ?? [])]),
    images: Object.freeze((state.images ?? []).map((image) => Object.freeze({ ...image }))),
    onlyAuthorizedImages: state.onlyAuthorizedImages === true,
    configured: Boolean(state.updatedAt),
    updatedAt: state.updatedAt ?? null,
    updatedBy: state.updatedBy ?? null
  });
}

export function createMemoryBrandKitBook({ clock = () => new Date() } = {}) {
  return brandKitBook(createMemoryJsonBook(EMPTY), clock);
}

export function createFileBrandKitBook({ path = DEFAULT_BRAND_KIT_PATH, clock = () => new Date() } = {}) {
  return brandKitBook(createFileJsonBook(path, EMPTY), clock);
}

function brandKitBook(book, clock) {
  return Object.freeze({
    async kit() {
      return kitOf(await book.load());
    },

    // The whole kit, replaced by what the direction sent.
    async set(input, { by = "direction" } = {}) {
      const next = readBrandKit(input);
      return book.change((state) => {
        Object.assign(state, next, { updatedAt: clock().toISOString(), updatedBy: line(by) || "direction" });
        return kitOf(state);
      });
    },

    // Whether a post may carry this image: always when the kit lets any
    // image through, else only one of its images.
    async checkImage(url) {
      const kit = kitOf(await book.load());
      if (!text(url) || !kit.onlyAuthorizedImages) {
        return { ok: true };
      }
      const key = imageKey(url);
      return kit.images.some((image) => imageKey(image.url) === key)
        ? { ok: true }
        : { ok: false, erreur: "Image refusée : le kit de marque n'autorise que ses propres images. Choisis-en une dans kit_marque, ou demande à la direction de l'y ajouter." };
    }
  });
}

// The kit told to the marketing agent and the community manager, before
// their mission: empty while the direction has set nothing.
export function brandKitBriefing(kit) {
  if (!kit?.configured) {
    return "";
  }
  return [
    `Kit de marque de ${kit.company} (fixé par la direction ; tout contenu et tout visuel le respecte) :`,
    kit.tone ? `- Ton : ${kit.tone}` : "",
    kit.avoid ? `- À éviter : ${kit.avoid}` : "",
    kit.mentions ? `- Mentions à porter : ${kit.mentions}` : "",
    kit.hashtags.length > 0 ? `- Hashtags de la marque : ${kit.hashtags.map((tag) => `#${tag}`).join(" ")}` : "",
    kit.palette.length > 0 ? `- Couleurs : ${kit.palette.join(", ")} ; police ${kit.fontFamily} ; ${kit.logo}.` : "",
    kit.formats.length > 0 ? `- Formats : ${kit.formats.map((format) => BRAND_FORMATS[format]).join(" ; ")}.` : "",
    kit.images.length > 0
      ? `- Images autorisées (${kit.images.length}) : lis-les avec kit_marque.${kit.onlyAuthorizedImages ? " Seules celles-ci peuvent accompagner une publication." : ""}`
      : ""
  ].filter(Boolean).join("\n");
}
