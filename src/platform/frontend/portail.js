// The portal's pages: one view per address after the #, so that the token of
// an e-mail link (#/verifier?jeton=…) is never sent to the server in the URL
// nor kept in its logs.

const views = [...document.querySelectorAll("[data-view]")];
let account = null;
let minPasswordLength = 10;
let offers = [];
let refreshTimer = null;

// The page's language, and its words (languages/index.js): the French text is
// the key, and what is shown when a translation is missing. {name} is a value.
const language = ["en", "ar"].includes(document.documentElement.lang) ? document.documentElement.lang : "fr";
const locale = { fr: "fr-FR", en: "en-GB", ar: "ar-MA-u-nu-latn" }[language];
const words = globalThis.PORTAL_TEXTS ?? { texts: {}, patterns: [] };
const isolated = (value) => (language === "ar" && typeof value === "string" ? `\u2068${value}\u2069` : String(value));
function t(text, values = {}) {
  return (words.texts[text] ?? text).replace(/\{(\w+)\}/g, (whole, name) => (Object.hasOwn(values, name) ? isolated(values[name]) : whole));
}
// What the server answers, in French: its exact words, or a sentence with a
// value inside.
function said(text) {
  if (typeof text !== "string" || Object.hasOwn(words.texts, text)) {
    return words.texts[text] ?? text;
  }
  for (const [pattern, translated] of words.patterns) {
    const found = new RegExp(pattern).exec(text);
    if (found) {
      return translated.replace(/\$1/g, () => isolated(found[1]));
    }
  }
  return text;
}
const dateFormat = new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", year: "numeric" });
const amount = (value, options) => Number(value).toLocaleString(locale, options);
const counted = (value, one, many, none) => (value === null || value === undefined ? t(none) : t(value > 1 ? many : one, { count: value }));
const money = (value) => (value === null || value === undefined ? t("Sur devis") : t("{price} DH/mois HT", { price: amount(value) }));
const modulesText = (offer) => (offer.modules ? t("Modules : {list}", { list: offer.modules.join(", ") }) : t("Tous les modules"));
const usersText = (value) => counted(value, "{count} utilisateur", "{count} utilisateurs", "utilisateurs sans limite");
const agentsText = (value) => counted(value, "{count} agent", "{count} agents", "agents sans limite");
const TIMEOUT_MS = 30_000;
const pageTitle = document.title;

function route() {
  const [path, query = ""] = location.hash.replace(/^#\/?/, "").split("?");
  // No address: the public page, which says what the platform is for.
  return { path: path || "bienvenue", params: new URLSearchParams(query) };
}

// The first letters of a name, for the round mark beside it.
function initials(name) {
  const words = String(name ?? "").trim().split(" ").filter(Boolean);
  const letter = (word) => [...(word ?? "")][0] ?? "";
  return (letter(words[0]) + (words.length > 1 ? letter(words.at(-1)) : "")).toUpperCase() || "?";
}

// An icon of the page's own set (the <symbol> elements of index.html).
const SVG = "http://www.w3.org/2000/svg";
function icon(name) {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("class", "i");
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS(SVG, "use");
  use.setAttribute("href", `#p-${name}`);
  svg.append(use);
  return svg;
}

function mark(className, content) {
  const box = document.createElement("span");
  box.className = className;
  box.setAttribute("aria-hidden", "true");
  box.append(content);
  return box;
}

function tag(text, tone = "") {
  const box = document.createElement("span");
  box.className = "tag";
  if (tone) {
    box.dataset.tone = tone;
  }
  box.textContent = text;
  return box;
}

// The bar of the signed-in pages: who is signed in, with textContent only.
function showAccount() {
  document.querySelector("[data-account-name]").textContent = account?.name ?? "";
  document.querySelector("[data-account-email]").textContent = account?.email ?? "";
  document.querySelector("[data-account-initials]").textContent = initials(account?.name);
}

function show(name) {
  for (const view of views) {
    view.hidden = view.dataset.view !== name;
  }
  // The frame follows the view: a sign-in page stands beside the presentation,
  // a signed-in page under the bar of the account (portail.css).
  const kind = views.find((view) => view.dataset.view === name)?.dataset.kind ?? "auth";
  document.body.dataset.layout = kind;
  delete document.documentElement.dataset.entry;
  const heading = kind === "public" ? "" : document.querySelector(`[data-view="${name}"] h1`)?.textContent.trim() ?? "";
  document.title = heading ? `${heading} — Le Gérant` : pageTitle;
  showAccount();
  // The public page leads a signed-in person back to their companies, and
  // anyone else to the sign-in and the sign-up.
  for (const link of document.querySelectorAll("[data-guest]")) {
    link.hidden = Boolean(account);
  }
  for (const link of document.querySelectorAll("[data-member]")) {
    link.hidden = !account;
  }
  if (kind === "auth") {
    document.querySelector(`[data-view="${name}"] input`)?.focus();
  } else if (kind !== "public") {
    // A signed-in page is read from its top: its first field is at its foot.
    window.scrollTo(0, 0);
  }
}

async function call(path, payload) {
  let response;
  try {
    response = await fetch(path, {
      method: payload === undefined ? "GET" : "POST",
      headers: payload === undefined ? {} : { "Content-Type": "application/json" },
      body: payload === undefined ? undefined : JSON.stringify(payload),
      credentials: "same-origin",
      signal: AbortSignal.timeout(TIMEOUT_MS)
    });
  } catch {
    // The browser's own words are in its language, and technical.
    throw new Error(t(navigator.onLine === false ? "Vous êtes hors connexion. Vérifiez votre réseau, puis réessayez." : "Le portail ne répond pas. Réessayez dans un instant."));
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || data === null) {
    const error = new Error(data === null ? t("Le portail ne répond pas. Réessayez dans un instant.") : said(data.error) || t("Une erreur est survenue."));
    error.status = response.status;
    error.code = data?.details?.code;
    throw error;
  }
  return data;
}

function message(form, text, ok = false) {
  const box = form.querySelector("[data-message]");
  box.textContent = text;
  box.classList.toggle("ok", ok);
}

function values(form) {
  return Object.fromEntries(new FormData(form).entries());
}

async function submit(form, work) {
  const button = form.querySelector("button[type=submit]");
  button.disabled = true;
  message(form, "");
  try {
    await work(values(form));
  } catch (error) {
    message(form, error.message);
    return error;
  } finally {
    button.disabled = false;
  }
  return null;
}

function sent(text) {
  document.querySelector("[data-sent-text]").textContent = text;
  location.hash = "#/envoye";
}

const loginForm = document.querySelector("[data-form=login]");
const resendButton = document.querySelector("[data-resend]");

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  resendButton.hidden = true;
  const error = await submit(loginForm, async (data) => {
    const result = await call("/api/auth/login", { email: data.email, password: data.password });
    account = result.account;
    hasSession = true;
    loginForm.reset();
    location.hash = pendingInvitation() ? "#/invitation" : "#/accueil";
  });
  resendButton.hidden = error?.code !== "EMAIL_NOT_VERIFIED";
});

