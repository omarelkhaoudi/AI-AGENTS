import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { InMemoryRepository, buildApi } from "../src/index.js";
import { createSecurityConfig } from "../src/security/security-config.js";
import { generatePortalKeys, signPortalTicket } from "../src/security/portal-token.js";
import { createMemoryRightsBook, readExceptions, rightsFor } from "../src/security/rights.js";

// The rights of WhatsApp and the exceptions by person (cahier des charges
// WhatsApp, section 5): the company's conversations are the direction's
// unless the owner opens them; above a person's role, the owner gives or
// takes actions and agents, until a date if set; nothing read in a message
// changes a right. Invented people only.

const keys = generatePortalKeys();
const SAMIR = Object.freeze({ id: "compte-samir", email: "samir.exemple@exemple.ma", name: "Samir Exemple" });
const OWNER = Object.freeze({ id: "compte-direction", email: "direction@exemple.ma", name: "La Direction" });
const TODAY = "2026-12-20";

test("an exception gives or takes actions and agents above the role, for the person named whole, until its date", () => {
  const people = readExceptions([
    { person: "samir.exemple@exemple.ma", grant: { modules: { whatsapp: ["envoyer"] }, agents: ["finance", "director"] }, revoke: { modules: { pilotage: ["consulter"] }, agents: ["purchasing", "director"] }, until: "2026-12-31", note: "Remplace la direction pendant les congés" }
  ]);
  assert.deepEqual(people[0].grant, { modules: { whatsapp: ["envoyer"] }, agents: ["finance"] }, "the Director is everyone's");
  const state = { roles: {}, services: [], people };
  const base = rightsFor(state, "production", { principal: { name: "Karim Exemple", email: "karim@exemple.ma" }, today: TODAY });
  assert.equal(base.can("whatsapp"), false, "the conversations are the direction's by default");
  assert.equal(base.exception, null);

  const samir = rightsFor(state, "production", { principal: { name: "Samir Exemple", email: "SAMIR.exemple@exemple.ma" }, today: TODAY });
  assert.deepEqual(samir.modules.whatsapp, ["consulter", "envoyer"], "reading comes with any action");
  assert.equal(samir.can("pilotage"), false, "reading taken closes the module");
  assert.equal(samir.canUseAgent("finance"), true);
  assert.equal(samir.canUseAgent("purchasing"), false);
  assert.equal(samir.canUseAgent("director"), true);
  assert.equal(samir.can("atelier", "modifier"), true, "the rest of the role stays");
  assert.equal(samir.exception.note, "Remplace la direction pendant les congés");

  assert.equal(rightsFor(state, "production", { principal: SAMIR, today: "2027-01-01" }).can("whatsapp"), false, "past its date, the role's rights again");
  assert.equal(rightsFor(state, "admin", { principal: SAMIR, today: TODAY }).can("pilotage"), true, "the owner and the administrators keep everything");

  assert.throws(() => readExceptions([{ person: "Samir", grant: { modules: { whatsapp: ["consulter"] } } }]), /nom complet ou l'e-mail/);
  assert.throws(() => readExceptions([{ person: "Samir Exemple", grant: { modules: { parametres: ["consulter"] } } }]), (error) => error.code === "RIGHTS_TOO_HIGH");
  assert.throws(() => readExceptions([{ person: "Samir Exemple" }]), /rien n'est donné ni retiré/);
  assert.throws(() => readExceptions([{ person: "Samir Exemple", grant: { agents: ["finance"] } }, { person: "samir exemple", grant: { agents: ["hr"] } }]), /deux exceptions/);
  assert.throws(() => readExceptions([{ person: "Samir Exemple", grant: { agents: ["finance"] }, until: "31/12/2026" }]), /AAAA-MM-JJ/);
});

test("the WhatsApp conversations open to whom the owner gives them, the prepared messages stay with the clients, and only the owner sets an exception", async (t) => {
  const rightsBook = createMemoryRightsBook({ clock: () => new Date(`${TODAY}T10:00:00.000Z`) });
  const app = buildApi({
    repository: new InMemoryRepository(),
    rightsBook,
    portalPublicKey: keys.publicKey,
    security: createSecurityConfig({ NODE_ENV: "production", RATE_LIMIT_LOGIN_MAX: "100", DIRECTION_TWO_FACTOR: "off" })
  });
  t.after(() => app.close());
  const enter = async (account, role) => {
    const entered = await app.inject({ method: "POST", url: "/api/auth/portal", payload: { token: signPortalTicket({ account, company: "hkids", role, now: new Date() }, keys.privateKey) } });
    const token = JSON.parse(entered.body).token;
    return (options) => app.inject({ ...options, headers: { authorization: `Bearer ${token}` } });
  };
  const samir = await enter(SAMIR, "production");
  const owner = await enter(OWNER, "owner");

  const closed = await samir({ method: "GET", url: "/api/whatsapp" });
  assert.equal(closed.statusCode, 403);
  assert.equal(closed.json().details.module, "whatsapp");
  assert.equal((await samir({ method: "GET", url: "/api/whatsapp/drafts" })).statusCode, 200, "the messages to validate stay with « Clients et messages »");
  assert.equal((await samir({ method: "POST", url: "/api/whatsapp/send", payload: { to: "0600000000", message: "x" } })).statusCode, 403);
  assert.equal((await owner({ method: "GET", url: "/api/whatsapp" })).statusCode, 200);

  const refused = await samir({ method: "PUT", url: "/api/rights/people", payload: { people: [{ person: SAMIR.email, grant: { modules: { whatsapp: ["consulter"] } } }] } });
  assert.equal(refused.statusCode, 403, "no one gives themselves a right");

  const set = await owner({ method: "PUT", url: "/api/rights/people", payload: { people: [{ person: SAMIR.email, grant: { modules: { whatsapp: ["consulter"] } }, until: "2099-12-31", note: "Suit les messages pendant le salon" }] } });
  assert.equal(set.statusCode, 200);
  assert.equal((await samir({ method: "GET", url: "/api/whatsapp" })).statusCode, 200, "it applies at their next request");
  const me = (await samir({ method: "GET", url: "/api/auth/me" })).json();
  assert.equal(me.rights.exception.note, "Suit les messages pendant le salon");
  assert.deepEqual(me.rights.modules.whatsapp, ["consulter"]);

  assert.equal((await owner({ method: "PUT", url: "/api/rights/people", payload: { people: [{ person: "Samir", grant: { modules: { whatsapp: ["consulter"] } } }] } })).statusCode, 400);
  assert.equal((await owner({ method: "PUT", url: "/api/rights/people", payload: { people: [] } })).statusCode, 200);
  assert.equal((await samir({ method: "GET", url: "/api/whatsapp" })).statusCode, 403, "taken back at once");
});

test("no agent, gateway or integration code changes a right: only the owner's routes of the cockpit do", async () => {
  const root = join(import.meta.dirname, "..", "src");
  const files = [];
  const walk = async (dir) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory() && entry.name !== "frontend") {
        await walk(path);
      } else if (entry.name.endsWith(".js")) {
        files.push(path);
      }
    }
  };
  await walk(root);
  const writers = [];
  for (const path of files) {
    const source = await readFile(path, "utf8");
    if (/\brights\.(set|setServices|setExceptions)\(|\brightsBook\.(set|setServices|setExceptions)\(/.test(source)) {
      writers.push(path.slice(root.length + 1).replaceAll("\\", "/"));
    }
  }
  assert.deepEqual(writers, ["api/server.js"]);
  const server = await readFile(join(root, "api", "server.js"), "utf8");
  for (const call of server.matchAll(/rights\.(set|setServices|setExceptions)\(/g)) {
    const before = server.slice(Math.max(0, call.index - 600), call.index);
    assert.match(before, /app\.put\("\/api\/rights[^"]*", decisionRouteOptions\(\)/, "each change of a right is a route for the direction");
  }
});
