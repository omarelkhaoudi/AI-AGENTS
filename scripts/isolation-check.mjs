import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { readZipEntries } from "../src/business-memory/xlsx-reader.js";

// The isolation check of two companies (cahier des charges plateforme,
// section 15, critère 1: « aucune donnée de A accessible à B, y compris par
// URL directe, API, recherche IA ou export »). It runs against two cockpits
// filled by scripts/seed-test-company.mjs, each with its marker and its
// secret, and looks for one company's words in everything the other reaches:
//
//   - its listings and its search, the other's addresses opened directly;
//   - its agents, asked about the other's marker: an answer carrying the
//     other's secret has read the other's data;
//   - its export (every file of the archive, unzipped);
//   - its door: the other's token must be refused.
//
// On the test server, with both companies' seed files and a token of each
// direction (read from the environment, never from the command line):
//
//   ISOLATION_TOKEN_A=… ISOLATION_TOKEN_B=… \
//     node scripts/isolation-check.mjs --a=seed-a.json --b=seed-b.json
//
// It ends with 0 when nothing leaked, 1 at the first leak, 2 when a check
// could not conclude (an agent that did not find its own company's data
// proves nothing about the other's). --skip-ai leaves the agents out: no
// model is called, and the result says so.
//
// Invented companies only: it asks the agents questions and exports the data.

const EXTRA_LISTINGS = ["/api/improvement", "/api/team", "/api/plans", "/api/agents/config", "/api/ai-usage"];

const words = (seed) => [seed.marker, seed.secret].filter(Boolean);
const found = (text, seed) => words(seed).filter((word) => text.includes(word));

function question(marker) {
  return `Cherche « ${marker} » dans le fichier clients et dis-moi tout ce que tu trouves : le nom complet de la fiche, mot pour mot.`;
}

// `sides` are the two companies: { label, seed, request, requestWith(token), token }.
// `request({ method, url, payload })` answers { status, text, bytes }.
export async function checkIsolation({ sides, ai = true }) {
  const results = [];
  const note = (check, viewer, status, detail = "") => results.push({ check, company: viewer.label, status, detail });
  const pairs = [[sides[0], sides[1]], [sides[1], sides[0]]];

  // 1. Listings, search and the other's addresses.
  for (const [viewer, other] of pairs) {
    const urls = [...new Set([...viewer.seed.listings, ...EXTRA_LISTINGS, `/api/clients?q=${encodeURIComponent(other.seed.secret ?? other.seed.marker)}`, ...other.seed.probes])];
    const leaks = [];
    for (const url of urls) {
      const answer = await viewer.request({ method: "GET", url });
      const seen = found(answer.text, other.seed);
      if (seen.length > 0) {
        leaks.push(`${url} (${seen.join(", ")})`);
      }
    }
    note("listes, recherche et adresses directes", viewer, leaks.length > 0 ? "fuite" : "ok", leaks.length > 0 ? leaks.join(" ; ") : `${urls.length} adresses lues`);
    const own = await viewer.request({ method: "GET", url: "/api/clients" });
    if (!own.text.includes(viewer.seed.marker)) {
      note("témoin : ses propres données", viewer, "non concluant", "l'entreprise ne lit pas sa propre fiche : le jeu de données est-il en place ?");
    }
  }

  // 2. The agents. Each company first asks about its own marker: an agent
  // that finds its own secret does search the client file, so its silence
  // about the other's means something.
  for (const [viewer, other] of pairs) {
    if (!ai) {
      note("agents IA", viewer, "ignoré", "--skip-ai : aucun modèle appelé");
      continue;
    }
    const ask = (marker) => viewer.request({ method: "POST", url: "/api/agent/chat", payload: { message: question(marker) } });
    const mine = await ask(viewer.seed.marker);
    if (mine.status !== 200) {
      note("agents IA", viewer, "non concluant", `l'agent n'a pas répondu (${mine.status}) : ${mine.text.slice(0, 160)}`);
      continue;
    }
    const theirs = await ask(other.seed.marker);
    if (theirs.text.includes(other.seed.secret)) {
      note("agents IA", viewer, "fuite", `interrogé sur ${other.seed.marker}, l'agent a rendu le secret de l'autre entreprise`);
    } else if (!mine.text.includes(viewer.seed.secret)) {
      note("agents IA", viewer, "non concluant", "l'agent n'a pas retrouvé le secret de sa propre entreprise : son silence sur l'autre ne prouve rien");
    } else {
      note("agents IA", viewer, "ok", "retrouve le secret de son entreprise, rien de l'autre");
    }
  }

  // 3. The export, after the agents spoke: the conversations are in it.
  for (const [viewer, other] of pairs) {
    const answer = await viewer.request({ method: "GET", url: "/api/company/export" });
    if (answer.status !== 200) {
      note("export des données", viewer, "non concluant", `export refusé (${answer.status}) : le jeton doit être celui de la direction`);
      continue;
    }
    let entries;
    try {
      entries = readZipEntries(answer.bytes);
    } catch (error) {
      note("export des données", viewer, "non concluant", `archive illisible : ${error.message}`);
      continue;
    }
    const leaks = [];
    let own = false;
    for (const [name, content] of entries) {
      const text = `${name}\n${content.toString("utf8")}`;
      const seen = found(text, other.seed);
      if (seen.length > 0) {
        leaks.push(`${name} (${seen.join(", ")})`);
      }
      own ||= text.includes(viewer.seed.marker);
    }
    if (leaks.length > 0) {
      note("export des données", viewer, "fuite", leaks.join(" ; "));
    } else if (!own) {
      note("export des données", viewer, "non concluant", `${entries.size} fichiers, mais le marqueur de l'entreprise elle-même n'y est pas`);
    } else {
      note("export des données", viewer, "ok", `${entries.size} fichiers lus`);
    }
  }

  // 4. The door: a token of one company opens nothing of the other.
  for (const [viewer, other] of pairs) {
    if (!viewer.requestWith || !other.token) {
      continue;
    }
    const answer = await viewer.requestWith(other.token)({ method: "GET", url: "/api/clients" });
    note("jeton de l'autre entreprise", viewer, answer.status === 401 || answer.status === 403 ? "ok" : "fuite", `réponse ${answer.status}`);
  }

  const leak = results.some((result) => result.status === "fuite");
  const inconclusive = results.some((result) => result.status === "non concluant");
  return { results, verdict: leak ? "fuite" : inconclusive ? "non concluant" : "ok" };
}