resendButton.addEventListener("click", async () => {
  const data = values(loginForm);
  try {
    await call("/api/auth/resend-verification", { email: data.email, password: data.password, language });
    message(loginForm, t("Un nouveau lien de confirmation vient de vous être envoyé."), true);
    resendButton.hidden = true;
  } catch (error) {
    message(loginForm, error.message);
  }
});

const signupForm = document.querySelector("[data-form=signup]");
signupForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  await submit(signupForm, async (data) => {
    if ((data.password ?? "").length < minPasswordLength) {
      throw new Error(t("Le mot de passe doit faire au moins {count} caractères.", { count: minPasswordLength }));
    }
    await call("/api/auth/signup", { name: data.name, email: data.email, password: data.password, language, source: visitSource() });
    signupForm.reset();
    sent(t("Si l'adresse {email} est correcte, un lien de confirmation vient d'y être envoyé. Ouvrez-le pour activer votre compte.", { email: data.email.trim() }));
  });
});

const forgotForm = document.querySelector("[data-form=forgot]");
forgotForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  await submit(forgotForm, async (data) => {
    await call("/api/auth/forgot-password", { email: data.email, language });
    forgotForm.reset();
    sent(t("Si un compte existe pour cette adresse, un lien pour choisir un nouveau mot de passe vient d'y être envoyé. Il est valable une heure."));
  });
});

const resetForm = document.querySelector("[data-form=reset]");
resetForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  await submit(resetForm, async (data) => {
    if (data.password !== data.confirm) {
      throw new Error(t("Les deux mots de passe sont différents."));
    }
    await call("/api/auth/reset-password", { token: route().params.get("jeton") ?? "", password: data.password });
    resetForm.reset();
    history.replaceState(null, "", "#/connexion");
    show("connexion");
    message(loginForm, t("Mot de passe enregistré. Connectez-vous avec le nouveau."), true);
  });
});

document.querySelector("[data-logout]").addEventListener("click", async () => {
  await call("/api/auth/logout", {}).catch(() => {});
  account = null;
  platformAdmin = false;
  location.hash = "#/connexion";
});

// The colour of a company's state, where it says something to act on.
const COMPANY_TONES = { active: "good", trial: "info", payment_pending: "warn", suspended: "danger", terminated: "danger", provisioning: "warn" };

// The companies of the person, written with textContent only: a company name
// is shown, never interpreted.
async function loadCompanies() {
  const list = document.querySelector("[data-companies]");
  const empty = document.querySelector("[data-companies-empty]");
  const { companies } = await call("/api/companies");
  list.replaceChildren(...companies.map((company) => {
    const item = document.createElement("li");
    item.className = "company";
    const name = document.createElement("span");
    name.className = "company-name";
    name.textContent = company.tradeName;
    const meta = document.createElement("span");
    meta.className = "company-meta";
    const offer = offers.find((entry) => entry.id === company.offerId);
    meta.append(...[
      company.roleLabel ? tag(said(company.roleLabel)) : null,
      tag(company.trialEndsAt ? t("Essai jusqu'au {date}", { date: dateFormat.format(new Date(company.trialEndsAt)) }) : said(company.statusLabel), COMPANY_TONES[company.status] ?? ""),
      offer?.label ? tag(offer.label) : null
    ].filter(Boolean));
    let action;
    if (company.cockpitUrl) {
      // A fresh ticket at each click: it lasts a minute and opens once.
      action = document.createElement("button");
      action.type = "button";
      action.className = "company-action";
      action.append(t("Ouvrir"), icon("open"));
      action.setAttribute("aria-label", t("Ouvrir le cockpit de {name}", { name: company.tradeName }));
      action.addEventListener("click", async () => {
        action.disabled = true;
        try {
          const { url } = await call(`/api/companies/${encodeURIComponent(company.slug)}/enter`, {});
          location.assign(url);
        } catch (error) {
          meta.textContent = error.message;
          meta.classList.add("error");
          action.disabled = false;
        }
      });
    } else {
      const preparing = company.memberStatus !== "suspended" && company.status === "provisioning";
      action = tag(company.memberStatus === "suspended" ? t("Accès suspendu") : preparing ? t("En préparation") : t("Accès fermé"), preparing ? "warn" : "danger");
      action.classList.add("company-waiting");
      action.prepend(icon(preparing ? "clock" : "lock"));
    }
    item.append(mark("company-avatar", initials(company.tradeName)), name, action, meta);
    if (company.canManage) {
      const team = document.createElement("button");
      team.type = "button";
      team.className = "company-team";
      team.append(icon("users"), t("Gérer l'équipe"));
      team.setAttribute("aria-label", t("Gérer l'équipe de {name}", { name: company.tradeName }));
      team.addEventListener("click", () => {
        location.hash = `#/equipe?entreprise=${encodeURIComponent(company.slug)}`;
      });
      const offer = document.createElement("button");
      offer.type = "button";
      offer.className = "company-team";
      offer.append(icon("card"), t("Offre et facturation"));
      offer.setAttribute("aria-label", t("Offre de {name}", { name: company.tradeName }));
      offer.addEventListener("click", () => {
        location.hash = `#/offre?entreprise=${encodeURIComponent(company.slug)}`;
      });
      const links = document.createElement("div");
      links.className = "company-links";
      links.append(team, offer);
      item.append(links);
    }
    return item;
  }));
  empty.hidden = companies.length > 0;
  // A space being made is looked at again until its cockpit is there.
  clearTimeout(refreshTimer);
  if (companies.some((company) => company.status === "provisioning")) {
    refreshTimer = setTimeout(() => {
      if (route().path === "accueil") {
        loadCompanies().catch(() => {});
      }
    }, 15000);
  }
}

const companyForm = document.querySelector("[data-form=company]");
const newCompanyButton = document.querySelector("[data-new-company]");

function showCompanyForm(open) {
  companyForm.hidden = !open;
  newCompanyButton.hidden = open;
  if (open) {
    companyForm.querySelector("input").focus();
  } else {
    companyForm.reset();
    message(companyForm, "");
    promoStatus("");
  }
}

// The code typed is checked when the field is left: the person knows what it
// gives before creating the company. The creation checks it again.
const promoInput = companyForm.elements.promoCode;
function promoStatus(text, ok = false) {
  const box = companyForm.querySelector("[data-promo-status]");
  box.textContent = text;
  box.classList.toggle("ok", ok);
}
promoInput.addEventListener("input", () => promoStatus(""));
promoInput.addEventListener("change", async () => {
  const code = promoInput.value.trim();
  if (!code) {
    promoStatus("");
    return;
  }
  try {
    const { promoCode } = await call("/api/promo-codes/check", { code });
    // Answered for the code still in the field.
    if (promoInput.value.trim() === code) {
      promoInput.value = promoCode.code;
      promoStatus(t("Code {code} : {days} jours d'essai gratuit.", { code: promoCode.code, days: promoCode.trialDays }), true);
    }
  } catch (error) {
    if (promoInput.value.trim() === code) {
      promoStatus(error.message);
    }
  }
});

