import { composeLegalLine, parseLegalLine, readSettingsFileSync } from "./company-settings.js";
import { PAYMENT_CONDITION_WORDS, parsePaymentPlans } from "./payment-plans.js";
import { currencyOf, rateOfPercent, readVatRates } from "./currency.js";
import { firstNumber, parseNumbering, printedNumber } from "../documents/number-format.js";

// The company a cockpit works for. Each company of the SaaS has its own
// instance (deploy/tenants/). Its identity comes from that instance's
// settings (COMPANY_*), then from the sheet its direction keeps in the cockpit
// (company-settings.js, data/entreprise.json), which wins: the name and legal
// mentions printed on its documents, what the agents are told it does, the
// people who run it. A sheet saved applies at once (applyCompanySettings).
//
// Every value defaults to H-KIDS, the pilot company: an instance with no
// COMPANY_* setting and no sheet behaves exactly as before.

export const PILOT_COMPANY = Object.freeze({
  name: "H KIDS",
  shortName: "H-KIDS",
  addressLines: Object.freeze(["Adresse : DOUAR HARAKAT N 2153", "TASSELTANT SAADA MARRAKECH"]),
  email: "hkidsmaroc@gmail.com",
  phone: "0524018420",
  legalLine: "ICE:002635757000066 - IF 47322069 - RC 109155 - PATENTE 47952443 - CNSS 2305083 - www.hkids.store",
  footerMention: "Les produits H KIDS deviennent la propriété du client uniquement après le règlement intégral de la facture.",
  activity: "fabricant marocain de mobilier et d'aménagement sur mesure pour enfants",
  city: "Marrakech",
  // The line above the signatures of a quote, an order, a delivery note.
  tagline: "H-KIDS – Mobilier et aménagement sur mesure pour enfants.",
  leaders: Object.freeze(["Hiba", "Omar"]),
  // Its documents are in dirhams, at 20 % of VAT.
  currency: "MAD",
  vatRates: Object.freeze([20]),
  // What every commercial proposal must respect. The payment schedules here
  // are also the ones the documents accept.
  commercialRules: "Règles commerciales H KIDS à respecter dans toute proposition : échéanciers approuvés uniquement — 60 % à la commande / 20 % avant livraison / 20 % après installation (standard) ; en exception 50/30/20, 40/40/20 ou 100 % à la commande ; 50/50 seulement sur un bon de commande. Aucun autre échéancier. Toute remise ou promotion est soumise à la validation de la direction."
});

const MAX_FIELD = 400;

function read(env, key) {
  const value = typeof env[key] === "string" ? env[key].trim() : "";
  return value.slice(0, key === "COMPANY_RULES" ? 2000 : MAX_FIELD);
}

function list(value) {
  return value.split("|").map((part) => part.trim()).filter(Boolean);
}

// The plans, as written in COMPANY_PAYMENT_PLANS or in the sheet
// (payment-plans.js). A setting that cannot be read stops the cockpit at start,
// with the reason, rather than printing an unagreed schedule on a document.
export { PAYMENT_CONDITION_WORDS, parsePaymentPlans };

// « Règles commerciales X à respecter… »: what the agents are told of the plans.
function rulesText(name, plans) {
  return `Règles commerciales ${name} à respecter dans toute proposition : ${plans ? `échéanciers approuvés uniquement — ${plans.map((plan) => `${plan.label.replace(/\.$/, "")}${plan.standard ? " (standard)" : ""}`).join(" ; ou ")}. Aucun autre échéancier` : "seuls les échéanciers de paiement acceptés par le cockpit sont proposés"} ; toute remise ou promotion est soumise à la validation de la direction.`;
}

