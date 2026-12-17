import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SITE_LANGUAGES, scriptDictionary, siteLanguage, translateHtml } from "./languages/index.js";
import { agentMedia } from "../agent/agent-photos.js";
import { avatarSvg, faceOf } from "../frontend/avatars.js";
import { IDENTITY_LABELS, LEGAL_PAGES, NOTICE, PRIVACY } from "./legal-texts.js";

// The portal's documents, as the server writes them: the page in each language
// at its own address, the legal pages, what search engines read, and the page
// of an address that does not exist.
//
// frontend/index.html holds three places the server fills: <!-- head --> (the
// title and what search engines and shared links read), <!-- languages --> (the
// other languages) and <!-- script --> (the words of the page's script).

const TEMPLATE = join(dirname(fileURLToPath(import.meta.url)), "frontend", "index.html");

const HEADS = Object.freeze({
  fr: {
    title: "Le Gérant — Votre équipe IA, votre bras droit",
    description: "Votre équipe, votre bras droit qui vous accompagne : pilotez votre entreprise avec des agents IA qui organisent vos opérations, surveillent vos finances et vous aident à décider.",
    lost: ["Cette page n'existe pas", "L'adresse a peut-être changé, ou contient une faute de frappe.", "Revenir à l'accueil"]
  },
  en: {
    title: "Le Gérant — Your AI team, your right hand",
    description: "Your team, the right hand at your side: run your business with AI agents that organise your operations, watch your finances and help you decide.",
    lost: ["This page does not exist", "The address may have changed, or contain a typing mistake.", "Back to the home page"]
  },
  ar: {
    title: "Le Gérant — فريقك من الذكاء الاصطناعي، ساعدك الأيمن",
    description: "فريقك وساعدك الأيمن الذي يرافقك: قُد شركتك مع فريق من وكلاء الذكاء الاصطناعي ينظّم عملياتك ويتابع ماليتك ويساعدك على اتخاذ القرار.",
    lost: ["هذه الصفحة غير موجودة", "ربما تغيّر العنوان أو يتضمن خطأً في الكتابة.", "العودة إلى الصفحة الرئيسية"]
  }
});

const HOMES = Object.freeze(Object.fromEntries(Object.values(SITE_LANGUAGES).map(({ code, home }) => [code, home])));

