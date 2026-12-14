import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMemoryPlatformStore } from "../src/platform/memory-store.js";
import { createAccountService } from "../src/platform/accounts.js";
import { createCompanyService } from "../src/platform/companies.js";
import { createPlatformMailer, createTestInbox } from "../src/platform/mailer.js";

// The platform takes a domain name of its own (scripts/change-domain.sh): a
// server made of files, with a docker and a DNS that only write down what
// they are asked. Invented names only.

const hasShell = spawnSync("sh", ["-c", "command -v awk mktemp >/dev/null"], { encoding: "utf8" }).status === 0;
const OLD = "ancien.example";
const HERE = "203.0.113.7";

// A server as scripts/tenant.sh leaves it: H-KIDS' settings, two running
// companies, one stopped, one with an address of its own.
function server({ dns = {} } = {}) {
  const root = mkdtempSync(join(tmpdir(), "domaine-"));
  for (const directory of ["deploy/tenants-caddy", "deploy/tenant", "scripts", "bin"]) {
    mkdirSync(join(root, directory), { recursive: true });
  }
  for (const script of ["change-domain.sh", "tenant.sh"]) {
    cpSync(join("scripts", script), join(root, "scripts", script));
  }
  writeFileSync(join(root, "deploy/docker-compose.yml"), "services: {}\n");
  writeFileSync(join(root, "deploy/tenant/docker-compose.yml"), "services: {}\n");
  writeFileSync(join(root, "deploy/.env"), [
    "# Réglages inventés.",
    `DOMAIN="${OLD}"`,
    'POSTGRES_PASSWORD="invente-1"',
    `PORTAL_DOMAIN="portail.${OLD}"`,
    `PORTAL_URL="https://portail.${OLD}"`,
    'OPENAI_MODEL="gpt-6.2-sol"',
    ""
  ].join("\n"));
  const company = (slug, domain, { running = true } = {}) => {
    mkdirSync(join(root, "deploy/tenants", slug), { recursive: true });
    writeFileSync(join(root, "deploy/tenants", slug, ".env"), [
      `# Entreprise cliente « ${slug} ».`,
      `TENANT=${slug}`,
      `DOMAIN=${domain}`,
      "POSTGRES_PASSWORD=invente-2",
      `COMPANY_NAME="Atelier ${slug}"`,
      `PORTAL_URL=https://portail.${OLD}`,
      ""
    ].join("\n"));
    if (running) {
      writeFileSync(join(root, "deploy/tenants-caddy", `${slug}.caddy`), `# Atelier ${slug}\n${domain} {\n\timport cockpit\n\treverse_proxy ${slug}-app:3000 {\n\t\tlb_try_duration 30s\n\t}\n}\n`);
    }
  };
  company("atelier-un", `atelier-un.${OLD}`);
  company("atelier-deux", `atelier-deux.${OLD}`);
  company("arretee", `arretee.${OLD}`, { running: false });
  company("a-part", "cockpit.autre.example");

  // docker: each call on one line of a journal; the portal runs, on the new
  // version, and does not know « atelier-deux ».
  const tool = (name, body) => {
    writeFileSync(join(root, "bin", name), `#!/bin/sh\n${body}\n`);
    chmodSync(join(root, "bin", name), 0o755);
  };
  tool("docker", [
    `echo "$*" >> "${root.replaceAll("\\", "/")}/docker.log"`,
    'case "$*" in',
    '  *"ps --status running -q portal"*) echo portail ;;',
    '  *"move --slug=atelier-deux"*) echo "Refusé : Aucune entreprise « atelier-deux » dans le portail." >&2; exit 1 ;;',
    "esac"
  ].join("\n"));
  const names = { [OLD]: HERE, ...dns };
  tool("getent", [
    'case "$2" in',
    ...Object.entries(names).map(([name, address]) => `  ${name}) echo "${address} STREAM ${name}" ;;`),
    "  *) exit 2 ;;",
    "esac"
  ].join("\n"));
  const run = (...args) => spawnSync("sh", ["scripts/change-domain.sh", ...args], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, PATH: `${join(root, "bin")}${process.platform === "win32" ? ";" : ":"}${process.env.PATH}` }
  });
  const read = (path) => readFileSync(join(root, path), "utf8");
  const journal = () => (existsSync(join(root, "docker.log")) ? read("docker.log").trim().split("\n") : []);
  return { root, run, read, journal, close: () => rmSync(root, { recursive: true, force: true }) };
}