export function loadCompanyProfile(env = process.env) {
  const name = read(env, "COMPANY_NAME");
  if (!name) {
    return PILOT_COMPANY;
  }
  // Another company: nothing of H-KIDS is kept, what is not given stays empty
  // rather than borrowing the pilot's address or legal numbers.
  const plans = parsePaymentPlans(read(env, "COMPANY_PAYMENT_PLANS"));
  return Object.freeze({
    name,
    shortName: read(env, "COMPANY_SHORT_NAME") || name,
    addressLines: Object.freeze(list(read(env, "COMPANY_ADDRESS"))),
    email: read(env, "COMPANY_EMAIL"),
    phone: read(env, "COMPANY_PHONE"),
    legalLine: read(env, "COMPANY_LEGAL"),
    footerMention: read(env, "COMPANY_FOOTER") || `Les produits ${name} deviennent la propriété du client uniquement après le règlement intégral de la facture.`,
    activity: read(env, "COMPANY_ACTIVITY") || "entreprise marocaine",
    tagline: read(env, "COMPANY_TAGLINE") || tagline(read(env, "COMPANY_SHORT_NAME") || name, read(env, "COMPANY_ACTIVITY")),
    city: read(env, "COMPANY_CITY"),
    leaders: Object.freeze(list(read(env, "COMPANY_LEADERS"))),
    // Null: the pilot's plans (60/20/20 and its exceptions).
    paymentPlans: plans,
    commercialRules: read(env, "COMPANY_RULES") || rulesText(name, plans),
    // Empty when not given: its sheet must then say them before a document
    // is issued.
    currency: currencyOf(read(env, "COMPANY_CURRENCY")) ? read(env, "COMPANY_CURRENCY").toUpperCase() : "",
    vatRates: Object.freeze(vatRatesOf(read(env, "COMPANY_VAT_RATES")))
  });
}

function vatRatesOf(value) {
  try {
    return readVatRates(value);
  } catch {
    return [];
  }
}

function tagline(shortName, activity) {
  return activity ? `${shortName} – ${activity.charAt(0).toUpperCase()}${activity.slice(1)}.` : "";
}

// What the instance's settings say, before the sheet.
const BASE = loadCompanyProfile();
// The pilot's instance: H-KIDS, whatever its sheet later says of its name.
export const PILOT_INSTANCE = BASE === PILOT_COMPANY;
const IDENTIFIERS = Object.freeze(["ice", "if", "rc", "patente", "cnss", "website"]);

// The profile the sheet makes of the instance's: each field the sheet gives
// replaces the instance's; the mentions that carried the old name carry the
// new one.
export function profileWithSettings(base, settings = {}) {
  const fields = settings.fields ?? {};
  const given = (key) => (Object.hasOwn(fields, key) ? fields[key] : undefined);
  const name = given("name") ?? base.name;
  const shortName = given("shortName") ?? base.shortName;
  const identifiers = { ...parseLegalLine(base.legalLine) };
  for (const key of IDENTIFIERS) {
    if (given(key) !== undefined) {
      identifiers[key] = given(key);
    }
  }
  const renamed = (value) => (typeof value === "string" ? value.replaceAll(base.name, name).replaceAll(base.shortName, shortName) : value);
  return {
    ...base,
    name,
    shortName,
    addressLines: Object.freeze([...(given("addressLines") ?? base.addressLines)]),
    city: given("city") ?? base.city,
    email: given("email") ?? base.email,
    phone: given("phone") ?? base.phone,
    website: identifiers.website,
    identifiers: Object.freeze({ ...identifiers }),
    legalLine: IDENTIFIERS.some((key) => given(key) !== undefined) ? composeLegalLine(identifiers) : base.legalLine,
    activity: given("activity") ?? base.activity,
    tagline: given("tagline") ?? renamed(base.tagline),
    footerMention: given("footerMention") ?? renamed(base.footerMention),
    leaders: Object.freeze([...(given("leaders") ?? base.leaders)]),
    // The plans of the sheet (read when the cockpit starts, see
    // applyCompanySettings), else the instance's; the instance's then stay
    // known for the documents that named them.
    ...plansOf(base, fields, settings, name, renamed),
    bankName: given("bankName") ?? "",
    rib: given("rib") ?? "",
    printBankOnInvoices: given("printBankOnInvoices") === true,
    primaryColor: given("primaryColor") ?? null,
    logoFile: settings.logo?.file ?? null,
    // The look of the documents: a second colour (the stamp drawn from the
    // sheet), the typeface, and the stamp with the signature beside it.
    secondaryColor: given("secondaryColor") || null,
    fontFamily: given("fontFamily") || "sans",
    stampMode: given("stampMode") || "aucun",
    // The layout of the documents and their language.
    documentModel: given("documentModel") || "classique",
    documentLanguage: given("documentLanguage") || "fr",
    stampFile: settings.cachet?.file ?? null,
    signatureFile: settings.signature?.file ?? null,
    // How its documents are numbered (number-format.js); null: bare numbers.
    numbering: numberingOf(given("numbering")),
    // No order starts at the workshop before a first payment (workshop-book.js).
    depositBeforeProduction: given("depositBeforeProduction") === true,
    // How many days its conversations are kept; null: no purge.
    conversationRetentionDays: /^\d+$/.test(String(given("conversationRetentionDays") ?? "")) ? Number(given("conversationRetentionDays")) : null,
    // The currency and the VAT rates of its documents (the first the default).
    currency: given("currency") || base.currency || "",
    vatRates: Object.freeze([...(given("vatRates")?.length ? given("vatRates") : base.vatRates ?? [])]),
    // The sheet changed something: the agents' texts, written for the pilot,
    // are told the company's own words. The look of the documents is no word
    // of theirs.
    customized: Object.keys(fields).some((field) => !["secondaryColor", "fontFamily", "stampMode", "currency", "vatRates", "documentModel", "documentLanguage", "numbering", "conversationRetentionDays", "depositBeforeProduction"].includes(field)),
    pilot: PILOT_INSTANCE
  };
}

