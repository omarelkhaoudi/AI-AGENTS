import { createHash } from "node:crypto";

// A company's payment plans, written as people say them: plans separated by
// « | » (or one per line), instalments by « ; », the first plan being the
// standard one:
//   « 50 % à la commande ; 50 % à la livraison | 100 % à la commande »
// Each instalment says what releases it, in the words below, and a plan adds
// up to 100 %. Nothing else is read: a plan that cannot be read is refused,
// with the reason, rather than printed on a document unagreed.

// What may release an instalment, in the words printed on the documents.
export const PAYMENT_CONDITION_WORDS = Object.freeze(["à la commande", "avant livraison", "à la livraison", "après installation"]);
export const MAX_PAYMENT_PLANS = 8;

const fold = (value) => value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

export class PaymentPlanError extends Error {
  constructor(message) {
    super(message);
    this.name = "PaymentPlanError";
    this.code = "PAYMENT_PLAN_INVALID";
  }
}

// ids: « index », the instance's settings as they always were (plan-1-60-20-20);
// « content », the company's sheet: the same plan keeps the same id whatever
// its place in the list, so a document that names it is always understood.
export function parsePaymentPlans(value, { ids = "index", source = "COMPANY_PAYMENT_PLANS" } = {}) {
  const plans = String(value ?? "").split(/[|\n]/).map((plan) => plan.trim()).filter(Boolean);
  if (plans.length === 0) {
    return null;
  }
  if (plans.length > MAX_PAYMENT_PLANS) {
    throw new PaymentPlanError(`${source} : ${MAX_PAYMENT_PLANS} échéanciers au plus.`);
  }
  const seen = new Set();
  return Object.freeze(plans.map((plan, index) => {
    const parts = plan.split(";").map((part) => part.trim()).filter(Boolean).map((part) => {
      const match = /^(\d{1,3})\s*%\s*(.+?)\.?$/.exec(part);
      const condition = match ? PAYMENT_CONDITION_WORDS.find((word) => fold(word) === fold(match[2])) : null;
      if (!match || !condition) {
        throw new PaymentPlanError(`${source} : « ${part} » n'est pas lisible. Écrire « 50 % à la commande », avec : ${PAYMENT_CONDITION_WORDS.join(", ")}.`);
      }
      return Object.freeze({ percent: Number(match[1]), condition });
    });
    const total = parts.reduce((sum, part) => sum + part.percent, 0);
    if (total !== 100) {
      throw new PaymentPlanError(`${source} : « ${plan} » fait ${total} % au lieu de 100 %.`);
    }
    const key = parts.map((part) => part.percent).join("/");
    const label = `${parts.map((part) => `${part.percent} % ${part.condition}`).join(" ; ")}.`;
    if (seen.has(label)) {
      throw new PaymentPlanError(`${source} : « ${label} » est écrit deux fois.`);
    }
    seen.add(label);
    return Object.freeze({
      id: ids === "content"
        ? `plan-${key.replace(/\//g, "-")}-${createHash("sha256").update(label).digest("hex").slice(0, 6)}`
        : `plan-${index + 1}-${key.replace(/\//g, "-")}`,
      key,
      label,
      standard: index === 0,
      parts: Object.freeze(parts)
    });
  }));
}

// The plans written back, one per line, as the sheet keeps them.
export function writePaymentPlans(plans) {
  return (plans ?? []).map((plan) => plan.label.replace(/\.$/, "")).join("\n");
}
