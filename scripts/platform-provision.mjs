import { loadDotEnvIfPresent } from "../src/load-dotenv.js";
import { createPostgresPlatformStore } from "../src/platform/postgres-store.js";
import { COMPANY_STATUSES } from "../src/platform/companies.js";
import { createProvisioningService, graceDaysFromEnv } from "../src/platform/provisioning.js";

// The portal's side of the creation queue, run inside the portal's container by
// the creation service (scripts/provision.sh) and by the platform's
// administration:
//
//   claim                   the oldest job: its number, then the arguments of
//                           scripts/tenant.sh, separated by NUL; nothing when
//                           the queue is empty
//   done <n> [--url=<https://…>]   the job went well (the cockpit's address
//                           for a creation)
//   fail <n> --reason=<…>   the job failed
//   sweep                   trials over → payment pending; payment pending past
//                           the grace days (PLATFORM_GRACE_DAYS) → suspended
//   status <slug> <état>    set by the administration (active once paid…)
//   requeue <slug>          a failed creation back in the queue
//   jobs [--status=failed]  the queue
loadDotEnvIfPresent();

const [command, first, second] = process.argv.slice(2);
function option(name) {
  const prefix = `--${name}=`;
  const found = process.argv.find((argument) => argument.startsWith(prefix));
  return found === undefined ? undefined : found.slice(prefix.length);
}

const COMMANDS = ["claim", "done", "fail", "sweep", "status", "requeue", "jobs"];
if (!COMMANDS.includes(command)) {
  console.error(`Usage : npm run platform:provision -- ${COMMANDS.join(" | ")} (voir l'en-tête du script).`);
  console.error(`États : ${Object.keys(COMPANY_STATUSES).filter((key) => key !== "provisioning").join(", ")}`);
  process.exit(1);
}
const databaseUrl = process.env.PLATFORM_DATABASE_URL?.trim();
if (!databaseUrl) {
  console.error("PLATFORM_DATABASE_URL manque : cette commande lit et écrit dans la base du portail.");
  process.exit(1);
}

const store = await createPostgresPlatformStore({ connectionString: databaseUrl });
const provisioning = createProvisioningService({ store, graceDays: graceDaysFromEnv() });
const jobNumber = () => {
  const number = Number.parseInt(first ?? "", 10);
  if (!Number.isInteger(number) || number < 1) {
    throw Object.assign(new Error("Numéro de travail manquant."), { code: "JOB_UNKNOWN" });
  }
  return number;
};

try {
  if (command === "claim") {
    const claimed = await provisioning.claim();
    if (claimed) {
      process.stdout.write([String(claimed.job.id), ...claimed.args].join("\0"));
    }
  } else if (command === "done") {
    const company = await provisioning.finish(jobNumber(), { cockpitUrl: option("url") ?? null });
    console.log(`Travail ${first} terminé : ${company.slug}, ${COMPANY_STATUSES[company.status]}.`);
  } else if (command === "fail") {
    await provisioning.fail(jobNumber(), option("reason") ?? "");
    console.log(`Travail ${first} noté en échec.`);
  } else if (command === "sweep") {
    for (const change of await provisioning.sweep()) {
      console.log(`${change.slug} : ${COMPANY_STATUSES[change.status]}.`);
    }
  } else if (command === "status") {
    const company = await provisioning.setStatus(first, second);
    console.log(`${company.slug} : ${COMPANY_STATUSES[company.status]}.`);
  } else if (command === "requeue") {
    const job = await provisioning.requeue(first);
    console.log(`Création de ${first} remise dans la file (travail ${job.id}).`);
  } else {
    const jobs = await provisioning.jobs({ status: option("status") ?? null });
    for (const job of jobs) {
      console.log(`${job.id} — ${job.slug} — ${job.kindLabel} — ${job.status} — essais ${job.attempts} — ${job.createdAt}${job.error ? ` — ${job.error}` : ""}`);
    }
    if (jobs.length === 0) {
      console.log("File vide.");
    }
  }
} catch (error) {
  console.error(error.code ? `Refusé : ${error.message}` : error);
  process.exitCode = 1;
} finally {
  await store.close();
}
