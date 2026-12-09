// The currency and the VAT rates a company issues its documents in
// (cahier des charges plateforme, Lot 1, section 3): set in its sheet, or in
// its instance's settings (COMPANY_CURRENCY, COMPANY_VAT_RATES); H-KIDS keeps
// the dirham and 20 %. A document is not issued while they are missing.
//
// Only currencies of two decimals are offered: every amount is computed and
// rounded to the cent. The franc CFA (no decimals) and the Tunisian dinar
// (three) wait for their own rounding.

// « ar »: the currency's nouns in Arabic, for the amount in words of an Arabic
// document (one, two, 3 to 10, 11 to 99), and the same for its cents.
export const CURRENCIES = Object.freeze({
  MAD: Object.freeze({ label: "Dirham marocain (DH)", symbol: "DH", one: "dirham", many: "dirhams", cent: "centime", cents: "centimes", ar: Object.freeze({ one: "درهم", two: "درهمان", few: "دراهم", acc: "درهما", cent: Object.freeze({ one: "سنتيم", two: "سنتيمان", few: "سنتيمات", acc: "سنتيما" }) }) }),
  EUR: Object.freeze({ label: "Euro (€)", symbol: "€", one: "euro", many: "euros", cent: "centime", cents: "centimes", ar: Object.freeze({ one: "يورو", two: "يورو", few: "يورو", acc: "يورو", cent: Object.freeze({ one: "سنت", two: "سنتان", few: "سنتات", acc: "سنتا" }) }) }),
  USD: Object.freeze({ label: "Dollar américain ($)", symbol: "$", one: "dollar", many: "dollars", cent: "cent", cents: "cents", ar: Object.freeze({ one: "دولار", two: "دولاران", few: "دولارات", acc: "دولارا", cent: Object.freeze({ one: "سنت", two: "سنتان", few: "سنتات", acc: "سنتا" }) }) })
});

export const MAX_VAT_RATES = 6;

export function currencyOf(code) {
  return CURRENCIES[String(code ?? "").trim().toUpperCase()] ?? null;
}

export class VatRatesError extends Error {
  constructor(message) {
    super(message);
    this.name = "VatRatesError";
    this.code = "VAT_RATES_INVALID";
  }
}

// « 20, 14, 10 » or [20, 14, 10] → [20, 14, 10]: percents from 0 to 100, two
// decimals at most, each once, the first the default; [] when none is given.
export function readVatRates(value) {
  const parts = Array.isArray(value)
    ? value.map((part) => String(part))
    : String(value ?? "").split(/[\s,;|]+/);
  const rates = [];
  for (const raw of parts.map((part) => part.trim().replace(/%$/, "").replace(",", ".")).filter(Boolean)) {
    const rate = Number(raw);
    if (!/^\d{1,3}(\.\d{1,2})?$/.test(raw) || rate > 100) {
      throw new VatRatesError(`Taux de TVA illisible : ${raw} (un pourcentage de 0 à 100, par exemple 20 ou 5.5).`);
    }
    if (!rates.includes(rate)) {
      rates.push(rate);
    }
  }
  if (rates.length > MAX_VAT_RATES) {
    throw new VatRatesError(`${MAX_VAT_RATES} taux de TVA au plus.`);
  }
  return rates;
}

// 0.2 for 20 %: the rate a document is computed with.
export function rateOfPercent(percent) {
  return Math.round(Number(percent) * 100) / 10000;
}

export function percentOfRate(rate) {
  return Math.round(Number(rate) * 10000) / 100;
}
