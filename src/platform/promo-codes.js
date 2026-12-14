import { AccountError } from "./accounts.js";

// The codes the platform hands out for a longer free trial (« TEST30 » : a
// month to try the cockpit). The platform's administrators make them, each
// with its days of trial and, if wanted, a number of uses and a last day. The
// person types it when creating a company: that company's trial lasts the
// code's days where they are more than its offer's.
//
// A code changes the trial and nothing else: the offer, its limits and its
// price stay those the company chose.

export const MAX_PROMO_TRIAL_DAYS = 365;
const CODE = /^[A-Z0-9][A-Z0-9-]{2,23}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_NOTE = 200;

// « test30 », « Test-30 » → « TEST30 », « TEST-30 »: a code is read whatever
// its case and the spaces around it. Null when it is not one.
export function readPromoCode(value) {
  const code = String(value ?? "").trim().toUpperCase();
  return CODE.test(code) ? code : null;
}

function whole(value, label, { min, max, optional = false }) {
  if (optional && (value === null || value === undefined || value === "")) {
    return null;
  }
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) {
    throw new AccountError(`${label} : un nombre entier de ${min} à ${max}.`, "PROMO_INVALID");
  }
  return number;
}

// Why a code cannot be used now, or null when it can.
export function promoRefusal(code, now) {
  if (!code) {
    return "Ce code promo n'existe pas.";
  }
  if (!code.active) {
    return "Ce code promo n'est plus valable.";
  }
  if (code.expiresAt && code.expiresAt <= now.toISOString()) {
    return "Ce code promo a expiré.";
  }
  if (code.maxUses !== null && code.uses >= code.maxUses) {
    return "Ce code promo a déjà été utilisé autant de fois que prévu.";
  }
  return null;
}

// What the administration sees of a code.
function detail(code, now) {
  return {
    code: code.code,
    trialDays: code.trialDays,
    maxUses: code.maxUses,
    uses: code.uses,
    companies: code.companies ?? [],
    expiresAt: code.expiresAt,
    active: code.active,
    note: code.note ?? "",
    createdAt: code.createdAt,
    usable: promoRefusal(code, now) === null,
    state: promoRefusal(code, now) ?? "Valable"
  };
}

export function createPromoCodeService({ store, clock = () => new Date() }) {
  return Object.freeze({
    async list() {
      const now = clock();
      return (await store.listPromoCodes()).map((code) => detail(code, now));
    },

    // A new code. expiresOn is its last day (YYYY-MM-DD), valid to its end.
    async create(input = {}) {
      const code = readPromoCode(input.code);
      if (!code) {
        throw new AccountError("Le code : 3 à 24 lettres, chiffres ou tirets, par exemple TEST30.", "PROMO_INVALID");
      }
      const trialDays = whole(input.trialDays, "Jours d'essai", { min: 1, max: MAX_PROMO_TRIAL_DAYS });
      const maxUses = whole(input.maxUses, "Nombre d'utilisations", { min: 1, max: 100000, optional: true });
      let expiresAt = null;
      if (input.expiresOn !== null && input.expiresOn !== undefined && input.expiresOn !== "") {
        const day = String(input.expiresOn);
        const end = DAY.test(day) ? new Date(`${day}T23:59:59.999Z`) : null;
        if (!end || Number.isNaN(end.getTime()) || end.toISOString().slice(0, 10) !== day) {
          throw new AccountError("Dernier jour de validité : une date, ou rien pour un code sans date limite.", "PROMO_INVALID");
        }
        if (end <= clock()) {
          throw new AccountError("Le dernier jour de validité est déjà passé.", "PROMO_INVALID");
        }
        expiresAt = end.toISOString();
      }
      const note = String(input.note ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_NOTE);
      const saved = await store.createPromoCode({ code, trialDays, maxUses, expiresAt, note });
      if (!saved) {
        throw new AccountError(`Le code ${code} existe déjà.`, "PROMO_EXISTS", 409);
      }
      return detail(saved, clock());
    },

    // Stopped or started again: the companies that used it keep their trial.
    async setActive(value, active) {
      const code = readPromoCode(value);
      const saved = code ? await store.setPromoCodeActive(code, active === true) : null;
      if (!saved) {
        throw new AccountError("Ce code promo n'existe pas.", "PROMO_UNKNOWN", 404);
      }
      return detail(saved, clock());
    },

    // The code a person typed, if it can be used now: its days of trial.
    // Refused with the reason otherwise. Empty: no code, null.
    async usable(value) {
      if (value === null || value === undefined || String(value).trim() === "") {
        return null;
      }
      const code = readPromoCode(value);
      const found = code ? await store.findPromoCode(code) : null;
      const refusal = promoRefusal(found, clock());
      if (refusal) {
        throw new AccountError(refusal, "PROMO_REFUSED", 409);
      }
      return { code: found.code, trialDays: found.trialDays };
    }
  });
}
