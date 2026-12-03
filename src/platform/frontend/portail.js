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
  return { path: path || "connexion", params: new URLSearchParams(query) };
}

function show(name) {
  for (const view of views) {
    view.hidden = view.dataset.view !== name;
  }
  const first = document.querySelector(`[data-view="${name}"] input`);
  first?.focus();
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
  location.hash = "#/connexion";
});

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
    meta.textContent = [
      company.roleLabel,
      company.trialEndsAt ? `Essai jusqu'au ${dateFormat.format(new Date(company.trialEndsAt))}` : company.statusLabel,
      offer?.label
    ].filter(Boolean).join(" · ");
    let action;
    if (company.cockpitUrl) {
      // A fresh ticket at each click: it lasts a minute and opens once.
      action = document.createElement("button");
      action.type = "button";
      action.className = "company-action";
      action.textContent = "Ouvrir";
      action.setAttribute("aria-label", `Ouvrir le cockpit de ${company.tradeName}`);
      action.addEventListener("click", async () => {
        action.disabled = true;
        try {
          const { url } = await call(`/api/companies/${encodeURIComponent(company.slug)}/enter`, {});
          location.assign(url);
        } catch (error) {
          meta.textContent = error.message;
          action.disabled = false;
        }
      });
    } else {
      action = document.createElement("span");
      action.className = "company-waiting";
      action.textContent = company.memberStatus === "suspended" ? "Accès suspendu" : company.status === "provisioning" ? "En préparation" : "Accès fermé";
    }
    item.append(name, action, meta);
    if (company.canManage) {
      const team = document.createElement("button");
      team.type = "button";
      team.className = "company-team";
      team.textContent = "Gérer l'équipe";
      team.setAttribute("aria-label", `Gérer l'équipe de ${company.tradeName}`);
      team.addEventListener("click", () => {
        location.hash = `#/equipe?entreprise=${encodeURIComponent(company.slug)}`;
      });
      item.append(team);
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
  }
}

newCompanyButton.addEventListener("click", () => showCompanyForm(true));
document.querySelector("[data-cancel-company]").addEventListener("click", () => showCompanyForm(false));

companyForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  await submit(companyForm, async (data) => {
    await call("/api/companies", data);
    showCompanyForm(false);
    fillOffers(offers);
    await loadCompanies();
  });
});

// The offers, written with textContent only, the first one chosen.
function fillOffers(list) {
  offers = list ?? [];
  const box = document.querySelector("[data-offers]");
  const legend = box.querySelector("legend");
  const limit = (value, one, many) => (value === null ? `${many} sans limite` : `${value} ${value > 1 ? many : one}`);
  box.replaceChildren(legend, ...offers.map((offer, index) => {
    const label = document.createElement("label");
    label.className = "offer";
    const input = document.createElement("input");
    input.type = "radio";
    input.name = "offerId";
    input.value = offer.id;
    input.checked = index === 0;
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

function fillChoices(config) {
  fillOffers(config.offers);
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
  item.append(name, meta);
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
  item.append(name, meta, actions);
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

async function render() {
  const { path, params } = route();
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
    if (!account) {
      account = await call("/api/auth/me").then((data) => data.account, () => null);
    }
    if (!account) {
      location.hash = "#/connexion";
      return;
    }
    document.querySelector("[data-hello]").textContent = `Bonjour ${account.name}`;
    document.querySelector("[data-account-email]").textContent = account.email;
    show("accueil");
    await loadCompanies().catch(() => {
      document.querySelector("[data-companies-empty]").textContent = "Impossible de charger vos entreprises. Rechargez la page.";
      document.querySelector("[data-companies-empty]").hidden = false;
    });
    return;
  }
  show(views.some((view) => view.dataset.view === path) ? path : "connexion");
}

async function start() {
  const config = await call("/api/config").catch(() => null);
  if (config) {
    fillChoices(config);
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
