import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isolateDemoEnvironment } from "./demo/demo-company.js";

// The public demonstration's own process (cahier des charges de refonte,
// section 9): the cockpit of an invented company, open to anyone, read only.
// It runs beside the cockpits and shares nothing with them: no database, no
// key, no volume. Everything it shows is built in memory at start
// (demo/public-demo.js) and built again every night, so that its dates stay
// counted from today.
//
//   DEMO_PORT        the port it listens on (3200)
//   HOST             the address it listens on (127.0.0.1)
//   DEMO_SIGNUP_URL  where « Créer mon entreprise » leads (the portal's sign-up)
//   TRUST_PROXY      "true" behind the HTTPS proxy, to tell one visitor from another

// The workshop is in Casablanca: its days, and the hours its gestures are
// dated at, are Morocco's whatever the server's clock is set to.
process.env.TZ = "Africa/Casablanca";

const port = Number.parseInt(process.env.DEMO_PORT ?? "3200", 10);
const host = process.env.HOST ?? "127.0.0.1";
const trustProxy = process.env.TRUST_PROXY === "true";
// Only an https address (or a local one) is offered to the visitor.
const asked = String(process.env.DEMO_SIGNUP_URL ?? "").trim();
const signupUrl = /^(https:\/\/|http:\/\/(localhost|127\.0\.0\.1)[:/])/.test(asked) ? asked : null;
// Hour of Morocco at which the demonstration is built again.
const RENEWAL_HOUR = 4;

// Before the first module of the cockpit loads: its company is the
// demonstration's, and nothing of this machine's settings reaches it.
isolateDemoEnvironment(process.env, { settingsPath: join(tmpdir(), "le-gerant-demo", "aucune-fiche.json") });
const { createPublicDemo } = await import("./demo/public-demo.js");

const log = (line) => console.log(`${new Date().toISOString()} ${line}`);
let current = null;

// While the first demonstration is being filled (a dozen seconds), the page
// says so and tries again by itself; the routes answer that it is not ready.
const WAITING_PAGE = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="refresh" content="4"><meta name="robots" content="noindex, nofollow"><title>Le Gérant — démonstration</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0a1230;color:#fff;font:16px/1.5 system-ui,sans-serif;text-align:center}p{opacity:.8}</style></head><body><main><h1>La démonstration se prépare…</h1><p>Encore quelques secondes : la page se recharge toute seule.</p></main></body></html>`;

function answerWaiting(request, response) {
  const api = String(request.url ?? "").startsWith("/api/");
  response.writeHead(503, {
    "Content-Type": api ? "application/json; charset=utf-8" : "text/html; charset=utf-8",
    "Retry-After": "5",
    "Cache-Control": "no-store",
    "X-Robots-Tag": "noindex, nofollow"
  });
  response.end(api ? JSON.stringify({ error: "La démonstration se prépare. Réessayez dans un instant.", details: { code: "DEMO_NOT_READY" } }) : WAITING_PAGE);
}

const server = createServer((request, response) => {
  if (!current) {
    answerWaiting(request, response);
    return;
  }
  current.app.routing(request, response);
});

// A new demonstration takes the place of the old one once it is filled; if it
// cannot be built, the old one goes on and the next night tries again.
async function renew() {
  const began = Date.now();
  try {
    const next = await createPublicDemo({ signupUrl, trustProxy, log });
    const previous = current;
    current = next;
    log(`[demo] demonstration ready in ${((Date.now() - began) / 1000).toFixed(1)} s (${next.report?.done ?? 0} gestures, ${next.report?.failed ?? 0} failed)`);
    if (previous) {
      // Time for the answers on their way to finish on the old one.
      setTimeout(() => previous.close().catch((error) => log(`[demo] closing the previous demonstration: ${error.message}`)), 30_000).unref();
    }
  } catch (error) {
    log(`[demo] demonstration not built: ${error.stack ?? error.message}`);
    if (!current) {
      // Nothing to show at all: try again soon rather than wait for the night.
      setTimeout(renew, 60_000).unref();
    }
  }
}

function msUntilRenewal(now = new Date()) {
  const next = new Date(now);
  next.setHours(RENEWAL_HOUR, 0, 0, 0);
  if (next.getTime() <= now.getTime()) {
    next.setDate(next.getDate() + 1);
  }
  return next.getTime() - now.getTime();
}

function scheduleRenewal() {
  setTimeout(async () => {
    await renew();
    scheduleRenewal();
  }, msUntilRenewal()).unref();
}

server.listen(port, host, () => log(`[demo] listening on http://${host}:${port}`));
await renew();
scheduleRenewal();

// A new version replaces this one: the answers on their way finish first.
for (const signal of ["SIGTERM", "SIGINT"]) {
  process.once(signal, () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 10_000).unref();
  });
}
