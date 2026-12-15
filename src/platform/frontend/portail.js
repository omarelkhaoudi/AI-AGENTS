// The portal's pages: one view per address after the #, so that the token of
// an e-mail link (#/verifier?jeton=…) is never sent to the server in the URL
// nor kept in its logs.

const views = [...document.querySelectorAll("[data-view]")];
let account = null;
let minPasswordLength = 10;
let offers = [];
let refreshTimer = null;
const dateFormat = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric" });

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
  const response = await fetch(path, {
    method: payload === undefined ? "GET" : "POST",
    headers: payload === undefined ? {} : { "Content-Type": "application/json" },
    body: payload === undefined ? undefined : JSON.stringify(payload),
    credentials: "same-origin"
  });
  const data = await response.json().catch(() => ({ error: "Le portail ne répond pas. Réessayez dans un instant." }));
  if (!response.ok) {
    const error = new Error(data.error || "Une erreur est survenue.");
    error.code = data.details?.code;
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
    message(form, error.message || "Le portail ne répond pas. Réessayez dans un instant.");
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
    loginForm.reset();
    location.hash = pendingInvitation() ? "#/invitation" : "#/accueil";
  });
  resendButton.hidden = error?.code !== "EMAIL_NOT_VERIFIED";
});

resendButton.addEventListener("click", async () => {
  const data = values(loginForm);
  try {
    await call("/api/auth/resend-verification", { email: data.email, password: data.password });
    message(loginForm, "Un nouveau lien de confirmation vient de vous être envoyé.", true);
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
      throw new Error(`Le mot de passe doit faire au moins ${minPasswordLength} caractères.`);
    }
    await call("/api/auth/signup", { name: data.name, email: data.email, password: data.password });
    signupForm.reset();
    sent(`Si l'adresse ${data.email.trim()} est correcte, un lien de confirmation vient d'y être envoyé. Ouvrez-le pour activer votre compte.`);
  });
});

const forgotForm = document.querySelector("[data-form=forgot]");
forgotForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  await submit(forgotForm, async (data) => {
    await call("/api/auth/forgot-password", { email: data.email });
    forgotForm.reset();
    sent("Si un compte existe pour cette adresse, un lien pour choisir un nouveau mot de passe vient d'y être envoyé. Il est valable une heure.");
  });
});

const resetForm = document.querySelector("[data-form=reset]");
resetForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  await submit(resetForm, async (data) => {
    if (data.password !== data.confirm) {
      throw new Error("Les deux mots de passe sont différents.");
    }
    await call("/api/auth/reset-password", { token: route().params.get("jeton") ?? "", password: data.password });
    resetForm.reset();
    history.replaceState(null, "", "#/connexion");
    show("connexion");
    message(loginForm, "Mot de passe enregistré. Connectez-vous avec le nouveau.", true);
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
      company.roleLabel ? tag(company.roleLabel) : null,
      tag(company.trialEndsAt ? `Essai jusqu'au ${dateFormat.format(new Date(company.trialEndsAt))}` : company.statusLabel, COMPANY_TONES[company.status] ?? ""),
      offer?.label ? tag(offer.label) : null
    ].filter(Boolean));
    let action;
    if (company.cockpitUrl) {
      // A fresh ticket at each click: it lasts a minute and opens once.
      action = document.createElement("button");
      action.type = "button";
      action.className = "company-action";
      action.append("Ouvrir", icon("open"));
      action.setAttribute("aria-label", `Ouvrir le cockpit de ${company.tradeName}`);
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
      action = tag(company.memberStatus === "suspended" ? "Accès suspendu" : preparing ? "En préparation" : "Accès fermé", preparing ? "warn" : "danger");
      action.classList.add("company-waiting");
      action.prepend(icon(preparing ? "clock" : "lock"));
    }
    item.append(mark("company-avatar", initials(company.tradeName)), name, action, meta);
    if (company.canManage) {
      const team = document.createElement("button");
      team.type = "button";
      team.className = "company-team";
      team.append(icon("users"), "Gérer l'équipe");
      team.setAttribute("aria-label", `Gérer l'équipe de ${company.tradeName}`);
      team.addEventListener("click", () => {
        location.hash = `#/equipe?entreprise=${encodeURIComponent(company.slug)}`;
      });
      const offer = document.createElement("button");
      offer.type = "button";
      offer.className = "company-team";
      offer.append(icon("card"), "Offre et facturation");
      offer.setAttribute("aria-label", `Offre de ${company.tradeName}`);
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
      promoStatus(`Code ${promoCode.code} : ${promoCode.trialDays} jours d'essai gratuit.`, true);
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
  const limit = (value, one, many) => (value === null ? `${many} sans limite` : `${value} ${value > 1 ? many : one}`);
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
    price.textContent = offer.priceMad === null ? "Sur devis" : `${offer.priceMad.toLocaleString("fr-FR")} DH/mois HT`;
    const details = document.createElement("span");
    details.className = "offer-details";
    details.textContent = [
      limit(offer.maxUsers, "utilisateur", "utilisateurs"),
      offer.agents,
      offer.maxAgents === null ? null : limit(offer.maxAgents, "agent", "agents"),
      offer.trialDays > 0 ? `essai ${offer.trialDays} jours` : null
    ].filter(Boolean).join(" · ");
    label.append(input, name, price, details);
    return label;
  }));
}