newCompanyButton.addEventListener("click", () => showCompanyForm(true));
document.querySelector("[data-cancel-company]").addEventListener("click", () => showCompanyForm(false));

companyForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  await submit(companyForm, async (data) => {
    await call("/api/companies", data);
    localStorage.removeItem(OFFER_KEY);
    showCompanyForm(false);
    fillOffers(offers);
    await loadCompanies();
  });
});

// The offers, written with textContent only, the first one chosen.
// The offer chosen on the public page, kept in this browser until the company
// is created: the person signs up and confirms their address in between.
const OFFER_KEY = "portail-offre";

function fillOffers(list) {
  offers = list ?? [];
  const box = document.querySelector("[data-offers]");
  const legend = box.querySelector("legend");
  const wanted = localStorage.getItem(OFFER_KEY);
  const chosen = Math.max(0, offers.findIndex((offer) => offer.id === wanted));
  box.replaceChildren(legend, ...offers.map((offer, index) => {
    const label = document.createElement("label");
    label.className = "offer";
    const input = document.createElement("input");
    input.type = "radio";
    input.name = "offerId";
    input.value = offer.id;
    input.checked = index === chosen;
    const name = document.createElement("span");
    name.className = "offer-name";
    name.textContent = offer.label;
    const price = document.createElement("span");
    price.className = "offer-price";
    price.textContent = money(offer.priceMad);
    const details = document.createElement("span");
    details.className = "offer-details";
    details.textContent = [
      usersText(offer.maxUsers),
      said(offer.agents),
      offer.maxAgents === null ? null : agentsText(offer.maxAgents),
      offer.trialDays > 0 ? t("essai {days} jours", { days: offer.trialDays }) : null
    ].filter(Boolean).join(" · ");
    label.append(input, name, price, details);
    return label;
  }));
}

// The offers on the public page: one card each, written with textContent
// only. Without an open offer, the section and the links to it stay hidden.
function fillPublicOffers(list) {
  const open = list ?? [];
  document.querySelector("[data-offers-section]").hidden = open.length === 0;
  for (const link of document.querySelectorAll("[data-offers-link]")) {
    link.hidden = open.length === 0;
  }
  document.querySelector("[data-public-offers]").replaceChildren(...open.map((offer) => {
    const card = document.createElement("li");
    card.className = "plan";
    const name = document.createElement("h3");
    name.className = "plan-name";
    name.textContent = offer.label;
    const price = document.createElement("p");
    price.className = "plan-price";
    price.textContent = offer.priceMad === null || offer.priceMad === undefined ? t("Sur devis") : t("{price} DH", { price: amount(offer.priceMad) });
    if (offer.priceMad !== null && offer.priceMad !== undefined) {
      const unit = document.createElement("small");
      unit.textContent = t("par mois, hors taxes");
      price.append(unit);
    }
    const lines = document.createElement("ul");
    lines.className = "plan-lines";
    lines.append(...[
      usersText(offer.maxUsers),
      said(offer.agents),
      offer.maxAgents === null || offer.maxAgents === undefined ? null : agentsText(offer.maxAgents),
      modulesText(offer),
      offer.trialDays > 0 ? t("Essai de {days} jours", { days: offer.trialDays }) : null
    ].filter(Boolean).map((text) => {
      const line = document.createElement("li");
      const words = document.createElement("span");
      words.textContent = text;
      line.append(icon("check"), words);
      return line;
    }));
    const choose = document.createElement("a");
    choose.className = "button secondary";
    choose.href = "#/inscription";
    choose.textContent = t("Choisir {name}", { name: offer.label });
    // Someone already signed in goes to their companies, where the form is.
    choose.addEventListener("click", (event) => {
      localStorage.setItem(OFFER_KEY, offer.id);
      if (account) {
        event.preventDefault();
        location.hash = "#/accueil";
      }
    });
    card.append(name, price, lines, choose);
    return card;
  }));
  // Said under the title only when every offer starts with the same trial.
  const trials = [...new Set(open.map((offer) => offer.trialDays))];
  const note = document.querySelector("[data-trial-note]");
  note.hidden = !(trials.length === 1 && trials[0] > 0);
  note.textContent = note.hidden ? "" : t("Chaque offre commence par un essai de {days} jours.", { days: trials[0] });
}

const contactForm = document.querySelector("[data-form=contact]");
contactForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  await submit(contactForm, async (data) => {
    await call("/api/contact", { ...data, language });
    contactForm.reset();
    message(contactForm, t("Votre question est bien arrivée. La réponse vous parviendra par e-mail."), true);
  });
});

// --- The count of the visits (audience.js) -----------------------------------
// One visit a tab, with where it came from and nothing of who it is; none when
// the browser asks not to be followed.
const unfollowed = navigator.globalPrivacyControl === true || navigator.doNotTrack === "1";
const remember = (key, value) => {
  try {
    if (value !== undefined) {
      sessionStorage.setItem(key, value);
    }
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
};
function visitSource() {
  if (unfollowed) {
    return "";
  }
  const kept = remember("portail-source");
  if (kept !== null) {
    return kept;
  }
  let source = new URLSearchParams(location.search).get("utm_source") ?? "";
  if (!source && document.referrer) {
    const { host } = new URL(document.referrer);
    source = host === location.host ? "" : host;
  }
  remember("portail-source", source);
  return source;
}
function countOnce(event) {
  if (unfollowed || remember(`portail-compte-${event}`) !== null) {
    return;
  }
  remember(`portail-compte-${event}`, "1");
  fetch("/api/audience", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ event, language, source: visitSource() }), keepalive: true }).catch(() => {});
}
for (const link of document.querySelectorAll("[data-demo-link]")) {
  link.addEventListener("click", () => countOnce("demo"));
}

function fillChoices(config) {
  fillOffers(config.offers);
  fillPublicOffers(config.offers);
  for (const select of document.querySelectorAll("[data-choices]")) {
    const choices = config[select.dataset.choices] ?? {};
    const kept = [...select.options].filter((option) => option.value === "");
    select.replaceChildren(...kept, ...Object.entries(choices).map(([value, label]) => new Option(said(label), value)));
  }
  document.querySelector("#company-country").value = "MA";
  const interfaceLanguage = document.querySelector("#company-language");
  interfaceLanguage.value = [...interfaceLanguage.options].some((option) => option.value === language) ? language : "fr";
}

async function verify(token) {
  const text = document.querySelector("[data-verify-text]");
  text.textContent = t("Vérification en cours…");
  // The token leaves the address bar at once: a shared screen or a copied
  // link does not carry it further.
  history.replaceState(null, "", "#/verifier");
  try {
    await call("/api/auth/verify-email", { token });
    text.textContent = t("Votre adresse est confirmée. Vous pouvez vous connecter.");
  } catch (error) {
    text.textContent = error.message;
  }
}

// --- The team of a company (its owner and administrators) -------------------
// Names and addresses are written with textContent only.
const teamView = { slug: "", data: null };

function teamMessage(text, ok = false) {
  const box = document.querySelector("[data-team-message]");
  box.textContent = text;
  box.classList.toggle("ok", ok);
}

