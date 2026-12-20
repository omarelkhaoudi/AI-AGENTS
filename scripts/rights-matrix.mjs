// Writes the rights matrix as the cockpit applies it by default
// (src/security/rights.js), so the documentation never drifts from the code:
//   node scripts/rights-matrix.mjs > docs/whatsapp/MATRICE-DES-DROITS.md
// test/whatsapp-docs.test.js checks the file is the script's output.
import { ACTIONS, AGENT_LABELS, COMPANY_ROLE_LABELS, DEFAULT_DISCOUNT_LIMIT, DEFAULT_RIGHTS, FULL_ROLES, MODULES, SCOPES } from "../src/security/rights.js";

export function rightsMatrix() {
  const roles = [...FULL_ROLES, ...Object.keys(DEFAULT_RIGHTS)];
  const short = { consulter: "C", modifier: "M", supprimer: "S", exporter: "E", valider: "V", envoyer: "Env" };
  const cell = (role, module) => {
    if (FULL_ROLES.includes(role)) {
      return "tout";
    }
    const actions = DEFAULT_RIGHTS[role].modules[module] ?? [];
    return actions.length === 0 ? "—" : Object.keys(ACTIONS).filter((action) => actions.includes(action)).map((action) => short[action]).join(" ");
  };
  const lines = [
    "# Matrice des droits",
    "",
    "Ce que chaque rôle d'entreprise peut faire par défaut dans le cockpit et sur WhatsApp. Le fichier est produit par `node scripts/rights-matrix.mjs` à partir de `src/security/rights.js` : il dit ce que le serveur applique, et un test vérifie qu'il est à jour.",
    "",
    `Légende : ${Object.entries(short).map(([action, letter]) => `**${letter}** ${ACTIONS[action].toLowerCase()}`).join(", ")}. « tout » : toutes les actions. « — » : le module ne s'ouvre pas.`,
    "",
    `| Module | ${roles.map((role) => COMPANY_ROLE_LABELS[role]).join(" | ")} |`,
    `| --- | ${roles.map(() => "---").join(" | ")} |`,
    ...Object.entries(MODULES).map(([module, label]) => `| ${label} | ${roles.map((role) => cell(role, module)).join(" | ")} |`),
    "",
    "## Agents et périmètre",
    "",
    "| Rôle | Agents qu'il peut solliciter | Périmètre |",
    "| --- | --- | --- |",
    ...roles.map((role) => FULL_ROLES.includes(role)
      ? `| ${COMPANY_ROLE_LABELS[role]} | tous | ${SCOPES.entreprise} |`
      : `| ${COMPANY_ROLE_LABELS[role]} | ${DEFAULT_RIGHTS[role].agents.map((agent) => AGENT_LABELS[agent] ?? agent).join(", ")} | ${SCOPES[DEFAULT_RIGHTS[role].scope ?? "entreprise"]} |`),
    "",
    "## Ce qui s'ajoute aux défauts",
    "",
    "- **Le propriétaire ajuste chaque rôle** (Entreprise → Droits) : modules, actions, agents, périmètre. Les rôles Propriétaire et Administrateur restent entiers, et les paramètres leur restent réservés.",
    "- **Exceptions par personne** : au-dessus de son rôle, le propriétaire donne ou retire des actions et des agents à une personne nommée en entier, jusqu'à une date s'il le veut. Jamais les paramètres.",
    `- **Remise** : au-delà de ${DEFAULT_DISCOUNT_LIMIT} % par défaut, une remise attend la validation de la direction.`,
    "- **L'offre** de l'entreprise peut fermer un module, quel que soit le rôle.",
    "- **WhatsApp** : la messagerie de l'entreprise appartient à la direction tant que le propriétaire ne l'ouvre pas à un rôle ou à une personne. Les messages préparés par les agents restent dans le module Clients (centre de validation). Sur WhatsApp, le Gérant travaille dans les droits du compte relié au numéro.",
    "- **Ce qui ne change jamais un droit** : un message reçu sur WhatsApp, d'un client comme de l'équipe, ou une consigne donnée à un agent. Seules les routes du propriétaire dans le cockpit changent un droit, et chaque changement entre au journal.",
    ""
  ];
  return lines.join("\n");
}

if (process.argv[1]?.replaceAll("\\", "/").endsWith("scripts/rights-matrix.mjs")) {
  process.stdout.write(rightsMatrix());
}