// The offers on the public page: one card each, written with textContent
// only. Without an open offer, the section and the links to it stay hidden.
function fillPublicOffers(list) {
  const open = list ?? [];
  const limit = (value, one, many) => (value === null || value === undefined ? `${many} sans limite` : `${value} ${value > 1 ? many : one}`);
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
    price.textContent = offer.priceMad === null || offer.priceMad === undefined ? "Sur devis" : `${Number(offer.priceMad).toLocaleString("fr-FR")} DH`;
    if (offer.priceMad !== null && offer.priceMad !== undefined) {
      const unit = document.createElement("small");
      unit.textContent = "par mois, hors taxes";
      price.append(unit);
    }
    const lines = document.createElement("ul");
    lines.className = "plan-lines";
    lines.append(...[
      limit(offer.maxUsers, "utilisateur", "utilisateurs"),
      offer.agents,
      offer.maxAgents === null || offer.maxAgents === undefined ? null : limit(offer.maxAgents, "agent", "agents"),
      offer.modules ? `Modules : ${offer.modules.join(", ")}` : "Tous les modules",
      offer.trialDays > 0 ? `Essai de ${offer.trialDays} jours` : null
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
    choose.textContent = `Choisir ${offer.label}`;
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
  note.textContent = note.hidden ? "" : `Chaque offre commence par un essai de ${trials[0]} jours.`;
}

const contactForm = document.querySelector("[data-form=contact]");
contactForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  await submit(contactForm, async (data) => {
    await call("/api/contact", data);
    contactForm.reset();
    message(contactForm, "Votre question est bien arrivée. La réponse vous parviendra par e-mail.", true);
  });
});

function fillChoices(config) {
  fillOffers(config.offers);
  fillPublicOffers(config.offers);
  for (const select of document.querySelectorAll("[data-choices]")) {
    const choices = config[select.dataset.choices] ?? {};
    const kept = [...select.options].filter((option) => option.value === "");
    select.replaceChildren(...kept, ...Object.entries(choices).map(([value, label]) => new Option(label, value)));
  }
  document.querySelector("#company-country").value = "MA";
  document.querySelector("#company-language").value = "fr";
}