async function teamAction(path, payload, done) {
  try {
    const result = await call(path, payload);
    teamMessage(done(result), true);
  } catch (error) {
    teamMessage(error.message);
  }
  await loadTeam(teamView.slug).catch(() => {});
}

function actionButton(label, onClick, danger = false) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = label;
  if (danger) {
    button.className = "danger";
  }
  button.addEventListener("click", onClick);
  return button;
}

function personRow(member, data) {
  const base = `/api/companies/${encodeURIComponent(teamView.slug)}/members/${encodeURIComponent(member.accountId)}`;
  const item = document.createElement("li");
  item.className = `person${member.status === "suspended" ? " suspended" : ""}`;
  const name = document.createElement("span");
  name.className = "person-name";
  name.textContent = member.self ? t("{name} (vous)", { name: member.name }) : member.name;
  const meta = document.createElement("span");
  meta.className = "person-meta";
  meta.textContent = [member.email, said(member.roleLabel), member.status === "suspended" ? said(member.statusLabel) : null].filter(Boolean).join(" · ");
  const text = document.createElement("div");
  text.className = "person-text";
  text.append(name, meta);
  item.append(mark("person-avatar", initials(member.name)), text);
  if (!member.changeable && !member.transferable) {
    return item;
  }
  const actions = document.createElement("div");
  actions.className = "person-actions";
  if (member.changeable && member.role !== "owner") {
    const select = document.createElement("select");
    select.setAttribute("aria-label", t("Rôle de {name}", { name: member.name }));
    for (const [value, label] of Object.entries(data.roles)) {
      select.append(new Option(said(label), value, false, value === member.role));
    }
    if (!Object.hasOwn(data.roles, member.role)) {
      select.prepend(new Option(said(member.roleLabel), member.role, true, true));
    }
    select.addEventListener("change", () => teamAction(`${base}/role`, { role: select.value }, (result) => t("{name} : {role}.", { name: member.name, role: said(result.roleLabel) })));
    actions.append(select);
  }
  if (member.changeable) {
    const suspended = member.status === "suspended";
    actions.append(actionButton(t(suspended ? "Réactiver" : "Suspendre"), () => {
      if (!suspended && !confirm(t("Suspendre l'accès de {name} ? Ses sessions dans le cockpit sont fermées ; son travail reste.", { name: member.name }))) {
        return;
      }
      teamAction(`${base}/status`, { status: suspended ? "active" : "suspended" }, (result) => suspended
        ? t("Accès de {name} rouvert.", { name: member.name })
        : [t("Accès de {name} suspendu.", { name: member.name }), result.cockpitNotified ? "" : t("Le cockpit n'a pas répondu : ses sessions s'y ferment au plus tard dans 12 heures.")].filter(Boolean).join(" "));
    }));
    actions.append(actionButton(t("Retirer"), () => {
      if (confirm(t("Retirer {name} de l'entreprise ? Il faudra une nouvelle invitation pour revenir.", { name: member.name }))) {
        teamAction(`${base}/remove`, {}, () => t("{name} ne fait plus partie de l'entreprise.", { name: member.name }));
      }
    }, true));
  }
  if (member.transferable) {
    actions.append(actionButton(t("Transmettre l'entreprise"), () => {
      if (confirm(t("Transmettre l'entreprise à {name} ? Il en devient le propriétaire et vous restez administrateur.", { name: member.name }))) {
        teamAction(`${base}/transfer`, {}, () => t("{name} est maintenant propriétaire de l'entreprise.", { name: member.name }));
      }
    }));
  }
  item.append(actions);
  return item;
}

function invitationRow(invitation) {
  const base = `/api/companies/${encodeURIComponent(teamView.slug)}/invitations/${encodeURIComponent(invitation.id)}`;
  const item = document.createElement("li");
  item.className = "person";
  const name = document.createElement("span");
  name.className = "person-name";
  name.textContent = invitation.email;
  const meta = document.createElement("span");
  meta.className = "person-meta";
  meta.textContent = [said(invitation.roleLabel), invitation.expired ? t("lien expiré") : t("valable jusqu'au {date}", { date: dateFormat.format(new Date(invitation.expiresAt)) })].join(" · ");
  const actions = document.createElement("div");
  actions.className = "person-actions";
  actions.append(
    actionButton(t("Renvoyer"), () => teamAction(`${base}/resend`, { language }, () => t("Nouveau lien envoyé à {email} ; l'ancien ne fonctionne plus.", { email: invitation.email }))),
    actionButton(t("Annuler"), () => teamAction(`${base}/cancel`, {}, () => t("Invitation de {email} annulée.", { email: invitation.email })), true)
  );
  const text = document.createElement("div");
  text.className = "person-text";
  text.append(name, meta);
  const sign = mark("person-avatar", icon("mail"));
  sign.dataset.kind = "invitation";
  item.append(sign, text, actions);
  return item;
}

async function loadTeam(slug) {
  const data = await call(`/api/companies/${encodeURIComponent(slug)}/team`);
  teamView.slug = slug;
  teamView.data = data;
  document.querySelector("[data-team-title]").textContent = t("Équipe · {name}", { name: data.company.tradeName });
  document.querySelector("[data-team-seats]").textContent = data.seats.max === null
    ? t(data.seats.used > 1 ? "{count} accès utilisés, invitations en attente comprises." : "{count} accès utilisé, invitations en attente comprises.", { count: data.seats.used })
    : t("{count} accès sur {max} prévus par l'offre, invitations en attente comprises.", { count: data.seats.used, max: data.seats.max });
  document.querySelector("[data-team-members]").replaceChildren(...data.members.map((member) => personRow(member, data)));
  document.querySelector("[data-team-invitations]").replaceChildren(...data.invitations.map(invitationRow));
  document.querySelector("[data-team-invitations-empty]").hidden = data.invitations.length > 0;
  const roles = document.querySelector("[data-team-roles]");
  const chosen = roles.value;
  roles.replaceChildren(...Object.entries(data.roles).map(([value, label]) => new Option(said(label), value)));
  roles.value = Object.hasOwn(data.roles, chosen) ? chosen : "viewer";
}

const inviteForm = document.querySelector("[data-form=invite]");
inviteForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  await submit(inviteForm, async (data) => {
    const { invitation } = await call(`/api/companies/${encodeURIComponent(teamView.slug)}/invitations`, { email: data.email, role: data.role, language });
    inviteForm.querySelector("input[name=email]").value = "";
    message(inviteForm, t("Invitation envoyée à {email}.", { email: invitation.email }), true);
    await loadTeam(teamView.slug);
  });
});

// --- An invitation link ----------------------------------------------------
// Its key leaves the address bar at once and waits in this browser while the
// person signs up or signs in.
const INVITATION_KEY = "portail-invitation";
const pendingInvitation = () => localStorage.getItem(INVITATION_KEY) ?? "";

