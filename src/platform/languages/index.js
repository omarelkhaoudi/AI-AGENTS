import { PAGE_TEXTS, SCRIPT_TEXTS, SERVER_PATTERNS, SERVER_TEXTS } from "./texts.js";

// The portal in three languages (cahier des charges de refonte, section 10 :
// « prévoir une architecture multilingue : français, arabe et anglais »).
//
// The pages exist once, in French, in frontend/index.html. Each other language
// has its own address, so that a search engine and a shared link find it, and
// its page is the French one with every text replaced from texts.js: nothing
// is written twice, and a text without a translation stays in French instead
// of disappearing. The script of the page gets the rest from /langues/<xx>.js.
//
// To add a language: a line here, a column in texts.js, a version of the
// e-mails (email-texts.js) and of the legal pages (legal-texts.js).

export const SITE_LANGUAGES = Object.freeze({
  fr: Object.freeze({ code: "fr", label: "Français", short: "FR", dir: "ltr", home: "/", og: "fr_FR", column: 0, font: "inter-latin" }),
  en: Object.freeze({ code: "en", label: "English", short: "EN", dir: "ltr", home: "/en", og: "en_GB", column: 1, font: "inter-latin" }),
  ar: Object.freeze({ code: "ar", label: "العربية", short: "ع", dir: "rtl", home: "/ar", og: "ar_MA", column: 2, font: "noto-sans-arabic" })
});

// The language asked for, or French: never an error for a visitor.
export function siteLanguage(value) {
  return SITE_LANGUAGES[Object.hasOwn(SITE_LANGUAGES, String(value)) ? value : "fr"];
}

// The portal's address in a language, followed by « #/… ».
export function homeAddress(baseUrl, language) {
  const { home } = siteLanguage(language);
  return `${String(baseUrl).replace(/\/+$/, "")}${home}`;
}

const pageTexts = (code) => new Map(PAGE_TEXTS.map((line) => [line[0], line[siteLanguage(code).column]]));

const escapeText = (value) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escapeAttribute = (value) => escapeText(value).replace(/"/g, "&quot;");
const tidy = (value) => value.replace(/\s+/g, " ").trim();

const ATTRIBUTES = /(\s(?:aria-label|placeholder|alt|title)=")([^"]+)(")/g;

// A part of a page in another language: its texts and the attributes a person
// reads or hears. What stands between <!-- fr --> and <!-- /fr --> stays in
// French (the platform's administration).
export function translateHtml(html, code) {
  if (siteLanguage(code).code === "fr") {
    return html;
  }
  const texts = pageTexts(code);
  return html.split(/(<!-- fr -->[\s\S]*?<!-- \/fr -->)/).map((part) => {
    if (part.startsWith("<!-- fr -->")) {
      return part;
    }
    return part.replace(/<!--[\s\S]*?-->|<[^>]+>|[^<]+/g, (piece) => {
      if (piece.startsWith("<!--")) {
        return piece;
      }
      if (piece.startsWith("<")) {
        return piece.replace(ATTRIBUTES, (whole, before, value, after) => (texts.has(tidy(value)) ? `${before}${escapeAttribute(texts.get(tidy(value)))}${after}` : whole));
      }
      const said = texts.get(tidy(piece));
      return said === undefined ? piece : `${/^\s*/.exec(piece)[0]}${escapeText(said)}${/\s*$/.exec(piece)[0]}`;
    });
  }).join("");
}

// The texts of a part of a page that have no translation: the test reads it.
export function untranslated(html, code) {
  const texts = pageTexts(code);
  const missing = new Set();
  for (const part of html.split(/<!-- fr -->[\s\S]*?<!-- \/fr -->/)) {
    for (const match of part.replace(/<!--[\s\S]*?-->/g, "").matchAll(/\s(?:aria-label|placeholder|alt|title)="([^"]+)"|>([^<]+)(?=<)/g)) {
      const text = tidy(match[1] ?? match[2]);
      if (/\p{L}{2}/u.test(text) && !texts.has(text)) {
        missing.add(text);
      }
    }
  }
  return [...missing];
}

// What portail.js loads before it runs: the words it writes itself and those
// the server answers.
export function scriptDictionary(code) {
  const { column } = siteLanguage(code);
  return {
    texts: Object.fromEntries([...PAGE_TEXTS.filter(([text]) => SCRIPT_PAGE_TEXTS.has(text)), ...SERVER_TEXTS, ...SCRIPT_TEXTS].map((line) => [line[0], line[column]])),
    patterns: SERVER_PATTERNS.map((line) => [line[0], line[column]])
  };
}

// Words of the page the script writes too, or the server answers.
const SCRIPT_PAGE_TEXTS = new Set(["Vérification en cours…", "Production"]);