async function verify(token) {
  const text = document.querySelector("[data-verify-text]");
  text.textContent = "Vérification en cours…";
  // The token leaves the address bar at once: a shared screen or a copied
  // link does not carry it further.
  history.replaceState(null, "", "#/verifier");
  try {
    await call("/api/auth/verify-email", { token });
    text.textContent = "Votre adresse est confirmée. Vous pouvez vous connecter.";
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
  name.textContent = member.self ? `${member.name} (vous)` : member.name;
  const meta = document.createElement("span");
  meta.className = "person-meta";
  meta.textContent = [member.email, member.roleLabel, member.status === "suspended" ? member.statusLabel : null].filter(Boolean).join(" · ");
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
    select.setAttribute("aria-label", `Rôle de ${member.name}`);
    for (const [value, label] of Object.entries(data.roles)) {
      select.append(new Option(label, value, false, value === member.role));
    }
    if (!Object.hasOwn(data.roles, member.role)) {
      select.prepend(new Option(member.roleLabel, member.role, true, true));
    }
    select.addEventListener("change", () => teamAction(`${base}/role`, { role: select.value }, (result) => `${member.name} : ${result.roleLabel}.`));
    actions.append(select);
  }
  if (member.changeable) {
    const suspended = member.status === "suspended";
    actions.append(actionButton(suspended ? "Réactiver" : "Suspendre", () => {
      if (!suspended && !confirm(`Suspendre l'accès de ${member.name} ? Ses sessions dans le cockpit sont fermées ; son travail reste.`)) {
        return;
      }
      teamAction(`${base}/status`, { status: suspended ? "active" : "suspended" }, (result) => suspended
        ? `Accès de ${member.name} rouvert.`
        : `Accès de ${member.name} suspendu.${result.cockpitNotified ? "" : " Le cockpit n'a pas répondu : ses sessions s'y ferment au plus tard dans 12 heures."}`);
    }));
    actions.append(actionButton("Retirer", () => {
      if (confirm(`Retirer ${member.name} de l'entreprise ? Il faudra une nouvelle invitation pour revenir.`)) {
        teamAction(`${base}/remove`, {}, () => `${member.name} ne fait plus partie de l'entreprise.`);
      }
    }, true));
  }
  if (member.transferable) {
    actions.append(actionButton("Transmettre l'entreprise", () => {
      if (confirm(`Transmettre l'entreprise à ${member.name} ? Il en devient le propriétaire et vous restez administrateur.`)) {
        teamAction(`${base}/transfer`, {}, () => `${member.name} est maintenant propriétaire de l'entreprise.`);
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
  meta.textContent = [invitation.roleLabel, invitation.expired ? "lien expiré" : `valable jusqu'au ${dateFormat.format(new Date(invitation.expiresAt))}`].join(" · ");
  const actions = document.createElement("div");
  actions.className = "person-actions";
  actions.append(
    actionButton("Renvoyer", () => teamAction(`${base}/resend`, {}, () => `Nouveau lien envoyé à ${invitation.email} ; l'ancien ne fonctionne plus.`)),
    actionButton("Annuler", () => teamAction(`${base}/cancel`, {}, () => `Invitation de ${invitation.email} annulée.`), true)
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
  document.querySelector("[data-team-title]").textContent = `Équipe · ${data.company.tradeName}`;
  document.querySelector("[data-team-seats]").textContent = data.seats.max === null
    ? `${data.seats.used} accès utilisé${data.seats.used > 1 ? "s" : ""}, invitations en attente comprises.`
    : `${data.seats.used} accès sur ${data.seats.max} prévus par l'offre, invitations en attente comprises.`;
  document.querySelector("[data-team-members]").replaceChildren(...data.members.map((member) => personRow(member, data)));
  document.querySelector("[data-team-invitations]").replaceChildren(...data.invitations.map(invitationRow));
  document.querySelector("[data-team-invitations-empty]").hidden = data.invitations.length > 0;
  const roles = document.querySelector("[data-team-roles]");
  const chosen = roles.value;
  roles.replaceChildren(...Object.entries(data.roles).map(([value, label]) => new Option(label, value)));
  roles.value = Object.hasOwn(data.roles, chosen) ? chosen : "viewer";
}

const inviteForm = document.querySelector("[data-form=invite]");
inviteForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  await submit(inviteForm, async (data) => {
    const { invitation } = await call(`/api/companies/${encodeURIComponent(teamView.slug)}/invitations`, { email: data.email, role: data.role });
    inviteForm.querySelector("input[name=email]").value = "";
    message(inviteForm, `Invitation envoyée à ${invitation.email}.`, true);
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
  text.textContent = `${invitation.invitedBy || "Le responsable"} vous invite à rejoindre ${invitation.company} avec le rôle « ${invitation.roleLabel} ». L'invitation est pour l'adresse ${invitation.email}.`;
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
    box.textContent = `Vous êtes connecté avec ${account.email}. Connectez-vous avec ${invitation.email} pour accepter.`;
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
      empty.textContent = joined.already ? `Vous étiez déjà membre de ${joined.company}.` : `Bienvenue chez ${joined.company} : vous la retrouvez dans vos entreprises.`;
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
const money = (value) => (value === null || value === undefined ? "Sur devis" : `${Number(value).toLocaleString("fr-FR")} DH/mois HT`);
const limitText = (value, one, many) => (value === null || value === undefined ? `${many} sans limite` : `${value} ${value > 1 ? many : one}`);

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
    [limitText(offer.maxUsers, "utilisateur", "utilisateurs"), offer.agents, offer.maxAgents === null ? null : limitText(offer.maxAgents, "agent", "agents")].filter(Boolean).join(" · "),
    offer.aiBudgetUsd === null || offer.aiBudgetUsd === undefined ? "Usage IA sans plafond mensuel" : `Usage IA inclus : ${offer.aiBudgetUsd} $ par mois ; Le Gérant s'arrête une fois le budget atteint, sans dépassement facturé.`,
    [offer.modules ? `Modules : ${offer.modules.join(", ")}` : "Tous les modules", offer.storageMb === null || offer.storageMb === undefined ? "stockage sans limite" : `stockage ${offer.storageMb} Mo`].join(" · ")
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
  document.querySelector("[data-offer-title]").textContent = `Offre · ${data.company.tradeName}`;
  document.querySelector("[data-offer-status]").textContent = [
    data.statusLabel,
    data.trialEndsAt ? `essai jusqu'au ${dateFormat.format(new Date(data.trialEndsAt))}` : null,
    data.seats.max === null ? `${data.seats.members} membre${data.seats.members > 1 ? "s" : ""}` : `${data.seats.members} membre${data.seats.members > 1 ? "s" : ""} sur ${data.seats.max} places`,
    data.seats.invited > 0 ? `${data.seats.invited} invitation${data.seats.invited > 1 ? "s" : ""} en attente` : null
  ].filter(Boolean).join(" · ");
  document.querySelector("[data-offer-explanation]").textContent = data.explanation;
  document.querySelector("[data-offer-current]").replaceChildren(data.offer ? row(data.offer.label, offerLines(data.offer)) : row("Aucune offre", ["L'administration de la plateforme en attribue une."]));
  const asked = new Set(data.requests.map((request) => request.offerId));
  document.querySelector("[data-offer-others]").replaceChildren(...data.offers.filter((offer) => offer.id !== data.offer?.id).map((offer) => row(offer.label, offerLines(offer), data.canSwitch ? [
    // The direction moves to it itself: what it costs, said and accepted first.
    actionButton("Passer à cette offre", async () => {
      const cost = offer.proratedMad > 0
        ? `Le reste du mois coûte ${offer.proratedMad.toLocaleString("fr-FR", { minimumFractionDigits: 2 })} DH HT (différence de prix au prorata des jours), ajouté à votre prochaine facture.`
        : offer.lower ? "Le nouveau prix s'applique à partir de la prochaine facture, sans remboursement du mois en cours." : "Rien n'est facturé en plus ce mois-ci.";
      const toAdjust = (offer.adjustments ?? []).length > 0 ? `\n\nÀ ajuster après le changement :\n${offer.adjustments.map((line) => `- ${line}`).join("\n")}` : "";
      if (!confirm(`Passer à l'offre ${offer.label} maintenant ?\n\n${cost}${toAdjust}\n\nLe cockpit reçoit ses nouvelles limites dans les minutes qui suivent ; les données sont gardées.`)) {
        return;
      }
      try {
        const result = await call(`/api/companies/${encodeURIComponent(offerView.slug)}/offer-switch`, { offerId: offer.id, accept: true });
        offerMessage(`Offre ${result.offerLabel} appliquée.${result.proratedMad > 0 ? ` ${result.proratedMad.toLocaleString("fr-FR", { minimumFractionDigits: 2 })} DH HT au prorata sur votre prochaine facture.` : ""}${result.adjustments.length ? ` À ajuster : ${result.adjustments.join(" ")}` : ""}`, true);
        await loadOffer(offerView.slug);
      } catch (error) {
        offerMessage(error.message);
      }
    })
  ] : [
    actionButton(asked.has(offer.id) ? "Demander à nouveau" : "Demander cette offre", async () => {
      if (!confirm(`Demander l'offre ${offer.label} ? L'administration de la plateforme vous recontacte et l'applique ; rien ne change avant.`)) {
        return;
      }
      try {
        await call(`/api/companies/${encodeURIComponent(offerView.slug)}/offer-request`, { offerId: offer.id });
        offerMessage(`Demande de l'offre ${offer.label} envoyée à l'administration de la plateforme.`, true);
        await loadOffer(offerView.slug);
      } catch (error) {
        offerMessage(error.message);
      }
    })
  ])));
  loadSupport(slug).catch(() => {});
  const labels = new Map(data.offers.map((offer) => [offer.id, offer.label]));
  document.querySelector("[data-offer-requests]").replaceChildren(...data.requests.slice().reverse().map((request) => row(`Demande : ${labels.get(request.offerId) ?? request.offerId}`, [`le ${dateFormat.format(new Date(request.at))}`])));
}

// --- The support's access, opened by the company's direction -----------------
const supportForm = document.querySelector("[data-form=support]");
const supportRevoke = document.querySelector("[data-support-revoke]");

async function loadSupport(slug) {
  const data = await call(`/api/companies/${encodeURIComponent(slug)}/support`);
  document.querySelector("[data-support-status]").textContent = data.active
    ? `Ouvert jusqu'au ${dateFormat.format(new Date(data.active.expiresAt))} à ${new Date(data.active.expiresAt).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })} — ${data.active.reason}`
    : "Fermé : le support n'a pas accès à votre cockpit.";
  supportRevoke.hidden = !data.active;
}

supportForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  await submit(supportForm, async (data) => {
    const hours = Number(data.hours);
    if (!confirm(`Ouvrir l'accès du support pour ${hours} heure${hours > 1 ? "s" : ""}, en lecture seule ?`)) {
      return;
    }
    await call(`/api/companies/${encodeURIComponent(offerView.slug)}/support`, { hours, reason: data.reason });
    message(supportForm, "Accès du support ouvert. Il se ferme seul à l'heure dite.", true);
    await loadSupport(offerView.slug);
  });
});

supportRevoke.addEventListener("click", async () => {
  try {
    await call(`/api/companies/${encodeURIComponent(offerView.slug)}/support/revoke`, {});
    message(supportForm, "Accès du support fermé.", true);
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

async function loadAdmin() {
  adminData = await call("/api/admin/overview");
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

async function signedInAccount() {
  if (!account) {
    const data = await call("/api/auth/me").catch(() => null);
    account = data?.account ?? null;
    platformAdmin = Boolean(data?.platformAdmin);
  }
  return account;
}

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
      account = await call("/api/auth/me").then((data) => data.account, () => null);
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
    const me = await call("/api/auth/me").catch(() => null);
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
      document.querySelector("[data-companies-empty]").textContent = "Impossible de charger vos entreprises. Rechargez la page.";
      document.querySelector("[data-companies-empty]").hidden = false;
    });
    return;
  }
  if (path === "bienvenue") {
    await signedInAccount();
    show("bienvenue");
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
  show(views.some((view) => view.dataset.view === path) ? path : "connexion");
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
      link.href = config.demoUrl;
      link.target = "_blank";
      link.rel = "noopener";
    }
  }
  if (config?.minPasswordLength) {
    minPasswordLength = config.minPasswordLength;
    for (const hint of document.querySelectorAll("[data-password-hint]")) {
      hint.textContent = `Au moins ${minPasswordLength} caractères.`;
    }
  }
  if (!location.hash || location.hash === "#/connexion") {
    account = await call("/api/auth/me").then((data) => data.account, () => null);
    if (account) {
      history.replaceState(null, "", "#/accueil");
    }
  }
  window.addEventListener("hashchange", render);
  await render();
}

start();
