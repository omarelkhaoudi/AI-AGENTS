// When an agent's action waits for a person's validation (cahier des charges
// plateforme, section 9: « l'automatisation se configure par action et par
// seuil »). The direction holds a tool for validation in the agent's settings
// (agent-config.js), and may let it run alone up to an amount. No import here:
// agent-team.js and agent-config.js both read it.

// The amount an action is about, read from its arguments: what a threshold of
// automatic execution is held against. Null when it names none.
const AMOUNT_ARGUMENTS = Object.freeze(["montant", "amount", "montant_ttc", "total", "prix", "prix_unitaire", "valeur"]);

export function actionAmount(args) {
  for (const key of AMOUNT_ARGUMENTS) {
    const raw = args?.[key];
    if (raw === undefined || raw === null || raw === "") {
      continue;
    }
    const value = Number(String(raw).replace(/\s/g, "").replace(",", "."));
    if (Number.isFinite(value)) {
      return Math.abs(value);
    }
  }
  return null;
}

// Whether a call waits for validation: the tool is held, unless the direction
// let it run alone up to an amount and this call stays within it. A call that
// states no amount waits.
export function needsValidation(settings, tool, args) {
  if (!(settings?.heldTools ?? []).includes(tool)) {
    return false;
  }
  const threshold = settings.heldThresholds?.[tool];
  const amount = actionAmount(args);
  return !(typeof threshold === "number" && amount !== null && amount <= threshold);
}

// Whether a tool states an amount the threshold can be held against.
export function toolHasAmount(tool) {
  const properties = tool?.parameters?.properties ?? {};
  return AMOUNT_ARGUMENTS.some((key) => Object.hasOwn(properties, key));
}
