import { SITE_LANGUAGES, siteLanguage } from "./languages/index.js";

// How the public page turns into companies (cahier des charges de refonte,
// section 10 : « suivi des conversions et des inscriptions »): how many visits,
// how many open the demonstration, the sign-up form, then an account, then a
// company.
//
// Counts, never visitors: a day, a step, a language and where the visit came
// from, with one number. No cookie, no identifier, no address kept; the page
// itself counts one visit a tab, and none for a browser that asks not to be
// followed. What comes after the sign-up is read from the portal's journal.

const COUNTED = new Set(["visit", "demo", "signup_form"]);
const MAX_SOURCES_A_DAY = 40;
const DIRECT = "direct";
const OTHER = "autres";
export const AUDIENCE_PERIODS = Object.freeze([7, 30, 90]);

const dayFormat = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Casablanca", year: "numeric", month: "2-digit", day: "2-digit" });
const dayOf = (date) => dayFormat.format(date);
const daysBefore = (date, days) => new Date(date.getTime() - days * 86_400_000);

// « https://www.Google.com/… », « newsletter-dec » → « google.com »,
// « newsletter-dec »: a name of site or of campaign, nothing else.
export function cleanSource(value) {
  const text = String(value ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/[/?#].*$/, "").replace(/^www\./, "").replace(/:\d+$/, "");
  return /^[a-z0-9][a-z0-9._-]{0,39}$/.test(text) ? text : DIRECT;
}

export function createAudienceService({ store, clock = () => new Date() }) {
  // The sources seen today: past a number, a new one joins the others, so
  // that nobody fills the table with invented names.
  let today = "";
  let sources = new Set();

  function boundedSource(day, value) {
    if (day !== today) {
      today = day;
      sources = new Set([DIRECT]);
    }
    const source = cleanSource(value);
    if (!sources.has(source) && sources.size >= MAX_SOURCES_A_DAY) {
      return OTHER;
    }
    sources.add(source);
    return source;
  }

  async function steps(from, to) {
    const first = dayOf(from);
    const last = dayOf(to);
    const counts = await store.counts({ from: first, to: last });
    const since = daysBefore(from, 1).toISOString();
    const journal = async (type) => (await store.events({ type, since })).filter((event) => {
      const day = dayOf(new Date(event.at));
      return day >= first && day <= last;
    });
    const [accounts, verified, companies, questions] = await Promise.all(["account_created", "email_verified", "company_created", "contact_message"].map(journal));
    const sum = (name) => counts.filter((entry) => entry.name === name).reduce((total, entry) => total + entry.count, 0);
    return {
      counts,
      accounts,
      totals: {
        visit: sum("visit"),
        demo: sum("demo"),
        signup_form: sum("signup_form"),
        account: accounts.length,
        verified: new Set(verified.map((event) => event.accountId)).size,
        company: companies.length,
        question: questions.length
      }
    };
  }

  return Object.freeze({
    async count({ event, language, source } = {}) {
      if (COUNTED.has(event)) {
        const day = dayOf(clock());
        await store.addCount({ day, name: event, language: siteLanguage(language).code, source: boundedSource(day, source) });
      }
      return { ok: true };
    },

    // The last days, and the same number of days before, to compare.
    async report(days) {
      const period = AUDIENCE_PERIODS.includes(Number(days)) ? Number(days) : 30;
      const now = clock();
      const current = await steps(daysBefore(now, period - 1), now);
      const previous = await steps(daysBefore(now, 2 * period - 1), daysBefore(now, period));
      const grouped = (key, names) => {
        const groups = new Map();
        const group = (name) => {
          if (!groups.has(name)) {
            groups.set(name, { name, visits: 0, accounts: 0 });
          }
          return groups.get(name);
        };
        names.forEach(group);
        current.counts.filter((entry) => entry.name === "visit").forEach((entry) => { group(entry[key]).visits += entry.count; });
        current.accounts.forEach((event) => { group(event.metadata?.[key] ?? (key === "language" ? "fr" : DIRECT)).accounts += 1; });
        return [...groups.values()].sort((left, right) => right.visits - left.visits || right.accounts - left.accounts);
      };
      return {
        days: period,
        periods: AUDIENCE_PERIODS,
        totals: current.totals,
        previous: previous.totals,
        languages: grouped("language", Object.keys(SITE_LANGUAGES)).map((entry) => ({ ...entry, label: siteLanguage(entry.name).label })),
        sources: grouped("source", []).slice(0, 10)
      };
    }
  });
}
