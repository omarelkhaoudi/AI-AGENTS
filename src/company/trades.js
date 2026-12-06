import { COMPANY, isPilotCompany } from "./company-profile.js";

// The trades the cockpit knows (cahier des charges plateforme, section 13:
// nothing of the pilot imposed on another company). A company's trade is read
// in the activity of its sheet; it chooses the model of its quality grid and
// the names of its workshop's steps. When the activity names none, the
// company is « toute fabrication ».
export const TRADES = Object.freeze([
  Object.freeze({ id: "general", label: "Toute fabrication" }),
  Object.freeze({ id: "mobilier_enfant", label: "Mobilier pour enfants" }),
  Object.freeze({ id: "menuiserie", label: "Menuiserie et mobilier" }),
  Object.freeze({ id: "metallerie", label: "Métallerie et serrurerie" }),
  Object.freeze({ id: "confection", label: "Textile et confection" })
]);

const TRADE_WORDS = [
  ["mobilier_enfant", /enfant|b[ée]b[ée]|kids|pu[ée]ricult/],
  ["metallerie", /m[ée]tal|serrur|ferronn|charpente m|soudure|alumin/],
  ["confection", /textile|confection|couture|tissu|v[êe]tement|habillement|tapisser/],
  ["menuiserie", /menuis|[ée]b[ée]nist|mobilier|meuble|bois|agencement|cuisine/]
];

// The pilot is a children's furniture workshop; another company is the first
// trade its activity names (children only with furniture: a crèche is no
// workshop), and « toute fabrication » when it names none.
export function tradeOf(company = COMPANY) {
  if (isPilotCompany(company)) {
    return "mobilier_enfant";
  }
  const activity = String(company?.activity ?? "").toLowerCase();
  const furniture = /mobilier|meuble|am[ée]nagement|menuis/.test(activity);
  for (const [id, words] of TRADE_WORDS) {
    if (id === "mobilier_enfant" && !furniture) continue;
    if (words.test(activity)) return id;
  }
  return "general";
}