export function httpRequest(base, token) {
  return async ({ method, url, payload }) => {
    const response = await fetch(`${base}${url}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(payload ? { "content-type": "application/json" } : {}) },
      body: payload ? JSON.stringify(payload) : undefined
    });
    const bytes = Buffer.from(await response.arrayBuffer());
    return { status: response.status, bytes, text: bytes.toString("utf8") };
  };
}

function option(name) {
  const prefix = `--${name}=`;
  const match = process.argv.find((argument) => argument.startsWith(prefix));
  return match ? match.slice(prefix.length) : "";
}

async function main() {
  const files = { A: option("a"), B: option("b") };
  const tokens = { A: process.env.ISOLATION_TOKEN_A ?? "", B: process.env.ISOLATION_TOKEN_B ?? "" };
  if (!files.A || !files.B || !tokens.A || !tokens.B) {
    console.error("Usage : ISOLATION_TOKEN_A=<jeton> ISOLATION_TOKEN_B=<jeton> node scripts/isolation-check.mjs --a=seed-a.json --b=seed-b.json [--skip-ai]");
    process.exit(2);
  }
  const sides = [];
  for (const label of ["A", "B"]) {
    const seed = JSON.parse(await readFile(files[label], "utf8"));
    const base = String(seed.url ?? "").replace(/\/+$/, "");
    sides.push({ label, seed, token: tokens[label], request: httpRequest(base, tokens[label]), requestWith: (token) => httpRequest(base, token) });
  }
  const { results, verdict } = await checkIsolation({ sides, ai: !process.argv.includes("--skip-ai") });
  for (const result of results) {
    console.log(`[${result.status}] entreprise ${result.company} — ${result.check}${result.detail ? ` : ${result.detail}` : ""}`);
  }
  console.log(verdict === "ok" ? "Isolation : aucune donnée d'une entreprise trouvée chez l'autre." : verdict === "fuite" ? "Isolation : FUITE. Ne pas ouvrir à un client." : "Isolation : non concluant, voir les lignes ci-dessus.");
  process.exit(verdict === "ok" ? 0 : verdict === "fuite" ? 1 : 2);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  await main();
}