async function showInvitation(token) {
  if (token) {
    localStorage.setItem(INVITATION_KEY, token);
    history.replaceState(null, "", "#/invitation");
  }
  show("invitation");
  const text = document.querySelector("[data-invitation-text]");
  const signedOut = document.querySelector("[data-invitation-signed-out]");
  const accept = document.querySelector("[data-invitation-accept]");
  const other = document.querySelector("[data-invitation-switch]");
  const box = document.querySelector("[data-invitation-message]");
  for (const element of [signedOut, accept, other]) {
    element.hidden = true;
  }
  box.textContent = "";
  let invitation;
  try {
    ({ invitation } = await call("/api/invitations/preview", { token: pendingInvitation() }));
  } catch (error) {
    localStorage.removeItem(INVITATION_KEY);
    text.textContent = error.message;
    return;
  }
  text.textContent = t("{name} vous invite à rejoindre {company} avec le rôle « {role} ». L'invitation est pour l'adresse {email}.", { name: invitation.invitedBy || t("Le responsable"), company: invitation.company, role: said(invitation.roleLabel), email: invitation.email });
  if (!account) {
    account = await call("/api/auth/me").then((data) => data.account, () => null);
  }
  if (!account) {
    document.querySelector("#signup-email").value = invitation.email;
    document.querySelector("#login-email").value = invitation.email;
    signedOut.hidden = false;
    return;
  }
  if (account.email !== invitation.email) {
    box.textContent = t("Vous êtes connecté avec {email}. Connectez-vous avec {other} pour accepter.", { email: account.email, other: invitation.email });
    other.hidden = false;
    return;
  }
  accept.hidden = false;
}