const NEW = ["--portal=nouveau.example", "--cockpit=hkids.nouveau.example", "--companies=nouveau.example"];
const READY = {
  "nouveau.example": HERE,
  "hkids.nouveau.example": HERE,
  "atelier-un.nouveau.example": HERE,
  "atelier-deux.nouveau.example": HERE,
  "arretee.nouveau.example": HERE
};

test("the change of domain refuses while a new name does not lead to this server, and writes nothing", { skip: !hasShell }, () => {
  const context = server({ dns: { ...READY, "atelier-un.nouveau.example": "198.51.100.9", "hkids.nouveau.example": undefined } });
  try {
    const before = context.read("deploy/.env");
    const refused = context.run(...NEW);
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /le DNS n'est pas prêt/);
    assert.match(refused.stderr, /atelier-un\.nouveau\.example → 198\.51\.100\.9 \(attendu : 203\.0\.113\.7\)/);
    assert.doesNotMatch(refused.stderr, /atelier-deux/);
    assert.equal(context.read("deploy/.env"), before);
    assert.deepEqual(context.journal(), []);

    for (const [args, message] of [
      [["--portal=https://nouveau.example", NEW[1], NEW[2]], /n'est pas un nom de domaine/],
      [["--portal=hkids.nouveau.example", NEW[1], NEW[2]], /ne peuvent pas avoir la même adresse/],
      [["--portal=atelier-un.nouveau.example", NEW[1], NEW[2]], /deux sites auraient l'adresse atelier-un\.nouveau\.example/]
    ]) {
      const wrong = context.run(...args);
      assert.equal(wrong.status, 1);
      assert.match(wrong.stderr, message);
    }
    assert.equal(context.read("deploy/.env"), before);
  } finally {
    context.close();
  }
});

test("--check says what would change and that the DNS is ready, and writes nothing", { skip: !hasShell }, () => {
  const context = server({ dns: READY });
  try {
    const before = context.read("deploy/.env");
    const checked = context.run(...NEW, "--check");
    assert.equal(checked.status, 0, checked.stderr);
    assert.match(checked.stdout, /le portail : https:\/\/portail\.ancien\.example → https:\/\/nouveau\.example/);
    assert.match(checked.stdout, /le cockpit de H-KIDS : https:\/\/ancien\.example → https:\/\/hkids\.nouveau\.example/);
    assert.match(checked.stdout, /atelier-un : https:\/\/atelier-un\.ancien\.example → https:\/\/atelier-un\.nouveau\.example/);
    assert.match(checked.stdout, /a-part : https:\/\/cockpit\.autre\.example \(inchangée\)/);
    assert.match(checked.stdout, /DNS prêt/);
    assert.match(checked.stdout, /rien n'a été écrit/);
    assert.equal(context.read("deploy/.env"), before);
    assert.deepEqual(context.journal(), []);
    assert.equal(existsSync(join(context.root, "deploy/tenants-caddy/_anciennes-adresses.caddy")), false);
  } finally {
    context.close();
  }
});

test("the change of domain rewrites the settings, the sites and the portal's addresses, then starts everything again", { skip: !hasShell }, () => {
  const context = server({ dns: READY });
  try {
    const done = context.run(...NEW);
    assert.equal(done.status, 0, done.stderr + done.stdout);

    // H-KIDS' settings: the four addresses, the rest untouched, a copy kept.
    assert.equal(context.read("deploy/.env"), [
      "# Réglages inventés.",
      'DOMAIN="hkids.nouveau.example"',
      'POSTGRES_PASSWORD="invente-1"',
      'PORTAL_DOMAIN="nouveau.example"',
      'PORTAL_URL="https://nouveau.example"',
      'OPENAI_MODEL="gpt-6.2-sol"',
      'TENANT_BASE_DOMAIN="nouveau.example"',
      ""
    ].join("\n"));
    const copies = readdirSync(join(context.root, "deploy")).filter((name) => name.startsWith(".env.avant-"));
    assert.equal(copies.length, 1);
    assert.match(context.read(`deploy/${copies[0]}`), /DOMAIN="ancien\.example"/);

    // Each company: its address and the portal's; its password stays.
    const one = context.read("deploy/tenants/atelier-un/.env");
    assert.match(one, /^DOMAIN=atelier-un\.nouveau\.example$/m);
    assert.match(one, /^PORTAL_URL=https:\/\/nouveau\.example$/m);
    assert.match(one, /^POSTGRES_PASSWORD=invente-2$/m);
    assert.match(context.read("deploy/tenants/arretee/.env"), /^DOMAIN=arretee\.nouveau\.example$/m);
    // An address of its own is kept; the way back to the portal follows.
    const own = context.read("deploy/tenants/a-part/.env");
    assert.match(own, /^DOMAIN=cockpit\.autre\.example$/m);
    assert.match(own, /^PORTAL_URL=https:\/\/nouveau\.example$/m);

    // One site per address: the companies' sites moved, the former addresses
    // in one file, which hands the webhooks on and sends the rest away.
    assert.match(context.read("deploy/tenants-caddy/atelier-un.caddy"), /^atelier-un\.nouveau\.example \{$/m);
    const former = context.read("deploy/tenants-caddy/_anciennes-adresses.caddy");
    const sites = [...former.matchAll(/^(\S+) \{$/gm)].map((match) => match[1]);
    assert.deepEqual(sites, ["portail.ancien.example", "ancien.example", "arretee.ancien.example", "atelier-deux.ancien.example", "atelier-un.ancien.example"]);
    assert.match(former, /^portail\.ancien\.example \{\n\tredir https:\/\/nouveau\.example\{uri\}\n\}$/m);
    assert.match(former, /^ancien\.example \{\n\timport cockpit\n\t@hooks path \/webhooks\/\*\n\thandle @hooks \{\n\t\treverse_proxy app:3000\n\t\}\n\thandle \{\n\t\tredir https:\/\/hkids\.nouveau\.example\{uri\}\n\t\}\n\}$/m);
    assert.match(former, /reverse_proxy atelier-un-app:3000/);
    assert.match(former, /^arretee\.ancien\.example \{\n\tredir https:\/\/arretee\.nouveau\.example\{uri\}\n\}$/m, "a stopped company has no cockpit for a webhook");
    assert.doesNotMatch(former, /autre\.example/);

    // The portal learns each cockpit's address before anything restarts; then
    // H-KIDS, the portal and Caddy, then each running company.
    const journal = context.journal();
    const moves = journal.filter((line) => line.includes("platform-company.mjs move"));
    assert.deepEqual(moves.map((line) => line.split("move ")[1]), [
      "--slug=hkids --url=https://hkids.nouveau.example",
      "--slug=arretee --url=https://arretee.nouveau.example",
      "--slug=atelier-deux --url=https://atelier-deux.nouveau.example",
      "--slug=atelier-un --url=https://atelier-un.nouveau.example"
    ]);
    const up = journal.indexOf("compose up -d");
    assert.ok(up > journal.indexOf(moves.at(-1)), "the main services start after the portal's list is written");
    const restarted = journal.slice(up + 1).filter((line) => / up -d$/.test(line)).map((line) => line.match(/-p tenant-(\S+)/)[1]);
    assert.deepEqual(restarted.sort(), ["a-part", "atelier-deux", "atelier-un"]);

    assert.match(done.stdout, /Non changé dans le portail :\n {2}atelier-deux : Refusé : Aucune entreprise « atelier-deux » dans le portail\./);
    assert.match(done.stdout, /Revenir en arrière : sh scripts\/change-domain\.sh --portal=portail\.ancien\.example --cockpit=ancien\.example --companies=ancien\.example/);

    // Asked again: nothing to do, nothing restarted.
    const calls = context.journal().length;
    const again = context.run(...NEW);
    assert.equal(again.status, 0);
    assert.match(again.stdout, /Rien à changer/);
    assert.equal(context.journal().length, calls);

    // And back: the former names are the server's again.
    const back = context.run("--portal=portail.ancien.example", "--cockpit=ancien.example", "--companies=ancien.example", "--no-dns-check");
    assert.equal(back.status, 0, back.stderr);
    assert.match(context.read("deploy/.env"), /^DOMAIN="ancien\.example"$/m);
    assert.match(context.read("deploy/tenants/atelier-un/.env"), /^DOMAIN=atelier-un\.ancien\.example$/m);
    assert.match(context.read("deploy/tenants-caddy/atelier-un.caddy"), /^atelier-un\.ancien\.example \{$/m);
    assert.match(context.read("deploy/tenants-caddy/_anciennes-adresses.caddy"), /^hkids\.nouveau\.example \{$/m);
  } finally {
    context.close();
  }
});

test("a portal that does not run, or runs the former version, stops the change before a line is written", { skip: !hasShell }, () => {
  const context = server({ dns: READY });
  try {
    const before = context.read("deploy/.env");
    writeFileSync(join(context.root, "bin/docker"), `#!/bin/sh\necho "$*" >> /dev/null\n`);
    const stopped = context.run(...NEW);
    assert.equal(stopped.status, 1);
    assert.match(stopped.stderr, /le portail ne tourne pas/);

    writeFileSync(join(context.root, "bin/docker"), `#!/bin/sh\ncase "$*" in\n  *"ps --status running"*) echo portail ;;\n  *"grep -q"*) exit 1 ;;\nesac\n`);
    const old = context.run(...NEW);
    assert.equal(old.status, 1);
    assert.match(old.stderr, /ancienne version/);
    assert.equal(context.read("deploy/.env"), before);
  } finally {
    context.close();
  }
});

test("the portal moves a company's cockpit to its new address, and notes it", async () => {
  const store = createMemoryPlatformStore();
  const inbox = createTestInbox();
  const accounts = createAccountService({ store, mailer: createPlatformMailer({ env: {}, inbox }), baseUrl: "https://portail.exemple.ma" });
  await accounts.signUp({ name: "Sara Benali", email: "sara@exemple.ma", password: "example-atelier-26" });
  const companies = createCompanyService({ store });
  await companies.link({ slug: "atelier-un", legalName: "Atelier Un SARL", country: "MA", sector: "fabrication", contactEmail: "contact@exemple.ma", cockpitUrl: "https://atelier-un.ancien.example", ownerEmail: "sara@exemple.ma" });

  const moved = await companies.move({ slug: "atelier-un", cockpitUrl: "https://atelier-un.nouveau.example/quelque/part" });
  assert.equal(moved.cockpitUrl, "https://atelier-un.nouveau.example");
  assert.equal((await store.findCompanyBySlug("atelier-un")).cockpitUrl, "https://atelier-un.nouveau.example");
  const [event] = await store.events({ type: "company_moved" });
  assert.deepEqual(event.metadata, { slug: "atelier-un", from: "https://atelier-un.ancien.example", to: "https://atelier-un.nouveau.example" });

  // The same address again: nothing to note.
  await companies.move({ slug: "atelier-un", cockpitUrl: "https://atelier-un.nouveau.example" });
  assert.equal((await store.events({ type: "company_moved" })).length, 1);

  await assert.rejects(companies.move({ slug: "inconnue", cockpitUrl: "https://x.nouveau.example" }), { code: "COMPANY_UNKNOWN" });
  await assert.rejects(companies.move({ slug: "atelier-un", cockpitUrl: "http://atelier-un.nouveau.example" }), { code: "URL_INVALID" });
  await assert.rejects(companies.move({ slug: "atelier-un", cockpitUrl: "pas une adresse" }), { code: "URL_INVALID" });
});