const escape = (value) => String(value ?? "").replace(/[&<>"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char]);

export function createPublicPages({ baseUrl, site }) {
  const origin = new URL(baseUrl).origin;
  let template = null;
  const source = async () => {
    if (template) return template;
    // A photo when one was given (src/frontend/visages), else the face drawn
    // in the cockpit; Le Gérant wears the logo until his photo comes.
    const media = await agentMedia();
    const of = (agent) => media[agent] ?? {};
    // A loop plays muted, on its own, and stops for those who ask for less motion (portail.js).
    const face = (agent, size, cls = "") => {
      const { loop, photo } = of(agent);
      const klass = cls ? ` class="${cls}"` : "";
      if (loop) {
        return `<video${klass} data-loop src="${loop}"${photo ? ` poster="${photo}"` : ""} width="${size}" height="${size}" autoplay muted loop playsinline preload="metadata" aria-hidden="true"></video>`;
      }
      return photo ? `<img${klass} src="${photo}" alt="" width="${size}" height="${size}" loading="lazy" decoding="async">` : null;
    };
    const talk = (agent, label) => (of(agent).talk ? `<button type="button" class="agent-talk" data-talk="${of(agent).talk}"><svg class="i" aria-hidden="true"><use href="#p-play"/></svg>${label}</button>` : "");
    template = (await readFile(TEMPLATE, "utf8")).replace(/\r\n/g, "\n")
      .replace(/<!-- face ([a-z_]+) -->/g, (_, agent) => face(agent, 72) ?? avatarSvg(faceOf(agent)))
      .replace(/<!-- photo director ([a-z-]+) (\d+) -->/g, (_, kind, size) => face("director", size, kind === "preview-face" ? "preview-face is-photo" : "")
        ?? `<img${kind === "preview-face" ? ' class="preview-face"' : ""} src="/logo.svg?v=3" alt="" width="${size}" height="${size}">`)
      .replace(/<!-- talk ([a-z_]+) -->/g, (_, agent) => talk(agent, "L'écouter se présenter"))
      .replace("<!-- character director -->", () => (of("director").loop || of("director").photo ? `<div class="hero-character">${face("director", 320)}</div>` : ""))
      .replace("<!-- welcome director -->", () => (of("director").welcome ? `<button type="button" class="button big quiet" data-talk="${of("director").welcome}"><svg class="i" aria-hidden="true"><use href="#p-play"/></svg>Écouter Le Gérant</button>` : ""));
    return template;
  };

  function head({ code, title, description, addresses }) {
    const language = siteLanguage(code);
    const here = addresses ? `${origin}${addresses[code]}` : null;
    return [
      `<title>${escape(title)}</title>`,
      `<meta name="description" content="${escape(description)}">`,
      ...(here ? [
        `<link rel="canonical" href="${here}">`,
        ...Object.keys(SITE_LANGUAGES).map((other) => `<link rel="alternate" hreflang="${other}" href="${origin}${addresses[other]}">`),
        `<link rel="alternate" hreflang="x-default" href="${origin}${addresses.fr}">`,
        '<meta property="og:type" content="website">',
        '<meta property="og:site_name" content="Le Gérant">',
        `<meta property="og:url" content="${here}">`,
        `<meta property="og:title" content="${escape(title)}">`,
        `<meta property="og:description" content="${escape(description)}">`,
        `<meta property="og:locale" content="${language.og}">`,
        `<meta property="og:image" content="${origin}/partage-${code}.png">`,
        '<meta property="og:image:width" content="1200">',
        '<meta property="og:image:height" content="630">',
        '<meta name="twitter:card" content="summary_large_image">'
      ] : []),
      `<link rel="preload" href="/fonts/${language.font}.woff2" as="font" type="font/woff2" crossorigin>`
    ].join("\n    ");
  }

  // Who the product is, for search engines. No price: the offers are still the
  // platform's to settle.
  function structured({ code, identity }) {
    const id = `${origin}/#organisation`;
    const data = {
      "@context": "https://schema.org",
      "@graph": [
        { "@type": "Organization", "@id": id, name: identity.legalName || "Le Gérant", url: `${origin}/`, logo: `${origin}/logo.png`, ...(identity.email ? { email: identity.email } : {}), ...(identity.phone ? { telephone: identity.phone } : {}) },
        { "@type": "SoftwareApplication", name: "Le Gérant", url: `${origin}${HOMES[code]}`, description: HEADS[code].description, applicationCategory: "BusinessApplication", operatingSystem: "Web", inLanguage: Object.keys(SITE_LANGUAGES), publisher: { "@id": id } }
      ]
    };
    return `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>`;
  }

  const languageLinks = (code, addresses) => `<nav class="languages" aria-label="Langue">${Object.values(SITE_LANGUAGES).map((entry) => `<a href="${addresses[entry.code]}" lang="${entry.code}" hreflang="${entry.code}" title="${entry.label}"${entry.code === code ? ' aria-current="true"' : ""}>${entry.short}</a>`).join("")}</nav>`;

  // The French page in a language: its texts, its direction, its legal pages.
  function inLanguage(html, code, addresses) {
    const { dir } = siteLanguage(code);
    return translateHtml(html.replaceAll("<!-- languages -->", languageLinks(code, addresses)), code)
      .replace('<html lang="fr">', `<html lang="${code}" dir="${dir}">`)
      .replaceAll(`href="${LEGAL_PAGES.notice.fr}"`, `href="${LEGAL_PAGES.notice[code]}"`)
      .replaceAll(`href="${LEGAL_PAGES.privacy.fr}"`, `href="${LEGAL_PAGES.privacy[code]}"`);
  }

  // A page without the portal's script: its bar, its foot, and what stands
  // between. Its links to the portal leave from the language's own address.
  async function plain({ code, title, description, addresses, main }) {
    const html = await source();
    const piece = (from, to) => html.slice(html.indexOf(from), html.indexOf(to, html.indexOf(from)) + to.length);
    const page = [
      html.slice(0, html.indexOf("<body")).replace(/\s*<script [^>]*><\/script>/g, ""),
      '<body data-layout="public">',
      '<div class="page">',
      piece('<header class="pubbar">', "</header>"),
      "<!-- main -->",
      piece('<footer class="land-foot">', "</footer>"),
      "</div>\n</body>\n</html>\n"
    ].join("\n");
    return inLanguage(page, code, addresses ?? HOMES)
      .replaceAll('href="#/', `href="${HOMES[code]}#/`)
      .replace("<!-- head -->", () => head({ code, title: `${title} — Le Gérant`, description, addresses }))
      .replace("<!-- script -->", "")
      .replace("<!-- main -->", () => main);
  }

  const paragraphs = (texts, fill) => (texts ?? []).map((text) => `<p>${fill(text)}</p>`).join("\n");
  const block = ({ title, text, list, after }, fill) => `<section><h2>${escape(title)}</h2>\n${paragraphs(text, fill)}${list ? `<ul>${list.map((line) => `<li>${fill(line)}</li>`).join("")}</ul>` : ""}${paragraphs(after, fill)}</section>`;
  const article = (title, content) => `<main class="legal"><div class="wrap"><h1>${escape(title)}</h1>\n${content}</div></main>`;

  return Object.freeze({
    // The portal itself. signedIn: a session's cookie came with the request,
    // so the public page is not drawn before the person's own (portail.css).
    async home(code, { signedIn = false } = {}) {
      const { identity } = await site.read();
      const html = inLanguage(await source(), code, HOMES)
        .replace("<!-- head -->", () => `${head({ code, title: HEADS[code].title, description: HEADS[code].description, addresses: HOMES })}\n    ${structured({ code, identity })}`)
        .replace("<!-- script -->", () => (code === "fr" ? "" : `<script src="/langues/${code}.js" defer></script>`));
      return signedIn ? html.replace("<html ", '<html data-entry="app" ') : html;
    },

    async notice(code) {
      const words = NOTICE[code];
      const { identity } = await site.read();
      const value = (id) => (id === "email" ? `<a href="mailto:${escape(identity.email)}">${escape(identity.email)}</a>` : `<bdi>${escape(identity[id])}</bdi>`);
      const filled = Object.entries(IDENTITY_LABELS).filter(([id]) => identity[id]);
      const editor = `<section><h2>${escape(words.editor)}</h2>${identity.legalName
        ? `<dl>${filled.map(([id, label]) => `<div><dt>${escape(label[code])}</dt><dd>${value(id)}</dd></div>`).join("")}</dl>`
        : `<p>${escape(words.pending)}</p>`}</section>`;
      const link = `<p><a href="${LEGAL_PAGES.privacy[code]}">${escape(PRIVACY[code].title)}</a></p>`;
      return plain({ code, title: words.title, description: words.description, addresses: LEGAL_PAGES.notice, main: article(words.title, `${editor}\n${words.blocks.map((entry) => block(entry, escape)).join("\n")}\n${link}`) });
    },

    async privacy(code) {
      const words = PRIVACY[code];
      const { identity } = await site.read();
      const contact = identity.email
        ? `<a href="mailto:${escape(identity.email)}">${escape(identity.email)}</a>`
        : `<a href="${HOMES[code]}#/bienvenue?voir=contact">${escape(words.contact)}</a>`;
      const company = identity.legalName ? `<bdi>${escape([identity.legalName, identity.address].filter(Boolean).join(", "))}</bdi>` : escape(words.nobody);
      const fill = (text) => escape(text).replace("{contact}", () => contact).replace("{company}", () => company).replace("{cndp}", () => `<bdi>${escape(identity.cndp)}</bdi>`);
      const blocks = words.blocks.map((entry) => block(entry, fill)).join("\n");
      return plain({ code, title: words.title, description: words.description, addresses: LEGAL_PAGES.privacy, main: article(words.title, `<p>${fill(words.intro)}</p><p>${fill(words.controller)}</p>\n${blocks}${identity.cndp ? `<p>${fill(words.cndp)}</p>` : ""}`) });
    },

    async lost(url) {
      const { code } = siteLanguage(/^\/(en|ar)(?=[/?]|$)/.exec(url)?.[1]);
      const [title, text, back] = HEADS[code].lost;
      return plain({ code, title, description: text, addresses: null, main: article(title, `<p>${escape(text)}</p><p><a class="button" href="${HOMES[code]}">${escape(back)}</a></p>`) });
    },

    script: (code) => `globalThis.PORTAL_TEXTS = ${JSON.stringify(scriptDictionary(code))};\n`,

    // Closed to search engines, the pages may still be read by them, and say
    // « noindex »: an address they may not read is one they may still list.
    async robots() {
      const { indexable } = await site.read();
      return `User-agent: *\nDisallow: /api/\n${indexable ? `\nSitemap: ${origin}/sitemap.xml\n` : ""}`;
    },

    sitemap() {
      const codes = Object.keys(SITE_LANGUAGES);
      const entries = [HOMES, LEGAL_PAGES.notice, LEGAL_PAGES.privacy].flatMap((addresses) => codes.map((code) => [
        "  <url>",
        `    <loc>${origin}${addresses[code]}</loc>`,
        ...codes.map((other) => `    <xhtml:link rel="alternate" hreflang="${other}" href="${origin}${addresses[other]}"/>`),
        "  </url>"
      ].join("\n")));
      return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${entries.join("\n")}\n</urlset>\n`;
    }
  });
}

// A name for a document's content: a browser that still has it is told so,
// and downloads nothing again. Weak, because the proxy compresses on the way.
export const etagOf = (content) => `W/"${createHash("sha1").update(content).digest("base64url")}"`;

export function notModified(request, etag) {
  return String(request.headers["if-none-match"] ?? "").split(",").some((value) => value.trim() === etag);
}
