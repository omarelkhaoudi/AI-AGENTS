import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The monthly restore test (scripts/restore-test.sh) covers every company, not
// the pilot alone. A server made of files, with a docker that keeps a « dump »
// as the list of its tables: « name|rows ». Invented companies only.

const hasShell = spawnSync("sh", ["-c", "command -v awk mktemp tar gzip >/dev/null"], { encoding: "utf8" }).status === 0;
const STAMP = "2026-12-20_0300";
const TABLES = "clients|3\ndocuments|5\n";
const MANAGED = "postgresql://c_geree:motdepasse-invente@base.example:5433/c_geree?schema=public&sslmode=require";

function server() {
  const root = mkdtempSync(join(tmpdir(), "restauration-"));
  const write = (path, text) => {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  mkdirSync(join(root, "scripts"));
  cpSync("scripts/restore-test.sh", join(root, "scripts/restore-test.sh"));
  const archives = (folder) => {
    write(`${folder}/contenu/fichier.txt`, "essai");
    for (const name of ["documents", "data", "archive"]) {
      const made = spawnSync("tar", ["-czf", `${name}.tar.gz`, "contenu"], { cwd: join(root, folder) });
      assert.equal(made.status, 0);
    }
  };
  const backup = `deploy/backups/${STAMP}`;
  write(`${backup}/base.dump`, TABLES);
  write(`${backup}/portail.dump`, "accounts|2\n");
  archives(backup);
  write("live/hkids", TABLES);
  write("live/portail", "accounts|2\n");
  const company = (slug, { saved = TABLES, live = TABLES, running = true, url = "" } = {}) => {
    write(`deploy/tenants/${slug}/.env`, `TENANT=${slug}\nPOSTGRES_PASSWORD=invente\n${url ? `DATABASE_URL=${url}\n` : ""}`);
    write(`live/${slug}`, live);
    if (running) {
      write(`running/${slug}`, "");
    }
    if (saved !== null) {
      write(`${backup}/tenants/${slug}/base.dump`, saved);
      archives(`${backup}/tenants/${slug}`);
    }
  };
  const at = root.replaceAll("\\", "/");
  write("bin/docker", `#!/bin/sh
echo "$*" >> "${at}/docker.log"
all="$*"
slug=\${all#*-p tenant-}
slug=\${slug%% *}
case "$all" in
  *"ps --status running -q cockpit") [ ! -e "${at}/running/$slug" ] || echo cockpit ;;
  "exec restore-test-db dropdb"*) rm -f "${at}/essai" ;;
  "exec restore-test-db createdb"*) : > "${at}/essai" ;;
  "exec -i restore-test-db pg_restore"*)
    cat > "${at}/essai"
    if grep -q ABIMEE "${at}/essai"; then echo "pg_restore: error: invalide" >&2; exit 1; fi ;;
  "exec -i restore-test-db psql"*) cat >/dev/null; cat "${at}/essai" ;;
  "compose exec -T db psql"*) cat >/dev/null; cat "${at}/live/hkids" ;;
  "compose exec -T platform-db psql"*) cat >/dev/null; cat "${at}/live/portail" ;;
  "compose -p tenant-"*"exec -T company-db psql"*) cat >/dev/null; cat "${at}/live/$slug" ;;
  "run --rm -i"*"PGDATABASE=c_geree "*) cat >/dev/null; [ "$PGPASSWORD" = motdepasse-invente ] && cat "${at}/live/geree" ;;
esac
`);
  chmodSync(join(root, "bin/docker"), 0o755);
  const run = () => {
    const done = spawnSync("sh", ["../scripts/restore-test.sh"], {
      cwd: join(root, "deploy"),
      encoding: "utf8",
      env: { ...process.env, PATH: `${join(root, "bin")}${process.platform === "win32" ? ";" : ":"}${process.env.PATH}` }
    });
    return { status: done.status, out: done.stdout, err: done.stderr, journal: readFileSync(join(root, "docker.log"), "utf8").trim().split("\n") };
  };
  return { root, write, company, run, backup, close: () => rmSync(root, { recursive: true, force: true }) };
}

test("the restore test restores H-KIDS, the portal and every company, on a database of its own that it throws away", { skip: !hasShell }, (t) => {
  const place = server();
  t.after(place.close);
  place.company("atelier-un");
  place.company("geree", { url: MANAGED });
  const { status, out, err, journal } = place.run();
  assert.equal(status, 0, out + err);
  for (const name of ["H-KIDS", "portail", "atelier-un", "geree"]) {
    assert.match(out, new RegExp(`${name} : restauration réussie, \\d tables comparées`));
  }
  assert.match(out, /restauration réussie : sauvegarde 2026-12-20_0300 \(locale\), 4 bases restaurées/);
  assert.equal(journal.filter((line) => /pg_restore|dropdb|createdb/.test(line)).every((line) => line.includes("restore-test-db")), true, "nothing is restored, made or dropped on a live database");
  assert.match(journal.find((line) => line.startsWith("run -d")), /--network none/);
  assert.equal(journal.at(-1), "rm -f -v restore-test-db");
  assert.equal(journal.join("\n").includes("motdepasse-invente"), false, "the password is on no command line");
  assert.equal((out + err).includes("motdepasse-invente"), false);
});

test("one company whose backup is damaged, empty or missing fails the run, and the others are still checked", { skip: !hasShell }, (t) => {
  const place = server();
  t.after(place.close);
  place.company("a-abimee", { saved: "ABIMEE\n" });
  place.company("b-vide", { saved: "clients|0\n" });
  place.company("c-archive");
  place.write(`${place.backup}/tenants/c-archive/data.tar.gz`, "pas une archive");
  place.company("d-sans-base", { saved: "" });
  place.company("z-saine", { live: "clients|4\ndocuments|5\n" });
  const { status, out } = place.run();
  assert.equal(status, 1);
  assert.match(out, /ÉCHEC a-abimee : .*ne se restaure pas/);
  assert.match(out, /ÉCHEC b-vide : .* clients\(0\/3\) documents\(absente\/5\)/);
  assert.match(out, /ÉCHEC c-archive : .*data\.tar\.gz/);
  assert.match(out, /ÉCHEC d-sans-base : .*base absente ou vide/);
  assert.match(out, /z-saine : restauration réussie/, "a row written since the backup is normal");
  assert.match(out, /4 en échec, 3 restaurées/);
});

test("a dump that restores nothing at all is an error, not a success", { skip: !hasShell }, (t) => {
  const place = server();
  t.after(place.close);
  place.company("rien", { saved: "\n" });
  const { status, out } = place.run();
  assert.equal(status, 1);
  assert.match(out, /ÉCHEC rien : .*clients\(absente\/3\)/);
});

test("a running company the backup forgot is an error; a stopped one is said, with its last backup", { skip: !hasShell }, (t) => {
  const place = server();
  t.after(place.close);
  place.company("arretee", { saved: null, running: false });
  place.write("deploy/backups/2026-12-01_0300/tenants/arretee/base.dump", TABLES);
  place.company("sans-rien", { saved: null, running: false });
  const calm = place.run();
  assert.equal(calm.status, 0, calm.out + calm.err);
  assert.match(calm.out, /arretee : arrêtée, non vérifiée ; dernière sauvegarde sur le serveur : 2026-12-01_0300/);
  assert.match(calm.out, /ATTENTION sans-rien : arrêtée, et plus aucune sauvegarde/);

  // A disk that says when the company was opened: before the backup, then since.
  place.company("oubliee", { saved: null });
  const born = (date) => {
    place.write("bin/stat", `#!/bin/sh\necho ${Math.floor(Date.parse(date) / 1000)}\n`);
    chmodSync(join(place.root, "bin/stat"), 0o755);
  };
  born("2026-11-01T12:00:00Z");
  const forgotten = place.run();
  assert.equal(forgotten.status, 1);
  assert.match(forgotten.out, /ÉCHEC oubliee : .*n'est pas dans la sauvegarde/);
  born("2026-12-22T12:00:00Z");
  const recent = place.run();
  assert.equal(recent.status, 0, recent.out + recent.err);
  assert.match(recent.out, /oubliee : créée après la sauvegarde/);
  assert.equal(existsSync(join(place.root, "deploy/tenants/oubliee/.env")), true);
});