// Checked when saved: a sheet edited by hand that cannot be read numbers its
// documents plainly rather than stopping the cockpit.
function numberingOf(written) {
  try {
    return typeof written === "string" ? parseNumbering(written) : null;
  } catch {
    return null;
  }
}

function plansOf(base, fields, settings, name, renamed) {
  let sheetPlans = null;
  try {
    sheetPlans = typeof fields.paymentPlans === "string" ? parsePaymentPlans(fields.paymentPlans, { ids: "content", source: "Échéanciers de la fiche" }) : null;
  } catch {
    // Checked when saved: a sheet edited by hand that cannot be read keeps
    // the instance's plans rather than stopping the cockpit.
    sheetPlans = null;
  }
  const retired = [];
  for (const text of settings.retiredPaymentPlans ?? []) {
    try {
      retired.push(...(parsePaymentPlans(text, { ids: "content", source: "Échéanciers retirés" }) ?? []));
    } catch {
      // An old line that no longer reads names no document of this cockpit.
    }
  }
  if (sheetPlans && base.paymentPlans) {
    retired.push(...base.paymentPlans);
  }
  return {
    paymentPlans: sheetPlans ?? base.paymentPlans ?? null,
    retiredPaymentPlans: Object.freeze(retired),
    commercialRules: sheetPlans ? rulesText(name, sheetPlans) : renamed(base.commercialRules)
  };
}

const SETTINGS_PATH = typeof process.env.COMPANY_SETTINGS_PATH === "string" && process.env.COMPANY_SETTINGS_PATH.trim() !== "" ? process.env.COMPANY_SETTINGS_PATH.trim() : undefined;
const SETTINGS_AT_START = readSettingsFileSync(SETTINGS_PATH);

// The company of this cockpit, the same object for its whole life: a sheet
// saved changes its fields in place, so every reader sees the new ones.
export const COMPANY = profileWithSettings(BASE, SETTINGS_AT_START);

// The plans are read when the cockpit starts: the documents' rules, the
// agents' tools and the orders' plans are made of them then. A sheet saved with
// other plans says so (paymentPlansPending) until the next start.
const PLANS_AT_START = Object.freeze({ paymentPlans: COMPANY.paymentPlans, retiredPaymentPlans: COMPANY.retiredPaymentPlans, commercialRules: COMPANY.commercialRules });
const plansTextAtStart = typeof SETTINGS_AT_START.fields?.paymentPlans === "string" ? SETTINGS_AT_START.fields.paymentPlans : "";
COMPANY.paymentPlansPending = false;

export function applyCompanySettings(settings) {
  const next = profileWithSettings(BASE, settings);
  const plansText = typeof settings.fields?.paymentPlans === "string" ? settings.fields.paymentPlans : "";
  Object.assign(next, PLANS_AT_START, { paymentPlansPending: plansText !== plansTextAtStart });
  if (next.commercialRules === PLANS_AT_START.commercialRules && next.customized) {
    next.commercialRules = PLANS_AT_START.commercialRules.replaceAll(BASE.name, next.name);
  }
  for (const key of Object.keys(COMPANY)) {
    if (!Object.hasOwn(next, key)) {
      delete COMPANY[key];
    }
  }
  Object.assign(COMPANY, next);
  return COMPANY;
}