document.querySelector("[data-invitation-accept]").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const { joined } = await call("/api/invitations/accept", { token: pendingInvitation() });
    localStorage.removeItem(INVITATION_KEY);
    location.hash = "#/accueil";
    setTimeout(() => {
      const empty = document.querySelector("[data-companies-empty]");
      empty.textContent = t(joined.already ? "Vous étiez déjà membre de {company}." : "Bienvenue chez {company} : vous la retrouvez dans vos entreprises.", { company: joined.company });
      empty.hidden = false;
    }, 300);
  } catch (error) {
    document.querySelector("[data-invitation-message]").textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

document.querySelector("[data-invitation-switch]").addEventListener("click", async () => {
  await call("/api/auth/logout", {}).catch(() => {});
  account = null;
  location.hash = "#/connexion";
});

// --- The offer of a company, for its direction (screen 9) --------------------
// Everything written with textContent only.
const offerView = { slug: "" };

function row(title, lines, actions = []) {
  const item = document.createElement("li");
  item.className = "person";
  const name = document.createElement("span");
  name.className = "person-name";
  name.textContent = title;
  const text = document.createElement("div");
  text.className = "person-text";
  text.append(name);
  for (const line of lines.filter(Boolean)) {
    const meta = document.createElement("span");
    meta.className = "person-meta";
    meta.textContent = line;
    text.append(meta);
  }
  item.append(text);
  if (actions.length > 0) {
    const box = document.createElement("div");
    box.className = "person-actions";
    box.append(...actions);
    item.append(box);
  }
  return item;
}

function offerLines(offer) {
  return [
    money(offer.priceMad),
    [usersText(offer.maxUsers), said(offer.agents), offer.maxAgents === null ? null : agentsText(offer.maxAgents)].filter(Boolean).join(" · "),
    offer.aiBudgetUsd === null || offer.aiBudgetUsd === undefined ? t("Usage IA sans plafond mensuel") : t("Usage IA inclus : {amount} $ par mois ; Le Gérant s'arrête une fois le budget atteint, sans dépassement facturé.", { amount: offer.aiBudgetUsd }),
    [modulesText(offer), offer.storageMb === null || offer.storageMb === undefined ? t("stockage sans limite") : t("stockage {count} Mo", { count: offer.storageMb })].join(" · ")
  ];
}

function offerMessage(text, ok = false) {
  const box = document.querySelector("[data-offer-message]");
  box.textContent = text;
  box.classList.toggle("ok", ok);
}

async function loadOffer(slug) {
  const data = await call(`/api/companies/${encodeURIComponent(slug)}/offer`);
  offerView.slug = slug;
  document.querySelector("[data-offer-title]").textContent = t("Offre · {name}", { name: data.company.tradeName });
  document.querySelector("[data-offer-status]").textContent = [
    said(data.statusLabel),
    data.trialEndsAt ? t("essai jusqu'au {date}", { date: dateFormat.format(new Date(data.trialEndsAt)) }) : null,
    data.seats.max === null ? t(data.seats.members > 1 ? "{count} membres" : "{count} membre", { count: data.seats.members }) : t(data.seats.members > 1 ? "{count} membres sur {max} places" : "{count} membre sur {max} places", { count: data.seats.members, max: data.seats.max }),
    data.seats.invited > 0 ? t(data.seats.invited > 1 ? "{count} invitations en attente" : "{count} invitation en attente", { count: data.seats.invited }) : null
  ].filter(Boolean).join(" · ");
  document.querySelector("[data-offer-explanation]").textContent = said(data.explanation);
  document.querySelector("[data-offer-current]").replaceChildren(data.offer ? row(data.offer.label, offerLines(data.offer)) : row(t("Aucune offre"), [t("L'administration de la plateforme en attribue une.")]));
  const asked = new Set(data.requests.map((request) => request.offerId));
  document.querySelector("[data-offer-others]").replaceChildren(...data.offers.filter((offer) => offer.id !== data.offer?.id).map((offer) => row(offer.label, offerLines(offer), data.canSwitch ? [
    // The direction moves to it itself: what it costs, said and accepted first.
    actionButton(t("Passer à cette offre"), async () => {
      const cost = offer.proratedMad > 0
        ? t("Le reste du mois coûte {price} DH HT (différence de prix au prorata des jours), ajouté à votre prochaine facture.", { price: amount(offer.proratedMad, { minimumFractionDigits: 2 }) })
        : t(offer.lower ? "Le nouveau prix s'applique à partir de la prochaine facture, sans remboursement du mois en cours." : "Rien n'est facturé en plus ce mois-ci.");
      const toAdjust = (offer.adjustments ?? []).length > 0 ? `\n\n${t("À ajuster après le changement :")}\n${offer.adjustments.map((line) => `- ${line}`).join("\n")}` : "";
      if (!confirm(`${t("Passer à l'offre {name} maintenant ?", { name: offer.label })}\n\n${cost}${toAdjust}\n\n${t("Le cockpit reçoit ses nouvelles limites dans les minutes qui suivent ; les données sont gardées.")}`)) {
        return;
      }
      try {
        const result = await call(`/api/companies/${encodeURIComponent(offerView.slug)}/offer-switch`, { offerId: offer.id, accept: true });
        offerMessage([
          t("Offre {name} appliquée.", { name: result.offerLabel }),
          result.proratedMad > 0 ? t("{price} DH HT au prorata sur votre prochaine facture.", { price: amount(result.proratedMad, { minimumFractionDigits: 2 }) }) : "",
          result.adjustments.length ? t("À ajuster : {list}", { list: result.adjustments.join(" ") }) : ""
        ].filter(Boolean).join(" "), true);
        await loadOffer(offerView.slug);
      } catch (error) {
        offerMessage(error.message);
      }
    })
  ] : [
    actionButton(asked.has(offer.id) ? t("Demander à nouveau") : t("Demander cette offre"), async () => {
      if (!confirm(t("Demander l'offre {name} ? L'administration de la plateforme vous recontacte et l'applique ; rien ne change avant.", { name: offer.label }))) {
        return;
      }
      try {
        await call(`/api/companies/${encodeURIComponent(offerView.slug)}/offer-request`, { offerId: offer.id });
        offerMessage(t("Demande de l'offre {name} envoyée à l'administration de la plateforme.", { name: offer.label }), true);
        await loadOffer(offerView.slug);
      } catch (error) {
        offerMessage(error.message);
      }
    })
  ])));
  loadSupport(slug).catch(() => {});
  const labels = new Map(data.offers.map((offer) => [offer.id, offer.label]));
  document.querySelector("[data-offer-requests]").replaceChildren(...data.requests.slice().reverse().map((request) => row(t("Demande : {name}", { name: labels.get(request.offerId) ?? request.offerId }), [t("le {date}", { date: dateFormat.format(new Date(request.at)) })])));
}

// --- The support's access, opened by the company's direction -----------------
const supportForm = document.querySelector("[data-form=support]");
const supportRevoke = document.querySelector("[data-support-revoke]");

async function loadSupport(slug) {
  const data = await call(`/api/companies/${encodeURIComponent(slug)}/support`);
  document.querySelector("[data-support-status]").textContent = data.active
    ? t("Ouvert jusqu'au {date} à {time} — {reason}", { date: dateFormat.format(new Date(data.active.expiresAt)), time: new Date(data.active.expiresAt).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" }), reason: data.active.reason })
    : t("Fermé : le support n'a pas accès à votre cockpit.");
  supportRevoke.hidden = !data.active;
}

supportForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  await submit(supportForm, async (data) => {
    const hours = Number(data.hours);
    if (!confirm(t("Ouvrir l'accès du support pour {count} heures, en lecture seule ?", { count: hours }))) {
      return;
    }
    await call(`/api/companies/${encodeURIComponent(offerView.slug)}/support`, { hours, reason: data.reason });
    message(supportForm, t("Accès du support ouvert. Il se ferme seul à l'heure dite."), true);
    await loadSupport(offerView.slug);
  });
});

supportRevoke.addEventListener("click", async () => {
  try {
    await call(`/api/companies/${encodeURIComponent(offerView.slug)}/support/revoke`, {});
    message(supportForm, t("Accès du support fermé."), true);
    await loadSupport(offerView.slug);
  } catch (error) {
    message(supportForm, error.message);
  }
});

// --- The platform's administration (screen 11) ------------------------------
let platformAdmin = false;
let adminData = null;

function adminMessage(text, ok = false) {
  const box = document.querySelector("[data-admin-message]");
  box.textContent = text;
  box.classList.toggle("ok", ok);
}

async function adminAction(path, payload, done) {
  try {
    const result = await call(path, payload);
    adminMessage(done(result), true);
  } catch (error) {
    adminMessage(error.message);
  }
  await loadAdmin().catch(() => {});
}

function companyAdminRow(company) {
  const base = `/api/admin/companies/${encodeURIComponent(company.slug)}`;
  const status = document.createElement("select");
  status.setAttribute("aria-label", `État de ${company.tradeName}`);
  if (company.status === "provisioning") {
    status.append(new Option("En création", "provisioning", true, true));
    status.disabled = true;
  }
  for (const [value, label] of Object.entries(adminData.statuses)) {
    status.append(new Option(label, value, false, value === company.status));
  }
  status.addEventListener("change", () => {
    const label = adminData.statuses[status.value];
    if (!confirm(`Passer ${company.tradeName} à « ${label} » ? Le cockpit suit par la file des travaux.`)) {
      status.value = company.status;
      return;
    }
    adminAction(`${base}/status`, { status: status.value }, () => `${company.tradeName} : ${label}.`);
  });
  const offer = document.createElement("select");
  offer.setAttribute("aria-label", `Offre de ${company.tradeName}`);
  if (!company.offerId) {
    offer.append(new Option("Aucune offre", "", true, true));
  }
  for (const entry of adminData.offers) {
    offer.append(new Option(entry.label, entry.id, false, entry.id === company.offerId));
  }
  offer.disabled = company.status === "provisioning" || company.status === "terminated";
  offer.addEventListener("change", () => {
    const chosen = adminData.offers.find((entry) => entry.id === offer.value);
    if (!chosen || !confirm(`Donner l'offre ${chosen.label} à ${company.tradeName} ? Son cockpit redémarre avec les nouvelles limites ; ses données sont gardées.`)) {
      offer.value = company.offerId ?? "";
      return;
    }
    adminAction(`${base}/offer`, { offerId: chosen.id }, (result) => `${company.tradeName} : offre ${chosen.label}, appliquée par la file des travaux.${result.adjustments.length ? ` À ajuster : ${result.adjustments.join(" ")}` : ""}`);
  });
  const actions = [status, offer];
  if (company.status === "provisioning") {
    actions.push(actionButton("Relancer la création", () => adminAction(`${base}/requeue`, {}, () => `Création de ${company.tradeName} remise dans la file.`)));
  }
  // The direction let the support in: entering, in reading only, is noted.
  if (company.supportUntil) {
    actions.push(actionButton("Entrer (support, lecture seule)", async () => {
      try {
        const { url } = await call(`${base}/support-enter`, {});
        window.location.assign(url);
      } catch (error) {
        adminMessage(error.message);
      }
    }));
  }
  return row(company.tradeName, [
    [company.legalName !== company.tradeName ? company.legalName : null, company.slug, company.contactEmail].filter(Boolean).join(" · "),
    [company.statusLabel, company.offerLabel ? `offre ${company.offerLabel}` : "sans offre", company.promoCode ? `code ${company.promoCode}` : null, company.trialEndsAt && company.status === "trial" ? `essai jusqu'au ${dateFormat.format(new Date(company.trialEndsAt))}` : null, company.supportUntil ? `accès support jusqu'au ${dateFormat.format(new Date(company.supportUntil))} ${new Date(company.supportUntil).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}` : null, `${company.seats.members} membre${company.seats.members > 1 ? "s" : ""}${company.seats.invited ? `, ${company.seats.invited} invité${company.seats.invited > 1 ? "s" : ""}` : ""}`].filter(Boolean).join(" · ")
  ], actions);
}

// The public site: the visits that became companies, and what the legal pages
// say. Numbers and words written with textContent only.
const STEPS = [["visit", "Visites"], ["demo", "Démonstration ouverte"], ["signup_form", "Formulaire d'inscription ouvert"], ["account", "Comptes créés"], ["verified", "Adresses confirmées"], ["company", "Entreprises créées"], ["question", "Questions envoyées"]];
const audienceDays = document.querySelector("[data-audience-days]");
async function loadAudience() {
  const report = await call(`/api/admin/audience?jours=${encodeURIComponent(audienceDays.value)}`);
  const { visit } = report.totals;
  document.querySelector("[data-audience-steps]").replaceChildren(...STEPS.map(([key, label]) => {
    const line = document.createElement("tr");
    const head = document.createElement("th");
    head.scope = "row";
    head.textContent = label;
    line.append(head, ...[report.totals[key], key === "visit" || !visit ? "—" : `${(report.totals[key] / visit * 100).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} %`, report.previous[key]].map((value) => {
      const cell = document.createElement("td");
      cell.textContent = typeof value === "number" ? value.toLocaleString("fr-FR") : value;
      return cell;
    }));
    return line;
  }));
  const plural = (count, one, many) => `${count.toLocaleString("fr-FR")} ${count > 1 ? many : one}`;
  const line = (entry, name) => `${name} : ${plural(entry.visits, "visite", "visites")}, ${plural(entry.accounts, "compte", "comptes")}`;
  document.querySelector("[data-audience-origins]").replaceChildren(
    row("Par langue", report.languages.map((entry) => line(entry, `\u2068${entry.label}\u2069`))),
    row("Par provenance", report.sources.length > 0 ? report.sources.map((entry) => line(entry, entry.name === "direct" ? "Accès direct" : entry.name)) : ["Aucune visite sur la période."])
  );
}
audienceDays.addEventListener("change", () => loadAudience().catch((error) => adminMessage(error.message)));

const siteForm = document.querySelector("[data-form=site]");
function fillSite(site) {
  const box = document.querySelector("[data-site-fields]");
  box.replaceChildren(...site.fields.flatMap((field) => {
    const label = document.createElement("label");
    label.htmlFor = `site-${field.id}`;
    label.textContent = field.label;
    const input = document.createElement("input");
    input.id = `site-${field.id}`;
    input.name = field.id;
    input.maxLength = 300;
    input.value = site.identity[field.id] ?? "";
    const part = document.createElement("div");
    part.append(label, input);
    return [part];
  }));
  siteForm.elements.indexable.value = site.indexable ? "oui" : "non";
  document.querySelector("[data-site-missing]").textContent = site.missing.length > 0 ? `À compléter avant d'ouvrir le site : ${site.missing.join(", ")}.` : "Les informations demandées par la loi sont remplies.";
}
siteForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  await submit(siteForm, async ({ indexable, ...identity }) => {
    const { site } = await call("/api/admin/site", { identity, indexable: indexable === "oui" });
    fillSite(site);
    message(siteForm, "Informations enregistrées.", true);
  });
});

