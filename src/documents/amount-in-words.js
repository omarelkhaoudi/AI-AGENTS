// An amount in dirhams written out in French, as a Moroccan receipt or credit
// note states it: « Arrêté le présent reçu à la somme de : douze mille cinq
// cents dirhams ». The traditional spelling is used: hyphens between tens and
// units only, « et » before un and onze, « vingts » and « cents » plural only
// when nothing follows.

const UNITS = Object.freeze([
  "zéro", "un", "deux", "trois", "quatre", "cinq", "six", "sept", "huit", "neuf",
  "dix", "onze", "douze", "treize", "quatorze", "quinze", "seize", "dix-sept", "dix-huit", "dix-neuf"
]);
const TENS = Object.freeze(["", "", "vingt", "trente", "quarante", "cinquante", "soixante"]);

// 0 to 99.
function belowHundred(value, { final }) {
  if (value < 20) {
    return UNITS[value];
  }
  if (value < 70) {
    const ten = Math.floor(value / 10);
    const unit = value % 10;
    if (unit === 0) {
      return TENS[ten];
    }
    return unit === 1 ? `${TENS[ten]} et un` : `${TENS[ten]}-${UNITS[unit]}`;
  }
  if (value < 80) {
    return value === 71 ? "soixante et onze" : `soixante-${UNITS[value - 60]}`;
  }
  if (value === 80) {
    return final ? "quatre-vingts" : "quatre-vingt";
  }
  return `quatre-vingt-${UNITS[value - 80]}`;
}

// 0 to 999. final: nothing follows, so « cents » and « vingts » take their s.
function belowThousand(value, { final }) {
  const hundreds = Math.floor(value / 100);
  const rest = value % 100;
  const parts = [];
  if (hundreds === 1) {
    parts.push("cent");
  } else if (hundreds > 1) {
    parts.push(rest === 0 && final ? `${UNITS[hundreds]} cents` : `${UNITS[hundreds]} cent`);
  }
  if (rest > 0) {
    parts.push(belowHundred(rest, { final }));
  }
  return parts.join(" ");
}

export function integerInWords(value) {
  const number = Math.floor(Math.abs(Number(value)));
  if (!Number.isFinite(number)) {
    return "";
  }
  if (number === 0) {
    return UNITS[0];
  }
  const millions = Math.floor(number / 1_000_000);
  const thousands = Math.floor((number % 1_000_000) / 1000);
  const rest = number % 1000;
  const parts = [];
  if (millions > 0) {
    parts.push(`${belowThousand(millions, { final: true })} million${millions > 1 ? "s" : ""}`);
  }
  if (thousands > 0) {
    // « mille » never takes an s, and « un mille » is just « mille ».
    parts.push(thousands === 1 ? "mille" : `${belowThousand(thousands, { final: false })} mille`);
  }
  if (rest > 0) {
    parts.push(belowThousand(rest, { final: true }));
  }
  return parts.join(" ");
}

// 12500 → « douze mille cinq cents dirhams » ; 1250.5 → « mille deux cent
// cinquante dirhams et cinquante centimes ».
export function dirhamsInWords(value) {
  return amountInWords(value);
}

const DIRHAM_WORDS = Object.freeze({ one: "dirham", many: "dirhams", cent: "centime", cents: "centimes" });

// The same in the company's currency (src/company/currency.js): « douze mille
// euros », « un million d'euros », « mille dollars et cinquante cents ».
export function amountInWords(value, words = DIRHAM_WORDS) {
  const cents = Math.round(Math.abs(Number(value)) * 100);
  if (!Number.isFinite(cents)) {
    return "";
  }
  const units = Math.floor(cents / 100);
  const rest = cents % 100;
  const unit = units > 1 ? words.many : words.one;
  // « un million de dirhams », « deux millions d'euros ».
  const main = units > 0 && units % 1_000_000 === 0
    ? `${integerInWords(units)} ${/^[aeiouyéèh]/i.test(words.many) ? "d'" : "de "}${words.many}`
    : `${integerInWords(units)} ${unit}`;
  return rest > 0 ? `${main} et ${integerInWords(rest)} ${rest > 1 ? words.cents : words.cent}` : main;
}

// The same in Arabic, as a Moroccan receipt states it: « ألف ومائتا درهم »,
// « أربعة آلاف وخمسمائة درهم », « ألف وسبعمائة وثمانية وتسعون درهما وثمانون
// سنتيما ». The counted noun agrees with the number's last two figures: one
// and two have their own forms, 3 to 10 the plural, 11 to 99 the singular in
// the accusative, 100 and over the singular; « مائتا » before the noun.
// words: the currency's Arabic nouns (currency.js, its « ar » forms).