// What the instance's settings say, for the sheet first opened.
export function baseProfile() {
  return BASE;
}

// H-KIDS, the pilot, carries what it did before the cockpit (the numbers it
// issued by hand); another company starts with nothing of it.
export function isPilotCompany(company = COMPANY) {
  return company === PILOT_COMPANY || (company === COMPANY && PILOT_INSTANCE);
}

// The pilot as it always was: its agents' texts are written for it.
function asPilot(company) {
  return company === PILOT_COMPANY || (company.pilot === true && company.customized !== true);
}

// The notice the law 09-08 asks for wherever personal data is collected: who
// processes it, what for, and where to exercise one's rights. The CNDP number
// is printed only once the company has one (CNDP_NUMBER), never a blank to fill;
// the hosting country (DATA_HOSTING_COUNTRY) only when the instance states it.
export function privacyMention(company = COMPANY, env = process.env) {
  const setting = (key) => (typeof env[key] === "string" ? env[key].trim().slice(0, 60) : "");
  const cndp = setting("CNDP_NUMBER");
  const hosting = setting("DATA_HOSTING_COUNTRY");
  const contact = company.email ? ` : ${company.email}` : ` auprès de ${company.name}`;
  return `Loi 09-08 : ${company.name} traite vos données pour votre commande${hosting ? ` (hébergement : ${hosting})` : ""} ; droits d'accès, de rectification et d'opposition${contact}.${cndp ? ` Notifié à la CNDP, n° ${cndp}.` : ""}`;
}

export const PRIVACY_MENTION = privacyMention();

// The company's tag in the names of its document files (« devis_HKIDS_170_… »).
// The pilot keeps HKIDS, so every file it already issued is still found;
// another company gets its short name, in capitals and letters only.
export function companyFileTag(company = COMPANY) {
  if (company === PILOT_COMPANY || (company === COMPANY && PILOT_INSTANCE)) {
    return "HKIDS";
  }
  const tag = company.shortName.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/[^A-Z0-9]+/g, "").slice(0, 16);
  return tag || "DOC";
}

// Fixed for the life of the company (kept in its sheet the first time it is
// saved): a new name never hides the files already issued.
export const FILE_TAG = SETTINGS_AT_START.fileTag || companyFileTag(BASE);

// What a document must say of its company and the sheet does not: nothing is
// made up in its place (cahier des charges plateforme, sections 3 and 4).
export function missingForIssue(company = COMPANY) {
  const missing = [];
  if (!company.name) {
    missing.push("raison sociale");
  }
  if (!company.addressLines?.length) {
    missing.push("adresse");
  }
  if (!/^\d{15}$/.test(company.identifiers?.ice ?? parseLegalLine(company.legalLine).ice)) {
    missing.push("ICE");
  }
  if (!company.email && !company.phone) {
    missing.push("e-mail ou téléphone");
  }
  if (!currencyOf(company.currency)) {
    missing.push("devise");
  }
  if (!company.vatRates?.length) {
    missing.push("taux de TVA");
  }
  // The pilot's plans are its own: another company sets its plans first.
  if (company !== PILOT_COMPANY && company.pilot !== true && !company.paymentPlans) {
    missing.push(company.paymentPlansPending ? "échéanciers de paiement (enregistrés : redémarrer le cockpit pour les appliquer)" : "échéanciers de paiement");
  }
  return missing;
}

// The currency of the documents (the dirham until one is set), and the VAT
// rate a document takes when it states none: the first of the company's.
export function documentCurrency(company = COMPANY) {
  return currencyOf(company.currency) ?? currencyOf("MAD");
}

