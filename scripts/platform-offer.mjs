import { loadDotEnvIfPresent } from "../src/load-dotenv.js";
import { createPostgresPlatformStore } from "../src/platform/postgres-store.js";
import { AGENT_SCOPES, createOfferService } from "../src/platform/offers.js";

// The platform's offers, set without touching the code, on the server that runs
// the portal:
//
//   docker compose exec portal npm run platform:offer -- list
//   docker compose exec portal npm run platform:offer -- set starter --users=5 --trial-days=30
//   docker compose exec portal npm run platform:offer -- set atelier --label="Atelier" \
//        --agents=team --price=999 --users=5 --max-agents= --ai-budget=30 --trial-days=14
//   docker compose exec portal npm run platform:offer -- set enterprise --open=non
//
// An empty value (--users=) means « sans limite ». A change applies to the
// companies created after it; a company's cockpit keeps the limits it was made
// with until they are changed in its settings.
loadDotEnvIfPresent();

const [command, id] = process.argv.slice(2);
function option(name) {
  const prefix = `--${name}=`;
  const found = process.argv.find((argument) => argument.startsWith(prefix));
  return found === undefined ? undefined : found.slice(prefix.length);
}

const usage = () => {
  console.error("Usage :");
  console.error("  npm run platform:offer -- list");
  console.error("  npm run platform:offer -- set <id> [--label=<nom>] [--agents=<agents>] [--price=<DH par mois>] [--users=<n>] [--max-agents=<n>] [--ai-budget=<dollars par mois>] [--modules=commercial,production,finance,rh,marketing,administratif|tous] [--storage-mb=<Mo>] [--trial-days=<jours>] [--open=oui|non] [--position=<n>]");
  console.error(`Agents : ${Object.entries(AGENT_SCOPES).map(([key, scope]) => `${key} (${scope.label})`).join(", ")}. Une valeur vide : sans limite.`);
  process.exit(1);
};

if (!["list", "set"].includes(command) || (command === "set" && !id)) {
  usage();
}
const databaseUrl = process.env.PLATFORM_DATABASE_URL?.trim();
if (!databaseUrl) {
  console.error("PLATFORM_DATABASE_URL manque : cette commande lit et écrit dans la base du portail.");
  process.exit(1);
}

const show = (value, unit = "") => (value === null || value === undefined ? "sans limite" : `${value}${unit}`);
const line = (offer) =>
  `${offer.id} — ${offer.label} — ${offer.priceMad === null ? "prix sur devis" : `${offer.priceMad} DH/mois`} — ${AGENT_SCOPES[offer.agentScope]?.label ?? offer.agentScope}` +
  ` — utilisateurs ${show(offer.maxUsers)} — agents ${show(offer.maxAgents)} — IA ${show(offer.aiBudgetUsd, " $/mois")} — modules ${offer.modules?.join(", ") ?? "tous"} — stockage ${show(offer.storageMb, " Mo")}` +
  ` — essai ${offer.trialDays} j — ${offer.open ? "proposée" : "fermée"}`;

const store = await createPostgresPlatformStore({ connectionString: databaseUrl });
const offers = createOfferService({ store });
try {
  if (command === "list") {
    for (const offer of await offers.list()) {
      console.log(line(offer));
    }
  } else {
    const open = option("open");
    const saved = await offers.set(id, {
      label: option("label"),
      agentScope: option("agents"),
      priceMad: option("price"),
      maxUsers: option("users"),
      maxAgents: option("max-agents"),
      aiBudgetUsd: option("ai-budget"),
      modules: option("modules"),
      storageMb: option("storage-mb"),
      trialDays: option("trial-days"),
      open: open === undefined ? undefined : ["oui", "yes", "true"].includes(open.toLowerCase()) ? true : ["non", "no", "false"].includes(open.toLowerCase()) ? false : open,
      position: option("position")
    });
    console.log(`Offre enregistrée : ${line(saved)}`);
  }
} catch (error) {
  console.error(error.code ? `Refusé : ${error.message}` : error);
  process.exitCode = 1;
} finally {
  await store.close();
}
