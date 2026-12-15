// The company of the public demonstration (cahier des charges de refonte,
// section 9: « sans inscription, avec des données fictives »): a joinery
// workshop invented from end to end. Its name, its people, its clients, its
// suppliers and its figures belong to nobody; the names of its client and
// supplier companies were chosen so as to name no existing business.
//
// This module imports nothing: the entry point reads it before any other
// module of the cockpit, because the cockpit takes its identity, its trade and
// its payment plans from the environment as its modules load.

export const DEMO_COMPANY = Object.freeze({
  name: "Atelier du Cèdre Bleu",
  shortName: "Cèdre Bleu",
  addressLines: Object.freeze(["24, rue des Artisans, Aïn Sebaâ", "20250 Casablanca"]),
  city: "Casablanca",
  email: "contact@exemple.ma",
  phone: "0520000010",
  website: "www.exemple.ma",
  ice: "000000000000123",
  if: "10000001",
  rc: "100001",
  patente: "10000001",
  cnss: "1000001",
  activity: "atelier de menuiserie et d'agencement sur mesure",
  tagline: "Cèdre Bleu – Menuiserie et agencement sur mesure, fabriqués à Casablanca.",
  leaders: Object.freeze(["Salma Bennani"]),
  paymentPlans: Object.freeze([
    "50 % à la commande ; 50 % à la livraison",
    "60 % à la commande ; 20 % avant livraison ; 20 % après installation",
    "100 % à la commande"
  ]),
  currency: "MAD",
  vatRates: Object.freeze([20])
});

// The people of the workshop. The visitor reads the cockpit as its director.
export const DEMO_PEOPLE = Object.freeze({
  direction: "Salma Bennani",
  atelier: "Youssef Alami",
  commerciale: "Fatima Zahra Naciri",
  dessin: "Imane Chaoui",
  cnc: "Hamza Bouzidi",
  menuisier: "Karim Tazi",
  poseur: "Soufiane Amrani",
  finition: "Abdelilah Moutawakil",
  apprenti: "Yassine Rami"
});

// The two accounts the demonstration is filled through; neither has a password.
export const DEMO_ACCOUNTS = Object.freeze([
  Object.freeze({ id: "direction", name: DEMO_PEOPLE.direction, email: "direction@exemple.ma", role: "leader" }),
  Object.freeze({ id: "atelier", name: DEMO_PEOPLE.atelier, email: "atelier@exemple.ma", role: "operator" })
]);

// Said to every visitor, in the page and in each prepared answer.
export const DEMO_DISCLAIMER = "Société, clients, fournisseurs et montants fictifs : toute ressemblance avec une entreprise ou une personne existante serait fortuite.";

// What the cockpit's modules read from the environment as they load.
export function demoCompanyEnv(company = DEMO_COMPANY) {
  return {
    COMPANY_NAME: company.name,
    COMPANY_SHORT_NAME: company.shortName,
    COMPANY_ADDRESS: company.addressLines.join("|"),
    COMPANY_EMAIL: company.email,
    COMPANY_PHONE: company.phone,
    COMPANY_LEGAL: `ICE:${company.ice} - IF ${company.if} - RC ${company.rc} - PATENTE ${company.patente} - CNSS ${company.cnss} - ${company.website}`,
    COMPANY_ACTIVITY: company.activity,
    COMPANY_TAGLINE: company.tagline,
    COMPANY_CITY: company.city,
    COMPANY_LEADERS: company.leaders.join("|"),
    COMPANY_PAYMENT_PLANS: company.paymentPlans.join(" | "),
    COMPANY_CURRENCY: company.currency,
    COMPANY_VAT_RATES: company.vatRates.join(","),
    // A workshop: the start questionnaire and the team are the maker's.
    HKIDS_TEAM_TEMPLATE: "fabricant"
  };
}

// Nothing of the machine's environment may reach the demonstration: no key, no
// service, no other company's identity, no security setting. What is named
// here is removed before the cockpit's modules load.
const FOREIGN_SETTINGS = /^(OPENAI|WHATSAPP|META|SMTP|IMAP|STRIPE|DATABASE|PORTAL|PLATFORM|HKIDS|TWO_FACTOR|BUSINESS|WORKFLOW|N8N|AUTH_MODE|PUBLIC_BASE_URL|COMPANY|CNDP|DATA_HOSTING|AI_PROVIDER|LLM|PLANNER|DESSINATEUR|SESSION_DAYS|RATE_LIMIT|API_BODY_LIMIT|COCKPIT|DIRECTION_TWO_FACTOR)/;

export function isolateDemoEnvironment(env, { settingsPath }) {
  for (const key of Object.keys(env)) {
    if (FOREIGN_SETTINGS.test(key)) {
      delete env[key];
    }
  }
  Object.assign(env, demoCompanyEnv(), {
    // The company's sheet of this run, never the one a real cockpit keeps in data/.
    COMPANY_SETTINGS_PATH: settingsPath
  });
  return env;
}