// A text written in dirhams, told in the company's currency: « 1 200 DH »
// becomes « 1 200 € », « dirhams » « euros ». Unchanged for a company in
// dirhams, H-KIDS among them.
export function currencyText(text, company = COMPANY) {
  const currency = documentCurrency(company);
  if (typeof text !== "string" || currency.symbol === "DH") {
    return text;
  }
  return text
    .replace(/(?<=[\s(\d>"'«])DH\b/g, currency.symbol)
    .replace(/\bdirhams\b/g, currency.many)
    .replace(/\bdirham\b/g, currency.one);
}

// The symbol the amounts of the company's pages and exports carry.
export function moneySymbol(company = COMPANY) {
  return documentCurrency(company).symbol;
}

export function defaultVatRate(company = COMPANY) {
  return company.vatRates?.length ? rateOfPercent(company.vatRates[0]) : 0.2;
}

// « la direction (Hiba, Omar) », or « la direction » when no name is given.
export function directionLabel(company = COMPANY) {
  return company.leaders.length > 0 ? `la direction (${company.leaders.join(", ")})` : "la direction";
}

// Who sends the messages the agents prepare.
export function senderName(company = COMPANY) {
  return company.leaders[0] ?? "la direction";
}

// The agents' instructions and tools are written for the pilot. Another
// company's instance has them told about itself: its name, what it does, who
// runs it and its commercial rules. Applied to every call to the model.
export function brandText(text, company = COMPANY) {
  if (asPilot(company) || typeof text !== "string") {
    return currencyText(text, company);
  }
  const where = company.city ? ` (${company.city})` : "";
  const leaders = [...company.leaders.map((name) => `« ${name} »`), "« la direction »"].join(", ");
  const examples = PILOT_EXAMPLES.reduce((written, [pilot, neutral]) => written.replaceAll(pilot, typeof neutral === "function" ? neutral(company) : neutral), text);
  return brandPlans(examples, company)
    .replaceAll("(« Hiba », « Omar », « la direction »)", `(${leaders})`)
    .replaceAll(PILOT_COMPANY.commercialRules, company.commercialRules)
    .replaceAll("H KIDS, fabricant marocain de mobilier et d'aménagement sur mesure pour enfants (Marrakech)", `${company.name}, ${company.activity}${where}`)
    .replaceAll("H KIDS (mobilier et aménagement sur mesure pour enfants, Marrakech)", `${company.name} (${company.activity}${company.city ? `, ${company.city}` : ""})`)
    .replaceAll("la direction (Hiba, Omar)", directionLabel(company))
    .replaceAll("(Hiba, Omar)", company.leaders.length > 0 ? `(${company.leaders.join(", ")})` : "")
    .replaceAll("Hiba", senderName(company))
    .replaceAll("H KIDS", company.name)
    .replaceAll("H-KIDS", company.shortName)
    .replace(/[\s\S]*/, (written) => currencyText(written, company));
}

// The examples of the agents' texts taken from the pilot's trade (its
// children's beds, its lacquer, its city), told for any company: an example
// shows the model what to do, and must not make it think it sells beds.
const PILOT_EXAMPLES = Object.freeze([
  ["« Lit nuage » ou « Aménagement chambre enfant »", "« Fourniture sur mesure » ou « Fabrication et pose »"],
  ["par exemple « lit nuage »", "par exemple « modèle standard »"],
  ["« Acompte 60 % lit cabane », « Laque blanche 5 L »", "« Acompte commande 170 », « Fournitures atelier »"],
  ["« j'ai payé 1 200 DH de laque à Sodipeint par chèque »", "« j'ai payé 1 200 DH de fournitures au fournisseur par chèque »"],
  ["« la peinture est bloquée, il manque la laque »", "« la finition est bloquée, il manque une fourniture »"],
  ["6 panneaux de MDF 18", "6 unités de matière"],
  ["0661…, Marrakech", (company) => `0661…${company.city ? `, ${company.city}` : ""}`],
  ["Hiba le complétera", "la direction le complétera"],
  ["« Commander la laque à l'étude technique »", "« Commander les matières à l'étude technique »"],
  ["« enlève la ligne des chevets du devis 170 »", "« enlève la deuxième ligne du devis 170 »"],
  ["« c'est réglé, le chevet est remplacé »", "« c'est réglé, la pièce est remplacée »"],
  ["« voici le reçu du MDF »", "« voici le reçu des fournitures »"],
  ["« Fiche atelier — découpe MDF 18 mm »", "« Fiche atelier — commande 170 »"],
  ["« notre fournisseur de MDF c'est Bois Exemple, contact Ahmed, 06… »", "« notre fournisseur de matières c'est Fournitures Exemple, contact Ahmed, 06… »"],
  ["« on garde toujours 10 panneaux de MDF 18 mm »", "« on garde toujours 10 unités de cette matière »"],
  ["(« MDF 18 mm »)", "(« matière principale »)"],
  ["« on gagne combien sur les lits cabane »", "« on gagne combien sur ce produit »"],
  ["« Instagram lits cabane »", "« Instagram nouveautés »"],
  ["(panneaux, quincaillerie, peinture, transport…)", "(matières, fournitures, transport…)"],
  ["(meuble, modèle, coloris", "(produit, modèle, coloris"],
  ["fiche technique globale du meuble", "fiche technique globale du produit"],
  ["objet = « Vente de mobilier »", "objet = celui du devis"],
  ["« le MDF 18 mesure 18,3 »", "« la tôle de 2 mesure 2,1 »"]
].map((pair) => Object.freeze(pair)));

// Why a company without payment plans prepares no document, and what its
// direction does about it.
export function noPlansText(company = COMPANY) {
  return company.paymentPlansPending
    ? "les échéanciers de paiement sont enregistrés, mais pas encore appliqués : la direction redémarre le cockpit (Entreprise), aucun document n'est préparé avant"
    : "aucun échéancier de paiement n'est fixé pour l'entreprise : la direction les règle dans le cockpit (Entreprise, Règles de vente), aucun document n'est préparé avant ; n'en propose et n'en suppose aucun";
}

// The pilot's schedules, as its instructions name them, told in the
// company's own plans.
function brandPlans(text, company) {
  const plans = company.paymentPlans;
  if (!plans) {
    // None set yet: the agents say what is missing and where it is set,
    // instead of naming the pilot's.
    const none = noPlansText(company);
    return text
      .replaceAll("conditions 60/20/20 par défaut (seuls échéanciers approuvés : 60/20/20 ; en exception 50/30/20, 40/40/20, 100 % ; 50/50 sur bon de commande)", none)
      .replaceAll("60/20/20 par défaut, 50/50 seulement sur un bon de commande si c'est demandé.", `Conditions de paiement : ${none}.`)
      .replaceAll("60/20/20 par défaut ; 50/50 seulement pour un bon de commande.", `Conditions de paiement : ${none}.`)
      .replaceAll(" (20 % après installation en 60/20/20)", "")
      .replaceAll("60/20/20", "l'échéancier de l'entreprise");
  }
  const standard = plans[0].key;
  const all = plans.map((plan) => `${plan.key} (${plan.label.replace(/\.$/, "")})`).join(" ; ");
  return text
    .replaceAll("conditions 60/20/20 par défaut (seuls échéanciers approuvés : 60/20/20 ; en exception 50/30/20, 40/40/20, 100 % ; 50/50 sur bon de commande)", `conditions ${standard} par défaut (seuls échéanciers approuvés : ${all})`)
    .replaceAll("60/20/20 par défaut, 50/50 seulement sur un bon de commande si c'est demandé.", `${standard} par défaut ; un autre échéancier approuvé seulement si c'est demandé (${all}).`)
    .replaceAll(" (20 % après installation en 60/20/20)", "")
    .replaceAll("60/20/20", standard);
}

export function brandPayload(payload, company = COMPANY) {
  // What the tools answered, in the company's currency.
  const input = Array.isArray(payload.input) && documentCurrency(company).symbol !== "DH"
    ? payload.input.map((item) => (item?.type === "function_call_output" && typeof item.output === "string" ? { ...item, output: currencyText(item.output, company) } : item))
    : payload.input;
  const told = input === payload.input ? payload : { ...payload, input };
  // The company's own words are added after, as they were written.
  if (asPilot(company) && documentCurrency(company).symbol === "DH") {
    return withBrief(told, company);
  }
  return withBrief({
    ...told,
    instructions: brandText(told.instructions, company),
    ...(Array.isArray(told.tools) ? { tools: told.tools.map((tool) => brandDescriptions(tool, company)) } : {})
  }, company);
}

// What the company answered at its start (company/onboarding.js), told to
// every agent of its cockpit; nothing while it answered nothing, so the
// pilot's agents read what they always read until it answers.
let AGENT_BRIEF = "";
export function setAgentBrief(brief) {
  AGENT_BRIEF = typeof brief === "string" ? brief.trim() : "";
}
// Whether the company announces its prices before or after tax (the start
// questionnaire, « Prix annoncés aux clients »). The agents' texts were
// written for the pilot, which announces them TTC: a price said without
// « HT » or « TTC » is then TTC. A company that announces them HT reads the
// same texts the other way round. Nothing answered: as before, TTC.
let PRICE_MODE = "ttc";
export function setPriceMode(mode) {
  PRICE_MODE = mode === "ht" ? "ht" : "ttc";
}
export const priceMode = () => PRICE_MODE;
const PRICE_TEXTS = Object.freeze([
  ["Un prix est TTC (prix_ttc = true) sauf si la mission écrit explicitement « HT ».", "Un prix est HT (prix_ttc = false) sauf si la mission écrit explicitement « TTC » ; un prix lu au catalogue est TTC (prix_ttc = true), comme sa colonne le dit."],
  ["true si le prix donné est TTC (cas par défaut quand l'utilisatrice ne précise pas), false s'il est HT.", "true si le prix donné est TTC, false s'il est HT (cas par défaut quand la personne ne précise pas : cette entreprise annonce ses prix hors taxes)."]
]);
const PRICE_RULE = "Règle de l'entreprise sur les prix, qui remplace toute consigne contraire : elle annonce ses prix HORS TAXES. Un montant dit sans précision est HT ; il n'est TTC que si la personne dit « TTC ». Quand tu annonces un prix à la direction ou dans un message à un client, dis toujours s'il est HT ou TTC.";
const priceText = (text) => PRICE_TEXTS.reduce((told, [from, to]) => told.replaceAll(from, to), text);
function priceDescriptions(value) {
  if (Array.isArray(value)) {
    return value.map(priceDescriptions);
  }
  if (!value || typeof value !== "object") {
    return value;
  }
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, key === "description" && typeof entry === "string" ? priceText(entry) : priceDescriptions(entry)]));
}
function withPriceMode(payload, company) {
  if (PRICE_MODE !== "ht" || company !== COMPANY || typeof payload.instructions !== "string") {
    return payload;
  }
  return {
    ...payload,
    instructions: [priceText(payload.instructions), PRICE_RULE].join("\n\n"),
    ...(Array.isArray(payload.tools) ? { tools: payload.tools.map(priceDescriptions) } : {})
  };
}

function withBrief(given, company) {
  const payload = withPriceMode(given, company);
  if (!AGENT_BRIEF || company !== COMPANY || typeof payload.instructions !== "string") {
    return payload;
  }
  return { ...payload, instructions: `${payload.instructions}\n\n${AGENT_BRIEF}` };
}

// A tool told about the company: its description and those of all its
// parameters, however deep (their examples name the pilot too).
function brandDescriptions(value, company) {
  if (Array.isArray(value)) {
    return value.map((entry) => brandDescriptions(entry, company));
  }
  if (!value || typeof value !== "object") {
    return value;
  }
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, key === "description" && typeof entry === "string" ? brandText(entry, company) : brandDescriptions(entry, company)]));
}

