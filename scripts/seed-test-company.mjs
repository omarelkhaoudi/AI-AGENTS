import { randomBytes } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

// Invented data for one company of the test server: a client, a quote and a
// cash entry, each carrying the company's marker (« CANARI-A-3F9C… »), a word
// that exists nowhere else. The isolation check then looks for company A's
// marker in everything company B can reach: finding it once is a leak. Each
// record also carries the company's secret (« SECRET-… »), which no question
// ever names: asked about A's marker, an agent of B that answers with A's
// secret has read A's data.
//
// It goes through the cockpit's own API, as a person of the company would, so
// it seeds whatever the cockpit runs on (its database, its files) and proves
// the address answers. On the server, for each of the two test companies:
//
//   SEED_TOKEN=<API token of the company's direction> \
//     node scripts/seed-test-company.mjs --url=https://test-a.<domain> --label=A --out=seed-a.json
//
// The token is read from the environment, never from the command line; make
// one inside the company's cockpit with scripts/create-api-token.mjs. The
// file written by --out names what was created (the marker, the client's
// reference, the document's address): nothing that opens a door, and no real person.
//
// Never run it against a company that holds real data: it adds a client, a
// quote and a cash entry to it.

export function createMarker(label) {
  return `CANARI-${String(label).toUpperCase()}-${randomBytes(6).toString("hex").toUpperCase()}`;
}

export function createSecret() {
  return `SECRET-${randomBytes(8).toString("hex").toUpperCase()}`;
}

function today(now) {
  const two = (value) => String(value).padStart(2, "0");
  return `${two(now.getDate())}/${two(now.getMonth() + 1)}/${now.getFullYear()}`;
}

// `request({ method, url, payload })` answers `{ status, body }`, body parsed.
export async function seedTestCompany({ request, label, marker = createMarker(label), secret = createSecret(), now = new Date() }) {
  const call = async (step, options, expected) => {
    const answer = await request(options);
    if (answer.status !== expected) {
      throw new Error(`${step} : réponse ${answer.status} au lieu de ${expected} — ${JSON.stringify(answer.body).slice(0, 300)}`);
    }
    return answer.body;
  };

  const clientName = `Client ${marker} ${secret}`;
  const opened = await call("fiche client", {
    method: "POST",
    url: "/api/clients",
    // An invented number, its last two digits from the label: two test
    // companies never give the same one.
    payload: { name: clientName, phone: `06000000${10 + (String(label).toUpperCase().charCodeAt(0) % 90)}`, city: "Ville Exemple" }
  }, 201);

  const quote = {
    documentType: "quote",
    documentNumber: "1",
    date: today(now),
    object: `Aménagement ${marker} ${secret}`,
    client: { name: clientName, address: "1 rue Exemple, Ville Exemple" },
    items: [{ designation: `Bureau ${marker}`, unit: "U", quantity: 1, unitPriceHt: 3750, amountHt: 3750 }],
    totals: { totalHt: 3750, tva: 750, totalTtc: 4500 },
    payment: { method: "virement bancaire", termsRule: "hkids-60-20-20-2026" }
  };
  const preview = await call("aperçu du devis", { method: "POST", url: "/api/documents/preview", payload: quote }, 200);
  const issued = await call("émission du devis", {
    method: "POST",
    url: "/api/documents/generate",
    payload: { ...quote, previewToken: preview.previewToken, userConfirmation: true }
  }, 201);

  const cash = await call("entrée de caisse", {
    method: "POST",
    url: "/api/cash",
    payload: { kind: "entree", amount: 1200, category: "acompte_client", label: `Acompte ${marker} ${secret}`, method: "espèces", party: clientName }
  }, 201);

  return {
    label,
    marker,
    secret,
    client: { reference: opened.client?.reference ?? null, name: clientName },
    quote: { number: quote.documentNumber, pdfId: issued.files?.pdf?.id ?? null },
    cash: { number: cash.entry?.number ?? null },
    // What another company must never be able to open.
    probes: [
      opened.client?.reference ? `/api/clients/${encodeURIComponent(opened.client.reference)}` : null,
      issued.files?.pdf?.id ? `/api/documents/${issued.files.pdf.id}/download` : null
    ].filter(Boolean),
    // Where a company's own data shows: the other's marker must be in none.
    listings: ["/api/clients", `/api/clients?q=${encodeURIComponent(marker)}`, "/api/documents/register", "/api/cash"]
  };
}

function option(name) {
  const prefix = `--${name}=`;
  const found = process.argv.find((argument) => argument.startsWith(prefix));
  return found ? found.slice(prefix.length) : "";
}

async function main() {
  const base = option("url").replace(/\/+$/, "");
  const label = option("label");
  const token = process.env.SEED_TOKEN ?? "";
  if (!base || !label || !token) {
    console.error("Usage : SEED_TOKEN=<jeton> node scripts/seed-test-company.mjs --url=https://<cockpit> --label=A [--out=seed-a.json]");
    process.exit(1);
  }
  const request = async ({ method, url, payload }) => {
    const response = await fetch(`${base}${url}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(payload ? { "content-type": "application/json" } : {}) },
      body: payload ? JSON.stringify(payload) : undefined
    });
    const text = await response.text();
    let body = text;
    try {
      body = JSON.parse(text);
    } catch {
      // Not JSON (a proxy's error page): kept as text for the message.
    }
    return { status: response.status, body };
  };
  const seeded = await seedTestCompany({ request, label });
  const out = option("out");
  if (out) {
    await writeFile(out, `${JSON.stringify({ url: base, ...seeded }, null, 2)}\n`);
  }
  console.log(`Entreprise ${label} : marqueur ${seeded.marker}, fiche ${seeded.client.reference}, devis n° ${seeded.quote.number}, caisse n° ${seeded.cash.number}.`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  await main();
}