const AR_ONES = Object.freeze(["", "واحد", "اثنان", "ثلاثة", "أربعة", "خمسة", "ستة", "سبعة", "ثمانية", "تسعة", "عشرة"]);
const AR_TENS = Object.freeze(["", "عشرة", "عشرون", "ثلاثون", "أربعون", "خمسون", "ستون", "سبعون", "ثمانون", "تسعون"]);
const AR_HUNDREDS = Object.freeze(["", "مائة", "مائتان", "ثلاثمائة", "أربعمائة", "خمسمائة", "ستمائة", "سبعمائة", "ثمانمائة", "تسعمائة"]);
const AR_THOUSAND = Object.freeze({ one: "ألف", two: "ألفان", few: "آلاف", acc: "ألفا" });
const AR_MILLION = Object.freeze({ one: "مليون", two: "مليونان", few: "ملايين", acc: "مليونا" });
// The same before the currency's noun: « ألفا درهم », « خمسة عشر ألف درهم ».
const AR_THOUSAND_BEFORE_NOUN = Object.freeze({ one: "ألف", two: "ألفا", few: "آلاف", acc: "ألف" });
const AR_MILLION_BEFORE_NOUN = Object.freeze({ one: "مليون", two: "مليونا", few: "ملايين", acc: "مليون" });
const AR_DIRHAM = Object.freeze({ one: "درهم", two: "درهمان", few: "دراهم", acc: "درهما", cent: Object.freeze({ one: "سنتيم", two: "سنتيمان", few: "سنتيمات", acc: "سنتيما" }) });

function arabicBelowHundred(value) {
  if (value <= 10) {
    return AR_ONES[value];
  }
  if (value < 20) {
    return value === 11 ? "أحد عشر" : value === 12 ? "اثنا عشر" : `${AR_ONES[value - 10]} عشر`;
  }
  const unit = value % 10;
  const ten = AR_TENS[Math.floor(value / 10)];
  return unit === 0 ? ten : `${AR_ONES[unit]} و${ten}`;
}

// construct: a noun follows at once, so « مائتان » is « مائتا ».
function arabicBelowThousand(value, { construct = false } = {}) {
  const hundreds = Math.floor(value / 100);
  const rest = value % 100;
  const parts = [];
  if (hundreds > 0) {
    parts.push(hundreds === 2 && rest === 0 && construct ? "مائتا" : AR_HUNDREDS[hundreds]);
  }
  if (rest > 0) {
    parts.push(arabicBelowHundred(rest));
  }
  return parts.join(" و");
}

// The noun counted by a number: « ثلاثة آلاف », « خمسة عشر ألفا », « مائة ألف ».
function arabicNounFor(count, forms) {
  const rest = count % 100;
  if (rest >= 3 && rest <= 10) {
    return forms.few;
  }
  return rest >= 11 ? forms.acc : forms.one;
}

function arabicScale(count, forms) {
  if (count === 1) {
    return forms.one;
  }
  if (count === 2) {
    return forms.two;
  }
  return `${arabicBelowThousand(count, { construct: count % 100 === 0 })} ${arabicNounFor(count, forms)}`;
}

// construct: a noun follows the number (the currency).
export function integerInArabicWords(value, { construct = false } = {}) {
  const number = Math.floor(Math.abs(Number(value)));
  if (!Number.isFinite(number)) {
    return "";
  }
  if (number === 0) {
    return "صفر";
  }
  const millions = Math.floor(number / 1_000_000);
  const thousands = Math.floor((number % 1_000_000) / 1000);
  const rest = number % 1000;
  const parts = [];
  if (millions > 0) {
    parts.push(arabicScale(millions, construct && thousands === 0 && rest === 0 ? AR_MILLION_BEFORE_NOUN : AR_MILLION));
  }
  if (thousands > 0) {
    parts.push(arabicScale(thousands, construct && rest === 0 ? AR_THOUSAND_BEFORE_NOUN : AR_THOUSAND));
  }
  if (rest > 0) {
    parts.push(arabicBelowThousand(rest, { construct }));
  }
  return parts.join(" و");
}

// A number with its noun: « درهم واحد », « درهمان », « ثلاثة دراهم »,
// « ألف ومائتا درهم ».
function arabicCounted(count, forms) {
  if (count === 1) {
    return `${forms.one} واحد`;
  }
  if (count === 2) {
    return forms.two;
  }
  return `${integerInArabicWords(count, { construct: true })} ${arabicNounFor(count, forms)}`;
}

export function amountInArabicWords(value, words = AR_DIRHAM) {
  const cents = Math.round(Math.abs(Number(value)) * 100);
  if (!Number.isFinite(cents)) {
    return "";
  }
  const units = Math.floor(cents / 100);
  const rest = cents % 100;
  const main = units === 0 ? `صفر ${words.one}` : arabicCounted(units, words);
  return rest > 0 ? `${main} و${arabicCounted(rest, words.cent)}` : main;
}