// The cockpit pages carry the pilot's name; another company's instance serves
// them with its own.
export function brandPage(text, company = COMPANY) {
  if (asPilot(company)) {
    return currencyText(text, company);
  }
  return currencyText(text, company)
    .replaceAll("H-KIDS · Marrakech", company.city ? `${company.shortName} · ${company.city}` : company.shortName)
    // Written with a non-breaking hyphen where the name must not be cut.
    .replaceAll("H&#8209;KIDS", company.shortName)
    .replaceAll("H‑KIDS", company.shortName)
    .replaceAll("H-KIDS", company.shortName)
    // The pilot's examples and people, told for any company.
    .replaceAll("Acompte 60 % lit cabane", "Acompte commande 170")
    .replaceAll("Demandez à Omar de le réinitialiser.", "Demandez à la direction de le réinitialiser.")
    .replaceAll("0661…, Marrakech", `0661…${company.city ? `, ${company.city}` : ""}`)
    .replaceAll("codes-de-secours-hkids.txt", `codes-de-secours-${FILE_TAG.toLowerCase()}.txt`)
    .replaceAll('placeholder="Vente de mobilier"', 'placeholder="Objet de la vente"');
}

// A document's number as the company prints it (« FA-2026-0172 »); the bare
// number of its series when the sheet sets no format for its type.
export function printedDocumentNumber(document, company = COMPANY) {
  return printedNumber(company.numbering, document?.documentType, document?.documentNumber, document?.date);
}

// Where a series that has issued nothing starts, when the sheet says so.
export function firstDocumentNumber(documentType, company = COMPANY) {
  return firstNumber(company.numbering, documentType);
}