async function loadAdmin() {
  adminData = await call("/api/admin/overview");
  fillSite(adminData.site);
  loadAudience().catch((error) => adminMessage(error.message));
  const questions = adminData.messages ?? [];
  document.querySelector("[data-admin-messages]").replaceChildren(...questions.map((question) => row(`${question.name} · ${question.email}`, [
    [`le ${dateFormat.format(new Date(question.at))}`, question.company].filter(Boolean).join(" · "),
    question.message
  ])));
  document.querySelector("[data-admin-messages-empty]").hidden = questions.length > 0;
  document.querySelector("[data-admin-requests]").replaceChildren(...adminData.requests.map((request) => row(`${request.slug} demande l'offre ${request.offerLabel}`, [`le ${dateFormat.format(new Date(request.at))}`, request.note])));
  document.querySelector("[data-admin-requests-empty]").hidden = adminData.requests.length > 0;
  document.querySelector("[data-admin-jobs]").replaceChildren(...adminData.jobs.map((job) => row(`${job.kindLabel} · ${job.slug ?? "?"}`, [`${({ queued: "en attente", running: "en cours", failed: "en échec" })[job.status] ?? job.status} · essais ${job.attempts ?? 0}`, job.error ?? null])));
  document.querySelector("[data-admin-jobs-empty]").hidden = adminData.jobs.length > 0;
  document.querySelector("[data-admin-companies]").replaceChildren(...adminData.companies.map(companyAdminRow));
  document.querySelector("[data-admin-offers]").replaceChildren(...adminData.offers.map((offer) => row(`${offer.label} (${offer.id})${offer.open ? "" : " · non proposée"}`, [...offerLines(offer), offer.trialDays > 0 ? `essai ${offer.trialDays} jours` : "sans essai"], [
    actionButton("Modifier", () => {
      for (const [key, value] of Object.entries({ id: offer.id, label: offer.label, agentScope: offer.agentScope, priceMad: offer.priceMad ?? "", maxUsers: offer.maxUsers ?? "", maxAgents: offer.maxAgents ?? "", aiBudgetUsd: offer.aiBudgetUsd ?? "", modules: offer.modules ? offer.modules.join(", ") : "", storageMb: offer.storageMb ?? "", trialDays: offer.trialDays ?? 0, open: offer.open ? "oui" : "non" })) {
        offerForm.elements[key].value = String(value);
      }
      offerForm.elements.label.focus();
    })
  ])));
  const promos = adminData.promoCodes ?? [];
  document.querySelector("[data-admin-promos]").replaceChildren(...promos.map((promo) => row(`${promo.code} · ${promo.trialDays} jours d'essai`, [
    [promo.state, promo.maxUses === null ? `${promo.uses} utilisation${promo.uses > 1 ? "s" : ""}` : `${promo.uses} sur ${promo.maxUses} utilisation${promo.maxUses > 1 ? "s" : ""}`, promo.expiresAt ? `jusqu'au ${dateFormat.format(new Date(promo.expiresAt))}` : "sans date limite"].join(" · "),
    promo.companies.length > 0 ? `Utilisé par : ${promo.companies.join(", ")}` : null,
    promo.note
  ], [
    actionButton(promo.active ? "Désactiver" : "Réactiver", () => adminAction(`/api/admin/promo-codes/${encodeURIComponent(promo.code)}/active`, { active: !promo.active }, (result) => `Code ${result.promoCode.code} ${result.promoCode.active ? "réactivé" : "désactivé"}.`), promo.active)
  ])));
  document.querySelector("[data-admin-promos-empty]").hidden = promos.length > 0;
  const scopes = document.querySelector("[data-admin-scopes]");
  if (scopes.options.length === 0) {
    scopes.replaceChildren(...Object.entries(adminData.agentScopes).map(([value, label]) => new Option(label, value)));
  }
}

const promoForm = document.querySelector("[data-form=promo]");
promoForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  await submit(promoForm, async (data) => {
    const { promoCode } = await call("/api/admin/promo-codes", data);
    promoForm.reset();
    await loadAdmin();
    message(promoForm, `Code ${promoCode.code} créé : ${promoCode.trialDays} jours d'essai gratuit.`, true);
  });
});

const offerForm = document.querySelector("[data-form=offer]");
offerForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  await submit(offerForm, async (data) => {
    const { id, open, ...fields } = data;
    const payload = { ...fields, open: open === "oui" };
    if (!payload.label) {
      delete payload.label;
    }
    const { offer } = await call(`/api/admin/offers/${encodeURIComponent(id.trim())}`, payload);
    message(offerForm, `Offre ${offer.label} enregistrée.`, true);
    await loadAdmin();
  });
});

