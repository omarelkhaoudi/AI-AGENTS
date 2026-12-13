import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// What the cockpit's pages need from the browser libraries, copied from
// node_modules into src/frontend and committed there, like styles.css: the
// cockpit then runs without a build step and without internet (no CDN, no
// font fetched from another site).
//
//   npm run vendor
//
// - src/frontend/fonts/   Inter (Latin) and Noto Sans Arabic, variable, woff2
// - src/frontend/vendor/  Chart.js (the dashboard's charts)
// - the icon sprite of index.html, rebuilt from Lucide: one <symbol> per name
//   of ICONS below. To add an icon, add its line and run the script.
// - the portal's own small sprite (src/platform/frontend/index.html), from
//   PORTAL_ICONS. The portal serves the same font files (platform/server.js).

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const modules = join(root, "node_modules");
const frontend = join(root, "src", "frontend");

const COPIES = [
  ["@fontsource-variable/inter/files/inter-latin-opsz-normal.woff2", "fonts/inter-latin.woff2"],
  ["@fontsource-variable/inter/files/inter-latin-ext-opsz-normal.woff2", "fonts/inter-latin-ext.woff2"],
  ["@fontsource-variable/inter/LICENSE", "fonts/LICENSE-inter.txt"],
  ["@fontsource-variable/noto-sans-arabic/files/noto-sans-arabic-arabic-wght-normal.woff2", "fonts/noto-sans-arabic.woff2"],
  ["@fontsource-variable/noto-sans-arabic/LICENSE", "fonts/LICENSE-noto-sans-arabic.txt"],
  ["chart.js/dist/chart.umd.min.js", "vendor/chart.umd.min.js"],
  ["chart.js/LICENSE.md", "vendor/LICENSE-chart.js.md"]
];

// The cockpit's name for an icon → its name in Lucide (lucide.dev/icons).
export const ICONS = Object.freeze({
  sparkles: "sparkles", layout: "layout-dashboard", "check-circle": "circle-check", check: "check", x: "x",
  file: "file-text", receipt: "receipt-text", users: "users", "user-check": "user-check", user: "user",
  image: "image", paperclip: "paperclip", mic: "mic", send: "send", sun: "sun", moon: "moon", monitor: "monitor",
  clock: "clock", alert: "triangle-alert", trend: "trending-up", "trend-down": "trending-down", wallet: "wallet",
  package: "package", cart: "shopping-cart", megaphone: "megaphone", wrench: "wrench", scale: "scale",
  shield: "shield-check", refresh: "refresh-cw", chevron: "chevron-right", "chevron-down": "chevron-down",
  chevrons: "chevrons-up-down", history: "history", route: "route", more: "ellipsis", arrow: "arrow-right",
  "arrow-up-right": "arrow-up-right", "arrow-down-right": "arrow-down-right", link: "link", bulb: "lightbulb",
  plus: "plus", minus: "minus", chat: "message-circle", logout: "log-out", folder: "folder", database: "database",
  search: "search", bell: "bell", command: "command", sidebar: "panel-left", settings: "settings",
  building: "building-2", bot: "bot", boxes: "boxes", banknote: "banknote", card: "credit-card",
  "file-pen": "file-pen-line", files: "files", "folder-open": "folder-open", briefcase: "briefcase",
  "id-card": "id-card", hammer: "hammer", gauge: "gauge", target: "target", calendar: "calendar",
  filter: "list-filter", download: "download", upload: "upload", external: "external-link", eye: "eye",
  pencil: "pencil", trash: "trash-2", info: "info", "circle-alert": "circle-alert", "circle-x": "circle-x",
  menu: "menu", keyboard: "keyboard", languages: "languages", zap: "zap", inbox: "inbox", phone: "phone",
  mail: "mail", "map-pin": "map-pin", chart: "chart-column", "chart-line": "chart-line", table: "table-2", activity: "activity", layers: "layers",
  lock: "lock", help: "circle-help", home: "house", truck: "truck", coins: "coins", palette: "palette"
});

// The portal's name for an icon → its name in Lucide.
export const PORTAL_ICONS = Object.freeze({
  building: "building-2", users: "users", shield: "shield-check", logout: "log-out", plus: "plus", back: "arrow-left",
  mail: "mail", settings: "settings", open: "arrow-up-right", card: "credit-card", clock: "clock", lock: "lock",
  // The public page: what the platform does, and its question form.
  bot: "bot", file: "file-text", factory: "factory", wallet: "wallet", check: "check", message: "message-circle", forward: "arrow-right"
});

async function sprite(icons = ICONS, prefix = "i", indent = "        ") {
  const symbols = [];
  const missing = [];
  for (const [name, lucide] of Object.entries(icons)) {
    const svg = await readFile(join(modules, "lucide-static", "icons", `${lucide}.svg`), "utf8").catch(() => null);
    if (svg === null) {
      missing.push(`${name} → ${lucide}`);
      continue;
    }
    const inner = svg.replace(/<!--[\s\S]*?-->/g, "").replace(/^[\s\S]*?<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "").replace(/\s*\n\s*/g, "").trim();
    symbols.push(`${indent}<symbol id="${prefix}-${name}" viewBox="0 0 24 24">${inner}</symbol>`);
  }
  if (missing.length > 0) {
    throw new Error(`Icônes introuvables dans lucide-static : ${missing.join(", ")}`);
  }
  return symbols.join("\n");
}

for (const [from, to] of COPIES) {
  await mkdir(dirname(join(frontend, to)), { recursive: true });
  await copyFile(join(modules, from), join(frontend, to));
}

const page = join(frontend, "index.html");
const html = await readFile(page, "utf8");
const block = /(<svg width="0" height="0" style="position:absolute" aria-hidden="true">\s*<defs>\n)[\s\S]*?(\n\s*<\/defs>)/;
if (!block.test(html)) {
  throw new Error("Le bloc d'icônes de index.html est introuvable.");
}
const symbols = await sprite();
await writeFile(page, html.replace(block, (_, open, close) => `${open}${symbols}${close}`));

const portalPage = join(root, "src", "platform", "frontend", "index.html");
const portalHtml = await readFile(portalPage, "utf8");
const portalBlock = /(<svg class="sprite" aria-hidden="true" focusable="false">\n)[\s\S]*?(\n\s*<\/svg>)/;
if (!portalBlock.test(portalHtml)) {
  throw new Error("Le bloc d'icônes du portail est introuvable.");
}
const portalSymbols = await sprite(PORTAL_ICONS, "p", "      ");
await writeFile(portalPage, portalHtml.replace(portalBlock, (_, open, close) => `${open}${portalSymbols}${close}`));
console.log(`${COPIES.length} fichiers copiés, ${Object.keys(ICONS).length} icônes pour le cockpit, ${Object.keys(PORTAL_ICONS).length} pour le portail.`);