// Who is signed in. A visitor without a session's cookie is not asked for; a
// portal that does not answer is not a person signed out, and says so.
let hasSession = true;
async function askMe() {
  if (!hasSession && !account) {
    return null;
  }
  return call("/api/auth/me").catch(() => null);
}

async function signedInAccount() {
  if (!account) {
    const data = await askMe();
    account = data?.account ?? null;
    platformAdmin = Boolean(data?.platformAdmin);
  }
  return account;
}

// Why the way through Google did not end in a session (platform/server.js).
const GOOGLE_FAILURES = Object.freeze({
  annule: "La connexion avec Google a été annulée.",
  expire: "La connexion avec Google a pris trop de temps. Recommencez.",
  adresse: "Google n'a pas confirmé cette adresse e-mail. Créez votre compte avec l'e-mail et un mot de passe.",
  suspendu: "Ce compte est suspendu. Contactez le responsable de votre entreprise.",
  refuse: "Google n'a pas confirmé la connexion. Réessayez dans un instant.",
  erreur: "La connexion avec Google n'a pas abouti. Recommencez depuis le portail."
});

async function render() {
  const { path, params } = route();
  if (path === "offre") {
    if (!(await signedInAccount())) {
      location.hash = "#/connexion";
      return;
    }
    show("offre");
    offerMessage("");
    await loadOffer(params.get("entreprise") ?? "").catch((error) => offerMessage(error.message));
    return;
  }
  if (path === "admin") {
    if (!(await signedInAccount())) {
      location.hash = "#/connexion";
      return;
    }
    show("admin");
    adminMessage("");
    await loadAdmin().catch((error) => adminMessage(error.message));
    return;
  }
  if (path === "invitation") {
    await showInvitation(params.get("jeton") ?? "");
    return;
  }
  if (path === "equipe") {
    if (!account) {
      account = (await askMe())?.account ?? null;
    }
    if (!account) {
      location.hash = "#/connexion";
      return;
    }
    show("equipe");
    teamMessage("");
    message(inviteForm, "");
    await loadTeam(params.get("entreprise") ?? "").catch((error) => {
      teamMessage(error.message);
    });
    return;
  }
  if (path === "verifier") {
    show("verifier");
    if (params.get("jeton")) {
      await verify(params.get("jeton"));
    }
    return;
  }
  if (path === "accueil") {
    // Read again here: after a sign-in, whether the person administers the platform.
    const me = await askMe();
    account = me?.account ?? null;
    platformAdmin = Boolean(me?.platformAdmin);
    document.querySelector("[data-admin-link]").hidden = !platformAdmin;
    if (!account) {
      location.hash = "#/connexion";
      return;
    }
    // Again here: the offer chosen on the public page is the one ticked.
    if (companyForm.hidden) {
      fillOffers(offers);
    }
    show("accueil");
    await loadCompanies().catch(() => {
      document.querySelector("[data-companies-empty]").textContent = t("Impossible de charger vos entreprises. Rechargez la page.");
      document.querySelector("[data-companies-empty]").hidden = false;
    });
    return;
  }
  if (path === "bienvenue") {
    await signedInAccount();
    show("bienvenue");
    if (!account) {
      countOnce("visit");
    }
    // « ?voir=offres »: one of the page's sections, by its name.
    const section = document.querySelector(`[data-section="${CSS.escape(params.get("voir") ?? "")}"]`);
    if (section && !section.hidden) {
      section.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
      section.focus({ preventScroll: true });
    } else {
      window.scrollTo(0, 0);
    }
    return;
  }
  // Back from Google with a session: on to the invitation waiting, or home.
  if (path === "connecte") {
    hasSession = true;
    account = (await askMe())?.account ?? null;
    location.hash = account ? (pendingInvitation() ? "#/invitation" : "#/accueil") : "#/connexion?google=erreur";
    return;
  }
  show(views.some((view) => view.dataset.view === path) ? path : "connexion");
  if (path === "connexion" && params.get("google")) {
    message(loginForm, t(GOOGLE_FAILURES[params.get("google")] ?? GOOGLE_FAILURES.erreur));
  }
  if (path === "inscription") {
    countOnce("signup_form");
  }
}

// Another language opens on the same view.
for (const link of document.querySelectorAll(".languages a")) {
  link.addEventListener("click", () => {
    link.hash = location.hash;
  });
}

async function start() {
  const config = await call("/api/config").catch(() => null);
  if (config) {
    fillChoices(config);
  }
  // The public demonstration, when the platform has one: « Voir la
  // démonstration » opens it, beside this page; without one, the link keeps
  // showing the page's own examples.
  if (typeof config?.demoUrl === "string" && /^(https:\/\/|http:\/\/(localhost|127\.0\.0\.1)[:/])/.test(config.demoUrl)) {
    for (const link of document.querySelectorAll("[data-demo-link]")) {
      link.href = config.demoUrl + (link.dataset.demoHash ?? "");
      link.target = "_blank";
      link.rel = "noopener";
    }
  }
  hasSession = config?.session !== false;
  // « Continuer avec Google », when the platform has its Google client: the
  // language and where the visit came from go with it, for the account.
  if (config?.google === true) {
    for (const way of document.querySelectorAll("[data-google]")) {
      way.hidden = false;
    }
    for (const link of document.querySelectorAll("[data-google-link]")) {
      link.href = `/api/auth/google?${new URLSearchParams({ langue: language, source: visitSource() })}`;
    }
  }
  if (config?.minPasswordLength) {
    minPasswordLength = config.minPasswordLength;
    for (const hint of document.querySelectorAll("[data-password-hint]")) {
      hint.textContent = t("Au moins {count} caractères.", { count: minPasswordLength });
    }
  }
  if (!location.hash || location.hash === "#/connexion") {
    account = (await askMe())?.account ?? null;
    if (account) {
      history.replaceState(null, "", "#/accueil");
    }
  }
  window.addEventListener("hashchange", render);
  await render();
}

start();

// The agents' clips (src/frontend/visages): a click on « L'écouter se
// présenter » or « Écouter Le Gérant » plays the clip, with its sound, in a
// player above the page; closing it stops the sound. The silent loops stop
// for those who ask their system for less motion.
const talkPlayer = document.querySelector("[data-talk-player]");
document.addEventListener("click", (event) => {
  const button = event.target.closest?.("[data-talk]");
  if (!button || !talkPlayer) {
    return;
  }
  const address = button.dataset.talk;
  if (!/^\/visages\/[a-z0-9_-]+\.(mp4|webm)\?v=[\w-]+$/.test(address)) {
    return;
  }
  const video = talkPlayer.querySelector("video");
  video.src = address;
  talkPlayer.showModal();
  video.play().catch(() => {});
});
talkPlayer?.addEventListener("close", () => {
  const video = talkPlayer.querySelector("video");
  video.pause();
  video.removeAttribute("src");
  video.load();
});
if (globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
  for (const loop of document.querySelectorAll("video[data-loop]")) {
    loop.removeAttribute("autoplay");
    loop.pause();
  }
}
