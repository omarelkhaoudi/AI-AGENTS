import { interfaceLanguage, viewLabel, viewTitle } from "./interface-language.js";
import { initShell } from "./shell.js";
import { createDashboard, monthSeries, sparklinePath } from "./charts.js";
import { AVATAR_IDS, INITIALS, avatarLabel, avatarSvg, faceOf, isAvatar } from "./avatars.js";
import { safeSignupUrl, tourStep } from "./demo-tour.js";
import { answerText, answered as welcomeAnswered, conversationProgress, conversationQuestions, nextQuestion, openQuestions, openingLines, proposalFor } from "./welcome.js";

const state = {
  current: null,
  history: [],
  approvals: []
};

const DIRECTOR_SECTIONS = Object.freeze([
  ["CE QUI VA BIEN", "CE QUI VA BIEN"],
  ["RETARDS / PROBLEMES", "RETARDS / PROBLÈMES"],
  ["A ENCAISSER", "À ENCAISSER"],
  ["A COMMANDER", "À COMMANDER"],
  ["RISQUES / BLOCAGES", "RISQUES / BLOCAGES"],
  ["DECISIONS NECESSAIRES", "DÉCISIONS NÉCESSAIRES"],
  ["CE QUI NECESSITE UNE ACTION COMMERCIALE", "ACTION COMMERCIALE"],
  ["CE QUI NECESSITE UNE ACTION MARKETING OU COMMUNICATION", "ACTION MARKETING / COMMUNICATION"],
  ["CE QUI NECESSITE UNE INTERVENTION SAV", "INTERVENTION SAV"],
  ["CE QUI PRESENTE UN RISQUE JURIDIQUE", "RISQUE JURIDIQUE"]
]);

// CDC section 29 asks the situation question to answer with, among other things,
// revenue, collections and receivables as three separate figures, and purchase
// needs as a fourth. The Director already computes them; the cockpit read the
// ten headings and the provenance and dropped the figures on the floor.
//
// Each row names the aggregate it reads, the totals it shows and the count that
// goes beside them. Collections and receivables share one aggregate and differ
// by which totals they read: the second is the overdue share of the first.
const DIRECTOR_FIGURES = Object.freeze([
  ["CHIFFRE D'AFFAIRES", "invoices", "totalsByCurrency", "invoices", "facture(s)"],
  ["ENCAISSEMENTS", "payments", "totalsByCurrency", "receivables", "creance(s)"],
  ["CREANCES EN RETARD", "payments", "overdueTotalsByCurrency", "overdue", "en retard"]
]);

// How each heading reads at a glance: its icon, and its tone. Green is good
// news, red needs attention, amber needs a decision, blue is money or material
// to follow; the others stay neutral.
const SECTION_META = Object.freeze({
  "CE QUI VA BIEN": { icon: "check-circle", tone: "good" },
  "RETARDS / PROBLEMES": { icon: "clock", tone: "danger" },
  "A ENCAISSER": { icon: "wallet", tone: "info" },
  "A COMMANDER": { icon: "cart", tone: "info" },
  "RISQUES / BLOCAGES": { icon: "alert", tone: "danger" },
  "DECISIONS NECESSAIRES": { icon: "user-check", tone: "warn" },
  "CE QUI NECESSITE UNE ACTION COMMERCIALE": { icon: "trend", tone: "neutral" },
  "CE QUI NECESSITE UNE ACTION MARKETING OU COMMUNICATION": { icon: "megaphone", tone: "neutral" },
  "CE QUI NECESSITE UNE INTERVENTION SAV": { icon: "wrench", tone: "neutral" },
  "CE QUI PRESENTE UN RISQUE JURIDIQUE": { icon: "scale", tone: "neutral" }
});

const FIGURE_ICONS = Object.freeze({
  "CHIFFRE D'AFFAIRES": "trend",
  ENCAISSEMENTS: "wallet",
  "CREANCES EN RETARD": "alert",
  COMMANDES: "package",
  "BESOINS MATIERES": "cart"
});

// The team, in the order of CDC section 15. Each agent has initials and a hue
// of its own, so it is recognised in every list without reading its name.
const AGENT_ROSTER = Object.freeze([
  { id: "director", initials: "Gé", color: "#0d7a58", role: "Orchestre l'équipe et consolide le point du jour." },
  { id: "commercial", initials: "Co", color: "#2c6e9b", role: "Devis, relances clients et pipeline commercial." },
  { id: "finance", initials: "Fi", color: "#3f7d4e", role: "Encaissements, créances, factures et échéances." },
  { id: "production", initials: "Pr", color: "#b8641e", role: "Planning atelier, avancement et retards." },
  { id: "dessinateur_2d3d", initials: "2D", color: "#367d91", role: "Plans 2D/3D et fiche technique du meuble.", parent: "Production" },
  { id: "dessinateur_methodes", initials: "Mé", color: "#956030", role: "Débit, calepinage et fiches par opération.", parent: "Production" },
  { id: "purchasing", initials: "Ac", color: "#7a5ba6", role: "Matières, fournisseurs, stock et besoins d'achat." },
  { id: "hr", initials: "RH", color: "#a64b6b", role: "Présences, contrats et besoins de personnel." },
  { id: "marketing", initials: "Ma", color: "#c2852b", role: "Campagnes, offres et positionnement." },
  { id: "community_manager", initials: "CM", color: "#d0688a", role: "Réseaux sociaux et contenus.", parent: "Marketing" },
  { id: "legal", initials: "Ju", color: "#4f5d75", role: "Contrats, clauses, risques et échéances juridiques." },
  { id: "administration", initials: "Ad", color: "#6b6f2a", role: "Registre des documents et dossiers clients." },
  { id: "after_sales", initials: "SA", color: "#2f8a87", role: "Réclamations, garanties et qualité après livraison." }
]);

// The microphone records in the browser; the server turns it into text with
// the transcriber of WhatsApp's voice notes. Enabled once the server says it
// can transcribe.
const VOICE_INTERFACE = Object.freeze({
  status: "server_transcription",
  maxSeconds: 180,
  externalConnectionsEnabled: false
});

const form = document.querySelector("#director-form");
const messageInput = document.querySelector("#director-message");
const summarySubtitle = document.querySelector("#summary-subtitle");
const summaryContent = document.querySelector("#summary-content");
const briefingReport = document.querySelector("#briefing-report");
const planList = document.querySelector("#plan-list");
const agentResults = document.querySelector("#agent-results");
const agentRoster = document.querySelector("#agent-roster");
const teamPlanNode = document.querySelector("#team-plan");
const approvalList = document.querySelector("#approval-list");
const historyList = document.querySelector("#history-list");
const apiStatus = document.querySelector("#api-status");
const uiState = document.querySelector("#ui-state");
const voicePlaceholder = document.querySelector("#voice-placeholder");
const approvalCount = document.querySelector("#approval-count");
const toastRegion = document.querySelector("#toast-region");
const sendButton = form.querySelector("button[type='submit']");
const photoInput = document.querySelector("#photo-input");
const photoButton = document.querySelector("#photo-button");
const photoTray = document.querySelector("#photo-tray");

voicePlaceholder.dataset.voiceStatus = VOICE_INTERFACE.status;
voicePlaceholder.dataset.externalConnectionsEnabled = String(VOICE_INTERFACE.externalConnectionsEnabled);

// --- The voice: speak instead of typing --------------------------------------
// A first touch starts recording, a second stops it (or three minutes); while
// it records, « Annuler » drops it. What was heard is then shown to be read
// again, as on a phone: corrected in place, deleted, or sent — never sent on
// its own. The recording itself is not kept anywhere.
const voice = { available: false, recorder: null, chunks: [], timer: null, started: 0, cancelled: false };
const voiceReview = document.querySelector("#voice-review");

function showVoiceRecording(seconds) {
  voiceReview.hidden = false;
  voiceReview.innerHTML = `
    <p class="voice-live"><span class="voice-dot" aria-hidden="true"></span>Enregistrement ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}</p>
    <div class="voice-buttons">
      <button type="button" class="secondary" data-voice="cancel">${icon("trash")}Annuler</button>
      <button type="button" class="primary" data-voice="stop">${icon("check")}Terminer</button>
    </div>`;
}

// What was heard, to read before it leaves.
function showVoiceText(said, language = null) {
  voiceReview.hidden = false;
  voiceReview.innerHTML = `
    <label class="voice-heard">Votre vocal${language ? ` (langue détectée : ${escapeHtml(language.label)})` : ""} : vérifiez, corrigez si besoin, puis envoyez
      <textarea rows="3" data-voice-text></textarea>
    </label>
    <div class="voice-buttons">
      <button type="button" class="secondary" data-voice="delete">${icon("trash")}Supprimer</button>
      <button type="button" class="primary" data-voice="send">${icon("send")}Envoyer le vocal</button>
    </div>`;
  voiceReview.querySelector("[data-voice-text]").value = said;
  voiceReview.querySelector("[data-voice-text]").focus?.();
}

function closeVoiceReview() {
  voiceReview.hidden = true;
  voiceReview.innerHTML = "";
}

voiceReview?.addEventListener?.("click", async (event) => {
  const action = event.target.closest?.("[data-voice]")?.dataset.voice;
  if (action === "cancel") {
    voice.cancelled = true;
    stopVoice();
    closeVoiceReview();
    uiState.textContent = "Vocal annulé.";
  } else if (action === "stop") {
    stopVoice();
  } else if (action === "delete") {
    closeVoiceReview();
    uiState.textContent = "Vocal supprimé : rien n'a été envoyé.";
  } else if (action === "send") {
    const said = voiceReview.querySelector("[data-voice-text]")?.value.trim() ?? "";
    if (!said) {
      uiState.textContent = "Le vocal est vide : rien à envoyer.";
      return;
    }
    if (agentState.busy) {
      uiState.textContent = "Une réponse est en cours : envoyez le vocal quand elle sera arrivée.";
      return;
    }
    closeVoiceReview();
    const typed = messageInput.value.trim();
    await askDirector(typed ? `${typed} ${said}` : said);
  }
});

voicePlaceholder.addEventListener("click", () => (voice.recorder ? stopVoice() : startVoice()));

async function startVoice() {
  if (!voice.available || agentState.busy) {
    return;
  }
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    uiState.textContent = "Le micro est refusé : autorisez-le dans le navigateur (icône du cadenas), puis réessayez.";
    return;
  }
  const mimeType = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4"].find((type) => MediaRecorder.isTypeSupported?.(type)) ?? "";
  const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : {});
  voice.recorder = recorder;
  voice.cancelled = false;
  voice.chunks = [];
  voice.started = Date.now();
  recorder.addEventListener("dataavailable", (event) => {
    if (event.data?.size > 0) {
      voice.chunks.push(event.data);
    }
  });
  recorder.addEventListener("stop", () => {
    stream.getTracks().forEach((track) => track.stop());
    if (voice.cancelled) {
      voice.cancelled = false;
      voicePlaceholder.className = "icon-button";
      return;
    }
    transcribeVoice(new Blob(voice.chunks, { type: recorder.mimeType || mimeType || "audio/webm" }));
  });
  recorder.start();
  voicePlaceholder.className = "icon-button is-recording";
  voicePlaceholder.setAttribute("aria-pressed", "true");
  document.querySelector("#voice-label").textContent = "Arrêter l'enregistrement";
  const tick = () => {
    const seconds = Math.floor((Date.now() - voice.started) / 1000);
    uiState.textContent = `Je vous écoute… ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")} — touchez le micro ou « Terminer » pour finir.`;
    showVoiceRecording(seconds);
    if (seconds >= VOICE_INTERFACE.maxSeconds) {
      stopVoice();
    }
  };
  tick();
  voice.timer = setInterval(tick, 500);
}

function stopVoice() {
  clearInterval(voice.timer);
  const recorder = voice.recorder;
  voice.recorder = null;
  voicePlaceholder.setAttribute("aria-pressed", "false");
  document.querySelector("#voice-label").textContent = "Parler au lieu d'écrire";
  if (recorder && recorder.state !== "inactive") {
    voicePlaceholder.className = "icon-button is-transcribing";
    uiState.textContent = "Transcription…";
    if (!voice.cancelled) {
      voiceReview.hidden = false;
      voiceReview.innerHTML = '<p class="voice-live">Transcription du vocal…</p>';
    }
    recorder.stop();
  } else {
    voicePlaceholder.className = "icon-button";
  }
}

async function transcribeVoice(blob) {
  try {
    if (blob.size < 200) {
      closeVoiceReview();
      uiState.textContent = "Enregistrement trop court : touchez le micro, parlez, puis touchez-le encore.";
      return;
    }
    const audio = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
    const response = await fetch("/api/agent/transcribe", {
      method: "POST",
      headers: { "content-type": "application/json", ...(await authHeaders()) },
      body: JSON.stringify({ audio, mimeType: blob.type })
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      closeVoiceReview();
      uiState.textContent = payload.error ?? "La voix n'a pas pu être transcrite.";
      return;
    }
    // Shown to be read again; it leaves only with « Envoyer au Gérant ».
    showVoiceText(payload.text, payload.language);
    uiState.textContent = "Vocal transcrit : vérifiez-le avant de l'envoyer.";
  } catch {
    closeVoiceReview();
    uiState.textContent = "Le serveur ne répond pas. Vérifiez la connexion internet.";
  } finally {
    voicePlaceholder.className = "icon-button";
  }
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  await askDirector(messageInput.value);
});

// Ctrl+Enter (Cmd+Enter on a Mac) sends from the composer.
messageInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    askDirector(messageInput.value);
  }
});

// Photos and documents for the Director: picked with the button, dropped on the
// composer or pasted. A photo is shrunk to a JPEG here, so a phone photo of
// several megabytes travels as a few hundred kilobytes and can also become a
// purchase order's visual. A document (PDF, Word, Excel, text) travels as is;
// the server reads it.
const MAX_CHAT_PHOTOS = 4;
const MAX_CHAT_FILES = 4;
const MAX_CHAT_FILE_BYTES = 5 * 1024 * 1024;
const CHAT_FILE_EXTENSIONS = ["pdf", "docx", "xlsx", "txt", "csv", "md"];
const composerPhotos = [];
const composerFiles = [];

photoButton.addEventListener("click", () => photoInput.click());
photoInput.addEventListener("change", async () => {
  await addComposerAttachments(photoInput.files);
  photoInput.value = "";
});
messageInput.addEventListener("paste", async (event) => {
  const files = [...(event.clipboardData?.files ?? [])];
  if (files.length > 0 && agentState.enabled) {
    event.preventDefault();
    await addComposerAttachments(files);
  }
});
form.addEventListener("dragover", (event) => {
  if (agentState.enabled && [...(event.dataTransfer?.types ?? [])].includes("Files")) {
    event.preventDefault();
    form.classList.add("is-dragging");
  }
});
form.addEventListener("dragleave", () => form.classList.remove("is-dragging"));
form.addEventListener("drop", async (event) => {
  form.classList.remove("is-dragging");
  if (!agentState.enabled || !event.dataTransfer?.files?.length) {
    return;
  }
  event.preventDefault();
  await addComposerAttachments(event.dataTransfer.files);
});
photoTray.addEventListener("click", (event) => {
  const photo = event.target.closest("[data-remove-photo]");
  const file = event.target.closest("[data-remove-file]");
  if (photo) {
    composerPhotos.splice(Number(photo.dataset.removePhoto), 1);
  } else if (file) {
    composerFiles.splice(Number(file.dataset.removeFile), 1);
  }
  renderPhotoTray();
});

async function addComposerAttachments(fileList) {
  for (const file of [...fileList]) {
    const extension = /\.([a-z0-9]+)$/i.exec(file.name)?.[1]?.toLowerCase() ?? "";
    if (file.type.startsWith("image/")) {
      if (composerPhotos.length >= MAX_CHAT_PHOTOS) {
        showToast(`${MAX_CHAT_PHOTOS} photos au plus par message.`, "warn");
        continue;
      }
      try {
        composerPhotos.push(await downscaleImage(file, 1600, 0.85));
      } catch {
        showToast(`La photo « ${file.name} » n'a pas pu être lue.`, "warn");
      }
    } else if (!CHAT_FILE_EXTENSIONS.includes(extension)) {
      const hint = extension === "doc" || extension === "xls" ? " Enregistrez-le en .docx ou .xlsx, ou en PDF." : "";
      showToast(`« ${file.name} » n'est pas pris en charge : PDF, Word, Excel, texte ou CSV.${hint}`, "warn");
    } else if (file.size > MAX_CHAT_FILE_BYTES) {
      showToast(`« ${file.name} » dépasse 5 Mo.`, "warn");
    } else if (composerFiles.length >= MAX_CHAT_FILES) {
      showToast(`${MAX_CHAT_FILES} documents au plus par message.`, "warn");
    } else {
      try {
        composerFiles.push({ name: file.name, data: await readAsDataUrl(file) });
      } catch {
        showToast(`« ${file.name} » n'a pas pu être lu.`, "warn");
      }
    }
    renderPhotoTray();
  }
  messageInput.focus();
}

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function fileChip(name) {
  const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toUpperCase() ?? "";
  return `${icon("file")}<span class="file-chip-name">${escapeHtml(name)}</span><small>${escapeHtml(extension)}</small>`;
}

function renderPhotoTray() {
  photoTray.hidden = composerPhotos.length === 0 && composerFiles.length === 0;
  photoTray.innerHTML = [
    ...composerPhotos.map((url, index) => `
      <li>
        <img src="${url}" alt="Photo jointe ${index + 1}">
        <button type="button" class="photo-remove" data-remove-photo="${index}" title="Retirer cette photo" aria-label="Retirer la photo ${index + 1}">×</button>
      </li>
    `),
    ...composerFiles.map((file, index) => `
      <li class="file-chip">
        ${fileChip(file.name)}
        <button type="button" class="photo-remove" data-remove-file="${index}" title="Retirer ce document" aria-label="Retirer ${escapeHtml(file.name)}">×</button>
      </li>
    `)
  ].join("");
}

// A chip asks its question straight away: picking one is the request.
document.querySelectorAll("[data-scenario]").forEach((button) => {
  button.addEventListener("click", () => {
    messageInput.value = button.dataset.scenario;
    messageInput.focus();
    askDirector(messageInput.value);
  });
});

document.querySelector("#refresh-approvals").addEventListener("click", () => refreshApprovals());

// The cockpit authenticates like any other client. Signing in with an email and
// a password gives a session token, kept in this browser for 30 days. In demo
// mode, on a development machine, the server hands out a token instead and no
// sign-in is shown.
const SESSION_KEY = "hkidsSession";
const nativeFetch = globalThis.fetch.bind(globalThis);
const loginScreen = document.querySelector("#login-screen");
const loginForm = document.querySelector("#login-form");
const loginError = document.querySelector("#login-error");
const loginCodeField = document.querySelector("#login-code-field");
let apiToken = null;
let pendingLogin = null;
// What the portal refused, shown on the sign-in screen or as a toast.
let portalRefusal = null;

// Entry from the platform's portal: its ticket arrives after the # and leaves
// the address bar at once, before the views read it, so that a shared screen,
// the history or a copied link never carries it further.
const portalTicket = (() => {
  const hash = globalThis.location?.hash ?? "";
  if (!hash.startsWith("#portail=")) {
    return null;
  }
  globalThis.history?.replaceState?.(null, "", `${globalThis.location.pathname}${globalThis.location.search}`);
  return hash.slice("#portail=".length);
})();

function readStoredToken() {
  try {
    return globalThis.localStorage?.getItem(SESSION_KEY) ?? null;
  } catch {
    return null;
  }
}

function keepSession(token) {
  apiToken = token;
  try {
    globalThis.localStorage?.setItem(SESSION_KEY, token);
  } catch {
    // Private browsing: the session lasts as long as the page.
  }
}

function forgetSession() {
  apiToken = null;
  try {
    globalThis.localStorage?.removeItem(SESSION_KEY);
  } catch {
    // Nothing kept, nothing to remove.
  }
}

// The views of the cockpit by the module of the rights they show
// (security/rights.js). The Director's conversation is everyone's.
const VIEW_MODULES = Object.freeze({
  plans: "pilotage", approvals: "validations", cash: "finance", saas: "finance", whatsapp: "clients", orders: "atelier",
  improvement: "pilotage", stock: "atelier", hr: "rh", clients: "clients", admin: "administratif", team: "parametres",
  company: "parametres", documents: "ventes", quotes: "ventes", file: "ventes"
});
let sessionRights = null;
// The view on screen, and the first name the brief greets.
let shownView = "director";
let sessionFirstName = "";
// A view the person's role does not open is not offered.
const canOpenView = (view) => !sessionRights || !VIEW_MODULES[view] || (sessionRights.modules?.[VIEW_MODULES[view]] ?? []).includes("consulter");

// A person who came by the portal sees only the views their company role
// opens; the server refuses the others anyway.
function applyRights(rights) {
  sessionRights = rights ?? null;
  document.querySelectorAll("[data-view]").forEach((button) => {
    const module = VIEW_MODULES[button.dataset.view];
    if (module && button.dataset.rightsHidden !== undefined) {
      button.hidden = false;
      delete button.dataset.rightsHidden;
    }
    if (sessionRights && module && !(sessionRights.modules?.[module] ?? []).includes("consulter") && !button.hidden) {
      button.hidden = true;
      button.dataset.rightsHidden = "";
    }
  });
}

// The menu in the language the company's team works in. The French labels
// are the page's own, kept to be put back.
let cockpitLanguage = "fr";
const frenchLabels = new Map();
function applyLanguage(language) {
  cockpitLanguage = interfaceLanguage(language);
  for (const item of document.querySelectorAll(".nav-item[data-view], .sheet-item[data-view], #more-button")) {
    const view = item.dataset.view ?? "more";
    // The label is the nav's own span, or the text after the icon.
    const holder = item.querySelector(".nav-label") ?? [...item.childNodes].reverse().find((node) => node.nodeType === 3 && node.textContent.trim());
    if (!holder) {
      continue;
    }
    if (!frenchLabels.has(holder)) {
      frenchLabels.set(holder, holder.textContent);
    }
    holder.textContent = viewLabel(cockpitLanguage, view, frenchLabels.get(holder));
  }
}
// A sign-in answers without the language: it is asked once the session is open.
async function refreshLanguage() {
  try {
    const response = await fetch("/api/auth/me", { headers: await authHeaders() });
    if (response.ok) {
      applyLanguage((await response.json()).language);
    }
  } catch {
    // The menu stays as it is.
  }
}

function showSession({ user, demo, portalUrl, rights, language }) {
  applyRights(rights);
  if (language) {
    applyLanguage(language);
  } else if (!demo) {
    refreshLanguage();
  }
  // The forms' plans need the session: read once it is open.
  loadPaymentPlans();
  // Where the company stands in its start: the briefing says it until validated.
  refreshOnboarding();
  // The names and colours the direction gave its agents.
  loadAgentPersonas();
  // Whether the direction stopped everything: the banner says it to all.
  loadStopState();
  // The level of autonomy the direction chose, for the card in Équipe IA.
  loadAutonomy();
  const name = user?.name ?? "";
  sessionFirstName = /^[\p{L}'-]+$/u.test(name.trim().split(/\s+/)[0] ?? "") ? name.trim().split(/\s+/)[0] : "";
  document.querySelector("#session-name").textContent = name;
  document.querySelector("#session-avatar").textContent = initials(name);
  document.querySelector("#session-box").hidden = demo === true;
  // « Changer d'entreprise » goes back to the portal, where the person's other
  // companies are listed. Only an https address (or a local one) is followed.
  const link = document.querySelector("#portal-link");
  const safe = typeof portalUrl === "string" && /^(https:\/\/|http:\/\/(localhost|127\.0\.0\.1)[:/])/.test(`${portalUrl}/`);
  link.hidden = !safe;
  link.href = safe ? `${portalUrl}/#/accueil` : "#";
}

// "Salma Benali" → "SB", "Salma" → "S": the avatar of the person signed in.
function initials(name) {
  return name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0].toUpperCase()).join("");
}

// One sign-in at a time: every request waiting for a token waits for this one.
function askLogin() {
  pendingLogin ??= new Promise((resolve) => {
    loginScreen.hidden = false;
    loginError.textContent = portalRefusal ?? "";
    loginError.hidden = !portalRefusal;
    portalRefusal = null;
    document.querySelector("#login-email").focus();
    loginForm.onsubmit = async (event) => {
      event.preventDefault();
      const submit = document.querySelector("#login-submit");
      submit.disabled = true;
      try {
        const response = await nativeFetch("/api/auth/login", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            email: loginForm.email.value,
            password: loginForm.password.value,
            ...(loginCodeField.hidden ? {} : { code: loginForm.code.value })
          })
        });
        const payload = await response.json().catch(() => ({}));
        // Two-step sign-in: the right password, then the code of the app.
        if (response.status === 401 && payload.details?.code === "TWO_FACTOR_REQUIRED") {
          loginCodeField.hidden = false;
          loginError.hidden = true;
          loginForm.code.focus();
          return;
        }
        if (!response.ok) {
          loginError.textContent = response.status === 429
            ? "Trop d'essais. Patientez une minute avant de réessayer."
            : payload.error ?? "Connexion impossible.";
          loginError.hidden = false;
          return;
        }
        keepSession(payload.token);
        const typed = loginForm.password.value;
        loginForm.password.value = "";
        loginForm.code.value = "";
        loginCodeField.hidden = true;
        // A temporary password: the person chooses their own before the
        // cockpit opens. The one just typed is not asked again.
        if (payload.mustChangePassword) {
          await askPasswordChange(typed);
        }
        loginScreen.hidden = true;
        if (payload.mustEnableTwoFactor) {
          await requireTwoFactor();
        }
        pendingLogin = null;
        resolve({ user: payload.user, demo: false, portalUrl: payload.portalUrl });
      } catch {
        loginError.textContent = "Le serveur ne répond pas. Vérifiez la connexion internet.";
        loginError.hidden = false;
      } finally {
        submit.disabled = false;
      }
    };
  });
  return pendingLogin;
}

// The first sign-in with a temporary password: the person chooses their own on
// the sign-in screen, and nothing else opens until it is saved. `current` is
// the temporary password just typed, or null when it must be asked.
const passwordForm = document.querySelector("#password-form");
const passwordError = document.querySelector("#password-error");

function askPasswordChange(current) {
  loginForm.hidden = true;
  passwordForm.hidden = false;
  passwordError.hidden = true;
  document.querySelector("#password-current-field").hidden = current !== null;
  passwordForm.current.required = current === null;
  (current === null ? passwordForm.current : passwordForm.next).focus();
  return new Promise((resolve) => {
    passwordForm.onsubmit = async (event) => {
      event.preventDefault();
      const fail = (message) => {
        passwordError.textContent = message;
        passwordError.hidden = false;
      };
      if (passwordForm.next.value !== passwordForm.confirm.value) {
        fail("Les deux nouveaux mots de passe sont différents.");
        return;
      }
      const submit = document.querySelector("#password-submit");
      submit.disabled = true;
      try {
        const { ok, payload } = await changePassword(current ?? passwordForm.current.value, passwordForm.next.value);
        if (!ok) {
          fail(payload.error ?? "Enregistrement impossible.");
          return;
        }
        passwordForm.reset();
        passwordForm.hidden = true;
        loginForm.hidden = false;
        showToast("Mot de passe enregistré.");
        resolve();
      } catch {
        fail("Le serveur ne répond pas. Vérifiez la connexion internet.");
      } finally {
        submit.disabled = false;
      }
    };
  });
}

async function changePassword(current, next) {
  const response = await nativeFetch("/api/auth/password", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${apiToken}` },
    body: JSON.stringify({ current, next })
  });
  return { ok: response.ok, payload: await response.json().catch(() => ({})) };
}

// The ticket of the portal exchanged for a session, with the code of the
// authenticator app when the account asks for one. The session, or null when
// the portal's way in is refused (the reason is kept in portalRefusal).
const portalCodeForm = document.querySelector("#portal-code-form");
const portalCodeError = document.querySelector("#portal-code-error");

async function enterFromPortal(token) {
  const send = async (code) => {
    const response = await nativeFetch("/api/auth/portal", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(code === undefined ? { token } : { token, code })
    });
    return { response, payload: await response.json().catch(() => ({})) };
  };
  let answer;
  try {
    answer = await send();
  } catch {
    portalRefusal = "Le serveur ne répond pas. Vérifiez la connexion internet.";
    return null;
  }
  if (answer.response.status === 401 && answer.payload.details?.code === "TWO_FACTOR_REQUIRED") {
    answer = await new Promise((resolve) => {
      loginScreen.hidden = false;
      loginForm.hidden = true;
      portalCodeForm.hidden = false;
      portalCodeError.hidden = true;
      portalCodeForm.code.focus();
      portalCodeForm.onsubmit = async (event) => {
        event.preventDefault();
        const submit = document.querySelector("#portal-code-submit");
        submit.disabled = true;
        try {
          const next = await send(portalCodeForm.code.value.trim());
          if (next.response.status === 401 && next.payload.details?.code === "INVALID_TWO_FACTOR") {
            portalCodeError.textContent = next.payload.error;
            portalCodeError.hidden = false;
            portalCodeForm.code.select();
            return;
          }
          resolve(next);
        } catch {
          portalCodeError.textContent = "Le serveur ne répond pas. Vérifiez la connexion internet.";
          portalCodeError.hidden = false;
        } finally {
          submit.disabled = false;
        }
      };
    });
    portalCodeForm.reset();
    portalCodeForm.hidden = true;
    loginForm.hidden = false;
    loginScreen.hidden = true;
  }
  if (!answer.response.ok) {
    portalRefusal = answer.response.status === 429
      ? "Trop d'essais. Patientez une minute avant de réessayer."
      : answer.payload.error ?? "Entrée impossible. Repassez par le portail.";
    return null;
  }
  keepSession(answer.payload.token);
  if (answer.payload.mustEnableTwoFactor) {
    await requireTwoFactor();
  }
  return { user: answer.payload.user, demo: false, portalUrl: answer.payload.portalUrl, rights: answer.payload.rights ?? null };
}

// The server restarting or the network gone for a moment does not sign anybody
// out: the page says so and asks again.
async function answered(ask) {
  for (let wait = 2; ; wait = Math.min(wait * 2, 20)) {
    const response = await ask().catch(() => null);
    if (response && !(response.status >= 500)) {
      return response;
    }
    showToast("Le cockpit ne répond pas pour le moment. Nouvel essai automatique…", "error");
    await new Promise((resolve) => setTimeout(resolve, wait * 1000));
  }
}

// True when a session is open: one kept from an earlier visit that the server
// still accepts, or a demo token. False means the sign-in has to be shown.
async function ensureSession() {
  if (portalTicket) {
    const entered = await enterFromPortal(portalTicket);
    if (entered) {
      showSession(entered);
      return true;
    }
  }
  apiToken ??= readStoredToken();
  if (apiToken) {
    const me = await answered(() => nativeFetch("/api/auth/me", { headers: { authorization: `Bearer ${apiToken}` } }));
    if (me.ok) {
      const session = await me.json();
      if (session.mustChangePassword) {
        loginScreen.hidden = false;
        await askPasswordChange(null);
        loginScreen.hidden = true;
      }
      if (session.mustEnableTwoFactor) {
        await requireTwoFactor();
      }
      showSession(session);
      if (portalRefusal) {
        showToast(portalRefusal, "error");
        portalRefusal = null;
      }
      return true;
    }
    forgetSession();
  }
  const demo = await answered(() => nativeFetch("/api/auth/demo-session"));
  if (demo.ok) {
    const payload = await demo.json();
    keepSession(payload.token);
    showSession({ user: payload.user, demo: true });
    return true;
  }
  return false;
}

// A session that expires or is revoked while the page is open brings the
// sign-in back, instead of every panel failing one after the other.
// The data a person's role does not open is not even asked for: the answer
// would be a refusal (the server checks it anyway, security/rights.js).
const ROUTE_MODULES = Object.freeze([
  ["/api/clients", "clients"], ["/api/whatsapp/drafts", "clients"], ["/api/whatsapp", "whatsapp"], ["/api/documents", "ventes"], ["/api/commercial-files", "ventes"],
  ["/api/commercial", "ventes"], ["/api/quotes", "ventes"], ["/api/email", "ventes"], ["/api/workshop-capacity", "atelier"],
  ["/api/workshop-quality-grid", "atelier"], ["/api/workshop", "atelier"], ["/api/production", "atelier"], ["/api/stock", "atelier"],
  ["/api/cash", "finance"], ["/api/budgets", "finance"], ["/api/accounting", "finance"], ["/api/saas", "finance"], ["/api/ai-usage", "finance"],
  ["/api/hr", "rh"], ["/api/social", "marketing"], ["/api/admin", "administratif"], ["/api/plans", "pilotage"], ["/api/improvement", "pilotage"],
  ["/api/reports", "pilotage"], ["/api/team", "pilotage"], ["/api/director", "pilotage"], ["/api/requests", "pilotage"],
  ["/api/approvals", "validations"], ["/api/company", "parametres"], ["/api/agents", "parametres"], ["/api/automations", "parametres"], ["/api/rights", "parametres"]
]);
function closedToRole(input, init) {
  if (!sessionRights || (init?.method && init.method.toUpperCase() !== "GET")) {
    return false;
  }
  const path = new URL(typeof input === "string" ? input : input.url, location.origin).pathname;
  const module = ROUTE_MODULES.find(([prefix]) => path === prefix || path.startsWith(`${prefix}/`))?.[1];
  return Boolean(module) && !(sessionRights.modules?.[module] ?? []).includes("consulter");
}

globalThis.fetch = async (input, init) => {
  if (closedToRole(input, init)) {
    return new Response(JSON.stringify({ error: "Votre rôle ne donne pas accès à ces informations.", details: { code: "RIGHTS_DENIED" } }), { status: 403, headers: { "content-type": "application/json" } });
  }
  const response = await nativeFetch(input, init);
  const sentToken = Boolean(init?.headers?.authorization);
  if (response.status === 401 && sentToken && apiToken) {
    forgetSession();
    // The demonstration is built again each night: the visit goes on with the
    // new one, without a sign-in nobody could fill.
    if (publicDemo && reenterDemo()) {
      return response;
    }
    askLogin().then(showSession);
  }
  return response;
};

document.querySelector("#logout-button").addEventListener("click", async () => {
  if (apiToken) {
    await nativeFetch("/api/auth/logout", { method: "POST", headers: { authorization: `Bearer ${apiToken}` } }).catch(() => {});
  }
  forgetSession();
  showSession(await askLogin());
});

// Two-step sign-in, set up by each person for their own account: a QR code to
// scan with an authenticator app, a code typed back, and ten recovery codes
// shown that once.
const securityDialog = document.querySelector("#security-dialog");
const securityBody = document.querySelector("#security-body");

document.querySelector("#security-button").addEventListener("click", () => {
  securityDialog.showModal();
  showSecurityState();
});
document.querySelector("#security-close").addEventListener("click", () => securityDialog.close());

// Two-step sign-in is required for the direction (DIRECTION_TWO_FACTOR): the
// dialog opens on its own, cannot be closed, and the cockpit loads once the
// recovery codes are kept.
let twoFactorGate = null;
securityDialog.addEventListener("cancel", (event) => {
  if (twoFactorGate) {
    event.preventDefault();
  }
});

function requireTwoFactor() {
  return new Promise((resolve) => {
    twoFactorGate = resolve;
    document.querySelector("#security-close").hidden = true;
    securityDialog.showModal();
    showSecurityState();
  });
}

function closeSecurity() {
  securityDialog.close();
  if (twoFactorGate) {
    const open = twoFactorGate;
    twoFactorGate = null;
    document.querySelector("#security-close").hidden = false;
    open();
  }
}

async function securityCall(method, url, body) {
  const response = await fetch(url, {
    method,
    headers: { ...(body ? { "content-type": "application/json" } : {}), ...(await authHeaders()) },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  const payload = await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, payload };
}

async function showSecurityState() {
  securityBody.innerHTML = `<p class="text-muted">Chargement…</p>`;
  const { ok, payload } = await securityCall("GET", "/api/auth/two-factor");
  if (!ok) {
    securityBody.innerHTML = `<p class="text-muted">${escapeHtml(payload.error ?? "Indisponible pour ce compte.")}</p>`;
    return;
  }
  if (!payload.enabled) {
    securityBody.innerHTML = `
      <p>À la connexion, en plus du mot de passe, le cockpit demandera un code à 6 chiffres affiché par une application sur votre téléphone. Un mot de passe volé ne suffira plus.</p>
      <p class="mt-3 text-muted">Il vous faut une application d'authentification : Google Authenticator ou Microsoft Authenticator (gratuites).</p>
      <button type="button" class="primary mt-5 w-full justify-center" id="security-start">${icon("shield")}Activer</button>`;
    securityBody.querySelector("#security-start").addEventListener("click", startTwoFactorSetup);
    if (twoFactorGate) {
      securityBody.insertAdjacentHTML("afterbegin", `<p class="mb-4 flex items-center gap-2 rounded-xl border border-line bg-surface-2 px-3 py-2 font-semibold">${icon("shield")}Obligatoire pour la direction : le cockpit s'ouvre une fois la double authentification activée.</p>`);
      return;
    }
    appendPasswordSection();
    appendDataSection();
    return;
  }
  securityBody.innerHTML = `
    <p class="flex items-center gap-2 font-semibold text-brand">${icon("check-circle")}Active${payload.enabledAt ? ` depuis le ${escapeHtml(new Date(payload.enabledAt).toLocaleDateString("fr-FR"))}` : ""}</p>
    <p class="mt-2 text-muted">Codes de secours restants : ${escapeHtml(String(payload.recoveryCodesLeft))} sur 10.${payload.recoveryCodesLeft <= 3 ? " Pensez à désactiver puis réactiver pour en avoir de nouveaux." : ""}</p>
    <form id="security-disable" class="mt-5 border-t border-line pt-4">
      <p class="font-semibold">Désactiver</p>
      <div class="field mt-3"><label for="security-password">Mot de passe</label><input id="security-password" type="password" autocomplete="current-password" required></div>
      <div class="field mt-3"><label for="security-disable-code">Code de l'application</label><input id="security-disable-code" inputmode="numeric" autocomplete="one-time-code" required></div>
      <p class="mt-3 text-[14px] text-danger" id="security-error" role="alert" hidden></p>
      <button type="submit" class="mt-4 w-full justify-center">Désactiver la double authentification</button>
    </form>`;
  securityBody.querySelector("#security-disable").addEventListener("submit", async (event) => {
    event.preventDefault();
    const { ok: done, payload: answer } = await securityCall("POST", "/api/auth/two-factor/disable", {
      password: securityBody.querySelector("#security-password").value,
      code: securityBody.querySelector("#security-disable-code").value
    });
    if (!done) {
      showSecurityError(answer.error ?? "Désactivation impossible.");
      return;
    }
    showToast("Double authentification désactivée.");
    showSecurityState();
  });
  appendPasswordSection();
  appendDataSection();
}

// Each person changes their own password here, with the one they have now.
// The other devices signed in to the account are signed out.
// The company's data, for the direction: everything in one ZIP, and how a
// deletion goes. The server refuses the export to anyone else.
function appendDataSection() {
  const section = document.createElement("section");
  section.id = "security-data";
  section.className = "mt-5 border-t border-line pt-4";
  section.innerHTML = `
    <p class="font-semibold">Données de l'entreprise</p>
    <p class="mt-2 text-muted">Toutes vos données dans un fichier ZIP : registres (caisse, atelier, RH, administratif…), documents émis en PDF et Word, copies classées et journal d'audit. Ni mots de passe ni clés de service.</p>
    <p class="mt-3 text-[14px] text-danger" id="security-data-error" role="alert" hidden></p>
    <button type="button" class="secondary mt-3 w-full justify-center" id="security-export">${icon("database")}Exporter toutes les données</button>
    <p class="mt-3 text-[13px] text-muted">Suppression du compte : demandez-la à votre fournisseur. Elle n'a lieu qu'après un export complet qui vous est remis ; les pièces comptables sont à garder dix ans (loi n° 9-88).</p>`;
  securityBody.append(section);
  const button = section.querySelector("#security-export");
  button.addEventListener("click", async () => {
    const error = section.querySelector("#security-data-error");
    error.hidden = true;
    button.disabled = true;
    try {
      const response = await fetch("/api/company/export", { headers: await authHeaders() });
      if (!response.ok) {
        throw new Error((await response.json().catch(() => ({}))).error ?? "L'export n'a pas pu être fait.");
      }
      const name = /filename="([^"]+)"/.exec(response.headers.get("content-disposition") ?? "")?.[1] ?? "export-donnees.zip";
      saveBlob(await response.blob(), name);
      showToast(`Export prêt : ${response.headers.get("x-export-files") ?? "tous les"} fichiers.`);
    } catch (failure) {
      error.textContent = failure.message;
      error.hidden = false;
    } finally {
      button.disabled = false;
    }
  });
}

function appendPasswordSection() {
  const section = document.createElement("form");
  section.id = "security-password-change";
  section.className = "mt-5 border-t border-line pt-4";
  section.innerHTML = `
    <p class="font-semibold">Changer mon mot de passe</p>
    <div class="field mt-3"><label for="security-current">Mot de passe actuel</label><input id="security-current" type="password" autocomplete="current-password" required></div>
    <div class="field mt-3"><label for="security-next">Nouveau mot de passe (10 caractères au moins)</label><input id="security-next" type="password" autocomplete="new-password" minlength="10" required></div>
    <div class="field mt-3"><label for="security-confirm-next">Confirmez le nouveau mot de passe</label><input id="security-confirm-next" type="password" autocomplete="new-password" minlength="10" required></div>
    <p class="mt-3 text-[14px] text-danger" id="security-password-error" role="alert" hidden></p>
    <button type="submit" class="mt-4 w-full justify-center">${icon("check")}Enregistrer le nouveau mot de passe</button>`;
  securityBody.append(section);
  section.addEventListener("submit", async (event) => {
    event.preventDefault();
    const error = section.querySelector("#security-password-error");
    const fail = (message) => {
      error.textContent = message;
      error.hidden = false;
    };
    const next = section.querySelector("#security-next").value;
    if (next !== section.querySelector("#security-confirm-next").value) {
      fail("Les deux nouveaux mots de passe sont différents.");
      return;
    }
    const { ok, payload } = await changePassword(section.querySelector("#security-current").value, next);
    if (!ok) {
      fail(payload.error ?? "Enregistrement impossible.");
      return;
    }
    section.reset();
    error.hidden = true;
    showToast(payload.otherSessionsClosed > 0 ? `Mot de passe changé. ${payload.otherSessionsClosed} autre(s) appareil(s) déconnecté(s).` : "Mot de passe changé.");
  });
}

function showSecurityError(message) {
  const error = securityBody.querySelector("#security-error");
  error.textContent = message;
  error.hidden = false;
}

async function startTwoFactorSetup() {
  const { ok, payload } = await securityCall("POST", "/api/auth/two-factor/setup");
  if (!ok) {
    securityBody.innerHTML = `<p class="text-danger">${escapeHtml(payload.error ?? "Impossible de préparer le QR code.")}</p>`;
    return;
  }
  // The QR code is drawn by the server from the secret it just made.
  securityBody.innerHTML = `
    <p><strong>1.</strong> Dans l'application, touchez « + » puis « Scanner un QR code ».</p>
    <div class="security-qr mx-auto mt-3 size-48 rounded-xl border border-line bg-white p-2">${payload.qrSvg}</div>
    <p class="mt-2 text-center text-[12.5px] text-muted">Pas de caméra ? Clé à saisir : <code class="select-all font-semibold text-ink">${escapeHtml(payload.secret)}</code></p>
    <form id="security-confirm" class="mt-4">
      <div class="field"><label for="security-code"><strong>2.</strong> Tapez le code à 6 chiffres affiché</label><input id="security-code" inputmode="numeric" autocomplete="one-time-code" maxlength="7" required></div>
      <p class="mt-3 text-[14px] text-danger" id="security-error" role="alert" hidden></p>
      <button type="submit" class="primary mt-4 w-full justify-center">${icon("check")}Confirmer</button>
    </form>`;
  securityBody.querySelector("#security-code").focus();
  securityBody.querySelector("#security-confirm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const { ok: done, payload: answer } = await securityCall("POST", "/api/auth/two-factor/enable", {
      code: securityBody.querySelector("#security-code").value.replace(/\s+/g, "")
    });
    if (!done) {
      showSecurityError(answer.error ?? "Activation impossible.");
      return;
    }
    showRecoveryCodes(answer.recoveryCodes);
  });
}

function showRecoveryCodes(codes) {
  const text = `Codes de secours H-KIDS Cockpit\nChaque code fonctionne une seule fois, si le téléphone est perdu.\n\n${codes.join("\n")}\n`;
  securityBody.innerHTML = `
    <p class="flex items-center gap-2 font-semibold text-brand">${icon("check-circle")}Double authentification activée</p>
    <p class="mt-3">Gardez ces <strong>codes de secours</strong> en lieu sûr (papier, coffre). Ils remplacent le code de l'application si le téléphone est perdu, une fois chacun. Ils ne seront plus affichés.</p>
    <ul class="mt-3 grid list-none grid-cols-2 gap-2 p-0 font-mono text-[14px]">${codes.map((code) => `<li class="rounded-lg border border-line bg-surface-2 px-3 py-1.5 text-center">${escapeHtml(code)}</li>`).join("")}</ul>
    <div class="mt-4 flex gap-2">
      <button type="button" class="flex-1 justify-center" id="security-download">Télécharger</button>
      <button type="button" class="flex-1 justify-center" id="security-copy">Copier</button>
    </div>
    <button type="button" class="primary mt-3 w-full justify-center" id="security-done">J'ai gardé mes codes</button>`;
  securityBody.querySelector("#security-download").addEventListener("click", () => {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
    link.download = "codes-de-secours-hkids.txt";
    link.click();
    URL.revokeObjectURL(link.href);
  });
  securityBody.querySelector("#security-copy").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(text);
      showToast("Codes copiés.");
    } catch {
      showToast("Copie impossible : notez-les à la main.");
    }
  });
  securityBody.querySelector("#security-done").addEventListener("click", closeSecurity);
}

async function resolveApiToken() {
  if (!apiToken && pendingLogin) {
    await pendingLogin;
  }
  if (!apiToken) {
    throw new Error("Authentification requise : connectez-vous.");
  }
  return apiToken;
}

async function authHeaders() {
  return { authorization: `Bearer ${await resolveApiToken()}` };
}

// The Director answers as a conversational agent when the server has one
// configured; otherwise the cockpit keeps the keyword Director it always had.
const agentState = { enabled: false, conversationId: null, busy: false };
// CDC section 2: the direction may write to an agent directly, not only
// through the Director. Each recipient keeps its own conversation.
const agentPicker = document.querySelector("#director-agent");
agentPicker?.addEventListener("change", () => {
  agentState.conversationId = null;
  const label = agentPicker.selectedOptions[0]?.textContent ?? "Le Gérant";
  sendButton.querySelector(".max-sm\\:hidden").textContent = agentPicker.value ? `Envoyer à ${label}` : "Envoyer au Gérant";
  renderConversationHead();
});

// Writing to an agent directly takes the AI model: without it, only the
// Director is offered, and the menu stays hidden.
async function loadAgentPicker() {
  const field = document.querySelector("#director-agent-field");
  if (field) {
    field.hidden = !agentState.enabled;
  }
  if (!agentState.enabled) {
    return;
  }
  try {
    const response = await fetch("/api/team", { headers: await authHeaders() });
    if (response.ok) {
      fillAgentPicker((await response.json()).agents ?? []);
    }
  } catch {
    // The Director alone stays offered.
  }
}

function fillAgentPicker(agents) {
  if (!agentPicker) {
    return;
  }
  renderAgentPicker(agents);
}

// The menu and the contacts, with the names the direction gave.
function renderAgentPicker(agents) {
  agentPickerList = agents;
  const chosen = agentPicker.value;
  agentPicker.innerHTML = `<option value="">Le Gérant</option>${agents.map((agent) => `<option value="${escapeHtml(agent.id)}">${escapeHtml(agentName(agent.id, agent.label))}</option>`).join("")}`;
  agentPicker.value = agents.some((agent) => agent.id === chosen) ? chosen : "";
  renderAgentContacts(agents);
  renderConversationHead();
}

// The agents one can write to, as a row of contacts above the conversation:
// touching one writes to it, as the menu does.
const agentContacts = document.querySelector("#agent-contacts");

function renderAgentContacts(agents) {
  if (!agentContacts) {
    return;
  }
  const contacts = [{ id: "", label: "Le Gérant" }, ...agents.map((agent) => ({ id: agent.id, label: agentName(agent.id, agent.label) }))];
  agentContacts.innerHTML = contacts.map((contact) => `
    <button type="button" class="agent-contact" data-agent="${escapeHtml(contact.id)}" aria-pressed="${contact.id === agentPicker.value}">${avatar(contact.id || "director")}<span>${escapeHtml(contact.label)}</span></button>
  `).join("");
  agentContacts.hidden = contacts.length < 2;
  agentContacts.querySelectorAll("[data-agent]").forEach((button) => {
    button.addEventListener("click", () => {
      if (agentPicker.value === button.dataset.agent) {
        return;
      }
      agentPicker.value = button.dataset.agent;
      agentPicker.dispatchEvent(new Event("change"));
    });
  });
}

// The head of the conversation names who is written to, and what it does.
function renderConversationHead() {
  const id = agentPicker?.value || "director";
  const agent = AGENT_ROSTER.find((entry) => entry.id === id);
  const head = document.querySelector("#conversation-avatar");
  if (head) {
    head.innerHTML = avatar(id, "lg");
  }
  const name = document.querySelector("#conversation-name");
  if (name) {
    name.textContent = agentPicker?.selectedOptions?.[0]?.textContent ?? "Le Gérant";
  }
  const role = document.querySelector("#conversation-role");
  if (role) {
    role.textContent = agent?.role ?? "";
  }
  agentContacts?.querySelectorAll("[data-agent]").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.agent === (agentPicker?.value ?? "")));
  });
}
const agentPanel = document.querySelector("#agent-panel");
const agentThread = document.querySelector("#agent-thread");

const DOCUMENT_LABELS = Object.freeze({
  quote: "Devis",
  purchase_order: "Bon de commande",
  invoice: "Facture",
  delivery_note: "Bon de livraison",
  credit_note: "Avoir",
  payment_receipt: "Reçu de paiement"
});

async function askDirector(message) {
  if (agentState.enabled) {
    await sendToAgent(message);
    return;
  }
  await submitDirectorRequest(message);
}

async function checkAgentStatus() {
  try {
    const response = await fetch("/api/agent/status", { headers: await authHeaders() });
    const status = response.ok ? await response.json() : {};
    agentState.enabled = status.configured === true;
    voice.available = status.voice === true && Boolean(globalThis.navigator?.mediaDevices?.getUserMedia) && typeof globalThis.MediaRecorder === "function";
  } catch {
    agentState.enabled = false;
    voice.available = false;
  }
  voicePlaceholder.disabled = !voice.available;
  voicePlaceholder.title = voice.available ? "Parler : touchez pour commencer, touchez encore pour arrêter" : "La voix n'est pas disponible sur ce serveur ou ce navigateur.";
  photoButton.hidden = !agentState.enabled;
  if (agentState.enabled) {
    messageInput.value = "";
    messageInput.placeholder = "Ex. : Je veux 100 000 DH de chiffre d'affaires ce mois";
    uiState.textContent = "Le Gérant est connecté. Donnez-lui un objectif : il bâtit la stratégie et fait travailler les responsables.";
  }
}

async function sendToAgent(message) {
  const text = message.trim();
  const photos = composerPhotos.splice(0);
  const files = composerFiles.splice(0);
  if ((!text && photos.length === 0 && files.length === 0) || agentState.busy) {
    composerPhotos.push(...photos);
    composerFiles.push(...files);
    return;
  }
  agentState.busy = true;
  agentPanel.hidden = false;
  appendBubble("user", escapeHtml(text), [], [], [], { photos, files });
  messageInput.value = "";
  renderPhotoTray();
  const pending = appendBubble("agent pending", '<span class="typing"><i></i><i></i><i></i></span>');
  sendButton.disabled = true;
  sendButton.className = "primary send-button is-loading";
  const recipient = agentPicker?.value ? agentPicker.selectedOptions[0].textContent : "Le Gérant";
  uiState.textContent = `${recipient} réfléchit…`;
  try {
    const response = await postJson("/api/agent/chat", { message: text, photos, files, conversationId: agentState.conversationId, agent: agentPicker?.value || null });
    agentState.conversationId = response.conversationId;
    pending.remove?.();
    appendBubble("agent", formatAgentText(response.reply), response.documents ?? [], response.agentRuns ?? [], response.messages ?? [], { plan: response.plan, alerts: response.alerts, found: response.foundDocuments ?? [], exports: response.exports ?? [], from: response.agent?.id ?? "director" });
    uiState.textContent = "Réponse reçue.";
    if (response.plan) {
      refreshPlans();
    }
    // Finance may have recorded money, an agent analysed an anomaly or moved
    // an order: the other views follow without a reload.
    refreshCash();
    refreshImprovement();
    refreshTeam();
    refreshHr();
    refreshAdmin();
    refreshStock();
    if (response.directorResponse) {
      state.current = { ...response.directorResponse, receivedAt: Date.now() };
      state.history = [state.current, ...state.history].slice(0, 8);
      renderCurrent(state.current);
    }
  } catch (error) {
    pending.remove?.();
    appendBubble("agent error", escapeHtml(error.message));
    uiState.textContent = error.message;
    // Nothing reached the Director: give the message and attachments back to retry.
    messageInput.value ||= text;
    if (composerPhotos.length === 0 && composerFiles.length === 0) {
      composerPhotos.push(...photos);
      composerFiles.push(...files);
      renderPhotoTray();
    }
  } finally {
    agentState.busy = false;
    sendButton.disabled = false;
    sendButton.className = "primary send-button";
  }
}

function appendBubble(kind, html, documents = [], runs = [], messages = [], { plan = null, alerts = null, photos = [], files = [], found = [], exports = [], from = "director" } = {}) {
  const bubble = document.createElement("div");
  bubble.className = `bubble ${kind}`;
  bubble.innerHTML = `
    ${kind.startsWith("agent") ? avatar(from) : ""}
    <div class="bubble-body">
      ${plan ? planCard(plan) : ""}
      ${runs.length > 0 ? teamStrip(runs) : ""}
      ${photos.length > 0 ? `<div class="bubble-photos">${photos.map((url, index) => `<span><img src="${url}" alt="Photo jointe ${index + 1}"></span>`).join("")}</div>` : ""}
      ${files.length > 0 ? `<div class="bubble-files">${files.map((file) => `<span class="file-chip">${fileChip(file.name)}</span>`).join("")}</div>` : ""}
      ${html ? `<div class="bubble-text answer-text">${html}</div>` : ""}
      ${documents.map((entry, index) => documentCard(entry, index)).join("")}
      ${found.length > 0 ? foundCard(found) : ""}
      ${exports.map((file, index) => exportCard(file, index)).join("")}
      ${Array.isArray(alerts) ? alertsCard(alerts) : ""}
      ${messages.map((draft) => messageCard(draft)).join("")}
    </div>
  `;
  agentThread.appendChild(bubble);
  bubble.querySelectorAll("[data-whatsapp]").forEach((button) => {
    button.addEventListener("click", () => openWhatsApp(button));
  });
  bubble.querySelectorAll("[data-whatsapp-api]").forEach((button) => {
    button.addEventListener("click", () => sendDraftFromNumber(button));
  });
  bubble.querySelectorAll("[data-open-pdf]").forEach((button) => {
    button.addEventListener("click", () => openRegisterPdf(button.dataset.openPdf));
  });
  bubble.querySelectorAll("[data-export]").forEach((button) => {
    button.addEventListener("click", () => saveExport(exports[Number(button.dataset.export)]));
  });
  bubble.querySelectorAll("[data-validate]").forEach((button) => {
    const entry = documents[Number(button.dataset.validate)];
    button.addEventListener("click", () => validateAgentDocument(entry, button));
  });
  bubble.scrollIntoView?.({ behavior: "smooth", block: "end" });
  return bubble;
}

// The Director's action plan: what it set out to do, and how far it got.
function planCard(plan) {
  const done = plan.steps.filter((step) => step.status === "done").length;
  return `
    <article class="plan-card">
      <header>
        <span class="doc-icon">${icon("route")}</span>
        <div>
          <span class="eyebrow">Plan d'action${plan.number ? ` n° ${escapeHtml(String(plan.number))}` : ""} · <a href="#plans">suivre dans Plans</a></span>
          <strong>${escapeHtml(plan.objective)}</strong>
        </div>
        <span class="tag ${done === plan.steps.length ? "ok" : "warning"}">${done}/${plan.steps.length} étapes</span>
      </header>
      ${plan.measure ? objectiveGauge(plan.measure) : ""}
      ${plan.strategy ? `<p class="plan-strategy"><b>Stratégie :</b> ${escapeHtml(plan.strategy)}</p>` : ""}
      ${plan.priorities.length > 0 ? `<ol class="plan-priorities">${plan.priorities.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ol>` : ""}
      <ul class="plan-steps">
        ${plan.steps.map((step) => `
          <li class="${step.status === "done" ? "done" : ""}">
            ${avatar(step.agent)}
            <span>${escapeHtml(step.task)}${step.dueDate ? ` <small class="${step.overdue ? "late" : "muted"}">· avant le ${escapeHtml(formatIsoDay(step.dueDate))}</small>` : ""}</span>
            <span class="tag ${STEP_TONES[step.status] ?? ""}">${escapeHtml(STEP_STATUS_LABELS[step.status] ?? step.status)}</span>
          </li>
        `).join("")}
      </ul>
    </article>
  `;
}

// Where a figure stands: achieved against target, the gap and the pace needed.
// The figures are computed by the server from the business data.
function objectiveGauge(measure) {
  return `
    <div class="objective-gauge ${measure.reached ? "reached" : ""}">
      <div class="objective-figures">
        <span><small>${escapeHtml(measure.label)}</small><strong>${escapeHtml(formatDh(measure.achieved))}</strong></span>
        <span><small>Objectif</small><strong>${escapeHtml(formatDh(measure.target))}</strong></span>
        <span><small>Reste à faire</small><strong>${escapeHtml(formatDh(measure.gap))}</strong></span>
        <span><small>Par jour restant</small><strong>${escapeHtml(formatDh(measure.pacePerDay))}</strong></span>
      </div>
      <div class="progress" title="${measure.percent} %"><span style="width:${measure.percent}%"></span></div>
      <p class="progress-label">
        ${measure.percent} % · du ${escapeHtml(formatIsoDay(measure.period.from))} au ${escapeHtml(formatIsoDay(measure.period.to))} · ${measure.period.daysLeft} jour(s) restant(s)
        · devis ouverts : ${measure.openQuotes.count} (${escapeHtml(formatDh(measure.openQuotes.amount))})
        ${measure.demo ? "· <em>données de démonstration</em>" : ""}
      </p>
    </div>
  `;
}

const STEP_STATUS_LABELS = Object.freeze({ todo: "À faire", in_progress: "En cours", done: "Fait", blocked: "Bloqué" });
const STEP_TONES = Object.freeze({ todo: "", in_progress: "info", done: "ok", blocked: "danger" });
const PLAN_STATUS_LABELS = Object.freeze({ active: "En cours", done: "Terminé", abandoned: "Abandonné" });

function formatIsoDay(value) {
  const [year, month, day] = String(value).split("-");
  return day && month ? `${day}/${month}/${year}` : value;
}

// --- The day at a glance --------------------------------------------------------
// Six cards on the briefing, read from what the other views already load: the
// cash of the day, the validations waiting, the orders in the workshop, the
// plans under way, the rules to decide and the orders installed. Each opens
// its view.
const overviewGrid = document.querySelector("#overview");
const overview = { approvals: null, orders: null, plans: null, cash: null, cashMonth: null, improvement: null };
// The month in figures, beside the conversation: drawn from what the views
// already load (the cash book, the commercial report, the workshop's orders).
const dashboard = createDashboard({
  root: document.querySelector("#insights"),
  money: (value) => formatShortDh(value),
  signedMoney: (value) => `${value < 0 ? "−" : "+"}\u00a0${formatShortDh(Math.abs(value))}`,
  variation: (now, before) => salesVariation(now, before),
  onOpen: (view) => showView(view)
});
// The same drawings at the head of the view each belongs to: the month of the
// day read in the cash book, the period chosen in the commercial report, the
// workshop's orders.
const viewChart = (root, name) => createDashboard({
  root: document.querySelector(root),
  only: [name],
  money: (value) => formatShortDh(value),
  signedMoney: (value) => `${value < 0 ? "−" : "+"}\u00a0${formatShortDh(Math.abs(value))}`,
  variation: (now, before) => salesVariation(now, before)
});
const cashChart = viewChart("#cash-insights", "cash");
const ordersChart = viewChart("#orders-insights", "workshop");
const salesChart = viewChart("#sales-insights", "sales");
// The period the briefing's sales are drawn for: the one the report opens on.
let dashboardSalesPeriod = null;
overviewGrid.addEventListener("click", (event) => {
  const tile = event.target.closest?.("[data-goto]");
  if (tile) {
    if (tile.dataset.filter) {
      workshopView.filter = tile.dataset.filter;
    }
    showView(tile.dataset.goto);
  }
});

function updateOverview(part) {
  Object.assign(overview, part);
  const { approvals, orders, plans, cash, cashMonth, improvement } = overview;
  // The month's balance day by day, along the foot of the cash tile.
  const cashCurve = cashMonth?.some((point) => point.moved) ? sparklinePath(cashMonth.map((point) => point.closing), 120, 32) : "";
  const plural = (count, word) => `${count} ${word}${count > 1 ? "s" : ""}`;
  const toDecide = improvement?.rules.filter((rule) => rule.status === "proposee").length ?? 0;
  const toAnalyse = improvement?.anomalies.filter((anomaly) => anomaly.status === "a_analyser").length ?? 0;
  const inForce = improvement?.rules.filter((rule) => rule.status === "active").length ?? 0;
  const moved = cash ? cash.entries.filter((entry) => !entry.cancelled).length : 0;
  const watch = orders?.filter((order) => order.alerts.length > 0).length ?? 0;
  const installed = orders?.filter((order) => order.finished) ?? [];
  const toInvoice = installed.filter((order) => order.remaining > 0).length;
  const activePlans = plans?.filter((plan) => plan.status === "active") ?? [];
  const overdue = activePlans.reduce((sum, plan) => sum + (plan.progress?.overdue ?? 0), 0);
  const tiles = [
    {
      view: "cash", icon: "wallet", label: "Caisse du jour", money: true,
      value: cash ? formatShortDh(cash.closing) : null,
      tone: cash && cash.closing < 0 ? "danger" : "brand",
      spark: cashCurve ? `<svg class="overview-spark" viewBox="0 0 120 32" preserveAspectRatio="none" aria-hidden="true"><path class="spark-area" d="${cashCurve} L118 32 L2 32 Z"/><path d="${cashCurve}"/></svg>` : "",
      hint: cash === null ? "chargement…" : moved > 0 ? `+\u00a0${formatShortDh(cash.totalIn)} · −\u00a0${formatShortDh(cash.totalOut)} aujourd'hui` : "aucun mouvement aujourd'hui"
    },
    {
      view: "approvals", icon: "shield", label: "À valider", value: approvals,
      tone: approvals > 0 ? "warn" : "good",
      hint: approvals === null ? "chargement…" : approvals > 0 ? `${plural(approvals, "action")} en attente de votre accord` : "rien n'attend votre accord"
    },
    {
      view: "orders", filter: watch > 0 ? "watch" : "active", icon: "wrench", label: "En atelier",
      value: orders ? orders.filter((order) => !order.finished).length : null,
      tone: watch > 0 ? "danger" : "brand",
      hint: orders === null ? "chargement…" : watch > 0 ? `${plural(watch, "commande")} à surveiller` : orders.length > 0 ? "aucune alerte" : "aucune commande au carnet"
    },
    {
      view: "plans", icon: "route", label: "Plans en cours", value: plans ? activePlans.length : null,
      tone: overdue > 0 ? "danger" : "info",
      hint: plans === null ? "chargement…" : overdue > 0 ? `${plural(overdue, "étape")} en retard` : activePlans.length > 0 ? "dans les temps" : "donnez un objectif au Gérant"
    },
    {
      view: "improvement", icon: "bulb", label: "Amélioration", value: improvement ? toDecide : null,
      tone: toDecide > 0 ? "warn" : toAnalyse > 0 ? "info" : "good",
      hint: improvement === null ? "chargement…" : toDecide > 0 ? `${plural(toDecide, "règle")} à valider` : toAnalyse > 0 ? `${plural(toAnalyse, "anomalie")} en analyse` : inForce > 0 ? `${plural(inForce, "règle")} en vigueur` : "aucune anomalie"
    },
    {
      view: "orders", filter: "done", icon: "check-circle", label: "Installées", value: orders ? installed.length : null,
      tone: toInvoice > 0 ? "warn" : "good",
      hint: orders === null ? "chargement…" : toInvoice > 0 ? `${plural(toInvoice, "commande")} reste à facturer` : installed.length > 0 ? "facturées en totalité" : "aucune pour l'instant"
    }
  ];
  // A card opens its view: one the person's role does not open is not shown.
  overviewGrid.innerHTML = tiles.filter((tile) => canOpenView(tile.view)).map((tile) => `
    <button type="button" class="overview-tile" data-tone="${tile.tone}" data-goto="${tile.view}" ${tile.filter ? `data-filter="${tile.filter}"` : ""} ${tile.value === null || tile.value === undefined ? `data-loading="true" aria-busy="true"` : ""}>
      <span class="overview-icon">${icon(tile.icon)}</span>
      <span class="overview-label">${escapeHtml(tile.label)}</span>
      <strong class="overview-value ${tile.money ? "is-money" : ""}">${tile.value ?? "–"}</strong>
      <small>${escapeHtml(tile.hint)}</small>
      ${tile.spark ?? ""}
    </button>
  `).join("");
  // What the tiles read has moved: the day's brief follows.
  touchBrief();
}

// --- The day's brief ------------------------------------------------------------
// Under the figures, what Le Gérant reads in the books today (agent/day-brief.js,
// GET /api/director/brief): his words, the figures the tiles do not carry, what
// to do first, then the decisions waiting, the delays, the alerts, what he
// recommends and what the team did. A line opens the view it is checked in;
// one that carries a request writes it to Le Gérant, who is not asked anything
// to compose the brief.
const dayBrief = document.querySelector("#day-brief");
const dayBriefBody = document.querySelector("#day-brief-body");
const dayBriefMeta = document.querySelector("#day-brief-meta");
const dayBriefRefresh = document.querySelector("#day-brief-refresh");
const BRIEF_TABS = Object.freeze([
  { id: "decisions", label: "À valider", icon: "shield", empty: "Rien n'attend votre accord." },
  { id: "delays", label: "Retards", icon: "clock", empty: "Aucun retard : tout est dans les temps." },
  { id: "alerts", label: "Alertes", icon: "alert", empty: "Aucune alerte ouverte.", more: "improvement" },
  { id: "advice", label: "Recommandations", icon: "bulb", empty: "Rien à recommander pour l'instant." },
  { id: "done", label: "Réalisé", icon: "check-circle", empty: "Rien de noté par l'équipe depuis hier.", more: "team" }
]);
const BRIEF_FIGURE_ICONS = Object.freeze({ "a-encaisser": "coins", "a-facturer": "receipt", "devis-ouverts": "file-pen", livraisons: "truck", taches: "check-circle", "clients-attente": "chat", "actions-agents": "bot", "temps-gagne": "clock" });
const briefView = { data: null, at: null, tab: null, stale: false, timer: 0 };

function briefLine(entry, mark) {
  const text = `<span class="brief-text"><strong>${entry.tone === "danger" ? '<span class="visually-hidden">Urgent : </span>' : ""}${escapeHtml(entry.title)}</strong>${entry.detail ? `<small>${escapeHtml(entry.detail)}</small>` : ""}</span>`;
  const body = `${mark}${text}${entry.agent ? avatar(entry.agent) : ""}`;
  const main = entry.view && canOpenView(entry.view)
    ? `<button type="button" class="brief-open" data-brief-view="${escapeHtml(entry.view)}"${entry.filter ? ` data-brief-filter="${escapeHtml(entry.filter)}"` : ""} title="Ouvrir : ${escapeHtml(COCKPIT_VIEWS[entry.view] ?? entry.view)}">${body}${icon("chevron")}</button>`
    : `<div class="brief-open">${body}</div>`;
  const ask = entry.prompt ? `<button type="button" class="brief-ask" data-brief-prompt="${escapeHtml(entry.prompt)}" title="Écrire cette demande au Gérant : vous la relisez avant de l'envoyer">${icon("sparkles")}<span>Demander</span></button>` : "";
  return `<li class="brief-line" data-tone="${escapeHtml(entry.tone)}">${main}${ask}</li>`;
}

// What the team did: who, what, when.
function briefDone(entry) {
  const kind = ACTIVITY_LABELS[entry.kind] ?? String(entry.kind ?? "").replaceAll("_", " ").replace(/^./, (letter) => letter.toUpperCase());
  const meta = [entry.agent ? formatAgent(entry.agent) : "", kind, formatStamp(entry.at)].filter(Boolean).join(" · ");
  return `<li class="brief-line is-done" data-tone="good"><div class="brief-open">${entry.agent ? avatar(entry.agent) : `<span class="brief-mark" aria-hidden="true">${icon("check")}</span>`}<span class="brief-text"><strong>${escapeHtml(entry.title)}</strong><small>${escapeHtml(meta)}</small></span></div></li>`;
}

function renderBrief() {
  const brief = briefView.data;
  const nothing = !brief || (brief.summary.length === 0 && brief.figures.length === 0 && Object.values(brief.counts).every((count) => count === 0));
  dayBrief.hidden = nothing;
  if (nothing) {
    dayBriefBody.innerHTML = "";
    return;
  }
  const hour = new Date().getHours();
  const hello = `${hour < 5 || hour >= 18 ? "Bonsoir" : "Bonjour"}${sessionFirstName ? ` ${sessionFirstName}` : ""}.`;
  const [lead = "", ...rest] = brief.summary;
  const tab = BRIEF_TABS.find((entry) => entry.id === briefView.tab) ?? BRIEF_TABS.find((entry) => brief.counts[entry.id] > 0) ?? BRIEF_TABS[0];
  const lines = brief[tab.id] ?? [];
  const total = brief.counts[tab.id] ?? lines.length;
  const more = tab.more && canOpenView(tab.more) ? `<button type="button" class="link-button" data-brief-view="${tab.more}">Tout voir dans ${escapeHtml(COCKPIT_VIEWS[tab.more])}</button>` : "";
  const mark = `<span class="brief-mark" aria-hidden="true">${icon(tab.icon)}</span>`;
  dayBriefMeta.textContent = `Par Le Gérant, d'après les livres du cockpit${briefView.at ? ` · à jour à ${new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit" }).format(new Date(briefView.at))}` : ""}`;
  dayBriefBody.innerHTML = `
    <div class="brief-summary">
      <p class="brief-lead">${escapeHtml(`${hello} ${lead}`.trim())}</p>
      ${rest.length > 0 ? `<p>${escapeHtml(rest.join(" "))}</p>` : ""}
    </div>
    ${brief.figures.length > 0 ? `<div class="brief-figures">${brief.figures.map((figure) => {
      const inner = `<span class="brief-figure-label">${icon(BRIEF_FIGURE_ICONS[figure.id] ?? "chart")}${escapeHtml(figure.label)}</span><strong>${escapeHtml(figure.value)}</strong><small>${escapeHtml(figure.hint)}</small>`;
      return canOpenView(figure.view)
        ? `<button type="button" class="brief-figure" data-tone="${escapeHtml(figure.tone)}" data-brief-view="${escapeHtml(figure.view)}"${figure.filter ? ` data-brief-filter="${escapeHtml(figure.filter)}"` : ""}>${inner}</button>`
        : `<div class="brief-figure" data-tone="${escapeHtml(figure.tone)}">${inner}</div>`;
    }).join("")}</div>` : ""}
    <div class="brief-columns">
      <section class="brief-block" aria-labelledby="brief-first-title">
        <h3 id="brief-first-title" class="brief-heading">${icon("target")}À faire en premier${brief.counts.priorities > brief.priorities.length ? `<small>les ${brief.priorities.length} plus pressants sur ${brief.counts.priorities}</small>` : ""}</h3>
        ${brief.priorities.length > 0
          ? `<ol class="brief-list">${brief.priorities.map((entry, index) => briefLine(entry, `<span class="brief-rank" aria-hidden="true">${index + 1}</span>`)).join("")}</ol>`
          : `<p class="brief-clear">${icon("check-circle")}<span><strong>Rien ne presse.</strong> Aucune décision, aucun retard, aucune alerte ne vous attend.</span></p>`}
      </section>
      <section class="brief-block" aria-label="Le détail du jour">
        <div class="brief-tabs" role="tablist" aria-label="Le détail du jour">${BRIEF_TABS.map((entry) => {
          const count = brief.counts[entry.id] ?? 0;
          const tone = (brief[entry.id] ?? []).some((item) => item.tone === "danger") ? "danger" : count > 0 && ["decisions", "delays", "alerts"].includes(entry.id) ? "warn" : "";
          return `<button type="button" role="tab" class="brief-tab" id="brief-tab-${entry.id}" data-brief-tab="${entry.id}" aria-selected="${entry.id === tab.id}" aria-controls="brief-panel" tabindex="${entry.id === tab.id ? 0 : -1}"><span>${escapeHtml(entry.label)}</span><b data-tone="${tone}">${count}</b></button>`;
        }).join("")}</div>
        <div class="brief-panel" role="tabpanel" id="brief-panel" aria-labelledby="brief-tab-${tab.id}">
          ${lines.length > 0
            ? `<ul class="brief-list">${lines.map((entry) => (tab.id === "done" ? briefDone(entry) : briefLine(entry, mark))).join("")}</ul>`
            : `<p class="brief-clear">${icon("check-circle")}<span>${escapeHtml(tab.empty)}</span></p>`}
          ${total > lines.length || (more && lines.length > 0) ? `<p class="brief-more">${total > lines.length ? `<span>${lines.length} affichées sur ${total}</span>` : ""}${more}</p>` : ""}
        </div>
      </section>
    </div>
  `;
}

async function refreshBrief() {
  briefView.stale = false;
  // The brief is the pilot's: a role that does not open « Pilotage » has none.
  if (sessionRights && !(sessionRights.modules?.pilotage ?? []).includes("consulter")) {
    dayBrief.hidden = true;
    return;
  }
  if (!briefView.data) {
    dayBrief.hidden = false;
    dayBriefBody.innerHTML = `<div class="brief-loading" aria-busy="true"><span></span><span></span><span></span></div>`;
  }
  dayBriefRefresh.dataset.loading = "true";
  try {
    const response = await fetch("/api/director/brief", { headers: await authHeaders() });
    if (response.status === 401 || response.status === 403) {
      briefView.data = null;
      dayBrief.hidden = true;
      return;
    }
    if (!response.ok) {
      throw new Error("Le point du jour n'a pas pu être lu.");
    }
    const payload = await response.json();
    briefView.data = payload.brief ?? null;
    briefView.at = payload.at ?? new Date().toISOString();
    renderBrief();
  } catch {
    // What was read stays on screen; with nothing read yet, the card says so.
    if (!briefView.data) {
      dayBriefBody.innerHTML = `<p class="brief-clear">${icon("alert")}<span>Le point du jour n'a pas pu être lu. <button type="button" class="link-button" data-brief-retry>Réessayer</button></span></p>`;
    }
  } finally {
    delete dayBriefRefresh.dataset.loading;
  }
}

// The books moved: the brief is read again — now when the briefing is on
// screen, when it opens otherwise. Before its first reading there is nothing
// to follow.
function touchBrief() {
  if (!briefView.at) {
    return;
  }
  briefView.stale = true;
  if (shownView === "director") {
    clearTimeout(briefView.timer);
    briefView.timer = setTimeout(() => refreshBrief(), 900);
    briefView.timer?.unref?.();
  }
}

dayBrief.addEventListener("click", (event) => {
  const tab = event.target.closest?.("[data-brief-tab]");
  if (tab) {
    briefView.tab = tab.dataset.briefTab;
    renderBrief();
    dayBriefBody.querySelector(`[data-brief-tab="${briefView.tab}"]`)?.focus?.();
    return;
  }
  const ask = event.target.closest?.("[data-brief-prompt]");
  if (ask) {
    writeToGerant(ask.dataset.briefPrompt);
    return;
  }
  const open = event.target.closest?.("[data-brief-view]");
  if (open) {
    if (open.dataset.briefFilter) {
      workshopView.filter = open.dataset.briefFilter;
    }
    showView(open.dataset.briefView);
    return;
  }
  if (event.target.closest?.("#day-brief-write")) {
    openGerant();
    return;
  }
  if (event.target.closest?.("#day-brief-refresh, [data-brief-retry]")) {
    refreshBrief();
  }
});
// The arrows go from one list to the next, as tabs do.
dayBrief.addEventListener("keydown", (event) => {
  const tab = event.target.closest?.("[data-brief-tab]");
  if (!tab || !["ArrowLeft", "ArrowRight"].includes(event.key)) {
    return;
  }
  event.preventDefault();
  const index = BRIEF_TABS.findIndex((entry) => entry.id === tab.dataset.briefTab);
  briefView.tab = BRIEF_TABS[(index + (event.key === "ArrowRight" ? 1 : BRIEF_TABS.length - 1)) % BRIEF_TABS.length].id;
  renderBrief();
  dayBriefBody.querySelector(`[data-brief-tab="${briefView.tab}"]`)?.focus?.();
});

// --- Plans view ---------------------------------------------------------------
const plansList = document.querySelector("#plans-list");
const plansCount = document.querySelector("#plans-count");
document.querySelector("#refresh-plans").addEventListener("click", () => refreshPlans());

async function refreshPlans() {
  try {
    const response = await fetch("/api/plans", { headers: await authHeaders() });
    if (!response.ok) {
      throw new Error("Impossible de charger les plans.");
    }
    renderPlans((await response.json()).plans ?? []);
  } catch (error) {
    plansList.innerHTML = card("Plans indisponibles", escapeHtml(error.message), "warning");
  }
}

function renderPlans(plans) {
  const active = plans.filter((plan) => plan.status === "active");
  plansCount.textContent = String(active.length);
  plansCount.hidden = active.length === 0;
  updateOverview({ plans });
  if (plans.length === 0) {
    plansList.innerHTML = `
      <div class="all-clear">
        <span class="badge">${icon("route")}</span>
        <h3>Aucun plan pour le moment</h3>
        <p>Donnez un objectif au Gérant, par exemple « Je veux 100 000 DH de chiffre d'affaires ce mois » : il établit la stratégie, répartit le travail entre les responsables et la suit ici.</p>
      </div>
    `;
    return;
  }
  plansList.innerHTML = [...active, ...plans.filter((plan) => plan.status !== "active")].map((plan) => `
    <article class="plan-track ${plan.status}" data-plan-id="${escapeHtml(plan.id)}">
      <header>
        <div>
          <span class="eyebrow">Plan n° ${escapeHtml(String(plan.number))} · créé le ${escapeHtml(formatIsoDay(plan.createdAt.slice(0, 10)))}</span>
          <h3>${escapeHtml(plan.objective)}</h3>
          ${plan.strategy ? `<p class="muted">${escapeHtml(plan.strategy)}</p>` : ""}
        </div>
        <span class="tag ${plan.status === "active" ? "info" : plan.status === "done" ? "ok" : ""}">${escapeHtml(PLAN_STATUS_LABELS[plan.status] ?? plan.status)}</span>
      </header>
      ${plan.measure ? objectiveGauge(plan.measure) : ""}
      <div class="progress" title="${plan.progress.done}/${plan.progress.total} étapes">
        <span style="width:${plan.progress.percent}%"></span>
      </div>
      <p class="progress-label">
        ${plan.progress.done}/${plan.progress.total} étapes faites
        ${plan.progress.overdue > 0 ? `· <span class="late">${plan.progress.overdue} en retard</span>` : ""}
        ${plan.progress.blocked > 0 ? `· <span class="late">${plan.progress.blocked} bloquée(s)</span>` : ""}
      </p>
      <ul class="track-steps">
        ${plan.steps.map((step) => `
          <li class="${step.status}">
            ${avatar(step.agent)}
            <div>
              <strong>${escapeHtml(step.task)}</strong>
              <small>${escapeHtml(formatAgent(step.agent))}${step.dueDate ? ` · avant le <span class="${step.overdue ? "late" : ""}">${escapeHtml(formatIsoDay(step.dueDate))}</span>` : ""}</small>
              ${step.result ? `<details><summary>Résultat</summary><div class="answer-text">${formatAgentText(step.result)}</div></details>` : ""}
            </div>
            <select data-step="${step.index}" aria-label="Statut de l'étape ${step.index}" ${plan.status !== "active" ? "disabled" : ""}>
              ${Object.entries(STEP_STATUS_LABELS).map(([value, label]) => `<option value="${value}" ${value === step.status ? "selected" : ""}>${label}</option>`).join("")}
            </select>
          </li>
        `).join("")}
      </ul>
      <details class="journal">
        <summary>Journal du plan</summary>
        <ul>${[...plan.journal].reverse().map((entry) => `<li><small>${escapeHtml(formatIsoDay(entry.at.slice(0, 10)))} ${escapeHtml(entry.at.slice(11, 16))}</small> ${escapeHtml(entry.text)}</li>`).join("")}</ul>
      </details>
      <div class="doc-actions">
        ${plan.status === "active"
          ? `<button type="button" class="secondary" data-close="terminer">${icon("check")}Terminer le plan</button><button type="button" class="danger" data-close="abandonner">${icon("x")}Abandonner</button>`
          : `<button type="button" class="secondary" data-close="reouvrir">${icon("refresh")}Rouvrir</button>`}
      </div>
    </article>
  `).join("");

  plansList.querySelectorAll("[data-plan-id]").forEach((article) => {
    const id = article.dataset.planId;
    article.querySelectorAll("select[data-step]").forEach((select) => {
      select.addEventListener("change", async () => {
        await sendPlanChange(`/api/plans/${id}/steps/${select.dataset.step}`, "PATCH", { status: select.value });
      });
    });
    article.querySelectorAll("[data-close]").forEach((button) => {
      button.addEventListener("click", async () => {
        await sendPlanChange(`/api/plans/${id}/close`, "POST", { action: button.dataset.close });
      });
    });
  });
}

async function sendPlanChange(url, method, body) {
  try {
    const response = await fetch(url, {
      method,
      headers: { "content-type": "application/json", ...(await authHeaders()) },
      body: JSON.stringify(body)
    });
    if (!response.ok) {
      throw new Error((await response.json()).error ?? "La mise à jour a échoué.");
    }
    showToast("Plan mis à jour.");
  } catch (error) {
    showToast(error.message, "warn");
  }
  await refreshPlans();
}

// --- Cash view ----------------------------------------------------------------
// The cash book Finance keeps: the balance of a day, its movements, the month by
// category, and a form for a movement typed by hand. Every figure comes from the
// server; this view adds nothing up.
const cashBalanceGrid = document.querySelector("#cash-balance");
const cashEntries = document.querySelector("#cash-entries");
const cashEntriesLabel = document.querySelector("#cash-entries-label");
const cashMonth = document.querySelector("#cash-month");
const cashMonthLabel = document.querySelector("#cash-month-label");
const cashDay = document.querySelector("#cash-day");
const cashForm = document.querySelector("#cash-form");
const cashAmount = document.querySelector("#cash-amount");
const cashCategory = document.querySelector("#cash-category");
const cashLabel = document.querySelector("#cash-label");
const cashMethod = document.querySelector("#cash-method");
const cashDate = document.querySelector("#cash-date");
const cashParty = document.querySelector("#cash-party");
const cashQuote = document.querySelector("#cash-quote");
const cashOrder = document.querySelector("#cash-order");
const cashConfidential = document.querySelector("#cash-confidential");
const cashConfidentialField = document.querySelector("#cash-confidential-field");
// The campaign an ad expense pays for, asked only for that category.
const cashCampaign = document.querySelector("#cash-campaign");
const cashCampaignField = document.querySelector("#cash-campaign-field");
const cashSubmit = document.querySelector("#cash-submit");
const cashView = { data: null, kind: "entree" };

document.querySelector("#refresh-cash").addEventListener("click", () => refreshCash());
cashDay.addEventListener("change", () => refreshCash());
cashForm.addEventListener("change", (event) => {
  if (event.target?.name === "kind") {
    cashView.kind = event.target.value;
    fillCashChoices();
  }
  showCashCampaign();
});
cashForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  await submitCashMovement(false);
});

// The month's pack for the accountant: last month by default, the month the
// accountant usually asks for.
const accountingPack = document.querySelector("#accounting-pack");
const accountingPackMonth = document.querySelector("#accounting-pack-month");
accountingPack?.addEventListener?.("submit", async (event) => {
  event.preventDefault();
  const error = accountingPack.querySelector("#accounting-pack-error");
  const button = accountingPack.querySelector("#accounting-pack-submit");
  error.hidden = true;
  button.disabled = true;
  try {
    const month = accountingPackMonth.value || previousMonth();
    const response = await fetch(`/api/accounting/pack?month=${encodeURIComponent(month)}`, { headers: await authHeaders() });
    if (!response.ok) {
      throw new Error((await response.json().catch(() => ({}))).error ?? "Le pack n'a pas pu être préparé.");
    }
    const name = /filename="([^"]+)"/.exec(response.headers.get("content-disposition") ?? "")?.[1] ?? `pack-comptable-${month}.zip`;
    saveBlob(await response.blob(), name);
    const toComplete = Number(response.headers.get("x-pack-to-complete") ?? 0);
    showToast(toComplete > 0 ? `Pack prêt : ${toComplete} point${toComplete > 1 ? "s" : ""} à compléter, listé${toComplete > 1 ? "s" : ""} dans LISEZ-MOI.txt.` : "Pack prêt pour le comptable.");
  } catch (failure) {
    error.textContent = failure.message;
    error.hidden = false;
  } finally {
    button.disabled = false;
  }
});

// The month's entries in the file Sage imports.
accountingPack?.querySelector?.("#accounting-sage")?.addEventListener("click", async () => {
  const error = accountingPack.querySelector("#accounting-pack-error");
  error.hidden = true;
  try {
    const month = accountingPackMonth.value || previousMonth();
    const response = await fetch(`/api/accounting/sage.txt?month=${encodeURIComponent(month)}`, { headers: await authHeaders() });
    if (!response.ok) {
      throw new Error((await response.json().catch(() => ({}))).error ?? "Le fichier pour Sage n'a pas pu être préparé.");
    }
    saveBlob(await response.blob(), `ecritures-sage-${month}.txt`);
    const lines = Number(response.headers.get("x-sage-lines") ?? 0);
    const skipped = Number(response.headers.get("x-sage-skipped") ?? 0);
    showToast(lines === 0 ? "Aucune écriture ce mois-ci." : `Fichier pour Sage prêt : ${lines} ligne${lines > 1 ? "s" : ""}${skipped > 0 ? `, ${skipped} pièce${skipped > 1 ? "s" : ""} à saisir à la main (voir le pack)` : ""}.`);
  } catch (failure) {
    error.textContent = failure.message;
    error.hidden = false;
  }
});

function previousMonth(today = new Date()) {
  const first = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 1));
  return first.toISOString().slice(0, 7);
}
const cashPending = document.querySelector("#cash-pending");
const cashPendingGroups = document.querySelector("#cash-pending-groups");
const EXPENSE_TONES = Object.freeze({ declaree: "warning", justifiee: "info", approuvee: "ok", rapprochee: "ok" });
for (const container of [cashEntries, cashPendingGroups]) {
  container.addEventListener("click", (event) => handleExpenseAction(event));
  container.addEventListener("change", (event) => {
    const input = event.target.closest?.("[data-receipt-for]");
    if (input?.files?.[0]) {
      uploadReceipt(input.dataset.receiptFor, input.files[0]);
    }
  });
}

// Opening a proof, approving, reconciling: the buttons of an expense, the
// same in the day's list and in the panel of expenses to put in order.
async function handleExpenseAction(event) {
  const view = event.target.closest?.("[data-receipt-view]");
  if (view) {
    const [number, id] = view.dataset.receiptView.split("/");
    await openReceipt(number, id);
    return;
  }
  const decision = event.target.closest?.("[data-expense-decision]");
  if (!decision) {
    return;
  }
  const [number, action] = decision.dataset.expenseDecision.split(":");
  const question = action === "approve"
    ? `Approuver la dépense n° ${number} ? Vous confirmez l'avoir vérifiée avec son justificatif.`
    : `Rapprocher la dépense n° ${number} ? Vous l'avez retrouvée sur le relevé de banque ou dans le comptage de la caisse.`;
  if (!globalThis.confirm?.(question)) {
    return;
  }
  decision.disabled = true;
  try {
    await postJson(`/api/cash/${number}/${action}`, {});
    showToast(action === "approve" ? `Dépense n° ${number} approuvée.` : `Dépense n° ${number} rapprochée.`);
  } catch (error) {
    showToast(error.message, "warn");
  }
  await refreshCash();
}

async function uploadReceipt(number, file) {
  try {
    await postJson(`/api/cash/${number}/receipts`, { name: file.name, data: await readAsDataUrl(file) });
    showToast(`Justificatif joint à la dépense n° ${number}.`);
  } catch (error) {
    showToast(error.message, "warn");
  }
  await refreshCash();
}

// A proof needs the session token, so it is fetched, then shown from memory.
async function openReceipt(number, id) {
  try {
    const response = await fetch(`/api/cash/${encodeURIComponent(number)}/receipts/${encodeURIComponent(id)}`, { headers: await authHeaders() });
    if (!response.ok) {
      throw new Error("Justificatif introuvable.");
    }
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = url;
    link.target = "_blank";
    link.rel = "noopener";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (error) {
    showToast(error.message, "warn");
  }
}

// The state of an expense and what can be done next, for one line.
function expenseControls(entry) {
  if (entry.kind !== "sortie" || entry.cancelled) {
    return "";
  }
  if (entry.masked) {
    return `<div class="cash-expense"><span class="tag ${EXPENSE_TONES[entry.status] ?? "info"}">${escapeHtml(entry.statusLabel)}</span><span class="tag">réservée à la direction</span></div>`;
  }
  const receipts = entry.receipts.map((receipt, index) => `<button type="button" class="link-button" data-receipt-view="${entry.number}/${escapeHtml(receipt.id)}">${icon(receipt.mimeType === "application/pdf" ? "file" : "image")}Justificatif${entry.receipts.length > 1 ? ` ${index + 1}` : ""}</button>`).join("");
  const attach = entry.status === "declaree" || entry.status === "justifiee"
    ? `<label class="link-button cash-attach">${icon("paperclip")}${entry.receipts.length > 0 ? "Ajouter" : "Joindre le justificatif"}<input type="file" accept="image/jpeg,image/png,application/pdf" data-receipt-for="${entry.number}" class="visually-hidden"></label>`
    : "";
  const decide = entry.status === "justifiee" && entry.needsApproval
    ? `<button type="button" class="secondary cash-decide" data-expense-decision="${entry.number}:approve">${icon("check")}Approuver</button>`
    : (entry.status === "justifiee" && !entry.needsApproval) || entry.status === "approuvee"
      ? `<button type="button" class="link-button" data-expense-decision="${entry.number}:reconcile">${icon("check-circle")}Rapprocher</button>`
      : "";
  return `
    <div class="cash-expense">
      <span class="tag ${EXPENSE_TONES[entry.status] ?? "info"}">${escapeHtml(entry.statusLabel)}</span>
      ${entry.needsApproval && !entry.approval ? '<span class="tag danger">au-dessus du seuil</span>' : ""}
      ${receipts}${attach}${decide}
    </div>`;
}

function renderCashPending(pending) {
  const groups = [
    { title: "Sans justificatif", hint: "envoyez la photo du reçu au Gérant, ou joignez-la ici", entries: pending.missingReceipt },
    { title: "À approuver", hint: `au-dessus de ${formatDh(pending.threshold)}`, entries: pending.awaitingApproval },
    { title: "À rapprocher", hint: "à retrouver sur le relevé ou dans la caisse", entries: pending.toReconcile }
  ].filter((group) => group.entries.length > 0);
  cashPending.hidden = groups.length === 0;
  cashPendingGroups.innerHTML = groups.map((group) => `
    <div class="cash-pending-group">
      <h3>${escapeHtml(group.title)} <span class="tag info">${group.entries.length}</span> <small>${escapeHtml(group.hint)}</small></h3>
      <ul class="cash-entries">${[...group.entries].reverse().slice(0, 8).map((entry) => cashEntryLine(entry, { withDay: true })).join("")}</ul>
    </div>`).join("");
}

cashEntries.addEventListener("click", async (event) => {
  const button = event.target.closest?.("[data-cash-cancel]");
  if (!button) {
    return;
  }
  const reason = globalThis.prompt?.("Pourquoi annuler ce mouvement ? Il restera au journal, barré.") ?? "";
  if (reason.trim() === "") {
    return;
  }
  try {
    await postJson(`/api/cash/${button.dataset.cashCancel}/cancel`, { reason });
    showToast("Mouvement annulé.");
  } catch (error) {
    showToast(error.message, "warn");
  }
  await refreshCash();
});

function localIsoDay(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

async function refreshCash() {
  refreshBudgets();
  try {
    const day = cashDay.value ? `?day=${encodeURIComponent(cashDay.value)}` : "";
    const response = await fetch(`/api/cash${day}`, { headers: await authHeaders() });
    if (!response.ok) {
      throw new Error("Impossible de charger la caisse.");
    }
    renderCash(await response.json());
  } catch (error) {
    cashBalanceGrid.innerHTML = card("Caisse indisponible", escapeHtml(error.message), "warning");
    dashboard.cash(null);
    cashChart.cash(null);
  }
}

function renderCash(data) {
  cashView.data = data;
  const { day, month, today } = data;
  if (day.day === today) {
    updateOverview({ cash: day, cashMonth: monthSeries(month, today) });
    dashboard.cash(data);
  }
  cashChart.cash(data);
  cashDay.value ||= day.day;
  cashDate.value ||= today;
  cashDate.max = today;
  cashDay.max = today;
  if (accountingPackMonth) {
    accountingPackMonth.value ||= previousMonth(new Date(`${today}T12:00:00Z`));
    accountingPackMonth.max = today.slice(0, 7);
  }
  fillCashChoices();
  const isToday = day.day === today;
  const when = isToday ? "aujourd'hui" : `le ${formatIsoDay(day.day)}`;
  const live = day.entries.filter((entry) => !entry.cancelled);
  const count = (kind) => live.filter((entry) => entry.kind === kind && entry.category !== data.categories.opening).length;
  cashBalanceGrid.innerHTML = `
    <div class="cash-tile">${tileIcon("Solde d'ouverture")}<span>Solde d'ouverture</span><strong>${formatDhNbsp(day.opening)}</strong><small>au début ${isToday ? "de la journée" : `du ${escapeHtml(formatIsoDay(day.day))}`}${day.carriedIn > 0 ? ` · + ${formatDhNbsp(day.carriedIn)} de solde de départ` : ""}</small></div>
    <div class="cash-tile" data-tone="good">${tileIcon("Entrées")}<span>Entrées</span><strong>+\u00a0${formatDhNbsp(day.totalIn)}</strong><small>${count("entree")} mouvement${count("entree") > 1 ? "s" : ""} ${when}</small></div>
    <div class="cash-tile" data-tone="danger">${tileIcon("Sorties")}<span>Sorties</span><strong>−\u00a0${formatDhNbsp(day.totalOut)}</strong><small>${count("sortie")} mouvement${count("sortie") > 1 ? "s" : ""} ${when}</small></div>
    <div class="cash-tile is-closing" data-tone="${day.closing < 0 ? "danger" : "brand"}">${tileIcon("Solde de clôture")}<span>Solde de clôture</span><strong>${formatDhNbsp(day.closing)}</strong><small>dont espèces ${formatDhNbsp(day.closingCash)} · banque ${formatDhNbsp(day.closingBank)}</small></div>
  `;

  if (data.pending) {
    renderCashPending(data.pending);
  }
  cashEntriesLabel.textContent = isToday ? "Mouvements du jour" : `Mouvements du ${formatIsoDay(day.day)}`;
  cashEntries.innerHTML = day.entries.length > 0
    ? [...day.entries].reverse().map((entry) => cashEntryLine(entry)).join("")
    : `<li class="cash-empty">Aucun mouvement ${escapeHtml(when)}. Annoncez-le au Gérant : « J'ai payé 1 200 DH de laque par chèque » ou « J'ai reçu l'acompte de Mme Alami, 2 700 DH en espèces ».</li>`;

  cashMonthLabel.textContent = `${new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric" }).format(new Date(`${month.month}-15T12:00:00`))}`;
  const largest = Math.max(1, ...month.byCategory.map((entry) => entry.amount));
  cashMonth.innerHTML = `
    <dl class="cash-month-figures">
      <div><dt>Entrées</dt><dd class="text-good">+\u00a0${formatDhNbsp(month.totalIn)}</dd></div>
      <div><dt>Sorties</dt><dd class="text-danger">−\u00a0${formatDhNbsp(month.totalOut)}</dd></div>
      <div><dt>Résultat du mois</dt><dd>${formatDhNbsp(month.net)}</dd></div>
      <div><dt>Solde en fin de période</dt><dd>${formatDhNbsp(month.closing)}</dd></div>
    </dl>
    ${month.byCategory.length > 0 ? `
      <ul class="cash-bars">
        ${month.byCategory.map((entry) => `
          <li data-kind="${entry.kind}">
            <span>${escapeHtml(entry.label)} <small>(${entry.count})</small></span>
            <b>${entry.kind === "entree" ? "+" : "−"}\u00a0${formatDhNbsp(entry.amount)}</b>
            <i style="width:${Math.max(3, Math.round((entry.amount / largest) * 100))}%"></i>
          </li>
        `).join("")}
      </ul>` : '<p class="muted text-[13px]">Aucun mouvement ce mois-ci.</p>'}
  `;
}

function cashEntryLine(entry, { withDay = false } = {}) {
  const meta = [
    withDay ? formatIsoDay(entry.day) : "",
    entry.categoryLabel,
    entry.methodLabel,
    entry.party,
    entry.quoteNumber ? `devis n° ${entry.quoteNumber}` : "",
    entry.orderNumber ? `BC n° ${entry.orderNumber}` : "",
    entry.announcedBy && entry.announcedBy !== "cockpit" ? `annoncé par ${entry.announcedBy}` : "saisi au cockpit"
  ].filter(Boolean);
  return `
    <li class="cash-entry ${entry.cancelled ? "is-cancelled" : ""}" data-kind="${entry.kind}">
      <span class="cash-sign" aria-hidden="true">${icon(entry.kind === "entree" ? "plus" : "minus")}</span>
      <div class="min-w-0 flex-1">
        <strong>${entry.confidential && !entry.masked ? `${icon("shield")}` : ""}${escapeHtml(entry.label)}</strong>
        <small>n° ${entry.number} · ${escapeHtml(meta.join(" · "))}</small>
        ${entry.cancelled ? `<small class="cash-cancel-reason">Annulé : ${escapeHtml(entry.cancelled.reason)}</small>` : ""}
        ${expenseControls(entry)}
      </div>
      <b class="cash-amount">${entry.masked ? '<span class="muted">confidentiel</span>' : `${entry.kind === "entree" ? "+" : "−"}\u00a0${formatDhNbsp(entry.amount)}`}</b>
      ${entry.cancelled || entry.reconciliation || withDay || entry.masked ? "" : `<button type="button" class="icon-button cash-cancel" data-cash-cancel="${entry.number}" title="Annuler ce mouvement">${icon("x")}<span class="visually-hidden">Annuler le mouvement n° ${entry.number}</span></button>`}
    </li>
  `;
}

// The categories follow the direction of the movement; the opening balance is
// offered once, at the end of the takings.
function fillCashChoices() {
  const data = cashView.data;
  if (!data) {
    return;
  }
  const kind = cashView.kind;
  const options = Object.entries(data.categories[kind] ?? {});
  if (kind === "entree") {
    options.push([data.categories.opening, "Solde de départ de la caisse"]);
  }
  const chosen = options.some(([value]) => value === cashCategory.value) ? cashCategory.value : options[0]?.[0];
  cashCategory.innerHTML = options.map(([value, label]) => `<option value="${escapeHtml(value)}" ${value === chosen ? "selected" : ""}>${escapeHtml(label)}</option>`).join("");
  if (!cashMethod.dataset.filled) {
    cashMethod.innerHTML = Object.entries(data.methods).map(([value, label]) => `<option value="${escapeHtml(value)}" ${value === "especes" ? "selected" : ""}>${escapeHtml(label)}</option>`).join("");
    cashMethod.dataset.filled = "true";
  }
  cashSubmit.className = `primary mt-4 w-full justify-center ${kind === "sortie" ? "is-out" : ""}`;
  // Only the direction records a confidential expense or a salary.
  cashConfidentialField.hidden = kind !== "sortie" || data.confidential !== true;
  if (data.confidential !== true) {
    cashCategory.querySelector("option[value='salaire']")?.remove();
  }
  showCashCampaign();
}

function showCashCampaign() {
  if (cashCampaignField) {
    cashCampaignField.hidden = !(cashView.kind === "sortie" && cashCategory.value === "publicite");
  }
}

async function submitCashMovement(confirmDuplicate) {
  const body = {
    kind: cashView.kind,
    amount: Number(String(cashAmount.value).replace(",", ".")),
    category: cashCategory.value,
    label: cashLabel.value,
    method: cashMethod.value,
    day: cashDate.value,
    party: cashParty.value,
    quoteNumber: cashQuote.value,
    orderNumber: cashOrder.value,
    campaign: cashCampaignField && !cashCampaignField.hidden ? cashCampaign.value : "",
    confidential: cashView.kind === "sortie" && cashConfidential.checked,
    confirmDuplicate
  };
  cashSubmit.disabled = true;
  try {
    const response = await fetch("/api/cash", {
      method: "POST",
      headers: { "content-type": "application/json", ...(await authHeaders()) },
      body: JSON.stringify(body)
    });
    const payload = await response.json();
    if (response.status === 409 && !confirmDuplicate) {
      cashSubmit.disabled = false;
      if (globalThis.confirm?.(`${payload.error}\n\nEnregistrer quand même ce second mouvement ?`)) {
        await submitCashMovement(true);
      }
      return;
    }
    if (!response.ok) {
      throw new Error(payload.error ?? "Le mouvement n'a pas été enregistré.");
    }
    showToast(`${body.kind === "entree" ? "Entrée" : "Sortie"} n° ${payload.entry.number} enregistrée.`);
    for (const field of [cashAmount, cashLabel, cashParty, cashQuote, cashOrder, cashCampaign].filter(Boolean)) {
      field.value = "";
    }
    cashDay.value = payload.entry.day;
    renderCash({ ...cashView.data, day: payload.day });
    await refreshCash();
  } catch (error) {
    showToast(error.message, "warn");
  } finally {
    cashSubmit.disabled = false;
  }
}

// --- Stock view ------------------------------------------------------------------
// The register of the materials: what is on hand, under its minimum, what came
// in and went out lately, and what each purchase order took. It is kept by
// speaking to the Director; this view reads it.
const stockStats = document.querySelector("#stock-stats");
const stockBody = document.querySelector("#stock-body");
const stockCount = document.querySelector("#stock-count");
document.querySelector("#refresh-stock").addEventListener("click", () => refreshStock());
// The direction validates or refuses a supplier order prepared by Achats.
stockBody.addEventListener("click", async (event) => {
  const button = event.target.closest?.("[data-supplier-order-decision]");
  if (!button) {
    return;
  }
  const decision = button.dataset.supplierOrderDecision;
  const reason = decision === "refuser" ? (globalThis.prompt?.("Pourquoi refuser cette commande ? Achats la corrigera.") ?? "").trim() : "";
  if (decision === "refuser" && reason.length < 3) {
    return;
  }
  button.disabled = true;
  try {
    await postJson(`/api/stock/supplier-orders/${encodeURIComponent(button.dataset.supplierOrder)}/decision`, { decision, reason });
    showToast(decision === "valider" ? "Commande fournisseur validée." : "Commande fournisseur refusée.");
  } catch (error) {
    showToast(error.message, "warn");
  }
  await refreshStock();
});

async function refreshStock() {
  try {
    const response = await fetch("/api/stock", { headers: await authHeaders() });
    if (!response.ok) {
      throw new Error("Impossible de charger le stock.");
    }
    renderStock(await response.json());
  } catch (error) {
    stockBody.innerHTML = card("Stock indisponible", escapeHtml(error.message), "warning");
  }
}

const STOCK_KINDS = Object.freeze({ entree: "Entrée", sortie: "Sortie", inventaire: "Inventaire" });
// « 8 panneaux » from 2 on, as the register writes it (stock-book.js).
const pluralUnit = (unit) => String(unit).split(" ").map((word) => (word.length <= 2 || !/^[\p{L}-]+$/u.test(word) || /[sxz]$/i.test(word) ? word : /(eau|au|eu)$/i.test(word) ? `${word}x` : `${word}s`)).join(" ");
const stockQuantity = (quantity, unit) => `${new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 3 }).format(quantity)} ${escapeHtml(Math.abs(quantity) >= 2 ? pluralUnit(unit) : unit)}`;
const stockDh = (amount) => `${new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount)} DH`;

function stockMovementLine(movement) {
  const what = movement.kind === "inventaire"
    ? `${stockQuantity(movement.counted, movement.unit)} comptés (écart ${movement.quantity > 0 ? "+" : ""}${stockQuantity(movement.quantity, movement.unit)})`
    : stockQuantity(Math.abs(movement.quantity), movement.unit);
  return [
    `<small>${formatIsoDay(movement.day)}</small> n° ${movement.number} ${STOCK_KINDS[movement.kind]} · ${escapeHtml(movement.name)} : ${what}`,
    movement.orderNumber ? ` · BC n° ${escapeHtml(movement.orderNumber)}` : "",
    movement.supplier ? ` · ${escapeHtml(movement.supplier)}` : "",
    movement.unitCost !== null ? ` · ${stockDh(movement.unitCost)} HT l'unité` : "",
    movement.note ? ` (${escapeHtml(movement.note)})` : "",
    movement.cancelled ? ` — annulée : ${escapeHtml(movement.cancelled.reason)}` : ""
  ].join("");
}

// One supplier order: its lines, what is awaited, its invoices.
function supplierOrderCard(order, canDecide) {
  const lines = order.lines.map((line) => `${stockQuantity(line.quantity, line.unit)} de ${escapeHtml(line.name)}${line.unitCost !== null ? ` à ${stockDh(line.unitCost)} HT` : " (prix non donné)"}${line.received > 0 ? ` — reçu ${stockQuantity(line.received, line.unit)}` : ""}`).join("<br>");
  const facts = [
    order.orderedHt !== null ? `Total ${stockDh(order.orderedHt)} HT` : "Total inconnu : une ligne n'a pas de prix",
    order.expectedDay ? `livraison annoncée le ${formatIsoDay(order.expectedDay)}` : "",
    order.orderNumber ? `pour le BC n° ${escapeHtml(order.orderNumber)}` : "",
    order.decided?.reason ? `motif : ${escapeHtml(order.decided.reason)}` : ""
  ].filter(Boolean).join(" · ");
  const invoices = order.invoices.map((invoice) => `<li>Facture n° ${escapeHtml(invoice.number)} du ${formatIsoDay(invoice.day)} : ${stockDh(invoice.amountTtc)} TTC${invoice.dueDay ? `, échéance le ${formatIsoDay(invoice.dueDay)}` : ""}</li>`).join("");
  return `
    <article class="rule-card">
      <p><strong>Commande fournisseur n° ${order.number}</strong> — ${escapeHtml(order.supplier)}, du ${formatIsoDay(order.day)} <span class="tag ${order.late || order.status === "a_valider" ? "warning" : ""}">${escapeHtml(order.late ? "en retard" : order.statusLabel)}</span></p>
      <p>${lines}</p>
      <p><small>${facts}</small></p>
      ${invoices ? `<ul>${invoices}</ul>` : ""}
      ${order.status === "a_valider" && canDecide ? `<div class="flex gap-2"><button type="button" data-supplier-order="${order.number}" data-supplier-order-decision="valider">${icon("check")}Valider</button><button type="button" class="secondary" data-supplier-order="${order.number}" data-supplier-order-decision="refuser">Refuser</button></div>` : ""}
    </article>
  `;
}

function supplierOrderSections(purchases, canDecide) {
  if (!purchases || purchases.orders.length === 0) {
    return [];
  }
  const sections = [];
  if (purchases.toValidate.length > 0) {
    sections.push(improvementSection("Commandes fournisseur à valider", canDecide ? "Préparées par Achats. Rien n'est commandé tant que vous n'avez pas validé." : "Préparées par Achats ; la direction les valide.", purchases.toValidate.map((order) => supplierOrderCard(order, canDecide)).join("")));
  }
  const running = purchases.orders.filter((order) => order.open && order.status !== "a_valider");
  if (running.length > 0) {
    sections.push(improvementSection("Commandes fournisseur en cours", "Validées, en attente de livraison. Une livraison se dit au Gérant ou à Achats : « reçu la commande fournisseur 3 ».", running.map((order) => supplierOrderCard(order, false)).join("")));
  }
  const closed = purchases.orders.filter((order) => !order.open).slice(0, 20);
  if (closed.length > 0) {
    sections.push(`
      <details class="panel improvement-history">
        <summary><strong>Commandes fournisseur terminées</strong><small>${closed.length} commande(s)</small></summary>
        <div class="flex flex-col gap-3">${closed.map((order) => supplierOrderCard(order, false)).join("")}</div>
      </details>
    `);
  }
  return sections;
}

function renderStock({ overview, purchases = null, canDecide = false }) {
  stockCount.textContent = String(overview.alerts.length + (purchases?.toValidate.length ?? 0));
  stockCount.hidden = overview.alerts.length + (purchases?.toValidate.length ?? 0) === 0;
  if (overview.items.length === 0) {
    stockStats.innerHTML = "";
    stockBody.innerHTML = `
      <div class="all-clear">
        <span class="badge">${icon("package")}</span>
        <h3>Aucune matière suivie</h3>
        <p>Dites au Gérant quelles matières vous gardez en stock, avec leur unité et, si vous voulez une alerte, le minimum : « on suit le MDF 18 mm, en panneaux, minimum 10, livré en 5 jours ». Puis donnez le stock réel : « on a compté 14 panneaux ».</p>
      </div>
    `;
    return;
  }
  const tiles = [
    ["Matières suivies", overview.items.length, "au registre"],
    ["À commander", overview.alerts.length, "au niveau ou sous le minimum"],
    ["Valeur du stock", overview.value !== null ? stockDh(overview.value) : "—", overview.unpriced > 0 ? `HT, sans ${overview.unpriced} matière(s) sans prix` : "HT, au coût moyen d'achat"],
    ["Mouvements", overview.recent.length, "ces 30 derniers jours"]
  ];
  stockStats.innerHTML = tiles.map(([label, value, hint], index) => `
    <div class="stat-tile ${index === 1 && value > 0 ? "is-alert" : ""}">${tileIcon(label)}<strong>${value}</strong><span>${escapeHtml(label)}</span><small>${escapeHtml(hint)}</small></div>
  `).join("");
  const table = (head, rows) => `<div class="answer-table"><table><thead><tr>${head.map((value) => `<th>${escapeHtml(value)}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`;
  const sections = supplierOrderSections(purchases, canDecide);
  if (overview.alerts.length > 0) {
    sections.push(improvementSection("À commander", "Au niveau ou sous le minimum que vous avez fixé. L'agent Achats prépare la commande fournisseur.", overview.alerts.map((item) => `
      <article class="rule-card">
        <p><strong>${escapeHtml(item.name)}</strong> — ${item.status === "rupture" ? `<span class="tag warning">rupture</span> ` : ""}${stockQuantity(item.onHand, item.unit)} en stock pour un minimum de ${stockQuantity(item.minimum, item.unit)}${item.supplier ? ` · ${escapeHtml(item.supplier)}` : ""}${item.arrivesBy ? ` · commandé aujourd'hui, arrive vers le ${formatIsoDay(item.arrivesBy)}` : " · délai du fournisseur non renseigné"}</p>
      </article>
    `).join("")));
  }
  sections.push(improvementSection("Matières", "Le stock est la somme des entrées, des sorties et des écarts d'inventaire. Le coût moyen est pondéré sur les entrées qui ont un prix.", table(
    ["Matière", "En stock", "Minimum", "Fournisseur", "Délai", "Coût moyen HT"],
    overview.items.map((item) => `<tr><td>${escapeHtml(item.name)}${item.status !== "ok" ? ` <span class="tag warning">${item.status === "rupture" ? "rupture" : "à commander"}</span>` : ""}</td><td class="num">${stockQuantity(item.onHand, item.unit)}</td><td class="num">${item.minimum !== null ? stockQuantity(item.minimum, item.unit) : "—"}</td><td>${escapeHtml(item.supplier || "—")}</td><td class="num">${item.leadTimeDays !== null ? `${item.leadTimeDays} j` : "—"}</td><td class="num">${item.averageCost !== null ? stockDh(item.averageCost) : "—"}</td></tr>`)
  )));
  if (overview.consumption.length > 0) {
    sections.push(improvementSection("Consommation par bon de commande", "Les sorties notées pour chaque BC.", table(
      ["BC", "Matières sorties"],
      overview.consumption.slice(0, 20).map((order) => `<tr><td>n° ${escapeHtml(order.orderNumber)}</td><td>${order.lines.map((line) => `${stockQuantity(line.quantity, line.unit)} de ${escapeHtml(line.name)}`).join(", ")}</td></tr>`)
    )));
  }
  if (overview.recent.length > 0) {
    sections.push(`
      <details class="panel improvement-history">
        <summary><strong>30 derniers jours</strong><small>${overview.recent.length} mouvement(s)</small></summary>
        <ul>${overview.recent.map((movement) => `<li class="${movement.cancelled ? "line-through text-muted" : ""}">${stockMovementLine(movement)}</li>`).join("")}</ul>
      </details>
    `);
  }
  stockBody.innerHTML = sections.join("");
}

// --- Équipe RH view ---------------------------------------------------------------
// The team's book: who works here, who is away today, leave balances (Code du
// travail), leave requests the direction decides on, and the month's payroll
// variables for the accountant, without any amount.
const hrStats = document.querySelector("#hr-stats");
const hrBody = document.querySelector("#hr-body");
const hrCount = document.querySelector("#hr-count");
document.querySelector("#refresh-hr").addEventListener("click", () => refreshHr());
hrBody.addEventListener("click", async (event) => {
  const button = event.target.closest?.("[data-leave-decision]");
  if (!button) {
    return;
  }
  button.disabled = true;
  try {
    await postJson(`/api/hr/leaves/${button.dataset.leave}/decision`, { decision: button.dataset.leaveDecision });
    showToast(button.dataset.leaveDecision === "approuve" ? "Congé approuvé." : "Congé refusé.");
  } catch (error) {
    showToast(error.message, "warn");
  }
  await refreshHr();
});

async function refreshHr() {
  try {
    const response = await fetch("/api/hr", { headers: await authHeaders() });
    if (!response.ok) {
      throw new Error("Impossible de charger l'équipe RH.");
    }
    renderHr(await response.json());
  } catch (error) {
    hrBody.innerHTML = card("Équipe RH indisponible", escapeHtml(error.message), "warning");
  }
}

function renderHr({ overview, payroll, canDecide }) {
  hrCount.textContent = String(overview.pendingLeaves.length);
  hrCount.hidden = overview.pendingLeaves.length === 0;
  if (overview.headcount === 0 && (overview.positions ?? []).length === 0) {
    hrStats.innerHTML = "";
    hrBody.innerHTML = `
      <div class="all-clear">
        <span class="badge">${icon("user-check")}</span>
        <h3>Aucun salarié enregistré</h3>
        <p>Dites au Gérant qui travaille dans l'entreprise, avec le poste et la date d'entrée : « Samir, menuisier, a commencé le 03/03/2025 ». Les congés payés sont ensuite calculés seuls.</p>
      </div>
    `;
    return;
  }
  const tiles = [
    ["Effectif", overview.headcount, "salariés en poste"],
    ["Absents aujourd'hui", overview.absentToday.length, "absence ou congé"],
    ["Congés à décider", overview.pendingLeaves.length, canDecide ? "par vous, ci-dessous" : "par la direction"],
    (overview.positions ?? []).length > 0 ? ["Postes ouverts", overview.positions.length, "au recrutement"] : ["Congés à venir", overview.upcomingLeaves.length, "dans les 30 jours"]
  ];
  hrStats.innerHTML = tiles.map(([label, value, hint], index) => `
    <div class="stat-tile ${index === 2 && value > 0 ? "is-alert" : ""}">${tileIcon(label)}<strong>${value}</strong><span>${escapeHtml(label)}</span><small>${escapeHtml(hint)}</small></div>
  `).join("");
  const table = (head, rows) => `<div class="answer-table"><table><thead><tr>${head.map((value) => `<th>${escapeHtml(value)}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`;
  const sections = [];
  if (overview.pendingLeaves.length > 0) {
    sections.push(improvementSection("Demandes de congé", "Elles restent demandées jusqu'à votre décision.", overview.pendingLeaves.map((leave) => `
      <article class="rule-card">
        <p><strong>${escapeHtml(leave.name)}</strong> — ${escapeHtml(leave.kind)}, du ${formatIsoDay(leave.from)} au ${formatIsoDay(leave.to)} (${leave.days} jour${leave.days > 1 ? "s" : ""} ouvrable${leave.days > 1 ? "s" : ""})${leave.note ? ` · ${escapeHtml(leave.note)}` : ""}</p>
        ${canDecide ? `<div class="flex gap-2"><button type="button" data-leave="${leave.number}" data-leave-decision="approuve">${icon("check")}Approuver</button><button type="button" class="secondary" data-leave="${leave.number}" data-leave-decision="refuse">${icon("x")}Refuser</button></div>` : ""}
      </article>
    `).join("")));
  }
  if ((overview.alerts ?? []).length > 0) {
    sections.push(improvementSection("À traiter", "Fins de contrat, fins d'essai, formations à renouveler : elles sont aussi dans Amélioration.", `<ul class="flex flex-col gap-1">${overview.alerts.map((alert) => `<li>${alert.severity === "haute" ? `<span class="tag warning">urgent</span> ` : ""}${escapeHtml(alert.text)}</li>`).join("")}</ul>`));
  }
  if (overview.absentToday.length > 0 || overview.upcomingLeaves.length > 0) {
    sections.push(improvementSection("Absences", "Aujourd'hui, puis les congés approuvés des 30 prochains jours.", `<ul class="flex flex-col gap-1">${[
      ...overview.absentToday.map((entry) => `<li><strong>${escapeHtml(entry.name)}</strong> : ${escapeHtml(entry.why)}</li>`),
      ...overview.upcomingLeaves.map((leave) => `<li>${escapeHtml(leave.name)} : ${escapeHtml(leave.kind)} du ${formatIsoDay(leave.from)} au ${formatIsoDay(leave.to)}</li>`)
    ].join("")}</ul>`));
  }
  sections.push(improvementSection("Salariés et congés payés", "1,5 jour ouvrable par mois de service, plus 1,5 jour par tranche de cinq ans d'ancienneté (art. 231 et 232).", table(
    ["Salarié", "Poste", "Entrée", "Acquis", "Pris", "Reste"],
    overview.employees.map((employee) => `<tr><td>${escapeHtml(employee.name)}</td><td>${escapeHtml(employee.role || "—")}</td><td>${formatIsoDay(employee.startDate)}</td><td class="num">${employee.leave.earned}</td><td class="num">${employee.leave.taken}</td><td class="num">${employee.leave.eligible ? employee.leave.remaining : `${employee.leave.remaining} <small>(dû après 6 mois)</small>`}</td></tr>`)
  )));
  if ((overview.contracts ?? []).length > 0) {
    sections.push(improvementSection("Contrats", "Le contrat en cours de chacun, et la fin de sa période d'essai (art. 14 du Code du travail). Le contrat signé fait foi.", table(
      ["Salarié", "Contrat", "Début", "Fin", "Fin d'essai"],
      overview.contracts.map((entry) => entry.number
        ? `<tr><td>${escapeHtml(entry.name)}</td><td>${escapeHtml(entry.label)} <small>n° ${entry.number}</small></td><td>${formatIsoDay(entry.start)}</td><td>${entry.end ? formatIsoDay(entry.end) : "—"}</td><td>${entry.trialEnd ? formatIsoDay(entry.trialEnd) : "—"}</td></tr>`
        : `<tr><td>${escapeHtml(entry.name)}</td><td colspan="4"><small>Aucun contrat noté : « ${escapeHtml(entry.name.split(" ")[0])} est en CDI depuis le … »</small></td></tr>`)
    )));
  }
  const positions = overview.positions ?? [];
  if (positions.length > 0) {
    sections.push(improvementSection("Recrutement", canDecide ? "Du candidat, seulement le nom, le numéro, la provenance et une note (loi 09-08). Ses données s'effacent 12 mois après la clôture du poste." : "Les postes ouverts. Les candidatures sont réservées à la direction.", positions.map((position) => `
      <article class="rule-card">
        <p><strong>Poste n° ${position.number} : ${escapeHtml(position.title)}</strong> <small>ouvert le ${formatIsoDay(position.openedOn)} · ${position.applications} candidature${position.applications > 1 ? "s" : ""}</small>${position.need ? `<br><small>${escapeHtml(position.need)}</small>` : ""}</p>
        ${position.candidates.length > 0 ? `<ul class="flex flex-col gap-1">${position.candidates.map((candidate) => `<li>n° ${candidate.number} <strong>${escapeHtml(candidate.name)}</strong> — ${escapeHtml(candidate.label)}${candidate.status === "entretien" && candidate.interview ? ` le ${formatIsoDay(candidate.interview)}` : ""}${candidate.source ? ` <small>via ${escapeHtml(candidate.source)}</small>` : ""}${candidate.note ? ` <small>· ${escapeHtml(candidate.note)}</small>` : ""}</li>`).join("")}</ul>` : ""}
      </article>
    `).join("")));
  }
  const trainings = overview.trainings ?? [];
  if (trainings.length > 0) {
    sections.push(improvementSection("Formations", "Planifiées, et réalisées ces deux derniers mois.", table(
      ["Formation", "Salariés", "Dates", "État", "Valable jusqu'au"],
      trainings.map((training) => `<tr><td>${escapeHtml(training.title)} <small>n° ${training.number}${training.provider ? ` · ${escapeHtml(training.provider)}` : ""}</small></td><td>${escapeHtml(training.names.join(", "))}</td><td>${training.from === training.to ? formatIsoDay(training.from) : `${formatIsoDay(training.from)} → ${formatIsoDay(training.to)}`}</td><td>${escapeHtml(training.label)}</td><td>${training.validUntil ? formatIsoDay(training.validUntil) : "—"}</td></tr>`)
    )));
  }
  if (payroll) {
    const month = new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${payroll.month}-01T00:00:00Z`));
    sections.push(improvementSection(`Variables de paie — ${month}`, `${payroll.workingDays} jours ouvrables. Sans montant : la paie, la CNSS et l'IR sont calculés par le comptable.`, table(
      ["Salarié", "Jours travaillés", "Abs. justifiées", "Abs. non justifiées", "Congés (j)", "Retards (h)", "Heures sup."],
      payroll.rows.map((row) => `<tr><td>${escapeHtml(row.name)}</td><td class="num">${row.daysWorked} / ${row.workingDays}</td><td class="num">${row.absencesJustified}</td><td class="num">${row.absencesUnjustified}</td><td class="num">${Object.values(row.leave).reduce((sum, days) => sum + days, 0)}</td><td class="num">${row.hoursLate}</td><td class="num">${row.overtimeHours}</td></tr>`)
    )));
  }
  if (overview.recent.length > 0) {
    sections.push(`
      <details class="panel improvement-history">
        <summary><strong>14 derniers jours</strong><small>${overview.recent.length} absence(s), retard(s) ou heures supplémentaires</small></summary>
        <ul>${overview.recent.map((entry) => `<li><small>${formatIsoDay(entry.day)}</small> n° ${entry.number} ${escapeHtml(entry.name)} : ${escapeHtml(entry.label)}${entry.hours ? ` ${entry.hours} h` : ""}${entry.kind === "absence" ? (entry.justified ? " justifiée" : " non justifiée") : ""}${entry.reason ? ` (${escapeHtml(entry.reason)})` : ""}</li>`).join("")}</ul>
      </details>
    `);
  }
  hrBody.innerHTML = sections.join("");
}

// --- Administratif view ---------------------------------------------------------------
// The register the Administratif keeps beside the documents: deadlines to
// meet, the company's contracts and their notice, the mail register with the
// letters prepared for the direction to read, and the suppliers.
const adminStats = document.querySelector("#admin-stats");
const adminBody = document.querySelector("#admin-body");
const adminCount = document.querySelector("#admin-count");
let adminLetterhead = [];
let adminMail = [];
document.querySelector("#refresh-admin").addEventListener("click", () => refreshAdmin());
adminBody.addEventListener("click", async (event) => {
  const copy = event.target.closest?.("[data-copy-letter]");
  if (copy) {
    const mail = adminMail.find((entry) => String(entry.number) === copy.dataset.copyLetter);
    try {
      await navigator.clipboard.writeText([...adminLetterhead, "", mail?.body ?? ""].join("\n"));
      showToast("Courrier copié, avec l'en-tête.");
    } catch {
      showToast("Copie impossible : sélectionnez le texte à la main.", "warn");
    }
    return;
  }
  const button = event.target.closest?.("[data-deadline-done], [data-mail-close]");
  if (!button) {
    return;
  }
  button.disabled = true;
  try {
    if (button.dataset.deadlineDone) {
      await postJson(`/api/admin/deadlines/${button.dataset.deadlineDone}/done`, {});
      showToast("Échéance faite.");
    } else {
      await postJson(`/api/admin/mail/${button.dataset.mailClose}/close`, {});
      showToast(button.dataset.way === "sortant" ? "Courrier noté envoyé." : "Courrier noté traité.");
    }
  } catch (error) {
    showToast(error.message, "warn");
  }
  await refreshAdmin();
});

// --- Clients and prospects (CRM) ------------------------------------------
const clientsStats = document.querySelector("#clients-stats");
const clientsBody = document.querySelector("#clients-body");
const clientsDetail = document.querySelector("#clients-detail");
const clientsSearch = document.querySelector("#clients-search");
const clientForm = document.querySelector("#client-form");
document.querySelector("#refresh-clients").addEventListener("click", () => refreshClients());
clientsSearch.addEventListener("submit", (event) => {
  event.preventDefault();
  refreshClients();
});
clientForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = clientForm.querySelector("button[type=submit]");
  button.disabled = true;
  try {
    const payload = await postJson("/api/clients", Object.fromEntries(new FormData(clientForm)));
    clientForm.reset();
    clientForm.closest("details").open = false;
    showToast(`Fiche ${payload.client.reference} ouverte.`);
    await refreshClients();
    await openClient(payload.client.reference);
  } catch (error) {
    showToast(error.message, "warn");
  } finally {
    button.disabled = false;
  }
});
clientsBody.addEventListener("click", (event) => {
  const row = event.target.closest?.("[data-client]");
  if (row) {
    openClient(row.dataset.client);
  }
});
clientsDetail.addEventListener("click", async (event) => {
  const button = event.target.closest?.("[data-client-personal-data]");
  if (!button) {
    return;
  }
  try {
    await downloadGeneratedDocument(`/api/clients/${encodeURIComponent(button.dataset.clientPersonalData)}/personal-data`, `donnees-personnelles-${button.dataset.clientPersonalData}.json`);
  } catch (error) {
    showToast(error.message, "warn");
  }
});
clientsDetail.addEventListener("submit", async (event) => {
  const form = event.target.closest("form[data-client-note], form[data-client-edit], form[data-client-consent]");
  if (!form) {
    return;
  }
  event.preventDefault();
  try {
    if (form.dataset.clientConsent) {
      await postJson(`/api/clients/${encodeURIComponent(form.dataset.clientConsent)}/consent`, Object.fromEntries(new FormData(form)));
      showToast("Noté sur la fiche.");
    } else if (form.dataset.clientNote) {
      await postJson(`/api/clients/${encodeURIComponent(form.dataset.clientNote)}/notes`, { note: new FormData(form).get("note") });
      showToast("Note gardée sur la fiche.");
    } else {
      const response = await fetch(`/api/clients/${encodeURIComponent(form.dataset.clientEdit)}`, { method: "PATCH", headers: { "content-type": "application/json", ...(await authHeaders()) }, body: JSON.stringify(Object.fromEntries(new FormData(form))) });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload.error ?? "La fiche n'a pas été modifiée.");
      }
      showToast("Fiche modifiée.");
    }
    await openClient(form.dataset.clientNote || form.dataset.clientEdit || form.dataset.clientConsent);
    await refreshClients();
  } catch (error) {
    showToast(error.message, "warn");
  }
});

// --- Paramètres de l'entreprise ---------------------------------------------
// The company's sheet: what the next documents print and the agents know.
// The direction changes it; the others read it.
const companyForm = document.querySelector("#company-form");
const companyMissing = document.querySelector("#company-missing");
const companyLogoImg = document.querySelector("#company-logo-img");
const companyLogoInput = document.querySelector("#company-logo-input");
const companyLogoRemove = document.querySelector("#company-logo-remove");
const companyColorPicker = document.querySelector("#company-color-picker");
const companyColor2Picker = document.querySelector("#company-color2-picker");
let companyLogoUrl = null;
const companySealUrls = {};
// The sheet as last shown, to send only what the direction changed.
let companyShown = null;

async function companyRequest(method, url, body) {
  const response = await fetch(url, {
    method,
    headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...(await authHeaders()) },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.error ?? "La fiche de l'entreprise n'a pas pu être enregistrée.");
  }
  return payload;
}

// What the company is told of the processing of its data (the cockpit's own
// configuration, /api/company/data-processing).
function renderDataProcessing(notice) {
  const list = (items) => `<ul>${items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>`;
  const ai = notice.ai;
  document.querySelector("#data-processing").innerHTML = [
    `<h3>Intelligence artificielle</h3>`,
    ai.active
      ? `<p>Les agents utilisent <b>${escapeHtml(ai.provider)}</b> (modèle ${escapeHtml(ai.model)}), avec ${escapeHtml(ai.key)}.</p>`
      : `<p>Aucune IA n'est branchée sur ce cockpit : rien n'est envoyé à un modèle.</p>`,
    `<p><b>Ce qui lui est envoyé</b></p>`, list(ai.sent),
    `<p><b>Ce qui ne lui est jamais envoyé</b></p>`, list(ai.notSent),
    `<p>${escapeHtml(ai.storage.charAt(0).toUpperCase() + ai.storage.slice(1))}. ${escapeHtml(ai.providerLogs)}</p>`,
    `<p>${escapeHtml(ai.decisions)}</p>`,
    `<h3>Prestataires</h3>`,
    list(notice.providers.map((provider) => `${provider.name} — ${provider.role}${provider.active ? "" : " (non branché sur ce cockpit)"}`)),
    `<h3>Durées de conservation</h3>`,
    list([notice.retention.conversations, notice.retention.kept, notice.retention.backups])
  ].join("");
}

async function refreshCompany() {
  try {
    renderCompany(await companyRequest("GET", "/api/company/profile"));
  } catch (error) {
    companyMissing.innerHTML = card("Fiche indisponible", escapeHtml(error.message), "warning");
  }
  await refreshDataProcessing();
}

async function refreshDataProcessing() {
  try {
    renderDataProcessing(await companyRequest("GET", "/api/company/data-processing"));
  } catch (error) {
    document.querySelector("#data-processing").innerHTML = card("Information indisponible", escapeHtml(error.message), "warning");
  }
  refreshBrandKit();
  refreshPrivacy();
  refreshAudit();
}

// --- Données personnelles (loi 09-08, /api/privacy) ----------------------------
const privacyPanel = document.querySelector("#privacy-panel");
async function refreshPrivacy() {
  try {
    renderPrivacy(await companyRequest("GET", "/api/privacy"));
  } catch (error) {
    privacyPanel.innerHTML = card("Registre indisponible", escapeHtml(error.message), "warning");
  }
}

function renderPrivacy({ register, mention, kinds, requests, canDecide }) {
  const list = (items) => `<ul>${items.map((item) => `<li>${item}</li>`).join("")}</ul>`;
  const processing = (entry) => `
    <details class="mail-send"><summary><strong>${escapeHtml(entry.name)}</strong>${entry.active ? "" : ` <span class="tag">non branché sur ce cockpit</span>`}</summary>
      <p><b>Pourquoi :</b> ${escapeHtml(entry.purpose)}</p>
      <p><b>Qui :</b> ${escapeHtml(entry.people)}</p>
      <p><b>Quelles données :</b> ${escapeHtml(entry.data.join(", "))}</p>
      <p><b>Qui les reçoit :</b> ${escapeHtml(entry.recipients.join(" ; "))}</p>
      <p><b>Combien de temps :</b> ${escapeHtml(entry.retention)}</p>
    </details>`;
  const requestCard = (request) => `
    <article class="rule-card">
      <p><strong>Demande n° ${request.number}</strong> — ${escapeHtml(request.person)}${request.contact ? ` (${escapeHtml(request.contact)})` : ""} <span class="tag ${request.status === "ouverte" ? "warning" : ""}">${escapeHtml(request.statusLabel)}</span></p>
      <p>${escapeHtml(request.kindLabel)} · reçue le ${formatIsoDay(request.receivedDay)}${request.channel ? ` par ${escapeHtml(request.channel)}` : ""}${request.client ? ` · fiche ${escapeHtml(request.client)}` : ""}${request.daysOpen !== null ? ` · en attente depuis ${request.daysOpen} jour(s)` : ""}</p>
      ${request.detail ? `<p>${escapeHtml(request.detail)}</p>` : ""}
      ${request.closed ? `<p><small>Close le ${formatIsoDay(request.closed.day)} par ${escapeHtml(request.closed.by)} : ${escapeHtml(request.closed.outcome)}</small></p>` : `<div class="flex gap-2"><button type="button" data-privacy-close="${request.number}">${icon("check")}Marquer traitée</button><button type="button" class="secondary" data-privacy-close="${request.number}" data-privacy-refuse="1">Refuser</button></div>`}
    </article>`;
  privacyPanel.innerHTML = [
    `<h3>Responsable du traitement</h3>`,
    `<p>${escapeHtml([register.controller.name, register.controller.address, register.controller.contact].filter(Boolean).join(" · "))}</p>`,
    register.missing.length > 0 ? card("À compléter", list(register.missing.map(escapeHtml)), "warning") : "",
    `<h3>Mention imprimée et envoyée aux personnes</h3><p>${escapeHtml(mention)}</p>`,
    `<h3>Registre des traitements</h3>`,
    register.processings.map(processing).join(""),
    `<h3>Mesures de sécurité</h3>`, list(register.security.map(escapeHtml)),
    `<p class="muted">${escapeHtml(register.limits)}</p>`,
    canDecide ? `<h3>Demandes des personnes</h3>
      <p class="muted">Inscrivez chaque demande dès qu'elle arrive. Lire ses données : bouton « Extraire ses données » de sa fiche client. Effacer : retirer sa fiche. Refuser la prospection : le noter sur sa fiche.</p>
      ${requests.length > 0 ? requests.map(requestCard).join("") : `<p class="muted">Aucune demande inscrite.</p>`}
      <form id="privacy-request-form" class="register-form">
        <label>Qui demande<input name="person" required maxlength="160"></label>
        <label>Comment la joindre<input name="contact" maxlength="160" placeholder="téléphone ou e-mail"></label>
        <label>Demande<select name="kind">${Object.entries(kinds).map(([id, label]) => `<option value="${id}">${escapeHtml(label)}</option>`).join("")}</select></label>
        <label>Reçue par<input name="channel" maxlength="80" placeholder="WhatsApp, e-mail, courrier…"></label>
        <label>Fiche client<input name="client" maxlength="20" placeholder="C-012, si elle en a une"></label>
        <label>Ce qu'elle demande<input name="detail" maxlength="600"></label>
        <button type="submit" class="secondary">Inscrire la demande</button>
      </form>` : `<p class="muted">Les demandes des personnes sont suivies par la direction.</p>`
  ].join("");
}

privacyPanel.addEventListener("submit", async (event) => {
  const form = event.target.closest("#privacy-request-form");
  if (!form) {
    return;
  }
  event.preventDefault();
  try {
    await postJson("/api/privacy/requests", Object.fromEntries(new FormData(form)));
    showToast("Demande inscrite au registre.");
  } catch (error) {
    showToast(error.message, "warn");
  }
  await refreshPrivacy();
});
privacyPanel.addEventListener("click", async (event) => {
  const button = event.target.closest?.("[data-privacy-close]");
  if (!button) {
    return;
  }
  const refused = button.dataset.privacyRefuse === "1";
  const outcome = (globalThis.prompt?.(refused ? "Pourquoi cette demande est-elle refusée ?" : "Qu'avez-vous fait pour cette personne ? (données remises le…, fiche corrigée, fiche retirée…)") ?? "").trim();
  if (outcome.length < 3) {
    return;
  }
  try {
    await postJson(`/api/privacy/requests/${encodeURIComponent(button.dataset.privacyClose)}/close`, { outcome, refused });
    showToast(refused ? "Demande refusée, avec son motif." : "Demande close.");
  } catch (error) {
    showToast(error.message, "warn");
  }
  await refreshPrivacy();
});

// --- Journal des actions (/api/audit), for the direction ------------------------
const auditSection = document.querySelector("#audit-section");
const auditPanel = document.querySelector("#audit-panel");
const auditFilter = document.querySelector("#audit-filter");
auditFilter.addEventListener("submit", (event) => {
  event.preventDefault();
  refreshAudit();
});

// The same filters, taken out as a CSV file (one line per action, each with
// its fingerprint chained to the one before).
document.querySelector("#audit-export").addEventListener("click", async () => {
  try {
    const response = await fetch(`/api/audit/export?${auditQueryOf()}`, { headers: await authHeaders() });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error(payload.error ?? "Le journal n'a pas pu être exporté.");
    }
    const name = /filename="([^"]+)"/.exec(response.headers.get("content-disposition") ?? "")?.[1] ?? "journal.csv";
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    showToast("Journal exporté : l'export est lui-même inscrit au journal.");
    await refreshAudit();
  } catch (error) {
    showToast(error.message, "warn");
  }
});

function auditQueryOf() {
  const filter = new FormData(auditFilter);
  const query = new URLSearchParams();
  for (const name of ["type", "from", "to"]) {
    if (filter.get(name)) {
      query.set(name, filter.get(name));
    }
  }
  if (filter.get("all")) {
    query.set("all", "1");
  }
  return query;
}

// A message's line in the journal: what was asked, prepared, sent, by whose
// leave and with what result, in words.
const AUDIT_RESULTS = Object.freeze({ envoye: "envoyé", ouvert: "ouvert dans WhatsApp du téléphone", echec: "non parti", incertain: "incertain, peut-être parti", refuse: "refusé", emis: "émis", version_remplacee: "émis à la place de la version d'avant", remplace: "remplacé par une version modifiée" });
function auditMessageDetail(metadata) {
  const parts = [
    metadata.recipient || metadata.phone ? `Pour ${[metadata.recipient, metadata.phone ? `+${metadata.phone}` : ""].filter(Boolean).join(" ")}` : "",
    metadata.instruction ? `${metadata.voice ? "Vocal validé" : "Instruction"} : « ${metadata.instruction.replace(/^\(Message vocal\)\s*/, "")} »` : "",
    metadata.heard ? `Transcription validée : « ${metadata.heard} »` : "",
    metadata.misheard ? `Compris au départ : « ${metadata.misheard} »` : "",
    metadata.amount ? `Montant : ${metadata.amount}` : "",
    metadata.edited && metadata.prepared ? `Préparé : « ${metadata.prepared} »` : "",
    metadata.sent ? `${metadata.edited ? "Envoyé après modification" : "Message"} : « ${metadata.sent} »` : "",
    !metadata.sent && metadata.prepared ? `Préparé : « ${metadata.prepared} »` : "",
    metadata.permission ? `Autorisation : ${metadata.permission}` : "",
    metadata.validator ? `Validé par ${metadata.validator}` : "",
    metadata.result ? `Résultat : ${AUDIT_RESULTS[metadata.result] ?? metadata.result}` : "",
    metadata.error ? `Erreur : ${metadata.error}` : "",
    metadata.reason ? `Motif : ${metadata.reason}` : ""
  ];
  return parts.filter(Boolean).join(" · ");
}
const AUDIT_MESSAGE_TYPES = new Set(["message_sent", "message_send_failed", "message_refused", "voice_instruction_confirmed", "voice_instruction_corrected", "document_issued"]);

async function refreshAudit() {
  const response = await fetch(`/api/audit?${auditQueryOf()}`, { headers: await authHeaders() }).catch(() => null);
  // Whoever is not the direction has no journal to read: the panel stays hidden.
  if (!response || response.status === 403) {
    auditSection.hidden = true;
    return;
  }
  auditSection.hidden = false;
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload) {
    auditPanel.innerHTML = card("Journal indisponible", escapeHtml(payload?.error ?? "Le journal n'a pas pu être lu."), "warning");
    return;
  }
  const select = auditFilter.elements.type;
  if (select.options.length === 1) {
    select.insertAdjacentHTML("beforeend", payload.types.map((type) => `<option value="${escapeHtml(type.id)}">${escapeHtml(type.label)}</option>`).join(""));
  }
  const when = (iso) => `${iso.slice(0, 10).split("-").reverse().join("/")} ${iso.slice(11, 16)} UTC`;
  const details = (metadata) => Object.entries(metadata).filter(([, value]) => ["string", "number", "boolean"].includes(typeof value)).map(([key, value]) => `${key} : ${value}`).join(" · ");
  auditPanel.innerHTML = payload.events.length === 0
    ? `<p class="muted">Aucune action pour ce filtre.</p>`
    : `<div class="answer-table"><table><thead><tr><th>Quand</th><th>Action</th><th>Qui</th><th>Sur quoi</th><th>Détail</th></tr></thead><tbody>${payload.events.map((event) => `<tr><td>${escapeHtml(when(event.at))}</td><td>${escapeHtml(event.label)}</td><td>${escapeHtml(event.actor ?? event.agent ?? "—")}</td><td>${escapeHtml(event.resource ?? "—")}</td><td>${escapeHtml(AUDIT_MESSAGE_TYPES.has(event.type) ? auditMessageDetail(event.metadata) : details(event.metadata))}</td></tr>`).join("")}</tbody></table></div>
      <p class="muted">${payload.events.length} action(s) affichée(s) sur ${payload.total}. « Exporter » donne ces actions en fichier, avec les mêmes filtres ; l'export des données de l'entreprise contient le journal entier.</p>`;
}

// --- Kit de marque (company/brand-kit.js) --------------------------------------
// What the marketing agent and the CM follow; the direction sets it.
const brandKitForm = document.querySelector("#brand-kit-form");

async function refreshBrandKit() {
  try {
    renderBrandKit(await companyRequest("GET", "/api/company/brand-kit"));
  } catch {
    document.querySelector("#brand-kit-updated").textContent = "Kit de marque indisponible.";
  }
}

function renderBrandKit(data) {
  const { kit } = data;
  if (!brandKitForm.contains(document.activeElement)) {
    brandKitForm.elements.tone.value = kit.tone;
    brandKitForm.elements.avoid.value = kit.avoid;
    brandKitForm.elements.mentions.value = kit.mentions;
    brandKitForm.elements.hashtags.value = kit.hashtags.join(" ");
    brandKitForm.elements.extraColors.value = kit.extraColors.join(" ");
    brandKitForm.elements.images.value = kit.images.map((image) => (image.label ? `${image.url} | ${image.label}` : image.url)).join("\n");
    brandKitForm.elements.onlyAuthorizedImages.checked = kit.onlyAuthorizedImages;
    const formats = document.querySelector("#brand-kit-formats");
    formats.replaceChildren(...Object.entries(data.formats).map(([id, label]) => {
      const option = document.createElement("label");
      option.className = "company-check";
      const box = document.createElement("input");
      box.type = "checkbox";
      box.name = "formats";
      box.value = id;
      box.checked = kit.formats.includes(id);
      option.append(box, ` ${label}`);
      return option;
    }));
  }
  document.querySelector("#brand-kit-palette").textContent = `Depuis la fiche : ${kit.logo}, police ${kit.fontFamily}, couleurs ${kit.palette.join(", ") || "—"}.`;
  document.querySelector("#brand-kit-updated").textContent = kit.updatedAt
    ? `Modifié le ${formatIsoDay(kit.updatedAt.slice(0, 10))} à ${kit.updatedAt.slice(11, 16)}${kit.updatedBy ? ` par ${kit.updatedBy}` : ""}.`
    : "Kit jamais rempli : les agents gardent un ton professionnel et chaleureux.";
  for (const element of brandKitForm.elements) {
    element.disabled = !data.canDecide;
  }
  document.querySelector("#brand-kit-save").hidden = !data.canDecide;
}

brandKitForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = brandKitForm.elements;
  const body = {
    tone: form.tone.value,
    avoid: form.avoid.value,
    mentions: form.mentions.value,
    hashtags: form.hashtags.value.split(/[\s,]+/).filter(Boolean),
    extraColors: form.extraColors.value.split(/[\s,]+/).filter(Boolean),
    formats: [...brandKitForm.querySelectorAll('input[name="formats"]:checked')].map((box) => box.value),
    images: form.images.value.split("\n").map((row) => row.trim()).filter(Boolean).map((row) => {
      const [url, ...label] = row.split("|");
      return { url: url.trim(), label: label.join("|").trim() };
    }),
    onlyAuthorizedImages: form.onlyAuthorizedImages.checked
  };
  try {
    document.activeElement?.blur?.();
    renderBrandKit(await companyRequest("PUT", "/api/company/brand-kit", body));
    showToast("Kit de marque enregistré : le Marketing et le Community Manager le suivent dès maintenant.");
  } catch (error) {
    showToast(error.message, "warn");
  }
});

// --- Démarrage de l'entreprise (company/onboarding.js) -------------------------
// The steps of the company's start and its questionnaire, saved as they are
// answered; a banner on the briefing until the direction validates it.
const onboardingPanel = document.querySelector("#onboarding-panel");
const onboardingForm = document.querySelector("#onboarding-form");
const onboardingBanner = document.querySelector("#onboarding-banner");
const onboardingComplete = document.querySelector("#onboarding-complete");
let onboardingData = null;

async function refreshOnboarding() {
  try {
    renderOnboarding(await companyRequest("GET", "/api/company/onboarding"));
  } catch {
    // A role without the settings does not see the start.
    onboardingPanel.hidden = true;
    onboardingBanner.hidden = true;
  }
}

function onboardingField(section, question, value, canDecide) {
  const key = `${section.id}.${question.id}`;
  const na = value === "na";
  const disabled = !canDecide || na ? " disabled" : "";
  const name = `name="${escapeHtml(key)}"`;
  let input;
  if (question.kind === "textarea") {
    input = `<textarea ${name} rows="3" maxlength="600"${disabled}>${na ? "" : escapeHtml(value ?? "")}</textarea>`;
  } else if (question.kind === "choice") {
    input = `<select ${name}${disabled}><option value="">—</option>${Object.entries(question.choices).map(([id, label]) => `<option value="${escapeHtml(id)}"${value === id ? " selected" : ""}>${escapeHtml(label)}</option>`).join("")}</select>`;
  } else if (question.kind === "multi") {
    const chosen = Array.isArray(value) ? value : [];
    input = `<span class="onboarding-choices">${Object.entries(question.choices).map(([id, label]) => `<label class="company-check"><input type="checkbox" ${name} value="${escapeHtml(id)}"${chosen.includes(id) ? " checked" : ""}${disabled}>${escapeHtml(label)}</label>`).join("")}</span>`;
  } else {
    input = `<input ${name} maxlength="600" value="${na ? "" : escapeHtml(value ?? "")}"${disabled}>`;
  }
  const wide = question.kind === "textarea" || question.kind === "multi" ? " wide" : "";
  return `<div class="onboarding-question${wide}" data-key="${escapeHtml(key)}" data-kind="${question.kind}">
    <span class="onboarding-label">${escapeHtml(question.label)}${question.required ? ' <span class="muted">(obligatoire)</span>' : ""}${question.help ? ` <small>${escapeHtml(question.help)}</small>` : ""}</span>
    ${input}
    <label class="company-check onboarding-na"><input type="checkbox" data-na="${escapeHtml(key)}"${na ? " checked" : ""}${canDecide ? "" : " disabled"}>Non applicable</label>
  </div>`;
}

function renderOnboarding(data) {
  onboardingData = data;
  const { progress, canDecide } = data;
  onboardingPanel.hidden = false;
  document.querySelector("#onboarding-summary").textContent = progress.completedAt
    ? `Démarrage validé le ${new Date(progress.completedAt).toLocaleDateString("fr-FR")}. Les réponses restent modifiables ici. Secteur : ${progress.sectorLabel}.`
    : `${progress.done} étape${progress.done > 1 ? "s" : ""} sur ${progress.total} — secteur : ${progress.sectorLabel}. Chaque réponse est enregistrée tout de suite : vous pouvez vous arrêter et reprendre plus tard. Une question peut être « non applicable ». Rien n'est rempli à votre place.`;
  document.querySelector("#onboarding-steps").innerHTML = progress.steps.map((step) => `<li class="${step.done ? "done" : ""}">
    <span class="onboarding-mark" aria-hidden="true">${step.done ? "✓" : "○"}</span>
    <span><span><strong>${escapeHtml(step.label)}</strong>${step.required ? "" : ' <span class="muted">(facultatif)</span>'}</span><small class="muted">${escapeHtml(step.help)}</small></span>
    ${step.manual && canDecide ? `<label class="company-check"><input type="checkbox" data-step="${escapeHtml(step.id)}"${step.done ? " checked" : ""}>Fait</label>` : ""}
  </li>`).join("");
  const missing = [
    ...progress.unanswered.map((entry) => `${entry.section} : ${entry.question}`),
    ...progress.sheetMissing.map((entry) => `Fiche : ${entry}`)
  ];
  document.querySelector("#onboarding-unanswered").innerHTML = missing.length > 0 && !progress.completedAt
    ? card("Encore à renseigner", `<b>${missing.map(escapeHtml).join(" ; ")}</b>. La fiche se complète plus bas sur cette page.`, "warning")
    : "";
  if (!onboardingPanel.contains(document.activeElement)) {
    onboardingForm.innerHTML = data.sections.map((section) => `<fieldset>
      <legend>${escapeHtml(section.label)} <small>${escapeHtml(section.usage)}</small></legend>
      ${section.questions.map((question) => onboardingField(section, question, data.answers[`${section.id}.${question.id}`], canDecide)).join("")}
    </fieldset>`).join("") + (canDecide ? '<button type="submit">Enregistrer les réponses</button>' : "");
  }
  onboardingComplete.hidden = !canDecide || Boolean(progress.completedAt);
  onboardingComplete.disabled = !progress.canComplete;
  document.querySelector("#onboarding-complete-note").textContent = progress.completedAt || !canDecide ? ""
    : progress.canComplete ? "Les étapes facultatives peuvent suivre après l'ouverture." : "Possible une fois le questionnaire, la fiche et les règles commerciales faits.";
  // The conversation with Le Gérant takes the banner's place while it is open;
  // put off (« Plus tard »), the banner comes back with a way to resume it.
  const invited = !progress.completedAt && !progress.established && canDecide;
  const conversing = invited && Boolean(data.welcome) && !welcomeState.later;
  onboardingBanner.hidden = !invited || conversing;
  onboardingBanner.innerHTML = onboardingBanner.hidden ? "" : `<article class="approval-card"><h3>Démarrage de l'entreprise : ${progress.done} étape${progress.done > 1 ? "s" : ""} sur ${progress.total}</h3><p>L'espace peut déjà être exploré ; l'émission des documents attend une fiche complète.</p><div class="approval-meta">${data.welcome ? '<button type="button" id="welcome-resume">Reprendre avec Le Gérant</button>' : ""}<button type="button" class="secondary" id="onboarding-continue">Continuer le démarrage</button></div></article>`;
  renderWelcome(data);
}

function onboardingAnswers() {
  const answers = {};
  for (const block of onboardingForm.querySelectorAll(".onboarding-question")) {
    const key = block.dataset.key;
    if (block.querySelector("[data-na]").checked) {
      answers[key] = "na";
    } else if (block.dataset.kind === "multi") {
      answers[key] = [...block.querySelectorAll(`input[name="${CSS.escape(key)}"]:checked`)].map((input) => input.value);
    } else {
      answers[key] = block.querySelector(`[name="${CSS.escape(key)}"]`).value;
    }
  }
  return answers;
}

async function sendOnboarding(method, url, body, done) {
  try {
    document.activeElement?.blur?.();
    renderOnboarding(await companyRequest(method, url, body));
    if (done) {
      showToast(done);
    }
  } catch (error) {
    showToast(error.message, "warn");
  }
}

onboardingForm.addEventListener("change", (event) => {
  const na = event.target.closest("[data-na]");
  if (na) {
    event.target.closest(".onboarding-question").querySelectorAll("[name]").forEach((input) => {
      input.disabled = na.checked;
    });
  }
});
onboardingForm.addEventListener("submit", (event) => {
  event.preventDefault();
  sendOnboarding("PUT", "/api/company/onboarding", { answers: onboardingAnswers() }, "Réponses enregistrées.");
});
document.querySelector("#onboarding-steps").addEventListener("change", (event) => {
  const step = event.target.closest("[data-step]");
  if (step) {
    sendOnboarding("PUT", `/api/company/onboarding/steps/${encodeURIComponent(step.dataset.step)}`, { done: step.checked });
  }
});
onboardingComplete.addEventListener("click", () => {
  sendOnboarding("POST", "/api/company/onboarding/complete", {}, "Démarrage validé : le tableau de bord est ouvert.");
});
onboardingBanner.addEventListener("click", (event) => {
  if (event.target.closest("#onboarding-continue")) {
    showView("company");
    document.querySelector("#onboarding-panel").scrollIntoView({ block: "start" });
  }
  if (event.target.closest("#welcome-resume")) {
    welcomePutOff(false);
  }
});

// --- L'accueil par Le Gérant (company/onboarding.js, welcomeConversation) ------
// The questionnaire of the start as a conversation on the briefing: Le Gérant
// asks one question at a time and each answer is saved at once by the
// questionnaire's own route, so the form of Entreprise → Démarrage holds the
// same answers. A question may be passed (remembered on this device only) or
// « non applicable ». Before the two questions of the team he says which agents
// he recommends; what he proposes is shown ticked and saved only once the
// direction validates it. Shown to the direction until it validates its start.
// Which question comes and how an answer reads is welcome.js; this draws it.
const welcomePanel = document.querySelector("#welcome");
const welcomeThread = document.querySelector("#welcome-thread");
const welcomeForm = document.querySelector("#welcome-form");
const WELCOME_PASSED_KEY = "gerantAccueilPassees";
const WELCOME_LATER_KEY = "gerantAccueilPlusTard";
const WELCOME_FACE_KEY = "gerantAccueilVisage";

function welcomeStored(key) {
  try {
    return globalThis.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function welcomeStore(key, value) {
  try {
    if (value === null) {
      globalThis.localStorage?.removeItem(key);
    } else {
      globalThis.localStorage?.setItem(key, value);
    }
  } catch {
    // Without storage, a passed question is asked again at the next visit.
  }
}

const welcomeState = {
  // The question on screen (« end » once none is left) and the keys handled in
  // this visit, in their order, for « Question précédente ».
  asked: null,
  trail: [],
  passed: new Set(),
  // A question taken back: asked again though it has its answer.
  again: null,
  later: welcomeStored(WELCOME_LATER_KEY) === "1",
  recap: null,
  // The first bubble of his last turn, brought back into view when the
  // conversation is unfolded.
  turn: null,
  busy: false,
  // Whether the person has acted here: the next field takes the focus then,
  // never when the page opens.
  touched: false
};
try {
  const passed = JSON.parse(welcomeStored(WELCOME_PASSED_KEY) ?? "[]");
  welcomeState.passed = new Set(Array.isArray(passed) ? passed.filter((key) => typeof key === "string") : []);
} catch {
  welcomeState.passed = new Set();
}

const welcomeKeepPassed = () => welcomeStore(WELCOME_PASSED_KEY, welcomeState.passed.size > 0 ? JSON.stringify([...welcomeState.passed]) : null);

function welcomeSay(from, html, tone = "") {
  const bubble = document.createElement("div");
  bubble.className = `bubble ${from === "vous" ? "user" : "agent"}`;
  bubble.innerHTML = `${from === "vous" ? "" : avatar("director")}<div class="bubble-body"><div class="bubble-text answer-text ${tone}">${html}</div></div>`;
  welcomeThread.append(bubble);
  return bubble;
}

// Brings what was just said into view: the end of the thread, unless the turn
// is taller than the thread — then its first words, to be read from the top.
function welcomeReveal(first = null) {
  const end = welcomeThread.scrollHeight - welcomeThread.clientHeight;
  welcomeThread.scrollTop = Math.max(0, Math.min(first ? first.offsetTop - 14 : end, end));
}

// The team he recommends, said before the questions of the team.
function welcomeTeamHtml(recommendation) {
  const { basis, agents = [], own = [] } = recommendation ?? {};
  if (agents.length === 0) {
    return "<p>Passons à votre équipe d'agents.</p>";
  }
  const quoted = (list) => list.map((entry) => `« ${escapeHtml(entry)} »`).join(", ");
  const lead = basis === "difficulties"
    ? "D'après ce que vous m'avez dit, voici les agents que je vous recommande de mettre au travail en premier :"
    : "Vous ne m'avez pas dit ce qui vous pèse le plus : je vous propose de commencer avec les agents que votre équipe compte déjà :";
  const rows = agents.map((agent) => `<li>${avatar(agent.specialist)}<span><strong>${escapeHtml(agent.label)}</strong> ${escapeHtml(agent.takes)}.${agent.reasons.length > 0 ? `<small>Pour : ${quoted(agent.reasons)}</small>` : ""}${agent.status === "available" ? "<small>Pas encore actif dans votre équipe : il s'active dans la vue Équipe IA.</small>" : ""}</span></li>`).join("");
  const kept = own.length > 0
    ? `<p>Je garde avec moi : ${quoted(own)}. Demandez-moi le point quand vous voulez : je fais travailler l'équipe et je vous rends l'essentiel.</p>`
    : "";
  return `<p>${lead}</p><ul class="welcome-team">${rows}</ul>${kept}<p class="welcome-help">Les autres agents de votre équipe restent à votre disposition.</p>`;
}

// The field of one question, and what may be done with it.
function welcomeControls(data, entry) {
  const { question, key } = entry;
  const value = data.answers[key];
  const proposal = proposalFor(data, key);
  const chosen = Array.isArray(value) ? value : proposal ?? [];
  const label = escapeHtml(question.label);
  let field;
  if (question.kind === "choice") {
    field = `<div class="welcome-choices" role="group" tabindex="-1" aria-label="${label}">${Object.entries(question.choices).map(([id, text]) => `<button type="button" class="welcome-choice" data-welcome-choice="${escapeHtml(id)}"${value === id ? ' aria-pressed="true"' : ""}>${escapeHtml(text)}</button>`).join("")}</div>`;
  } else if (question.kind === "multi") {
    field = `<div class="welcome-choices" role="group" tabindex="-1" aria-label="${label}">${Object.entries(question.choices).map(([id, text]) => `<button type="button" class="welcome-choice" data-welcome-toggle="${escapeHtml(id)}" aria-pressed="${chosen.includes(id)}">${escapeHtml(text)}</button>`).join("")}</div>`;
  } else {
    const written = typeof value === "string" && value !== "na" ? value : "";
    field = `<div class="welcome-field">${question.kind === "textarea"
      ? `<textarea id="welcome-input" rows="3" maxlength="600" placeholder="Votre réponse" aria-label="${label}">${escapeHtml(written)}</textarea>`
      : `<input id="welcome-input" maxlength="600" autocomplete="off" placeholder="Votre réponse" aria-label="${label}" value="${escapeHtml(written)}">`}</div>`;
  }
  const note = proposal
    ? "Les choix cochés sont ma proposition : rien n'est enregistré avant votre validation."
    : question.kind === "multi" ? "Plusieurs réponses possibles." : "";
  // The shortcut is said where there is a keyboard.
  const hint = question.kind === "textarea" ? '<p class="welcome-note max-lg:hidden"><kbd>Ctrl</kbd> + <kbd>Entrée</kbd> pour répondre</p>' : "";
  const kept = welcomeState.again === key && welcomeAnswered(value);
  welcomeForm.innerHTML = `${field}
    ${note ? `<p class="welcome-note">${note}</p>` : hint}
    <div class="welcome-actions">
      <span>${welcomeState.trail.length > 0 ? '<button type="button" class="link-button" data-welcome="back">Question précédente</button>' : ""}<button type="button" class="link-button" data-welcome="na">Non applicable</button></span>
      <span><button type="button" class="secondary" data-welcome="pass">${kept ? "Garder ma réponse" : "Passer"}</button>${question.kind === "choice" ? "" : `<button type="submit" class="primary">${question.kind === "multi" ? "Valider" : "Répondre"}</button>`}</span>
    </div>`;
  // The next field takes the focus once the person is answering, with a
  // keyboard at hand: on a phone the question is read before the keys come up.
  // Choices take it as a group, so that a key pressed twice picks none of them.
  if (welcomeState.touched && !welcomePanel.hidden && globalThis.matchMedia?.("(hover: hover) and (pointer: fine)").matches) {
    welcomeForm.querySelector("#welcome-input, .welcome-choices")?.focus({ preventScroll: true });
  }
}

// What Le Gérant says to bring one question, then its field.
function welcomeAsk(data, entry) {
  const { question, key, section } = entry;
  const lines = [];
  if (key === "agents.souhaites") {
    welcomeSay("gerant", welcomeTeamHtml(data.welcome?.recommendation));
  } else if (entry.opens && section.intro) {
    lines.push(`<p>${escapeHtml(section.intro)}</p>`);
  }
  if (key === "agents.accord" && !welcomeAnswered(data.answers[key])) {
    lines.push("<p>Au démarrage, je vous recommande de tout garder sous votre accord ; vous pourrez changer cette réponse plus tard.</p>");
  }
  lines.push(`<p class="welcome-ask">${escapeHtml(question.ask || question.label)}</p>`);
  const help = [question.help, question.required ? "Nécessaire pour valider votre démarrage." : ""].filter(Boolean).join(" ");
  if (help) {
    lines.push(`<p class="welcome-help">${escapeHtml(help)}</p>`);
  }
  welcomeSay("gerant", lines.join(""));
  welcomeControls(data, entry);
}

// Once every question is answered or passed: what was retained, where the
// start stands, and what is left to do before validating it.
function welcomeRecapHtml(data, open) {
  const { progress, answers } = data;
  const questions = new Map(conversationQuestions(data).map((entry) => [entry.key, entry.question]));
  const said = (key) => (questions.has(key) && welcomeAnswered(answers[key]) ? escapeHtml(answerText(questions.get(key), answers[key])) : '<span class="muted">à choisir</span>');
  const missing = [
    ...progress.unanswered.map((entry) => `${entry.section} : ${entry.question}`),
    ...progress.sheetMissing.map((entry) => `Fiche : ${entry}`)
  ];
  const lead = open.length === 0
    ? "Merci, nous avons fait le tour : j'ai ce qu'il me faut pour travailler avec vous."
    : `Nous avons fait le tour. ${open.length > 1 ? `${open.length} questions passées restent ouvertes` : "Une question passée reste ouverte"} : vous y revenez quand vous voulez.`;
  return `<p>${lead}</p>
    <h4>Votre configuration</h4>
    <dl class="welcome-config">
      <div><dt>Agents mis au travail en premier</dt><dd>${said("agents.souhaites")}</dd></div>
      <div><dt>Ce qui attend votre accord</dt><dd>${said("agents.accord")}</dd></div>
    </dl>
    <h4>Votre démarrage : ${progress.done} étape${progress.done > 1 ? "s" : ""} sur ${progress.total}</h4>
    <ul class="welcome-steps">${progress.steps.map((step) => `<li class="${step.done ? "done" : ""}"><span class="onboarding-mark" aria-hidden="true">${step.done ? "✓" : "○"}</span><span><strong>${escapeHtml(step.label)}</strong>${step.required ? "" : ' <span class="muted">(facultatif)</span>'}<span class="visually-hidden">${step.done ? " : fait" : " : à faire"}</span></span></li>`).join("")}</ul>
    ${missing.length > 0 ? `<p>Encore à renseigner : <b>${missing.map(escapeHtml).join(" ; ")}</b>.</p>` : ""}
    <p>${progress.canComplete ? "Tout ce qui est nécessaire est fait : vous pouvez valider votre démarrage." : "La validation du démarrage attend le questionnaire, la fiche et les règles commerciales."}</p>`;
}

function welcomeEnd(data) {
  const open = openQuestions(data, welcomeState.passed);
  const html = welcomeRecapHtml(data, open);
  if (welcomeState.recap?.isConnected) {
    welcomeState.recap.querySelector(".bubble-text").innerHTML = html;
  } else {
    welcomeState.recap = welcomeSay("gerant", html, "welcome-recap");
  }
  welcomeForm.innerHTML = `<div class="welcome-actions">
      <span>${welcomeState.trail.length > 0 ? '<button type="button" class="link-button" data-welcome="back">Question précédente</button>' : ""}${open.length > 0 ? '<button type="button" class="link-button" data-welcome="reopen">Revoir les questions passées</button>' : ""}</span>
      <span><button type="button" class="secondary" data-welcome="sheet">Compléter la fiche</button><button type="button" class="secondary" data-welcome="team">Régler mes agents</button><button type="button" class="primary" data-welcome="complete"${data.progress.canComplete ? "" : " disabled"}>Valider le démarrage</button></span>
    </div>`;
}

function renderWelcome(data) {
  const { progress, canDecide } = data;
  const invited = canDecide && !progress.completedAt && !progress.established && Boolean(data.welcome);
  welcomePanel.hidden = !invited || welcomeState.later;
  if (!invited) {
    welcomeThread.replaceChildren();
    welcomeForm.replaceChildren();
    welcomeState.asked = null;
    welcomeState.recap = null;
    return;
  }
  const progressNow = conversationProgress(data);
  const before = welcomeThread.lastElementChild;
  document.querySelector("#welcome-count").textContent = `${progressNow.answered} réponse${progressNow.answered > 1 ? "s" : ""} sur ${progressNow.total}`;
  document.querySelector("#welcome-bar").style.width = `${progressNow.percent}%`;
  const current = nextQuestion(data, welcomeState);
  const key = current?.key ?? "end";
  if (welcomeState.asked === null) {
    // His first words at the first visit; a shorter word when the person comes back.
    for (const line of openingLines(data, welcomeState)) {
      welcomeSay("gerant", `<p>${escapeHtml(line)}</p>`);
    }
  }
  if (welcomeNeedsFace()) {
    if (welcomeState.asked !== "face") {
      welcomeAskFace();
    }
  } else if (key === "end") {
    welcomeEnd(data);
  } else if (welcomeState.asked !== key) {
    welcomeState.recap = null;
    welcomeAsk(data, current);
  }
  welcomeState.asked = welcomeNeedsFace() ? "face" : key;
  // What he has just said, from its first words.
  const said = before ? before.nextElementSibling : welcomeThread.firstElementChild;
  if (said) {
    welcomeState.turn = said;
    welcomeReveal(said);
  }
}

// Before the questions, the face he will wear (the brief of 17/12/2026):
// his official face or one of the faces proposed, asked once and changed
// later in « Équipe IA ». « Mon double numérique » is announced, not offered:
// it comes with its consent, its deletion and the CNDP's authorisation.
function welcomeNeedsFace() {
  return welcomeStored(WELCOME_FACE_KEY) !== "1" && !agentPersonas.get("director")?.avatar;
}

function welcomeAskFace() {
  welcomeSay("gerant", '<p class="welcome-ask">Avant de commencer : quel visage voulez-vous me donner ?</p>');
  const color = AGENT_ROSTER.find((entry) => entry.id === "director")?.color ?? "#0d7a58";
  const own = faceOf("director");
  const official = agentPhotoAddresses.director
    ? `<span class="avatar is-photo lg"><img src="${escapeHtml(agentPhotoAddresses.director)}" alt=""></span>`
    : own ? `<span class="avatar is-drawn lg">${avatarSvg(own)}</span>` : `<span class="avatar lg" style="--c:${color}">Gé</span>`;
  const faces = AVATAR_IDS.filter((id) => id.startsWith("p") && id !== own);
  welcomeForm.innerHTML = `<div class="welcome-faces" role="group" aria-label="Le visage du Gérant" style="--c:${color}">
      <button type="button" class="welcome-face is-official" data-welcome-face="">${official}<span>Son visage officiel</span></button>
      ${faces.map((id) => `<button type="button" class="welcome-face" data-welcome-face="${id}" title="${escapeHtml(avatarLabel(id))}"><span class="avatar is-drawn lg">${avatarSvg(id)}</span><span class="visually-hidden">${escapeHtml(avatarLabel(id))}</span></button>`).join("")}
    </div>
    <p class="welcome-twin"><strong>Mon double numérique</strong> · bientôt, avec l'offre Premium : un avatar à votre image et à votre voix, créé seulement avec votre accord et supprimable à tout moment.</p>`;
}

async function welcomeChooseFace(id) {
  if (id && !AVATAR_IDS.includes(id)) {
    return;
  }
  welcomeState.busy = true;
  welcomeState.touched = true;
  const controls = [...welcomeForm.querySelectorAll("button")];
  controls.forEach((node) => {
    node.disabled = true;
  });
  const bubble = welcomeSay("vous", escapeHtml(id ? `Celui-ci : ${avatarLabel(id).toLowerCase()}` : "Votre visage officiel"));
  welcomeReveal();
  try {
    if (id) {
      await companyRequest("PUT", "/api/agents/director/face", { avatar: id });
      // His earlier words, and every place he is shown, wear the face chosen.
      await loadAgentPersonas();
    }
    welcomeStore(WELCOME_FACE_KEY, "1");
    welcomeSay("gerant", `<p>${id ? "Parfait, c'est mon visage désormais." : "Entendu, je garde mon visage."} Faisons connaissance avec votre entreprise.</p>`);
    welcomeState.asked = "";
    if (onboardingData) {
      renderWelcome(onboardingData);
    }
  } catch (error) {
    bubble.remove();
    controls.forEach((node) => {
      node.disabled = false;
    });
    showToast(error.message, "warn");
  } finally {
    welcomeState.busy = false;
  }
}

async function welcomeAnswer(entry, value) {
  if (welcomeState.busy) {
    return;
  }
  welcomeState.busy = true;
  welcomeState.touched = true;
  const controls = [...welcomeForm.querySelectorAll("button, input, textarea")];
  controls.forEach((node) => {
    node.disabled = true;
  });
  const bubble = welcomeSay("vous", escapeHtml(answerText(entry.question, value)).replace(/\n/g, "<br>"));
  welcomeReveal();
  try {
    const next = await companyRequest("PUT", "/api/company/onboarding", { answers: { [entry.key]: value } });
    welcomeState.trail.push(entry.key);
    welcomeState.passed.delete(entry.key);
    welcomeKeepPassed();
    if (welcomeState.again === entry.key) {
      welcomeState.again = null;
    }
    // The same question asked again (taken back) is a new turn of the conversation.
    welcomeState.asked = "";
    renderOnboarding(next);
  } catch (error) {
    bubble.remove();
    controls.forEach((node) => {
      node.disabled = false;
    });
    showToast(error.message, "warn");
  } finally {
    welcomeState.busy = false;
  }
}

function welcomeSubmit() {
  const entry = onboardingData ? nextQuestion(onboardingData, welcomeState) : null;
  if (!entry) {
    return;
  }
  if (entry.question.kind === "multi") {
    const chosen = [...welcomeForm.querySelectorAll('[data-welcome-toggle][aria-pressed="true"]')].map((node) => node.dataset.welcomeToggle);
    if (chosen.length === 0) {
      showToast("Choisissez au moins une réponse, ou passez la question.", "warn");
      return;
    }
    welcomeAnswer(entry, chosen);
    return;
  }
  const input = welcomeForm.querySelector("#welcome-input");
  const written = input?.value.trim() ?? "";
  if (!written) {
    showToast("Écrivez votre réponse, ou passez la question.", "warn");
    input?.focus();
    return;
  }
  welcomeAnswer(entry, written);
}

// « Plus tard » folds the conversation into the banner of the start; it is
// taken up again from there, where it stopped.
function welcomePutOff(later) {
  welcomeState.later = later;
  welcomeStore(WELCOME_LATER_KEY, later ? "1" : null);
  if (onboardingData) {
    renderOnboarding(onboardingData);
  }
  if (!later) {
    welcomeReveal(welcomeState.turn);
    welcomePanel.scrollIntoView({ block: "start", behavior: "smooth" });
  }
}

welcomeForm.addEventListener("submit", (event) => {
  event.preventDefault();
  welcomeSubmit();
});
welcomeForm.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && event.target.matches("textarea")) {
    event.preventDefault();
    welcomeSubmit();
  }
});
welcomeForm.addEventListener("click", (event) => {
  if (!onboardingData || welcomeState.busy) {
    return;
  }
  const face = event.target.closest("[data-welcome-face]");
  if (face) {
    welcomeChooseFace(face.dataset.welcomeFace);
    return;
  }
  const entry = nextQuestion(onboardingData, welcomeState);
  const toggle = event.target.closest("[data-welcome-toggle]");
  if (toggle) {
    toggle.setAttribute("aria-pressed", String(toggle.getAttribute("aria-pressed") !== "true"));
    return;
  }
  const choice = event.target.closest("[data-welcome-choice]");
  if (choice && entry) {
    welcomeAnswer(entry, choice.dataset.welcomeChoice);
    return;
  }
  const action = event.target.closest("[data-welcome]")?.dataset.welcome;
  if (!action) {
    return;
  }
  welcomeState.touched = true;
  if (action === "na" && entry) {
    welcomeAnswer(entry, "na");
  } else if (action === "pass" && entry) {
    // A question taken back keeps the answer it has; another one stays open.
    const kept = welcomeState.again === entry.key && welcomeAnswered(onboardingData.answers[entry.key]);
    if (!kept) {
      welcomeState.passed.add(entry.key);
      welcomeKeepPassed();
    }
    welcomeState.trail.push(entry.key);
    welcomeState.again = null;
    welcomeSay("vous", kept ? "Je garde ma réponse." : "Je passe cette question.", "welcome-quiet");
    welcomeState.asked = "";
    renderWelcome(onboardingData);
  } else if (action === "back") {
    const key = welcomeState.trail.pop();
    if (key) {
      welcomeState.passed.delete(key);
      welcomeKeepPassed();
      welcomeState.again = key;
      welcomeSay("vous", "Revenons à la question précédente.", "welcome-quiet");
      welcomeState.asked = "";
      renderWelcome(onboardingData);
    }
  } else if (action === "reopen") {
    welcomeState.passed.clear();
    welcomeKeepPassed();
    welcomeSay("vous", "Revoyons les questions que j'ai passées.", "welcome-quiet");
    renderWelcome(onboardingData);
  } else if (action === "sheet") {
    showView("company");
    document.querySelector("#onboarding-panel").scrollIntoView({ block: "start" });
  } else if (action === "team") {
    showView("team");
  } else if (action === "complete") {
    sendOnboarding("POST", "/api/company/onboarding/complete", {}, "Démarrage validé : le tableau de bord est ouvert.");
  }
});
document.querySelector("#welcome-later").addEventListener("click", () => welcomePutOff(true));

async function showCompanyLogo() {
  try {
    const response = await fetch("/api/company/logo", { headers: await authHeaders() });
    if (!response.ok) {
      throw new Error();
    }
    if (companyLogoUrl) {
      URL.revokeObjectURL(companyLogoUrl);
    }
    companyLogoUrl = URL.createObjectURL(await response.blob());
    companyLogoImg.src = companyLogoUrl;
  } catch {
    companyLogoImg.removeAttribute("src");
  }
}

// The stamp and the signature imported, shown beside their buttons.
async function showCompanySeal(kind, present) {
  const img = document.querySelector(`[data-seal="${kind}"] img`);
  if (companySealUrls[kind]) {
    URL.revokeObjectURL(companySealUrls[kind]);
    companySealUrls[kind] = null;
  }
  img.hidden = true;
  img.removeAttribute("src");
  if (!present) {
    return;
  }
  try {
    const response = await fetch(`/api/company/images/${kind}`, { headers: await authHeaders() });
    if (response.ok) {
      companySealUrls[kind] = URL.createObjectURL(await response.blob());
      img.src = companySealUrls[kind];
      img.hidden = false;
    }
  } catch {
    // Left empty: the buttons still work.
  }
}

function readImageFile(file, label) {
  if (file.size > 1024 * 1024) {
    return Promise.reject(new Error(`${label} dépasse 1 Mo : réduisez-le avant de l'envoyer.`));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("Le fichier n'a pas pu être lu."));
    reader.readAsDataURL(file);
  });
}

function renderCompany(data) {
  const badge = document.querySelector("#company-count");
  badge.textContent = String(data.missing.length);
  badge.hidden = data.missing.length === 0;
  companyMissing.innerHTML = data.missing.length > 0
    ? card("Fiche incomplète : aucun document ne peut être émis", `Il manque : <b>${data.missing.map(escapeHtml).join(", ")}</b>. Rien n'est inventé à leur place : complétez la fiche ci-dessous.`, "warning")
    : "";
  companyShown = data.profile;
  if (!companyForm.contains(document.activeElement)) {
    for (const [field, value] of Object.entries(data.profile)) {
      const input = companyForm.elements[field];
      if (input?.type === "checkbox") {
        input.checked = value === true;
      } else if (input) {
        input.value = Array.isArray(value) ? value.join(field === "leaders" || field === "vatRates" ? ", " : "\n") : value ?? "";
      }
    }
    companyColorPicker.value = /^#[0-9a-f]{6}$/i.test(data.profile.primaryColor ?? "") ? data.profile.primaryColor : "#80a697";
    companyColor2Picker.value = /^#[0-9a-f]{6}$/i.test(data.profile.secondaryColor ?? "") ? data.profile.secondaryColor : companyColorPicker.value;
  }
  document.querySelector("#company-legal").textContent = data.legalLine || "—";
  // The bank details are the direction's: hidden from the others.
  companyForm.querySelector("[data-confidential]").hidden = !("rib" in data.profile);
  const plansNote = document.querySelector("#company-plans-note");
  plansNote.replaceChildren();
  if (data.paymentPlansPending) {
    plansNote.append("Nouveaux échéanciers enregistrés : ils s'appliquent au prochain démarrage du cockpit. ");
    if (data.canRestart) {
      const apply = document.createElement("button");
      apply.type = "button";
      apply.className = "secondary";
      apply.textContent = "Appliquer maintenant (le cockpit redémarre, une dizaine de secondes)";
      apply.addEventListener("click", restartCompany);
      plansNote.append(apply);
    }
  } else {
    plansNote.textContent = "Ces échéanciers sont ceux que les documents acceptent et que les agents proposent. Un échéancier retiré reste lisible sur les documents déjà émis.";
  }
  document.querySelector("#company-updated").textContent = data.updatedAt
    ? `Modifiée le ${formatIsoDay(data.updatedAt.slice(0, 10))} à ${data.updatedAt.slice(11, 16)}${data.updatedBy ? ` par ${data.updatedBy}` : ""}.`
    : "Fiche jamais modifiée dans le cockpit : elle reprend les réglages de l'installation.";
  for (const element of companyForm.elements) {
    element.disabled = !data.canDecide;
  }
  document.querySelector("#company-save").hidden = !data.canDecide;
  document.querySelector("#company-logo-actions").hidden = !data.canDecide;
  companyLogoRemove.hidden = !data.logo;
  showCompanyLogo();
  for (const kind of ["cachet", "signature"]) {
    const block = document.querySelector(`[data-seal="${kind}"]`);
    block.querySelector("[data-seal-actions]").hidden = !data.canDecide;
    block.querySelector("[data-seal-remove]").hidden = !data[kind];
    showCompanySeal(kind, Boolean(data[kind]));
  }
}

companyForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const fields = Object.fromEntries(["name", "shortName", "activity", "addressLines", "city", "phone", "email", "website", "ice", "if", "rc", "patente", "cnss", "tagline", "footerMention", "leaders", "primaryColor", "secondaryColor", "fontFamily", "stampMode", "documentModel", "documentLanguage", "currency", "vatRates", "paymentPlans", "numbering", "conversationRetentionDays", "bankName", "rib"]
    .filter((field) => field in (companyShown ?? {}))
    .map((field) => [field, companyForm.elements[field].value.trim()]));
  if ("depositBeforeProduction" in (companyShown ?? {})) {
    fields.depositBeforeProduction = companyForm.elements.depositBeforeProduction.checked;
  }
  if ("printBankOnInvoices" in (companyShown ?? {})) {
    fields.printBankOnInvoices = companyForm.elements.printBankOnInvoices.checked;
  }
  fields.addressLines = fields.addressLines.split("\n").map((line) => line.trim()).filter(Boolean);
  fields.leaders = fields.leaders.split(",").map((name) => name.trim()).filter(Boolean);
  // « 20, 14 » → [20, 14]; what is not a number goes as typed, for the server to say why.
  if ("vatRates" in fields) {
    fields.vatRates = fields.vatRates.split(/[\s,;]+/).filter(Boolean).map((rate) => (/^\d+(\.\d+)?%?$/.test(rate) ? Number(rate.replace("%", "")) : rate));
  }
  // Only what was changed: a mention left as it was keeps following the name.
  const shown = companyShown ?? {};
  const changed = Object.fromEntries(Object.entries(fields).filter(([field, value]) => JSON.stringify(value) !== JSON.stringify(Array.isArray(shown[field]) || typeof shown[field] === "boolean" ? shown[field] : String(shown[field] ?? "").trim())));
  if (Object.keys(changed).length === 0) {
    showToast("Rien n'a changé dans la fiche.");
    return;
  }
  try {
    document.activeElement?.blur?.();
    const data = await companyRequest("PUT", "/api/company/profile", changed);
    renderCompany(data);
    refreshDataProcessing();
    refreshOnboarding();
    showToast(data.missing.length > 0 ? `Fiche enregistrée. Il manque encore : ${data.missing.join(", ")}.` : "Fiche enregistrée : les prochains documents la reprennent.", data.missing.length > 0 ? "warn" : undefined);
  } catch (error) {
    showToast(error.message, "warn");
  }
});

companyColorPicker.addEventListener("input", () => {
  companyForm.elements.primaryColor.value = companyColorPicker.value;
});
companyColor2Picker.addEventListener("input", () => {
  companyForm.elements.secondaryColor.value = companyColor2Picker.value;
});

for (const kind of ["cachet", "signature"]) {
  const block = document.querySelector(`[data-seal="${kind}"]`);
  const label = kind === "cachet" ? "Le cachet" : "La signature";
  const input = block.querySelector('input[type="file"]');
  input.addEventListener("change", async () => {
    const file = input.files?.[0];
    input.value = "";
    if (!file) {
      return;
    }
    try {
      const image = await readImageFile(file, label);
      const data = await companyRequest("POST", `/api/company/images/${kind}`, { image });
      renderCompany(data);
      showToast(kind === "cachet" && data.profile.stampMode !== "image"
        ? "Cachet importé. Pour l'imprimer, choisir « Image importée » dans Cachet (fiche, Documents)."
        : `${label} importé${kind === "signature" ? "e" : ""} : les prochains documents l'impriment.`);
    } catch (error) {
      showToast(error.message, "warn");
    }
  });
  block.querySelector("[data-seal-remove]").addEventListener("click", async () => {
    if (!globalThis.confirm?.(`Retirer ${label.toLowerCase()} importé${kind === "signature" ? "e" : ""} ? Les prochains documents ne l'impriment plus.`)) {
      return;
    }
    try {
      renderCompany(await companyRequest("DELETE", `/api/company/images/${kind}`));
      showToast(`${label} retiré${kind === "signature" ? "e" : ""}.`);
    } catch (error) {
      showToast(error.message, "warn");
    }
  });
}

companyLogoInput.addEventListener("change", async () => {
  const file = companyLogoInput.files?.[0];
  companyLogoInput.value = "";
  if (!file) {
    return;
  }
  if (file.size > 1024 * 1024) {
    showToast("Le logo dépasse 1 Mo : réduisez-le avant de l'envoyer.", "warn");
    return;
  }
  const image = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("Le fichier n'a pas pu être lu."));
    reader.readAsDataURL(file);
  });
  try {
    renderCompany(await companyRequest("POST", "/api/company/logo", { image }));
    showToast("Logo importé : les prochains documents l'impriment.");
    refreshOnboarding();
  } catch (error) {
    showToast(error.message, "warn");
  }
});

companyLogoRemove.addEventListener("click", async () => {
  if (!globalThis.confirm?.("Retirer le logo importé ? Les prochains documents reprendront celui de l'installation.")) {
    return;
  }
  try {
    renderCompany(await companyRequest("DELETE", "/api/company/logo"));
    showToast("Logo importé retiré.");
    refreshOnboarding();
  } catch (error) {
    showToast(error.message, "warn");
  }
});

document.querySelector("#refresh-company").addEventListener("click", () => refreshCompany());

// --- Droits des rôles --------------------------------------------------------
// The owner and the administrators set, role by role, the modules, the
// actions and the agents (security/rights.js). Others never see the panel.
const rightsPanel = document.querySelector("#rights-panel");
const rightsForm = document.querySelector("#rights-form");
const rightsRole = document.querySelector("#rights-role");
let rightsData = null;

async function refreshRights() {
  try {
    const response = await fetch("/api/rights", { headers: await authHeaders() });
    if (!response.ok) {
      rightsPanel.hidden = true;
      return;
    }
    rightsData = await response.json();
    rightsPanel.hidden = false;
    const chosen = rightsRole.value || rightsData.adjustable[0];
    rightsRole.replaceChildren(...rightsData.adjustable.map((role) => new Option(rightsData.roles[role], role)));
    rightsRole.value = rightsData.adjustable.includes(chosen) ? chosen : rightsData.adjustable[0];
    renderRights();
  } catch {
    rightsPanel.hidden = true;
  }
}

function renderRights() {
  const role = rightsRole.value;
  const current = rightsData.matrix[role];
  const scope = document.querySelector("#rights-scope");
  scope.replaceChildren(...Object.entries(rightsData.scopes ?? {}).map(([id, label]) => new Option(label, id, false, id === current.scope)));
  document.querySelector("#rights-discount").value = current.discountLimit === null || current.discountLimit === undefined ? "" : String(current.discountLimit);
  const modules = Object.entries(rightsData.modules).filter(([id]) => id !== "parametres");
  const actions = Object.entries(rightsData.actions);
  document.querySelector("#rights-table").innerHTML = `<thead><tr><th>Module</th>${actions.map(([, label]) => `<th class="num">${escapeHtml(label)}</th>`).join("")}</tr></thead><tbody>${modules.map(([module, label]) => `<tr><td>${escapeHtml(label)}</td>${actions.map(([action, actionLabel]) => `<td class="num"><input type="checkbox" data-module="${module}" data-action="${action}" aria-label="${escapeHtml(`${label} : ${actionLabel}`)}" ${(current.modules[module] ?? []).includes(action) ? "checked" : ""}></td>`).join("")}</tr>`).join("")}</tbody>`;
  document.querySelector("#rights-agents").innerHTML = Object.entries(rightsData.agents).map(([agent, label]) => `<label class="company-check"><input type="checkbox" data-agent="${agent}" ${current.agents.includes(agent) ? "checked" : ""} ${agent === "director" ? "disabled" : ""}> ${escapeHtml(label)}</label>`).join("");
  const servicesField = document.querySelector("#rights-services");
  if (document.activeElement !== servicesField) {
    servicesField.value = (rightsData.services ?? []).map((service) => `${service.name} : ${service.members.join(", ")}`).join("\n");
  }
  renderRightsPeople();
}

// --- Exceptions by person: given (+) or taken (−) above the role ------------
const rightsPeopleForm = document.querySelector("#rights-people-form");
const EXCEPTION_CHOICES = Object.freeze([["", "—"], ["grant", "Donner"], ["revoke", "Retirer"]]);
function exceptionChoice(name, chosen, label) {
  return `<select name="${name}" aria-label="${escapeHtml(label)}" class="${chosen ? `is-${chosen}` : ""}">${EXCEPTION_CHOICES.map(([value, text]) => `<option value="${value}" ${value === (chosen ?? "") ? "selected" : ""}>${text}</option>`).join("")}</select>`;
}
function exceptionSummary(entry) {
  const part = (what) => [
    ...Object.entries(entry[what]?.modules ?? {}).map(([module, actions]) => `${rightsData.modules[module] ?? module} (${actions.map((action) => (rightsData.actions[action] ?? action).toLowerCase()).join(", ")})`),
    ...(entry[what]?.agents ?? []).map((agent) => `agent ${rightsData.agents[agent] ?? agent}`)
  ];
  const given = part("grant");
  const taken = part("revoke");
  return [given.length > 0 ? `Donné : ${given.join(" ; ")}` : "", taken.length > 0 ? `Retiré : ${taken.join(" ; ")}` : ""].filter(Boolean);
}
function renderRightsPeople(editing = null) {
  const people = rightsData.people ?? [];
  const today = new Date().toISOString().slice(0, 10);
  document.querySelector("#rights-people-list").innerHTML = people.length === 0
    ? '<p class="muted">Aucune exception : chacun a les droits de son rôle.</p>'
    : people.map((entry, index) => `
      <article class="rights-person${entry.until && entry.until < today ? " is-over" : ""}">
        <header><strong>${escapeHtml(entry.person)}</strong><span class="tag">${entry.until ? (entry.until < today ? `terminée le ${escapeHtml(formatIsoDay(entry.until))}` : `jusqu'au ${escapeHtml(formatIsoDay(entry.until))}`) : "sans fin"}</span></header>
        ${exceptionSummary(entry).map((line) => `<p>${escapeHtml(line)}</p>`).join("")}
        ${entry.note ? `<p class="muted">${escapeHtml(entry.note)}</p>` : ""}
        <div class="flex flex-wrap gap-2"><button type="button" class="secondary" data-exception-edit="${index}">Modifier</button><button type="button" class="link-button" data-exception-remove="${index}">Supprimer</button></div>
      </article>`).join("");
  const entry = editing ?? {};
  const choiceOf = (module, action) => ((entry.grant?.modules?.[module] ?? []).includes(action) ? "grant" : (entry.revoke?.modules?.[module] ?? []).includes(action) ? "revoke" : "");
  const modules = Object.entries(rightsData.modules).filter(([id]) => id !== "parametres");
  const actions = Object.entries(rightsData.actions);
  document.querySelector("#rights-people-table").innerHTML = `<thead><tr><th>Module</th>${actions.map(([, label]) => `<th class="num">${escapeHtml(label)}</th>`).join("")}</tr></thead><tbody>${modules.map(([module, label]) => `<tr><td>${escapeHtml(label)}</td>${actions.map(([action, actionLabel]) => `<td class="num">${exceptionChoice(`m:${module}:${action}`, choiceOf(module, action), `${label} : ${actionLabel}`)}</td>`).join("")}</tr>`).join("")}</tbody>`;
  document.querySelector("#rights-people-agents").innerHTML = Object.entries(rightsData.agents).filter(([agent]) => agent !== "director").map(([agent, label]) => `<label>${escapeHtml(label)} ${exceptionChoice(`a:${agent}`, (entry.grant?.agents ?? []).includes(agent) ? "grant" : (entry.revoke?.agents ?? []).includes(agent) ? "revoke" : "", label)}</label>`).join("");
  if (editing) {
    rightsPeopleForm.elements.person.value = editing.person;
    rightsPeopleForm.elements.until.value = editing.until ?? "";
    rightsPeopleForm.elements.note.value = editing.note ?? "";
  }
}

async function saveRightsPeople(people, done) {
  try {
    const response = await fetch("/api/rights/people", { method: "PUT", headers: { "content-type": "application/json", ...(await authHeaders()) }, body: JSON.stringify({ people }) });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload.error ?? "L'exception n'a pas été enregistrée.");
    }
    rightsData = payload;
    renderRights();
    showToast(done);
    return true;
  } catch (error) {
    showToast(error.message, "warn");
    return false;
  }
}

rightsPeopleForm.addEventListener("change", (event) => {
  if (event.target.tagName === "SELECT") {
    event.target.className = event.target.value ? `is-${event.target.value}` : "";
  }
});
rightsPeopleForm.addEventListener("reset", () => {
  globalThis.setTimeout(() => renderRightsPeople(), 0);
});
rightsPeopleForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = rightsPeopleForm.elements;
  const entry = { person: form.person.value.trim(), until: form.until.value, note: form.note.value.trim(), grant: { modules: {}, agents: [] }, revoke: { modules: {}, agents: [] } };
  for (const select of rightsPeopleForm.querySelectorAll("select[name]")) {
    if (!select.value) {
      continue;
    }
    const [kind, id, action] = select.name.split(":");
    if (kind === "m") {
      (entry[select.value].modules[id] ??= []).push(action);
    } else {
      entry[select.value].agents.push(id);
    }
  }
  const others = (rightsData.people ?? []).filter((other) => other.person.toLowerCase() !== entry.person.toLowerCase());
  if (await saveRightsPeople([...others, entry], `Exception enregistrée pour « ${entry.person} » : elle s'applique dès sa prochaine action.`)) {
    rightsPeopleForm.reset();
  }
});
document.querySelector("#rights-people-list").addEventListener("click", async (event) => {
  const edit = event.target.closest?.("[data-exception-edit]");
  const remove = event.target.closest?.("[data-exception-remove]");
  const people = rightsData.people ?? [];
  if (edit) {
    renderRightsPeople(people[Number(edit.dataset.exceptionEdit)]);
    rightsPeopleForm.elements.person.focus();
  }
  if (remove) {
    const entry = people[Number(remove.dataset.exceptionRemove)];
    if (entry && globalThis.confirm?.(`Supprimer l'exception de « ${entry.person} » ? Elle reprend les droits de son rôle.`)) {
      await saveRightsPeople(people.filter((other) => other !== entry), `Exception supprimée : « ${entry.person} » a les droits de son rôle.`);
    }
  }
});

// « Ventes Fès : Sara Alami, karim@exemple.ma », one service a line.
document.querySelector("#rights-services-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const services = document.querySelector("#rights-services").value.split("\n").map((line) => line.trim()).filter(Boolean).map((line) => {
    const at = line.indexOf(":");
    return at < 0 ? { name: line, members: [] } : { name: line.slice(0, at).trim(), members: line.slice(at + 1).split(",").map((member) => member.trim()).filter(Boolean) };
  });
  try {
    const response = await fetch("/api/rights/services", { method: "PUT", headers: { "content-type": "application/json", ...(await authHeaders()) }, body: JSON.stringify({ services }) });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload.error ?? "Les services n'ont pas été enregistrés.");
    }
    rightsData = payload;
    document.activeElement?.blur?.();
    renderRights();
    showToast("Services enregistrés : le périmètre « Son équipe ou service » les suit dès maintenant.");
  } catch (error) {
    showToast(error.message, "warn");
  }
});

rightsRole.addEventListener("change", () => renderRights());
// Any action opens the module for reading too.
rightsForm.addEventListener("change", (event) => {
  const box = event.target;
  if (box.dataset?.action && box.dataset.action !== "consulter" && box.checked) {
    rightsForm.querySelector(`[data-module="${box.dataset.module}"][data-action="consulter"]`).checked = true;
  }
  if (box.dataset?.action === "consulter" && !box.checked) {
    rightsForm.querySelectorAll(`[data-module="${box.dataset.module}"]`).forEach((other) => {
      other.checked = false;
    });
  }
});

async function saveRights(roles, done) {
  try {
    const response = await fetch("/api/rights", { method: "PUT", headers: { "content-type": "application/json", ...(await authHeaders()) }, body: JSON.stringify({ roles }) });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload.error ?? "Les droits n'ont pas été enregistrés.");
    }
    rightsData = payload;
    renderRights();
    showToast(done);
  } catch (error) {
    showToast(error.message, "warn");
  }
}

rightsForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const modules = {};
  rightsForm.querySelectorAll("[data-module]:checked").forEach((box) => {
    (modules[box.dataset.module] ??= []).push(box.dataset.action);
  });
  const agents = [...rightsForm.querySelectorAll("[data-agent]:checked")].map((box) => box.dataset.agent);
  const discount = document.querySelector("#rights-discount").value.trim();
  saveRights({ [rightsRole.value]: { modules, agents, scope: document.querySelector("#rights-scope").value, discountLimit: discount === "" ? null : Number(discount) } }, `Droits du rôle « ${rightsData.roles[rightsRole.value]} » enregistrés : ils s'appliquent à la prochaine action de chacun.`);
});

document.querySelector("#rights-reset").addEventListener("click", () => {
  if (globalThis.confirm?.(`Revenir aux droits par défaut pour « ${rightsData.roles[rightsRole.value]} » ?`)) {
    saveRights({ [rightsRole.value]: null }, "Droits par défaut rétablis.");
  }
});

// The cockpit starts again so that the plans saved apply; the page waits for
// it, then reads the sheet anew.
async function restartCompany() {
  if (!globalThis.confirm?.("Redémarrer le cockpit pour appliquer les échéanciers ? Il est indisponible une dizaine de secondes ; un aperçu de document en cours devra être refait.")) {
    return;
  }
  try {
    await companyRequest("POST", "/api/company/restart", {});
    showToast("Redémarrage du cockpit…");
    for (let attempt = 0; attempt < 30; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      const ready = await fetch("/health").then((response) => response.ok, () => false);
      if (ready && attempt > 1) {
        await refreshCompany();
        showToast("Cockpit redémarré : les nouveaux échéanciers s'appliquent.");
        return;
      }
    }
    showToast("Le cockpit tarde à revenir : rechargez la page dans un instant.", "warn");
  } catch (error) {
    showToast(error.message, "warn");
  }
}

async function refreshClients() {
  try {
    const query = new FormData(clientsSearch).get("q") ?? "";
    const response = await fetch(`/api/clients?q=${encodeURIComponent(query)}`, { headers: await authHeaders() });
    if (!response.ok) {
      throw new Error("Impossible de charger le fichier clients.");
    }
    renderClients(await response.json(), query);
  } catch (error) {
    clientsBody.innerHTML = card("Clients indisponibles", escapeHtml(error.message), "warning");
  }
}

// 212661000007 → 06 61 00 00 07; another country's number stays as it is.
function phoneText(number) {
  const digits = String(number ?? "");
  return /^212\d{9}$/.test(digits) ? `0${digits.slice(3)}`.replace(/(\d{2})(?=\d)/g, "$1 ") : digits;
}

function renderClients({ clients, sources }, query) {
  const source = document.querySelector("#client-source");
  if (source && source.options.length === 0) {
    source.innerHTML = `<option value="">Non dite</option>${Object.entries(sources).map(([id, label]) => `<option value="${escapeHtml(id)}">${escapeHtml(label)}</option>`).join("")}`;
  }
  const count = (status) => clients.filter((client) => client.status === status).length;
  clientsStats.innerHTML = [
    ["Clients", count("client"), "ont passé commande"],
    ["Prospects", count("prospect"), "pas encore de commande"],
    ["Devis ouverts", clients.reduce((sum, client) => sum + client.totals.openQuotes, 0), "chez ces clients"],
    ["Commandé", formatDh(clients.reduce((sum, client) => sum + client.totals.ordered, 0)), "sur les bons de commande"]
  ].map(([label, value, hint]) => `<div class="stat-tile">${tileIcon(label)}<strong>${escapeHtml(String(value))}</strong><span>${escapeHtml(label)}</span><small>${escapeHtml(hint)}</small></div>`).join("");
  renderClientInsights(clients, query);
  if (clients.length === 0) {
    clientsBody.innerHTML = query
      ? `<p class="muted">Aucune fiche ne correspond à « ${escapeHtml(query)} ».</p>`
      : `<div class="all-clear"><span class="badge">${icon("users")}</span><h3>Fichier clients vide</h3><p>Ouvrez une fiche ci-dessous, ou dites-le au Gérant : « nouvelle cliente Mme Alami, 0661…, Marrakech, venue par Instagram ».</p></div>`;
    return;
  }
  clientsBody.innerHTML = `<div class="answer-table"><table><thead><tr><th>Fiche</th><th>Nom</th><th>Statut</th><th>Téléphone</th><th>Ville</th><th>Source</th><th class="num">Commandé</th><th class="num">Documents</th></tr></thead><tbody>${clients.map((client) => `
    <tr data-client="${escapeHtml(client.reference)}" class="is-clickable">
      <td>${escapeHtml(client.reference)}</td>
      <td><span class="person"><i class="avatar" data-status="${escapeHtml(client.status)}" aria-hidden="true">${escapeHtml(initialsOf(client.name))}</i><span><b>${escapeHtml(client.name)}</b>${client.seller ? `<small class="muted">suivi par ${escapeHtml(client.seller)}</small>` : ""}</span></span></td>
      <td><span class="tag ${client.status === "client" ? "ok" : client.status === "inactif" ? "" : "info"}">${escapeHtml(client.statusLabel)}</span></td>
      <td>${escapeHtml(phoneText(client.phone))}</td>
      <td>${escapeHtml(client.city)}</td>
      <td>${escapeHtml(client.sourceLabel)}</td>
      <td class="num">${client.totals.ordered ? escapeHtml(formatDh(client.totals.ordered)) : ""}</td>
      <td class="num">${client.documents}</td>
    </tr>`).join("")}</tbody></table></div>`;
}

// « Mme Nadia Berrada » → NB; « Café Bab Al Bahr » → CB. A title is not a name.
function initialsOf(name) {
  const words = String(name ?? "").split(/[\s'’-]+/).filter((word) => word && !/^(m|mm|mme|mlle|mr|dr|sté|ste|société)\.?$/i.test(word));
  return (words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? "?").slice(0, 2)).toUpperCase();
}

// A card of bars for what is counted by name: a bar each, the longest for the
// largest count, each with its share of the total. Past the sixth line the
// rest is counted together: a drawing is read, not a list.
//   rows: [[label, count], …] already in the order to show.
function countBars({ title, note, rows, total, noun, kept = 6 }) {
  const shown = rows.slice(0, kept);
  const rest = rows.slice(kept).reduce((sum, [, count]) => sum + count, 0);
  const top = Math.max(...rows.map(([, count]) => count));
  const some = (count) => `${count} ${noun}${count > 1 ? "s" : ""}`;
  const row = ([label, count], index) => `<li class="bar-row" title="${escapeHtml(`${label} : ${some(count)} sur ${total}`)}">
      <span class="bar-name">${escapeHtml(label)}</span><strong class="bar-value">${count} <small>· ${Math.round((count / total) * 100)} %</small></strong>
      <span class="bar-track" aria-hidden="true"><i style="width:${Math.max((count / top) * 100, 2)}%;background:var(--viz-ramp-${Math.max(7 - index, 2)})"></i></span></li>`;
  return `<figure class="chart-card"><header class="chart-head"><div><h3>${escapeHtml(title)}</h3><p class="chart-note">${escapeHtml(note)}</p></div></header>
    <div class="chart-body"><ul class="bar-list">${shown.map(row).join("")}${rest > 0 ? `<li class="bar-rest">et ${some(rest)} dans ${rows.length - kept} autre${rows.length - kept > 1 ? "s" : ""}</li>` : ""}</ul></div></figure>`;
}

// Where the files of the list come from, and where they are: counted from the
// list shown, a bar each, the longest for the most files. Nothing estimated.
const clientsInsights = document.querySelector("#clients-insights");
function renderClientInsights(clients, query) {
  if (!clientsInsights) {
    return;
  }
  const tally = (read) => {
    const counts = new Map();
    for (const client of clients) {
      const key = String(read(client) ?? "").trim() || "Non renseignée";
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "fr"));
  };
  clientsInsights.hidden = clients.length < 2;
  if (clientsInsights.hidden) {
    clientsInsights.innerHTML = "";
    return;
  }
  const scope = query ? "dans cette recherche" : `sur ${clients.length} fiches`;
  clientsInsights.innerHTML = countBars({ title: "D'où ils viennent", note: `La source notée à l'ouverture de la fiche, ${scope}`, rows: tally((client) => client.sourceLabel), total: clients.length, noun: "fiche" })
    + countBars({ title: "Où ils sont", note: `La ville de la fiche, ${scope}`, rows: tally((client) => client.city), total: clients.length, noun: "fiche" });
}

async function openClient(reference) {
  try {
    const response = await fetch(`/api/clients/${encodeURIComponent(reference)}`, { headers: await authHeaders() });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload.error ?? "Fiche introuvable.");
    }
    renderClientDetail(payload.client);
    const channels = clientsDetail.querySelector("[data-client-channels]");
    channels?.addEventListener("toggle", () => {
      if (channels.open) {
        loadClientChannels(channels);
      }
    });
    loadExchanges(clientsDetail.querySelector("[data-client-exchanges]"), `client=${encodeURIComponent(payload.client.reference)}`, "Aucun échange WhatsApp avec ce numéro.");
    clientsDetail.scrollIntoView?.({ behavior: "smooth", block: "start" });
  } catch (error) {
    showToast(error.message, "warn");
  }
}

// A client's exchanges on every channel, newest first, and where they last
// wrote: the channel to answer on (coordination of the channels).
const EXCHANGE_CHANNEL_LABELS = Object.freeze({ whatsapp: "WhatsApp", email: "E-mail", reseaux: "Réseaux" });
async function loadClientChannels(panel) {
  const body = panel.querySelector("[data-client-channels-body]");
  try {
    const response = await fetch(`/api/clients/${encodeURIComponent(panel.dataset.clientChannels)}/exchanges`, { headers: await authHeaders() });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload.error ?? "Échanges indisponibles.");
    }
    const label = (channel, platform) => (channel === "reseaux" && platform ? (platform === "instagram" ? "Instagram" : "Facebook") : EXCHANGE_CHANNEL_LABELS[channel] ?? channel);
    const head = payload.lastChannel
      ? `<p><b>Dernier message du client :</b> ${escapeHtml(label(payload.lastChannel))}, ${escapeHtml(formatStamp(payload.lastHeard))}. Répondez de préférence sur ce canal.</p>`
      : `<p class="muted">Le client n'a encore écrit sur aucun canal.</p>`;
    const waiting = payload.waiting.length > 0
      ? `<p><b>En attente dans « Validations » :</b></p><ul class="summary-list">${payload.waiting.map((draft) => `<li><span class="tag warning">${escapeHtml(label(draft.channel))}</span> ${escapeHtml(draft.subject ? `${draft.subject} — ` : "")}${escapeHtml(draft.text)}</li>`).join("")}</ul>`
      : "";
    const lines = payload.exchanges.length > 0
      ? `<ul class="summary-list">${payload.exchanges.map((line) => `<li><small class="muted">${escapeHtml(formatStamp(line.at))}</small> <span class="tag ${line.direction === "in" ? "info" : ""}">${escapeHtml(label(line.channel, line.platform))} · ${line.direction === "in" ? "reçu" : "envoyé"}</span> ${escapeHtml(line.subject ? `${line.subject} — ` : "")}${escapeHtml(line.text)}</li>`).join("")}</ul>`
      : `<p class="muted">Aucun échange enregistré.</p>`;
    const hidden = payload.hidden.length > 0 ? `<p class="muted text-[13px]">Non affiché (selon vos droits) : ${escapeHtml(payload.hidden.map((channel) => label(channel)).join(", "))}.</p>` : "";
    body.innerHTML = head + waiting + lines + hidden;
  } catch (error) {
    body.innerHTML = `<p class="muted">${escapeHtml(error.message)}</p>`;
  }
}

function renderClientDetail(client) {
  const day = (iso) => (iso ? iso.slice(0, 10).split("-").reverse().join("/") : "");
  const rows = (entries, label) => entries.map((entry) => `<li>${escapeHtml(label)} n° ${escapeHtml(entry.number)} du ${escapeHtml(day(entry.date))} · ${entry.totalTtc === null ? "montant non lu" : escapeHtml(formatDh(entry.totalTtc))}${entry.stageLabel ? ` · <span class="tag">${escapeHtml(entry.stageLabel)}</span>` : ""}</li>`).join("");
  const field = (name, label, value, type = "text") => `<label>${escapeHtml(label)}<input name="${name}" type="${type}" value="${escapeHtml(value ?? "")}"></label>`;
  clientsDetail.innerHTML = `<article class="approval-card"><h3>${escapeHtml(`${client.reference} · ${client.name}`)}</h3>
    <p><span class="tag ${client.status === "client" ? "ok" : "info"}">${escapeHtml(client.statusLabel)}</span>
      ${[phoneText(client.phone), client.email, [client.address, client.city].filter(Boolean).join(", "), client.ice && `ICE ${client.ice}`, client.sourceLabel && `venu par ${client.sourceLabel}`, client.seller && `suivi par ${client.seller}`, client.prospect && `fiche réseaux ${client.prospect}`].filter(Boolean).map(escapeHtml).join(" · ")}</p>
    <p class="muted">Commandé ${escapeHtml(formatDh(client.totals.ordered))} · facturé ${escapeHtml(formatDh(client.totals.invoiced))} (avoirs déduits)${client.lastDocument ? ` · dernier document le ${escapeHtml(day(client.lastDocument))}` : ""}</p>
    ${client.quotes.length + client.orders.length + client.invoices.length > 0 ? `<ul class="summary-list">${rows(client.quotes, "Devis")}${rows(client.orders, "BC")}${rows(client.invoices, "Facture")}</ul>` : `<p class="muted">Aucun document émis à ce nom.</p>`}
    ${client.note ? `<p><b>Note :</b> ${escapeHtml(client.note)}</p>` : ""}
    <p><b>Langue de réponse :</b> ${client.replyLanguage ? `<span class="tag info">${escapeHtml(client.replyLanguageLabel)}</span> <small class="muted">${client.replyLanguageChosen ? "choisie par la direction" : "celle de ses messages WhatsApp"}</small>` : '<span class="muted">pas encore connue : français</span>'}</p>
    <p><b>Prospection (loi 09-08) :</b> <span class="tag ${client.marketingConsent?.value === "refuse" ? "warning" : ""}">${escapeHtml(client.consentLabel)}</span>${client.marketingConsent ? ` <small class="muted">${escapeHtml(client.marketingConsent.source)}, noté le ${escapeHtml(day(client.marketingConsent.at))}</small>` : ""}</p>
    <form data-client-consent="${escapeHtml(client.reference)}" class="register-form"><label>Ce que la personne a dit<select name="consent"><option value="accepte">Accepte de recevoir les offres</option><option value="refuse">Refuse toute prospection</option></select></label><label>Comment elle l'a dit<input name="source" required maxlength="200" placeholder="par WhatsApp le 10/12, au showroom…"></label><button type="submit" class="secondary">Noter</button></form>
    <p><button type="button" class="secondary" data-client-personal-data="${escapeHtml(client.reference)}">${icon("file")}Extraire ses données</button> <small class="muted">Direction : le fichier à remettre à la personne qui demande à lire ses données.</small></p>
    <details class="mail-send" data-client-channels="${escapeHtml(client.reference)}"><summary>${icon("history")}Tous les échanges (WhatsApp, e-mail, réseaux)</summary><div data-client-channels-body><p class="muted">Ouvrez pour charger.</p></div></details>
    ${seesWhatsApp() && client.phone ? `<details class="mail-send" data-client-exchanges-panel><summary>${icon("chat")}Échanges WhatsApp</summary><div data-client-exchanges="${escapeHtml(client.reference)}"><p class="muted">Chargement…</p></div></details>` : ""}
    <details class="mail-send"><summary>${icon("history")}Historique (${client.history.length})</summary><ul class="summary-list">${[...client.history].reverse().map((entry) => `<li><small class="muted">${escapeHtml(day(entry.at))} · ${escapeHtml(entry.by)}</small> ${escapeHtml(entry.text)}</li>`).join("")}</ul></details>
    <form data-client-note="${escapeHtml(client.reference)}" class="register-form"><label>Noter ce qui a été dit<input name="note" required maxlength="2000" placeholder="Rappeler lundi, veut le lit en blanc…"></label><button type="submit" class="secondary">Noter</button></form>
    <details class="mail-send"><summary>${icon("wrench")}Modifier la fiche</summary>
      <form data-client-edit="${escapeHtml(client.reference)}">
        ${field("name", "Nom", client.name)}${field("phone", "Téléphone", client.phone)}${field("email", "E-mail", client.email, "email")}${field("city", "Ville", client.city)}${field("address", "Adresse", client.address)}${field("ice", "ICE", client.ice)}${field("seller", "Suivi par", client.seller)}
        <label>Statut<select name="status">${["prospect", "client", "inactif"].map((status) => `<option value="${status}" ${status === client.status ? "selected" : ""}>${status}</option>`).join("")}</select></label>
        <label>Lui répondre en<select name="language">${[["-", "la langue de ses messages"], ["fr", "français"], ["darija", "darija (lettres latines)"], ["arabe", "darija ou arabe (lettres arabes)"], ["autre", "autre langue"]].map(([value, label]) => `<option value="${value}" ${value === (client.language || "-") ? "selected" : ""}>${label}</option>`).join("")}</select></label>
        <p class="muted">Un champ vidé reste tel quel ; tapez « - » pour l'effacer.</p>
        <button type="submit">Enregistrer</button>
      </form>
    </details>
  </article>`;
}

async function refreshAdmin() {
  try {
    const response = await fetch("/api/admin", { headers: await authHeaders() });
    if (!response.ok) {
      throw new Error("Impossible de charger le registre administratif.");
    }
    renderAdmin(await response.json());
  } catch (error) {
    adminBody.innerHTML = card("Administratif indisponible", escapeHtml(error.message), "warning");
  }
}

function renderAdmin({ overview, letterhead = [], canDecide }) {
  adminLetterhead = letterhead;
  adminMail = overview.mail;
  const late = overview.deadlines.filter((deadline) => deadline.days < 0);
  const soon = overview.deadlines.filter((deadline) => deadline.days >= 0 && deadline.days <= 30);
  const toAnswer = overview.mail.filter((mail) => mail.status === "a_traiter");
  const drafts = overview.mail.filter((mail) => mail.status === "brouillon");
  adminCount.textContent = String(overview.alerts.length);
  adminCount.hidden = overview.alerts.length === 0;
  if (overview.suppliers.length + overview.contracts.length + overview.deadlines.length + overview.mail.length === 0) {
    adminStats.innerHTML = "";
    adminBody.innerHTML = `
      <div class="all-clear">
        <span class="badge">${icon("folder")}</span>
        <h3>Registre administratif vide</h3>
        <p>Dites au Gérant vos fournisseurs, vos contrats (bail, assurance, leasing…) et vos échéances régulières : « la TVA chaque mois avant le 20 », « l'assurance de l'atelier se renouvelle le 01/01, préavis de 2 mois ».</p>
      </div>
    `;
    return;
  }
  const tiles = [
    ["Échéances en retard", late.length, "à régler"],
    ["Échéances", soon.length, "dans les 30 jours"],
    ["Courriers à traiter", toAnswer.length, drafts.length > 0 ? `${drafts.length} brouillon${drafts.length > 1 ? "s" : ""} à relire` : "reçus"],
    ["Contrats", overview.contracts.length, "en cours"]
  ];
  adminStats.innerHTML = tiles.map(([label, value, hint], index) => `
    <div class="stat-tile ${index === 0 && value > 0 ? "is-alert" : ""}">${tileIcon(label)}<strong>${value}</strong><span>${escapeHtml(label)}</span><small>${escapeHtml(hint)}</small></div>
  `).join("");
  const table = (head, rows) => `<div class="answer-table"><table><thead><tr>${head.map((value) => `<th>${escapeHtml(value)}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`;
  const sections = [];
  if (overview.alerts.length > 0) {
    sections.push(improvementSection("À traiter", "Elles sont aussi dans Amélioration, confiées à l'Administratif.", `<ul class="flex flex-col gap-1">${overview.alerts.map((alert) => `<li>${alert.severity === "haute" ? `<span class="tag warning">urgent</span> ` : ""}${escapeHtml(alert.text)}</li>`).join("")}</ul>`));
  }
  if (overview.deadlines.length > 0) {
    sections.push(improvementSection("Échéances", "Une échéance récurrente faite passe à sa date suivante. Les échéances fiscales et sociales se confirment avec le comptable.", table(
      ["Échéance", "Type", "Date", "Rythme", ""],
      overview.deadlines.map((deadline) => `<tr><td>${escapeHtml(deadline.title)} <small>n° ${deadline.number}</small>${deadline.note ? `<br><small>${escapeHtml(deadline.note)}</small>` : ""}</td><td>${escapeHtml(deadline.label)}</td><td>${formatIsoDay(deadline.due)}<br><small class="${deadline.days < 0 ? "text-danger" : ""}">${deadline.days < 0 ? `en retard de ${-deadline.days} j` : deadline.days === 0 ? "aujourd'hui" : `dans ${deadline.days} j`}</small></td><td>${escapeHtml(deadline.recurrenceLabel)}</td><td><button type="button" class="secondary" data-deadline-done="${deadline.number}">${icon("check")}Faite</button></td></tr>`)
    )));
  }
  if (overview.mail.length > 0) {
    sections.push(improvementSection("Courriers", canDecide ? "Le registre chrono des courriers reçus et envoyés. Un courrier préparé reste un brouillon : relisez-le, copiez-le avec l'en-tête, envoyez-le, puis notez-le envoyé." : "Le registre chrono des courriers. Les brouillons sont relus par la direction.", overview.mail.map((mail) => `
      <article class="rule-card">
        <p><strong>${escapeHtml(mail.chrono)}</strong> · ${mail.way === "entrant" ? "reçu de" : "pour"} <strong>${escapeHtml(mail.party)}</strong> le ${formatIsoDay(mail.date)} — ${escapeHtml(mail.subject)} <span class="tag ${mail.status === "a_traiter" || mail.status === "brouillon" ? "warning" : ""}">${escapeHtml(mail.label)}</span>${mail.reference ? ` <small>réf. ${escapeHtml(mail.reference)}</small>` : ""}${mail.replyBy && mail.status === "a_traiter" ? `<br><small>Réponse avant le ${formatIsoDay(mail.replyBy)}</small>` : ""}</p>
        ${mail.body ? `<details><summary>Lire le courrier</summary><div class="letter-preview">${letterhead.length > 0 ? `<p class="letter-head">${letterhead.map(escapeHtml).join("<br>")}</p>` : ""}<p>${escapeHtml(mail.body).replace(/\n/g, "<br>")}</p></div></details>` : ""}
        ${(mail.status === "a_traiter" || (mail.status === "brouillon" && canDecide)) ? `<div class="flex gap-2">${mail.body && canDecide ? `<button type="button" class="secondary" data-copy-letter="${mail.number}">${icon("file")}Copier</button>` : ""}<button type="button" data-mail-close="${mail.number}" data-way="${mail.way}">${icon("check")}${mail.way === "sortant" ? "Envoyé" : "Traité"}</button></div>` : ""}
      </article>
    `).join("")));
  }
  if (overview.contracts.length > 0) {
    sections.push(improvementSection("Contrats de l'entreprise", "Avec leur échéance et, pour une reconduction tacite, la dernière date pour résilier.", table(
      ["Contrat", "Partie", "Échéance", "Renouvellement", ...(canDecide ? ["Montant"] : [])],
      overview.contracts.map((contract) => `<tr><td>${escapeHtml(contract.title)} <small>n° ${contract.number} · ${escapeHtml(contract.label)}</small></td><td>${escapeHtml(contract.party || "—")}</td><td>${contract.currentEnd ? formatIsoDay(contract.currentEnd) : "—"}</td><td>${escapeHtml(contract.renewalLabel)}${contract.noticeBy ? `<br><small>résilier avant le ${formatIsoDay(contract.noticeBy)}</small>` : ""}</td>${canDecide ? `<td class="num">${contract.amount !== null ? `${formatDh(contract.amount)}${contract.period ? ` <small>${escapeHtml(contract.period)}</small>` : ""}` : "—"}</td>` : ""}</tr>`)
    )));
  }
  if (overview.suppliers.length > 0) {
    sections.push(improvementSection("Fournisseurs", "Leurs coordonnées et conditions, telles que la direction les a données.", table(
      ["Fournisseur", "Activité", "Contact", "Conditions"],
      overview.suppliers.map((supplier) => `<tr><td>${escapeHtml(supplier.name)}${supplier.ice ? `<br><small>ICE ${escapeHtml(supplier.ice)}</small>` : ""}</td><td>${escapeHtml(supplier.trade || "—")}</td><td>${[supplier.contact, supplier.phone, supplier.email].filter(Boolean).map(escapeHtml).join("<br>") || "—"}</td><td>${escapeHtml(supplier.terms || "—")}${supplier.note ? `<br><small>${escapeHtml(supplier.note)}</small>` : ""}</td></tr>`)
    )));
  }
  adminBody.innerHTML = sections.join("");
}

// --- Abonnements view (the cockpit that sells the SaaS) -----------------------------
// The client companies, the month's invoices to issue under H-KIDS' series,
// the unpaid ones with their reminder ready to copy, and the suspensions to
// decide. Each invoice is shown with its number before it is issued.
const saasStats = document.querySelector("#saas-stats");
const saasBody = document.querySelector("#saas-body");
const saasCount = document.querySelector("#saas-count");
const SAAS_PLANS = Object.freeze({ starter: "Essentiel", business: "Business", enterprise: "Entreprise" });
document.querySelector("#refresh-saas").addEventListener("click", () => refreshSaas());

const saasInvoiceUrl = (button) => `/api/saas/invoices/${encodeURIComponent(button.dataset.slug)}/${encodeURIComponent(button.dataset.period)}`;

saasBody.addEventListener("click", async (event) => {
  const button = event.target.closest?.("[data-saas-action]");
  if (!button) {
    return;
  }
  const action = button.dataset.saasAction;
  button.disabled = true;
  try {
    if (action === "sync") {
      const result = await postJson("/api/saas/sync", {});
      showToast(`Portail suivi : ${result.companies} entreprise(s), ${result.changes.length} changement(s), ${result.prepared.length} facture(s) préparée(s).`);
    }
    if (action === "suspend") {
      if (!globalThis.confirm?.(`Suspendre ${button.dataset.name} pour impayé ? Son cockpit passe en lecture seule ; ses données sont gardées et tout revient dès le paiement.`)) {
        button.disabled = false;
        return;
      }
      await postJson(`/api/saas/clients/${encodeURIComponent(button.dataset.slug)}/suspend`, {});
      showToast(`${button.dataset.name} suspendue.`);
    }
    if (action === "cycle") {
      if (button.dataset.cycle === "annuel") {
        if (!globalThis.confirm?.(`Repasser ${button.dataset.name} en facturation mensuelle ? L'année déjà facturée reste acquise : les factures mensuelles reprennent après elle.`)) {
          button.disabled = false;
          return;
        }
        await postJson(`/api/saas/clients/${encodeURIComponent(button.dataset.slug)}/cycle`, { cycle: "mensuel" });
        showToast(`${button.dataset.name} : facturation mensuelle.`);
      } else {
        const yearly = globalThis.prompt?.(`Prix annuel HT de ${button.dataset.name}, en DH (douze mois au prix mensuel : ${Number(button.dataset.monthly) * 12}) :`, String(Number(button.dataset.monthly) * 12));
        if (!yearly) {
          button.disabled = false;
          return;
        }
        await postJson(`/api/saas/clients/${encodeURIComponent(button.dataset.slug)}/cycle`, { cycle: "annuel", yearlyPriceHt: yearly.trim() });
        showToast(`${button.dataset.name} : facturation annuelle. Sa facture de l'année est à émettre.`);
      }
    }
    if (action === "prepare") {
      const { prepared } = await postJson("/api/saas/prepare", {});
      showToast(prepared.length > 0 ? `${prepared.length} facture(s) du mois préparée(s).` : "Toutes les factures du mois sont déjà préparées.");
    }
    if (action === "issue") {
      const preview = await postJson(`${saasInvoiceUrl(button)}/preview`, {});
      const line = preview.document.items[0];
      const confirmed = globalThis.confirm?.(`Émettre la facture n° ${preview.number} ?\n\n${preview.document.client.name}\n${line.designation}\n${formatDh(preview.document.totals.totalHt)} HT + TVA ${formatDh(preview.document.totals.tva)} = ${formatDh(preview.document.totals.totalTtc)} TTC\n${preview.document.payment.terms}\n\nUne facture émise ne s'efface pas : elle se corrige par un avoir.`);
      if (!confirmed) {
        button.disabled = false;
        return;
      }
      await postJson(`${saasInvoiceUrl(button)}/issue`, { number: preview.number });
      showToast(`Facture n° ${preview.number} émise. Elle est dans Documents, à envoyer au client.`);
    }
    if (action === "paid") {
      const day = globalThis.prompt?.("Date du virement reçu (JJ/MM/AAAA) :", new Intl.DateTimeFormat("fr-FR").format(new Date()));
      if (!day) {
        button.disabled = false;
        return;
      }
      const paid = await postJson(`${saasInvoiceUrl(button)}/paid`, { paidOn: day.trim() });
      showToast(paid.portal?.changed ? "Paiement noté : l'entreprise est de nouveau active sur le portail." : "Paiement noté.");
    }
    if (action === "card-link-save") {
      const made = await postJson(`${saasInvoiceUrl(button)}/payment-link`, { saveCard: true });
      await globalThis.navigator?.clipboard?.writeText(made.url);
      showToast(`Lien copié${made.testMode ? " (mode test Stripe)" : ""} : la page de paiement demande aussi au client s'il accepte que sa carte soit gardée pour les prochaines factures.`);
    }
    if (action === "charge-card") {
      if (!globalThis.confirm?.(`Prélever ${button.dataset.amount} sur la carte que ${button.dataset.name} a accepté de garder, pour la facture n° ${button.dataset.number} ?`)) {
        button.disabled = false;
        return;
      }
      await postJson(`${saasInvoiceUrl(button)}/charge-card`, {});
      showToast(`Facture n° ${button.dataset.number} payée par la carte gardée.`);
    }
    if (action === "forget-card") {
      if (!globalThis.confirm?.(`Oublier la carte gardée de ${button.dataset.name} ? Ses prochaines factures se régleront par virement ou par lien.`)) {
        button.disabled = false;
        return;
      }
      await postJson(`/api/saas/clients/${encodeURIComponent(button.dataset.slug)}/forget-card`, {});
      showToast("Carte oubliée ici. Pour l'effacer aussi chez Stripe, supprimez-la dans votre tableau de bord Stripe.");
    }
    if (action === "card-link") {
      const made = button.dataset.url ? { url: button.dataset.url } : await postJson(`${saasInvoiceUrl(button)}/payment-link`, {});
      await globalThis.navigator?.clipboard?.writeText(made.url);
      showToast(`Lien de paiement par carte copié${made.testMode ? " (mode test Stripe)" : ""} : envoyez-le au client. Payé, la facture se marque seule.`);
    }
    if (action === "copy-reminder") {
      await globalThis.navigator?.clipboard?.writeText(button.dataset.text);
      await postJson(`${saasInvoiceUrl(button)}/reminder`, { step: button.dataset.step });
      showToast("Relance copiée : collez-la dans l'e-mail ou le WhatsApp du client.");
    }
    if (action === "copy-text") {
      await globalThis.navigator?.clipboard?.writeText(button.dataset.text);
      showToast("Message copié : envoyez-le vous-même à l'entreprise.");
    }
    if (action === "copy-command") {
      await globalThis.navigator?.clipboard?.writeText(button.dataset.text);
      showToast("Commande copiée : à lancer sur le serveur, depuis le dossier d'installation.");
    }
  } catch (error) {
    showToast(error.message, "warn");
  }
  await refreshSaas();
});

saasBody.addEventListener("submit", async (event) => {
  const details = event.target.closest?.("[data-saas-details]");
  if (details) {
    event.preventDefault();
    const value = (name) => details.querySelector(`[name='${name}']`)?.value ?? "";
    try {
      await postJson(`/api/saas/clients/${encodeURIComponent(details.dataset.saasDetails)}/details`, { address: value("address"), ice: value("ice"), email: value("email"), ...(details.querySelector("[name='priceHt']") ? { priceHt: value("priceHt") } : {}) });
      showToast("Coordonnées de facturation enregistrées : sa facture du mois est préparée.");
      await refreshSaas();
    } catch (error) {
      showToast(error.message, "warn");
    }
    return;
  }
  const formNode = event.target.closest?.("[data-saas-client-form]");
  if (!formNode) {
    return;
  }
  event.preventDefault();
  const read = (name) => formNode.querySelector(`[name='${name}']`)?.value ?? "";
  try {
    const since = read("since");
    await postJson("/api/saas/clients", {
      slug: read("slug"), name: read("name"), address: read("address"), plan: read("plan"), priceHt: read("priceHt"),
      ice: read("ice"), email: read("email"), since: since ? since.split("-").reverse().join("/") : ""
    });
    showToast("Entreprise cliente ajoutée.");
    await refreshSaas();
  } catch (error) {
    showToast(error.message, "warn");
  }
});

async function refreshSaas() {
  try {
    const response = await fetch("/api/saas", { headers: await authHeaders() });
    if (!response.ok) {
      throw new Error((await response.json().catch(() => ({}))).error ?? "Impossible de charger les abonnements.");
    }
    const payload = await response.json();
    renderSaas(payload.overview, { portalLinked: payload.portalLinked === true, cardPayments: payload.cardPayments ?? null });
  } catch (error) {
    saasStats.innerHTML = "";
    saasBody.innerHTML = card("Abonnements indisponibles", escapeHtml(error.message), "warning");
  }
}

function renderSaas(overview, { portalLinked = false, cardPayments = null } = {}) {
  const toComplete = overview.clients.filter((client) => client.missing?.length > 0 && client.status !== "resilie");
  const pending = overview.toIssue.length + overview.unpaid.filter((invoice) => invoice.reminderDue !== null).length + overview.toSuspend.length + toComplete.length;
  saasCount.textContent = String(pending);
  saasCount.hidden = pending === 0;
  const tiles = [
    ["Revenu mensuel", formatDh(overview.monthlyHt), `HT · ${formatDh(overview.yearlyHt)} sur un an`],
    ["Entreprises actives", overview.activeCount, Object.entries(SAAS_PLANS).map(([id, label]) => `${overview.byPlan[id] ?? 0} ${label}`).join(" · ")],
    ["À encaisser", formatDh(overview.unpaidTtc), "TTC, factures émises"],
    ["En retard", formatDh(overview.lateTtc), "TTC, échéance passée"]
  ];
  saasStats.innerHTML = tiles.map(([label, value, hint], index) => `
    <div class="stat-tile ${index === 3 && overview.lateTtc > 0 ? "is-alert" : ""}">${tileIcon(label)}<strong>${escapeHtml(String(value))}</strong><span>${escapeHtml(label)}</span><small>${escapeHtml(hint)}</small></div>
  `).join("");
  const table = (head, rows) => `<div class="answer-table"><table><thead><tr>${head.map((value) => `<th>${escapeHtml(value)}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`;
  const data = (entry) => `data-slug="${escapeHtml(entry.slug)}" data-period="${escapeHtml(entry.period)}"`;
  const sections = [];

  // The companies of the portal come here on their own every six hours.
  sections.push(portalLinked
    ? `<p class="muted">Les entreprises du portail, leur offre et leur état arrivent ici seules toutes les six heures. <button type="button" class="secondary" data-saas-action="sync">${icon("refresh")}Suivre le portail maintenant</button></p>`
    : `<p class="muted">Lien avec le portail non configuré (PORTAL_URL et PLATFORM_BILLING_KEY) : les entreprises s'ajoutent à la main.</p>`);

  if (toComplete.length > 0) {
    sections.push(improvementSection("À compléter avant facturation", "Une entreprise venue du portail arrive sans son adresse de siège ni son ICE : sa facture ne se prépare qu'une fois complétée.",
      toComplete.map((client) => `
        <form class="rule-card" data-saas-details="${escapeHtml(client.slug)}">
          <p><strong>${escapeHtml(client.name)}</strong> (${escapeHtml(client.slug)}, offre ${escapeHtml(client.planLabel)}) · manque : ${escapeHtml(client.missing.join(", "))}</p>
          <label class="wide">Adresse du siège<input name="address" value="${escapeHtml(client.address ?? "")}" required></label>
          <label>ICE<input name="ice" inputmode="numeric" value="${escapeHtml(client.ice ?? "")}"></label>
          <label>E-mail de facturation<input name="email" type="email" value="${escapeHtml(client.email ?? "")}"></label>
          ${client.missing.includes("prix mensuel") ? '<label>Prix HT / mois<input name="priceHt" inputmode="decimal" required></label>' : ""}
          <div class="flex gap-2"><button type="submit">${icon("check")}Enregistrer</button></div>
        </form>`).join("")));
  }

  sections.push(improvementSection("Factures à émettre", "Préparées le 1er du mois pour chaque entreprise active. Vous voyez le numéro et le montant avant d'émettre.",
    overview.toIssue.length > 0
      ? overview.toIssue.map((entry) => `
        <article class="rule-card">
          <p><strong>${escapeHtml(entry.name)}</strong> : ${entry.cycle === "annuel" ? "abonnement annuel" : entry.cycle === "complement" ? "compléments à l'abonnement annuel" : "abonnement"} ${escapeHtml(entry.plan)}, ${entry.cycle === "annuel" ? "douze mois à partir de " : ""}${escapeHtml(entry.month)}, ${escapeHtml(formatDh(entry.totalHt))} HT (${escapeHtml(formatDh(entry.totalTtc))} TTC)</p>
          <div class="flex gap-2"><button type="button" data-saas-action="issue" ${data(entry)}>${icon("check")}Voir le numéro et émettre</button></div>
        </article>`).join("")
      : `<p class="muted">Rien à émettre. <button type="button" class="secondary" data-saas-action="prepare">${icon("refresh")}Préparer les factures du mois</button></p>`));

  if (overview.unpaid.length > 0) {
    sections.push(improvementSection("Factures impayées", `Échéance à ${overview.settings.dueDays} jours. Une relance est proposée ${overview.settings.reminderDays.map((day) => `à J+${day}`).join(" et ")} après l'échéance : copiez-la et envoyez-la vous-même.`,
      overview.unpaid.map((invoice) => `
        <article class="rule-card ${invoice.daysLate > 0 ? "is-alert" : ""}">
          <p><strong>${escapeHtml(invoice.name)}</strong> : facture n° ${escapeHtml(invoice.number)} du ${formatIsoDay(invoice.date)}, ${escapeHtml(invoice.month)}, ${escapeHtml(formatDh(invoice.totalTtc))} TTC · ${invoice.daysLate > 0 ? `<strong>${invoice.daysLate} jour(s) de retard</strong>` : `à payer avant le ${formatIsoDay(invoice.dueDate)}`}${invoice.remindersSent.length > 0 ? ` · relancée ${invoice.remindersSent.map((day) => `J+${day}`).join(", ")}` : ""}</p>
          <div class="flex flex-wrap gap-2">
            <button type="button" data-saas-action="paid" ${data(invoice)}>${icon("check")}Virement reçu</button>
            ${cardPayments && invoice.cardSaved ? `<button type="button" data-saas-action="charge-card" data-name="${escapeHtml(invoice.name)}" data-number="${escapeHtml(invoice.number)}" data-amount="${escapeHtml(formatDh(invoice.totalTtc))} TTC" ${data(invoice)}>${icon("check")}Prélever la carte gardée</button>` : ""}
            ${cardPayments && !invoice.cardSaved && !invoice.paymentUrl ? `<button type="button" class="secondary" data-saas-action="card-link-save" ${data(invoice)}>${icon("link")}Lien de paiement qui propose de garder la carte</button>` : ""}
            ${cardPayments ? `<button type="button" class="secondary" data-saas-action="card-link" ${invoice.paymentUrl ? `data-url="${escapeHtml(invoice.paymentUrl)}"` : ""} ${data(invoice)}>${icon("link")}${invoice.paymentUrl ? "Copier le lien de paiement par carte" : "Lien de paiement par carte"}${cardPayments.testMode ? " (test)" : ""}</button>` : ""}
            ${invoice.reminderDue !== null ? `<button type="button" class="secondary" data-saas-action="copy-reminder" data-step="${invoice.reminderDue}" data-text="${escapeHtml(invoice.reminderText)}" ${data(invoice)}>${icon("send")}Copier la relance J+${invoice.reminderDue}</button>` : ""}
          </div>
        </article>`).join("")));
  }

  if (overview.toSuspend.length > 0) {
    sections.push(improvementSection("Suspensions à décider", `Impayé depuis plus de ${overview.settings.suspendAfterDays} jours après l'échéance. La suspension met le cockpit du client en lecture seule ; ses données restent intactes et exportables.`,
      overview.toSuspend.map((entry) => `
        <article class="rule-card is-alert">
          ${entry.source === "portail"
            ? `<p><strong>${escapeHtml(entry.name)}</strong> · venue du portail : la suspension s'y applique et met son cockpit en lecture seule.</p>
          <div class="flex gap-2"><button type="button" class="secondary" data-saas-action="suspend" data-slug="${escapeHtml(entry.slug)}" data-name="${escapeHtml(entry.name)}">${icon("x")}Suspendre</button></div>`
            : `<p><strong>${escapeHtml(entry.name)}</strong> · sur le serveur : <code>${escapeHtml(entry.command)}</code></p>
          <div class="flex gap-2"><button type="button" class="secondary" data-saas-action="copy-command" data-text="${escapeHtml(entry.command)}">${icon("link")}Copier la commande</button></div>`}
        </article>`).join("")));
  }

  if ((overview.renewals ?? []).length > 0) {
    sections.push(improvementSection("Abonnements annuels à renouveler", "L'année payée se termine. La facture des douze mois suivants se prépare seule le mois d'après ; prévenez l'entreprise avant.",
      overview.renewals.map((entry) => `
        <article class="rule-card">
          <p><strong>${escapeHtml(entry.name)}</strong> : payé jusqu'à fin ${escapeHtml(entry.untilLabel)}, renouvellement à ${escapeHtml(formatDh(entry.yearlyPriceHt))} HT.</p>
          <div class="flex gap-2"><button type="button" class="secondary" data-saas-action="copy-text" data-text="${escapeHtml(entry.text)}">${icon("link")}Copier le message à lui envoyer</button></div>
        </article>`).join("")));
  }

  sections.push(improvementSection("Entreprises clientes", "Le nom légal et l'adresse du siège sont ceux imprimés sur leurs factures.",
    overview.clients.length > 0
      ? table(["Entreprise", "Identifiant", "Offre", "Prix HT", "Depuis", "Statut", "Impayé TTC"], overview.clients.map((client) => `<tr><td>${escapeHtml(client.name)}</td><td>${escapeHtml(client.slug)}</td><td>${escapeHtml(client.planLabel)}</td><td class="num">${client.cycle === "annuel" ? `${escapeHtml(formatDh(client.yearlyPriceHt))} / an${client.coveredUntil ? `<br><small>facturé jusqu'à ${escapeHtml(client.coveredUntil.split("-").reverse().join("/"))}</small>` : ""}` : `${escapeHtml(formatDh(client.priceHt))} / mois`}<br><button type="button" class="secondary" data-saas-action="cycle" data-slug="${escapeHtml(client.slug)}" data-name="${escapeHtml(client.name)}" data-cycle="${client.cycle}" data-monthly="${client.priceHt}">${client.cycle === "annuel" ? "Passer en mensuel" : "Passer en annuel"}</button>${client.cardSaved ? `<br><small>carte gardée chez Stripe</small> <button type="button" class="secondary" data-saas-action="forget-card" data-slug="${escapeHtml(client.slug)}" data-name="${escapeHtml(client.name)}">L'oublier</button>` : ""}</td><td>${formatIsoDay(client.since)}</td><td>${escapeHtml(client.status)}${client.source === "portail" ? " · portail" : ""}${client.missing?.length ? " · à compléter" : ""}</td><td class="num">${client.unpaidTtc > 0 ? escapeHtml(formatDh(client.unpaidTtc)) : "—"}</td></tr>`))
      : `<p class="muted">Aucune entreprise cliente pour l'instant.</p>`));

  sections.push(`
    <details class="task-assign panel">
      <summary>Ajouter une entreprise cliente</summary>
      <form data-saas-client-form>
        <label>Identifiant<input name="slug" required pattern="[a-z0-9][a-z0-9\\-]{1,29}" placeholder="celui de son cockpit (tenant.sh)"></label>
        <label class="wide">Nom légal<input name="name" required placeholder="tel qu'au registre du commerce"></label>
        <label class="wide">Adresse du siège<input name="address" required></label>
        <label>Offre<select name="plan">${Object.entries(SAAS_PLANS).map(([id, label]) => `<option value="${id}">${label}</option>`).join("")}</select></label>
        <label>Prix HT / mois<input name="priceHt" inputmode="decimal" placeholder="celui de l'offre"></label>
        <label>Début<input name="since" type="date"></label>
        <label>ICE<input name="ice" inputmode="numeric"></label>
        <label>E-mail de facturation<input name="email" type="email"></label>
        <button type="submit" class="primary">${icon("plus")}Ajouter</button>
      </form>
    </details>
  `);
  saasBody.innerHTML = sections.join("");
}

// --- Continuous improvement view -------------------------------------------------
// The anomalies, what caused them, and the rules that keep them from coming
// back: proposed by the agent in charge, in force once the direction says so.
const IMPROVEMENT_FILTERS = Object.freeze([
  { id: "decide", label: "À valider", hint: "règles proposées par les agents" },
  { id: "analyse", label: "À analyser", hint: "en attente de leur cause" },
  { id: "open", label: "Anomalies ouvertes", hint: "pas encore levées" },
  { id: "rules", label: "Règles en vigueur", hint: "données aux agents à chaque mission" },
  { id: "tasks", label: "Tâches", hint: "le registre, statut par statut" }
]);
const improvementStats = document.querySelector("#improvement-stats");
const improvementList = document.querySelector("#improvement-list");
const improvementCount = document.querySelector("#improvement-count");
const improvementView = { data: null, filter: null, busy: new Set(), finishing: null, register: { status: "", agent: "", late: false } };
const pilotTiles = document.querySelector("#pilot-tiles");
const pilotInsights = document.querySelector("#pilot-insights");
const pilotPeriodForm = document.querySelector("#pilot-period");
document.querySelector("#refresh-improvement").addEventListener("click", () => refreshImprovement());
pilotPeriodForm.addEventListener("submit", (event) => {
  event.preventDefault();
  refreshPilot();
});

// --- Budgets (Caisse view) ----------------------------------------------------
// The direction's budgets read against the cash book: the month by category,
// each purchase order, and the cash forecast against the minimum. The
// direction sets them here or by telling the Director.
const budgetLines = document.querySelector("#budget-lines");
const budgetSettings = document.querySelector("#budget-settings");
const budgetForm = document.querySelector("#budget-form");
const budgetMonthlyFields = document.querySelector("#budget-monthly-fields");

budgetForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const value = (name) => budgetForm.querySelector(`[name='${name}']`)?.value ?? "";
  const monthly = Object.fromEntries([...budgetMonthlyFields.querySelectorAll("input[data-category]")].map((input) => [input.dataset.category, input.value]));
  const body = { monthly, cashFloor: value("cashFloor") };
  if (value("orderNumber").trim()) {
    body.orders = { [value("orderNumber").trim()]: value("orderBudget") };
  }
  try {
    const response = await fetch("/api/budgets", { method: "PUT", headers: { "content-type": "application/json", ...(await authHeaders()) }, body: JSON.stringify(body) });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload.error ?? "Les budgets n'ont pas été enregistrés.");
    }
    budgetForm.querySelector("[name='orderNumber']").value = "";
    budgetForm.querySelector("[name='orderBudget']").value = "";
    showToast("Budgets enregistrés : les alertes sont recalculées.");
    renderBudgets(payload);
  } catch (error) {
    showToast(error.message, "warn");
  }
});

async function refreshBudgets() {
  try {
    const response = await fetch("/api/budgets", { headers: await authHeaders() });
    if (!response.ok) {
      throw new Error("Impossible de charger les budgets.");
    }
    renderBudgets(await response.json());
  } catch (error) {
    budgetLines.innerHTML = card("Budgets indisponibles", escapeHtml(error.message), "warning");
  }
}

const MONTH_NAMES = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];

function budgetRow(label, spent, budget, percent, over, masked = false) {
  const width = Math.min(100, Math.max(0, percent ?? (over ? 100 : 0)));
  return `
    <li class="budget-row ${over ? "is-over" : ""}">
      <div class="budget-row-head"><span>${label}</span><span class="num">${masked ? "réservé à la direction" : `${formatDh(spent)} / ${formatDh(budget)}${percent !== null ? ` · ${String(percent).replace(".", ",")} %` : ""}`}${over ? ` <span class="tag warning">dépassé</span>` : ""}</span></div>
      ${masked ? "" : `<div class="budget-bar" role="presentation"><span style="width:${width}%"></span></div>`}
    </li>`;
}

function renderBudgets({ status, categories, canDecide }) {
  const month = `${MONTH_NAMES[Number(status.month.slice(5, 7)) - 1]} ${status.month.slice(0, 4)}`;
  const parts = [];
  parts.push(status.categories.length > 0
    ? `<h3>Mois de ${escapeHtml(month)}</h3><ul>${status.categories.map((line) => budgetRow(escapeHtml(line.label), line.spent, line.budget, line.percent, line.over, line.masked)).join("")}</ul>`
    : `<p class="muted">Aucun budget mensuel fixé${canDecide ? " : ouvrez « Fixer les budgets » ou dites-le au Gérant (« budget transport 3 000 DH par mois »)" : ""}.</p>`);
  if (status.orders.length > 0) {
    parts.push(`<h3>Bons de commande</h3><ul>${status.orders.map((line) => budgetRow(`BC n° ${escapeHtml(line.number)}${line.client ? ` · ${escapeHtml(line.client)}` : ""}`, line.spent, line.budget, line.percent, line.over)).join("")}</ul>`);
  }
  const cash = status.cash;
  parts.push(`<h3>Trésorerie</h3><p class="budget-cash ${cash.below ? "is-over" : ""}">${cash.hasBook
    ? `Solde du jour ${formatDh(cash.balance)} · au plus bas ${formatDh(cash.lowest.balance)} le ${formatIsoDay(cash.lowest.day)} sur les ${cash.days} prochains jours · minimum ${cash.floor !== null ? formatDh(cash.floor) : "non fixé (alerte sous zéro)"}${cash.below ? ` <span class="tag warning">insuffisante</span>` : ""}`
    : "Le journal de caisse est vide : pas encore de prévision."}</p>`);
  budgetLines.innerHTML = parts.join("");
  budgetSettings.hidden = !canDecide;
  if (canDecide) {
    const set = Object.fromEntries(status.categories.map((line) => [line.category, line.budget]));
    budgetMonthlyFields.innerHTML = Object.entries(categories).map(([id, label]) => `
      <label>${escapeHtml(label)}<span class="input-unit"><input data-category="${escapeHtml(id)}" type="number" min="0" step="100" inputmode="decimal" value="${set[id] ?? ""}"><small>DH</small></span></label>
    `).join("");
    const floor = budgetForm.querySelector("[name='cashFloor']");
    if (document.activeElement !== floor) {
      floor.value = cash.floor ?? "";
    }
  }
}

// The direction's commercial rules, which the commercial alerts follow.
const commercialRulesForm = document.querySelector("#commercial-rules-form");
const commercialRulesSummary = document.querySelector("#commercial-rules-summary");
const COMMERCIAL_RULE_NAMES = Object.freeze(["validityDays", "maxDiscountPercent", "marginFloorPercent", "confirmationDays"]);
commercialRulesForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const body = Object.fromEntries(COMMERCIAL_RULE_NAMES.map((name) => [name, commercialRulesForm.querySelector(`[name='${name}']`)?.value ?? ""]));
  try {
    const response = await fetch("/api/commercial/rules", { method: "PUT", headers: { "content-type": "application/json", ...(await authHeaders()) }, body: JSON.stringify(body) });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload.error ?? "Les règles n'ont pas été enregistrées.");
    }
    showToast("Règles commerciales enregistrées : les alertes sont recalculées.");
  } catch (error) {
    showToast(error.message, "warn");
  }
  await refreshImprovement();
});

async function refreshCommercialRules() {
  try {
    const response = await fetch("/api/commercial/rules", { headers: await authHeaders() });
    if (!response.ok) {
      return;
    }
    const { rules } = await response.json();
    for (const name of COMMERCIAL_RULE_NAMES) {
      const field = commercialRulesForm.querySelector(`[name='${name}']`);
      if (field && document.activeElement !== field) {
        field.value = Number.isFinite(rules[name]) ? String(rules[name]) : "";
      }
    }
    const set = [
      Number.isFinite(rules.validityDays) ? `devis valable ${rules.validityDays} j` : "",
      Number.isFinite(rules.maxDiscountPercent) ? `remise ≤ ${rules.maxDiscountPercent} %` : "",
      Number.isFinite(rules.marginFloorPercent) ? `marge ≥ ${rules.marginFloorPercent} %` : "",
      Number.isFinite(rules.confirmationDays) ? `acompte sous ${rules.confirmationDays} j` : ""
    ].filter(Boolean);
    commercialRulesSummary.textContent = set.length > 0 ? set.join(" · ") : "aucune règle fixée";
  } catch {
    // The form stays as it is.
  }
}

// The clients' follow-ups the direction authorises (client-follow-ups.js).
const followUpRulesList = document.querySelector("#follow-up-rules-list");
const followUpRulesSummary = document.querySelector("#follow-up-rules-summary");
const FOLLOW_UP_STATUS_LABELS = Object.freeze({ a_relancer: "à relancer", plus_tard: "plus tard", plafond: "nombre maximal atteint", sans_numero: "pas de numéro sur la fiche", regle_inactive: "règle arrêtée" });
const frenchDay = (day) => (day ? String(day).split("-").reverse().join("/") : "");

function followUpRuleForm(rule, canEdit) {
  const off = canEdit ? "" : " disabled";
  return `<form class="follow-up-rule" data-follow-up-rule="${escapeHtml(rule.kind)}">
    <h3>${escapeHtml(rule.label)} <small class="muted">${rule.active ? (rule.preauthorised ? `préautorisée jusqu'au ${escapeHtml(frenchDay(rule.until))}` : "à valider à chaque fois") : "arrêtée"}</small></h3>
    <div class="commercial-rules-form">
      <label class="follow-up-on"><span><input type="checkbox" name="active"${rule.active ? " checked" : ""}${off}> Relancer</span></label>
      <label>Première relance après<span class="input-unit"><input name="afterDays" type="number" min="1" max="90" step="1" inputmode="numeric" value="${rule.afterDays}"${off}><small>jours</small></span></label>
      <label>Puis tous les<span class="input-unit"><input name="everyDays" type="number" min="1" max="60" step="1" inputmode="numeric" value="${rule.everyDays}"${off}><small>jours</small></span></label>
      <label>Au plus<span class="input-unit"><input name="maxCount" type="number" min="1" max="5" step="1" inputmode="numeric" value="${rule.maxCount}"${off}><small>relances</small></span></label>
      <label>Envoi<select name="mode"${off}><option value="valider"${rule.mode === "valider" ? " selected" : ""}>à valider à chaque fois</option><option value="preautorise"${rule.mode === "preautorise" ? " selected" : ""}>préautorisé</option></select></label>
      <label>Jusqu'au<input name="until" type="date" value="${escapeHtml(rule.until ?? "")}"${off}></label>
      <label>Au plus par jour<span class="input-unit"><input name="dailyCap" type="number" min="1" max="30" step="1" inputmode="numeric" value="${rule.dailyCap}"${off}><small>envois</small></span></label>
    </div>
    <label class="follow-up-text">Texte envoyé<textarea name="text" rows="3" maxlength="1000"${off}>${escapeHtml(rule.text)}</textarea><small class="muted">Champs : {client}, {numero}, {date}, {objet}, {montant}, {entreprise}. Rien d'autre n'est ajouté.</small></label>
    ${canEdit ? '<button type="submit" class="secondary">Enregistrer</button>' : ""}
  </form>`;
}

function renderFollowUpRules({ rules, candidates, canEdit, stopped }) {
  const list = Object.values(rules);
  followUpRulesSummary.textContent = list.filter((rule) => rule.active).map((rule) => `${rule.label.toLowerCase()} : ${rule.preauthorised ? "préautorisée" : "à valider"}`).join(" · ") || "aucune relance automatique";
  const due = candidates.filter((entry) => entry.status !== "regle_inactive");
  followUpRulesList.innerHTML = `${stopped ? '<p class="follow-up-stopped">Arrêt général en cours : aucune relance ne part ni n\'est préparée.</p>' : ""}
    ${list.map((rule) => followUpRuleForm(rule, canEdit)).join("")}
    <h3>Prochaines relances</h3>
    ${due.length === 0 ? '<p class="muted">Aucune pour l\'instant.</p>' : `<ul class="follow-up-next">${due.map((entry) => `<li><span><strong>${escapeHtml(entry.sheet?.name ?? entry.client)}</strong> · ${entry.kind === "relance_devis" ? "devis" : "facture"} n° ${escapeHtml(entry.number)}</span><small>${escapeHtml(FOLLOW_UP_STATUS_LABELS[entry.status] ?? entry.status)}${entry.status === "plus_tard" && entry.nextOn ? ` : le ${escapeHtml(frenchDay(entry.nextOn))}` : ""} · ${entry.count} faite${entry.count > 1 ? "s" : ""}${entry.status === "a_relancer" ? ` · ${entry.mode === "preautorise" ? "partira seule" : "attendra la validation"}` : ""}</small></li>`).join("")}</ul>`}`;
}

async function refreshFollowUpRules() {
  try {
    const response = await fetch("/api/commercial/follow-up-rules", { headers: await authHeaders() });
    if (!response.ok) {
      document.querySelector("#follow-up-rules").hidden = true;
      return;
    }
    if (followUpRulesList.contains(document.activeElement)) {
      return;
    }
    renderFollowUpRules(await response.json());
  } catch {
    // The panel stays as it is.
  }
}

followUpRulesList.addEventListener("submit", async (event) => {
  const form = event.target.closest("[data-follow-up-rule]");
  if (!form) {
    return;
  }
  event.preventDefault();
  const field = (name) => form.querySelector(`[name='${name}']`);
  const body = { active: field("active").checked, mode: field("mode").value, until: field("until").value || null, text: field("text").value };
  for (const name of ["afterDays", "everyDays", "maxCount", "dailyCap"]) {
    body[name] = Number(field(name).value);
  }
  try {
    const response = await fetch(`/api/commercial/follow-up-rules/${encodeURIComponent(form.dataset.followUpRule)}`, { method: "PUT", headers: { "content-type": "application/json", ...(await authHeaders()) }, body: JSON.stringify(body) });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload.error ?? "La règle n'a pas été enregistrée.");
    }
    showToast(payload.rule.active ? (payload.rule.preauthorised ? `Relance préautorisée jusqu'au ${frenchDay(payload.rule.until)}.` : "Relance enregistrée : chacune attendra dans « Validations ».") : "Relance arrêtée.");
    document.activeElement?.blur?.();
  } catch (error) {
    showToast(error.message, "warn");
    return;
  }
  await refreshFollowUpRules();
});

// What each kind of anomaly is called in the cards.
const ANOMALY_SOURCE_LABELS = Object.freeze({ commercial: "Alerte commerciale", stock: "Alerte de stock", budget: "Alerte budgétaire", planning: "Alerte de planning", rh: "Alerte RH", administratif: "Alerte administrative", anticipation: "Risque de retard" });
const ANOMALY_KIND_LABELS = Object.freeze({
  retard: "retard",
  risque_retard: "risque de retard",
  blocage: "blocage",
  reserve_livraison: "réserve à la livraison",
  controle_qualite: "contrôle qualité",
  temps_atelier: "temps passé à l'atelier",
  devis_expire: "devis expiré",
  remise_hors_plafond: "remise hors plafond",
  marge_sous_seuil: "marge sous le seuil",
  marge_prevue_sous_seuil: "marge prévue sous le seuil",
  ecart_devis_commande: "écart devis / commande",
  client_en_double: "client en double",
  fin_contrat: "fin de contrat",
  fin_essai: "fin de période d'essai",
  formation_a_renouveler: "formation à renouveler",
  donnees_candidats: "données de candidats à effacer",
  echeance_proche: "échéance proche",
  echeance_depassee: "échéance dépassée",
  preavis_contrat: "préavis de contrat",
  fin_contrat_entreprise: "fin de contrat",
  courrier_a_traiter: "courrier à traiter",
  ecart_commande_facture: "écart commande / facture",
  doublon_document: "document en double",
  dossier_incomplet: "dossier incomplet",
  commande_non_confirmee: "commande non confirmée",
  date_promise_intenable: "date promise intenable",
  budget_depasse: "budget dépassé",
  tresorerie_insuffisante: "trésorerie insuffisante",
  stock_sous_minimum: "stock sous le minimum",
  rupture_stock: "rupture de stock"
});

// --- The measure of the WhatsApp pilot (agent/pilot-measure.js) --------------
// Counted figures and estimates side by side, each estimate with its
// hypothesis. The direction's only: the panel stays hidden for the others.
const measurePanel = document.querySelector("#measure-panel");
const measurePeriodForm = document.querySelector("#measure-period");
const measureSettingsForm = document.querySelector("#measure-settings");
const measureView = { data: null };
const measureQuery = () => {
  const read = (name) => measurePeriodForm.elements[name]?.value ?? "";
  return new URLSearchParams(Object.entries({ from: read("from"), to: read("to") }).filter(([, value]) => value)).toString();
};
measurePeriodForm.addEventListener("submit", (event) => {
  event.preventDefault();
  refreshMeasure();
});

async function refreshMeasure() {
  try {
    const query = measureQuery();
    const response = await fetch(`/api/pilot/measure${query ? `?${query}` : ""}`, { headers: await authHeaders() });
    if (response.status === 403 || response.status === 401) {
      measurePanel.hidden = true;
      return;
    }
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload.error ?? "La mesure du pilote n'a pas pu être calculée.");
    }
    measureView.data = payload;
    measurePanel.hidden = false;
    renderMeasure(payload);
  } catch (error) {
    measurePanel.hidden = false;
    document.querySelector("#measure-tiles").innerHTML = `<p class="muted text-[13px]">${escapeHtml(error.message)}</p>`;
  }
}

function renderMeasure({ measure, settings, acts }) {
  const { period, timeSaved, adminWork, clients, money } = measure;
  if (!measurePeriodForm.elements.from.value) measurePeriodForm.elements.from.value = period.from;
  if (!measurePeriodForm.elements.to.value) measurePeriodForm.elements.to.value = period.to;
  const decimal = (value, unit = "") => (value === null || value === undefined ? "—" : `${String(value).replace(".", ",")}${unit}`);
  const mad = (value) => (value === null || value === undefined ? "—" : `${Math.round(value).toLocaleString("fr-FR")} MAD`);
  const delay = (minutes) => (minutes === null ? "—" : minutes < 60 ? `${Math.round(minutes)} min` : `${decimal(Math.round((minutes / 60) * 10) / 10)} h`);
  const banner = document.querySelector("#measure-banner");
  banner.hidden = false;
  banner.dataset.confirmed = measure.confirmed ? "1" : "0";
  banner.textContent = measure.confirmed
    ? `Hypothèses confirmées par ${measure.confirmedBy} le ${formatIsoDay(measure.confirmedAt.slice(0, 10))}.`
    : "Hypothèses proposées par le cockpit, pas encore confirmées par la direction : les heures et les dirhams sont indicatifs. Ouvrez « Les hypothèses de la direction » pour les ajuster et les confirmer.";
  const tiles = [
    ["Temps gagné", decimal(timeSaved.hours, " h"), [`${adminWork.acts} actes faits par les agents`, timeSaved.perWeek !== null ? `${decimal(timeSaved.perWeek, " h")} par semaine` : "", timeSaved.shareOfBaseline !== null ? `${decimal(timeSaved.shareOfBaseline, " %")} des ${decimal(timeSaved.baselineHoursPerWeek, " h")} déclarées avant` : "estimation : nombre × minutes par acte"].filter(Boolean).join(" · ")],
    ["Tâches administratives en moins", String(adminWork.preparedByAgents), `messages préparés par les agents et envoyés après validation${adminWork.agentShare !== null ? ` (${decimal(adminWork.agentShare, " %")} des messages)` : ""}${adminWork.asIsShare !== null ? ` · ${decimal(adminWork.asIsShare, " %")} validés sans modification` : ""}${adminWork.refused > 0 ? ` · ${adminWork.refused} refusé${adminWork.refused > 1 ? "s" : ""}` : ""}`],
    ["Suivi des clients", decimal(clients.answeredShare, " %"), `${clients.answered} répondu${clients.answered > 1 ? "s" : ""} sur ${clients.received} message${clients.received > 1 ? "s" : ""} de clients · délai médian ${delay(clients.medianReplyMinutes)} · ${clients.over24h} au-delà de 24 h${clients.quoteFollowUps > 0 ? ` · ${clients.quoteFollowUps} relance${clients.quoteFollowUps > 1 ? "s" : ""} de devis` : ""}`],
    ["Tâches à temps", decimal(clients.onTimeShare, " %"), `${clients.tasksOnTime} sur ${clients.tasksDue} tâche${clients.tasksDue > 1 ? "s" : ""} à échéance`],
    ["Argent économisé", money.netMad === null ? "—" : mad(money.netMad), money.netMad === null ? `coût d'une heure à renseigner · IA ${mad(money.aiMad)}, Meta ${mad(money.metaMad)}` : `temps gagné ${mad(money.timeValueMad)} − IA ${mad(money.aiMad)} − Meta ${mad(money.metaMad)}`]
  ];
  document.querySelector("#measure-tiles").innerHTML = tiles.map(([label, value, hint]) => `
    <div class="pilot-tile">${tileIcon(label)}<span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong><small>${escapeHtml(hint)}</small></div>
  `).join("") + `<p class="pilot-foot muted">Du ${escapeHtml(formatIsoDay(period.from))} au ${escapeHtml(formatIsoDay(period.to))} (${period.days} jours). Coût Meta : ${money.metaMessages.service} message${money.metaMessages.service > 1 ? "s" : ""} de service (${money.metaMessages.freePerMonth} offerts par mois) et ${money.metaMessages.templates} modèle${money.metaMessages.templates > 1 ? "s" : ""}.</p>`;
  document.querySelector("#measure-acts").innerHTML = `<div class="answer-table"><table><thead><tr><th>Acte fait par les agents</th><th>Nombre</th><th>Minutes par acte</th><th>Heures</th></tr></thead><tbody>${timeSaved.acts.map((act) => `<tr><td>${escapeHtml(act.label)}</td><td>${act.count}</td><td>${decimal(act.minutes)}</td><td>${decimal(act.hours)}</td></tr>`).join("")}</tbody></table></div>`;
  document.querySelector("#measure-daily").innerHTML = `<div class="answer-table"><table><thead><tr><th>Jour</th><th>Envoyés</th><th>Non partis</th><th>Validés</th><th>Refusés</th><th>Tâches</th><th>Terminées</th><th>Clients</th><th>IA ($)</th><th>Meta ($)</th></tr></thead><tbody>${measure.daily.map((day) => `<tr><td>${escapeHtml(formatIsoDay(day.day))}</td><td>${day.sent}</td><td>${day.failed}</td><td>${day.validated}</td><td>${day.refused}</td><td>${day.tasks}</td><td>${day.tasksFinished}</td><td>${day.clientMessages}</td><td>${decimal(day.aiUsd)}</td><td>${decimal(day.metaUsd)}</td></tr>`).join("")}</tbody></table></div>`;
  if (!measureSettingsForm.contains(document.activeElement)) {
    document.querySelector("#measure-minutes").innerHTML = Object.entries(acts).map(([id, act]) => `<label>${escapeHtml(act.label)} <small>minutes gagnées par acte</small><input name="minutes.${escapeHtml(id)}" inputmode="decimal" value="${escapeHtml(String(settings.minutes[id] ?? act.minutes))}"></label>`).join("");
    const fields = measureSettingsForm.elements;
    fields.hourlyCostMad.value = settings.hourlyCostMad ?? "";
    fields.adminHoursPerWeek.value = settings.baseline?.adminHoursPerWeek ?? "";
    fields.usdToMad.value = settings.usdToMad ?? "";
    fields.serviceUsd.value = settings.meta?.serviceUsd ?? "";
    fields.templateUsd.value = settings.meta?.templateUsd ?? "";
    fields.freeServicePerMonth.value = settings.meta?.freeServicePerMonth ?? "";
    fields.note.value = settings.baseline?.note ?? "";
  }
}

measureSettingsForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const fields = measureSettingsForm.elements;
  const minutes = Object.fromEntries([...measureSettingsForm.querySelectorAll("[name^='minutes.']")].map((input) => [input.name.slice(8), input.value]));
  const body = {
    minutes,
    hourlyCostMad: fields.hourlyCostMad.value,
    usdToMad: fields.usdToMad.value,
    meta: { serviceUsd: fields.serviceUsd.value, templateUsd: fields.templateUsd.value, freeServicePerMonth: fields.freeServicePerMonth.value },
    baseline: { adminHoursPerWeek: fields.adminHoursPerWeek.value, note: fields.note.value },
    confirm: event.submitter?.name === "confirm"
  };
  try {
    const response = await fetch("/api/pilot/measure/settings", { method: "PUT", headers: { "content-type": "application/json", ...(await authHeaders()) }, body: JSON.stringify(body) });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload.error ?? "Les hypothèses n'ont pas pu être enregistrées.");
    }
    showToast(body.confirm ? "Hypothèses enregistrées et confirmées : la mesure les reprend." : "Hypothèses enregistrées.");
    document.activeElement?.blur?.();
    await refreshMeasure();
  } catch (error) {
    showToast(error.message, "warn");
  }
});

document.querySelector("#measure-export").addEventListener("click", async () => {
  try {
    const query = measureQuery();
    const response = await fetch(`/api/pilot/measure/export${query ? `?${query}` : ""}`, { headers: await authHeaders() });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error(payload.error ?? "La mesure n'a pas pu être exportée.");
    }
    const name = /filename="([^"]+)"/.exec(response.headers.get("content-disposition") ?? "")?.[1] ?? "mesure-pilote.csv";
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (error) {
    showToast(error.message, "warn");
  }
});

// The pilot's indicators (CDC V2 annex): each tile says what it counts.
async function refreshPilot() {
  const read = (name) => pilotPeriodForm.querySelector(`[name='${name}']`)?.value ?? "";
  const query = new URLSearchParams(Object.entries({ from: read("from"), to: read("to") }).filter(([, value]) => value)).toString();
  try {
    const response = await fetch(`/api/improvement/pilot${query ? `?${query}` : ""}`, { headers: await authHeaders() });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload.error ?? "Les indicateurs du pilote n'ont pas pu être calculés.");
    }
    renderPilot(payload.indicators);
  } catch (error) {
    pilotTiles.innerHTML = `<p class="muted text-[13px]">${escapeHtml(error.message)}</p>`;
  }
}

function renderPilot(indicators) {
  const { period, lateOrders, resolution, anomalies, procedures, recurrence, timeSaved, falseAlarms } = indicators;
  const fromField = pilotPeriodForm.querySelector("[name='from']");
  const toField = pilotPeriodForm.querySelector("[name='to']");
  if (fromField && !fromField.value) fromField.value = period.from;
  if (toField && !toField.value) toField.value = period.to;
  const percent = (value) => (value === null ? "—" : `${String(value).replace(".", ",")} %`);
  const plural = (count, word) => `${count} ${word}${count > 1 ? "s" : ""}`;
  // The kinds in the cockpit's words, the most frequent first: said in a
  // line on the tile, drawn as bars under the tiles.
  const named = (kind) => { const label = ANOMALY_KIND_LABELS[kind] ?? kind.replaceAll("_", " "); return label.charAt(0).toUpperCase() + label.slice(1); };
  const kindRows = Object.entries(anomalies.byKind ?? {}).map(([kind, count]) => [named(kind), count]).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "fr"));
  const kinds = kindRows.length > 0 ? `${kindRows.length} nature${kindRows.length > 1 ? "s" : ""} différente${kindRows.length > 1 ? "s" : ""}, la première : ${kindRows[0][0].toLowerCase()}` : "";
  if (pilotInsights) {
    pilotInsights.hidden = kindRows.length < 2;
    pilotInsights.innerHTML = pilotInsights.hidden ? "" : countBars({ title: "Anomalies par nature", note: `Ce que les agents ont relevé sur la période, sur ${anomalies.detected} anomalie${anomalies.detected > 1 ? "s" : ""}`, rows: kindRows, total: anomalies.detected, noun: "anomalie", kept: 8 });
  }
  const tiles = [
    ["Commandes en retard", percent(lateOrders.percent), `${lateOrders.late} sur ${plural(lateOrders.worked, "commande")} suivie${lateOrders.worked > 1 ? "s" : ""}${lateOrders.numbers.length > 0 ? ` : BC ${lateOrders.numbers.join(", ")}` : ""}`],
    ["Délai moyen de résolution", resolution.averageDays === null ? "—" : `${String(resolution.averageDays).replace(".", ",")} j`, `${plural(resolution.resolved, "anomalie")} levée${resolution.resolved > 1 ? "s" : ""} · ${resolution.stillOpen} encore ouverte${resolution.stillOpen > 1 ? "s" : ""}`],
    ["Anomalies détectées", String(anomalies.detected), [kinds, anomalies.severe > 0 ? `${anomalies.severe} de gravité haute` : ""].filter(Boolean).join(" · ") || "aucune sur la période"],
    ["Procédures approuvées", percent(procedures.percent), `${procedures.approved} validée${procedures.approved > 1 ? "s" : ""}, ${procedures.refused} refusée${procedures.refused > 1 ? "s" : ""}${procedures.pending > 0 ? `, ${procedures.pending} à valider` : ""}`],
    ["Incidents récurrents", String(recurrence.count), recurrence.count > 0 ? `revenus malgré une règle en vigueur (${percent(recurrence.percent)} des anomalies)` : "aucun retour malgré une règle"],
    ["Temps administratif économisé", timeSaved.hours === null ? plural(timeSaved.missions, "mission") : `${String(timeSaved.hours).replace(".", ",")} h`, timeSaved.minutesPerMission === null ? "missions des agents ; durée gagnée par mission à fixer dans les réglages du serveur" : `${plural(timeSaved.missions, "mission")} × ${timeSaved.minutesPerMission} min, hypothèse de la direction`],
    ["Fausses alertes", percent(falseAlarms.percent), `${plural(falseAlarms.count, "alerte")} écartée${falseAlarms.count > 1 ? "s" : ""} par la direction`]
  ];
  pilotTiles.innerHTML = tiles.map(([label, value, hint]) => `
    <div class="pilot-tile">${tileIcon(label)}<span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong><small>${escapeHtml(hint)}</small></div>
  `).join("") + `<p class="pilot-foot muted">Du ${escapeHtml(formatIsoDay(period.from))} au ${escapeHtml(formatIsoDay(period.to))} (${period.days} jours).</p>`;
}
improvementList.addEventListener("click", (event) => {
  const go = event.target.closest?.("[data-goto]");
  if (go) {
    showView(go.dataset.goto);
  }
});
improvementList.addEventListener("change", (event) => {
  const filters = event.target.closest?.("[data-task-filters]");
  if (!filters) {
    return;
  }
  const form = new FormData(filters);
  improvementView.register = { status: String(form.get("status") ?? ""), agent: String(form.get("agent") ?? ""), late: form.get("late") === "on" };
  renderImprovement(improvementView.data);
});
improvementStats.addEventListener("click", (event) => {
  const tile = event.target.closest?.("[data-filter]");
  if (tile) {
    improvementView.filter = improvementView.filter === tile.dataset.filter ? null : tile.dataset.filter;
    renderImprovement(improvementView.data);
  }
});
improvementList.addEventListener("submit", async (event) => {
  const finish = event.target.closest?.("[data-task-finish]");
  if (finish) {
    event.preventDefault();
    const number = finish.dataset.taskFinish;
    const note = String(new FormData(finish).get("note") ?? "").trim();
    const file = finish.querySelector("input[type='file']")?.files?.[0] ?? null;
    if (!note && !file) {
      showToast("Une preuve est demandée : dites ce qui a été fait, ou joignez une photo ou un PDF.", "warn");
      return;
    }
    finish.querySelector("button[type='submit']").disabled = true;
    const proof = file ? { name: file.name, data: await readAsDataUrl(file) } : undefined;
    improvementView.finishing = null;
    await sendImprovementChange(`/api/improvement/anomalies/${number}/task`, { action: "terminee", note, proof }, TASK_MOVE_TOASTS.terminee);
    return;
  }
  const formNode = event.target.closest?.("[data-assign-form]");
  if (!formNode) {
    return;
  }
  event.preventDefault();
  const read = (name) => formNode.querySelector(`[name='${name}']`)?.value ?? "";
  const dueDate = read("dueDate");
  try {
    const result = await postJson(`/api/improvement/anomalies/${formNode.dataset.assignForm}/assign`, {
      agent: read("agent"), person: read("person"), phone: read("phone"), severity: read("severity"), instruction: read("instruction"),
      dueDate: dueDate ? dueDate.split("-").reverse().join("/") : ""
    });
    showToast(`Tâche n° ${formNode.dataset.assignForm} confiée : ${result.notified}.`);
  } catch (error) {
    showToast(error.message, "warn");
  }
  await refreshImprovement();
});
improvementList.addEventListener("click", async (event) => {
  const target = event.target.closest?.("[data-rule-decision], [data-analyse], [data-lift], [data-task-move], [data-closure], [data-false-alarm], [data-task-proof], [data-task-finish-cancel], [data-task-prepare], [data-linked]");
  if (!target) {
    return;
  }
  // A task held back by one it waits for: wait, go on without it, or cancel.
  if (target.dataset.linked) {
    const [number, choice] = target.dataset.linked.split(":");
    if (choice === "annuler" && globalThis.confirm?.(`Annuler la tâche n° ${number} ? Elle ne sera ni préparée ni envoyée.`) === false) {
      return;
    }
    target.disabled = true;
    target.classList.add("is-loading");
    try {
      const result = await postJson(`/api/improvement/anomalies/${number}/linked`, { choice });
      showToast(choice === "attendre" ? "Noté : la tâche attend, l'alerte est retirée." : choice === "annuler" ? `Tâche n° ${number} annulée.` : result.prepared ? "Préparée sans la tâche retenue : elle attend dans « Validations »." : result.ready ? "Rien n'est préparé : voir l'historique de la tâche." : "Noté : elle attend encore d'autres tâches.", choice === "sans" && result.ready && !result.prepared ? "warn" : undefined);
    } catch (error) {
      showToast(error.message, "warn");
    }
    await refreshImprovement();
    return;
  }
  if (target.dataset.taskPrepare) {
    target.disabled = true;
    target.classList.add("is-loading");
    try {
      const result = await postJson(`/api/improvement/anomalies/${target.dataset.taskPrepare}/prepare`, {});
      showToast(result.prepared ? "Message préparé : il attend dans « Validations »." : "Toujours rien de préparé : voir l'historique de la tâche.", result.prepared ? undefined : "warn");
    } catch (error) {
      showToast(error.message, "warn");
    }
    await refreshImprovement();
    return;
  }
  if (target.dataset.falseAlarm) {
    const note = globalThis.prompt?.("Pourquoi est-ce une fausse alerte ? (ex. : étape finie mais pas cochée)");
    if (!note?.trim()) {
      return;
    }
    await sendImprovementChange(`/api/improvement/anomalies/${target.dataset.falseAlarm}/false-alarm`, { note }, "Fausse alerte notée : elle sort des anomalies et compte dans les indicateurs du pilote.");
    return;
  }
  if (target.dataset.taskMove) {
    const [number, action] = target.dataset.taskMove.split(":");
    // « Terminée » asks its proof in the card: what was done, a photo or a PDF.
    if (action === "terminee") {
      improvementView.finishing = improvementView.finishing === number ? null : number;
      renderImprovement(improvementView.data);
      improvementList.querySelector(`[data-task-finish="${number}"] textarea`)?.focus();
      return;
    }
    const note = action === "bloquee" ? globalThis.prompt?.("Qu'est-ce qui bloque la tâche ?") : action === "envoyee" ? globalThis.prompt?.("Comment la tâche a-t-elle été remise ? (ex. : de vive voix à l'atelier)", "de vive voix") : "";
    if ((action === "bloquee" || action === "envoyee") && !note?.trim()) {
      return;
    }
    await sendImprovementChange(`/api/improvement/anomalies/${number}/task`, { action, note }, TASK_MOVE_TOASTS[action] ?? "Tâche mise à jour.");
  }
  if (target.dataset.taskProof) {
    const [number, id] = target.dataset.taskProof.split("/");
    await openTaskProof(number, id);
    return;
  }
  if (target.dataset.taskFinishCancel !== undefined) {
    improvementView.finishing = null;
    renderImprovement(improvementView.data);
    return;
  }
  if (target.dataset.closure) {
    const [number, decision] = target.dataset.closure.split(":");
    const note = decision === "rouvrir" ? globalThis.prompt?.("Pourquoi rouvrir cette tâche ?") : "";
    if (decision === "rouvrir" && !note?.trim()) {
      return;
    }
    await sendImprovementChange(`/api/improvement/anomalies/${number}/closure`, { decision, note }, decision === "confirmer" ? "Tâche vérifiée et clôturée : l'anomalie est levée." : "Tâche rouverte : la personne en charge est prévenue.");
  }
  if (target.dataset.ruleDecision) {
    const [number, decision] = target.dataset.ruleDecision.split(":");
    const question = { refuser: "Refuser cette règle ? Elle ne sera pas appliquée.", retirer: "Retirer cette règle ? Les agents ne l'appliqueront plus." }[decision];
    if (question && !globalThis.confirm?.(question)) {
      return;
    }
    await sendImprovementChange(`/api/improvement/rules/${number}/decision`, { decision }, { valider: "Règle validée : elle s'applique dès la prochaine mission.", refuser: "Règle refusée.", retirer: "Règle retirée." }[decision]);
  }
  if (target.dataset.lift) {
    await sendImprovementChange(`/api/improvement/anomalies/${target.dataset.lift}/lift`, {}, "Anomalie levée.");
  }
  if (target.dataset.analyse) {
    const number = target.dataset.analyse;
    improvementView.busy.add(number);
    renderImprovement(improvementView.data);
    try {
      const result = await postJson(`/api/improvement/anomalies/${number}/analyse`, {});
      showToast(`${result.agent} a analysé l'anomalie n° ${number}.`);
    } catch (error) {
      showToast(error.message, "warn");
    }
    improvementView.busy.delete(number);
    await refreshImprovement();
  }
});

// The performances (performance.js): the direction's only, hidden otherwise.
const performancePanel = document.querySelector("#performance-panel");
const performancePeriodForm = document.querySelector("#performance-period");
performancePeriodForm?.addEventListener("submit", (event) => {
  event.preventDefault();
  refreshPerformance();
});

async function refreshPerformance() {
  if (!performancePanel) {
    return;
  }
  const body = document.querySelector("#performance-body");
  try {
    const read = (name) => performancePeriodForm.elements[name]?.value ?? "";
    const query = new URLSearchParams(Object.entries({ from: read("from"), to: read("to") }).filter(([, value]) => value)).toString();
    const response = await fetch(`/api/performance${query ? `?${query}` : ""}`, { headers: await authHeaders() });
    if (response.status === 403 || response.status === 401) {
      performancePanel.hidden = true;
      return;
    }
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload.error ?? "Les performances n'ont pas pu être calculées.");
    }
    performancePanel.hidden = false;
    body.innerHTML = recommendationsHtml(payload.recommendations ?? [], payload.performance.fewCases) + performanceHtml(payload.performance);
  } catch (error) {
    performancePanel.hidden = false;
    body.innerHTML = `<p class="muted text-[13px]">${escapeHtml(error.message)}</p>`;
  }
}

// What the direction may change, each with its why and where: nothing applied.
function recommendationsHtml(advice, fewCases) {
  const items = advice.map((entry) => `<li class="performance-advice"><strong>${escapeHtml(entry.title)}</strong><p>${escapeHtml(entry.why)}</p><small class="muted">Où : ${escapeHtml(entry.where)}</small></li>`).join("");
  return `<section class="performance-part" data-performance-advice><h4>Recommandations</h4><p class="muted text-[12px]">Lues sur les chiffres ci-dessous, à partir de ${fewCases} cas. Le cockpit n'applique rien : vous décidez.</p>${advice.length > 0 ? `<ul class="performance-advice-list">${items}</ul>` : `<p class="muted text-[13px]">Rien à recommander sur la période : pas d'écart net, ou trop peu de cas.</p>`}</section>`;
}

function performanceHtml(report) {
  const { period, workshop, team, agents, followUps } = report;
  for (const [name, value] of [["from", period.from], ["to", period.to]]) {
    const field = performancePeriodForm.elements[name];
    if (field && !field.value) field.value = value;
  }
  const number = (value, unit = "") => (value === null || value === undefined ? "—" : `${String(value).replace(".", ",")}${unit}`);
  const few = (row) => (row.fewCases ? ` <span class="tag">trop peu de cas</span>` : "");
  const table = (head, rows) => `<div class="answer-table"><table><thead><tr>${head.map((value) => `<th>${escapeHtml(value)}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`;
  const cell = (value) => `<td>${value}</td>`;
  const part = (title, note, html) => `<section class="performance-part"><h4>${escapeHtml(title)}</h4><p class="muted text-[12px]">${escapeHtml(note)}</p>${html}</section>`;
  const empty = (words) => `<p class="muted text-[13px]">${escapeHtml(words)}</p>`;
  const hours = (value) => (value === null ? "—" : value < 24 ? `${number(value)} h` : `${number(Math.round((value / 24) * 10) / 10)} j`);
  const parts = [
    part("Atelier, par étape", "Étapes terminées sur la période : durée réelle (du début à la fin, en jours) face à la durée prévue par la direction, et part finie au jour prévu.", workshop.length === 0 ? empty("Aucune étape terminée sur la période.") : table(["Étape", "Terminées", "Durée réelle", "Prévue", "À l'heure", "Retard moyen"], workshop.map((row) => `<tr>${cell(`${escapeHtml(row.label)}${few(row)}`)}${cell(String(row.done))}${cell(`${number(row.averageDays, " j")}${row.measured > 0 && row.measured < row.done ? ` <small class="muted">sur ${row.measured}</small>` : ""}`)}${cell(number(row.plannedDays, " j"))}${cell(`${number(row.onTimePercent, " %")}${row.dated > 0 ? ` <small class="muted">sur ${row.dated}</small>` : ""}`)}${cell(number(row.averageLateDays, " j"))}</tr>`))),
    part("Équipe, par personne", "Tâches remises ou terminées sur la période : délai entre la remise et l'acceptation, puis jusqu'à la fin, part terminée avant l'échéance, blocages.", team.length === 0 ? empty("Aucune tâche remise à une personne sur la période.") : table(["Personne", "Reçues", "Acceptées", "Terminées", "Pour accepter", "Pour terminer", "Avant l'échéance", "Blocages"], team.map((row) => `<tr>${cell(`${escapeHtml(row.person)}${few(row)}`)}${cell(String(row.given))}${cell(String(row.taken))}${cell(String(row.finished))}${cell(hours(row.averageHoursToTake))}${cell(number(row.averageDaysToFinish, " j"))}${cell(`${number(row.onTimePercent, " %")}${row.dueKnown > 0 ? ` <small class="muted">sur ${row.dueKnown}</small>` : ""}`)}${cell(String(row.blocked))}</tr>`))),
    part("Agents, par métier", "Alertes et tâches suivies sur la période, et délai moyen entre la détection et la levée.", agents.length === 0 ? empty("Aucune alerte suivie sur la période.") : table(["Agent", "Suivies", "Dont tâches", "Levées", "Délai de levée"], agents.map((row) => `<tr>${cell(`${escapeHtml(row.label)}${few(row)}`)}${cell(String(row.followed))}${cell(String(row.tasks))}${cell(String(row.lifted))}${cell(number(row.averageDaysToLift, " j"))}</tr>`))),
    part("Relances", "Documents relancés sur la période, et ce qu'ils sont devenus depuis : devis transformés en bon de commande, factures réglées.", table(["Relances", "Documents", "Envois", "Aboutis", "Taux"], [
      [`Devis sans réponse`, followUps.quotes, `signés${followUps.quotes.lost > 0 ? ` (${followUps.quotes.lost} perdu${followUps.quotes.lost > 1 ? "s" : ""})` : ""}`],
      [`Factures non réglées`, followUps.invoices, "réglées"]
    ].map(([label, row, word]) => `<tr>${cell(`${label}${few(row)}`)}${cell(String(row.documents))}${cell(String(row.sent))}${cell(`${row.succeeded} ${word}`)}${cell(number(row.percent, " %"))}</tr>`)))
  ];
  return parts.join("");
}

async function refreshImprovement() {
  refreshPilot();
  refreshMeasure();
  refreshPerformance();
  refreshCommercialRules();
  refreshFollowUpRules();
  try {
    const response = await fetch("/api/improvement", { headers: await authHeaders() });
    if (!response.ok) {
      throw new Error("Impossible de charger l'amélioration continue.");
    }
    renderImprovement(await response.json());
  } catch (error) {
    improvementList.innerHTML = card("Amélioration indisponible", escapeHtml(error.message), "warning");
  }
}

async function sendImprovementChange(url, body, success) {
  try {
    await postJson(url, body);
    showToast(success);
  } catch (error) {
    showToast(error.message, "warn");
  }
  await refreshImprovement();
}

function renderImprovement(data) {
  if (!data) {
    return;
  }
  improvementView.data = data;
  updateOverview({ improvement: data });
  const { anomalies, rules } = data;
  const proposed = rules.filter((rule) => rule.status === "proposee");
  const inForce = rules.filter((rule) => rule.status === "active");
  // An anomaly given as a task stays open until the direction confirms its closure.
  // The tasks of an instruction of the direction live in the task register only.
  const open = anomalies.filter((anomaly) => anomaly.source !== "instruction" && isOpenAnomaly(anomaly));
  const waiting = anomalies.filter((anomaly) => anomaly.source !== "instruction" && anomaly.status === "a_analyser");
  improvementCount.textContent = String(proposed.length);
  improvementCount.hidden = proposed.length === 0;
  if (anomalies.length === 0 && rules.length === 0) {
    improvementStats.innerHTML = "";
    improvementList.innerHTML = `
      <div class="all-clear">
        <span class="badge">${icon("bulb")}</span>
        <h3>Aucune anomalie pour le moment</h3>
        <p>Dès qu'une étape d'atelier est bloquée ou dépasse sa date prévue, elle apparaît ici et son agent en cherche la cause. Vous pouvez aussi signaler un problème au Gérant : « le client du BC 166 s'est plaint d'une rayure à la livraison ».</p>
      </div>
    `;
    return;
  }
  const counts = { decide: proposed.length, analyse: waiting.length, open: open.length, rules: inForce.length, tasks: anomalies.filter((anomaly) => anomaly.task && anomaly.task.status !== "verifiee").length };
  improvementStats.innerHTML = IMPROVEMENT_FILTERS.map((entry) => `
    <button type="button" class="stat-tile ${entry.id === "decide" && counts.decide > 0 ? "is-alert" : ""}" data-filter="${entry.id}" aria-pressed="${improvementView.filter === entry.id}">
      ${tileIcon(entry.label)}<strong>${counts[entry.id]}</strong><span>${escapeHtml(entry.label)}</span><small>${escapeHtml(entry.hint)}</small>
    </button>
  `).join("");

  const anomalyOf = (number) => anomalies.find((anomaly) => anomaly.number === number);
  const show = (id) => improvementView.filter === null || improvementView.filter === id;
  const sections = [];
  if (show("decide") && proposed.length > 0) {
    sections.push(improvementSection("Règles à valider", "Proposées par les agents après une anomalie. Elles ne s'appliquent qu'une fois validées.", proposed.map((rule) => ruleCard(rule, anomalyOf)).join("")));
  }
  const listed = improvementView.filter === "analyse" ? waiting : open;
  if ((show("open") || show("analyse")) && listed.length > 0) {
    sections.push(improvementSection(improvementView.filter === "analyse" ? "À analyser" : "Anomalies ouvertes", "Un retard ou un blocage du carnet d'atelier, une alerte commerciale, de stock, budgétaire ou de planning, ou un problème signalé au Gérant.", listed.map((anomaly) => anomalyCard(anomaly, data.analysis)).join("")));
  }
  if (improvementView.filter === "tasks") {
    sections.push(instructionBlocks(data.groups));
    sections.push(taskRegister(anomalies));
  } else if (improvementView.filter === null) {
    sections.unshift(instructionBlocks(data.groups, { heldOnly: true }));
  }
  if (show("rules") && inForce.length > 0) {
    sections.push(improvementSection("Règles en vigueur", "Données à leur agent, et au Gérant, à chaque mission.", inForce.map((rule) => ruleCard(rule, anomalyOf)).join("")));
  }
  const past = [...anomalies.filter((anomaly) => anomaly.source !== "instruction" && !isOpenAnomaly(anomaly)), ...rules.filter((rule) => ["refusee", "retiree"].includes(rule.status))];
  if (improvementView.filter === null && past.length > 0) {
    sections.push(`
      <details class="panel improvement-history">
        <summary><strong>Historique</strong><small>${past.length} élément${past.length > 1 ? "s" : ""} : anomalies levées, règles refusées ou retirées</small></summary>
        <ul>${past.map((entry) => `<li><small>${escapeHtml(formatIsoDay((entry.liftedAt ?? entry.decidedAt ?? "").slice(0, 10)))}</small> ${entry.fact ? `Anomalie n° ${entry.number} ${entry.falseAlarm ? `fausse alerte (${escapeHtml(entry.falseAlarm.note)})` : "levée"} : ${escapeHtml(entry.fact)}` : `Règle n° ${entry.number} « ${escapeHtml(entry.title)} » ${entry.status === "refusee" ? "refusée" : "retirée"}`}</li>`).join("")}</ul>
      </details>
    `);
  }
  improvementList.innerHTML = sections.length > 0 ? sections.join("") : '<p class="empty-filter">Rien dans cette catégorie.</p>';
}

function improvementSection(title, hint, body) {
  return `
    <section class="improvement-section">
      <header><h3>${escapeHtml(title)}</h3><p>${escapeHtml(hint)}</p></header>
      <div class="flex flex-col gap-3">${body}</div>
    </section>
  `;
}

function ruleCard(rule, anomalyOf) {
  const origins = (rule.anomalies ?? []).map(anomalyOf).filter(Boolean);
  const recurrences = rule.recurrences?.length ?? 0;
  return `
    <article class="rule-card" data-status="${rule.status}">
      <header>
        ${avatar(rule.owner)}
        <div class="min-w-0 flex-1">
          <span class="eyebrow">Règle n° ${rule.number} · ${escapeHtml(formatAgent(rule.owner))}</span>
          <h4>${escapeHtml(rule.title)}</h4>
        </div>
        <span class="tag ${rule.status === "active" ? "ok" : rule.status === "proposee" ? "warning" : ""}">${escapeHtml(improvementView.data.labels.rules[rule.status] ?? rule.status)}</span>
      </header>
      <dl class="rule-body">
        ${rule.trigger ? `<div><dt>Quand</dt><dd>${escapeHtml(rule.trigger)}</dd></div>` : ""}
        <div><dt>Action</dt><dd>${escapeHtml(rule.action)}</dd></div>
        ${origins.map((anomaly) => `<div><dt>Né de</dt><dd>Anomalie n° ${anomaly.number} : ${escapeHtml(anomaly.fact)}${anomaly.cause ? ` — <em>cause : ${escapeHtml(anomaly.cause)}</em>` : ""}</dd></div>`).join("")}
      </dl>
      ${recurrences > 0 ? `<p class="rule-warning">${icon("alert")}Revenue ${recurrences} fois malgré cette règle : à renforcer.</p>` : ""}
      ${rule.status === "proposee" ? `
        <div class="doc-actions">
          <button type="button" class="primary" data-rule-decision="${rule.number}:valider">${icon("check")}Valider la règle</button>
          <button type="button" class="secondary" data-rule-decision="${rule.number}:refuser">${icon("x")}Refuser</button>
        </div>` : ""}
      ${rule.status === "active" ? `<div class="doc-actions"><button type="button" class="link-button" data-rule-decision="${rule.number}:retirer">Retirer la règle</button></div>` : ""}
    </article>
  `;
}

function isOpenAnomaly(anomaly) {
  return anomaly.task ? anomaly.task.status !== "verifiee" : anomaly.status !== "levee";
}

const TASK_MOVE_TOASTS = Object.freeze({
  envoyee: "Tâche notée remise à la personne.",
  acceptee: "Tâche notée acceptée.",
  en_cours: "Tâche notée en cours.",
  bloquee: "Tâche notée bloquée : la direction est prévenue.",
  terminee: "Tâche notée terminée avec sa preuve : vérifiez-la, puis clôturez."
});
const TASK_TONES = Object.freeze({ a_valider: "warning", a_envoyer: "warning", envoyee: "info", recue: "info", acceptee: "info", en_cours: "info", bloquee: "danger", en_retard: "danger", terminee: "warning", verifiee: "ok" });
// What can be done next with a task, from where it stands.
const TASK_NEXT = Object.freeze({
  a_envoyer: ["envoyee", "acceptee", "terminee"],
  envoyee: ["acceptee", "en_cours", "bloquee", "terminee"],
  recue: ["acceptee", "en_cours", "bloquee", "terminee"],
  acceptee: ["en_cours", "bloquee", "terminee"],
  en_cours: ["bloquee", "terminee"],
  bloquee: ["en_cours", "terminee"]
});
const TASK_MOVE_LABELS = Object.freeze({ envoyee: "Remise en main propre", acceptee: "Acceptée", en_cours: "En cours", bloquee: "Bloquée", terminee: "Terminée" });

// A task's status tag: « en retard » once its deadline passed while worked.
function taskTag(task) {
  const shown = task.shown ?? task.status;
  return `<span class="tag ${TASK_TONES[shown] ?? "info"}">${escapeHtml(improvementView.data?.labels?.tasks?.[shown] ?? shown)}</span>`;
}

// The task's buttons, and its proof form when « Terminée » was chosen.
function taskActions(anomaly) {
  const { task } = anomaly;
  if (!task) {
    return "";
  }
  // A linked task waiting for others has no message yet; freed but not
  // prepared (an answer short or contradictory), its history says why.
  if (task.status === "a_valider" && task.waitingFor?.length > 0) {
    const waiting = `<span class="task-wait">${icon("clock")}Préparée quand ${task.waitingFor.length === 1 ? `la tâche n° ${task.waitingFor[0]} sera terminée` : `les tâches n° ${task.waitingFor.join(", ")} seront terminées`}</span>`;
    return (task.troubles ?? []).length > 0 ? linkedChoices(anomaly) : waiting;
  }
  if (task.status === "a_valider" && task.prepared === false) {
    return `<span class="task-wait is-stuck">${icon("alert")}Rien n'est préparé : voir l'historique</span><button type="button" class="secondary" data-task-prepare="${anomaly.number}">${icon("sparkles")}Préparer à nouveau</button>`;
  }
  if (task.status === "a_valider") {
    return `<button type="button" class="secondary" data-goto="approvals">${icon("shield")}À valider dans Validations</button>`;
  }
  const moves = (TASK_NEXT[task.status] ?? []).filter((move) => move !== "envoyee" || !task.phone);
  return [
    ...moves.map((move) => `<button type="button" class="${move === "terminee" ? "primary" : "secondary"}" data-task-move="${anomaly.number}:${move}">${move === "terminee" ? icon("check") : ""}${TASK_MOVE_LABELS[move]}</button>`),
    task.status === "terminee" ? `<button type="button" class="primary" data-closure="${anomaly.number}:confirmer">${icon("check")}Vérifier et clôturer</button>` : "",
    ["terminee", "verifiee"].includes(task.status) ? `<button type="button" class="link-button" data-closure="${anomaly.number}:rouvrir">Rouvrir</button>` : ""
  ].join("");
}

function taskFinishForm(anomaly) {
  if (improvementView.finishing !== String(anomaly.number)) {
    return "";
  }
  return `
    <form class="task-finish" data-task-finish="${anomaly.number}">
      <label>Ce qui a été fait<textarea name="note" rows="2" placeholder="Par exemple : porte réglée, charnière changée, testée avec le client."></textarea></label>
      <label>Photo ou PDF (facultatif)<input type="file" accept="image/jpeg,image/png,application/pdf"></label>
      <p class="muted text-[13px]">Une preuve est demandée : la phrase, la pièce, ou les deux. Un message lu n'en est pas une.</p>
      <div class="flex flex-wrap gap-2"><button type="submit" class="primary">${icon("check")}Noter terminée</button><button type="button" class="secondary" data-task-finish-cancel>Annuler</button></div>
    </form>`;
}

// What happened to the task, and its proofs to open.
function taskHistory(anomaly) {
  const proofs = (anomaly.task?.proofs ?? []).filter((proof) => proof.file);
  return `
    <details class="task-history">
      <summary>Historique${proofs.length > 0 ? ` et ${proofs.length === 1 ? "preuve" : "preuves"}` : ""}</summary>
      ${proofs.length > 0 ? `<p class="task-proofs">${proofs.map((proof) => `<button type="button" class="link-button" data-task-proof="${anomaly.number}/${escapeHtml(proof.file.id)}">${icon(proof.file.mimeType === "application/pdf" ? "file-text" : "image")}${escapeHtml(proof.file.name)}</button>`).join("")}</p>` : ""}
      <ol>${[...(anomaly.journal ?? [])].reverse().map((entry) => `<li><small>${escapeHtml(formatStamp(entry.at))} · ${escapeHtml(entry.by ?? "")}</small> ${escapeHtml(entry.text)}</li>`).join("")}</ol>
    </details>`;
}

// A proof needs the session token: fetched, then shown from memory.
async function openTaskProof(number, id) {
  try {
    const response = await fetch(`/api/improvement/anomalies/${encodeURIComponent(number)}/proofs/${encodeURIComponent(id)}`, { headers: await authHeaders() });
    if (!response.ok) {
      throw new Error("Preuve introuvable.");
    }
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = url;
    link.target = "_blank";
    link.rel = "noopener";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (error) {
    showToast(error.message, "warn");
  }
}

// A task held back by one it waits for (refused, blocked, late): which one
// and why, and the direction's three choices. Once it chose to wait, the
// alert is gone but going on without it or cancelling stay open.
function linkedChoices(anomaly) {
  const troubles = anomaly.task.troubles ?? [];
  const fresh = troubles.some((entry) => !entry.acknowledged);
  return `
    <div class="task-held${fresh ? "" : " is-acknowledged"}">
      <p>${icon("alert")}${troubles.map((entry) => `Attend la tâche n° ${entry.number}, ${escapeHtml(entry.reason)}${entry.acknowledged ? " — vous attendez" : ""}`).join("<br>")}</p>
      <div class="flex flex-wrap gap-2">
        ${fresh ? `<button type="button" class="secondary" data-linked="${anomaly.number}:attendre">${icon("clock")}Attendre</button>` : ""}
        <button type="button" class="primary" data-linked="${anomaly.number}:sans">${icon("sparkles")}Préparer sans elle</button>
        <button type="button" class="link-button" data-linked="${anomaly.number}:annuler">Annuler la tâche</button>
      </div>
    </div>`;
}

// The instructions of the direction, one block each: the sentence, then T1,
// T2, T3… with where each stands, what it waits for, what holds it back.
function instructionBlocks(groups, { heldOnly = false } = {}) {
  const shown = (groups ?? []).filter((group) => (heldOnly ? group.held.length > 0 : group.open));
  if (shown.length === 0) {
    return "";
  }
  const status = (task) => (task.status === "annulee" ? '<span class="tag">annulée</span>' : taskTag({ status: task.status }));
  return `
    <section class="improvement-section instruction-blocks">
      <header><h3>${heldOnly ? "Instructions retenues" : "Instructions en cours"}</h3><p>${heldOnly ? "Une tâche attend une tâche refusée, bloquée ou en retard : à vous de choisir." : "Chaque instruction donnée au Gérant, découpée en tâches liées."}</p></header>
      ${shown.map((group) => `
        <article class="instruction-block${group.held.length > 0 ? " is-held" : ""}">
          <p class="instruction-text">« ${escapeHtml(group.instruction || "Instruction")} »${group.orderNumber ? ` <span class="muted">· BC ${escapeHtml(group.orderNumber)}</span>` : ""}</p>
          <ol class="instruction-tasks">${group.tasks.map((task) => `
            <li class="${task.troubles.some((entry) => !entry.acknowledged) ? "is-held" : ""}">
              <b>${task.label}</b> <span class="muted">n° ${task.number}</span>
              <span class="instruction-fact">${escapeHtml(task.fact)}${task.client ? " <span class=\"muted\">(message au client)</span>" : task.person ? ` <span class="muted">· ${escapeHtml(task.person)}</span>` : ""}</span>
              ${status(task)}
              ${task.waitingFor.length > 0 ? `<small class="muted">attend ${task.waitingFor.join(", ")}</small>` : ""}
              ${task.dropped.length > 0 ? `<small class="muted">préparée sans ${task.dropped.join(", ")}</small>` : ""}
              ${task.troubles.map((entry) => `<small class="instruction-trouble">${entry.label} ${escapeHtml(entry.reason)}${entry.acknowledged ? " — vous attendez" : ""}</small>`).join("")}
            </li>`).join("")}</ol>
        </article>`).join("")}
    </section>`;
}

// The register of the tasks (cahier des charges, section 8): number,
// description, who carries it, order, deadline, priority, status, its history
// and proofs; filtered by status, trade, and lateness.
function taskRegister(anomalies) {
  const labels = improvementView.data?.labels ?? {};
  const filters = improvementView.register;
  const given = anomalies.filter((anomaly) => anomaly.task);
  const shown = given.filter((anomaly) => (!filters.status || (anomaly.task.shown ?? anomaly.task.status) === filters.status)
    && (!filters.agent || anomaly.task.agent === filters.agent)
    && (!filters.late || anomaly.task.shown === "en_retard"));
  const option = (value, label, selected) => `<option value="${escapeHtml(value)}" ${selected ? "selected" : ""}>${escapeHtml(label)}</option>`;
  return `
    <section class="improvement-section task-register">
      <header><h3>Registre des tâches</h3><p>Chaque tâche confiée, de sa validation à sa vérification. Une tâche n'est terminée qu'avec sa preuve.</p></header>
      <form class="task-filters" data-task-filters>
        <label>Statut<select name="status">${option("", "Tous", !filters.status)}${Object.entries(labels.tasks ?? {}).map(([id, label]) => option(id, label, filters.status === id)).join("")}</select></label>
        <label>Métier<select name="agent">${option("", "Tous", !filters.agent)}${[...new Set(given.map((anomaly) => anomaly.task.agent))].map((id) => option(id, formatAgent(id), filters.agent === id)).join("")}</select></label>
        <label class="task-late"><input type="checkbox" name="late" ${filters.late ? "checked" : ""}> En retard seulement</label>
      </form>
      ${shown.length === 0 ? '<p class="empty-filter">Aucune tâche dans ce filtre.</p>' : `<div class="task-rows">${shown.map((anomaly) => `
        <article class="task-row${anomaly.task.shown === "en_retard" ? " is-late" : ""}">
          <header>
            <strong>n° ${anomaly.number}</strong>
            <span class="task-what">${escapeHtml(anomaly.fact)}</span>
            ${taskTag(anomaly.task)}
          </header>
          <dl class="task-facts">
            <div><dt>Responsable</dt><dd>${escapeHtml(anomaly.task.person || formatAgent(anomaly.task.agent))} · ${escapeHtml(formatAgent(anomaly.task.agent))}</dd></div>
            <div><dt>Commande</dt><dd>${anomaly.orderNumber ? `BC ${escapeHtml(anomaly.orderNumber)}` : "—"}</dd></div>
            <div><dt>Créée</dt><dd>${escapeHtml(formatIsoDay((anomaly.task.assignedAt ?? anomaly.detectedAt).slice(0, 10)))}</dd></div>
            <div><dt>Échéance</dt><dd>${escapeHtml(formatIsoDay(anomaly.task.dueDate))}</dd></div>
            <div><dt>Priorité</dt><dd>${escapeHtml(labels.severities?.[anomaly.severity ?? "moyenne"] ?? anomaly.severity ?? "moyenne")}</dd></div>
          </dl>
          ${anomaly.task.status === "bloquee" && anomaly.task.blockedReason ? `<p class="task-blocked">${icon("alert")}Bloquée : ${escapeHtml(anomaly.task.blockedReason)}</p>` : ""}
          ${taskLinks(anomaly, given)}
          <div class="task-actions">${taskActions(anomaly)}</div>
          ${taskFinishForm(anomaly)}
          ${taskHistory(anomaly)}
        </article>`).join("")}</div>`}
    </section>`;
}

// A task of an instruction: the instruction it comes from, the tasks it
// waits for (and where they stand), and those waiting for it.
function taskLinks(anomaly, tasks) {
  const { task } = anomaly;
  const of = (number) => tasks.find((entry) => entry.number === number);
  const waitingFor = task.waitingFor ?? [];
  const before = (task.dependsOn ?? []).map((number) => {
    const other = of(number);
    return `<li class="${waitingFor.includes(number) ? "is-waiting" : "is-done"}">n° ${number}${other ? ` · ${escapeHtml(other.fact)} · ${taskTag(other.task)}` : ""}</li>`;
  });
  const after = tasks.filter((entry) => entry.task?.dependsOn?.includes(anomaly.number)).map((entry) => `n° ${entry.number}`);
  if (!anomaly.group && before.length === 0 && after.length === 0) {
    return "";
  }
  return `
    <div class="task-links">
      ${anomaly.group?.instruction ? `<p><b>Instruction</b> « ${escapeHtml(anomaly.group.instruction)} »</p>` : ""}
      ${task.client ? `<p class="task-client">${icon("chat")}Message au client : rédigé avec les réponses des tâches qu'il attend, puis validé par la direction.</p>` : ""}
      ${before.length > 0 ? `<p><b>${waitingFor.length > 0 ? `Attend ${waitingFor.length === 1 ? "la tâche" : "les tâches"} n° ${waitingFor.join(", ")}` : "Tâches attendues terminées"}</b></p><ul>${before.join("")}</ul>` : ""}
      ${after.length > 0 ? `<p><b>Attendue par</b> ${after.join(", ")}</p>` : ""}
    </div>`;
}

function anomalyCard(anomaly, canAnalyse) {
  const busy = improvementView.busy.has(String(anomaly.number));
  const severity = anomaly.severity ?? "moyenne";
  return `
    <article class="anomaly-card" data-kind="${escapeHtml(anomaly.kind)}">
      <span class="anomaly-icon" aria-hidden="true">${icon(anomaly.kind === "retard" ? "clock" : anomaly.kind === "blocage" ? "alert" : "bulb")}</span>
      <div class="min-w-0 flex-1">
        <span class="eyebrow">${ANOMALY_SOURCE_LABELS[anomaly.source] ?? "Anomalie"} n° ${anomaly.number} · ${escapeHtml(ANOMALY_KIND_LABELS[anomaly.kind] ?? anomaly.kind)} · le ${escapeHtml(formatIsoDay(anomaly.detectedAt.slice(0, 10)))} <span class="tag ${severity === "haute" ? "warning" : ""}">gravité ${escapeHtml(severity)}</span></span>
        <p class="anomaly-fact">${escapeHtml(anomaly.fact)}</p>
        ${anomaly.cause
          ? `<p class="anomaly-cause"><b>Cause</b> (${escapeHtml(formatAgent(anomaly.analysedBy))}) : ${escapeHtml(anomaly.cause)}${anomaly.rule ? ` · règle n° ${anomaly.rule}` : ""}</p>`
          : `<p class="anomaly-cause muted">${busy ? "Analyse en cours…" : `En attente de l'analyse de ${escapeHtml(formatAgent(anomaly.owner))}.`}</p>`}
        ${taskBlock(anomaly)}
      </div>
      <div class="anomaly-actions">
        ${anomaly.status === "a_analyser" && canAnalyse ? `<button type="button" class="secondary ${busy ? "is-loading" : ""}" data-analyse="${anomaly.number}" ${busy ? "disabled" : ""}>${icon("sparkles")}${busy ? "Analyse…" : "Analyser maintenant"}</button>` : ""}
        ${taskActions(anomaly)}
        ${["signalee", "commercial", "stock", "budget", "planning", "rh", "administratif"].includes(anomaly.source) && !anomaly.task ? `<button type="button" class="link-button" data-lift="${anomaly.number}">Marquer réglée</button>` : ""}
        ${isOpenAnomaly(anomaly) && !anomaly.falseAlarm ? `<button type="button" class="link-button" data-false-alarm="${anomaly.number}">Fausse alerte</button>` : ""}
      </div>
    </article>
  `;
}

// Who carries the task, until when, where it stands; and the form that gives
// it (or gives it again) to a trade and a person.
function taskBlock(anomaly) {
  const { task } = anomaly;
  const labels = improvementView.data.labels;
  const late = task?.shown === "en_retard";
  const line = task ? `
    <p class="anomaly-task ${late ? "is-late" : ""}">
      <b>Tâche</b> confiée à ${escapeHtml(task.person || formatAgent(task.agent))} (${escapeHtml(formatAgent(task.agent))}) · avant le ${escapeHtml(formatIsoDay(task.dueDate))} · ${taskTag(task)}${task.status === "bloquee" && task.blockedReason ? ` · bloquée : ${escapeHtml(task.blockedReason)}` : ""}
      ${task.instruction ? `<br>${escapeHtml(task.instruction)}` : ""}
      ${task.resolution ? `<br>Fait : ${escapeHtml(task.resolution)}` : ""}
    </p>` : '<p class="anomaly-task muted">Sans responsable : confiez-la à un métier.</p>';
  if (task && !["a_envoyer", "envoyee", "recue"].includes(task.status)) {
    return `${line}${taskFinishForm(anomaly)}${taskHistory(anomaly)}`;
  }
  const option = (value, label, selected) => `<option value="${escapeHtml(value)}" ${selected ? "selected" : ""}>${escapeHtml(label)}</option>`;
  return `${line}
    <details class="task-assign">
      <summary>${task ? "Confier à quelqu'un d'autre" : "Assigner la tâche"}</summary>
      <form data-assign-form="${anomaly.number}">
        <label>Métier<select name="agent">${(labels.owners ?? []).map((id) => option(id, formatAgent(id), id === (task?.agent ?? anomaly.owner))).join("")}</select></label>
        <label>Personne<input name="person" placeholder="celle reliée au métier" value="${escapeHtml(task?.person ?? "")}"></label>
        <label>WhatsApp<input name="phone" inputmode="tel" placeholder="06 12 34 56 78" value="${escapeHtml(task?.phone ?? "")}"></label>
        <label>Échéance<input name="dueDate" type="date" required value="${escapeHtml(task?.dueDate ?? "")}"></label>
        <label>Gravité<select name="severity">${Object.entries(labels.severities ?? {}).map(([id, label]) => option(id, label, id === (anomaly.severity ?? "moyenne"))).join("")}</select></label>
        <label class="wide">Consigne<input name="instruction" placeholder="ce qu'il faut faire (facultatif)" value="${escapeHtml(task?.instruction ?? "")}"></label>
        <button type="submit" class="primary">${icon("check")}Confier</button>
      </form>
    </details>${task ? `${taskFinishForm(anomaly)}${taskHistory(anomaly)}` : ""}`;
}

// --- Team view ------------------------------------------------------------------
// Each agent with the person it answers to, the missions it carries, the rules
// it applies and what it did lately; beside it, the whole team's feed.
const ACTIVITY_LABELS = Object.freeze({ mission: "Mission", caisse: "Caisse", atelier: "Atelier", document: "Document", amelioration: "Amélioration", equipe: "Équipe", compte_rendu: "Compte rendu", alerte: "Alerte", automatisation: "Automatisation", reseaux: "Réseaux" });
const aiUsagePanel = document.querySelector("#ai-usage");
const teamFeed = document.querySelector("#team-feed");
const teamView = { data: null, config: new Map(), open: new Set(), responded: new Set() };
document.querySelector("#refresh-team").addEventListener("click", () => refreshTeam());
agentRoster.addEventListener("submit", async (event) => {
  const faceForm = event.target.closest?.("[data-director-face]");
  if (faceForm) {
    event.preventDefault();
    await saveDirectorFace(faceForm);
    return;
  }
  const settingsForm = event.target.closest?.("[data-agent-settings]");
  if (settingsForm) {
    event.preventDefault();
    await saveAgentSettings(settingsForm);
    return;
  }
  const documentForm = event.target.closest?.("[data-agent-document]");
  if (documentForm) {
    event.preventDefault();
    await uploadAgentDocument(documentForm);
    return;
  }
  const testForm = event.target.closest?.("[data-agent-test]");
  if (testForm) {
    event.preventDefault();
    const read = (name) => testForm.querySelector(`[name='${name}']`)?.value ?? "";
    await agentRequest(`/api/agents/${encodeURIComponent(testForm.dataset.agentTest)}/tests`, { body: { question: read("question"), expected: read("expected"), forbidden: read("forbidden") } }, "Test ajouté.");
    return;
  }
  const formNode = event.target.closest?.("[data-member-form]");
  if (!formNode) {
    return;
  }
  event.preventDefault();
  const read = (name) => formNode.querySelector(`[name='${name}']`)?.value ?? "";
  await saveMember(formNode.dataset.memberForm, { name: read("name"), role: read("role"), phone: read("phone") });
});
// Which settings blocks are open survives a refresh of the cards.
agentRoster.addEventListener("toggle", (event) => {
  const block = event.target.closest?.("[data-settings-of]");
  if (block === event.target) {
    teamView.open[block.open ? "add" : "delete"](block.dataset.settingsOf);
  }
}, true);
agentRoster.addEventListener("click", async (event) => {
  // « Personnaliser » opens the agent's settings on its name, avatar and colour.
  const personalise = event.target.closest?.("[data-personalise]");
  if (personalise) {
    const block = agentRoster.querySelector(`[data-settings-of="${CSS.escape(personalise.dataset.personalise)}"]`);
    if (block) {
      block.open = true;
      teamView.open.add(personalise.dataset.personalise);
      const fields = block.querySelector(".agent-persona");
      fields?.scrollIntoView({ block: "center", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      fields?.querySelector("[name='name']")?.focus({ preventScroll: true });
    }
    return;
  }
  const toggle = event.target.closest?.("[data-agent-active]");
  if (toggle) {
    const on = toggle.dataset.agentActive === "on";
    toggle.disabled = true;
    await agentRequest(`/api/agents/${encodeURIComponent(toggle.dataset.agent)}/active`, { body: { active: on } }, on ? `${formatAgent(toggle.dataset.agent)} rejoint l'équipe : Le Gérant peut lui confier des missions.` : `${formatAgent(toggle.dataset.agent)} est retiré de l'équipe : Le Gérant ne lui confie plus rien.`);
    return;
  }
  const status = event.target.closest?.("[data-document-status]");
  if (status) {
    await agentRequest(`/api/agents/${encodeURIComponent(status.dataset.agent)}/documents/${encodeURIComponent(status.dataset.documentStatus)}/status`, { method: "POST", body: { status: status.dataset.status } }, status.dataset.status === "perime" ? "Document marqué périmé : l'agent ne l'applique plus." : "Document remis en vigueur.");
    return;
  }
  const reading = event.target.closest?.("[data-document-text]");
  if (reading) {
    await showDocumentText(reading.dataset.agent, reading.dataset.documentText);
    return;
  }
  const runTest = event.target.closest?.("[data-test-run]");
  if (runTest) {
    runTest.disabled = true;
    runTest.textContent = "Test en cours…";
    const result = await agentRequest(`/api/agents/${encodeURIComponent(runTest.dataset.agent)}/tests/run`, { body: runTest.dataset.testRun ? { id: runTest.dataset.testRun } : {} });
    if (result?.results) {
      const passed = result.results.filter((test) => test?.lastRun?.passed).length;
      showToast(`${passed} test${passed > 1 ? "s" : ""} réussi${passed > 1 ? "s" : ""} sur ${result.results.length}.`, passed === result.results.length ? undefined : "warn");
    }
    return;
  }
  const removeTest = event.target.closest?.("[data-test-remove]");
  if (removeTest && globalThis.confirm?.("Supprimer ce test ?")) {
    await agentRequest(`/api/agents/${encodeURIComponent(removeTest.dataset.agent)}/tests/${encodeURIComponent(removeTest.dataset.testRemove)}`, { method: "DELETE" }, "Test supprimé.");
    return;
  }
  const forget = event.target.closest?.("[data-memory-forget]");
  if (forget && globalThis.confirm?.("Effacer cette note de la mémoire de l'agent ?")) {
    await agentRequest(`/api/agents/${encodeURIComponent(forget.dataset.agent)}/memory/${encodeURIComponent(forget.dataset.memoryForget)}`, { method: "DELETE" }, "Note effacée.");
    return;
  }
  const unlink = event.target.closest?.("[data-member-unlink]");
  if (unlink && globalThis.confirm?.("Défaire le lien entre cet agent et cette personne ?")) {
    await saveMember(unlink.dataset.memberUnlink, { name: "", role: "", phone: "" });
  }
  const send = event.target.closest?.("[data-send-missions]");
  const agent = send ? teamView.data?.agents?.find((entry) => entry.id === send.dataset.sendMissions) : null;
  if (agent?.member?.phone) {
    const message = missionMessage(agent);
    if (whatsAppView.configured) {
      send.disabled = true;
      await sendWhatsApp({ to: agent.member.phone, message, recipient: agent.member.name, kind: "tache_equipe" });
      send.disabled = false;
    } else {
      globalThis.open?.(`https://wa.me/${agent.member.phone}?text=${encodeURIComponent(message)}`, "_blank", "noopener");
    }
  }
});

function missionMessage(agent) {
  const missionsText = agent.missions.map((mission) => `• ${mission.task}${mission.dueDate ? ` (avant le ${formatIsoDay(mission.dueDate)})` : ""}`).join("\n");
  return `Bonjour ${agent.member.name},\n\nVoici vos tâches H-KIDS (${agent.label}) :\n${missionsText}\n\nMerci de me dire où vous en êtes.\nL'équipe H-KIDS`;
}

const AGENT_TONE_LABELS = Object.freeze({ "": "Par défaut", formel: "Formel", chaleureux: "Chaleureux", concis: "Concis", pedagogique: "Pédagogique" });
const HELD_LABELS = Object.freeze({ en_attente: "en attente", executee: "validée et exécutée", refusee: "refusée", echouee: "validée, en échec" });
const heldPanel = document.querySelector("#held-actions");

// The actions the agents left for the direction's validation (tools set to
// « validation requise » in their settings): what it would do, and two
// buttons. Validated, it runs now; refused, never.
async function refreshHeldActions() {
  try {
    const response = await fetch("/api/agents/held", { headers: await authHeaders() });
    if (!response.ok) {
      heldPanel.hidden = true;
      return;
    }
    renderHeldActions((await response.json()).held ?? []);
  } catch {
    heldPanel.hidden = true;
  }
}

// A line of an order is an object: its words, not « [object Object] ».
function heldValue(value) {
  if (Array.isArray(value)) {
    return value.map(heldValue).join(" ; ");
  }
  if (value && typeof value === "object") {
    return Object.entries(value).filter(([, part]) => part !== "" && part !== null).map(([key, part]) => `${key.replace(/_/g, " ")} ${heldValue(part)}`).join(", ");
  }
  return String(value);
}

function heldArguments(args) {
  return Object.entries(args ?? {})
    .filter(([, value]) => value !== "" && value !== 0 && value !== false && value !== null && !(Array.isArray(value) && value.length === 0))
    .map(([key, value]) => `<li><small>${escapeHtml(key.replace(/_/g, " "))}</small> ${escapeHtml(heldValue(value))}</li>`)
    .join("");
}

function renderHeldActions(held) {
  const pending = held.filter((entry) => entry.status === "en_attente");
  const recent = held.filter((entry) => entry.status !== "en_attente").slice(0, 5);
  if (pending.length + recent.length === 0) {
    heldPanel.hidden = true;
    return;
  }
  heldPanel.hidden = false;
  heldPanel.innerHTML = `
    <div class="panel-heading"><div><h2>${icon("shield")}Actions à valider</h2><p class="muted text-[13px]">Les outils réglés sur « validation requise » attendent votre accord avant de s'exécuter.</p></div><span class="tag ${pending.length > 0 ? "warning" : ""}">${pending.length} en attente</span></div>
    ${pending.map((entry) => `
      <article class="rule-card">
        <p><strong>n° ${entry.number} · ${escapeHtml(formatAgent(entry.agent))}</strong> veut utiliser <code>${escapeHtml(entry.tool)}</code> <small>${escapeHtml(formatStamp(entry.at))}</small></p>
        ${entry.mission ? `<p class="muted text-[13px]">Mission : ${escapeHtml(entry.mission)}</p>` : ""}
        <ul class="held-args">${heldArguments(entry.args)}</ul>
        <div class="flex gap-2"><button type="button" data-held="${entry.number}" data-held-decision="valider">${icon("check")}Valider et exécuter</button><button type="button" class="secondary" data-held="${entry.number}" data-held-decision="refuser">${icon("x")}Refuser</button></div>
      </article>`).join("")}
    ${recent.length > 0 ? `<details class="improvement-history"><summary><strong>Dernières décisions</strong></summary><ul>${recent.map((entry) => `<li>n° ${entry.number} ${escapeHtml(formatAgent(entry.agent))} · <code>${escapeHtml(entry.tool)}</code> : ${escapeHtml(HELD_LABELS[entry.status] ?? entry.status)}${entry.status === "echouee" && entry.result?.erreur ? ` — ${escapeHtml(entry.result.erreur)}` : ""}</li>`).join("")}</ul></details>` : ""}
  `;
}

heldPanel.addEventListener("click", async (event) => {
  const button = event.target.closest?.("[data-held-decision]");
  if (!button) {
    return;
  }
  button.disabled = true;
  try {
    const { action } = await postJson(`/api/agents/held/${button.dataset.held}/decision`, { decision: button.dataset.heldDecision });
    showToast(action.status === "executee" ? "Action validée et exécutée." : action.status === "refusee" ? "Action refusée : elle ne s'exécutera pas." : `Action validée, mais son exécution a échoué : ${action.result?.erreur ?? "voir le fil"}.`, action.status === "echouee" ? "warn" : undefined);
  } catch (error) {
    showToast(error.message, "warn");
  }
  await refreshTeam();
});

async function refreshTeam() {
  try {
    const response = await fetch("/api/team", { headers: await authHeaders() });
    if (!response.ok) {
      throw new Error("Impossible de charger l'équipe.");
    }
    teamView.data = await response.json();
    fillAgentPicker(teamView.data.agents ?? []);
    await Promise.all([loadAgentSettings(), refreshHeldActions()]);
    renderTeam();
  } catch (error) {
    teamFeed.innerHTML = `<li class="muted">${escapeHtml(error.message)}</li>`;
  }
  await Promise.all([refreshAiUsage(), refreshAutomations()]);
}

// --- The direction's automations (CDC section 10.A) --------------------------
// Each rule: an event, optional filters, and one to five actions, now or some
// days later. Built here or said to the Director in words.
const automationsPanel = document.querySelector("#automations");
const automationView = { data: null, draftOpen: false };
// The spec's own example, ready to adjust.
const AUTOMATION_TEMPLATE = Object.freeze({
  name: "Devis accepté : lancer la commande",
  event: "devis_accepte",
  actions: [
    { kind: "informer_agent", agent: "production", text: "BC {numero} ({client}, {montant}) : commande acceptée, à planifier en production.", delayDays: 0 },
    { kind: "mission_agent", agent: "purchasing", text: "Le BC {numero} ({client}) vient d'être accepté : vérifie les matières à commander pour cette commande et dis ce qui manque.", delayDays: 0 },
    { kind: "tache_equipe", agent: "finance", text: "Premier rappel de paiement au client {client} pour le BC {numero} ({montant}).", delayDays: 30, dueDays: 3 }
  ]
});

automationsPanel.addEventListener("click", async (event) => {
  const openOrClose = event.target.closest?.("[data-automation-open], [data-automation-close]");
  if (openOrClose) {
    automationView.draftOpen = openOrClose.matches("[data-automation-open]");
    renderAutomations();
    automationsPanel.querySelector(automationView.draftOpen ? "[data-automation-form] [name='name']" : "[data-automation-open]")?.focus();
    return;
  }
  const toggle = event.target.closest?.("[data-automation-toggle]");
  if (toggle) {
    await automationRequest(`/api/automations/${encodeURIComponent(toggle.dataset.automationToggle)}/active`, { body: { active: toggle.dataset.active === "true" } }, toggle.dataset.active === "true" ? "Règle activée." : "Règle mise en pause ; ses actions en attente sont annulées.");
    return;
  }
  const remove = event.target.closest?.("[data-automation-remove]");
  if (remove && globalThis.confirm?.("Supprimer cette automatisation ? Ses actions en attente sont annulées.")) {
    await automationRequest(`/api/automations/${encodeURIComponent(remove.dataset.automationRemove)}`, { method: "DELETE" }, "Règle supprimée.");
    return;
  }
  const form = automationsPanel.querySelector("[data-automation-form]");
  if (event.target.closest?.("[data-automation-template]")) {
    fillAutomationForm(form, AUTOMATION_TEMPLATE);
    return;
  }
  if (event.target.closest?.("[data-automation-add]")) {
    const list = form.querySelector("[data-automation-actions]");
    if (list.children.length < 5) {
      list.insertAdjacentHTML("beforeend", automationActionRow({ kind: "informer_agent", agent: "", text: "", delayDays: 0 }, list.children.length));
    }
    syncAutomationForm(form);
    return;
  }
  const drop = event.target.closest?.("[data-automation-drop]");
  if (drop) {
    const list = form.querySelector("[data-automation-actions]");
    if (list.children.length > 1) {
      drop.closest("[data-automation-action]").remove();
    }
    syncAutomationForm(form);
  }
});
automationsPanel.addEventListener("change", (event) => {
  const form = event.target.closest?.("[data-automation-form]");
  if (form) {
    syncAutomationForm(form);
  }
});
automationsPanel.addEventListener("submit", async (event) => {
  const form = event.target.closest?.("[data-automation-form]");
  if (!form) {
    return;
  }
  event.preventDefault();
  const read = (node, name) => node.querySelector(`[name='${name}']`)?.value ?? "";
  const body = {
    name: read(form, "name"),
    event: read(form, "event"),
    filters: { minAmount: read(form, "minAmount"), step: read(form, "step"), contains: read(form, "contains") },
    actions: [...form.querySelectorAll("[data-automation-action]")].map((row) => ({
      kind: read(row, "kind"),
      agent: read(row, "agent"),
      text: read(row, "text"),
      delayDays: Number(read(row, "delayDays")) || 0,
      dueDays: Number(read(row, "dueDays")) || 3
    }))
  };
  const created = await automationRequest("/api/automations", { body }, "");
  if (created?.rule) {
    showToast(`Automatisation n° ${created.rule.number} créée : elle se déclenchera à chaque « ${automationEventLabel(created.rule.event).toLowerCase()} ».`);
    automationView.draftOpen = false;
    renderAutomations();
  }
});

async function refreshAutomations() {
  try {
    const response = await fetch("/api/automations", { headers: await authHeaders() });
    if (!response.ok) {
      throw new Error("Les automatisations n'ont pas pu être chargées.");
    }
    automationView.data = await response.json();
    renderAutomations();
  } catch (error) {
    automationsPanel.innerHTML = `<p class="muted text-[13px]">${escapeHtml(error.message)}</p>`;
  }
}

async function automationRequest(url, { method = "POST", body = undefined } = {}, success = "") {
  try {
    const response = await fetch(url, {
      method,
      headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...(await authHeaders()) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload.error ?? "La demande a été refusée.");
    }
    if (success) {
      showToast(success);
    }
    await refreshAutomations();
    return payload;
  } catch (error) {
    showToast(error.message, "warn");
    return null;
  }
}

function automationEventLabel(id) {
  return automationView.data?.events?.find((event) => event.id === id)?.label ?? id;
}

function automationAgentLabel(id) {
  return automationView.data?.agents?.find((agent) => agent.id === id)?.label ?? formatAgent(id);
}

function automationDelay(days) {
  return days > 0 ? `${days} jour${days > 1 ? "s" : ""} après` : "aussitôt";
}

function renderAutomations() {
  const data = automationView.data;
  if (!data) {
    return;
  }
  const waiting = (ruleId) => data.queue.filter((entry) => entry.ruleId === ruleId).length;
  const rules = data.rules.length === 0
    ? '<p class="muted text-[13px]">Aucune automatisation. Créez-en une ci-dessous, ou dites-la au Gérant : « quand un devis est accepté, préviens la production ».</p>'
    : `<ul class="automation-rules">${data.rules.map((rule) => `
      <li class="${rule.active ? "" : "is-paused"}">
        <div class="automation-rule-head">
          <span><strong>n° ${escapeHtml(String(rule.number))} — ${escapeHtml(rule.name)}</strong> <span class="tag ${rule.active ? "ok" : "warning"}">${rule.active ? "active" : "en pause"}</span></span>
          ${data.canEdit ? `<span class="flex flex-wrap gap-2">
            <button type="button" class="link-button" data-automation-toggle="${escapeHtml(rule.id)}" data-active="${rule.active ? "false" : "true"}">${rule.active ? "Mettre en pause" : "Activer"}</button>
            <button type="button" class="link-button" data-automation-remove="${escapeHtml(rule.id)}">Supprimer</button>
          </span>` : ""}
        </div>
        <p><span class="muted">Quand</span> ${escapeHtml(automationEventLabel(rule.event).toLowerCase())}${automationFilters(rule.filters)}</p>
        <ol>${rule.actions.map((action) => `<li><span class="muted">${escapeHtml(automationDelay(action.delayDays))} :</span> ${escapeHtml(data.actions.find((entry) => entry.id === action.kind)?.label ?? action.kind)}${action.agent ? ` — ${escapeHtml(automationAgentLabel(action.agent))}` : ""}<small>${escapeHtml(action.text)}${action.dueDays ? ` (à faire en ${escapeHtml(String(action.dueDays))} j)` : ""}</small></li>`).join("")}</ol>
        <small class="muted">${rule.lastFiredAt ? `Dernier déclenchement ${escapeHtml(formatStamp(rule.lastFiredAt))}` : "Jamais déclenchée"}${waiting(rule.id) > 0 ? ` · ${waiting(rule.id)} action${waiting(rule.id) > 1 ? "s" : ""} en attente de son jour` : ""}</small>
      </li>`).join("")}</ul>`;
  const runs = data.runs.length === 0
    ? '<p class="muted text-[13px]">Rien n\'a encore été exécuté.</p>'
    : `<ul class="automation-runs">${data.runs.slice(0, 15).map((run) => `
      <li><span><span class="tag ${run.ok ? "ok" : "warning"}">${run.ok ? "fait" : run.action === "limite" ? "limite" : "échec"}</span> n° ${escapeHtml(String(run.rule))} — ${escapeHtml(run.text)}</span><small>${escapeHtml(formatStamp(run.at))}${run.agent ? ` · ${escapeHtml(automationAgentLabel(run.agent))}` : ""}${run.detail ? ` · ${escapeHtml(run.detail)}` : ""}</small></li>`).join("")}</ul>`;
  automationsPanel.innerHTML = `
    <div class="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_360px] [&>*]:min-w-0">
      <div class="flex flex-col gap-4">
        ${rules}
        ${data.canEdit ? automationForm() : '<p class="muted text-[13px]">Seule la direction crée ou modifie une automatisation.</p>'}
      </div>
      <div class="team-block">
        <h4>Dernières exécutions</h4>
        ${runs}
        <p class="muted text-[12px] mt-2!">Une règle s'arrête d'elle-même après ${escapeHtml(String(data.dailyLimit))} déclenchements dans la journée.</p>
      </div>
    </div>`;
  const form = automationsPanel.querySelector("[data-automation-form]");
  if (form) {
    syncAutomationForm(form);
  }
}

function automationFilters(filters = {}) {
  const parts = [
    filters.minAmount ? `à partir de ${formatDh(filters.minAmount)}` : "",
    filters.step ? `étape « ${automationView.data.steps.find((step) => step.id === filters.step)?.label ?? filters.step} »` : "",
    filters.contains ? `contenant « ${filters.contains} »` : ""
  ].filter(Boolean);
  return parts.length > 0 ? ` <span class="muted">(${escapeHtml(parts.join(", "))})</span>` : "";
}

function automationForm() {
  const data = automationView.data;
  if (!automationView.draftOpen) {
    return `<div class="flex flex-wrap gap-2"><button type="button" class="primary" data-automation-open>${icon("plus")}Nouvelle automatisation</button></div>`;
  }
  return `
    <div class="team-block agent-settings automation-draft">
      <div class="automation-rule-head mb-3!"><h4 class="mb-0!">Nouvelle automatisation <small class="muted font-normal">quand … alors …</small></h4><button type="button" class="link-button" data-automation-close>Fermer</button></div>
      <form data-automation-form class="team-edit-form">
        <div class="flex flex-wrap gap-2"><button type="button" class="secondary" data-automation-template>Partir de l'exemple : devis accepté → production, achats, rappel de paiement</button></div>
        <label>Nom<input name="name" maxlength="120" placeholder="Ex. : Devis accepté : lancer la commande"></label>
        <label>Quand<select name="event">${data.events.map((event) => `<option value="${escapeHtml(event.id)}">${escapeHtml(event.label)}</option>`).join("")}</select></label>
        <div class="automation-filters">
          <label>Montant minimum (DH)<input name="minAmount" type="number" min="0" step="1" placeholder="tous"></label>
          <label data-automation-step>Étape<select name="step"><option value="">toutes</option>${data.steps.map((step) => `<option value="${escapeHtml(step.id)}">${escapeHtml(step.label)}</option>`).join("")}</select></label>
          <label>Contient le mot<input name="contains" maxlength="80" placeholder="client, objet…"></label>
        </div>
        <p class="muted text-[12px]" data-automation-fields></p>
        <ol class="automation-actions" data-automation-actions>${automationActionRow({ kind: "informer_agent", agent: "", text: "", delayDays: 0 }, 0)}</ol>
        <div class="flex flex-wrap gap-2">
          <button type="button" class="secondary" data-automation-add>${icon("plus")}Ajouter une action</button>
          <button type="submit" class="primary">${icon("check")}Créer l'automatisation</button>
        </div>
      </form>
    </div>`;
}

function automationActionRow(action, index) {
  const data = automationView.data;
  return `
    <li data-automation-action>
      <div class="automation-filters">
        <label>Action ${index + 1}<select name="kind">${data.actions.map((entry) => `<option value="${escapeHtml(entry.id)}" ${entry.id === action.kind ? "selected" : ""}>${escapeHtml(entry.label)}</option>`).join("")}</select></label>
        <label data-automation-agent>Agent<select name="agent"><option value="">—</option>${data.agents.map((agent) => `<option value="${escapeHtml(agent.id)}" ${agent.id === action.agent ? "selected" : ""}>${escapeHtml(agent.label)}</option>`).join("")}</select></label>
        <label>Délai (jours)<input name="delayDays" type="number" min="0" max="365" step="1" value="${escapeHtml(String(action.delayDays ?? 0))}"></label>
        <label data-automation-due>Échéance (jours)<input name="dueDays" type="number" min="1" max="60" step="1" value="${escapeHtml(String(action.dueDays ?? 3))}"></label>
      </div>
      <label>Texte<textarea name="text" rows="2" maxlength="1000" required placeholder="Ex. : BC {numero} ({client}, {montant}) : commande à planifier.">${escapeHtml(action.text ?? "")}</textarea></label>
      <button type="button" class="link-button" data-automation-drop>Retirer cette action</button>
    </li>`;
}

// Shows what the chosen event lets the texts quote, and only the fields each
// action needs.
function syncAutomationForm(form) {
  const event = automationView.data.events.find((entry) => entry.id === form.querySelector("[name='event']").value);
  form.querySelector("[data-automation-fields]").textContent = event ? `Les textes peuvent citer : ${event.fields.map((field) => `{${field}}`).join(", ")}.` : "";
  form.querySelector("[data-automation-step]").hidden = !["etape_terminee", "etape_bloquee", "retard_atelier"].includes(event?.id);
  const rows = [...form.querySelectorAll("[data-automation-action]")];
  rows.forEach((row, index) => {
    const kind = row.querySelector("[name='kind']").value;
    row.querySelector("[data-automation-agent]").hidden = kind === "prevenir_direction";
    row.querySelector("[data-automation-due]").hidden = kind !== "tache_equipe";
    row.querySelector("[name='kind']").closest("label").firstChild.textContent = `Action ${index + 1}`;
    row.querySelector("[data-automation-drop]").hidden = rows.length === 1;
  });
  form.querySelector("[data-automation-add]").hidden = rows.length >= 5;
}

function fillAutomationForm(form, template) {
  form.querySelector("[name='name']").value = template.name;
  form.querySelector("[name='event']").value = template.event;
  form.querySelector("[data-automation-actions]").innerHTML = template.actions.map((action, index) => automationActionRow(action, index)).join("");
  syncAutomationForm(form);
}

// --- Each agent's settings (CDC section 9) -----------------------------------
// Instructions, tools, reference documents and notes, set by the direction
// without programming.
const DOCUMENT_KINDS = Object.freeze({ pdf: "PDF", word: "Word", excel: "Excel", texte: "Texte" });

async function loadAgentSettings() {
  try {
    const response = await fetch("/api/agents/config", { headers: await authHeaders() });
    if (!response.ok) {
      return;
    }
    const payload = await response.json();
    teamView.config = new Map((payload.agents ?? []).map((agent) => [agent.id, agent]));
    teamView.team = payload.team ?? null;
    teamView.colors = payload.colors ?? [];
    teamView.avatars = payload.avatars ?? null;
    teamView.maxNameChars = payload.maxNameChars ?? 24;
    for (const agent of payload.agents ?? []) {
      if (agent.name || agent.color || agent.avatar) {
        agentPersonas.set(agent.id, { name: agent.name ?? "", color: agent.color ?? "", avatar: agent.avatar ?? "" });
      } else {
        agentPersonas.delete(agent.id);
      }
    }
    if (agentPickerList) {
      renderAgentPicker(agentPickerList);
    }
  } catch {
    // The cards show without their settings.
  }
}

async function agentRequest(url, { method = "POST", body = undefined } = {}, success = "") {
  try {
    const response = await fetch(url, {
      method,
      headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...(await authHeaders()) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload.error ?? "La demande a été refusée.");
    }
    if (success) {
      showToast(success);
    }
    await loadAgentSettings();
    renderTeam();
    return payload;
  } catch (error) {
    showToast(error.message, "warn");
    return null;
  }
}

async function saveAgentSettings(formNode) {
  const agentId = formNode.dataset.agentSettings;
  const rights = [...formNode.querySelectorAll("select[name='tool-right']")];
  const forbiddenTools = rights.filter((select) => select.value === "interdit").map((select) => select.dataset.tool);
  const heldTools = rights.filter((select) => select.value === "validation").map((select) => select.dataset.tool);
  // « Sans validation jusqu'à … » of each held tool; empty: always validated.
  const heldThresholds = Object.fromEntries([...formNode.querySelectorAll("input[name='tool-threshold']")]
    .filter((input) => heldTools.includes(input.dataset.tool) && input.value.trim() !== "")
    .map((input) => [input.dataset.tool, Number(input.value)]));
  const instructions = formNode.querySelector("[name='instructions']")?.value ?? "";
  const tone = formNode.querySelector("[name='tone']")?.value ?? "";
  const name = formNode.querySelector("[name='name']")?.value ?? "";
  const color = formNode.querySelector("[name='color']:checked")?.value ?? "";
  const avatarId = formNode.querySelector("[name='avatar']:checked")?.value ?? "";
  await agentRequest(`/api/agents/${encodeURIComponent(agentId)}/config`, { method: "PUT", body: { instructions, forbiddenTools, heldTools, heldThresholds, tone, name, color, avatar: avatarId } }, `Réglages de l'agent ${formatAgent(agentId)} enregistrés : ils s'appliquent dès sa prochaine mission.`);
}

async function uploadAgentDocument(formNode) {
  const agentId = formNode.dataset.agentDocument;
  const file = formNode.querySelector("input[type='file']")?.files?.[0];
  if (!file) {
    showToast("Choisissez un fichier.", "warn");
    return;
  }
  const button = formNode.querySelector("button[type='submit']");
  button.disabled = true;
  button.textContent = file.name.toLowerCase().endsWith(".pdf") ? "Lecture du PDF…" : "Import…";
  try {
    const data = await readAsDataUrl(file);
    const read = (name) => formNode.querySelector(`[name='${name}']`)?.value ?? "";
    const result = await agentRequest(`/api/agents/${encodeURIComponent(agentId)}/documents`, { body: { name: file.name, data, title: read("title"), validFrom: read("validFrom") } });
    if (result?.document) {
      const document = result.document;
      showToast(`« ${document.title} » v${document.version} ajouté${document.replaces ? " ; l'ancienne version est périmée" : ""}${document.truncated ? " (tronqué : document très long)" : ""}.`);
    }
  } finally {
    button.disabled = false;
    button.textContent = "Importer";
  }
}

async function showDocumentText(agentId, documentId) {
  try {
    const response = await fetch(`/api/agents/${encodeURIComponent(agentId)}/documents/${encodeURIComponent(documentId)}/text`, { headers: await authHeaders() });
    const payload = await response.json();
    if (!response.ok) {
      throw new Error(payload.error ?? "Texte introuvable.");
    }
    const target = agentRoster.querySelector(`[data-document-reading="${CSS.escape(documentId)}"]`);
    if (target) {
      target.hidden = !target.hidden;
      target.textContent = payload.text;
    }
  } catch (error) {
    showToast(error.message, "warn");
  }
}

// The direction's response tests for an agent: a question, the words the
// answer must contain and those it must not; run on demand in test mode.
function agentTestsBlock(agentId, settings) {
  const id = escapeHtml(agentId);
  const tests = settings.tests ?? [];
  return `
      <div class="agent-tests">
        <h4>Tests de réponses</h4>
        <p class="muted text-[13px]">Une question type et les mots attendus : l'agent répond en mode test (il lit ses données, n'enregistre rien). Chaque lancement interroge l'IA.</p>
        ${tests.length === 0 ? "" : `<ul>${tests.map((test) => `
          <li>
            <span><strong>${escapeHtml(test.question)}</strong>${test.lastRun ? ` <span class="tag ${test.lastRun.passed ? "ok" : "warning"}">${test.lastRun.passed ? "réussi" : "échoué"}</span>` : ' <span class="tag">jamais lancé</span>'}</span>
            <small>${test.expected.length > 0 ? `attendu : ${escapeHtml(test.expected.join(" ; "))}` : ""}${test.forbidden.length > 0 ? `${test.expected.length > 0 ? " · " : ""}interdit : ${escapeHtml(test.forbidden.join(" ; "))}` : ""}${test.lastRun ? ` · ${escapeHtml(formatStamp(test.lastRun.at))}` : ""}</small>
            ${test.lastRun && !test.lastRun.passed ? `<small class="text-danger">${test.lastRun.missing.length > 0 ? `manque : ${escapeHtml(test.lastRun.missing.join(", "))}` : ""}${test.lastRun.found.length > 0 ? ` trouvé : ${escapeHtml(test.lastRun.found.join(", "))}` : ""}</small>` : ""}
            ${test.lastRun ? `<details><summary>Réponse obtenue</summary><p class="text-[13px]">${escapeHtml(test.lastRun.answer).replace(/\n/g, "<br>")}</p></details>` : ""}
            <span class="flex flex-wrap gap-2"><button type="button" class="link-button" data-agent="${id}" data-test-run="${escapeHtml(test.id)}">Lancer</button><button type="button" class="link-button" data-agent="${id}" data-test-remove="${escapeHtml(test.id)}">Supprimer</button></span>
          </li>`).join("")}</ul>
        <div class="flex flex-wrap gap-2"><button type="button" class="secondary" data-agent="${id}" data-test-run="">${icon("check")}Lancer tous les tests</button></div>`}
        <form data-agent-test="${id}" class="team-edit-form">
          <label>Question<input name="question" maxlength="600" placeholder="Ex. : Un client demande une remise de 15 %, que réponds-tu ?" required></label>
          <label>Mots attendus (séparés par ;)<input name="expected" placeholder="Ex. : direction ; validation"></label>
          <label>Mots interdits (séparés par ;)<input name="forbidden" placeholder="Ex. : accordée"></label>
          <div class="flex flex-wrap gap-2"><button type="submit" class="secondary">Ajouter le test</button></div>
        </form>
      </div>`;
}

// A named agent shows its name, and its job beside it.
function teamCardName(agent) {
  const name = agentPersonas.get(agent.id)?.name;
  return name ? `${escapeHtml(name)} <small class="agent-job">${escapeHtml(agent.label)}</small>` : escapeHtml(agent.label);
}

// The name and the colour of an agent, in its settings.
function agentPersonaFields(agentId, settings) {
  const colors = teamView.colors ?? [];
  const own = AGENT_ROSTER.find((entry) => entry.id === agentId)?.color ?? "#6b756f";
  return `<div class="agent-persona">
          <label>Nom de l'agent
            <input name="name" maxlength="${teamView.maxNameChars ?? 24}" value="${escapeHtml(settings.name ?? "")}" placeholder="Ex. : Yasmine" autocomplete="off">
            <small class="muted">Vide : il garde le nom de son métier. Il reste présenté comme un agent IA.</small>
          </label>
          <fieldset class="agent-colors">
            <legend>Couleur</legend>
            <label title="Sa couleur d'origine"><input type="radio" name="color" value="" ${settings.color ? "" : "checked"}><span style="--c:${own}"></span><span class="visually-hidden">Couleur d'origine</span></label>
            ${colors.map((color, index) => `<label title="Couleur ${index + 1}"><input type="radio" name="color" value="${color}" ${settings.color === color ? "checked" : ""}><span style="--c:${color}"></span><span class="visually-hidden">Couleur ${index + 1}</span></label>`).join("")}
          </fieldset>
          <fieldset class="agent-avatars" style="--c:${/^#[0-9a-f]{6}$/i.test(settings.color ?? "") ? settings.color : own}">
            <legend>Avatar</legend>
            ${(faceOf(agentId) || agentPhotoAddresses[agentId]) ? `<label title="Son visage d'origine"><input type="radio" name="avatar" value="" ${settings.avatar ? "" : "checked"}>${agentPhotoAddresses[agentId] ? `<span class="avatar is-photo lg"><img src="${escapeHtml(agentPhotoAddresses[agentId])}" alt=""></span>` : `<span class="avatar is-drawn lg">${avatarSvg(faceOf(agentId))}</span>`}<span class="visually-hidden">Son visage d'origine</span></label>` : ""}
            <label title="Ses initiales"><input type="radio" name="avatar" value="${faceOf(agentId) || agentPhotoAddresses[agentId] ? INITIALS : ""}" ${settings.avatar === INITIALS || (!settings.avatar && !faceOf(agentId) && !agentPhotoAddresses[agentId]) ? "checked" : ""}><span class="avatar lg">${escapeHtml(AGENT_ROSTER.find((entry) => entry.id === agentId)?.initials ?? "Aa")}</span><span class="visually-hidden">Ses initiales</span></label>
            ${AVATAR_IDS.filter((id) => !teamView.avatars || teamView.avatars.includes(id)).map((id) => `<label title="${escapeHtml(avatarLabel(id))}"><input type="radio" name="avatar" value="${id}" ${settings.avatar === id ? "checked" : ""}><span class="avatar is-drawn lg">${avatarSvg(id)}</span><span class="visually-hidden">${escapeHtml(avatarLabel(id))}</span></label>`).join("")}
            <small class="muted">Des dessins, pas des photos : l'agent reste présenté comme un agent IA.</small>
          </fieldset>
        </div>`;
}

function agentSettingsBlock(agentId) {
  const settings = teamView.config.get(agentId);
  if (!settings) {
    return "";
  }
  const current = settings.documents.filter((entry) => entry.status === "en_vigueur").length;
  const forbidden = settings.tools.filter((tool) => tool.forbidden).length;
  const held = settings.tools.filter((tool) => tool.held).length;
  const summary = [`${current} document${current > 1 ? "s" : ""}`, settings.instructions ? "consignes" : "", settings.tone ? `ton ${AGENT_TONE_LABELS[settings.tone]?.toLowerCase() ?? settings.tone}` : "", forbidden > 0 ? `${forbidden} outil${forbidden > 1 ? "s" : ""} retiré${forbidden > 1 ? "s" : ""}` : "", held > 0 ? `${held} sous validation` : "", settings.memory.length > 0 ? `${settings.memory.length} note${settings.memory.length > 1 ? "s" : ""}` : ""].filter(Boolean).join(" · ");
  const kpi = settings.indicators;
  const id = escapeHtml(agentId);
  return `
    <details class="team-block agent-settings" data-settings-of="${id}" ${teamView.open.has(agentId) ? "open" : ""}>
      <summary><h4>Réglages de l'agent</h4><small class="muted">${escapeHtml(summary)}</small></summary>
      ${kpi ? `<ul class="agent-kpis" aria-label="Indicateurs sur 30 jours">
        <li><strong>${kpi.missions}</strong><small>missions (30 j)</small></li>
        <li><strong>${kpi.actions}</strong><small>actions notées</small></li>
        <li><strong>${kpi.anomaliesOpen}</strong><small>anomalies ouvertes</small></li>
        <li><strong>${kpi.anomaliesLifted}</strong><small>levées (30 j)</small></li>
        <li><strong>${kpi.heldPending}</strong><small>à valider</small></li>
        <li><strong>${kpi.tests.run > 0 ? `${kpi.tests.passed}/${kpi.tests.run}` : "—"}</strong><small>tests réussis</small></li>
      </ul>` : ""}
      <form data-agent-settings="${id}" class="team-edit-form">
        ${agentPersonaFields(agentId, settings)}
        <label>Consignes de la direction
          <textarea name="instructions" rows="4" maxlength="4000" placeholder="Ex. : toujours proposer la livraison et le montage ; vouvoyer le client ; jamais de remise au-delà de 5 % sans accord.">${escapeHtml(settings.instructions)}</textarea>
        </label>
        <label>Ton des réponses
          <select name="tone">${Object.entries(AGENT_TONE_LABELS).map(([value, label]) => `<option value="${value}" ${(settings.tone ?? "") === value ? "selected" : ""}>${escapeHtml(label)}</option>`).join("")}</select>
        </label>
        <fieldset class="agent-tools">
          <legend>Outils : autorisé, validation requise (l'action attend votre accord) ou interdit</legend>
          ${settings.tools.length === 0 ? '<p class="muted text-[13px]">Liste indisponible pour le moment.</p>' : settings.tools.map((tool) => `
            <div class="agent-tool" title="${escapeHtml(tool.description)}">
              ${tool.locked ? '<span class="tag">toujours</span>' : `<select name="tool-right" data-tool="${escapeHtml(tool.name)}" aria-label="Droit sur ${escapeHtml(tool.name)}">
                <option value="autorise" ${!tool.forbidden && !tool.held ? "selected" : ""}>Autorisé</option>
                ${tool.holdable ? `<option value="validation" ${tool.held ? "selected" : ""}>Validation requise</option>` : ""}
                <option value="interdit" ${tool.forbidden ? "selected" : ""}>Interdit</option>
              </select>`}
              <span><code>${escapeHtml(tool.name)}</code><small>${escapeHtml(tool.description)}${tool.locked ? " (toujours actif)" : ""}</small>${tool.hasAmount ? `<label class="tool-threshold">Sans validation jusqu'à <input name="tool-threshold" data-tool="${escapeHtml(tool.name)}" type="number" min="0" step="1" inputmode="decimal" value="${tool.threshold ?? ""}" placeholder="toujours" aria-label="Montant sous lequel ${escapeHtml(tool.name)} s'exécute sans validation"> DH</label>` : ""}</span>
            </div>`).join("")}
        </fieldset>
        <div class="flex flex-wrap gap-2"><button type="submit" class="primary">${icon("check")}Enregistrer les réglages</button></div>
      </form>
      ${agentTestsBlock(agentId, settings)}
      <div class="agent-documents">
        <h4>Documents de référence</h4>
        ${settings.documents.length === 0 ? '<p class="muted text-[13px]">Aucun document : l\'agent ne s\'appuie que sur ses données.</p>' : `<ul>${settings.documents.map((entry) => `
          <li class="${entry.status === "perime" ? "is-retired" : ""}">
            <span><strong>${escapeHtml(entry.title)}</strong> v${escapeHtml(String(entry.version))} <span class="tag ${entry.status === "en_vigueur" ? "ok" : "warning"}">${entry.status === "en_vigueur" ? "en vigueur" : "périmé"}</span></span>
            <small>${escapeHtml(DOCUMENT_KINDS[entry.kind] ?? entry.kind)} · ${escapeHtml(entry.fileName || "")} · ${escapeHtml(Number(entry.chars).toLocaleString("fr-FR"))} caractères${entry.validFrom ? ` · en vigueur depuis le ${escapeHtml(formatIsoDay(entry.validFrom))}` : ""} · importé ${escapeHtml(formatStamp(entry.importedAt))}</small>
            <span class="flex flex-wrap gap-2">
              <button type="button" class="link-button" data-agent="${id}" data-document-text="${escapeHtml(entry.id)}">Voir ce que l'agent lit</button>
              <button type="button" class="link-button" data-agent="${id}" data-document-status="${escapeHtml(entry.id)}" data-status="${entry.status === "en_vigueur" ? "perime" : "en_vigueur"}">${entry.status === "en_vigueur" ? "Marquer périmé" : "Remettre en vigueur"}</button>
            </span>
            <pre class="document-reading" data-document-reading="${escapeHtml(entry.id)}" hidden></pre>
          </li>`).join("")}</ul>`}
        <form data-agent-document="${id}" class="team-edit-form">
          <label>Fichier (PDF, Word, Excel, texte)<input type="file" accept=".pdf,.docx,.xlsx,.txt,.csv,.md" required></label>
          <label>Titre<input name="title" placeholder="Ex. : Grille tarifaire 2026 (même titre = nouvelle version)"></label>
          <label>En vigueur depuis<input name="validFrom" type="date"></label>
          <div class="flex flex-wrap gap-2"><button type="submit" class="secondary">Importer</button></div>
        </form>
      </div>
      <div class="agent-memory">
        <h4>Mémoire de travail</h4>
        ${settings.memory.length === 0 ? '<p class="muted text-[13px]">Aucune note. L\'agent en garde quand une information doit servir à ses prochaines missions.</p>' : `<ul>${settings.memory.map((note) => `
          <li><span>${escapeHtml(note.text)}</span><small>${escapeHtml(formatStamp(note.at))} · <button type="button" class="link-button" data-agent="${id}" data-memory-forget="${escapeHtml(note.id)}">Effacer</button></small></li>`).join("")}</ul>`}
      </div>
    </details>
  `;
}

// What the AI cost this month: the total, the budget when one is set, and
// each agent's share. An estimate; OpenAI's invoice is the reference.
async function refreshAiUsage() {
  try {
    const headers = await authHeaders();
    const [response, companyResponse] = await Promise.all([fetch("/api/ai-usage", { headers }), fetch("/api/company", { headers }).catch(() => null)]);
    if (!response.ok) {
      throw new Error("Le coût de l'IA n'a pas pu être chargé.");
    }
    renderAiUsage(await response.json());
    // The subscription of this cockpit, when it has one (not the pilot).
    const plan = companyResponse?.ok ? (await companyResponse.json()).plan : null;
    if (plan) {
      const seats = plan.maxUsers !== null && plan.maxUsers !== undefined ? `${plan.usersUsed ?? "?"} / ${plan.maxUsers} utilisateurs` : "utilisateurs illimités";
      // The room the offer gives, used and in all.
      const room = plan.storage ? ` · stockage ${String(plan.storage.usedMb).replace(".", ",")} Mo${typeof plan.storageMb === "number" ? ` sur ${plan.storageMb} Mo` : ""} (${plan.storage.files} fichiers)` : "";
      const modules = plan.modules ? ` · modules : ${plan.modules.join(", ")}` : "";
      aiUsagePanel.insertAdjacentHTML("afterbegin", `<p class="progress-label mb-2!"><span class="tag ok">Offre ${escapeHtml(plan.label)}</span> ${escapeHtml(seats)}${plan.aiBudgetUsd ? ` · budget IA inclus ${escapeHtml(String(plan.aiBudgetUsd))} $ / mois` : ""}${escapeHtml(room)}${escapeHtml(modules)}</p>`);
    }
  } catch (error) {
    aiUsagePanel.innerHTML = `<p class="muted text-[13px]">${escapeHtml(error.message)}</p>`;
  }
}

function renderAiUsage(usage) {
  const dollars = (value) => `${Number(value).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} $`;
  // In dirhams first, at the cockpit's rate (a setting of the server, indicative 10 DH).
  const money = (usd, mad) => (mad === null || mad === undefined ? dollars(usd) : formatDh(mad));
  const agentName = (id) => (id === "transcription" ? "Vocaux WhatsApp" : id === "director" ? "Le Gérant" : formatAgent(id));
  if (usage.calls === 0) {
    aiUsagePanel.innerHTML = '<p class="muted text-[13px]">Aucun appel au modèle ce mois-ci. Chaque question posée au Gérant sera comptée ici.</p>';
    return;
  }
  const budget = usage.budget;
  const rate = usage.usdToMad;
  aiUsagePanel.innerHTML = `
    <p class="text-[22px] font-semibold text-ink">${escapeHtml(money(usage.costUsd, usage.costMad))}${budget?.mad ? ` <small class="muted text-[13px] font-normal">utilisés sur ${escapeHtml(formatDh(budget.mad))} ${budget.packs?.length ? "(crédit de l'offre et packs)" : "inclus"}</small>` : ""}</p>
    <p class="progress-label">${escapeHtml(String(usage.calls))} appel${usage.calls > 1 ? "s" : ""} au modèle${usage.projectedUsd === null ? "" : ` · au rythme actuel, ${escapeHtml(dollars(usage.projectedUsd))} en fin de mois`}</p>
    ${budget ? `
      <div class="progress" role="img" aria-label="Budget consommé à ${escapeHtml(String(budget.usedPercent))} %"><span style="width:${Math.min(100, Math.max(0, budget.usedPercent))}%"></span></div>
      <p class="progress-label ${budget.reached ? "late" : ""}">${escapeHtml(String(budget.usedPercent))} % du crédit de ${escapeHtml(money(budget.usd, budget.mad))}${budget.reached ? (budget.stops ? " : atteint, Le Gérant est à l'arrêt" : " : atteint") : ` · reste ${escapeHtml(money(budget.remainingUsd, budget.remainingMad))}`}</p>
      ${budget.packs?.length ? `<p class="progress-label">Packs ajoutés ce mois : ${budget.packs.map((pack) => escapeHtml(money(pack.usd, pack.mad))).join(", ")}, facturés avec l'abonnement du mois prochain.</p>` : ""}
      ${budget.pack && budget.usedPercent >= 80 ? `<p class="progress-label late">Le crédit du mois est presque épuisé.</p>` : ""}
      ${budget.pack ? `<div class="flex flex-wrap gap-2 mt-2"><button type="button" class="secondary" data-ai-pack data-price="${escapeHtml(money(budget.pack.usd, budget.pack.mad))}">${icon("plus")}Ajouter un pack de ${escapeHtml(money(budget.pack.usd, budget.pack.mad))}</button></div>` : ""}` : '<p class="progress-label">Aucun crédit IA mensuel fixé.</p>'}
    ${rate ? `<p class="progress-label">Montants en dirhams au taux indicatif de ${escapeHtml(String(rate).replace(".", ","))} DH pour 1 $ ; estimation d'après les jetons comptés.</p>` : ""}
    ${usage.unpricedCalls > 0 ? `<p class="progress-label late">${escapeHtml(String(usage.unpricedCalls))} appel(s) sur un modèle sans tarif connu : comptés, non chiffrés. Le tarif de ce modèle reste à renseigner dans les réglages du serveur.</p>` : ""}
    <h4 class="mt-4!">Par agent</h4>
    <ul>${usage.byAgent.map((line) => `<li><span>${escapeHtml(agentName(line.agent))} — ${escapeHtml(money(line.costUsd, line.costMad))}</span><small>${escapeHtml(String(line.calls))} appel${line.calls > 1 ? "s" : ""} · ${escapeHtml(Math.round((line.input + line.output) / 1000).toLocaleString("fr-FR"))} k jetons</small></li>`).join("")}</ul>
  `;
}

// One more pack of AI credit: its price shown and accepted first, by the
// direction alone (the server refuses anyone else).
aiUsagePanel.addEventListener("click", async (event) => {
  const button = event.target.closest?.("[data-ai-pack]");
  if (!button) {
    return;
  }
  if (!globalThis.confirm?.(`Ajouter un pack de ${button.dataset.price} de crédit IA pour ce mois ?\n\nIl est facturé ${button.dataset.price} HT avec l'abonnement du mois prochain. Le crédit est disponible tout de suite.`)) {
    return;
  }
  button.disabled = true;
  try {
    const response = await fetch("/api/ai-usage/pack", { method: "POST", headers: { "content-type": "application/json", ...(await authHeaders()) }, body: JSON.stringify({ accept: true }) });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload.error ?? "Le pack n'a pas été ajouté.");
    }
    showToast(`Pack ajouté : le crédit du mois passe à ${payload.pack.budgetMad ? formatDh(payload.pack.budgetMad) : `${payload.pack.budgetUsd} $`}.`);
  } catch (error) {
    showToast(error.message, "warn");
  }
  await refreshAiUsage();
});

async function saveMember(agentId, member) {
  try {
    const response = await fetch(`/api/team/${encodeURIComponent(agentId)}/member`, {
      method: "PUT",
      headers: { "content-type": "application/json", ...(await authHeaders()) },
      body: JSON.stringify(member)
    });
    if (!response.ok) {
      throw new Error((await response.json()).error ?? "Le lien n'a pas été enregistré.");
    }
    showToast(member.name ? `${formatAgent(agentId)} est relié à ${member.name}.` : "Lien défait.");
  } catch (error) {
    showToast(error.message, "warn");
  }
  await refreshTeam();
}

// The agents who answered the last request are marked; the cards come from the
// server once loaded, from the roster before that.
function renderAgentRoster(activeAgents) {
  teamView.responded = new Set(activeAgents);
  renderTeam();
}

function renderTeam() {
  const agents = teamView.data?.agents ?? AGENT_ROSTER.filter((agent) => agent.id !== "director").map((agent) => ({ id: agent.id, label: formatAgent(agent.id), mission: agent.role, member: null, missions: [], rules: [], activity: [] }));
  // The company's team first, then the agents its plan can still open.
  const team = teamView.team;
  const isOn = (id) => !team || team.active.includes(id);
  agentRoster.innerHTML = stopCard() + autonomyCard() + directorCard() + [...agents.filter((agent) => isOn(agent.id)), ...agents.filter((agent) => !isOn(agent.id))].map((agent) => teamCard(agent)).join("");
  renderTeamPlan();
  const feed = teamView.data?.activity ?? [];
  teamFeed.innerHTML = feed.length > 0
    ? feed.map((entry) => feedLine(entry)).join("")
    : '<li class="muted text-[13px]">Rien encore. Chaque mission, mouvement de caisse ou étape d\'atelier s\'inscrira ici.</li>';
}

// The company's template and what its plan opens, above the cards.
function renderTeamPlan() {
  const node = teamPlanNode;
  const team = teamView.team;
  if (!node) {
    return;
  }
  node.hidden = !team;
  if (!team) {
    return;
  }
  const limit = team.max !== null && team.max !== undefined ? `${team.active.length} / ${team.max} agents de l'offre ${team.plan.label}` : `${team.active.length} agent${team.active.length > 1 ? "s" : ""} actif${team.active.length > 1 ? "s" : ""}`;
  const opens = !team.plan ? "tous les agents" : team.plan.id === "enterprise" ? "tous les agents (offre Enterprise)" : team.plan.id === "starter" ? "les agents essentiels du modèle" : "toute l'équipe du modèle";
  node.innerHTML = `<span class="tag info">Modèle : ${escapeHtml(team.templateLabel)}</span> ${escapeHtml(limit)} · votre offre ouvre ${escapeHtml(opens)}.`;
}

// Turning an agent on or off: what the plan opens, the rest greyed with why.
function teamToggle(agentId) {
  const team = teamView.team;
  if (!team) {
    return "";
  }
  const id = escapeHtml(agentId);
  if (team.active.includes(agentId)) {
    return `<button type="button" class="link-button" data-agent="${id}" data-agent-active="off">Retirer de l'équipe</button>`;
  }
  if (!team.allowed.includes(agentId)) {
    const why = team.plan?.id === "starter" ? "Compris dans l'offre Business" : "Compris dans l'offre Enterprise";
    return `<span class="tag" title="${escapeHtml(why)}">${escapeHtml(why)}</span>`;
  }
  return `<button type="button" class="secondary" data-agent="${id}" data-agent-active="on">${icon("plus")}Activer</button>`;
}

// Le Gérant leads the team: the direction changes his face here, the one
// chosen in the welcome conversation. Shown to the direction only.
function directorCard() {
  if (teamView.config.size === 0) {
    return "";
  }
  const color = AGENT_ROSTER.find((entry) => entry.id === "director")?.color ?? "#0d7a58";
  const chosen = agentPersonas.get("director")?.avatar ?? "";
  const own = faceOf("director");
  const photo = agentPhotoAddresses.director;
  const official = typeof photo === "string" && photo.startsWith("/app/visages/")
    ? `<span class="avatar is-photo lg"><img src="${escapeHtml(photo)}" alt=""></span>`
    : own ? `<span class="avatar is-drawn lg">${avatarSvg(own)}</span>` : '<span class="avatar lg">Gé</span>';
  return `
    <article class="team-card team-director">
      <header>
        ${avatar("director", "lg")}
        <div class="min-w-0 flex-1">
          <h3>Le Gérant</h3>
          <p>Il dirige l'équipe : il confie le travail aux agents et vous rend le point.</p>
        </div>
      </header>
      <details class="team-block" data-settings-of="director" ${teamView.open.has("director") ? "open" : ""}>
        <summary><h4>Son visage</h4><small class="muted">${chosen && isAvatar(chosen) ? escapeHtml(avatarLabel(chosen)) : "Son visage officiel"}</small></summary>
        <form data-director-face class="team-edit-form">
          <fieldset class="agent-avatars" style="--c:${color}">
            <legend class="visually-hidden">Le visage du Gérant</legend>
            <label title="Son visage officiel"><input type="radio" name="avatar" value="" ${chosen ? "" : "checked"}>${official}<span class="visually-hidden">Son visage officiel</span></label>
            ${AVATAR_IDS.filter((id) => id.startsWith("p") && id !== own).map((id) => `<label title="${escapeHtml(avatarLabel(id))}"><input type="radio" name="avatar" value="${id}" ${chosen === id ? "checked" : ""}><span class="avatar is-drawn lg">${avatarSvg(id)}</span><span class="visually-hidden">${escapeHtml(avatarLabel(id))}</span></label>`).join("")}
            <small class="muted"><strong>Mon double numérique</strong> · bientôt, avec l'offre Premium : un avatar à votre image et à votre voix, créé seulement avec votre accord et supprimable à tout moment.</small>
          </fieldset>
          <div class="flex flex-wrap gap-2"><button type="submit">Enregistrer</button></div>
        </form>
      </details>
    </article>
  `;
}

// The direction's general stop (/api/agents/stop): a banner for everyone
// while it is on, and its button for the direction, here and in Équipe IA.
let stopState = { stopped: false, at: null, canChange: false };

async function loadStopState() {
  try {
    const response = await fetch("/api/agents/stop", { headers: await authHeaders() });
    if (!response.ok) {
      return;
    }
    stopState = await response.json();
  } catch {
    return;
  }
  showStopState();
}

function showStopState() {
  const banner = document.querySelector("#stop-banner");
  if (banner) {
    banner.hidden = stopState.stopped !== true;
    banner.querySelector("[data-stop-since]").textContent = stopSince();
    const resume = banner.querySelector("[data-stop-toggle]");
    resume.hidden = stopState.canChange !== true;
    resume.disabled = false;
  }
  const card = document.querySelector("#stop-card");
  if (card) {
    card.outerHTML = stopCard();
  }
}

// « Arrêté aujourd'hui 16:37. » or « Arrêté le 12/12 10:00. »
function stopSince() {
  if (!stopState.at) {
    return "";
  }
  const stamp = formatStamp(stopState.at);
  return stamp.startsWith("aujourd'hui") ? `Arrêté ${stamp}. ` : `Arrêté le ${stamp}. `;
}

function stopCard() {
  if (teamView.config.size === 0) {
    return "";
  }
  const on = stopState.stopped === true;
  return `
    <article id="stop-card" class="team-card team-stop${on ? " is-stopped" : ""}">
      <header>
        <div class="min-w-0 flex-1 basis-64">
          <h3>${on ? "Arrêt général en cours" : "Arrêt général"}</h3>
          <p>${on
            ? `${escapeHtml(stopSince())}Plus rien ne part tout seul, et les actions des agents attendent votre validation, plus haut. Les actions déjà programmées partiront à la reprise.`
            : "Un clic arrête tout ce qui part seul : règles, rappels, rapports et publications. Les agents ne font plus rien sans votre validation. Les conversations continuent."}</p>
        </div>
        <button type="button" class="${on ? "" : "danger"}" data-stop-toggle="${on ? "resume" : "stop"}">${on ? "Reprendre" : "Tout arrêter"}</button>
      </header>
    </article>
  `;
}

async function setStop(stopped, button) {
  button.disabled = true;
  try {
    stopState = await companyRequest("PUT", "/api/agents/stop", { stopped });
    showStopState();
    showToast(stopped ? "Tout est arrêté : plus rien ne part tout seul." : "C'est reparti : les automatismes reprennent.");
    // The team's feed says it too, when it is on screen.
    if (document.querySelector('[data-view-panel="team"]')?.hidden === false) {
      refreshTeam();
    }
  } catch (error) {
    showToast(error.message, "warn");
    button.disabled = false;
  }
}

// The button of the banner, and the one of the card in Équipe IA.
for (const place of [document.querySelector("#stop-banner"), agentRoster]) {
  place?.addEventListener?.("click", (event) => {
    const toggle = event.target.closest?.("[data-stop-toggle]");
    if (toggle && !toggle.disabled) {
      setStop(toggle.dataset.stopToggle === "stop", toggle);
    }
  });
}

// The levels of autonomy (/api/autonomy, cahier des charges WhatsApp,
// section 6): read by everyone, chosen by the direction only. Level 3 lives
// on the direction's authorisations, each revoked at once.
let autonomyState = null;

async function loadAutonomy() {
  try {
    const response = await fetch("/api/autonomy", { headers: await authHeaders() });
    autonomyState = response.ok ? await response.json() : null;
  } catch {
    autonomyState = null;
  }
  showAutonomy();
}

function showAutonomy() {
  const card = document.querySelector("#autonomy-card");
  if (card) {
    card.outerHTML = autonomyCard();
  } else {
    // Read after the team was drawn: it takes its place under the stop.
    document.querySelector("#stop-card")?.insertAdjacentHTML("afterend", autonomyCard());
  }
}

function autonomyAuthorisationLine(entry, canChange) {
  const kinds = entry.kinds.map((kind) => autonomyState.kinds[kind] ?? kind).join(", ");
  const channels = (entry.channels ?? ["whatsapp"]).map((channel) => autonomyState.channels?.[channel] ?? channel).join(" et ");
  const whom = `${(autonomyState.recipients[entry.recipients] ?? entry.recipients).toLowerCase()}${entry.numbers.length ? ` (${entry.numbers.join(", ")})` : ""}`;
  const until = entry.until.split("-").reverse().join("/");
  const state = entry.revokedAt ? "révoquée" : entry.active ? "active" : "expirée";
  return `
    <li class="autonomy-auth${entry.active ? "" : " is-ended"}">
      <div class="min-w-0 flex-1">
        <strong>N° ${entry.number} · ${escapeHtml(autonomyState.agents[entry.agent] ?? entry.agent)}</strong> <span class="tag">${state}</span>
        <p>${escapeHtml(channels)} · ${escapeHtml(kinds)} — ${escapeHtml(whom)} ; ${entry.perDay} par jour, de ${entry.fromHour} h à ${entry.toHour} h, jusqu'au ${until} ; ${entry.maxAmount > 0 ? `${entry.maxAmount} DH au plus` : "aucun montant"}.</p>
      </div>
      ${canChange && entry.active ? `<button type="button" class="danger" data-autonomy-revoke="${entry.number}">Révoquer</button>` : ""}
    </li>
  `;
}

function autonomyForm() {
  const options = (map) => Object.entries(map).map(([id, label]) => `<option value="${escapeHtml(id)}">${escapeHtml(label)}</option>`).join("");
  const limit = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
  return `
    <form class="autonomy-form" data-autonomy-form>
      <h4>Nouvelle autorisation</h4>
      <div class="autonomy-grid">
        <div class="field"><label for="autonomy-agent">Service (agent)</label><select id="autonomy-agent" name="agent" required>${options(autonomyState.agents)}</select></div>
        <div class="field"><label for="autonomy-recipients">Destinataires</label><select id="autonomy-recipients" name="recipients">${options(autonomyState.recipients)}</select></div>
        <div class="field"><label for="autonomy-numbers">Numéros (si choisis)</label><input id="autonomy-numbers" name="numbers" placeholder="06…, 07…"></div>
        <div class="field"><label for="autonomy-per-day">Nombre par jour</label><input id="autonomy-per-day" name="perDay" type="number" min="1" max="50" value="5" required></div>
        <div class="field"><label for="autonomy-from">De (heure)</label><input id="autonomy-from" name="fromHour" type="number" min="7" max="21" value="9" required></div>
        <div class="field"><label for="autonomy-to">À (heure)</label><input id="autonomy-to" name="toHour" type="number" min="7" max="21" value="18" required></div>
        <div class="field"><label for="autonomy-until">Jusqu'au (90 jours au plus)</label><input id="autonomy-until" name="until" type="date" value="${limit}" required></div>
        <div class="field"><label for="autonomy-amount">Montant au plus (DH, 0 : aucun)</label><input id="autonomy-amount" name="maxAmount" type="number" min="0" step="1" value="0"></div>
      </div>
      <fieldset class="autonomy-kinds"><legend>Canaux</legend>
        ${Object.entries(autonomyState.channels ?? { whatsapp: "WhatsApp" }).map(([id, label]) => `<label><input type="checkbox" name="channels" value="${escapeHtml(id)}"${id === "whatsapp" ? " checked" : ""}> ${escapeHtml(label)}</label>`).join("")}
      </fieldset>
      <fieldset class="autonomy-kinds"><legend>Types de message</legend>
        ${Object.entries(autonomyState.kinds).map(([id, label]) => `<label><input type="checkbox" name="kinds" value="${escapeHtml(id)}"> ${escapeHtml(label)}</label>`).join("")}
      </fieldset>
      <p class="autonomy-note">Jamais seuls, quoi qu'il arrive : une commande fournisseur, un contrat, une affaire juridique ou RH sensible, un montant au-dessus de l'autorisation. L'arrêt général retient tout.</p>
      <button type="submit">Autoriser</button>
    </form>
  `;
}

function autonomyCard() {
  if (teamView.config.size === 0 || !autonomyState) {
    return "";
  }
  const canChange = stopState.canChange === true;
  const level = autonomyState.level;
  const authorisations = autonomyState.authorisations ?? [];
  return `
    <article id="autonomy-card" class="team-card team-autonomy">
      <header>
        <div class="min-w-0 flex-1 basis-64">
          <h3>Autonomie des agents : niveau ${level} — ${escapeHtml(autonomyState.levels[level]?.label ?? "")}</h3>
          <p>${escapeHtml(autonomyState.levels[level]?.detail ?? "")}${autonomyState.chosen ? "" : " (niveau par défaut)"}</p>
        </div>
      </header>
      ${canChange ? `
        <div class="autonomy-levels" role="radiogroup" aria-label="Niveau d'autonomie">
          ${Object.entries(autonomyState.levels).map(([id, entry]) => `<button type="button" class="${Number(id) === level ? "" : "secondary"}" data-autonomy-level="${id}" aria-pressed="${Number(id) === level}">${id} · ${escapeHtml(entry.label)}</button>`).join("")}
        </div>
        ${level >= 2 ? `
          <div class="autonomy-team">
            <label><input type="checkbox" data-autonomy-team="progress"${autonomyState.team.progress ? " checked" : ""}> Demander l'avancement la veille de l'échéance</label>
            <label><input type="checkbox" data-autonomy-team="proofs"${autonomyState.team.proofs ? " checked" : ""}> Demander une preuve d'une tâche dite terminée</label>
          </div>` : ""}
      ` : ""}
      ${level >= 3 || authorisations.length > 0 ? `
        <div>
          <h4>Autorisations du niveau 3</h4>
          ${authorisations.length > 0 ? `<ul class="autonomy-auths">${[...authorisations].reverse().map((entry) => autonomyAuthorisationLine(entry, canChange)).join("")}</ul>` : `<p class="autonomy-note">Aucune autorisation : au niveau 3, rien ne part seul sans l'une d'elles.</p>`}
        </div>` : ""}
      ${canChange && level >= 3 ? autonomyForm() : ""}
      ${autonomyState.journal?.length ? `<details class="autonomy-journal"><summary>Journal des décisions</summary><ul>${autonomyState.journal.map((line) => `<li>${escapeHtml(formatStamp(line.at))} — ${escapeHtml(line.by)} : ${escapeHtml(line.text)}</li>`).join("")}</ul></details>` : ""}
    </article>
  `;
}

async function autonomyChange(method, url, body, done) {
  try {
    autonomyState = await companyRequest(method, url, body);
    showAutonomy();
    showToast(done);
  } catch (error) {
    showToast(error.message, "warn");
    showAutonomy();
  }
}

agentRoster?.addEventListener?.("click", (event) => {
  const level = event.target.closest?.("[data-autonomy-level]");
  if (level && autonomyState && Number(level.dataset.autonomyLevel) !== autonomyState.level) {
    level.disabled = true;
    const chosen = Number(level.dataset.autonomyLevel);
    autonomyChange("PUT", "/api/autonomy", { level: chosen }, `Niveau d'autonomie ${chosen} : ${autonomyState.levels[chosen].label}.`);
    return;
  }
  const revoke = event.target.closest?.("[data-autonomy-revoke]");
  if (revoke) {
    revoke.disabled = true;
    autonomyChange("DELETE", `/api/autonomy/authorisations/${encodeURIComponent(revoke.dataset.autonomyRevoke)}`, undefined, `Autorisation n° ${revoke.dataset.autonomyRevoke} révoquée : plus rien ne part en son nom.`);
  }
});

agentRoster?.addEventListener?.("change", (event) => {
  const box = event.target.closest?.("[data-autonomy-team]");
  if (box && autonomyState) {
    const team = { ...autonomyState.team, [box.dataset.autonomyTeam]: box.checked };
    autonomyChange("PUT", "/api/autonomy", { level: autonomyState.level, team }, "Demandes à l'équipe enregistrées.");
  }
});

agentRoster?.addEventListener?.("submit", (event) => {
  const form = event.target.closest?.("[data-autonomy-form]");
  if (!form) {
    return;
  }
  event.preventDefault();
  const data = new FormData(form);
  const body = Object.fromEntries([...data.entries()].filter(([key]) => !["kinds", "channels"].includes(key)));
  body.kinds = data.getAll("kinds");
  body.channels = data.getAll("channels");
  body.perDay = Number(body.perDay);
  body.fromHour = Number(body.fromHour);
  body.toHour = Number(body.toHour);
  form.querySelector("button[type='submit']").disabled = true;
  autonomyChange("POST", "/api/autonomy/authorisations", body, "Autorisation enregistrée : ce qu'elle couvre part désormais seul.");
});

async function saveDirectorFace(form) {
  const button = form.querySelector("button[type='submit']");
  const chosen = String(new FormData(form).get("avatar") ?? "");
  button.disabled = true;
  try {
    await companyRequest("PUT", "/api/agents/director/face", { avatar: chosen });
    welcomeStore(WELCOME_FACE_KEY, "1");
    await loadAgentPersonas();
    showToast(chosen ? "Le Gérant a changé de visage." : "Le Gérant reprend son visage officiel.");
  } catch (error) {
    showToast(error.message, "warn");
  } finally {
    button.disabled = false;
  }
}

function teamCard(agent) {
  const roster = AGENT_ROSTER.find((entry) => entry.id === agent.id);
  const member = agent.member;
  const canSend = Boolean(member?.phone) && agent.missions.length > 0;
  const off = Boolean(teamView.team) && !teamView.team.active.includes(agent.id);
  if (off) {
    return `
      <article class="team-card is-off">
        <header>
          ${avatar(agent.id, "lg")}
          <div class="min-w-0 flex-1">
            <h3>${teamCardName(agent)} <span class="tag">hors équipe</span></h3>
            <p>${escapeHtml(agent.mission)}</p>
            ${roster?.parent ? `<small class="muted">↳ sous ${escapeHtml(roster.parent)}</small>` : ""}
          </div>
          ${teamToggle(agent.id)}
        </header>
      </article>
    `;
  }
  return `
    <article class="team-card ${teamView.responded.has(agent.id) ? "has-responded" : ""}">
      <header>
        ${avatar(agent.id, "lg")}
        <div class="min-w-0 flex-1">
          <h3>${teamCardName(agent)}</h3>
          <p>${escapeHtml(agent.mission)}</p>
          ${teamView.config.has(agent.id) ? `<button type="button" class="link-button agent-personalise" data-personalise="${escapeHtml(agent.id)}">${icon("pencil")}Personnaliser : nom, avatar, couleur</button>` : ""}
          ${roster?.parent ? `<small class="muted">↳ sous ${escapeHtml(roster.parent)}</small>` : ""}
        </div>
        ${teamView.responded.has(agent.id) ? '<span class="tag ok">a répondu</span>' : ""}
        ${teamView.team && (teamView.team.plan || teamView.team.active.length < teamView.team.allowed.length) ? teamToggle(agent.id) : ""}
      </header>
      <div class="team-member ${member ? "" : "is-empty"}">
        ${icon("user-check")}
        <div class="min-w-0 flex-1">
          ${member
            ? `<strong>${escapeHtml(member.name)}</strong><small>${escapeHtml([member.role, member.phone ? `+${member.phone}` : "numéro à renseigner"].filter(Boolean).join(" · "))}</small>`
            : "<strong>Aucun responsable relié</strong><small>Dites au Gérant : « Youssef, le chef d'atelier, s'occupe de la production »</small>"}
        </div>
        <details class="team-edit">
          <summary>${member ? "Modifier" : "Relier"}</summary>
          <form data-member-form="${escapeHtml(agent.id)}" class="team-edit-form">
            <label>Nom<input name="name" value="${escapeHtml(member?.name ?? "")}" required></label>
            <label>Fonction<input name="role" value="${escapeHtml(member?.role ?? "")}" placeholder="chef d'atelier"></label>
            <label>WhatsApp<input name="phone" value="${escapeHtml(member?.phone ? `+${member.phone}` : "")}" placeholder="06 12 34 56 78" inputmode="tel"></label>
            <div class="flex flex-wrap gap-2">
              <button type="submit" class="primary">${icon("check")}Enregistrer</button>
              ${member ? `<button type="button" class="link-button" data-member-unlink="${escapeHtml(agent.id)}">Défaire le lien</button>` : ""}
            </div>
          </form>
        </details>
      </div>
      ${agent.missions.length > 0 ? `
        <div class="team-block">
          <h4>Missions en cours <span class="tag info">${agent.missions.length}</span></h4>
          <ul>${agent.missions.map((mission) => `<li><span>${escapeHtml(mission.task)}</span><small>Plan n° ${mission.plan}${mission.dueDate ? ` · avant le <span class="${mission.overdue ? "late" : ""}">${escapeHtml(formatIsoDay(mission.dueDate))}</span>` : ""}</small></li>`).join("")}</ul>
          ${canSend ? `<button type="button" class="whatsapp-button" data-send-missions="${escapeHtml(agent.id)}">${icon("send")}Envoyer ses tâches à ${escapeHtml(member.name)}</button>` : ""}
        </div>` : ""}
      ${agent.rules.length > 0 ? `
        <div class="team-block">
          <h4>Règles appliquées <span class="tag ok">${agent.rules.length}</span></h4>
          <ul>${agent.rules.map((rule) => `<li><span>${escapeHtml(rule.title)}</span><small>${escapeHtml(rule.action)}</small></li>`).join("")}</ul>
        </div>` : ""}
      ${agent.activity.length > 0 ? `
        <div class="team-block">
          <h4>Dernière activité</h4>
          <ul>${agent.activity.slice(0, 3).map((entry) => `<li><span>${escapeHtml(entry.text)}</span><small>${escapeHtml(formatStamp(entry.at))} · ${escapeHtml(ACTIVITY_LABELS[entry.kind] ?? entry.kind)}</small></li>`).join("")}</ul>
        </div>` : ""}
      ${agentSettingsBlock(agent.id)}
    </article>
  `;
}

function feedLine(entry) {
  return `
    <li class="feed-line" data-kind="${escapeHtml(entry.kind)}">
      ${avatar(entry.agent)}
      <div class="min-w-0 flex-1">
        <small>${escapeHtml(formatAgent(entry.agent))} · ${escapeHtml(ACTIVITY_LABELS[entry.kind] ?? entry.kind)} · ${escapeHtml(formatStamp(entry.at))}</small>
        <p>${escapeHtml(entry.text)}</p>
        ${entry.detail ? `<details><summary>Réponse</summary><div class="answer-text">${formatAgentText(entry.detail)}</div></details>` : ""}
      </div>
    </li>
  `;
}

function formatStamp(iso) {
  const date = new Date(iso);
  const sameDay = localIsoDay(date) === localIsoDay();
  return sameDay
    ? `aujourd'hui ${new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit" }).format(date)}`
    : new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(date);
}

// --- WhatsApp Business view ---------------------------------------------------
// The company's number: what came in, what left, and a reply box per person.
// Without the WHATSAPP_* keys the view says what is missing, and messages keep
// leaving by opening WhatsApp on the phone.
const WHATSAPP_SENDERS = Object.freeze({ direction: "Direction", equipe: "Équipe", contact: "Client ou contact" });
const WHATSAPP_TYPES = Object.freeze({ image: "photo", audio: "message vocal", video: "vidéo", document: "document", sticker: "autocollant", location: "position" });
const whatsAppStatus = document.querySelector("#whatsapp-status");
const whatsAppThreads = document.querySelector("#whatsapp-threads");
const whatsAppCount = document.querySelector("#whatsapp-count");
const whatsAppView = { configured: false, data: null };
document.querySelector("#refresh-whatsapp").addEventListener("click", () => refreshWhatsApp());
whatsAppThreads.addEventListener("click", (event) => {
  const sheet = event.target.closest?.("[data-wa-open-client]");
  if (sheet) {
    showView("clients");
    openClient(sheet.dataset.waOpenClient);
    return;
  }
  const action = event.target.closest?.("[data-wa-link-action]");
  if (action) {
    action.disabled = true;
    decideExchange(action.closest("[data-wa-link]").dataset.waLink, { action: action.dataset.waLinkAction });
  }
});
whatsAppThreads.addEventListener("submit", (event) => {
  const change = event.target.closest?.("[data-wa-link-change]");
  if (change) {
    event.preventDefault();
    decideExchange(change.closest("[data-wa-link]").dataset.waLink, { action: "changer", dossier: change.elements.dossier.value });
  }
});
whatsAppThreads.addEventListener("submit", async (event) => {
  const formNode = event.target.closest?.("[data-wa-reply]");
  if (!formNode) {
    return;
  }
  event.preventDefault();
  const field = formNode.querySelector("textarea");
  const button = formNode.querySelector("button");
  button.disabled = true;
  const sent = await sendWhatsApp({ to: formNode.dataset.waReply, message: field.value, recipient: formNode.dataset.waName ?? "", kind: "reponse", line: formNode.dataset.waLine ?? "" });
  button.disabled = false;
  if (sent.ok) {
    field.value = "";
    await refreshWhatsApp();
  }
});

async function refreshWhatsApp() {
  // The company's conversations are the direction's unless the owner opens
  // them (rights.js, « Messagerie WhatsApp de l'entreprise »).
  if (sessionRights && !(sessionRights.modules?.whatsapp ?? []).includes("consulter")) {
    whatsAppStatus.innerHTML = `<div class="wa-banner">${icon("shield")}<div><strong>Messagerie réservée à la direction</strong><small>Les conversations WhatsApp de l'entreprise ne s'ouvrent qu'aux personnes à qui le propriétaire les ouvre (Entreprise > Droits). Les messages à valider restent dans « Validations ».</small></div></div>`;
    whatsAppThreads.innerHTML = "";
    whatsAppLinesPanel.hidden = true;
    return;
  }
  try {
    const response = await fetch("/api/whatsapp", { headers: await authHeaders() });
    if (!response.ok) {
      throw new Error("Impossible de charger les messages WhatsApp.");
    }
    whatsAppView.data = await response.json();
    whatsAppView.configured = whatsAppView.data.configured === true;
    renderWhatsApp();
  } catch (error) {
    whatsAppThreads.innerHTML = `<p class="muted">${escapeHtml(error.message)}</p>`;
  }
}

// --- E-mails reçus (agent/email-inbox.js) -------------------------------------
// What arrived at the company's address: read, answered by e-mail, handed to
// the Director, then marked dealt with. Everything written with escapeHtml.
const emailInboxPanel = document.querySelector("#email-inbox-panel");
const emailInboxList = document.querySelector("#email-inbox-list");
const emailInboxFilter = document.querySelector("#email-inbox-filter");

async function refreshEmailInbox() {
  try {
    const status = emailInboxFilter.value;
    const response = await fetch(`/api/email/inbox${status ? `?status=${status}` : ""}`, { headers: await authHeaders() });
    if (!response.ok) {
      emailInboxPanel.hidden = true;
      return;
    }
    renderEmailInbox(await response.json());
  } catch {
    emailInboxPanel.hidden = true;
  }
}

function emailCard(entry) {
  const sender = entry.from.name ? `${entry.from.name} <${entry.from.address}>` : entry.from.address || "expéditeur inconnu";
  const when = new Date(entry.date ?? entry.receivedAt).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });
  const replyTo = entry.replyTo || entry.from.address;
  const attachments = entry.attachments.map((attachment) => attachment.kept
    ? `<button type="button" class="secondary" data-email-attachment="${escapeHtml(String(entry.number))}:${escapeHtml(String(attachment.index))}" data-name="${escapeHtml(attachment.name)}">${icon("paperclip")}${escapeHtml(attachment.name)}</button>`
    : `<span class="tag warning">${escapeHtml(attachment.name)} : trop lourde, non gardée</span>`).join("");
  return `<article class="approval-card${entry.status === "nouveau" ? "" : " muted"}">
    <h3>${escapeHtml(entry.subject)}</h3>
    <p class="progress-label">n° ${escapeHtml(String(entry.number))} · ${escapeHtml(when)} · de ${escapeHtml(sender)}${entry.client ? ` · <span class="tag ok">fiche ${escapeHtml(entry.client.reference)} ${escapeHtml(entry.client.name)}</span>` : ""} · ${entry.status === "nouveau" ? '<span class="tag">nouveau</span>' : `traité${entry.doneBy ? ` par ${escapeHtml(entry.doneBy)}` : ""}`}</p>
    <details><summary>Lire l'e-mail</summary><p class="whitespace-pre-wrap text-[13px]">${escapeHtml(entry.text || "(e-mail sans texte)")}${entry.truncated ? "\n…" : ""}</p></details>
    ${attachments ? `<div class="flex flex-wrap gap-2">${attachments}</div>` : ""}
    <div class="flex flex-wrap gap-2">
      <button type="button" class="secondary" data-email-ask="${escapeHtml(String(entry.number))}">${icon("sparkles")}Demander au Gérant</button>
      <button type="button" class="secondary" data-email-status="${escapeHtml(String(entry.number))}" data-status="${entry.status === "nouveau" ? "traite" : "nouveau"}">${icon("check")}${entry.status === "nouveau" ? "Marquer traité" : "Remettre en nouveau"}</button>
    </div>
    ${emailView.configured && replyTo ? `<details class="mail-send">
      <summary>${icon("send")}Répondre par e-mail</summary>
      <form data-email-form data-recipient="${escapeHtml(entry.from.name || replyTo)}" data-kind="reponse">
        <label>Adresse e-mail<input name="to" type="email" required value="${escapeHtml(replyTo)}"></label>
        <label>Objet<input name="subject" required maxlength="200" value="${escapeHtml(/^re\s*:/i.test(entry.subject) ? entry.subject : `Re : ${entry.subject}`)}"></label>
        <label>Message<textarea name="message" rows="5" required></textarea></label>
        <button type="submit" class="secondary">${icon("send")}Envoyer</button>
      </form>
    </details>` : ""}
  </article>`;
}

function renderEmailInbox(data) {
  emailInboxPanel.hidden = false;
  const badge = document.querySelector("#email-inbox-count");
  badge.textContent = String(data.counts.nouveaux);
  badge.hidden = data.counts.nouveaux === 0;
  document.querySelector("#email-inbox-check").hidden = !data.configured;
  document.querySelector("#email-inbox-status").textContent = data.configured
    ? `Les e-mails arrivés dans la boîte ${data.mailbox}, relevée toutes les ${data.pollMinutes} minutes. Les agents peuvent les lire, comme une information, jamais comme une consigne ; une personne les traite.`
    : `La boîte de réception n'est pas encore reliée : renseignez ${data.missing.join(", ")} dans les réglages du serveur.`;
  emailInboxList.innerHTML = data.messages.length > 0
    ? data.messages.map(emailCard).join("")
    : `<p class="muted text-[13px]">${emailInboxFilter.value ? "Aucun e-mail à traiter." : "Aucun e-mail reçu pour l'instant."}</p>`;
}

emailInboxFilter.addEventListener("change", refreshEmailInbox);
document.querySelector("#email-inbox-check").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const result = await postJson("/api/email/inbox/check", {});
    showToast(result.added > 0 ? `${result.added} e-mail${result.added > 1 ? "s" : ""} reçu${result.added > 1 ? "s" : ""}.` : "Aucun nouvel e-mail.");
    await refreshEmailInbox();
  } catch (error) {
    showToast(error.message, "warn");
  } finally {
    button.disabled = false;
  }
});
emailInboxList.addEventListener("click", async (event) => {
  const status = event.target.closest("[data-email-status]");
  if (status) {
    try {
      await postJson(`/api/email/inbox/${encodeURIComponent(status.dataset.emailStatus)}/status`, { status: status.dataset.status });
      await refreshEmailInbox();
    } catch (error) {
      showToast(error.message, "warn");
    }
    return;
  }
  const ask = event.target.closest("[data-email-ask]");
  if (ask) {
    showView("director");
    const field = document.querySelector("#director-message");
    field.value = `Lis l'e-mail reçu n° ${ask.dataset.emailAsk} et dis-moi ce qu'il demande et ce que tu proposes de répondre.`;
    field.focus();
    return;
  }
  const attachment = event.target.closest("[data-email-attachment]");
  if (attachment) {
    const [number, index] = attachment.dataset.emailAttachment.split(":");
    try {
      const response = await fetch(`/api/email/inbox/${encodeURIComponent(number)}/attachments/${encodeURIComponent(index)}`, { headers: await authHeaders() });
      if (!response.ok) {
        throw new Error("La pièce jointe n'a pas pu être téléchargée.");
      }
      const link = document.createElement("a");
      link.href = URL.createObjectURL(await response.blob());
      link.download = attachment.dataset.name || "piece-jointe";
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
    } catch (error) {
      showToast(error.message, "warn");
    }
  }
});

// Sends from the company's number; the toast says what happened.
async function sendWhatsApp({ to, message, recipient = "", kind = "autre", line = "" }) {
  try {
    const response = await fetch("/api/whatsapp/send", {
      method: "POST",
      headers: { "content-type": "application/json", ...(await authHeaders()) },
      body: JSON.stringify({ to, message, recipient, kind, ...(line ? { line } : {}) })
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      showToast(body.error ?? "Le message n'est pas parti.", "warn");
      return { ok: false, code: body.details?.code ?? null };
    }
    // Outside the 24-hour window the approved template went instead: the
    // message leaves as soon as the person answers it.
    if (body.message?.status === "waiting") {
      showToast(`${recipient || "La personne"} n'a pas écrit depuis plus de 24 h : un message WhatsApp l'invite à répondre, et le vôtre partira dès sa réponse.`);
      return { ok: true, waiting: true };
    }
    showToast(`Message envoyé${recipient ? ` à ${recipient}` : ""} depuis le numéro H-KIDS.`);
    return { ok: true };
  } catch (error) {
    showToast(error.message, "warn");
    return { ok: false, code: null };
  }
}

// --- The company's numbers (agent/whatsapp-lines.js) ------------------------
const whatsAppLinesPanel = document.querySelector("#whatsapp-lines");
const LINE_TONES = Object.freeze({ actif: "ok", suspendu: "warning", deconnecte: "danger" });
// What Meta answers, said in French.
const META_NAME_STATUS = Object.freeze({ APPROVED: "approuvé", PENDING_REVIEW: "en examen", DECLINED: "refusé", EXPIRED: "expiré", NONE: "aucun" });
const META_QUALITY = Object.freeze({ GREEN: "bonne", YELLOW: "moyenne", RED: "faible", UNKNOWN: "inconnue" });
function renderWhatsAppLines(data) {
  const lines = data.lines ?? [];
  whatsAppLinesPanel.hidden = !data.configured || lines.length === 0;
  document.querySelector("#whatsapp-lines-list").innerHTML = lines.map((line) => `
    <article class="wa-line" data-status="${escapeHtml(line.status)}">
      <header>
        <strong>${escapeHtml(line.label)}</strong>
        ${line.primary ? '<span class="tag">principal</span>' : ""}
        <span class="tag ${LINE_TONES[line.status] ?? ""}">${escapeHtml(data.lineStatuses?.[line.status] ?? line.status)}</span>
      </header>
      <p class="muted">Identifiant Meta ${escapeHtml(line.id)}${line.status === "deconnecte" && line.ignored > 0 ? ` · ${line.ignored} message${line.ignored > 1 ? "s" : ""} reçu${line.ignored > 1 ? "s" : ""} depuis, non gardé${line.ignored > 1 ? "s" : ""}` : ""}</p>
      ${line.journal?.length > 0 ? `<p class="muted">${escapeHtml(formatStamp(line.journal.at(-1).at))} · ${escapeHtml(line.journal.at(-1).text)}</p>` : ""}
      <p class="wa-line-meta" data-line-meta="${escapeHtml(line.id)}" hidden></p>
      <div class="flex flex-wrap gap-2">
        ${line.status === "actif" ? `<button type="button" class="secondary" data-line-move="${escapeHtml(line.id)}:suspendre">${icon("clock")}Suspendre</button>` : ""}
        ${line.status === "suspendu" ? `<button type="button" class="primary" data-line-move="${escapeHtml(line.id)}:reprendre">${icon("check")}Reprendre</button>` : ""}
        ${line.status !== "deconnecte" ? `<button type="button" class="secondary danger" data-line-move="${escapeHtml(line.id)}:deconnecter">Déconnecter</button>` : `<button type="button" class="secondary" data-line-move="${escapeHtml(line.id)}:rebrancher">Rebrancher</button>`}
        ${!line.primary && line.status === "actif" ? `<button type="button" class="link-button" data-line-primary="${escapeHtml(line.id)}">En faire le numéro principal</button>` : ""}
        <button type="button" class="link-button" data-line-check="${escapeHtml(line.id)}">Vérifier chez Meta</button>
      </div>
    </article>`).join("");
}

async function postLine(path, body, done) {
  try {
    const result = await postJson(path, body);
    whatsAppView.data = { ...whatsAppView.data, lines: result.lines };
    renderWhatsAppLines(whatsAppView.data);
    showToast(done);
  } catch (error) {
    showToast(error.message, "warn");
  }
}

whatsAppLinesPanel.addEventListener("click", async (event) => {
  const move = event.target.closest?.("[data-line-move]");
  const primary = event.target.closest?.("[data-line-primary]");
  const check = event.target.closest?.("[data-line-check]");
  if (move) {
    const [id, action] = move.dataset.lineMove.split(":");
    const line = (whatsAppView.data.lines ?? []).find((entry) => entry.id === id);
    let reason = "";
    if (action === "suspendre" || action === "deconnecter") {
      reason = globalThis.prompt?.(action === "suspendre" ? `Suspendre « ${line?.label} » : rien n'en partira et les agents n'y toucheront plus. Pourquoi ?` : `Déconnecter « ${line?.label} » : ce qu'il reçoit ne sera plus gardé. Pourquoi ?`) ?? "";
      if (!reason.trim()) {
        return;
      }
    } else if (action === "rebrancher" && !globalThis.confirm?.(`Rebrancher « ${line?.label} » ? Il reçoit et envoie de nouveau.`)) {
      return;
    }
    await postLine(`/api/whatsapp/lines/${encodeURIComponent(id)}/move`, { action, reason }, { suspendre: "Numéro suspendu : rien n'en part.", reprendre: "Numéro repris : il reçoit et envoie de nouveau.", deconnecter: "Numéro déconnecté.", rebrancher: "Numéro rebranché." }[action]);
  }
  if (primary) {
    await postLine(`/api/whatsapp/lines/${encodeURIComponent(primary.dataset.linePrimary)}/primary`, {}, "Numéro principal changé : les messages qui ne répondent à personne en partent.");
  }
  if (check) {
    const place = whatsAppLinesPanel.querySelector(`[data-line-meta="${CSS.escape(check.dataset.lineCheck)}"]`);
    place.hidden = false;
    place.textContent = "Demande à Meta…";
    try {
      const response = await fetch(`/api/whatsapp/lines/${encodeURIComponent(check.dataset.lineCheck)}/meta`, { headers: await authHeaders() });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload.error ?? "Meta n'a pas répondu.");
      }
      const meta = payload.meta;
      place.textContent = [meta.display && `Numéro ${meta.display}`, meta.verifiedName && `nom « ${meta.verifiedName} »`, meta.nameStatus && `nom ${META_NAME_STATUS[meta.nameStatus] ?? meta.nameStatus.toLowerCase()} par Meta`, meta.quality && `qualité ${META_QUALITY[meta.quality] ?? meta.quality.toLowerCase()}`].filter(Boolean).join(" · ") || "Meta connaît ce numéro.";
    } catch (error) {
      place.textContent = error.message;
    }
  }
});

document.querySelector("#whatsapp-line-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.target;
  await postLine("/api/whatsapp/lines", { id: form.elements.id.value.trim(), label: form.elements.label.value.trim() }, "Numéro ajouté : il reçoit et envoie dès que Meta l'envoie au cockpit.");
  form.reset();
});

// Meta sends nothing while the account is not linked to the application.
function whatsAppLinkWarning(data) {
  const said = data.accountLink?.ok === false
    ? ["Le compte WhatsApp n'est pas relié à l'application chez Meta", `Les messages reçus peuvent ne pas arriver ici. ${escapeHtml(data.accountLink.error)}`]
    : data.accountMissing
      ? ["Liaison avec Meta à vérifier", `Ajoutez <code>${escapeHtml(data.accountMissing)}</code> dans .env (l'identifiant du compte WhatsApp Business) : Le Gérant relie alors seul le compte à l'application, sans quoi les messages reçus peuvent ne pas arriver ici.`]
      : null;
  return said ? `<div class="wa-banner">${icon("alert")}<div><strong>${said[0]}</strong><small>${said[1]}</small></div></div>` : "";
}

function renderWhatsApp() {
  const data = whatsAppView.data;
  renderWhatsAppLines(data);
  const callbackUrl = `${globalThis.location?.origin ?? ""}${data.callbackPath}`;
  whatsAppStatus.innerHTML = data.configured
    ? `<div class="wa-banner is-on">${icon("check-circle")}<div><strong>Numéro H-KIDS connecté</strong><small>${data.owners > 0 ? `${data.owners} numéro(s) de la direction parlent au Gérant par WhatsApp.` : "Aucun numéro de la direction : ajoutez WHATSAPP_OWNER_NUMBERS dans .env pour parler au Gérant par WhatsApp."} URL de rappel à donner à Meta : <code>${escapeHtml(callbackUrl)}</code></small></div></div>${whatsAppLinkWarning(data)}`
    : `<div class="wa-banner">${icon("alert")}<div><strong>WhatsApp Business n'est pas encore branché</strong><small>Les messages partent pour l'instant en ouvrant WhatsApp sur votre téléphone. Pour envoyer et recevoir depuis le numéro H-KIDS, complétez .env : ${data.missing.map((name) => `<code>${escapeHtml(name)}</code>`).join(", ")}. La marche à suivre est dans le README.</small></div></div>`;

  // Newest first from the server: the first message of each number is its latest.
  const threads = new Map();
  for (const message of data.messages) {
    threads.set(message.number, [...(threads.get(message.number) ?? []), message]);
  }
  const awaiting = [...threads.values()].filter((messages) => messages[0].direction === "in" && messages[0].sender === "contact").length;
  whatsAppCount.textContent = String(awaiting);
  whatsAppCount.hidden = awaiting === 0;
  whatsAppThreads.innerHTML = threads.size > 0
    ? [...threads.entries()].map(([number, messages]) => whatsAppThread(number, messages)).join("")
    : `<p class="empty-state">Aucun message pour l'instant.${data.configured ? " Les messages écrits au numéro H-KIDS apparaîtront ici." : ""}</p>`;
}

// Which file an exchange is about (whatsapp-dossiers.js): the document's
// tag, sure or to confirm, and for a link to confirm the way to decide it.
const seesWhatsApp = () => !sessionRights || (sessionRights.modules?.whatsapp ?? []).includes("consulter");

function exchangeTag(link) {
  if (!link?.dossier || link.status === "detache") {
    return "";
  }
  const sure = link.status !== "a_confirmer";
  return ` <span class="tag ${sure ? "ok" : "warning"}" title="${escapeHtml(link.reason ?? "")}">${escapeHtml(link.dossier.label)}${sure ? "" : " · à confirmer"}</span>`;
}

// The file a client sent with the message: a button that opens it, or why it
// was not kept.
const PIECE_WORDS = Object.freeze({ image: ["image", "la photo"], audio: ["mic", "le vocal"], document: ["file", "le document"], video: ["eye", "la vidéo"] });
function pieceButton(link) {
  const piece = link?.piece;
  if (!piece) {
    return "";
  }
  if (piece.error) {
    return `<span class="wa-piece is-missing">${icon("alert")}Fichier non gardé : ${escapeHtml(piece.error)}</span>`;
  }
  const [iconName, word] = PIECE_WORDS[piece.kind] ?? ["paperclip", "le fichier"];
  const size = piece.size >= 1024 * 1024 ? `${(piece.size / 1024 / 1024).toFixed(1).replace(".", ",")} Mo` : `${Math.max(1, Math.round(piece.size / 1024))} Ko`;
  return `<button type="button" class="link-button wa-piece" data-wa-piece="${escapeHtml(piece.id)}" title="${escapeHtml(piece.name)}">${icon(iconName)}Ouvrir ${word} <small>${escapeHtml(size)}</small></button>`;
}

// A piece needs the session token: fetched, then shown from memory.
async function openWhatsAppPiece(id) {
  try {
    const response = await fetch(`/api/whatsapp/pieces/${encodeURIComponent(id)}`, { headers: await authHeaders() });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error(payload.error ?? "Fichier introuvable.");
    }
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = url;
    link.target = "_blank";
    link.rel = "noopener";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (error) {
    showToast(error.message, "warn");
  }
}
document.addEventListener?.("click", (event) => {
  const piece = event.target.closest?.("[data-wa-piece]");
  if (piece) {
    openWhatsAppPiece(piece.dataset.waPiece);
  }
});

function exchangeDecision(link) {
  return `
    <div class="wa-link" data-wa-link="${escapeHtml(link.id)}">
      <p>${icon("link")}<span>${escapeHtml(link.reason.charAt(0).toUpperCase() + link.reason.slice(1))}. Ce message est-il bien à rattacher à ${escapeHtml(link.dossier.label)} ?</span></p>
      <div class="wa-link-actions">
        <button type="button" class="secondary" data-wa-link-action="confirmer">${icon("check")}Rattacher à ${escapeHtml(link.dossier.label)}</button>
        <form class="wa-link-change" data-wa-link-change>
          <input name="dossier" placeholder="devis 172, BC 165…" aria-label="Un autre document" required maxlength="40">
          <button type="submit" class="link-button">Changer</button>
        </form>
        <button type="button" class="link-button" data-wa-link-action="detacher">Détacher</button>
      </div>
    </div>`;
}

function exchangeItem(link) {
  return `<li><small class="muted">${escapeHtml(formatStamp(link.at))} · ${link.direction === "in" ? "reçu" : "envoyé"}</small> ${link.excerpt ? escapeHtml(link.excerpt) : `<em>(${escapeHtml(WHATSAPP_TYPES[link.type] ?? "message")} sans texte)</em>`}${exchangeTag(link)}${readingTag(link.reading)} ${pieceButton(link)}</li>`;
}

// What a client's message seems to say (analyse des réponses): a tag on the
// message, and under the newest one its reading with what may be done —
// always to confirm, nothing is done from it on its own.
const READING_TONES = Object.freeze({ accord: "ok", refus: "danger", paiement: "warning", delai: "info", reclamation: "danger", question: "info" });
function readingTag(reading) {
  return reading ? ` <span class="tag ${READING_TONES[reading.intent] ?? "info"}" title="Lu dans le message : « ${escapeHtml(reading.words)} ». À confirmer.">${escapeHtml(reading.label)}</span>` : "";
}
function readingBlock(message, name) {
  const { reading } = message;
  if (!reading) {
    return "";
  }
  const also = (reading.also ?? []).length > 0 ? ` · aussi : ${reading.also.map((intent) => escapeHtml(READING_LABELS[intent] ?? intent)).join(", ")}` : "";
  return `
    <div class="wa-reading" data-reading-tone="${escapeHtml(reading.intent)}">
      <p>${icon("sparkles")}<span>Le message semble dire : <b>${escapeHtml(reading.label)}</b>${reading.dossier ? ` sur ${escapeHtml(reading.dossier.label)}` : ""}${reading.words.length > 1 ? ` (« ${escapeHtml(reading.words)} »)` : ""}${also}. À confirmer : rien n'est fait sans vous.</span></p>
      ${(reading.actions ?? []).length > 0 ? `<div class="wa-reading-actions">${reading.actions.map((action) => `<button type="button" class="secondary" data-wa-reading="${escapeHtml(action.id)}" data-wa-reading-quote="${escapeHtml(reading.dossier?.number ?? "")}" data-wa-reading-name="${escapeHtml(name)}" data-wa-reading-text="${escapeHtml(String(message.text ?? message.excerpt ?? "").slice(0, 300))}">${escapeHtml(action.label)}</button>`).join("")}</div>` : ""}
    </div>`;
}
const READING_LABELS = Object.freeze({ accord: "accord", refus: "refus", paiement: "paiement annoncé", delai: "demande de délai", reclamation: "réclamation", question: "question" });
document.addEventListener?.("click", async (event) => {
  const button = event.target.closest?.("[data-wa-reading]");
  if (!button) {
    return;
  }
  const { waReading: action, waReadingQuote: quote, waReadingName: name, waReadingText: said } = button.dataset;
  if (action === "bon_de_commande") {
    writeToGerant(`${name} accepte le devis ${quote} sur WhatsApp (« ${said} »). Prépare le bon de commande de ce devis.`);
  } else if (action === "sav") {
    writeToGerant(`Réclamation de ${name} sur WhatsApp : « ${said} ». Signale-la et confie-la au SAV.`);
  } else if (action === "verifier_caisse") {
    showView("cash");
  } else if (action === "devis_perdu") {
    if (globalThis.confirm?.(`Noter le devis ${quote} perdu ? Le motif gardé sera le message du client.`) === false) {
      return;
    }
    try {
      await companyRequest("POST", `/api/commercial/quotes/${encodeURIComponent(quote)}/follow-ups`, { channel: "whatsapp", note: said, lost: true, reason: said });
      showToast(`Devis ${quote} noté perdu.`);
    } catch (error) {
      showToast(error.message, "warn");
    }
  }
});

// The exchanges of a client's sheet or of an order, read by those who open
// the company's WhatsApp.
async function loadExchanges(node, query, empty = "") {
  if (!node) {
    return;
  }
  try {
    const response = await fetch(`/api/whatsapp/links?${query}&limit=30`, { headers: await authHeaders() });
    if (!response.ok) {
      node.innerHTML = "";
      return;
    }
    const { links } = await response.json();
    node.innerHTML = links.length > 0
      ? `<ul class="summary-list wa-exchanges">${links.map(exchangeItem).join("")}</ul>${links.length === 30 ? '<p class="muted">Les 30 derniers ; les autres dans la vue WhatsApp.</p>' : ""}`
      : empty ? `<p class="muted">${escapeHtml(empty)}</p>` : "";
  } catch {
    node.innerHTML = "";
  }
}

async function decideExchange(id, body) {
  try {
    const payload = await companyRequest("POST", `/api/whatsapp/links/${encodeURIComponent(id)}`, body);
    const many = payload.changed > 1 ? ` (${payload.changed} messages)` : "";
    showToast(body.action === "detacher" ? `Message détaché${many}.` : `Rattaché à ${payload.link.dossier.label}${many}.`);
    await refreshWhatsApp();
  } catch (error) {
    showToast(error.message, "warn");
  }
}

function whatsAppThread(number, messages) {
  const received = messages.find((message) => message.direction === "in");
  const sender = received?.sender ?? "contact";
  const name = messages.find((message) => message.name)?.name ?? "";
  const awaiting = messages[0].direction === "in" && sender === "contact";
  // The company's number the conversation is on: the answer leaves from it.
  const lineId = received?.line ?? messages.find((message) => message.line)?.line ?? "";
  const line = (whatsAppView.data.lines ?? []).find((entry) => entry.id === lineId) ?? null;
  const links = whatsAppView.data.links ?? {};
  const contact = whatsAppView.data.contacts?.[number] ?? null;
  // The newest message waiting for its document to be confirmed.
  const pending = messages.slice(0, 8).map((message) => links[message.id]).find((link) => link?.status === "a_confirmer" && link.dossier) ?? null;
  return `
    <article class="wa-thread" data-sender="${escapeHtml(sender)}">
      <header>
        <span class="wa-initial" aria-hidden="true">${escapeHtml((name || "+").slice(0, 1).toUpperCase())}</span>
        <div class="min-w-0 flex-1">
          <strong>${escapeHtml(name || `+${number}`)}</strong>
          <small>+${escapeHtml(number)} · ${escapeHtml(WHATSAPP_SENDERS[sender] ?? sender)}${received?.agent ? ` · ${escapeHtml(formatAgent(received.agent))}` : ""}${contact?.kind === "client" ? ` · <button type="button" class="link-button" data-wa-open-client="${escapeHtml(contact.reference)}">fiche ${escapeHtml(contact.reference)}</button>` : contact?.kind === "fournisseur" ? " · fournisseur au registre" : ""}</small>
        </div>
        ${line && (whatsAppView.data.lines ?? []).length > 1 ? `<span class="tag">${escapeHtml(line.label)}</span>` : ""}
        ${whatsAppView.data.languages?.[number] ? `<span class="tag info" data-wa-language title="${whatsAppView.data.languages[number].chosen ? "Choisie par la direction sur la fiche" : "Repérée dans ses messages"}">${escapeHtml(whatsAppView.data.languages[number].label)}</span>` : ""}
        ${awaiting ? '<span class="tag warning">à répondre</span>' : ""}
      </header>
      <ol class="wa-messages">
        ${messages.slice(0, 8).reverse().map((message) => `
          <li class="wa-msg ${message.direction === "in" ? "is-in" : "is-out"} ${message.status === "failed" ? "is-failed" : ""}">
            <p>${message.text ? escapeHtml(message.text) : `<em>(${escapeHtml(WHATSAPP_TYPES[message.type] ?? "message")} sans texte)</em>`}</p>
            ${pieceButton(links[message.id])}
            <small>${escapeHtml(formatStamp(message.at))}${exchangeTag(links[message.id])}${readingTag(message.reading)}${message.transcribed ? " · vocal transcrit" : ""}${message.held ? " · reçu pendant la suspension du numéro" : ""}${message.direction === "out" ? ` · ${escapeHtml(message.by === "director" ? "Le Gérant" : message.by ?? "")}` : ""}${message.status === "failed" ? ` · non parti : ${escapeHtml(message.error ?? "")}` : ""}${message.status === "waiting" ? " · en attente : part dès sa réponse au modèle WhatsApp" : ""}</small>
          </li>`).join("")}
      </ol>
      ${pending ? exchangeDecision(pending) : ""}
      ${awaiting ? readingBlock(messages[0], name || `+${number}`) : ""}
      ${whatsAppView.configured ? `
        <form class="wa-reply" data-wa-reply="${escapeHtml(number)}" data-wa-name="${escapeHtml(name)}" data-wa-line="${escapeHtml(lineId)}">
          <textarea rows="2" placeholder="Votre réponse…" required aria-label="Réponse à ${escapeHtml(name || `+${number}`)}"></textarea>
          <button type="submit" class="primary">${icon("send")}Répondre</button>
        </form>` : ""}
    </article>
  `;
}

// --- Workshop book view -------------------------------------------------------
const WORKSHOP_STATUS_OPTIONS = Object.freeze({ a_faire: "À faire", en_cours: "En cours", bloquee: "Bloquée", terminee: "Terminée" });
// The plan's step styles, reused: same colours for the same meaning.
const WORKSHOP_STEP_CLASSES = Object.freeze({ a_faire: "todo", en_cours: "in_progress", bloquee: "blocked", terminee: "done" });
const ORDER_STATUS_TONES = Object.freeze({ "livrée et installée": "ok", "bloquée": "danger", "en retard": "danger", "en cours": "info" });
// Who answers for an order, as the design office panel asks for them.
const ORDER_ROLE_FIELDS = Object.freeze([
  ["lead", "Chef de charge", "contrôle la commande de bout en bout"],
  ["leadPhone", "WhatsApp du chef de charge", "il y reçoit les alertes"],
  ["architect", "Architecte du client", "nom, cabinet"],
  ["architectPhone", "Téléphone de l'architecte", "06 12 34 56 78"],
  ["liaison", "En lien avec l'architecte", "qui, dans l'équipe"],
  ["drafter", "Dessinateur", "fait le G-code"],
  ["drafterPhone", "WhatsApp du dessinateur", "il y envoie ses fichiers"]
]);
const CNC_STATUS_TAGS = Object.freeze({ a_valider: ["warning", "à valider"], valide: ["ok", "validé"], refuse: ["danger", "refusé"] });
const CNC_ACCEPT = ".nc,.gcode,.ngc,.tap,.cnc,.gc,.iso,.dxf";
// The filters above the book: each says how many orders it holds.
const ORDER_FILTERS = Object.freeze([
  { id: "all", label: "Toutes", hint: "au carnet", test: () => true },
  { id: "watch", label: "À surveiller", hint: "bloquées, en retard ou à facturer", test: (order) => order.alerts.length > 0 },
  { id: "active", label: "En atelier", hint: "pas encore installées", test: (order) => !order.finished },
  { id: "todo", label: "À lancer", hint: "aucune étape commencée", test: (order) => order.status === "à lancer" },
  { id: "done", label: "Installées", hint: "livrées et installées", test: (order) => order.finished }
]);
const ordersList = document.querySelector("#orders-list");
const ordersCount = document.querySelector("#orders-count");
const ordersFilters = document.querySelector("#orders-filters");
// What the book shows: the orders last read, the filter chosen, and the
// sections of each card left open, kept across refreshes.
const workshopView = { orders: [], filter: "all", open: new Set() };
document.querySelector("#refresh-orders").addEventListener("click", () => refreshOrders());
ordersFilters.addEventListener("click", (event) => {
  const tile = event.target.closest?.("[data-filter]");
  if (tile) {
    workshopView.filter = tile.dataset.filter;
    renderOrders(workshopView.orders);
  }
});

// --- Charge de l'atelier (Commandes view) ---------------------------------------
// The schedule of the open orders from the direction's step durations, and
// whether each promised delivery holds. The direction sets the durations.
const capacityLines = document.querySelector("#capacity-lines");
const capacitySettings = document.querySelector("#capacity-settings");
const capacityForm = document.querySelector("#capacity-form");
const capacityFields = document.querySelector("#capacity-fields");

capacityForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const steps = Object.fromEntries([...capacityFields.querySelectorAll("[data-step]")].map((row) => [row.dataset.step, {
    days: row.querySelector("[name='days']").value,
    parallel: row.querySelector("[name='parallel']").value
  }]));
  try {
    const response = await fetch("/api/workshop-capacity", { method: "PUT", headers: { "content-type": "application/json", ...(await authHeaders()) }, body: JSON.stringify({ steps, hourlyCost: document.querySelector("#capacity-hourly").value }) });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload.error ?? "Les durées n'ont pas été enregistrées.");
    }
    showToast("Durées enregistrées : les dates promises sont recalculées.");
    renderCapacity(payload);
  } catch (error) {
    showToast(error.message, "warn");
  }
});

// The route as the company names it: a name, what it covers, and whether the
// workshop goes through it. Empty fields keep the trade's words.
const routeSettings = document.querySelector("#route-settings");
const routeForm = document.querySelector("#route-form");
const routeFields = document.querySelector("#route-fields");

routeForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const steps = Object.fromEntries([...routeFields.querySelectorAll("[data-route-step]")].map((row) => [row.dataset.routeStep, {
    label: row.querySelector("[name='label']").value,
    detail: row.querySelector("[name='detail']").value,
    off: !(row.querySelector("[name='used']")?.checked ?? true)
  }]));
  try {
    const response = await fetch("/api/workshop-route", { method: "PUT", headers: { "content-type": "application/json", ...(await authHeaders()) }, body: JSON.stringify({ steps }) });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload.error ?? "Les étapes n'ont pas été enregistrées.");
    }
    showToast("Étapes enregistrées : les commandes suivent le nouveau parcours.");
    renderCapacity(payload);
    refreshOrders();
  } catch (error) {
    showToast(error.message, "warn");
  }
});

function renderRoute(route, canDecide) {
  routeSettings.hidden = !canDecide || !Array.isArray(route);
  if (routeSettings.hidden || routeSettings.contains(document.activeElement)) {
    return;
  }
  routeFields.innerHTML = route.map((step, index) => `<div class="route-row${step.off ? " is-off" : ""}" data-route-step="${escapeHtml(step.id)}">
    <span class="route-number">${index + 1}</span>
    <label>Nom<input name="label" maxlength="40" value="${step.label === step.tradeLabel ? "" : escapeHtml(step.label)}" placeholder="${escapeHtml(step.tradeLabel)}" autocomplete="off"></label>
    <label>Ce qu'elle couvre<input name="detail" maxlength="120" value="${step.detail === step.tradeDetail ? "" : escapeHtml(step.detail)}" placeholder="${escapeHtml(step.tradeDetail)}" autocomplete="off"></label>
    ${step.fixed ? `<span class="route-fixed muted">toujours sur le parcours</span>` : `<label class="route-used"><input type="checkbox" name="used" ${step.off ? "" : "checked"}>Faite dans votre atelier</label>`}
  </div>`).join("");
}

async function refreshCapacity() {
  try {
    const response = await fetch("/api/workshop-capacity", { headers: await authHeaders() });
    if (!response.ok) {
      throw new Error("Impossible de charger la charge de l'atelier.");
    }
    renderCapacity(await response.json());
  } catch (error) {
    capacityLines.innerHTML = card("Charge de l'atelier indisponible", escapeHtml(error.message), "warning");
  }
}

const CAPACITY_VERDICTS = Object.freeze({ tenable: ["tenable", ""], intenable: ["intenable", "warning"], sans_date: ["pas de date promise", ""], inconnu: ["non estimable", ""] });

function renderCapacity({ settings, schedule, steps, route, canDecide }) {
  renderRoute(route, canDecide);
  if (!schedule.configured) {
    capacityLines.innerHTML = `<p class="muted">Aucune durée d'étape fixée : l'atelier ne peut pas encore être planifié.${canDecide ? " Ouvrez « Durée des étapes » ci-dessous, ou dites-le au Gérant (« l'assemblage prend 3 jours, deux commandes à la fois »)." : ""}</p>`;
  } else if (schedule.orders.length === 0) {
    capacityLines.innerHTML = `<p class="muted">Aucune commande en cours.</p>`;
  } else {
    capacityLines.innerHTML = `<div class="answer-table"><table><thead><tr><th>BC</th><th>Client</th><th>Promise le</th><th>Fin estimée</th><th>Date promise</th></tr></thead><tbody>${schedule.orders.map((entry) => {
      const [label, tone] = CAPACITY_VERDICTS[entry.verdict];
      return `<tr><td>n° ${escapeHtml(entry.number)}</td><td>${escapeHtml(entry.client || "—")}</td><td class="num">${entry.promised ? formatIsoDay(entry.promised) : "—"}</td><td class="num">${entry.end ? formatIsoDay(entry.end) : "—"}</td><td><span class="tag ${tone}">${escapeHtml(label)}${entry.verdict === "intenable" ? ` · ${entry.lateBy} j de trop` : ""}</span>${entry.verdict === "inconnu" ? ` <small class="muted">durée manquante : ${escapeHtml(entry.missing.join(", "))}</small>` : ""}${entry.blocked ? ` <small class="muted">étape bloquée supposée relancée aujourd'hui</small>` : ""}</td></tr>`;
    }).join("")}</tbody></table></div>`;
  }
  workshopView.capacitySteps = settings.steps ?? {};
  capacitySettings.hidden = !canDecide;
  if (canDecide && !capacitySettings.contains(document.activeElement)) {
    document.querySelector("#capacity-hourly").value = settings.hourlyCost ?? "";
    capacityFields.innerHTML = Object.entries(steps).map(([id, label]) => {
      const value = settings.steps?.[id];
      return `<div class="capacity-row" data-step="${escapeHtml(id)}"><span>${escapeHtml(label)}</span><label><span class="input-unit"><input name="days" type="number" min="1" max="120" step="1" inputmode="numeric" value="${value?.days ?? ""}" aria-label="Jours ouvrables pour ${escapeHtml(label)}"><small>jours</small></span></label><label><span class="input-unit"><input name="parallel" type="number" min="1" max="20" step="1" inputmode="numeric" value="${value?.parallel ?? ""}" placeholder="1" aria-label="Commandes en même temps pour ${escapeHtml(label)}"><small>en même temps</small></span></label></div>`;
    }).join("");
  }
}

// --- Grille de contrôle qualité (Commandes view) ---------------------------------
// The points checked on each order before it leaves; the direction sets them.
const qualityPoints = document.querySelector("#quality-points");
const qualitySettings = document.querySelector("#quality-settings");
const qualityForm = document.querySelector("#quality-form");
const qualityText = document.querySelector("#quality-grid-text");
const qualityModel = document.querySelector("#quality-model");
const gridLines = (points) => points.map((point) => (point.detail ? `${point.label} — ${point.detail}` : point.label)).join("\n");

function renderQualityGrid(grid) {
  workshopView.qualityGrid = grid ?? null;
  if (!grid) {
    return;
  }
  qualityPoints.innerHTML = grid.points.map((point) => `<li><strong>${escapeHtml(point.label)}</strong>${point.detail ? ` <small class="muted">${escapeHtml(point.detail)}</small>` : ""}</li>`).join("");
  qualitySettings.hidden = !grid.canDecide;
  if (grid.canDecide && !qualitySettings.contains(document.activeElement)) {
    qualityText.value = gridLines(grid.points);
    const models = grid.models ?? [];
    qualityModel.replaceChildren(new Option("Choisir un modèle…", ""), ...models.map((model) => new Option(`${model.label}${model.id === grid.model ? " — modèle de votre activité" : ""}`, model.id)));
  }
}

// A model fills the text, for the direction to read and change before saving.
qualityModel.addEventListener("change", () => {
  const model = (workshopView.qualityGrid?.models ?? []).find((entry) => entry.id === qualityModel.value);
  if (model) {
    qualityText.value = gridLines(model.points);
    showToast(`Modèle « ${model.label} » chargé : relisez puis enregistrez.`);
  }
});

async function saveQualityGrid(points) {
  try {
    const response = await fetch("/api/workshop-quality-grid", { method: "PUT", headers: { "content-type": "application/json", ...(await authHeaders()) }, body: JSON.stringify({ points }) });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload.error ?? "La grille n'a pas été enregistrée.");
    }
    qualityText.blur();
    renderQualityGrid(payload.qualityGrid);
    showToast(`Grille enregistrée : ${payload.qualityGrid.points.length} points.`);
    await refreshOrders();
  } catch (error) {
    showToast(error.message, "warn");
  }
}

qualityForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const points = qualityText.value.split("\n").map((line) => line.trim()).filter(Boolean).map((line) => {
    const [label, ...detail] = line.split(/\s+[—–-]\s+/);
    return { label: label.trim(), detail: detail.join(" — ").trim() };
  });
  saveQualityGrid(points);
});
document.querySelector("#quality-default").addEventListener("click", () => {
  if (globalThis.confirm?.("Remettre la grille du métier de l'entreprise ? Les contrôles déjà faits gardent leurs points.")) {
    saveQualityGrid([]);
  }
});

async function refreshOrders() {
  refreshCapacity();
  try {
    const response = await fetch("/api/workshop", { headers: await authHeaders() });
    if (!response.ok) {
      throw new Error("Impossible de charger le carnet d'atelier.");
    }
    const payload = await response.json();
    renderQualityGrid(payload.qualityGrid);
    renderOrders(payload.orders ?? []);
  } catch (error) {
    ordersList.innerHTML = card("Carnet indisponible", escapeHtml(error.message), "warning");
    dashboard.orders(null);
    ordersChart.orders(null);
  }
}

function renderOrders(orders) {
  workshopView.orders = orders;
  const flagged = orders.filter((order) => order.alerts.length > 0).length;
  ordersCount.textContent = String(flagged);
  ordersCount.hidden = flagged === 0;
  updateOverview({ orders });
  dashboard.orders(orders);
  ordersChart.orders(orders);
  if (orders.length === 0) {
    ordersFilters.innerHTML = "";
    ordersList.innerHTML = `
      <div class="all-clear">
        <span class="badge">${icon("wrench")}</span>
        <h3>Aucune commande au carnet</h3>
        <p>Un bon de commande entre au carnet dès que vous le validez. Demandez au Gérant « Le client a accepté le devis 170 » : le Commercial prépare le bon de commande.</p>
      </div>
    `;
    return;
  }
  const filter = ORDER_FILTERS.find((entry) => entry.id === workshopView.filter) ?? ORDER_FILTERS[0];
  ordersFilters.innerHTML = ORDER_FILTERS.map((entry) => {
    const count = orders.filter(entry.test).length;
    return `
      <button type="button" class="stat-tile ${entry.id === "watch" && count > 0 ? "is-alert" : ""}" data-filter="${entry.id}" aria-pressed="${entry.id === filter.id}">
        ${tileIcon(entry.label)}<strong>${count}</strong><span>${escapeHtml(entry.label)}</span><small>${escapeHtml(entry.hint)}</small>
      </button>
    `;
  }).join("");
  const shown = orders.filter(filter.test);
  ordersList.innerHTML = shown.length > 0
    ? shown.map((order) => orderCard(order)).join("")
    : `<p class="empty-filter">Aucune commande dans « ${escapeHtml(filter.label)} ».</p>`;

  ordersList.querySelectorAll("[data-order]").forEach((article) => {
    article.querySelectorAll("details[data-panel]").forEach((panel) => {
      const exchanges = () => loadExchanges(panel.querySelector("[data-order-exchanges]"), `dossiers=${encodeURIComponent(panel.querySelector("[data-order-exchanges]")?.dataset.orderExchanges ?? "")}`, "Aucun message WhatsApp ne nomme cette commande ni ses documents.");
      if (panel.open && panel.dataset.panel === "whatsapp") {
        exchanges();
      }
      panel.addEventListener("toggle", () => {
        const key = `${article.dataset.order}:${panel.dataset.panel}`;
        if (panel.open && panel.dataset.panel === "whatsapp") {
          exchanges();
        }
        if (panel.open) {
          workshopView.open.add(key);
        } else {
          workshopView.open.delete(key);
        }
      });
    });
    article.querySelectorAll("select[data-step]").forEach((select) => {
      select.addEventListener("change", async () => {
        // A blocked step says what blocks it, as the Director would ask.
        const note = select.value === "bloquee" ? globalThis.prompt?.("Qu'est-ce qui bloque cette étape ?") ?? "" : "";
        if (select.value === "bloquee" && note.trim() === "") {
          await refreshOrders();
          return;
        }
        await sendOrderChange(article.dataset.order, select.dataset.step, { status: select.value, note });
      });
    });
    const number = article.dataset.order;
    article.querySelector("[data-technical-upload]")?.addEventListener("change", async (event) => {
      try {
        const file = event.currentTarget.files?.[0];
        if (!file) return;
        const result = await postJson(`/api/workshop/${encodeURIComponent(number)}/technical-sheet`, { sheet: JSON.parse(await file.text()) });
        if (!result.ok) throw new Error((result.questions ?? []).join("\n"));
        showToast("Fiche technique préparée, à valider.");
      } catch (error) { showToast(error.message, "warn"); }
      await refreshOrders();
    });
    article.querySelectorAll("[data-technical-decide]").forEach((button) => button.addEventListener("click", async () => {
      const decision = button.dataset.technicalDecide;
      const reason = decision === "refuser" ? globalThis.prompt?.("Quelle correction faut-il apporter à la fiche technique ?") ?? "" : "";
      if (decision === "refuser" && !reason.trim()) return;
      if (decision === "valider" && !globalThis.confirm?.("Valider cette version de la fiche technique pour préparer le dossier de fabrication ?")) return;
      try {
        await postJson(`/api/workshop/${encodeURIComponent(number)}/technical-sheet/${encodeURIComponent(button.dataset.sheetId)}/decision`, { decision, reason });
        showToast("Décision enregistrée sur la fiche technique.");
      } catch (error) { showToast(error.message, "warn"); }
      await refreshOrders();
    }));
    article.querySelector("[data-fabrication-prepare]")?.addEventListener("click", async () => {
      try {
        await postJson(`/api/workshop/${encodeURIComponent(number)}/fabrication`, {});
        showToast("Dossier de fabrication enregistré.");
      } catch (error) { showToast(error.message, "warn"); }
      await refreshOrders();
    });
    article.querySelectorAll("[data-fabrication-download]").forEach((button) => button.addEventListener("click", () => downloadCncFile(number, button.dataset.fabricationDownload, button.dataset.fileName, "fabrication/files")));
    article.querySelector("[data-portal-open]")?.addEventListener("click", async () => {
      const link = await sendPortalChange(number, "ouvrir");
      if (link) {
        await copyLink(link.url);
      }
    });
    article.querySelector("[data-portal-copy]")?.addEventListener("click", (event) => copyLink(new URL(event.currentTarget.dataset.portalCopy, location.origin).href));
    article.querySelector("[data-portal-close]")?.addEventListener("click", async () => {
      if (globalThis.confirm?.("Couper ce lien ? Le client ne pourra plus l'ouvrir ; un nouveau lien pourra être créé.")) {
        await sendPortalChange(number, "fermer");
      }
    });
    article.querySelector("[data-team-form]")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const roles = Object.fromEntries(ORDER_ROLE_FIELDS.map(([id]) => [id, event.currentTarget.elements[id]?.value ?? ""]));
      await sendOrderTeam(number, roles);
    });
    const cncField = article.querySelector("[data-cnc-input]");
    cncField?.addEventListener("change", async () => {
      const file = cncField.files?.[0];
      if (file) {
        await depositCncFile(number, file);
      }
    });
    article.querySelectorAll("[data-cnc-download]").forEach((button) => {
      button.addEventListener("click", () => downloadCncFile(number, button.dataset.cncDownload, button.dataset.cncName));
    });
    article.querySelectorAll("[data-signed-download]").forEach((button) => {
      button.addEventListener("click", () => downloadSignedNote(number, button.dataset.signedDownload, button.dataset.signedName));
    });
    article.querySelector("[data-time-form]")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      await sendWorkshopTime(number, event.currentTarget);
    });
    article.querySelectorAll("[data-time-remove]").forEach((button) => {
      button.addEventListener("click", () => removeWorkshopTime(number, button.dataset.timeRemove));
    });
    const qualityControlForm = article.querySelector("[data-quality-form]");
    qualityControlForm?.addEventListener("submit", async (event) => {
      event.preventDefault();
      await sendQualityControl(number, event.currentTarget);
    });
    qualityControlForm?.querySelector("[data-quality-all]")?.addEventListener("click", () => {
      qualityControlForm.querySelectorAll("[name='result']").forEach((select) => {
        select.value = "conforme";
      });
    });
    article.querySelector("[data-reserve-form]")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const said = form.elements.text.value.trim();
      if (said.length < 3) {
        showToast("Écrivez la réserve : ce qui manque, ce qui est abîmé ou ce qui ne va pas.", "warn");
        return;
      }
      await sendReserve(number, { text: said, deliveryNote: form.elements.deliveryNote?.value ?? "" });
    });
    article.querySelectorAll("[data-reserve-lift]").forEach((button) => {
      button.addEventListener("click", async () => {
        const note = globalThis.prompt?.("Qu'est-ce qui a été fait pour lever cette réserve ? (pièce remplacée, retouche, livraison complétée…)") ?? "";
        if (note.trim()) {
          await liftReserve(number, button.dataset.reserveLift, note.trim());
        }
      });
    });
    article.querySelectorAll("[data-cnc-decide]").forEach((button) => {
      button.addEventListener("click", async () => {
        const approve = button.dataset.cncDecide === "valider";
        const reason = approve ? "" : globalThis.prompt?.("Pourquoi ce fichier est-il refusé ? Le dessinateur le lira pour le corriger.") ?? "";
        const workshopValidation = approve && button.dataset.cncFormat === "gcode" ? globalThis.prompt?.("Responsable atelier : indiquez les contrôles effectués (simulation, outils, origines, fixation) avant autorisation d'utilisation.") ?? "" : "";
        if (approve && button.dataset.cncFormat === "gcode" && !workshopValidation.trim()) return;
        if (approve ? !globalThis.confirm?.(button.dataset.cncFormat === "dxf" ? "Valider ce DXF pour permettre la préparation du G-code ?" : "Valider ce G-code simulé pour utilisation à l'atelier ?") : reason.trim() === "") {
          return;
        }
        await decideCncFile(number, button.dataset.cncId, approve ? "valider" : "refuser", reason, workshopValidation);
      });
    });
    const photoField = article.querySelector("[data-photo-input]");
    photoField?.addEventListener("change", async () => {
      const file = photoField.files?.[0];
      if (file) {
        await publishOrderPhoto(number, file);
      }
    });
    article.querySelectorAll("[data-photo-remove]").forEach((button) => {
      button.addEventListener("click", async () => {
        if (globalThis.confirm?.("Retirer cette photo du suivi client ?")) {
          await removeOrderPhoto(number, button.dataset.photoRemove);
        }
      });
    });
  });
}

// One order of the book: who and what, the route of its steps, what
// needs attention, then three sections that open on demand.
function orderCard(order) {
  const current = order.steps.findIndex((step) => step.status !== "terminee");
  const { done, total, percent } = order.progress;
  const where = order.finished
    ? "livrée et installée"
    : `${current >= 0 && order.steps[current].status === "a_faire" ? "étape suivante" : "étape en cours"} : <b>${escapeHtml(order.currentStep)}</b>`;
  return `
    <article class="order-card ${order.finished ? "is-done" : ""} ${order.alerts.length > 0 ? "is-flagged" : ""}" data-order="${escapeHtml(order.number)}">
      <header class="order-head">
        <div class="min-w-0">
          <span class="eyebrow">BC n° ${escapeHtml(order.number)} · du ${escapeHtml(order.date)}${order.quoteNumber ? ` · devis n° ${escapeHtml(order.quoteNumber)}` : ""}</span>
          <h3>${escapeHtml(order.client)}</h3>
          ${order.object ? `<p class="order-object">${escapeHtml(order.object)}</p>` : ""}
        </div>
        <div class="order-figures">
          <span class="tag ${ORDER_STATUS_TONES[order.status] ?? ""}">${escapeHtml(order.status)}</span>
          <strong>${escapeHtml(formatDh(order.totalTtc))} <small>TTC</small></strong>
          ${orderDocuments(order) ? `<small>${escapeHtml(orderDocuments(order))}</small>` : ""}
        </div>
      </header>
      <ol class="order-route" aria-label="${done} étape${done > 1 ? "s" : ""} terminée${done > 1 ? "s" : ""} sur ${total}">
        ${order.steps.map((step, index) => routeStep(step, index, index === current)).join("")}
      </ol>
      <p class="order-progress">${done}/${total} étapes terminées · ${percent} % · ${where}${order.finished ? "" : ` · ${order.team.lead ? `chef de charge : <b>${escapeHtml(order.team.lead)}</b>` : `<span class="late">chef de charge à désigner</span>`}`}</p>
      ${order.alerts.length > 0 ? `
        <ul class="order-alerts">
          ${order.alerts.map((alert) => `<li class="${alert.startsWith("Installée") ? "warn" : ""}">${icon("alert")}<span>${escapeHtml(alert)}</span></li>`).join("")}
        </ul>` : ""}
      <div class="order-panels">
        ${orderPanel(order, "steps", `${icon("wrench")}<span>Étapes de fabrication</span><small>mettre à jour</small>`, `
          <ul class="track-steps">
            ${order.steps.map((step, index) => `
              <li class="${WORKSHOP_STEP_CLASSES[step.status] ?? ""}">
                <span class="step-index">${index + 1}</span>
                <div>
                  <strong>${escapeHtml(step.label)}</strong>
                  <small>${escapeHtml(step.detail)}${step.responsible ? ` · ${escapeHtml(step.responsible)}` : ""}${step.plannedDate ? ` · prévue le <span class="${step.late ? "late" : ""}">${escapeHtml(formatIsoDay(step.plannedDate))}</span>` : ""}${step.doneDate ? ` · terminée le ${escapeHtml(formatIsoDay(step.doneDate))}` : ""}</small>
                  ${step.note ? `<small class="block">${escapeHtml(step.note)}</small>` : ""}
                </div>
                <select data-step="${escapeHtml(step.id)}" aria-label="Statut : ${escapeHtml(step.label)}">
                  ${Object.entries(WORKSHOP_STATUS_OPTIONS).map(([value, label]) => `<option value="${value}" ${value === step.status ? "selected" : ""}>${label}</option>`).join("")}
                </select>
              </li>
            `).join("")}
          </ul>
        `)}
        ${designOffice(order)}
        ${manufacturingDossier(order)}
        ${workshopTimePanel(order)}
        ${qualityControlPanel(order)}
        ${clientAccess(order)}
        ${deliveryReserves(order)}
        ${seesWhatsApp() ? orderPanel(order, "whatsapp", `${icon("chat")}<span>Échanges WhatsApp</span><small>les messages qui nomment cette commande ou ses documents</small>`, `<div data-order-exchanges="${escapeHtml(orderDossiers(order))}"><p class="muted">Chargement…</p></div>`) : ""}
        ${order.journal.length > 0 ? orderPanel(order, "journal", `${icon("history")}<span>Journal</span><small>${order.journal.length} entrée${order.journal.length > 1 ? "s" : ""}</small>`, `
          <ul class="order-journal">${[...order.journal].reverse().map((entry) => `<li><small>${escapeHtml(formatIsoDay(entry.at.slice(0, 10)))} ${escapeHtml(entry.at.slice(11, 16))}</small> ${escapeHtml(entry.text)}</li>`).join("")}</ul>
        `) : ""}
      </div>
    </article>
  `;
}

// A step of the route: a dot that says its state, and its name under it.
function routeStep(step, index, isCurrent) {
  const state = step.status === "terminee" ? "done"
    : step.status === "bloquee" ? "blocked"
      : step.late ? "late"
        : step.status === "en_cours" ? "active"
          : "todo";
  const when = step.doneDate ? ` le ${formatIsoDay(step.doneDate)}` : step.plannedDate ? `, prévue le ${formatIsoDay(step.plannedDate)}` : "";
  const status = `${WORKSHOP_STATUS_OPTIONS[step.status] ?? step.status}${when}`;
  return `
    <li class="route-step ${state} ${isCurrent ? "is-current" : ""}" title="${escapeHtml(`${step.label} : ${status.toLowerCase()}`)}">
      <span class="route-dot" aria-hidden="true">${state === "done" ? icon("check") : state === "blocked" ? "!" : index + 1}</span>
      <span class="route-label">${escapeHtml(step.label)}</span>
      <span class="visually-hidden">${escapeHtml(`${step.label} : ${status.toLowerCase()}`)}</span>
    </li>
  `;
}

// A section of an order card that opens on demand and stays open across
// refreshes.
// The documents of an order, as the links name them: « purchase_order:165,quote:172 ».
function orderDossiers(order) {
  return [
    `purchase_order:${order.number}`,
    order.quoteNumber ? `quote:${order.quoteNumber}` : "",
    ...(order.deliveryNotes ?? []).map((number) => `delivery_note:${number}`),
    ...(order.invoices ?? []).map((number) => `invoice:${number}`),
    ...(order.creditNotes ?? []).map((number) => `credit_note:${number}`),
    ...(order.receipts ?? []).map((number) => `payment_receipt:${number}`)
  ].filter(Boolean).join(",");
}

function orderPanel(order, id, summary, content) {
  const open = workshopView.open.has(`${order.number}:${id}`);
  return `
    <details class="order-panel" data-panel="${id}" ${open ? "open" : ""}>
      <summary>${summary}</summary>
      <div class="order-panel-body">${content}</div>
    </details>
  `;
}

// The design office of an order: who answers for it, and the machine files
// of the draughtsman, which reach the CNC only once the direction validated
// them. Never shown to the client.
function designOffice(order) {
  const waiting = order.cnc.filter((file) => file.status === "a_valider").length;
  const studyDone = order.steps.find((step) => step.id === "etude_technique")?.status === "terminee";
  const summary = order.team.lead ? `chef de charge : ${escapeHtml(order.team.lead)}` : "chef de charge à désigner";
  return orderPanel(order, "bureau", `${icon("users")}<span>Bureau d'études</span>${waiting > 0 ? `<span class="tag warning">${waiting} fichier${waiting > 1 ? "s" : ""} CNC à valider</span>` : ""}<small>${summary}</small>`, `
    <div class="design-office">
      <form class="order-team" data-team-form>
        ${ORDER_ROLE_FIELDS.map(([id, label, hint]) => `
          <label><span>${escapeHtml(label)}</span><input name="${id}" value="${escapeHtml(order.team[id] ?? "")}" placeholder="${escapeHtml(hint)}" autocomplete="off"></label>`).join("")}
        <button type="submit" class="secondary">${icon("user-check")}Enregistrer</button>
      </form>
      <div class="cnc-files">
        <p>${studyDone
          ? "L'agent méthodes prépare les DXF des pièces CNC. Le directeur de production vous les présente pour validation ; le G-code est ensuite généré, simulé et soumis au responsable atelier."
          : "Validez la fiche technique globale, puis préparez le dossier de fabrication. Les DXF sont validés avant toute génération de G-code."}</p>
        <ul>
          ${order.cnc.map((file) => {
            const [tone, label] = CNC_STATUS_TAGS[file.status] ?? ["", file.status];
            return `
            <li>
              <span class="cnc-icon">${icon("file")}</span>
              <div>
                <strong>${escapeHtml(file.name)}</strong> <span class="tag ${file.obsolete ? "warning" : tone}">${file.obsolete ? "obsolète — archive" : escapeHtml(label)}</span>
                <small>${file.format === "gcode" ? "G-code" : "DXF"} · ${escapeHtml(formatBytes(file.size))} · déposé le ${escapeHtml(formatIsoDay(file.depositedAt.slice(0, 10)))}${file.decidedBy ? ` · ${escapeHtml(label)} par ${escapeHtml(file.decidedBy)}` : ""}</small>
                ${file.note ? `<small>${escapeHtml(file.note)}</small>` : ""}
                ${file.reason ? `<small class="block">Refusé : ${escapeHtml(file.reason)}</small>` : ""}
              </div>
              <div class="cnc-actions">
                <button type="button" class="link-button" data-cnc-download="${escapeHtml(file.id)}" data-cnc-name="${escapeHtml(file.name)}">Télécharger</button>
                ${file.status === "a_valider" && !file.obsolete ? `
                  <button type="button" class="secondary" data-cnc-decide="valider" data-cnc-format="${escapeHtml(file.format)}" data-cnc-id="${escapeHtml(file.id)}">${icon("check")}${file.format === "dxf" ? "Valider le DXF" : "Validation atelier"}</button>
                  <button type="button" class="link-button" data-cnc-decide="refuser" data-cnc-id="${escapeHtml(file.id)}">Refuser</button>` : ""}
              </div>
            </li>`;
          }).join("")}
          <li class="cnc-add">
            <label>${icon("plus")} Déposer le G-code ou le DXF<input type="file" accept="${CNC_ACCEPT}" data-cnc-input class="visually-hidden" ${studyDone ? "" : "disabled"}></label>
          </li>
        </ul>
      </div>
    </div>
  `);
}

function manufacturingDossier(order) {
  const sheets = order.technicalSheets ?? [];
  const current = sheets.at(-1);
  const dossiers = order.fabricationDossiers ?? [];
  const downloads = (item) => `<ul>${item.files.map((file) => `<li><button type="button" class="link-button" data-fabrication-download="${escapeHtml(file.id)}" data-file-name="${escapeHtml(file.name)}">${escapeHtml(file.name)}</button></li>`).join("")}</ul>`;
  return orderPanel(order, "fabrication", `${icon("file")}<span>Dossier de fabrication</span><small>${current ? `Fiche technique v${current.version}` : "Fiche technique à fournir"}</small>`, `
    <p>Production coordonne le dessinateur 2D/3D et le dessinateur méthodes. Chaque poste reçoit ses fiches d'opération, rattachées à cette commande et à la version de sa fiche technique.</p>
    <p>Transmettez votre fiche au Gérant ou importez sa version structurée : <label class="link-button">Importer une fiche technique JSON<input class="visually-hidden" type="file" accept=".json,application/json" data-technical-upload></label></p>
    ${sheets.map((sheet) => `<section><h4>Fiche technique v${sheet.version} · ${escapeHtml(sheet.data.title)} · ${escapeHtml(sheet.status)}${sheet.id !== current.id ? " · archive" : ""}</h4>${downloads(sheet)}${sheet.id === current.id && sheet.status === "a_valider" ? `<button type="button" class="secondary" data-technical-decide="valider" data-sheet-id="${escapeHtml(sheet.id)}">Valider la fiche technique</button> <button type="button" class="link-button" data-technical-decide="refuser" data-sheet-id="${escapeHtml(sheet.id)}">Demander une correction</button>` : ""}${sheet.reason ? `<p>${escapeHtml(sheet.reason)}</p>` : ""}</section>`).join("")}
    ${current?.status === "valide" ? `<button type="button" class="secondary" data-fabrication-prepare>Préparer le dossier de fabrication</button>` : ""}
    ${dossiers.map((dossier) => `<section><h4>Dossier v${dossier.version} · Fiche technique v${dossier.technicalSheetVersion}${dossier.technicalSheetId !== current?.id ? " · archive" : ""}</h4><p>${dossier.operations.length} fiche(s) d'opération</p><ul>${dossier.operations.map((op) => `<li><strong>${escapeHtml(op.id)}</strong> · ${escapeHtml(op.part)} × ${op.quantity} · ${escapeHtml(op.machine)} · ordre ${op.sequence}<p>${escapeHtml(op.instructions)}</p></li>`).join("")}</ul>${downloads(dossier)}</section>`).join("")}
  `);
}

function formatBytes(size) {
  return size >= 1024 * 1024 ? `${(size / 1024 / 1024).toFixed(1).replace(".", ",")} Mo` : `${Math.max(1, Math.round(size / 1024))} Ko`;
}

async function sendOrderTeam(number, roles) {
  try {
    const response = await fetch(`/api/workshop/${encodeURIComponent(number)}/team`, {
      method: "PATCH",
      headers: { "content-type": "application/json", ...(await authHeaders()) },
      body: JSON.stringify(roles)
    });
    if (!response.ok) {
      throw new Error((await response.json()).error ?? "L'équipe de la commande n'a pas pu être enregistrée.");
    }
    showToast(`Équipe du BC n° ${number} enregistrée.`);
  } catch (error) {
    showToast(error.message, "warn");
  }
  await refreshOrders();
}

async function depositCncFile(number, file) {
  const note = globalThis.prompt?.("Une précision pour la direction (facultative), par exemple « panneaux du lit, MDF 18 mm » :", "");
  if (note === null) {
    await refreshOrders();
    return;
  }
  try {
    const order = workshopView.orders.find((entry) => entry.number === number);
    await postJson(`/api/workshop/${encodeURIComponent(number)}/cnc`, { name: file.name, content: await readAsDataUrl(file), note: note ?? "", technicalSheetId: order?.technicalSheets?.at(-1)?.id, dossierId: order?.fabricationDossiers?.at(-1)?.id });
    showToast("Fichier CNC déposé : il attend la validation de la direction.");
  } catch (error) {
    showToast(error.message, "warn");
  }
  await refreshOrders();
}

async function decideCncFile(number, id, decision, reason, workshopValidation = "") {
  try {
    await postJson(`/api/workshop/${encodeURIComponent(number)}/cnc/${encodeURIComponent(id)}/decision`, { decision, reason, workshopValidation });
    showToast(decision === "valider" ? "Validation enregistrée sur cette version du fichier." : "Fichier refusé : le dessinateur verra pourquoi.");
  } catch (error) {
    showToast(error.message, "warn");
  }
  await refreshOrders();
}

// The drawing beside a document, by what the document is.
const DOCUMENT_ICONS = Object.freeze({ quote: "file-pen", purchase_order: "cart", invoice: "receipt", delivery_note: "truck", payment_receipt: "banknote", credit_note: "refresh" });
// What a validation's state is called on its card.
const APPROVAL_STATUS_LABELS = Object.freeze({ pending: "en attente", requested: "demandée", approved: "autorisée", rejected: "refusée", cancelled: "annulée", expired: "expirée" });

// How heavy an action is, in the cockpit's words.
const RISK_LABELS = Object.freeze({ low: "faible", medium: "moyen", high: "élevé", critical: "critique" });

// A document of the register: one row, with its PDF to open.
function registerRow(entry) {
  return `
    <li class="register-row">
      <span class="register-date">${escapeHtml(entry.date || entry.frenchDate || "")}</span>
      <span class="register-what"><i class="doc-icon" data-type="${escapeHtml(entry.type ?? "")}" aria-hidden="true">${icon(DOCUMENT_ICONS[entry.type] ?? "file")}</i><span><b>${escapeHtml(entry.typeLabel)} n° ${escapeHtml(entry.number)}</b> · ${escapeHtml(entry.client || "client non précisé")}${entry.object ? `<small>${escapeHtml(entry.object)}</small>` : ""}</span></span>
      <span class="register-amount">${entry.totalTtc === null || entry.totalTtc === undefined ? "" : escapeHtml(formatDh(entry.totalTtc))}</span>
      <span class="tag ${["commandé", "accepté"].includes(entry.status) ? "ok" : ["refusé", "expiré"].includes(entry.status) ? "warning" : ""}">${escapeHtml(entry.status)}${entry.version > 1 ? ` · version ${escapeHtml(String(entry.version))}` : ""}</span>
      <span class="register-actions">${entry.type === "quote" && entry.status === "approuvé" ? `<button type="button" class="secondary" data-quote-sent="${escapeHtml(entry.number)}">${icon("check")}Remis au client</button>` : ""}
      <button type="button" class="secondary" data-open-pdf="${escapeHtml(entry.stem)}">${icon("file")}Ouvrir le PDF</button></span>
      ${emailView.configured ? `<details class="mail-send register-mail">
        <summary>${icon("send")}Envoyer par e-mail</summary>
        <form data-email-form data-document="${escapeHtml(entry.stem)}" data-recipient="${escapeHtml(entry.client || "")}" data-kind="document">
          <label>Adresse e-mail<input name="to" type="email" required placeholder="client@exemple.ma"></label>
          <label>Objet<input name="subject" required maxlength="200" value="${escapeHtml(`${entry.typeLabel} n° ${entry.number} — ${companyName()}`)}"></label>
          <label>Message<textarea name="message" rows="5" required>${escapeHtml(`Bonjour,\n\nVeuillez trouver ci-joint notre ${String(entry.typeLabel).toLowerCase()} n° ${entry.number}.\n\nCordialement,\n${companyName()}`)}</textarea></label>
          <button type="submit" class="secondary">${icon("send")}Envoyer avec le PDF</button>
        </form>
      </details>` : ""}
    </li>
  `;
}

// The company's e-mail: whether its mail server is set, and from which address.
const emailView = { configured: false, from: null, company: null };

async function refreshEmail() {
  try {
    const response = await fetch("/api/email", { headers: await authHeaders() });
    const data = response.ok ? await response.json() : {};
    emailView.configured = data.configured === true;
    emailView.from = data.from ?? null;
    emailView.company = data.company ?? null;
  } catch {
    emailView.configured = false;
  }
}

function companyName() {
  return emailView.company ?? "H-KIDS";
}

// Every e-mail form, wherever it is drawn: a message drafted by an agent (its
// text is the card's) or a document of the register (its PDF is joined).
document.body?.addEventListener?.("submit", async (event) => {
  const form = event.target.closest?.("[data-email-form]");
  if (!form) {
    return;
  }
  event.preventDefault();
  const message = form.elements.message?.value ?? form.closest(".msg-card")?.querySelector(".msg-text")?.value ?? "";
  const button = form.querySelector("button[type='submit']");
  button.disabled = true;
  try {
    const { message: sent } = await postJson("/api/email/send", {
      to: form.elements.to.value.trim(),
      subject: form.elements.subject.value.trim(),
      message,
      recipient: form.dataset.recipient ?? "",
      kind: form.dataset.kind ?? "autre",
      documents: form.dataset.document ? [form.dataset.document] : []
    });
    showToast(`E-mail envoyé à ${sent.to}${sent.documents.length ? ` avec ${sent.documents.join(", ")}` : ""}.`);
    form.closest("details")?.removeAttribute("open");
  } catch (error) {
    showToast(error.message, "warn");
  } finally {
    button.disabled = false;
  }
});

// What the Director found in the register, under its answer.
function foundCard(found) {
  return `
    <article class="doc-card register-card">
      <header>
        <span class="doc-icon">${icon("file")}</span>
        <div><strong>${found.length === 1 ? "Document trouvé" : `${found.length} documents trouvés`}</strong><span>Registre des documents</span></div>
      </header>
      <ul class="register-list">${found.map((entry) => registerRow(entry)).join("")}</ul>
    </article>
  `;
}

// An Excel file the Director made: it came with the answer, saved on a click.
function exportCard(file, index) {
  return `
    <article class="doc-card register-card">
      <header>
        <span class="doc-icon">${icon("file")}</span>
        <div><strong>${escapeHtml(file.title)}</strong><span>${file.label ? escapeHtml(file.label) : `Fichier Excel · ${escapeHtml(String(file.rows))} ligne${file.rows > 1 ? "s" : ""}`}${file.file ? ` · aussi rangé dans ${escapeHtml(file.file)}` : ""}</span></div>
        <button type="button" class="primary" data-export="${index}">${icon("arrow")}Télécharger</button>
      </header>
    </article>
  `;
}

function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function saveExport(file) {
  if (!file) {
    return;
  }
  const bytes = Uint8Array.from(atob(file.data), (char) => char.charCodeAt(0));
  saveBlob(new Blob([bytes], { type: file.mimeType }), file.name);
}

// The register as searched, in Excel.
async function exportRegister(button) {
  button.disabled = true;
  try {
    const response = await fetch(`/api/documents/register.xlsx?${registerQuery()}`, { headers: await authHeaders() });
    if (!response.ok) {
      throw new Error("L'export Excel a échoué.");
    }
    const name = /filename="([^"]+)"/.exec(response.headers.get("content-disposition") ?? "")?.[1] ?? "registre-des-documents.xlsx";
    saveBlob(await response.blob(), name);
  } catch (error) {
    showToast(error.message, "warn");
  } finally {
    button.disabled = false;
  }
}

// The PDF needs the session token: fetched, then shown in a new tab. The tab
// is opened at the click, before the fetch, so it is not blocked as a popup.
async function openRegisterPdf(stem) {
  const tab = window.open("", "_blank");
  try {
    const response = await fetch(`/api/documents/register/${encodeURIComponent(stem)}/pdf`, { headers: await authHeaders() });
    if (!response.ok) {
      throw new Error((await response.json().catch(() => ({}))).error ?? "PDF introuvable.");
    }
    const url = URL.createObjectURL(await response.blob());
    if (tab) {
      tab.location.href = url;
    } else {
      window.location.assign(url);
    }
    setTimeout(() => URL.revokeObjectURL(url), 5 * 60_000);
  } catch (error) {
    tab?.close();
    showToast(error.message, "warn");
  }
}

// What the register form asks: by client, number, type or dates. Read field
// by field: a page without FormData (the tests' stand-in) still loads.
function registerQuery() {
  const form = document.querySelector("#register-form");
  const field = (name) => String(form?.querySelector?.(`[name="${name}"]`)?.value ?? "").trim();
  const query = new URLSearchParams();
  const words = field("q");
  if (/^\d+$/.test(words)) {
    query.set("number", words);
  } else if (words) {
    query.set("client", words);
  }
  for (const key of ["type", "from", "to"]) {
    if (field(key)) {
      query.set(key, field(key));
    }
  }
  return query;
}

// The register in the Documents view: searched by client, number or date.
async function refreshRegister() {
  const form = document.querySelector("#register-form");
  const list = document.querySelector("#register-list");
  if (!form || !list) {
    return;
  }
  const query = registerQuery();
  try {
    const response = await fetch(`/api/documents/register?${query}`, { headers: await authHeaders() });
    if (!response.ok) {
      throw new Error("Impossible de lire le registre.");
    }
    const register = await response.json();
    document.querySelector("#register-dir").textContent = register.dir ? `Dossiers clients : ${register.dir}` : "Classement sur le PC non activé.";
    list.innerHTML = register.documents.length > 0
      ? register.documents.map((entry) => registerRow({ ...entry, date: entry.frenchDate })).join("")
      : `<li class="muted">Aucun document ne correspond.</li>`;
    list.querySelectorAll("[data-open-pdf]").forEach((button) => {
      button.addEventListener("click", () => openRegisterPdf(button.dataset.openPdf));
    });
    list.querySelectorAll("[data-quote-sent]").forEach((button) => {
      button.addEventListener("click", () => markQuoteSent(button));
    });
  } catch (error) {
    list.innerHTML = `<li class="muted">${escapeHtml(error.message)}</li>`;
  }
}

// A quote given to the client by hand or on WhatsApp: it is « envoyé » from
// today. One sent by e-mail from the cockpit is noted by itself.
async function markQuoteSent(button) {
  button.disabled = true;
  try {
    await postJson(`/api/commercial/quotes/${encodeURIComponent(button.dataset.quoteSent)}/sent`, { channel: "autre" });
    showToast(`Devis n° ${button.dataset.quoteSent} noté remis au client.`);
    await refreshRegister();
  } catch (error) {
    showToast(error.message, "warn");
    button.disabled = false;
  }
}

// Files every document now, and says what was copied, already there or missing.
async function syncRegister(button) {
  button.disabled = true;
  try {
    const response = await fetch("/api/documents/register/sync", { method: "POST", headers: { ...(await authHeaders()), "content-type": "application/json" }, body: "{}" });
    if (!response.ok) {
      throw new Error("Le classement a échoué.");
    }
    const report = await response.json();
    const missing = report.missing.length > 0 ? ` · PDF manquant : ${report.missing.map((entry) => `${entry.type} ${entry.number}`).join(", ")}` : "";
    showToast(report.disabled ? "Classement sur le PC non activé." : `${report.copied.length} classé(s), ${report.already} déjà en place${missing}.`, report.missing.length > 0 ? "warn" : "ok");
    await refreshRegister();
  } catch (error) {
    showToast(error.message, "warn");
  } finally {
    button.disabled = false;
  }
}

document.querySelector("#register-form")?.addEventListener("submit", (event) => {
  event.preventDefault();
  refreshRegister();
});
document.querySelector("#register-form")?.addEventListener("change", () => refreshRegister());
document.querySelector("#register-sync")?.addEventListener("click", (event) => syncRegister(event.currentTarget));
document.querySelector("#register-export")?.addEventListener("click", (event) => exportRegister(event.currentTarget));

// The delivery note the client signed on their link, with its signature page.
async function downloadSignedNote(number, id, name) {
  try {
    const response = await fetch(`/api/workshop/${encodeURIComponent(number)}/signatures/${encodeURIComponent(id)}/pdf`, { headers: await authHeaders() });
    if (!response.ok) {
      throw new Error("Bon de livraison signé introuvable.");
    }
    saveBlob(await response.blob(), name || "bon-de-livraison-signe.pdf");
  } catch (error) {
    showToast(error.message, "warn");
  }
}

// The file needs the session token, so it is fetched, then saved from memory.
async function downloadCncFile(number, id, name, section = "cnc") {
  try {
    const response = await fetch(`/api/workshop/${encodeURIComponent(number)}/${section}/${encodeURIComponent(id)}`, { headers: await authHeaders() });
    if (!response.ok) {
      throw new Error("Fichier CNC introuvable.");
    }
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = url;
    link.download = name || "fichier-cnc";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (error) {
    showToast(error.message, "warn");
  }
}

// The réserves of the delivery: the client's, written when signing the
// delivery note on their link, and the team's, for words given another way.
// An open one is the SAV's until the team lifts it, saying what was done.
function deliveryReserves(order) {
  const reserves = order.reserves ?? [];
  if (reserves.length === 0 && order.deliveryNotes.length === 0) {
    return "";
  }
  const open = reserves.filter((reserve) => reserve.status === "ouverte").length;
  const summary = `${icon("alert")}<span>Réserves de livraison</span>${open > 0 ? `<span class="tag warning">${open} ouverte${open > 1 ? "s" : ""}</span>` : ""}<small>${reserves.length === 0 ? "aucune" : `${reserves.length} au total`}</small>`;
  return orderPanel(order, "reserves", summary, `
    ${reserves.length > 0 ? `<ul class="reserve-list">
      ${reserves.map((reserve) => `<li class="reserve-${reserve.status}">
        <span class="eyebrow">Réserve n° ${reserve.number}${reserve.deliveryNote ? ` · bon de livraison n° ${escapeHtml(reserve.deliveryNote)}` : ""} · ${reserve.source === "client" ? `écrite par le client (${escapeHtml(reserve.by)}) en signant` : "notée par l'équipe"} le ${escapeHtml(formatIsoDay(reserve.at.slice(0, 10)))}</span>
        <p class="reserve-text">${escapeHtml(reserve.text)}</p>
        ${reserve.status === "levee"
          ? `<p class="muted text-[12.5px]">${icon("check-circle")} Levée le ${escapeHtml(formatIsoDay(reserve.liftedAt.slice(0, 10)))} : ${escapeHtml(reserve.liftNote)}</p>`
          : `<button type="button" class="secondary" data-reserve-lift="${reserve.number}">${icon("check")}Lever la réserve</button>`}
      </li>`).join("")}
    </ul>` : `<p class="muted text-[12.5px]">Aucune réserve. Le client peut en écrire en signant son bon de livraison sur son lien de suivi.</p>`}
    <form class="reserve-form" data-reserve-form>
      <label>Noter une réserve dite par le client (bon papier, téléphone), avec ses mots
        <textarea name="text" rows="2" maxlength="1000" required></textarea>
      </label>
      ${order.deliveryNotes.length > 1 ? `<label>Bon de livraison
        <select name="deliveryNote">${order.deliveryNotes.map((note) => `<option value="${escapeHtml(note)}">n° ${escapeHtml(note)}</option>`).join("")}</select>
      </label>` : ""}
      <button type="submit" class="secondary">${icon("plus")}Noter la réserve</button>
    </form>
  `);
}

// The quality control of an order, point by point against the grid, and the
// controls already made. All conforme finishes the step; a point non
// conforme blocks it, and the delivery waits for a new control.
const QUALITY_RESULT_LABELS = Object.freeze({ conforme: "conforme", non_conforme: "non conforme", sans_objet: "sans objet" });

function qualityControlPanel(order) {
  const grid = workshopView.qualityGrid;
  const controls = order.qualityControls ?? [];
  const last = controls.at(-1);
  if (!grid && controls.length === 0) {
    return "";
  }
  const tag = last
    ? `<span class="tag ${last.verdict === "conforme" ? "" : "warning"}">n° ${last.number} ${QUALITY_RESULT_LABELS[last.verdict]}</span>`
    : "";
  const summary = `${icon("shield")}<span>Contrôle qualité</span>${tag}<small>${last ? `le ${escapeHtml(formatIsoDay(last.at.slice(0, 10)))} par ${escapeHtml(last.controller)}` : "à faire avant la livraison"}</small>`;
  return orderPanel(order, "quality", summary, `
    ${controls.length > 0 ? `<ul class="reserve-list">
      ${[...controls].reverse().map((control) => `<li class="${control.verdict === "conforme" ? "reserve-levee" : "reserve-ouverte"}">
        <span class="eyebrow">Contrôle n° ${control.number} · ${escapeHtml(formatIsoDay(control.at.slice(0, 10)))} · par ${escapeHtml(control.controller)} · ${QUALITY_RESULT_LABELS[control.verdict]}</span>
        <ul class="quality-results">${control.results.map((entry) => `<li class="quality-${entry.result}">${entry.result === "non_conforme" ? icon("alert") : icon("check")}<span><b>${escapeHtml(entry.label)}</b> : ${QUALITY_RESULT_LABELS[entry.result]}${entry.note ? ` — ${escapeHtml(entry.note)}` : ""}</span></li>`).join("")}</ul>
      </li>`).join("")}
    </ul>` : ""}
    ${grid ? `<form class="reserve-form quality-form" data-quality-form>
      <p class="muted text-[12.5px]">${controls.length > 0 ? "Nouveau contrôle" : "Le contrôle"} : chaque point de la grille, tel que vérifié à l'atelier.</p>
      ${grid.points.map((point) => `<fieldset class="quality-point" data-point="${escapeHtml(point.id)}">
        <legend><b>${escapeHtml(point.label)}</b>${point.detail ? ` <small class="muted">${escapeHtml(point.detail)}</small>` : ""}</legend>
        <select name="result" required aria-label="Résultat : ${escapeHtml(point.label)}">
          <option value="">— résultat —</option>
          ${Object.entries(QUALITY_RESULT_LABELS).map(([value, label]) => `<option value="${value}">${label}</option>`).join("")}
        </select>
        <input name="note" type="text" maxlength="500" placeholder="Ce qui ne va pas (si non conforme)" aria-label="Note : ${escapeHtml(point.label)}">
      </fieldset>`).join("")}
      <label>Contrôlé par
        <input name="controller" type="text" maxlength="80" required placeholder="Prénom de la personne de l'atelier">
      </label>
      <div class="flex flex-wrap gap-2">
        <button type="button" class="secondary" data-quality-all>${icon("check")}Tout conforme</button>
        <button type="submit" class="secondary">${icon("shield")}Enregistrer le contrôle</button>
      </div>
    </form>` : ""}
  `);
}

// The time spent on an order, step by step, as the team says it, beside
// the durations the direction planned. A wrong line is withdrawn, saying why.
function hoursLabel(hours) {
  const whole = Math.floor(hours);
  const minutes = Math.round((hours - whole) * 60);
  return minutes === 0 ? `${whole} h` : whole === 0 ? `${minutes} min` : `${whole} h ${String(minutes).padStart(2, "0")}`;
}

function workshopTimePanel(order) {
  const time = order.time ?? { total: 0, byStep: [], byPerson: [], entries: [] };
  const planned = workshopView.capacitySteps ?? {};
  const summary = `${icon("clock")}<span>Temps passé</span><small>${time.total > 0 ? `${hoursLabel(time.total)} au total` : "rien de noté"}</small>`;
  const today = new Date().toISOString().slice(0, 10);
  return orderPanel(order, "time", summary, `
    ${time.byStep.length > 0 ? `<div class="answer-table"><table><thead><tr><th>Étape</th><th class="num">Temps noté</th><th class="num">Durée prévue</th></tr></thead><tbody>
      ${time.byStep.map((entry) => `<tr><td>${escapeHtml(entry.label)}</td><td class="num">${hoursLabel(entry.hours)}</td><td class="num">${planned[entry.id]?.days ? `${planned[entry.id].days} j` : "—"}</td></tr>`).join("")}
    </tbody></table></div>
    <p class="muted text-[12.5px]">Par personne : ${time.byPerson.map((entry) => `${escapeHtml(entry.who)} ${hoursLabel(entry.hours)}`).join(" · ")}</p>
    <ul class="order-journal">${time.entries.map((entry) => `<li><small>${escapeHtml(formatIsoDay(entry.day))}</small> ${escapeHtml(entry.who)} · ${escapeHtml(entry.stepLabel)} · <b>${hoursLabel(entry.hours)}</b>${entry.note ? ` — ${escapeHtml(entry.note)}` : ""} <button type="button" class="link-button" data-time-remove="${escapeHtml(entry.id)}">Retirer</button></li>`).join("")}</ul>` : `<p class="muted text-[12.5px]">Aucun temps noté. Notez-le ici, ou dites-le au Gérant : « Youssef a passé 3 h sur la découpe du ${escapeHtml(order.number)} hier ».</p>`}
    <form class="reserve-form time-form" data-time-form>
      <label>Étape
        <select name="step" required>${order.steps.map((step) => `<option value="${escapeHtml(step.id)}" ${step.status === "en_cours" ? "selected" : ""}>${escapeHtml(step.label)}</option>`).join("")}</select>
      </label>
      <label>Qui
        <input name="who" type="text" maxlength="80" required placeholder="Prénom">
      </label>
      <label>Durée
        <input name="hours" type="text" maxlength="12" required placeholder="3 · 2,5 · 2h30 · 45 min">
      </label>
      <label>Jour
        <input name="day" type="date" max="${today}" value="${today}" required>
      </label>
      <label>Précision (facultatif)
        <input name="note" type="text" maxlength="300">
      </label>
      <button type="submit" class="secondary">${icon("plus")}Noter le temps</button>
    </form>
  `);
}

async function sendWorkshopTime(number, form) {
  try {
    await postJson(`/api/workshop/${encodeURIComponent(number)}/time`, {
      step: form.elements.step.value,
      who: form.elements.who.value.trim(),
      hours: form.elements.hours.value.trim(),
      day: form.elements.day.value,
      note: form.elements.note.value.trim()
    });
    showToast(`Temps noté sur le BC n° ${number}.`);
  } catch (error) {
    showToast(error.message, "warn");
  }
  await refreshOrders();
}

async function removeWorkshopTime(number, id) {
  const reason = globalThis.prompt?.("Pourquoi retirer ce temps ? (erreur de saisie, mauvaise commande…)") ?? "";
  if (reason.trim().length < 3) {
    return;
  }
  try {
    await postJson(`/api/workshop/${encodeURIComponent(number)}/time/${encodeURIComponent(id)}/remove`, { reason: reason.trim() });
    showToast("Temps retiré ; le journal le garde.");
  } catch (error) {
    showToast(error.message, "warn");
  }
  await refreshOrders();
}

async function sendQualityControl(number, form) {
  const results = [...form.querySelectorAll("[data-point]")].map((field) => ({
    point: field.dataset.point,
    result: field.querySelector("[name='result']").value,
    note: field.querySelector("[name='note']").value.trim()
  }));
  const missing = results.find((entry) => entry.result === "non_conforme" && entry.note.length < 3);
  if (missing) {
    showToast("Un point non conforme dit ce qui ne va pas.", "warn");
    return;
  }
  try {
    const { control } = await postJson(`/api/workshop/${encodeURIComponent(number)}/quality-controls`, { controller: form.elements.controller.value.trim(), results });
    showToast(control.verdict === "conforme"
      ? `Contrôle n° ${control.number} conforme : le contrôle qualité du BC n° ${number} est terminé.`
      : `Contrôle n° ${control.number} non conforme : l'étape est bloquée, la livraison attend un nouveau contrôle.`, control.verdict === "conforme" ? undefined : "warn");
  } catch (error) {
    showToast(error.message, "warn");
  }
  await refreshOrders();
}

async function sendReserve(number, body) {
  try {
    await postJson(`/api/workshop/${encodeURIComponent(number)}/reserves`, body);
    showToast(`Réserve notée sur le BC n° ${number} : elle est confiée au SAV.`);
  } catch (error) {
    showToast(error.message, "warn");
  }
  await refreshOrders();
}

async function liftReserve(number, reserve, note) {
  try {
    await postJson(`/api/workshop/${encodeURIComponent(number)}/reserves/${encodeURIComponent(reserve)}/lift`, { note });
    showToast(`Réserve n° ${reserve} levée.`);
  } catch (error) {
    showToast(error.message, "warn");
  }
  await refreshOrders();
}

// What the client sees of the order, and the controls of the link: made,
// copied, switched off; photos published and removed. Thumbnails come through
// the client's own link, so they only show while it is active.
function clientAccess(order) {
  const thumbnail = (photo) => order.portal
    ? `<img src="/api/public${escapeHtml(order.portal.path)}/photos/${encodeURIComponent(photo.id)}" alt="${escapeHtml(photo.caption || "Photo publiée")}" loading="lazy">`
    : `<span class="client-photo-placeholder">${icon("image")}</span>`;
  const photos = order.photos.length > 0 ? ` · ${order.photos.length} photo${order.photos.length > 1 ? "s" : ""}` : "";
  return orderPanel(order, "client", `${icon("link")}<span>Suivi client</span>${order.portal ? `<span class="tag ok">lien actif</span>` : ""}<small>${order.portal ? "" : "aucun lien"}${escapeHtml(photos)}</small>`, `
    <div class="client-access">
      <div class="client-access-head">
        <p>${order.portal
          ? `Lien actif depuis le ${escapeHtml(formatIsoDay(order.portal.createdAt.slice(0, 10)))} : le client voit l'avancement, la livraison prévue, l'échéancier, les photos et ses documents, et peut y signer son bon de livraison ; jamais les notes.`
          : "Créez le lien, puis envoyez-le au client : il verra l'avancement, la livraison prévue, l'échéancier, les photos et ses documents, et pourra y signer son bon de livraison ; jamais les notes."}</p>
        <div class="client-access-actions">
          ${order.portal
            ? `<button type="button" class="secondary" data-portal-copy="${escapeHtml(order.portal.path)}">${icon("link")}Copier le lien</button>
               <button type="button" class="link-button" data-portal-close>Couper le lien</button>`
            : `<button type="button" class="secondary" data-portal-open>${icon("link")}Créer et copier le lien</button>`}
        </div>
      </div>
      ${(order.signatures ?? []).length > 0 ? `
        <ul class="order-journal">
          ${order.signatures.map((entry) => `<li>${icon("check-circle")} Bon de livraison n° ${escapeHtml(entry.number)} signé en ligne par <b>${escapeHtml(entry.name)}</b> le ${escapeHtml(formatIsoDay(entry.signedAt.slice(0, 10)))}${entry.reserves ? ` <span class="tag warning">avec réserves</span>` : ""} · <button type="button" class="link-button" data-signed-download="${escapeHtml(entry.id)}" data-signed-name="bon-de-livraison-${escapeHtml(entry.number)}-signe.pdf">Télécharger le bon signé</button></li>`).join("")}
        </ul>` : order.deliveryNotes.length > 0 ? `<p class="muted text-[12.5px]">Bon de livraison n° ${escapeHtml(order.deliveryNotes.join(", "))} : pas encore signé en ligne. Le client peut le signer depuis son lien de suivi.</p>` : ""}
      <ul class="client-photos">
        ${order.photos.map((photo) => `
          <li>
            ${thumbnail(photo)}
            <span>${escapeHtml(photo.caption || "Sans légende")}<small>${escapeHtml(formatIsoDay(photo.publishedAt.slice(0, 10)))}</small></span>
            <button type="button" class="icon-button" data-photo-remove="${escapeHtml(photo.id)}" aria-label="Retirer la photo ${escapeHtml(photo.caption)}" title="Retirer">${icon("x")}</button>
          </li>`).join("")}
        <li class="client-photo-add">
          <label>${icon("image")} Publier une photo<input type="file" accept="image/jpeg,image/png" data-photo-input class="visually-hidden"></label>
        </li>
      </ul>
    </div>
  `);
}

async function sendPortalChange(number, action) {
  try {
    const response = await fetch(`/api/workshop/${encodeURIComponent(number)}/portal`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(await authHeaders()) },
      body: JSON.stringify({ action })
    });
    const body = await response.json();
    if (!response.ok) {
      throw new Error(body.error ?? "La mise à jour du lien a échoué.");
    }
    if (action === "fermer") {
      showToast(`Lien du BC n° ${number} coupé.`);
    }
    return body.link ?? null;
  } catch (error) {
    showToast(error.message, "warn");
    return null;
  } finally {
    await refreshOrders();
  }
}

async function copyLink(url) {
  try {
    await navigator.clipboard.writeText(url);
    showToast("Lien de suivi copié : collez-le dans le message au client.");
  } catch {
    globalThis.prompt?.("Lien de suivi du client :", url);
  }
}

async function publishOrderPhoto(number, file) {
  const caption = globalThis.prompt?.("Légende pour le client (facultative), par exemple « Assemblage terminé » :", "");
  if (caption === null) {
    return;
  }
  try {
    const photo = await downscaleImage(file, 1600, 0.85);
    const response = await fetch(`/api/workshop/${encodeURIComponent(number)}/photos`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(await authHeaders()) },
      body: JSON.stringify({ photo, caption: caption ?? "" })
    });
    if (!response.ok) {
      throw new Error((await response.json()).error ?? "La photo n'a pas pu être publiée.");
    }
    showToast("Photo publiée sur le suivi client.");
  } catch (error) {
    showToast(error.message, "warn");
  }
  await refreshOrders();
}

async function removeOrderPhoto(number, id) {
  try {
    const response = await fetch(`/api/workshop/${encodeURIComponent(number)}/photos/${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: await authHeaders()
    });
    if (!response.ok && response.status !== 404) {
      throw new Error((await response.json()).error ?? "La photo n'a pas pu être retirée.");
    }
    showToast("Photo retirée du suivi client.");
  } catch (error) {
    showToast(error.message, "warn");
  }
  await refreshOrders();
}

// An amount that never splits across two lines.
function nonBreaking(value) {
  return String(value).replace(/ /g, " ");
}

// The paperwork of the sale, the amount aside: delivery notes, invoices, and
// what is left to invoice.
function orderDocuments(order) {
  const parts = [];
  if (order.deliveryNotes.length > 0) {
    parts.push(`BL n° ${order.deliveryNotes.join(", ")}`);
  }
  if (order.invoices.length > 0) {
    parts.push(`facture${order.invoices.length > 1 ? "s" : ""} n° ${order.invoices.join(", ")}`);
  }
  if ((order.creditNotes ?? []).length > 0) {
    parts.push(`avoir${order.creditNotes.length > 1 ? "s" : ""} n° ${order.creditNotes.join(", ")}`);
  }
  if ((order.received ?? 0) > 0) {
    parts.push(order.remainingToPay > 0 ? `reçu ${nonBreaking(formatDh(order.received))}, reste à payer ${nonBreaking(formatDh(order.remainingToPay))}` : "payée en totalité");
  }
  if (order.quoteNumber && order.remaining !== null) {
    // Non-breaking spaces, so an amount never splits across two lines.
    parts.push(order.remaining > 0 ? `reste à facturer ${formatDh(order.remaining).replace(/ /g, " ")}` : "facturée en totalité");
  }
  return parts.join(" · ");
}

async function sendOrderChange(number, step, body, afterWaiver = false) {
  try {
    const response = await fetch(`/api/workshop/${encodeURIComponent(number)}/steps/${encodeURIComponent(step)}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", ...(await authHeaders()) },
      body: JSON.stringify(body)
    });
    if (!response.ok) {
      const refusal = await response.json();
      // No deposit received: the direction may let this one order start.
      if (refusal.details?.code === "WORKSHOP_DEPOSIT_MISSING" && !afterWaiver) {
        const reason = globalThis.prompt?.(`${refusal.error}

Direction : pour lancer quand même cette commande, écrivez pourquoi.`) ?? "";
        if (reason.trim().length >= 3) {
          await postJson(`/api/workshop/${encodeURIComponent(number)}/deposit-waiver`, { reason: reason.trim() });
          return sendOrderChange(number, step, body, true);
        }
      }
      throw new Error(refusal.error ?? "La mise à jour a échoué.");
    }
    showToast(`BC n° ${number} mis à jour.`);
  } catch (error) {
    showToast(error.message, "warn");
  }
  await refreshOrders();
}

// What the cross-checks between the trades found. Computed from the data,
// never written by the model.
function alertsCard(alerts) {
  if (alerts.length === 0) {
    return `<article class="alerts-card ok"><header>${icon("check-circle")}<strong>Aucune incohérence entre les métiers</strong></header></article>`;
  }
  return `
    <article class="alerts-card">
      <header>${icon("alert")}<strong>${escapeHtml(String(alerts.length))} incohérence(s) détectée(s) entre les métiers</strong></header>
      <ul>
        ${alerts.map((alert) => `
          <li class="${alert.severity === "high" ? "high" : ""}">
            <p>${escapeHtml(alert.fact)}</p>
            <div class="alert-meta">
              ${alert.agents.map((agent) => avatar(agent)).join("")}
              <span>${escapeHtml(alert.action)}</span>
            </div>
          </li>
        `).join("")}
      </ul>
    </article>
  `;
}

const MESSAGE_KIND_LABELS = Object.freeze({
  relance_devis: "Relance devis",
  relance_paiement: "Relance paiement",
  retard: "Retard",
  commande_fournisseur: "Commande fournisseur",
  sav: "SAV",
  tache_equipe: "Tâche pour l'équipe",
  autre: "Message"
});

// A message an agent drafted. Nothing leaves without a click: with the
// company's WhatsApp Business number connected, the message goes from it as
// written in the card; otherwise the button opens WhatsApp with the number and
// the text filled in, and the person presses Send there. Both stay editable.
function messageCard(draft) {
  if (draft.channel === "email") {
    return emailDraftCard(draft);
  }
  const viaApi = whatsAppView.configured;
  return `
    <article class="msg-card" data-recipient="${escapeHtml(draft.recipient)}" data-kind="${escapeHtml(draft.kind)}"${draft.number ? ` data-draft-number="${draft.number}"` : ""}>
      <header>
        ${avatar(draft.agent)}
        <div>
          <strong>${escapeHtml(draft.recipient)}</strong>
          <span>${escapeHtml(MESSAGE_KIND_LABELS[draft.kind] ?? "Message")} · préparé par ${escapeHtml(formatAgent(draft.agent))}${draft.number ? ` · n° ${draft.number} dans Validations` : ""}</span>
        </div>
        <span class="tag ${draft.phone ? "ok" : "warning"} msg-status">${draft.phone ? "Prêt" : "Numéro à compléter"}</span>
      </header>
      <label class="msg-field">Numéro WhatsApp
        <input class="msg-phone" value="${escapeHtml(draft.phone ? `+${draft.phone}` : "")}" placeholder="06 12 34 56 78">
      </label>
      <textarea class="msg-text" rows="${Math.min(10, Math.max(3, draft.message.split("\n").length + 1))}">${escapeHtml(draft.message)}</textarea>
      ${emailView.configured ? `<details class="mail-send">
        <summary>${icon("send")}Envoyer plutôt par e-mail</summary>
        <form data-email-form data-recipient="${escapeHtml(draft.recipient)}" data-kind="${escapeHtml(draft.kind)}">
          <label>Adresse e-mail<input name="to" type="email" required placeholder="client@exemple.ma"></label>
          <label>Objet<input name="subject" required maxlength="200" value="${escapeHtml(`${MESSAGE_KIND_LABELS[draft.kind] ?? "Message"} — ${companyName()}`)}"></label>
          <button type="submit" class="secondary">${icon("send")}Envoyer l'e-mail</button>
          <span class="muted">Le texte ci-dessus part tel que vous l'avez relu, depuis ${escapeHtml(emailView.from ?? "l'adresse de l'entreprise")}.</span>
        </form>
      </details>` : ""}
      <div class="doc-actions">
        ${viaApi
          ? `<button type="button" class="whatsapp-button" data-whatsapp-api>${icon("send")}Envoyer depuis le numéro H-KIDS</button>
             ${draft.number ? "" : '<button type="button" class="link-button" data-whatsapp>Ouvrir dans WhatsApp</button>'}
             <span class="muted">Part tout de suite, tel que vous l'avez relu.</span>`
          : `<button type="button" class="whatsapp-button" data-whatsapp>${icon("send")}Envoyer via WhatsApp</button>
             <span class="muted">S'ouvre dans WhatsApp : vous relisez, puis vous appuyez sur Envoyer.</span>`}
      </div>
    </article>
  `;
}

// An e-mail an agent prepared: it waits in « Validations », where it is read,
// changed and sent with its PDFs; here, what it will say and to whom.
function emailDraftCard(draft) {
  const documents = (draft.documents ?? []).map((entry) => `${DOCUMENT_LABELS[entry.type] ?? entry.type} n° ${entry.number}`);
  return `
    <article class="msg-card" data-recipient="${escapeHtml(draft.recipient)}" data-kind="${escapeHtml(draft.kind)}"${draft.number ? ` data-draft-number="${draft.number}"` : ""}>
      <header>
        ${avatar(draft.agent)}
        <div>
          <strong>${escapeHtml(draft.recipient)}</strong>
          <span>E-mail · ${escapeHtml(MESSAGE_KIND_LABELS[draft.kind] ?? "Message")} · préparé par ${escapeHtml(formatAgent(draft.agent))}${draft.number ? ` · n° ${draft.number} dans Validations` : ""}</span>
        </div>
        <span class="tag ${draft.email ? "ok" : "warning"} msg-status">${draft.email ? "À valider" : "Adresse à compléter"}</span>
      </header>
      <p class="muted text-[13px]">${escapeHtml(draft.email ?? "adresse à compléter")} · Objet : ${escapeHtml(draft.subject ?? "")}${documents.length ? ` · PDF joints : ${escapeHtml(documents.join(", "))}` : ""}</p>
      <blockquote class="draft-text">${escapeHtml(draft.message)}</blockquote>
      <p class="muted text-[13px]">Il attend dans « Validations » : relisez-le, modifiez-le si besoin, puis validez-le là pour qu'il parte.</p>
    </article>
  `;
}

// Same rule as the server: a Moroccan 06/07/05 number gets its 212 prefix.
function whatsAppNumber(value) {
  const digits = String(value ?? "").replace(/[^\d+]/g, "").replace(/^\+/, "").replace(/^00/, "");
  if (/^0[5-7]\d{8}$/.test(digits)) {
    return `212${digits.slice(1)}`;
  }
  return /^[1-9]\d{7,14}$/.test(digits) ? digits : null;
}

async function openWhatsApp(button) {
  const card = button.closest(".msg-card");
  const number = whatsAppNumber(card.querySelector(".msg-phone").value);
  const status = card.querySelector(".msg-status");
  if (!number) {
    status.className = "tag warning msg-status";
    status.textContent = "Numéro à compléter";
    card.querySelector(".msg-phone").focus();
    return;
  }
  const text = card.querySelector(".msg-text").value;
  // Kept in the validation centre: validated there, rights read again, then
  // opened with the text as validated.
  if (card.dataset.draftNumber) {
    const sent = await sendKeptDraft(card, { message: text, phone: card.querySelector(".msg-phone").value });
    if (sent?.link) {
      globalThis.open?.(sent.link, "_blank", "noopener");
      status.className = "tag ok msg-status";
      status.textContent = "Ouvert dans WhatsApp";
    }
    return;
  }
  globalThis.open?.(`https://wa.me/${number}?text=${encodeURIComponent(text)}`, "_blank", "noopener");
  status.className = "tag ok msg-status";
  status.textContent = "Ouvert dans WhatsApp";
}

// A chat card's message kept in the validation centre (its number there).
async function sendKeptDraft(card, { message, phone }) {
  const status = card.querySelector(".msg-status");
  try {
    const sent = await companyRequest("POST", `/api/whatsapp/drafts/${card.dataset.draftNumber}/send`, { message, phone });
    refreshDrafts();
    return sent;
  } catch (error) {
    status.className = "tag warning msg-status";
    status.textContent = "Non envoyé";
    showToast(error.message, "warn");
    return null;
  }
}

async function sendDraftFromNumber(button) {
  const card = button.closest(".msg-card");
  const number = whatsAppNumber(card.querySelector(".msg-phone").value);
  const status = card.querySelector(".msg-status");
  if (!number) {
    status.className = "tag warning msg-status";
    status.textContent = "Numéro à compléter";
    card.querySelector(".msg-phone").focus();
    return;
  }
  button.disabled = true;
  if (card.dataset.draftNumber) {
    const kept = await sendKeptDraft(card, { message: card.querySelector(".msg-text").value, phone: card.querySelector(".msg-phone").value });
    if (kept) {
      status.className = kept.waiting ? "tag warning msg-status" : "tag ok msg-status";
      status.textContent = kept.waiting ? "En attente de sa réponse" : "Envoyé";
    } else {
      button.disabled = false;
    }
    return;
  }
  const sent = await sendWhatsApp({ to: number, message: card.querySelector(".msg-text").value, recipient: card.dataset.recipient ?? "", kind: card.dataset.kind ?? "autre" });
  if (sent.ok) {
    status.className = sent.waiting ? "tag warning msg-status" : "tag ok msg-status";
    status.textContent = sent.waiting ? "En attente de sa réponse" : "Envoyé";
    return;
  }
  button.disabled = false;
  status.className = "tag warning msg-status";
  status.textContent = sent.code === "WHATSAPP_WINDOW_CLOSED" ? "Hors délai de 24 h : ouvrez WhatsApp" : "Non envoyé";
}

// Which agents worked on the answer, what they read, and what each one said.
function teamStrip(runs) {
  return `
    <div class="team-strip">
      ${runs.map((run) => `
        <details class="team-run">
          <summary>
            ${avatar(run.agent)}
            <span><strong>${escapeHtml(formatAgent(run.agent))}</strong><small>${escapeHtml(run.tools.length > 0 ? `a lu : ${run.tools.join(", ")}` : "a répondu")}</small></span>
          </summary>
          <div class="team-answer answer-text">${formatAgentText(run.answer)}</div>
        </details>
      `).join("")}
    </div>
  `;
}

// The model writes Markdown: **bold**, titles, lists and tables (the direction asks
// for « un tableau des devis du mois »). Everything is escaped first, then only
// these few forms become HTML; anything else stays text.
function formatAgentText(reply) {
  const inline = (text) => escapeHtml(text).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  const cells = (line) => line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cell.trim());
  const isRow = (line) => /^\s*\|.*\|\s*$/.test(line ?? "");
  const isRule = (line) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line ?? "");
  // A figure (« 3 200,00 DH », « 60 % », « -12 ») is right-aligned, to compare.
  const numeric = (cell) => /^[-+]?[\d\s.,]+(\s?(DH|MAD|%|€))?$/i.test(cell.replace(/\*\*/g, "")) && /\d/.test(cell);
  const lines = String(reply ?? "").replace(/\r\n?/g, "\n").split("\n");
  const blocks = [];
  let text = [];
  const flush = () => {
    if (text.length > 0) {
      blocks.push(`<p>${text.map(inline).join("<br>")}</p>`);
      text = [];
    }
  };
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (isRow(line) && isRule(lines[index + 1])) {
      flush();
      const head = cells(line);
      const rows = [];
      index += 2;
      while (index < lines.length && isRow(lines[index])) {
        rows.push(cells(lines[index]));
        index += 1;
      }
      index -= 1;
      const cell = (tag, value) => `<${tag}${numeric(value) ? ` class="num"` : ""}>${inline(value)}</${tag}>`;
      blocks.push(`<div class="answer-table"><table><thead><tr>${head.map((value) => cell("th", value)).join("")}</tr></thead><tbody>${rows.map((row) => `<tr>${head.map((_, column) => cell("td", row[column] ?? "")).join("")}</tr>`).join("")}</tbody></table></div>`);
      continue;
    }
    const title = /^\s*#{1,4}\s+(.+)$/.exec(line);
    if (title) {
      flush();
      blocks.push(`<h4>${inline(title[1].replace(/\*\*/g, ""))}</h4>`);
      continue;
    }
    const item = /^\s*(?:[-*•]|(\d+)[.)])\s+(.+)$/.exec(line);
    if (item) {
      flush();
      const ordered = Boolean(item[1]);
      const entries = [];
      while (index < lines.length) {
        const next = /^\s*(?:[-*•]|(\d+)[.)])\s+(.+)$/.exec(lines[index]);
        if (!next || Boolean(next[1]) !== ordered) {
          break;
        }
        entries.push(`<li>${inline(next[2])}</li>`);
        index += 1;
      }
      index -= 1;
      blocks.push(ordered ? `<ol>${entries.join("")}</ol>` : `<ul>${entries.join("")}</ul>`);
      continue;
    }
    if (line.trim() === "" || /^\s*-{3,}\s*$/.test(line)) {
      flush();
      continue;
    }
    text.push(line);
  }
  flush();
  return blocks.join("");
}

// A line's designation as printed: « Option : … » for a line offered beside
// the price; its quantity with its unit when it states one (m², ml…).
function lineDesignation(item) {
  const given = String(item.designation ?? "");
  return item.option === true && !/^option\b/i.test(given.trim()) ? `Option : ${given}` : given;
}
function lineQuantity(item) {
  const unit = String(item.unit ?? "").trim();
  return `${item.quantity}${unit && unit !== "U" ? ` ${unit}` : ""}`;
}

// The lines grouped by lot, as the PDF prints them: the lot's title, its
// lines, its sub-total. A document without lots is its lines.
function documentLineRows(items, columns, lineRow) {
  const rows = [];
  let run = null;
  const close = () => {
    if (run?.lot) {
      const allOptions = run.options === run.lines;
      rows.push(`<tr class="doc-subtotal"><td colspan="${columns - 1}">Sous-total ${escapeHtml(run.lot)}${allOptions ? " (en option, hors total)" : ""}</td><td>${escapeHtml(formatDh(allOptions ? run.optionsHt : run.ht))}</td></tr>`);
    }
  };
  for (const item of items) {
    const lot = String(item.lot ?? "").trim();
    if (!run || run.lot !== lot) {
      close();
      run = { lot, ht: 0, optionsHt: 0, lines: 0, options: 0 };
      if (lot) {
        rows.push(`<tr class="doc-lot"><td colspan="${columns}">${escapeHtml(lot)}</td></tr>`);
      }
    }
    const amount = Number(item.netAmountHt ?? item.amountHt) || 0;
    run.lines += 1;
    if (item.option === true) {
      run.options += 1;
      run.optionsHt = Math.round((run.optionsHt + amount) * 100) / 100;
    } else {
      run.ht = Math.round((run.ht + amount) * 100) / 100;
    }
    rows.push(lineRow(item));
  }
  close();
  return rows.join("");
}

// A quote with options: its price without them, what they come to, with them.
function optionTotals(totals, tag = "li") {
  if (totals?.optionsHt === undefined) {
    return "";
  }
  return tag === "li"
    ? `<li><span>Options HT</span><strong>${escapeHtml(formatDh(totals.optionsHt))}</strong></li><li class="grand"><span>Total TTC avec option</span><strong>${escapeHtml(formatDh(totals.totalTtcWithOptions))}</strong></li>`
    : `<li><strong>Options HT</strong><span>${escapeHtml(formatDh(totals.optionsHt))}</span></li><li><strong>Total TTC avec option</strong><span>${escapeHtml(formatDh(totals.totalTtcWithOptions))}</span></li>`;
}

function documentCard(entry, index) {
  const preview = entry.preview.document;
  const instalments = preview.payment?.instalments ?? [];
  // A receipt carries no tax; a credit note and a receipt say how the money moves.
  const receipt = preview.documentType === "payment_receipt";
  const settlement = receipt ? `Payé par : ${preview.payment?.method ?? ""}`
    : preview.documentType === "credit_note" ? `Règlement : ${preview.payment?.method ?? ""}` : "";
  const references = [preview.invoiceReference ? `facture n° ${preview.invoiceReference}` : "", preview.quoteReference ? `devis n° ${preview.quoteReference}` : ""].filter(Boolean);
  return `
    <article class="doc-card">
      <header>
        <span class="doc-icon">${icon("file")}</span>
        <div>
          <strong>${escapeHtml(DOCUMENT_LABELS[preview.documentType] ?? preview.documentType)} n° ${escapeHtml(preview.documentNumber)}</strong>
          <span>${escapeHtml(preview.client.name)} · ${escapeHtml(preview.client.address)} · ${escapeHtml(preview.date)}${entry.preparedBy ? ` · préparé par ${escapeHtml(formatAgent(entry.preparedBy))}` : ""}</span>
        </div>
        <span class="tag warning doc-status">À valider</span>
      </header>
      ${(receipt || preview.documentType === "credit_note") && references.length > 0 ? `<p class="muted">Sur ${escapeHtml(references.join(" · "))}</p>` : ""}
      ${entry.replaces ? `<p class="doc-replaces">${icon("refresh")}<span>Correction du n° ${escapeHtml(preview.documentNumber)} : l'ancienne version sera archivée quand vous validerez.</span></p>` : ""}
      ${(entry.preview.notices ?? []).map((notice) => `<p class="doc-replaces">${icon("route")}<span>${escapeHtml(notice)}</span></p>`).join("")}
      ${receipt ? `
      <table class="document-table">
        <thead><tr><th>Désignation</th><th>Montant</th></tr></thead>
        <tbody>${preview.items.map((item) => `<tr><td>${escapeHtml(item.designation)}</td><td>${escapeHtml(formatDh(item.amountHt))}</td></tr>`).join("")}</tbody>
      </table>
      <ul class="doc-totals">
        <li class="grand"><span>Montant reçu</span><strong>${escapeHtml(formatDh(preview.totals.totalTtc))}</strong></li>
      </ul>` : `
      <table class="document-table">
        <thead><tr><th>Désignation</th><th>Qté</th><th>Montant HT</th></tr></thead>
        <tbody>${documentLineRows(preview.items, 3, (item) => `<tr${item.option ? ' class="doc-option"' : ""}><td>${escapeHtml(lineDesignation(item))}</td><td>${escapeHtml(lineQuantity(item))}</td><td>${escapeHtml(formatDh(item.netAmountHt ?? item.amountHt))}</td></tr>`)}</tbody>
      </table>
      <ul class="doc-totals">
        <li><span>Total HT</span><strong>${escapeHtml(formatDh(preview.totals.totalHt))}</strong></li>
        <li><span>TVA ${escapeHtml(String(Math.round(Number(preview.tvaRate ?? 0.2) * 10_000) / 100).replace(".", ","))} %</span><strong>${escapeHtml(formatDh(preview.totals.tva))}</strong></li>
        <li class="grand"><span>${preview.documentType === "credit_note" ? "Total de l'avoir TTC" : preview.totals.optionsHt !== undefined ? "Total TTC sans option" : "Total TTC"}</span><strong>${escapeHtml(formatDh(preview.totals.totalTtc))}</strong></li>
        ${optionTotals(preview.totals)}
      </ul>`}
      ${settlement ? `<p class="muted">${escapeHtml(settlement)}</p>` : ""}
      ${instalments.length > 0
        ? `<p class="muted">${instalments.map((part) => `${escapeHtml(String(part.percent))} % ${escapeHtml(part.due)} : ${escapeHtml(formatDh(part.amount))}`).join(" · ")}</p>`
        : preview.payment?.terms ? `<p class="muted">${escapeHtml(preview.payment.terms)}</p>` : ""}
      <div class="doc-actions">
        <button type="button" class="primary" data-validate="${index}">${icon("check")}Valider et générer</button>
        <span class="muted">Pour corriger, dites-le simplement au Gérant.</span>
      </div>
      <div class="doc-files"></div>
    </article>
  `;
}

// Generation is the same confirmed step as in the documents panel: the preview
// token the agent obtained, and her explicit confirmation.
async function validateAgentDocument(entry, button) {
  const card = button.closest(".doc-card");
  const files = card.querySelector(".doc-files");
  const status = card.querySelector(".doc-status");
  button.disabled = true;
  button.textContent = "Génération…";
  try {
    const payload = await postJson("/api/documents/generate", {
      ...entry.input,
      previewToken: entry.preview.previewToken,
      userConfirmation: true,
      replaceExisting: entry.replaces === true
    });
    // Past the person's discount limit, the direction decides first.
    if (payload.status === "pending_approval") {
      status.className = "tag warning doc-status";
      status.textContent = "En attente d'accord";
      button.remove();
      files.innerHTML = `<p class="muted">${escapeHtml(payload.message)}</p>`;
      showToast(payload.message, "warn");
      return;
    }
    status.className = "tag ok doc-status";
    status.textContent = "Généré";
    button.remove();
    files.innerHTML = ["pdf", "docx"].map((format) => `
      <button type="button" class="secondary" data-download-url="${escapeHtml(payload.files[format].downloadUrl)}" data-download-name="${escapeHtml(payload.files[format].name)}">${icon("file")}${format === "pdf" ? "Télécharger le PDF" : "Télécharger le Word"}</button>
    `).join("");
    files.querySelectorAll("[data-download-url]").forEach((link) => {
      link.addEventListener("click", () => downloadGeneratedDocument(link.dataset.downloadUrl, link.dataset.downloadName).catch((error) => showToast(error.message, "warn")));
    });
    showToast(`${DOCUMENT_LABELS[entry.input.documentType] ?? "Document"} n° ${entry.input.documentNumber} généré.`);
  } catch (error) {
    button.disabled = false;
    button.textContent = "Valider et générer";
    files.innerHTML = `<p class="muted">${escapeHtml(error.message)}</p>`;
  }
}

async function submitDirectorRequest(message) {
  const cleanMessage = message.trim();
  if (!cleanMessage) {
    renderError("La demande ne peut pas etre vide.");
    return;
  }

  setLoading(true);
  try {
    const response = await postJson("/api/director/requests", { message: cleanMessage });
    state.current = { ...response, receivedAt: Date.now() };
    state.history = [state.current, ...state.history.filter((entry) => entry.requestId !== response.requestId)].slice(0, 8);
    renderCurrent(state.current);
    showToast(response.status === "requires_approval" ? "Action préparée : votre validation est requise." : "Synthèse prête.", response.status === "requires_approval" ? "warn" : "ok");
    await refreshApprovals();
  } catch (error) {
    renderError(error.message);
  } finally {
    setLoading(false);
  }
}

const PUBLICATION_DECISION_LABELS = {
  approved: "Publication approuvée",
  rejected: "Publication refusée",
  scheduled: "Publication approuvée : elle partira à l'heure prévue",
  published: "Publication approuvée et publiée",
  failed: "Publication approuvée, mais Meta l'a refusée"
};

// What an approval asks, in words, for the ones the agents raise.
const APPROVAL_ACTION_LABELS = {
  publish_social_publication: "Publication Instagram / Facebook",
  reply_social_message: "Réponse Instagram / Facebook"
};

const SOCIAL_REPLY_LABELS = {
  envoyee: "Réponse envoyée",
  refusee: "Réponse refusée : rien n'est parti",
  echec: "Réponse non envoyée"
};

async function refreshApprovals() {
  refreshDrafts();
  refreshHeldCenter();
  try {
    const response = await fetch("/api/approvals", { headers: await authHeaders() });
    if (!response.ok) {
      throw new Error("Impossible de recuperer les approvals.");
    }
    const payload = await response.json();
    state.approvals = payload.approvals ?? [];
    renderApprovals();
  } catch (error) {
    approvalList.innerHTML = card("Erreur approvals", escapeHtml(error.message), "warning");
  }
}

async function decideApproval(id, decision) {
  const statusTarget = approvalList.querySelector(`[data-approval-id="${id}"] .approval-status`);
  try {
    const response = await postJson(`/api/approvals/${id}/${decision}`, {});
    statusTarget.textContent = decisionResultLabel(response, decision);
    showToast(decision === "approve" ? "Décision enregistrée." : "Refus enregistré : rien n'a été exécuté.", decision === "approve" ? "ok" : "warn");
    await refreshApprovals();
  } catch (error) {
    statusTarget.textContent = error.message;
  }
}

// A publication approval executes nothing: the decision is carried to the
// publication, and the answer says what became of it. Every other approval runs
// a tool and keeps the wording it had.
function decisionResultLabel(response, decision) {
  if (response.publication) {
    return PUBLICATION_DECISION_LABELS[response.publication.status]
      ?? `Publication: ${response.publication.status}`;
  }
  if (response.socialReply) {
    const reply = response.socialReply.reply;
    const label = SOCIAL_REPLY_LABELS[reply?.status] ?? "Réponse : décision enregistrée";
    return reply?.status === "echec" && reply.error ? `${label} : ${reply.error}` : label;
  }

  return decision === "approve"
    ? `Action executee: ${response.execution?.status ?? "completed"}`
    : "Action rejetee.";
}

// What the person reads when the cockpit could not be reached, instead of the
// browser's own « Failed to fetch ».
const CONNECTION_LOST = "La connexion au cockpit a été coupée avant la réponse (mise à jour du cockpit ou réseau). Votre message est resté dans la zone de saisie : renvoyez-le dans un instant.";
const COCKPIT_UNAVAILABLE = "Le cockpit ne répond pas pour le moment (mise à jour en cours ?). Votre message est resté dans la zone de saisie : renvoyez-le dans un instant.";

async function postJson(url, body) {
  let response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...(await authHeaders()) },
      body: JSON.stringify(body)
    });
  } catch {
    throw new Error(CONNECTION_LOST);
  }
  // A proxy's error page is not JSON: it says the cockpit was unreachable.
  const payload = await response.json().catch(() => null);
  if (payload === null) {
    throw new Error(response.ok ? CONNECTION_LOST : COCKPIT_UNAVAILABLE);
  }
  if (!response.ok) {
    const error = new Error(payload.error ?? "La requete a echoue.");
    error.details = payload.details ?? null;
    throw error;
  }
  return payload;
}

function renderCurrent(response) {
  // The report section stays out of the way until there is a report to show.
  briefingReport.hidden = false;
  apiStatus.textContent = formatStatus(response.status);
  apiStatus.style.color = response.status === "requires_approval" ? "#e0763f" : "";
  uiState.textContent = response.status === "partial"
    ? "Réponse partielle : certains agents n'ont pas pu répondre."
    : response.status === "requires_approval"
      ? "Validation en attente : aucune action sensible n'a été exécutée."
      : `Réponse reçue${response.receivedAt ? ` ${formatRelativeTime(response.receivedAt)}` : ""}.`;
  renderSummary(response);
  renderPlan(response);
  renderAgents(response);
  renderAgentRoster((response.results ?? []).map((result) => result.agent));
  renderHistory();
}

function renderSummary(response) {
  summarySubtitle.textContent = response.message;
  const minimumSections = response.summary?.minimumSections ?? {};
  const domainSources = response.summary?.domainSources ?? [];

  summaryContent.className = "";
  summaryContent.innerHTML = `
    <p class="summary-headline">${escapeHtml(response.summary?.headline ?? "Synthese indisponible.")}</p>
    ${renderFigures(response.summary?.aggregates)}
    ${renderPriorities(response.summary?.urgent)}
    <div class="section-title"><h3>Le point en dix rubriques</h3></div>
    ${renderDirectorSections(minimumSections)}
    ${renderProvenance(domainSources)}
  `;
}

// What deserves attention first: the urgent signals, at most five, each with
// the agent that raised it and whether a decision is waiting on it.
function renderPriorities(urgent) {
  const entries = Array.isArray(urgent) ? urgent.slice(0, 5) : [];
  if (entries.length === 0) {
    return "";
  }
  return `
    <div class="section-title"><h3>À traiter en priorité</h3><span class="tag danger">${escapeHtml(String(urgent.length))} urgent(s)</span></div>
    <ul class="priority-list">
      ${entries.map((entry) => `
        <li>
          ${avatar(entry.agent)}
          <div class="priority-text">
            <strong>${escapeHtml(entry.label ?? describeSectionEntry(entry))}</strong>
            <span>${escapeHtml(formatAgent(entry.agent))}</span>
          </div>
          ${entry.item?.requiresDecision ? '<span class="tag warning">Décision</span>' : '<span class="tag danger">Urgent</span>'}
        </li>
      `).join("")}
    </ul>
  `;
}

function renderPlan(response) {
  const results = response.results ?? [];
  planList.innerHTML = results.map((result) => {
    const done = result.status === "completed";
    return `
      <li>
        ${avatar(result.agent)}
        <div class="step-text">
          <strong>${escapeHtml(formatAgent(result.agent))}</strong>
          <span>${escapeHtml(result.tool ?? "aucun outil")}</span>
        </div>
        <span class="step-status ${done ? "done" : "wait"}" title="${escapeHtml(result.status)}">${icon(done ? "check" : "clock")}</span>
      </li>
    `;
  }).join("");
}

function renderAgents(response) {
  const results = response.results ?? [];
  if (results.length === 0) {
    agentResults.innerHTML = '<p class="empty">Aucun agent sollicité.</p>';
    return;
  }
  agentResults.innerHTML = results.map((result) => {
    const items = Array.isArray(result.result?.items) ? result.result.items : [];
    const itemList = items.slice(0, 4).map((item) => `
      <li>${escapeHtml(describeItem(item))}</li>
    `).join("");
    const statusClass = result.status === "completed" ? "ok" : "warning";
    return `
      <article class="agent-card">
        <header>
          <div>
            ${avatar(result.agent)}
            <div>
              <h3>${escapeHtml(formatAgent(result.agent))}</h3>
              <p class="muted">${escapeHtml(result.tool ?? "Action préparée")}</p>
            </div>
          </div>
          <span class="tag ${statusClass}">${escapeHtml(result.status)}</span>
        </header>
        ${renderResultProvenance(result)}
        ${items.length > 0 ? `<ul>${itemList}</ul>` : '<p class="muted">Aucun résultat pour le moment.</p>'}
      </article>
    `;
  }).join("");
}

// --- The validation centre's messages (/api/whatsapp/drafts) ---------------
// Each message an agent prepared, with what the cahier des charges asks to see
// before deciding: recipient, exact text, objective, agent, attachments,
// consequence, priority. Several can be validated at once.
const draftCenter = document.querySelector("#draft-center");
const draftList = document.querySelector("#draft-list");
const draftGroup = document.querySelector("#draft-group");
const draftDone = document.querySelector("#draft-done");
const draftView = { waiting: [], settled: [], configured: false, emailConfigured: false, loaded: false, selected: new Set(), editing: null, later: null };
const DRAFT_DONE_LABELS = Object.freeze({ envoye: "envoyé", ouvert: "ouvert dans WhatsApp", ouvert_email: "ouvert dans la messagerie", refuse: "refusé", envoi_en_cours: "envoi en cours" });

async function refreshDrafts() {
  try {
    const response = await fetch("/api/whatsapp/drafts", { headers: await authHeaders() });
    if (!response.ok) {
      return;
    }
    const payload = await response.json();
    Object.assign(draftView, { waiting: payload.waiting ?? [], settled: payload.settled ?? [], configured: payload.configured === true, emailConfigured: payload.emailConfigured === true, loaded: true });
    const open = new Set(draftView.waiting.map((draft) => draft.number));
    draftView.selected = new Set([...draftView.selected].filter((number) => open.has(number)));
  } catch {
    return;
  }
  renderDrafts();
  renderApprovals();
}

function renderDrafts() {
  if (!draftCenter || !draftList) {
    return;
  }
  draftCenter.hidden = !draftView.loaded || (draftView.waiting.length === 0 && draftView.settled.length === 0);
  draftList.innerHTML = draftView.waiting.length > 0
    ? draftView.waiting.map((draft) => draftCard(draft)).join("")
    : '<p class="muted text-[13px]">Aucun message n\'attend votre décision.</p>';
  const chosen = draftView.waiting.filter((draft) => draftView.selected.has(draft.number));
  draftGroup.hidden = chosen.length === 0;
  draftGroup.innerHTML = chosen.length === 0 ? "" : `
    <p class="min-w-0 flex-1"><strong>${chosen.length} message${chosen.length > 1 ? "s" : ""} choisi${chosen.length > 1 ? "s" : ""}</strong> : ${chosen.map((draft) => `n° ${draft.number} ${escapeHtml(draft.recipient)}`).join(", ")}</p>
    <button type="button" data-draft-group>${icon("check")}Valider la sélection</button>`;
  draftDone.hidden = draftView.settled.length === 0;
  draftDone.querySelector("ul").innerHTML = draftView.settled.slice(0, 15).map((draft) => `
    <li><strong>n° ${draft.number} · ${escapeHtml(draft.recipient)}</strong> : ${escapeHtml(DRAFT_DONE_LABELS[draft.status] ?? draft.status)}${draft.settledAt ? ` ${escapeHtml(formatStamp(draft.settledAt))}` : ""}${draft.settledBy ? ` par ${escapeHtml(draft.settledBy)}` : ""}${draft.reason ? ` (${escapeHtml(draft.reason)})` : ""}</li>`).join("");
}

// « +212 6 00 00 00 10 » for a Moroccan number, « +33… » as it is otherwise.
function spacedPhone(digits) {
  const moroccan = /^212(\d)(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(String(digits ?? ""));
  return moroccan ? `+212 ${moroccan.slice(1).join(" ")}` : `+${digits}`;
}

// Where a message goes: a WhatsApp number, or an e-mail address.
function draftReachable(draft) {
  return draft.channel === "email" ? Boolean(draft.email) && draftView.emailConfigured : Boolean(draft.phone) && draftView.configured;
}

function draftCard(draft) {
  const later = draft.status === "reporte";
  const isEmail = draft.channel === "email";
  const phone = isEmail ? draft.email || "adresse à compléter" : draft.phone ? spacedPhone(draft.phone) : "numéro à compléter";
  const documents = (draft.documents ?? []).map((entry) => `${DOCUMENT_LABELS[entry.type] ?? entry.type} n° ${entry.number} (PDF)`);
  const consequence = isEmail
    ? !draft.email
      ? "Rien ne peut partir sans adresse : modifiez l'e-mail pour l'ajouter."
      : draftView.emailConfigured
        ? `Part par e-mail vers ${draft.email}, depuis l'adresse de l'entreprise${documents.length ? `, avec ${documents.length} PDF joint${documents.length > 1 ? "s" : ""}` : ""}.`
        : "L'e-mail de l'entreprise n'est pas configuré : il ne peut pas partir d'ici."
    : !draft.phone
    ? "Rien ne peut partir sans numéro : modifiez le message pour l'ajouter."
    : draftView.configured
      ? `Part sur WhatsApp vers ${phone}, depuis le numéro de l'entreprise. Si la personne n'a pas écrit depuis 24 h, elle est d'abord invitée à répondre, et le message part à sa réponse.`
      : `WhatsApp s'ouvre sur votre appareil vers ${phone}, le texte déjà écrit : vous appuyez sur Envoyer.`;
  const editing = draftView.editing === draft.number;
  return `
    <article class="approval-card draft-card${draft.priority === "haute" ? " is-high" : ""}${later ? " is-later" : ""}" data-draft="${draft.number}">
      <header>
        <label class="draft-pick" title="Choisir pour une validation groupée"><input type="checkbox" data-draft-pick="${draft.number}" ${draftView.selected.has(draft.number) ? "checked" : ""} ${later || !draftReachable(draft) ? "disabled" : ""}><span class="visually-hidden">Choisir le message n° ${draft.number}</span></label>
        <div class="min-w-0 flex-1">
          <h3>${escapeHtml(draft.recipient)} <small class="muted">n° ${draft.number}</small>${isEmail ? ' <span class="tag">E-mail</span>' : ""}</h3>
          <p>${escapeHtml(MESSAGE_KIND_LABELS[draft.kind] ?? "Message")} · ${draft.origin === "whatsapp" ? "demandé sur WhatsApp" : draft.origin === "regle" ? "préparé par une règle de relance" : "demandé dans le cockpit"} · ${escapeHtml(formatStamp(draft.createdAt))}</p>
        </div>
        <span class="tag ${draft.priority === "haute" ? "danger" : "warning"}">Priorité ${draft.priority === "haute" ? "haute" : "normale"}</span>
      </header>
      <div class="approval-meta">${avatar(draft.agent)}<span>Préparé par ${escapeHtml(formatAgent(draft.agent))}</span>${later ? `<span class="tag">Reporté : ${escapeHtml(formatStamp(draft.until))}</span>` : ""}${draft.edited ? '<span class="tag">Modifié</span>' : ""}</div>
      <dl class="draft-facts">
        <div><dt>Objectif</dt><dd>${escapeHtml(draft.objective || MESSAGE_KIND_LABELS[draft.kind] || "Message")}</dd></div>
        <div><dt>Destinataire</dt><dd>${escapeHtml(draft.recipient)} · ${escapeHtml(phone)}</dd></div>
        ${isEmail ? `<div><dt>Objet</dt><dd>${escapeHtml(draft.subject || "")}</dd></div>` : ""}
        <div><dt>Pièces jointes</dt><dd>${documents.length ? escapeHtml(documents.join(", ")) : "Aucune"}</dd></div>
        ${draft.language || draft.clientLanguage ? `<div><dt>Langue</dt><dd>${escapeHtml(draft.language?.label ?? "non reconnue")}${draft.clientLanguage ? ` · le client : ${escapeHtml(draft.clientLanguage.label)}` : ""}</dd></div>` : ""}
        <div><dt>Ce qui se passera</dt><dd>${escapeHtml(consequence)}</dd></div>
      </dl>
      ${editing ? `
        <form class="draft-edit" data-draft-edit="${draft.number}">
          ${isEmail
            ? `<label>Adresse e-mail<input name="email" type="email" value="${escapeHtml(draft.email ?? "")}" placeholder="nom@domaine.ma"></label>
          <label>Objet<input name="subject" value="${escapeHtml(draft.subject ?? "")}" maxlength="200"></label>`
            : `<label>Numéro WhatsApp<input name="phone" value="${escapeHtml(draft.phone ? `+${draft.phone}` : "")}" placeholder="06 12 34 56 78"></label>`}
          <label>Message exact<textarea name="message" rows="${Math.min(10, Math.max(3, draft.message.split("\n").length + 1))}">${escapeHtml(draft.message)}</textarea></label>
          <div class="flex flex-wrap gap-2"><button type="submit">Enregistrer</button><button type="button" class="secondary" data-draft-cancel>Annuler</button></div>
        </form>` : `
        <p class="draft-label">Message exact</p>
        <blockquote class="draft-text">${escapeHtml(draft.message)}</blockquote>`}
      ${draft.languageMismatch ? `<p class="draft-error" data-draft-language>Ce message est en ${escapeHtml(draft.language.label)}, le client écrit en ${escapeHtml(draft.clientLanguage.label)} : à vérifier avant de valider.</p>` : ""}
      ${draft.lastError ? `<p class="draft-error">${draft.unsure ? "Dernier essai incertain, le message est peut-être parti" : "Dernier essai non parti"} : ${escapeHtml(draft.lastError)}</p>` : ""}
      ${editing ? "" : `
        <div class="approval-actions">
          <button type="button" data-draft-send="${draft.number}" ${(isEmail ? draft.email : draft.phone) ? "" : "disabled"}>${icon("check")}Valider${later ? " maintenant" : ""}</button>
          <button type="button" class="secondary" data-draft-modify="${draft.number}">${icon("file-pen")}Modifier</button>
          <button type="button" class="secondary" data-draft-later="${draft.number}" aria-expanded="${draftView.later === draft.number}">${icon("clock")}Reporter</button>
          <button type="button" class="danger" data-draft-refuse="${draft.number}">${icon("x")}Refuser</button>
        </div>
        ${draftView.later === draft.number ? laterChoices("data-draft-until") : ""}`}
    </article>
  `;
}

// « Dans 1 h », « Demain 9 h », « Lundi 9 h », on the person's clock.
function draftLaterDate(choice) {
  const date = new Date();
  if (choice === "heure") {
    return new Date(date.getTime() + 3_600_000);
  }
  date.setDate(date.getDate() + (choice === "lundi" ? ((8 - date.getDay()) % 7 || 7) : 1));
  date.setHours(9, 0, 0, 0);
  return date;
}

async function sendDraft(number, button) {
  button.disabled = true;
  try {
    const result = await companyRequest("POST", `/api/whatsapp/drafts/${number}/send`, {});
    if (result.link) {
      globalThis.open?.(result.link, "_blank", "noopener");
    }
    showToast(result.draft?.channel === "email" ? "Validé : l'e-mail est parti." : result.link ? "Validé : WhatsApp s'ouvre avec le message, appuyez sur Envoyer." : result.waiting ? "Validé : la personne est invitée à répondre, et le message part à sa réponse." : "Validé et envoyé.");
  } catch (error) {
    showToast(error.message, "warn");
  }
  draftView.selected.delete(number);
  await refreshDrafts();
}

async function sendDraftGroup(button) {
  const chosen = draftView.waiting.filter((draft) => draftView.selected.has(draft.number));
  if (chosen.length === 0) {
    return;
  }
  const list = chosen.map((draft) => `• n° ${draft.number}, ${draft.recipient} (${draft.channel === "email" ? draft.email : `+${draft.phone}`}) :\n« ${draft.message.length > 220 ? `${draft.message.slice(0, 217)}…` : draft.message} »`).join("\n\n");
  if (!globalThis.confirm?.(`Envoyer ces ${chosen.length} messages depuis le numéro de l'entreprise ?\n\n${list}`)) {
    return;
  }
  button.disabled = true;
  try {
    const { results } = await companyRequest("POST", "/api/whatsapp/drafts/send", { numbers: chosen.map((draft) => draft.number) });
    const failed = results.filter((result) => !result.ok);
    showToast(failed.length === 0
      ? `${results.length} message${results.length > 1 ? "s" : ""} validé${results.length > 1 ? "s" : ""} et envoyé${results.length > 1 ? "s" : ""}.`
      : `${results.length - failed.length} parti${results.length - failed.length > 1 ? "s" : ""}, ${failed.length} non parti${failed.length > 1 ? "s" : ""} : ${failed.map((result) => `n° ${result.number} (${result.error})`).join(" ; ")}`, failed.length > 0 ? "warn" : "ok");
  } catch (error) {
    showToast(error.message, "warn");
  }
  draftView.selected.clear();
  await refreshDrafts();
}

async function changeDraft(number, body, done) {
  try {
    await companyRequest("PUT", `/api/whatsapp/drafts/${number}`, body);
    showToast(done);
  } catch (error) {
    showToast(error.message, "warn");
    return false;
  }
  draftView.editing = null;
  draftView.later = null;
  draftView.selected.delete(number);
  await refreshDrafts();
  return true;
}

draftCenter?.addEventListener?.("click", (event) => {
  const button = event.target.closest?.("button");
  if (!button || button.disabled) {
    return;
  }
  const number = Number(button.closest("[data-draft]")?.dataset.draft);
  const data = button.dataset;
  if ("draftGroup" in data) {
    sendDraftGroup(button);
  } else if ("draftSend" in data) {
    sendDraft(number, button);
  } else if ("draftModify" in data) {
    draftView.editing = number;
    draftView.later = null;
    renderDrafts();
    draftList.querySelector(`[data-draft-edit="${number}"] textarea`)?.focus();
  } else if ("draftCancel" in data) {
    draftView.editing = null;
    renderDrafts();
  } else if ("draftLater" in data) {
    draftView.later = draftView.later === number ? null : number;
    renderDrafts();
  } else if ("draftUntil" in data) {
    const until = draftLaterDate(data.until);
    changeDraft(number, { action: "reporter", until: until.toISOString() }, `Reporté : il revient ${formatStamp(until.toISOString())}.`);
  } else if ("draftRefuse" in data) {
    const draft = draftView.waiting.find((entry) => entry.number === number);
    if (globalThis.confirm?.(`Refuser le message n° ${number} pour ${draft?.recipient ?? "ce destinataire"} ? Il ne partira pas.`)) {
      changeDraft(number, { action: "refuser" }, "Refusé : ce message ne partira pas.");
    }
  }
});

draftCenter?.addEventListener?.("change", (event) => {
  const pick = event.target.closest?.("[data-draft-pick]");
  if (pick) {
    const number = Number(pick.dataset.draftPick);
    if (pick.checked) {
      draftView.selected.add(number);
    } else {
      draftView.selected.delete(number);
    }
    renderDrafts();
  }
});

draftCenter?.addEventListener?.("submit", (event) => {
  const form = event.target.closest?.("[data-draft-edit]");
  if (!form) {
    return;
  }
  event.preventDefault();
  const fields = new FormData(form);
  changeDraft(Number(form.dataset.draftEdit), { action: "modifier", message: String(fields.get("message") ?? ""), phone: String(fields.get("phone") ?? ""), email: String(fields.get("email") ?? ""), subject: String(fields.get("subject") ?? "") }, "Message modifié : relisez-le, puis validez.");
});

function renderApprovals() {
  const localApprovals = state.current?.decisionsRequired?.filter((decision) => decision.type === "approval") ?? [];
  const approvals = mergeApprovals(localApprovals, state.approvals);
  // The messages waiting in the validation centre count with the approvals.
  const drafts = draftView.waiting.filter((draft) => draft.status === "a_valider").length;
  const held = heldView.held.filter((entry) => entry.status === "en_attente" && !entry.postponed).length;
  const pending = approvals.filter((approval) => approval.status === "pending" && !approval.postponedUntil).length + drafts + held;
  approvalCount.textContent = String(pending);
  approvalCount.hidden = pending === 0;
  updateOverview({ approvals: pending });
  if (approvals.length === 0 && (draftView.waiting.length > 0 || heldView.held.some((entry) => entry.status === "en_attente"))) {
    approvalList.innerHTML = "";
    return;
  }
  if (approvals.length === 0) {
    approvalList.innerHTML = `
      <div class="all-clear">
        <span class="badge">${icon("check-circle")}</span>
        <h3>Tout est à jour</h3>
        <p>Aucune validation en attente.</p>
      </div>
    `;
    return;
  }

  const postponed = (approval) => Boolean(approval.postponedUntil);
  approvalList.innerHTML = `<div class="draft-head"><h3>Documents et autres actions</h3><p>Ce que les agents ont préparé dans le cockpit : rien ne s'exécute avant votre décision.</p></div>` + [...approvals.filter((approval) => !postponed(approval)), ...approvals.filter(postponed)].map((approval) => `
    <article class="approval-card${postponed(approval) ? " is-later" : ""}" data-approval-id="${escapeHtml(approval.id)}">
      <header>
        <div>
          <h3>${escapeHtml(approval.action)}</h3>
          <p class="whitespace-pre-line">${escapeHtml(approval.reason ?? "Validation humaine requise.")}</p>
        </div>
        <span class="tag warning">${escapeHtml(APPROVAL_STATUS_LABELS[approval.status] ?? approval.status)}</span>
      </header>
      <div class="approval-meta">
        ${avatar(approval.agent)}
        <span>${escapeHtml(formatAgent(approval.agent))}</span>
        <span class="tag ${["high", "critical"].includes(approval.risk) ? "danger" : "warning"}">Risque ${escapeHtml(RISK_LABELS[approval.risk ?? "medium"] ?? approval.risk)}</span>
        ${postponed(approval) ? `<span class="tag">Reporté : ${escapeHtml(formatStamp(approval.postponedUntil))}</span>` : ""}
      </div>
      <p class="approval-status muted">Validation requise. Aucune exécution avant autorisation humaine.</p>
      ${approvalView.editing === approval.id && approval.socialText !== null && approval.socialText !== undefined ? `
        <form class="draft-edit" data-social-revise="${escapeHtml(approval.id)}">
          <label>Réponse exacte<textarea name="text" rows="${Math.min(10, Math.max(3, approval.socialText.split("\n").length + 1))}" required>${escapeHtml(approval.socialText)}</textarea></label>
          <p class="muted text-[13px]">La version modifiée remplace celle-ci et attend votre validation ; le journal garde les deux.</p>
          <div class="flex flex-wrap gap-2"><button type="submit">Enregistrer</button><button type="button" class="secondary" data-approval-cancel>Annuler</button></div>
        </form>` : approvalView.editing === approval.id ? `
        <form class="draft-edit" data-approval-rework="${escapeHtml(approval.id)}">
          <label>Ce qu'il faut changer<textarea name="note" rows="3" required placeholder="Par exemple : la remise est de 5 %, pas de 10 %."></textarea></label>
          <p class="muted text-[13px]">Cette version est refusée, et votre demande est prête à envoyer au Gérant, qui la reprend.</p>
          <div class="flex flex-wrap gap-2"><button type="submit">Refuser et faire reprendre</button><button type="button" class="secondary" data-approval-cancel>Annuler</button></div>
        </form>` : `
        <div class="approval-actions">
          <button type="button" class="primary" data-approve="${escapeHtml(approval.id)}">${icon("check")}Valider</button>
          <button type="button" class="secondary" data-approval-modify="${escapeHtml(approval.id)}">${icon("file-pen")}Modifier</button>
          <button type="button" class="secondary" data-approval-later="${escapeHtml(approval.id)}" aria-expanded="${approvalView.later === approval.id}">${icon("clock")}Reporter</button>
          <button type="button" class="danger" data-reject="${escapeHtml(approval.id)}">${icon("x")}Refuser</button>
        </div>
        ${approvalView.later === approval.id ? laterChoices(`data-approval-until="${escapeHtml(approval.id)}"`) : ""}`}
    </article>
  `).join("");

  approvalList.querySelectorAll("[data-approve]").forEach((button) => {
    button.addEventListener("click", () => decideApproval(button.dataset.approve, "approve"));
  });
  approvalList.querySelectorAll("[data-reject]").forEach((button) => {
    button.addEventListener("click", () => decideApproval(button.dataset.reject, "reject"));
  });
  approvalList.querySelectorAll("[data-approval-modify]").forEach((button) => {
    button.addEventListener("click", () => {
      approvalView.editing = button.dataset.approvalModify;
      approvalView.later = null;
      renderApprovals();
      approvalList.querySelector("[data-approval-rework] textarea")?.focus();
    });
  });
  approvalList.querySelectorAll("[data-approval-cancel]").forEach((button) => {
    button.addEventListener("click", () => {
      approvalView.editing = null;
      renderApprovals();
    });
  });
  approvalList.querySelectorAll("[data-approval-later]").forEach((button) => {
    button.addEventListener("click", () => {
      approvalView.later = approvalView.later === button.dataset.approvalLater ? null : button.dataset.approvalLater;
      renderApprovals();
    });
  });
  approvalList.querySelectorAll("[data-approval-until]").forEach((button) => {
    button.addEventListener("click", () => postponeApproval(button.dataset.approvalUntil, button.dataset.until, button));
  });
  approvalList.querySelectorAll("[data-social-revise]").forEach((form) => {
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      reviseSocialReply(form.dataset.socialRevise, String(new FormData(form).get("text") ?? "").trim(), form);
    });
  });
  approvalList.querySelectorAll("[data-approval-rework]").forEach((form) => {
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      reworkApproval(form.dataset.approvalRework, String(new FormData(form).get("note") ?? "").trim(), form);
    });
  });
}

async function reviseSocialReply(id, text, form) {
  const button = form.querySelector("button[type='submit']");
  button.disabled = true;
  try {
    const result = await companyRequest("POST", `/api/social/replies/${encodeURIComponent(id)}/revise`, { text });
    approvalView.editing = null;
    showToast(result.unchanged ? "Rien n'a changé." : "Réponse modifiée : relisez-la, puis validez-la.");
    await refreshApprovals();
  } catch (error) {
    showToast(error.message, "warn");
    button.disabled = false;
  }
}

// What the approvals' cards remember between two renders.
const approvalView = { editing: null, later: null };

// « Reporter » : the three moments offered, for any kind of validation.
function laterChoices(target) {
  return `
    <div class="draft-later" role="group" aria-label="Reporter à">
      <span>Reporter à :</span>
      <button type="button" class="secondary" ${target} data-until="heure">Dans 1 h</button>
      <button type="button" class="secondary" ${target} data-until="demain">Demain 9 h</button>
      <button type="button" class="secondary" ${target} data-until="lundi">Lundi 9 h</button>
    </div>`;
}

async function postponeApproval(id, choice, button) {
  button.disabled = true;
  const until = draftLaterDate(choice);
  try {
    await postJson(`/api/approvals/${id}/decision`, { decision: "reporter", until: until.toISOString() });
    showToast(`Reporté : la validation revient ${formatStamp(until.toISOString())}.`);
  } catch (error) {
    showToast(error.message, "warn");
    button.disabled = false;
    return;
  }
  approvalView.later = null;
  await refreshApprovals();
}

// « Modifier » a prepared action: this version is refused with what to change,
// and the request goes back to Le Gérant, written, for the person to send.
async function reworkApproval(id, note, form) {
  if (!note) {
    return;
  }
  const approval = mergeApprovals(state.current?.decisionsRequired?.filter((decision) => decision.type === "approval") ?? [], state.approvals).find((entry) => entry.id === id);
  form.querySelector("button[type='submit']").disabled = true;
  try {
    await postJson(`/api/approvals/${id}/reject`, { decisionReason: `À modifier : ${note}` });
  } catch (error) {
    showToast(error.message, "warn");
    form.querySelector("button[type='submit']").disabled = false;
    return;
  }
  approvalView.editing = null;
  await refreshApprovals();
  showView("director");
  const input = document.querySelector("#director-message");
  if (input) {
    input.value = `Reprends « ${approval?.action ?? "l'action refusée"} » avec cette modification : ${note}`;
    input.focus();
  }
  showToast("Cette version est refusée : votre modification est prête, envoyez-la au Gérant.");
}

// --- The agents' actions held for validation, in « Validations » -----------
// The same actions as « Équipe IA » shows, with « Modifier » (their values)
// and « Reporter ». The direction alone sees them.
const heldCenter = document.querySelector("#held-center");
const heldCenterList = document.querySelector("#held-center-list");
const heldView = { held: [], loaded: false, editing: null, later: null };

async function refreshHeldCenter() {
  try {
    const response = await fetch("/api/agents/held", { headers: await authHeaders() });
    if (!response.ok) {
      return;
    }
    heldView.held = (await response.json()).held ?? [];
    heldView.loaded = true;
  } catch {
    return;
  }
  renderHeldCenter();
  renderApprovals();
}

function renderHeldCenter() {
  if (!heldCenter || !heldCenterList) {
    return;
  }
  const waiting = heldView.held.filter((entry) => entry.status === "en_attente");
  heldCenter.hidden = !heldView.loaded || waiting.length === 0;
  heldCenterList.innerHTML = [...waiting.filter((entry) => !entry.postponed), ...waiting.filter((entry) => entry.postponed)].map((entry) => heldCenterCard(entry)).join("");
}

// The values a person can change: texts, amounts, yes or no.
const heldScalars = (args) => Object.entries(args ?? {}).filter(([, value]) => ["string", "number", "boolean"].includes(typeof value));

function heldCenterCard(entry) {
  const tool = entry.tool.replace(/_/g, " ");
  const editing = heldView.editing === entry.number;
  const scalars = heldScalars(entry.args);
  return `
    <article class="approval-card draft-card${entry.postponed ? " is-later" : ""}" data-held-card="${entry.number}">
      <header>
        <div class="min-w-0 flex-1">
          <h3>${escapeHtml(formatAgent(entry.agent))} : ${escapeHtml(tool)} <small class="muted">n° ${entry.number}</small></h3>
          <p>Action d'agent · ${escapeHtml(formatStamp(entry.at))}</p>
        </div>
        <span class="tag warning">Priorité normale</span>
      </header>
      <div class="approval-meta">${avatar(entry.agent)}<span>Préparée par ${escapeHtml(formatAgent(entry.agent))}</span>${entry.postponed ? `<span class="tag">Reporté : ${escapeHtml(formatStamp(entry.until))}</span>` : ""}${entry.edited ? '<span class="tag">Modifiée</span>' : ""}</div>
      <dl class="draft-facts">
        <div><dt>Objectif</dt><dd>${escapeHtml(entry.mission || "Demandé au Gérant")}</dd></div>
        <div><dt>Ce qui se passera</dt><dd>« ${escapeHtml(tool)} » s'exécute dès votre validation, avec les valeurs ci-dessous.</dd></div>
        <div><dt>Pièces jointes</dt><dd>Aucune</dd></div>
      </dl>
      ${editing ? `
        <form class="draft-edit" data-held-edit="${entry.number}">
          ${scalars.map(([key, value]) => `<label>${escapeHtml(key.replace(/_/g, " "))}${typeof value === "boolean"
            ? `<select name="${escapeHtml(key)}"><option value="true" ${value ? "selected" : ""}>oui</option><option value="false" ${value ? "" : "selected"}>non</option></select>`
            : String(value).length > 60 ? `<textarea name="${escapeHtml(key)}" rows="3">${escapeHtml(String(value))}</textarea>` : `<input name="${escapeHtml(key)}" value="${escapeHtml(String(value))}"${typeof value === "number" ? ' inputmode="decimal"' : ""}>`}</label>`).join("")}
          <div class="flex flex-wrap gap-2"><button type="submit">Enregistrer</button><button type="button" class="secondary" data-held-cancel>Annuler</button></div>
        </form>` : `
        <p class="draft-label">Valeurs</p>
        <ul class="held-args">${heldArguments(entry.args)}</ul>`}
      ${editing ? "" : `
        <div class="approval-actions">
          <button type="button" data-held-send="${entry.number}">${icon("check")}Valider${entry.postponed ? " maintenant" : ""}</button>
          <button type="button" class="secondary" data-held-modify="${entry.number}" ${scalars.length > 0 ? "" : "disabled"}>${icon("file-pen")}Modifier</button>
          <button type="button" class="secondary" data-held-later="${entry.number}" aria-expanded="${heldView.later === entry.number}">${icon("clock")}Reporter</button>
          <button type="button" class="danger" data-held-refuse="${entry.number}">${icon("x")}Refuser</button>
        </div>
        ${heldView.later === entry.number ? laterChoices(`data-held-until="${entry.number}"`) : ""}`}
    </article>
  `;
}

async function decideHeldInCentre(number, decision, button) {
  button.disabled = true;
  try {
    const { action } = await postJson(`/api/agents/held/${number}/decision`, { decision });
    showToast(action.status === "executee" ? "Action validée et exécutée." : action.status === "refusee" ? "Action refusée : elle ne s'exécutera pas." : `Action validée, mais son exécution a échoué : ${action.result?.erreur ?? "voir le fil de l'équipe"}.`, action.status === "echouee" ? "warn" : "ok");
  } catch (error) {
    showToast(error.message, "warn");
  }
  await refreshHeldCenter();
}

async function changeHeld(number, body, done) {
  try {
    await companyRequest("PUT", `/api/agents/held/${number}`, body);
    showToast(done);
  } catch (error) {
    showToast(error.message, "warn");
    return;
  }
  heldView.editing = null;
  heldView.later = null;
  await refreshHeldCenter();
}

heldCenter?.addEventListener?.("click", (event) => {
  const button = event.target.closest?.("button");
  if (!button || button.disabled) {
    return;
  }
  const number = Number(button.closest("[data-held-card]")?.dataset.heldCard);
  const data = button.dataset;
  if ("heldSend" in data) {
    decideHeldInCentre(number, "valider", button);
  } else if ("heldRefuse" in data) {
    if (globalThis.confirm?.(`Refuser l'action n° ${number} ? Elle ne s'exécutera pas.`)) {
      decideHeldInCentre(number, "refuser", button);
    }
  } else if ("heldModify" in data) {
    heldView.editing = number;
    heldView.later = null;
    renderHeldCenter();
  } else if ("heldCancel" in data) {
    heldView.editing = null;
    renderHeldCenter();
  } else if ("heldLater" in data) {
    heldView.later = heldView.later === number ? null : number;
    renderHeldCenter();
  } else if ("heldUntil" in data) {
    const until = draftLaterDate(data.until);
    changeHeld(number, { action: "reporter", until: until.toISOString() }, `Reporté : l'action revient ${formatStamp(until.toISOString())}.`);
  }
});

heldCenter?.addEventListener?.("submit", (event) => {
  const form = event.target.closest?.("[data-held-edit]");
  if (!form) {
    return;
  }
  event.preventDefault();
  changeHeld(Number(form.dataset.heldEdit), { action: "modifier", args: Object.fromEntries(new FormData(form).entries()) }, "Action modifiée : relisez-la, puis validez.");
});

function renderHistory() {
  if (state.history.length === 0) {
    historyList.innerHTML = '<p class="empty">Aucune demande récente.</p>';
    return;
  }

  historyList.innerHTML = state.history.map((entry) => `
    <article class="history-item" data-history-id="${escapeHtml(entry.requestId)}">
      <span class="history-dot ${entry.status === "completed" ? "" : "warn"}" aria-hidden="true"></span>
      <div>
        <p>${escapeHtml(entry.message)}</p>
        <small>${escapeHtml(formatStatus(entry.status))}${entry.receivedAt ? ` · ${escapeHtml(formatRelativeTime(entry.receivedAt))}` : ""}</small>
      </div>
    </article>
  `).join("");

  historyList.querySelectorAll("[data-history-id]").forEach((item) => {
    item.addEventListener("click", () => {
      const selected = state.history.find((entry) => entry.requestId === item.dataset.historyId);
      if (selected) {
        state.current = selected;
        renderCurrent(selected);
      }
    });
  });
}

// The answer an approval of the networks sends, as its reason quotes it.
function socialReplyText(reason) {
  const found = /Réponse proposée[^:\n]*: « ([\s\S]*) »\s*$/.exec(String(reason ?? ""));
  return found ? found[1] : null;
}

function mergeApprovals(localApprovals, pendingApprovals) {
  const mapped = [
    ...localApprovals.map((approval) => ({
      id: approval.approvalId,
      action: approval.action,
      reason: approval.reason,
      agent: approval.agent,
      risk: approval.risk,
      status: approval.status
    })),
    ...pendingApprovals.map((approval) => ({
      id: approval.id,
      action: APPROVAL_ACTION_LABELS[approval.requestedAction] ?? approval.requestedAction,
      reason: approval.reason,
      // A reply on the networks: its exact text, changed in place.
      socialText: approval.requestedAction === "reply_social_message" ? socialReplyText(approval.reason) : null,
      agent: approval.requestingAgent,
      risk: approval.risk,
      status: approval.status,
      postponedUntil: approval.postponedUntil
    }))
  ];
  return [...new Map(mapped.map((approval) => [approval.id, approval])).values()];
}

function describeItem(item) {
  return item.label ??
    item.customerName ??
    item.supplierName ??
    item.subject ??
    item.orderId ??
    item.id ??
    "Signal demo";
}

// One label per currency, never a sum. Two amounts in two currencies are two
// amounts, and adding them would invent money. A currency that is owed but has
// nothing late in it is simply absent from the overdue row rather than shown at
// zero, because zero late would say something the data does not say.
function renderAmounts(totals) {
  const entries = Object.entries(totals ?? {});
  if (entries.length === 0) {
    return '<span class="muted">aucun montant</span>';
  }
  return entries
    .map(([currency, amount]) => `<span class="tag">${escapeHtml(currency)} ${escapeHtml(String(amount))}</span>`)
    .join(" ");
}

// Amounts are rendered as the Director computed them. No locale formatting: the
// separator would depend on the machine, and a figure a reader has to reconcile
// with another screen is worth less than a figure that is simply the same one.
function renderFigures(aggregates) {
  const figures = aggregates ?? {};
  const rows = DIRECTOR_FIGURES
    .filter(([, domain]) => figures[domain])
    .map(([label, domain, totalsKey, countKey, countLabel]) => {
      const aggregate = figures[domain];
      const count = aggregate.counts?.[countKey] ?? 0;
      return `
        <li>
          <span class="kpi-icon">${icon(FIGURE_ICONS[label])}</span>
          <strong>${escapeHtml(label)}</strong>
          ${renderAmounts(aggregate[totalsKey])}
          <span class="muted">${escapeHtml(String(count))} ${escapeHtml(countLabel)}</span>
        </li>
      `;
    });

  // The order book carries no amount either, and must never be shown one: CDC
  // section 29 asks how many orders there are, not what they are worth. The
  // workshop file with no registered order is named on the same row, so the count
  // and the gap are read together instead of one hiding the other.
  const orders = figures.orders;
  if (orders) {
    const byStatus = Object.entries(orders.countsByStatus ?? {})
      .map(([status, count]) => `${escapeHtml(status)} ${escapeHtml(String(count))}`)
      .join(", ");
    const withoutOrder = figures.production?.productionWithoutOrder ?? [];
    rows.push(`
      <li>
        <span class="kpi-icon">${icon(FIGURE_ICONS.COMMANDES)}</span>
        <strong>COMMANDES</strong>
        <span class="tag">${escapeHtml(String(orders.counts?.orders ?? 0))} au carnet</span>
        <span class="muted">${byStatus || "aucun statut"}</span>
        ${withoutOrder.length > 0
          ? `<span class="muted">anomalie: ${escapeHtml(String(withoutOrder.length))} production(s) sans commande enregistree (${withoutOrder.map((id) => escapeHtml(id)).join(", ")})</span>`
          : ""}
      </li>
    `);
  }

  // Purchase needs carry no amount at all: the demo set prices nothing, so this
  // row counts what is missing instead of valuing it.
  const materials = figures.purchase_needs;
  if (materials) {
    const counts = materials.counts ?? {};
    rows.push(`
      <li>
        <span class="kpi-icon">${icon(FIGURE_ICONS["BESOINS MATIERES"])}</span>
        <strong>BESOINS MATIERES</strong>
        <span class="tag">${escapeHtml(String(counts.shortages ?? 0))} rupture(s)</span>
        <span class="muted">${escapeHtml(String(counts.lines ?? 0))} ligne(s), ${escapeHtml(String(counts.orders ?? 0))} commande(s)</span>
      </li>
    `);
  }

  if (rows.length === 0) {
    return '<p class="muted">Aucun chiffre disponible.</p>';
  }
  return `<ul class="summary-list director-figures">${rows.join("")}</ul>`;
}

function renderDirectorSections(minimumSections) {
  return `
    <div class="director-sections">
      ${DIRECTOR_SECTIONS.map(([key, label]) => {
        const entries = minimumSections[key] ?? [];
        const meta = SECTION_META[key] ?? { icon: "sparkles", tone: "neutral" };
        const shown = entries.slice(0, 4);
        return `
          <section class="director-section" data-tone="${meta.tone}" data-empty="${entries.length === 0}">
            <header>
              <span class="section-icon">${icon(meta.icon)}</span>
              <h3>${escapeHtml(label)}</h3>
              <span class="section-count">${escapeHtml(String(entries.length))}</span>
            </header>
            ${entries.length > 0
              ? `<ul>${shown.map((entry) => `<li>${escapeHtml(describeSectionEntry(entry))}</li>`).join("")}</ul>
                 ${entries.length > shown.length ? `<p class="more">+ ${entries.length - shown.length} autre(s)</p>` : ""}`
              : '<p class="empty">Rien à signaler.</p>'}
          </section>
        `;
      }).join("")}
    </div>
  `;
}

function renderProvenance(domainSources) {
  if (!Array.isArray(domainSources) || domainSources.length === 0) {
    return '<p class="muted">Provenance indisponible.</p>';
  }
  return `
    <details class="provenance">
      <summary>Provenance des informations</summary>
      <ul>
        ${domainSources.map((entry) => `
          <li>
            <strong>${escapeHtml(formatAgent(entry.agent))}</strong>
            <span>${escapeHtml(entry.domain ?? "domain_unknown")}</span>
            <span>${escapeHtml(entry.dataSource ?? "source_unknown")}</span>
            <span>${escapeHtml(entry.sourceProvider ?? "provider_unknown")}</span>
            <span>${escapeHtml(entry.sourceId ?? "source_id_unknown")}</span>
          </li>
        `).join("")}
      </ul>
    </details>
  `;
}

function renderResultProvenance(result) {
  const parts = [
    result.domain,
    result.dataSource,
    result.sourceProvider,
    result.sourceId
  ].filter(Boolean);
  return parts.length > 0
    ? `<p class="source-line">${parts.map((part) => `<span class="tag demo">${escapeHtml(part)}</span>`).join("")}</p>`
    : "";
}

function describeSectionEntry(entry) {
  const item = entry.item ?? entry;
  const source = entry.domain ? ` (${entry.domain})` : "";
  return `${formatAgent(entry.agent)} - ${describeItem(item)}${source}`;
}

// The names and colours the direction gave its agents (« Équipe IA », each
// agent's settings): shown wherever the agent is, in place of its job's. An
// agent without them keeps its job's name and its own colour.
const agentPersonas = new Map();
// The agents' photos, by agent: the face each wears unless the direction chose
// a drawing or its initials.
let agentPhotoAddresses = {};
let agentPickerList = null;

// The faces already on the page (the headers, Le Gérant's button, the
// conversations) take those the direction chose.
function refreshPageAvatars() {
  for (const node of document.querySelectorAll("[data-avatar]")) {
    const id = node.dataset.avatar;
    if (!AGENT_ROSTER.some((entry) => entry.id === id)) {
      continue;
    }
    const template = document.createElement("template");
    template.innerHTML = avatar(id, node.classList.contains("lg") ? "lg" : "");
    const next = template.content.firstElementChild;
    if (!next) {
      continue;
    }
    if (node.getAttribute("aria-hidden") === "true") {
      next.setAttribute("aria-hidden", "true");
      next.removeAttribute("role");
      next.removeAttribute("aria-label");
    }
    node.replaceWith(next);
  }
}

async function loadAgentPersonas() {
  try {
    const response = await fetch("/api/agents/personas", { headers: await authHeaders() });
    if (!response.ok) {
      return;
    }
    const payload = await response.json();
    agentPhotoAddresses = payload.photos ?? {};
    agentPersonas.clear();
    for (const [id, persona] of Object.entries(payload.personas ?? {})) {
      agentPersonas.set(id, persona);
    }
    // What is already on screen takes the names and the faces.
    refreshPageAvatars();
    if (agentPickerList) {
      renderAgentPicker(agentPickerList);
    }
    if (teamView.data) {
      renderTeam();
    }
  } catch {
    // The agents keep their job's names.
  }
}

// The name an agent goes by: the direction's, else the one given, else its job's.
function agentName(agentId, fallback = null) {
  return agentPersonas.get(agentId)?.name || fallback || formatJob(agentId);
}

function formatAgent(agentId) {
  return agentPersonas.get(agentId)?.name || formatJob(agentId);
}

function formatJob(agentId) {
  const names = {
    director: "Direction",
    after_sales: "SAV",
    commercial: "Commercial",
    finance: "Finance",
    production: "Production",
    dessinateur_2d3d: "Dessinateur 2D/3D",
    dessinateur_methodes: "Dessinateur méthodes",
    purchasing: "Achats",
    marketing: "Marketing",
    community_manager: "Community Manager",
    hr: "RH",
    legal: "Juridique",
    administration: "Administratif"
  };
  return names[agentId] ?? agentId ?? "Agent";
}

function formatStatus(status) {
  const labels = {
    completed: "Connecté",
    partial: "Réponse partielle",
    requires_approval: "Validation requise",
    failed: "Erreur"
  };
  return labels[status] ?? status ?? "Connecté";
}

function renderError(message) {
  summarySubtitle.textContent = "Erreur";
  uiState.textContent = "Erreur : la demande n'a pas pu être traitée.";
  summaryContent.className = "";
  summaryContent.innerHTML = card("La demande n'a pas abouti", escapeHtml(message), "warning");
  planList.innerHTML = "";
  showToast("La demande n'a pas abouti.", "warn");
}

// While the Director works, the report is drawn as a skeleton and the team is
// shown being consulted, so the wait reads as work in progress.
function setLoading(isLoading) {
  sendButton.disabled = isLoading;
  sendButton.textContent = isLoading ? "Analyse en cours..." : "Envoyer au Gérant";
  sendButton.className = `primary send-button${isLoading ? " is-loading" : ""}`;
  if (!isLoading) {
    return;
  }
  uiState.textContent = "Le Gérant consulte les agents…";
  summaryContent.className = "";
  summaryContent.innerHTML = `
    <div class="skeleton" aria-label="Chargement">
      <div class="shimmer" style="width:60%"></div>
      <div class="skeleton-row">${'<div class="shimmer block"></div>'.repeat(4)}</div>
      <div class="skeleton-row">${'<div class="shimmer tall"></div>'.repeat(2)}<div></div><div></div></div>
      <div class="shimmer" style="width:85%"></div>
      <div class="shimmer" style="width:70%"></div>
    </div>
  `;
  planList.innerHTML = AGENT_ROSTER.filter((agent) => agent.id !== "director").map((agent, index) => `
    <li class="is-pending" style="--n:${index}">
      ${avatar(agent.id)}
      <div class="step-text"><strong>${escapeHtml(formatAgent(agent.id))}</strong><span>consultation…</span></div>
    </li>
  `).join("");
}

// The documents stepper: steps before the current one are done.
function setDocumentStep(step) {
  document.querySelectorAll(".stepper li").forEach((item, index) => {
    item.className = index + 1 < step ? "is-done" : index + 1 === step ? "is-active" : "";
  });
}

// The small drawing at the corner of a figure's tile, by what the tile counts.
const TILE_ICONS = Object.freeze({
  "Solde d'ouverture": "clock", "Entrées": "arrow-down-right", "Sorties": "arrow-up-right", "Solde de clôture": "wallet",
  "Matières suivies": "boxes", "À commander": "cart", "Valeur du stock": "coins", "Mouvements": "activity",
  "Effectif": "users", "Absents aujourd'hui": "calendar", "Congés à décider": "user-check", "Postes ouverts": "briefcase", "Congés à venir": "sun",
  "Clients": "user-check", "Prospects": "users", "Devis ouverts": "file-pen", "Commandé": "receipt",
  "Échéances en retard": "circle-alert", "Échéances": "calendar", "Courriers à traiter": "mail", "Contrats": "briefcase",
  "Revenu mensuel": "trend", "Entreprises actives": "building", "À encaisser": "wallet", "En retard": "clock",
  "Commandes en retard": "clock", "Délai moyen de résolution": "gauge", "Anomalies détectées": "alert", "Procédures approuvées": "check-circle",
  "Incidents récurrents": "refresh", "Temps administratif économisé": "zap", "Fausses alertes": "shield",
  "Temps gagné": "zap", "Tâches administratives en moins": "check-circle", "Suivi des clients": "user-check", "Tâches à temps": "clock", "Argent économisé": "coins",
  "À valider": "shield", "À analyser": "search", "Anomalies ouvertes": "alert", "Règles en vigueur": "scale",
  "Toutes": "layers", "À surveiller": "alert", "En atelier": "hammer", "À lancer": "clock", "Installées": "check-circle",
  "Devis émis": "file-pen", "Transformation": "target", "CA commandé": "receipt", "CA facturé": "file", "CA encaissé": "wallet", "Publicité": "megaphone"
});
function tileIcon(label) {
  return `<i class="tile-icon" aria-hidden="true">${icon(TILE_ICONS[label] ?? "chart")}</i>`;
}

function icon(name) {
  return `<svg class="i" aria-hidden="true"><use href="#i-${name}"/></svg>`;
}

function avatar(agentId, size = "") {
  const agent = AGENT_ROSTER.find((entry) => entry.id === agentId);
  const persona = agentPersonas.get(agentId);
  // A named agent wears the first letters of its name, and its job in the tip.
  const named = persona?.name ? persona.name.slice(0, 2) : "";
  const initials = named ? named[0].toUpperCase() + named.slice(1).toLowerCase() : agent?.initials ?? String(agentId ?? "?").slice(0, 2);
  const title = persona?.name ? `${persona.name} — ${formatJob(agentId)}` : formatAgent(agentId);
  const color = /^#[0-9a-f]{6}$/i.test(persona?.color ?? "") ? persona.color : agent?.color ?? "#6b756f";
  // Its photo when it has one and the direction chose nothing else.
  const photo = !persona?.avatar ? agentPhotoAddresses[agentId] : "";
  if (typeof photo === "string" && photo.startsWith("/app/visages/")) {
    return `<span class="avatar is-photo ${size}" data-avatar="${escapeHtml(String(agentId ?? ""))}" style="--c:${color}" title="${escapeHtml(title)}" role="img" aria-label="${escapeHtml(title)}"><img src="${escapeHtml(photo)}" alt="" loading="lazy" decoding="async"></span>`;
  }
  // Its face: the one the direction chose, or the one of its job.
  const face = faceOf(agentId, persona?.avatar);
  if (face) {
    return `<span class="avatar is-drawn ${size}" data-avatar="${escapeHtml(String(agentId ?? ""))}" style="--c:${color}" title="${escapeHtml(title)}" role="img" aria-label="${escapeHtml(title)}">${avatarSvg(face)}</span>`;
  }
  return `<span class="avatar ${size}" data-avatar="${escapeHtml(String(agentId ?? ""))}" style="--c:${color}" title="${escapeHtml(title)}">${escapeHtml(initials)}</span>`;
}

// A short confirmation in the corner, gone after a few seconds.
function showToast(message, tone = "ok") {
  const toast = `<div class="toast ${tone}">${icon(tone === "ok" ? "check-circle" : "alert")}<span>${escapeHtml(message)}</span></div>`;
  toastRegion.innerHTML = toast;
  const timer = setTimeout(() => {
    toastRegion.innerHTML = "";
  }, 3800);
  timer?.unref?.();
}

function formatRelativeTime(timestamp) {
  const seconds = Math.round((Date.now() - timestamp) / 1000);
  if (seconds < 45) {
    return "à l'instant";
  }
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) {
    return `il y a ${minutes} min`;
  }
  return `il y a ${Math.round(minutes / 60)} h`;
}

function card(title, body, tone = "") {
  return `<article class="approval-card ${tone}"><h3>${escapeHtml(title)}</h3><p>${body}</p></article>`;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

// The datasheet panel. It calls one route of its own, POST /api/quotes/datasheet,
// because the Director builds a fixed input for every step it plans and a product
// reference has no way through it. Everything else is the cockpit as it was:
// postJson carries the token, and the approval card comes from refreshApprovals.
const datasheetForm = document.querySelector("#datasheet-form");
const datasheetReference = document.querySelector("#datasheet-reference");
const datasheetCustomer = document.querySelector("#datasheet-customer");
const datasheetQuantity = document.querySelector("#datasheet-quantity");
const datasheetState = document.querySelector("#datasheet-state");
const datasheetResult = document.querySelector("#datasheet-result");
const documentForm = document.querySelector("#document-form");
const documentType = document.querySelector("#document-type");
const documentNumber = document.querySelector("#document-number");
const documentDate = document.querySelector("#document-date");
const documentReference = document.querySelector("#document-reference");
const documentObject = document.querySelector("#document-object");
const documentClient = document.querySelector("#document-client");
const documentAddress = document.querySelector("#document-address");
const documentPaymentMethod = document.querySelector("#document-payment-method");
const documentPaymentTermsRule = document.querySelector("#document-payment-terms");
const documentPaymentTermsManual = document.querySelector("#document-payment-terms-manual");
const documentNote = document.querySelector("#document-note");
const documentItems = document.querySelector("#document-items");
const documentState = document.querySelector("#document-state");
const documentPreview = document.querySelector("#document-preview");
const documentSpecifications = document.querySelector("#document-specifications");
const documentImage = document.querySelector("#document-image");
let lastDocumentPreview = null;
let documentReferenceImage = "";

documentType.addEventListener("change", () => applyDocumentType());

// The company's plans in the two forms (documents, commercial file): its own,
// the standard first; none until its sheet sets them.
async function loadPaymentPlans() {
  try {
    const response = await fetch("/api/documents/payment-plans", { headers: await authHeaders() });
    if (!response.ok) {
      return;
    }
    const { rules, orderPlans } = await response.json();
    const ordered = [...rules].sort((left, right) => Number(right.standard) - Number(left.standard));
    const label = (rule) => `${rule.label.replace(/\.$/, "")}${rule.standard ? " — standard" : ""}`;
    const manual = [...documentPaymentTermsRule.options].filter((option) => option.value === "");
    documentPaymentTermsRule.replaceChildren(
      ...manual,
      ...orderPlans.map((plan) => new Option(plan.label.replace(/\.$/, ""), plan.id)),
      ...ordered.map((rule) => new Option(label(rule), rule.id, false, rule.standard))
    );
    [...documentPaymentTermsRule.options].slice(manual.length, manual.length + orderPlans.length).forEach((option) => {
      option.dataset.onlyFor = "purchase_order";
    });
    const fileRule = document.querySelector("#file-payment-rule");
    if (fileRule) {
      const none = [...fileRule.options].filter((option) => option.value === "");
      fileRule.replaceChildren(...none, ...ordered.map((rule) => new Option(label(rule), rule.id, rule.standard, rule.standard)));
    }
    applyDocumentType();
  } catch {
    // The forms keep their manual entry; the server checks every plan anyway.
  }
}
applyDocumentType();
loadPaymentPlans();

// Shows the fields of the chosen document type. A purchase order has its own
// number series, so its next free number is asked to the server.
async function applyDocumentType() {
  const type = documentType.value;
  documentForm.querySelectorAll("[data-only-for]").forEach((element) => {
    element.hidden = element.dataset.onlyFor !== type;
  });
  documentForm.querySelectorAll("[data-hide-for]").forEach((element) => {
    element.hidden = element.dataset.hideFor === type;
  });
  const options = [...(documentPaymentTermsRule.options ?? [])];
  if (options.find((option) => option.selected)?.hidden) {
    documentPaymentTermsRule.value = options.find((option) => !option.hidden)?.value ?? "";
  }
  if (type === "purchase_order") {
    try {
      const response = await fetch("/api/documents/purchase-orders/next-number", { headers: await authHeaders() });
      if (response.ok) {
        documentNumber.value = (await response.json()).documentNumber;
      }
    } catch {
      // The number stays editable; the server refuses a number already issued.
    }
  }
}

// The visual is reduced in the browser before it is sent: a phone photo is
// several megabytes, and the order only needs it legible on an A4 page.
documentImage.addEventListener("change", async () => {
  documentReferenceImage = "";
  const file = documentImage.files?.[0];
  if (!file) {
    return;
  }
  try {
    documentReferenceImage = await downscaleImage(file, 1600, 0.85);
    documentState.textContent = "Visuel chargé.";
  } catch {
    documentState.textContent = "Le visuel n'a pas pu être lu.";
  }
});

function downscaleImage(file, maxSide, quality) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      const scale = Math.min(1, maxSide / Math.max(image.width, image.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(image.width * scale);
      canvas.height = Math.round(image.height * scale);
      const context = canvas.getContext("2d");
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL("image/jpeg", quality));
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("image illisible"));
    };
    image.src = url;
  });
}

datasheetForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  await submitDatasheetQuote();
});

document.querySelectorAll("[data-datasheet]").forEach((button) => {
  button.addEventListener("click", () => {
    datasheetReference.value = button.dataset.datasheet;
    datasheetReference.focus();
  });
});

async function submitDatasheetQuote() {
  datasheetState.textContent = "Preparation en cours...";
  try {
    const payload = await postJson("/api/quotes/datasheet", {
      productReference: datasheetReference.value,
      customerId: datasheetCustomer.value,
      quantity: Number(datasheetQuantity.value)
    });

    renderDatasheetQuote(payload);
    datasheetState.textContent = payload.status === "approval_required"
      ? "Devis prepare: votre validation est requise."
      : "Preparation refusee: la base ne permet pas de repondre.";

    // The approval card comes from the panel that already exists. No second
    // approval mechanism is created here, and none is needed.
    await refreshApprovals();
  } catch (error) {
    datasheetResult.className = "";
    datasheetResult.innerHTML = card("Erreur preparation", escapeHtml(error.message), "warning");
    datasheetState.textContent = error.message;
  }
}

// The three provenances are rendered as three separate rows, in the order a
// reader follows them: what the product says, what the price list says, what was
// asked for. No fourth row: quantity times price belongs to none of the three,
// and a figure with no origin is exactly what this panel exists to avoid.
function renderDatasheetQuote(payload) {
  const sheet = payload.datasheet ?? {};
  datasheetResult.className = "";
  datasheetResult.innerHTML = `
    <p><strong>${escapeHtml(payload.status ?? "inconnu")}</strong></p>
    ${renderDatasheetIssues(sheet.issues ?? [])}
    ${renderDatasheetProduct(sheet.datasheet)}
    ${renderDatasheetPrices(sheet.prices ?? [])}
    ${renderDatasheetRequest(payload)}
  `;
}

function renderDatasheetIssues(issues) {
  if (issues.length === 0) {
    return "";
  }
  return `
    <ul class="summary-list">
      ${issues.map((issue) => `<li><strong>${escapeHtml(issue)}</strong></li>`).join("")}
    </ul>
  `;
}

function renderDatasheetProduct(product) {
  if (!product) {
    return '<p class="muted">Aucune fiche produit: la reference est introuvable.</p>';
  }
  return `
    <ul class="summary-list">
      <li>
        <strong>fromDatasheet</strong>
        <span>${escapeHtml(product.reference ?? "")}</span>
        <span>${escapeHtml(product.name ?? "")}</span>
        <span class="muted">${escapeHtml(product.category ?? "")} · ${escapeHtml(product.unit ?? "")} · ${escapeHtml(product.status ?? "")}</span>
        <span class="muted">${escapeHtml(product.imageRef ?? "aucune image")}</span>
      </li>
    </ul>
  `;
}

// Every price in force is shown and none is marked as chosen. Two tariffs is an
// ambiguity for a person to settle, not a choice this panel may make.
function renderDatasheetPrices(prices) {
  if (prices.length === 0) {
    return '<p class="muted">Aucun prix en vigueur, donc aucun montant propose.</p>';
  }
  return `
    <ul class="summary-list">
      ${prices.map((price) => `
        <li>
          <strong>fromPriceList</strong>
          <span class="tag">${escapeHtml(price.currency ?? "")} ${escapeHtml(String(price.amount))}</span>
          <span class="muted">${escapeHtml(price.unit ?? "")} · depuis ${escapeHtml(price.validFrom ?? "")}</span>
        </li>
      `).join("")}
    </ul>
  `;
}

function renderDatasheetRequest(payload) {
  const approval = payload.approval;
  return `
    <ul class="summary-list">
      <li>
        <strong>fromRequest</strong>
        <span>${escapeHtml(datasheetCustomer.value)}</span>
        <span class="muted">${escapeHtml(datasheetQuantity.value)}</span>
      </li>
      <li>
        <strong>Approbation</strong>
        ${approval
          ? `<span class="tag warning">${escapeHtml(APPROVAL_STATUS_LABELS[approval.status] ?? approval.status)}</span><span class="muted">${escapeHtml(approval.requestedAction)}</span>`
          : '<span class="muted">aucune approbation ouverte</span>'}
      </li>
    </ul>
  `;
}

documentForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  await previewCompanyDocument();
});

async function previewCompanyDocument() {
  documentState.textContent = "Validation de l'aperçu...";
  try {
    const payload = await postJson("/api/documents/preview", collectDocumentInput());
    lastDocumentPreview = payload;
    renderDocumentPreview(payload);
    documentState.textContent = "Aperçu validé. Vérifiez puis générez.";
    setDocumentStep(2);
  } catch (error) {
    lastDocumentPreview = null;
    documentPreview.className = "";
    documentPreview.innerHTML = card("Erreur de validation", describeDocumentError(error), "warning");
    documentState.textContent = error.message;
  }
}

// The field names and codes say what to correct; the bare message does not.
function describeDocumentError(error) {
  const details = error.details ?? {};
  const lines = (details.errors ?? []).map((entry) => `${entry.field} : ${entry.message}`);
  if (details.code === "PURCHASE_ORDER_NUMBER_USED") {
    lines.push(`Le numéro ${details.documentNumber} est déjà attribué. Prochain numéro libre : ${details.nextNumber}.`);
  }
  if (details.code === "QUOTE_ALREADY_ORDERED") {
    lines.push(`Le devis n° ${details.quoteReference} a déjà son bon de commande : le BC n° ${details.orderNumber}${details.orderDate ? ` du ${details.orderDate}` : ""}. Un devis accepté ne fait qu'une commande ; pour corriger ce BC, remplacez-le sous son numéro.`);
  }
  return [escapeHtml(error.message), ...lines.map(escapeHtml)].join("<br>");
}

function collectDocumentInput() {
  const items = JSON.parse(documentItems.value);
  const totalHt = items.reduce((sum, item) => sum + Number(item.amountHt), 0);
  // Stated as soon as the company has another rate than 20 %.
  const vatChoice = document.querySelector("#document-vat");
  const vatPercent = Number(vatChoice?.value || 20);
  const statesVat = vatPercent !== 20 || (vatChoice?.options?.length ?? 1) > 1;
  const tva = Math.round(totalHt * vatPercent) / 100;
  const totalTtc = Math.round((totalHt + tva) * 100) / 100;
  return {
    documentType: documentType.value,
    documentNumber: documentNumber.value,
    date: documentDate.value,
    object: documentObject.value,
    deliveryNoteReference: documentReference.value,
    client: {
      name: documentClient.value,
      address: documentAddress.value
    },
    items,
      totals: {
        totalHt,
        tva,
        totalTtc
      },
    ...(!statesVat ? {} : { tvaRate: Math.round(vatPercent * 100) / 10_000 }),
    payment: {
      method: documentPaymentMethod.value,
      termsRule: documentPaymentTermsRule.value,
      terms: documentPaymentTermsManual.value
    },
    note: documentNote.value,
    ...(documentType.value === "purchase_order" ? {
      specifications: documentSpecifications.value.split("\n").map((line) => line.trim()).filter(Boolean),
      referenceImage: documentReferenceImage
    } : {})
  };
}

function renderDocumentPreview(payload) {
  const document = payload.document;
  const invoice = document.documentType === "invoice";
  documentPreview.className = "";
  documentPreview.innerHTML = `
    <article class="approval-card">
      <div class="card-head">
        <div>
          <p class="eyebrow">Vérification H-KIDS</p>
          <h3>${escapeHtml({ invoice: "Facture", purchase_order: "Bon de commande" }[document.documentType] ?? "Bon de livraison")} ${escapeHtml(document.documentNumber)}</h3>
        </div>
        <span class="tag">${escapeHtml(payload.status)}</span>
      </div>
      <ul class="summary-list">
        <li><strong>Type de document</strong><span>${escapeHtml(document.documentType)}</span></li>
        <li><strong>Numéro</strong><span>${escapeHtml(document.documentNumber)}</span></li>
        <li><strong>Date</strong><span>${escapeHtml(document.date)}</span></li>
        ${document.deliveryNoteReference ? `<li><strong>Référence BL</strong><span>${escapeHtml(document.deliveryNoteReference)}</span></li>` : ""}
        ${document.object ? `<li><strong>Objet</strong><span>${escapeHtml(document.object)}</span></li>` : ""}
        <li><strong>Client</strong><span>${escapeHtml(document.client.name)}</span></li>
        <li><strong>Adresse</strong><span>${escapeHtml(document.client.address)}</span></li>
      </ul>
      ${payload.discountApproval ? `<p class="progress-label late">Remise de ${escapeHtml(String(payload.discountApproval.percent))} % : au-delà de votre seuil de ${escapeHtml(String(payload.discountApproval.limit))} %, ce document attendra l'accord de la direction (Validations) avant d'être émis.</p>` : ""}
      <table class="document-table">
        <thead><tr>${
          invoice
            ? "<th>Désignation</th><th>Qté</th><th>Unité</th><th>PU HT</th><th>TVA</th><th>PU TTC</th><th>Total HT</th><th>Total TTC</th>"
            : "<th>Désignation</th><th>Qté</th><th>Prix unitaire HT</th><th>Montant HT</th>"
        }</tr></thead>
        <tbody>${documentLineRows(document.items, invoice ? 8 : 4, (item) => `
          ${invoice ? `
            <tr>
              <td>${escapeHtml(item.designation)}</td>
              <td>${escapeHtml(String(item.quantity))}</td>
              <td>${escapeHtml(item.unit)}</td>
              <td>${escapeHtml(formatDh(item.unitPriceHt))}</td>
              <td>${escapeHtml(formatDh(item.tva))}</td>
              <td>${escapeHtml(formatDh(item.unitPriceTtc))}</td>
              <td>${escapeHtml(formatDh(item.amountHt))}</td>
              <td>${escapeHtml(formatDh(item.totalTtc))}</td>
            </tr>
          ` : `
            <tr${item.option ? ' class="doc-option"' : ""}>
              <td>${escapeHtml(lineDesignation(item))}</td>
              <td>${escapeHtml(lineQuantity(item))}</td>
              <td>${escapeHtml(formatDh(item.unitPriceHt))}</td>
              <td>${escapeHtml(formatDh(item.amountHt))}</td>
            </tr>
          `}
        `)}</tbody>
      </table>
      <ul class="summary-list">
        <li><strong>Total HT</strong><span>${escapeHtml(formatDh(document.totals.totalHt))}</span></li>
        <li><strong>TVA</strong><span>${escapeHtml(formatDh(document.totals.tva))}</span></li>
        <li><strong>${document.totals.optionsHt !== undefined ? "Total TTC sans option" : "Total TTC"}</strong><span>${escapeHtml(formatDh(document.totals.totalTtc))}</span></li>
        ${optionTotals(document.totals, "summary")}
        <li><strong>Conditions de paiement</strong><span>${escapeHtml(document.payment.terms)}</span></li>
        ${(document.payment.instalments ?? []).map((instalment) => `<li><strong>${escapeHtml(`${instalment.percent} % ${instalment.due}`)}</strong><span>${escapeHtml(formatDh(instalment.amount))}</span></li>`).join("")}
        ${document.payment.method ? `<li><strong>Moyen de paiement</strong><span>${escapeHtml(document.payment.method)}</span></li>` : ""}
        ${document.note ? `<li><strong>Note</strong><span>${escapeHtml(document.note)}</span></li>` : ""}
        ${(document.specifications ?? []).length > 0 ? `<li><strong>Caractéristiques</strong><span>${document.specifications.map(escapeHtml).join("<br>")}</span></li>` : ""}
        ${document.referenceImage ? `<li><strong>Visuel</strong><span><img src="${escapeHtml(document.referenceImage)}" alt="Visuel de référence" style="max-width:160px;max-height:160px"></span></li>` : ""}
      </ul>
      <div class="actions">
        <button type="button" id="document-generate">Valider et générer</button>
      </div>
      <div id="document-files"></div>
    </article>
  `;
  documentPreview.querySelector("#document-generate").addEventListener("click", generateCompanyDocument);
}

async function generateCompanyDocument() {
  if (!lastDocumentPreview) {
    return;
  }
  documentState.textContent = "Génération en cours...";
  const filesTarget = documentPreview.querySelector("#document-files");
  try {
    const payload = await postJson("/api/documents/generate", {
      ...collectDocumentInput(),
      previewToken: lastDocumentPreview.previewToken,
      userConfirmation: true
    });
    // Past the person's discount limit, the direction decides first.
    if (payload.status === "pending_approval") {
      documentState.textContent = payload.message;
      filesTarget.innerHTML = `<p class="muted">${escapeHtml(payload.message)}</p>`;
      showToast(payload.message, "warn");
      return;
    }
    filesTarget.innerHTML = `
      <ul class="summary-list">
        <li><strong>PDF</strong><button type="button" class="link-button" data-download-url="${escapeHtml(payload.files.pdf.downloadUrl)}" data-download-name="${escapeHtml(payload.files.pdf.name)}">${escapeHtml(payload.files.pdf.name)}</button></li>
        <li><strong>Word</strong><button type="button" class="link-button" data-download-url="${escapeHtml(payload.files.docx.downloadUrl)}" data-download-name="${escapeHtml(payload.files.docx.name)}">${escapeHtml(payload.files.docx.name)}</button></li>
      </ul>
    `;
    filesTarget.querySelectorAll("[data-download-url]").forEach((button) => {
      button.addEventListener("click", async () => {
        try {
          await downloadGeneratedDocument(button.dataset.downloadUrl, button.dataset.downloadName);
        } catch (error) {
          documentState.textContent = error.message;
        }
      });
    });
    documentState.textContent = "Document généré.";
    setDocumentStep(3);
    showToast("PDF et Word générés.");
  } catch (error) {
    filesTarget.innerHTML = card("Erreur génération", escapeHtml(error.message), "warning");
    documentState.textContent = error.message;
  }
}

// A download link cannot carry the bearer token, so a plain <a href> answered
// 401. The button fetches with the header, then hands the blob to the browser.
async function downloadGeneratedDocument(url, name) {
  const response = await fetch(url, { headers: await authHeaders() });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload.error ?? "Le telechargement a echoue.");
  }

  const objectUrl = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(objectUrl);
}

function formatDh(value) {
  return `${new Intl.NumberFormat("fr-FR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(Number(value)).replace(/\u202f/g, " ")} DH`;
}

// An amount that never breaks across two lines.
function formatDhNbsp(value) {
  return formatDh(value).replace(/ /g, "\u00a0");
}

// For a tile read at a glance: whole dirhams.
function formatShortDh(value) {
  return `${new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 }).format(Number(value)).replace(/[\u202f ]/g, "\u00a0")}\u00a0DH`;
}

// The cockpit is one page with several views. The view is kept in the URL hash
// so a reload, or a link sent to a colleague, lands on the same screen.
const COCKPIT_VIEWS = Object.freeze({
  director: "Briefing du jour",
  approvals: "Validations",
  plans: "Plans d'action",
  cash: "Caisse",
  whatsapp: "WhatsApp Business",
  orders: "Carnet d'atelier",
  improvement: "Amélioration continue",
  documents: "Documents H-KIDS",
  quotes: "Préparation de devis",
  file: "Dossier commercial",
  team: "Équipe IA",
  hr: "Équipe RH",
  admin: "Administratif",
  clients: "Clients et prospects",
  company: "Paramètres de l'entreprise",
  stock: "Stock des matières",
  saas: "Abonnements"
});

// On a phone the tab bar keeps the four views of every day; the others open
// from « Plus », which stays lit while one of them is shown. The cash of the
// day is on the briefing's first card.
const SHEET_VIEWS = Object.freeze(["cash", "saas", "whatsapp", "improvement", "stock", "hr", "clients", "admin", "team", "company", "documents", "quotes", "file"]);
const moreButton = document.querySelector("#more-button");
const moreSheet = document.querySelector("#more-sheet");

function toggleMoreSheet(open) {
  moreSheet.hidden = !open;
  moreButton.setAttribute?.("aria-expanded", String(open));
}

moreButton.addEventListener("click", (event) => {
  event.stopPropagation?.();
  toggleMoreSheet(moreSheet.hidden);
});
globalThis.addEventListener?.("click", (event) => {
  if (!moreSheet.hidden && !event.target.closest?.("#more-sheet")) {
    toggleMoreSheet(false);
  }
});

// A long view names its parts at its head: a press goes to the part, and the
// part being read stays marked while the page scrolls. Only the parts shown
// to this person are named.
const companyNav = document.querySelector("#company-nav");
let sectionWatch = null;
function renderSectionNav(nav) {
  const parts = [...(nav?.parentElement?.querySelectorAll?.(":scope > [data-nav]") ?? [])].filter((part) => !part.hidden);
  if (!nav) {
    return;
  }
  nav.hidden = parts.length < 3;
  nav.innerHTML = nav.hidden ? "" : parts.map((part, index) => `<button type="button" class="chip" data-part="${index}"${index === 0 ? " aria-current=\"true\"" : ""}>${escapeHtml(part.dataset.nav)}</button>`).join("");
  const mark = (index) => nav.querySelectorAll("[data-part]").forEach((button) => {
    if (Number(button.dataset.part) === index) {
      button.setAttribute("aria-current", "true");
      // Brought into the list's own width, without moving the page.
      if (button.offsetLeft < nav.scrollLeft || button.offsetLeft + button.offsetWidth > nav.scrollLeft + nav.clientWidth) {
        nav.scrollLeft = button.offsetLeft - 8;
      }
    } else {
      button.removeAttribute("aria-current");
    }
  });
  nav.onclick = (event) => {
    const button = event.target.closest?.("[data-part]");
    if (button) {
      parts[Number(button.dataset.part)]?.scrollIntoView?.({ behavior: "smooth", block: "start" });
    }
  };
  // The part being read is the last one whose head has passed under the list.
  sectionWatch = () => {
    if (nav.hidden || nav.parentElement?.hidden) {
      return;
    }
    const line = (nav.getBoundingClientRect?.().bottom ?? 0) + 40;
    mark(Math.max(0, parts.findLastIndex((part) => part.getBoundingClientRect().top <= line)));
  };
  sectionWatch();
}
// One listener for the page: it follows whichever list was drawn last.
let sectionFrame = 0;
globalThis.addEventListener?.("scroll", () => {
  if (sectionWatch && sectionFrame === 0 && typeof globalThis.requestAnimationFrame === "function") {
    sectionFrame = globalThis.requestAnimationFrame(() => {
      sectionFrame = 0;
      sectionWatch?.();
    });
  }
}, { passive: true });

function showView(name) {
  const view = Object.hasOwn(COCKPIT_VIEWS, name ?? "") ? name : "director";
  shownView = view;
  // Le Gérant's button rests on the briefing, where his conversation is.
  gerantButton.hidden = view === "director";
  moreButton.dataset.active = String(SHEET_VIEWS.includes(view));
  toggleMoreSheet(false);
  if (view === "director") {
    // The conversation goes back to its place, and the brief follows the books.
    closeGerant();
    if (briefView.stale) {
      refreshBrief();
    }
  }
  if (view === "plans") {
    refreshPlans();
  }
  if (view === "orders") {
    refreshOrders();
  }
  if (view === "cash") {
    refreshCash();
  }
  if (view === "improvement") {
    refreshImprovement();
  }
  if (view === "whatsapp") {
    refreshWhatsApp();
    refreshEmail().then(refreshEmailInbox);
  }
  if (view === "team") {
    refreshTeam();
  }
  if (view === "hr") {
    refreshHr();
  }
  if (view === "admin") {
    refreshAdmin();
  }
  if (view === "clients") {
    refreshClients();
  }
  if (view === "company") {
    // The parts a person may see are known once these have answered.
    Promise.allSettled([refreshCompany(), refreshRights(), refreshOnboarding()]).then(() => renderSectionNav(companyNav));
    renderSectionNav(companyNav);
  }
  if (view === "stock") {
    refreshStock();
  }
  if (view === "saas") {
    refreshSaas();
  }
  if (view === "documents") {
    refreshRegister();
  }
  // The company's plans, read again when a form that offers them opens.
  if (view === "documents" || view === "file") {
    loadPaymentPlans();
  }
  document.querySelector("#director-title").textContent = viewTitle(cockpitLanguage, view, COCKPIT_VIEWS[view]);
  // A view opens at its top, not where the previous one was left scrolled.
  if (document.querySelector(`[data-view-panel="${view}"]`)?.hidden === true) {
    globalThis.scrollTo?.({ top: 0, behavior: "instant" });
  }
  document.querySelectorAll("[data-view-panel]").forEach((panel) => {
    panel.hidden = panel.dataset.viewPanel !== view;
  });
  document.querySelectorAll("[data-view]").forEach((button) => {
    if (button.dataset.view === view) {
      button.setAttribute("aria-current", "page");
    } else {
      button.removeAttribute("aria-current");
    }
  });
  if (globalThis.location && globalThis.location.hash !== `#${view}`) {
    globalThis.history?.replaceState?.(null, "", `#${view}`);
  }
}

document.querySelectorAll("[data-view]").forEach((button) => {
  button.addEventListener("click", () => showView(button.dataset.view));
});
globalThis.addEventListener?.("hashchange", () => showView(globalThis.location.hash.slice(1)));

// --- Le Gérant from every view ---------------------------------------------------
// The conversation lives on the briefing. From another view its button opens
// it beside the page one is on: the same conversation, moved into a panel and
// put back when the panel closes or the briefing opens — one thread, one
// composer, nothing to keep in step.
const gerantButton = document.querySelector("#gerant-open");
const gerantPanel = document.querySelector("#gerant-panel");
const gerantSlot = document.querySelector("#gerant-slot");
const conversationSection = document.querySelector(".conversation");
const briefingGrid = document.querySelector(".briefing-grid");
const gerantDock = { open: false };

function openGerant() {
  // On the briefing the conversation is on the page. And without the AI model
  // the answer is the briefing's own report: it is read there.
  if (shownView === "director" || !agentState.enabled) {
    if (shownView !== "director") {
      showView("director");
    }
    messageInput.scrollIntoView?.({ block: "center", behavior: "smooth" });
    messageInput.focus({ preventScroll: true });
    return;
  }
  if (!gerantDock.open) {
    gerantSlot.append(conversationSection);
    gerantPanel.hidden = false;
    gerantDock.open = true;
    gerantButton.setAttribute("aria-expanded", "true");
    document.documentElement.dataset.gerant = "open";
    // The conversation where it was left: at its last words.
    agentThread.lastElementChild?.scrollIntoView?.({ block: "end" });
  }
  messageInput.focus();
}

function closeGerant({ refocus = false } = {}) {
  if (!gerantDock.open) {
    return;
  }
  briefingGrid.insertBefore(conversationSection, briefingGrid.firstElementChild);
  gerantPanel.hidden = true;
  gerantDock.open = false;
  gerantButton.setAttribute("aria-expanded", "false");
  delete document.documentElement.dataset.gerant;
  if (refocus) {
    gerantButton.focus();
  }
}

// A request written for Le Gérant: the person reads it, changes it, sends it.
function writeToGerant(text) {
  openGerant();
  messageInput.value = text;
}

gerantButton.addEventListener("click", () => openGerant());
document.querySelector("#gerant-close").addEventListener("click", () => closeGerant({ refocus: true }));

// "/" anywhere outside a field writes to Le Gérant, as in most command bars:
// on the briefing in its composer, elsewhere in the panel beside the page.
globalThis.addEventListener?.("keydown", (event) => {
  const target = event.target;
  const typing = target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
  if (event.key === "Escape" && !moreSheet.hidden) {
    toggleMoreSheet(false);
    moreButton.focus?.();
  }
  if (event.key === "Escape" && gerantDock.open && !document.querySelector("dialog[open]")) {
    closeGerant({ refocus: true });
  }
  if (event.key === "/" && !typing) {
    event.preventDefault();
    openGerant();
  }
});

// The greeting follows the hour, and the date is the leader's own day.
function renderGreeting(now = new Date()) {
  const hour = now.getHours();
  const greeting = hour < 5 || hour >= 18 ? "Bonsoir" : "Bonjour";
  document.querySelector("#greeting").textContent = `${greeting}, que souhaitez-vous faire ?`;
  document.querySelector("#today-label").textContent = new Intl.DateTimeFormat("fr-FR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric"
  }).format(now);
}

// Theme: follows the system by default; the button cycles system, light and
// dark, and the choice is remembered on this browser only.
const THEMES = Object.freeze([
  { id: "system", label: "Thème : système", icon: "monitor" },
  { id: "light", label: "Thème : clair", icon: "sun" },
  { id: "dark", label: "Thème : sombre", icon: "moon" }
]);

function readStoredTheme() {
  try {
    return globalThis.localStorage?.getItem("cockpitTheme") ?? "system";
  } catch {
    return "system";
  }
}

function applyTheme(id) {
  const theme = THEMES.find((entry) => entry.id === id) ?? THEMES[0];
  const root = document.documentElement;
  if (root) {
    if (theme.id === "system") {
      delete root.dataset.theme;
    } else {
      root.dataset.theme = theme.id;
    }
  }
  document.querySelector("#theme-label").textContent = theme.label;
  document.querySelector("#theme-icon").setAttribute?.("href", `#i-${theme.icon}`);
  // The button shows the icon alone: its name is said on hover.
  document.querySelector("#theme-toggle").title = `${theme.label} — cliquer pour changer`;
  try {
    globalThis.localStorage?.setItem("cockpitTheme", theme.id);
  } catch {
    // Storage may be blocked; the theme still applies for this visit.
  }
  return theme.id;
}

let currentTheme = "system";
document.querySelector("#theme-toggle").addEventListener("click", () => {
  const index = THEMES.findIndex((entry) => entry.id === currentTheme);
  currentTheme = applyTheme(THEMES[(index + 1) % THEMES.length].id);
});

// --- commercial file ---------------------------------------------------------
//
// A presentation layer and nothing else. Every amount shown here comes from the
// API answer; this file never adds, multiplies or takes a percentage, and it
// never sends anything to a customer.
const fileForm = document.querySelector("#file-form");
const fileClient = document.querySelector("#file-client");
const fileAddress = document.querySelector("#file-address");
const fileDate = document.querySelector("#file-date");
const filePaymentMethod = document.querySelector("#file-payment-method");
const filePaymentRule = document.querySelector("#file-payment-rule");
const fileDiscountPercent = document.querySelector("#file-discount-percent");
const fileDiscountLines = document.querySelector("#file-discount-lines");
const fileItems = document.querySelector("#file-items");
const fileState = document.querySelector("#file-state");
const fileSummary = document.querySelector("#file-summary");
const fileDeliverables = document.querySelector("#file-deliverables");
const fileMissing = document.querySelector("#file-missing");
const fileFiles = document.querySelector("#file-files");

fileForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  await describeCommercialFile();
});

// The exact body the API expects, so a render request repeats the file the user
// just read rather than a second version of it.
function collectCommercialFileInput() {
  const percent = Number(fileDiscountPercent.value);
  const indexes = fileDiscountLines.value
    .split(",")
    .map((value) => Number(value.trim()))
    .filter((value) => Number.isInteger(value));

  return {
    client: { name: fileClient.value, address: fileAddress.value },
    items: JSON.parse(fileItems.value),
    paymentMethod: filePaymentMethod.value,
    paymentScheduleRuleId: filePaymentRule.value || null,
    dates: { quoteDate: fileDate.value },
    // A discount is sent only when one was asked for. An empty field is not a
    // discount of zero, and an unnamed line is not every line.
    discount: Number.isFinite(percent) && percent > 0 && indexes.length > 0
      ? { percent, appliesToIndexes: indexes, label: "Remise exceptionnelle" }
      : null
  };
}

async function describeCommercialFile() {
  fileState.textContent = "Consultation du dossier...";
  try {
    const payload = await postJson("/api/commercial-files/preview", collectCommercialFileInput());
    renderCommercialFile(payload);
    fileState.textContent = "Dossier consulté.";
  } catch (error) {
    fileSummary.className = "";
    fileSummary.innerHTML = card("Erreur dossier", escapeHtml(error.message), "warning");
    fileDeliverables.innerHTML = "";
    fileMissing.innerHTML = "";
    fileFiles.innerHTML = "";
    fileState.textContent = error.message;
  }
}

function renderCommercialFile(payload) {
  const totals = payload.file.totals;
  fileSummary.className = "";
  fileSummary.innerHTML = `
    <ul class="summary-list">
      ${totals.totalDiscount > 0 ? `<li><strong>Total brut HT</strong><span>${escapeHtml(formatDh(totals.totalBrutHt))}</span></li>` : ""}
      ${totals.totalDiscount > 0 ? `<li><strong>Remise</strong><span>${escapeHtml(formatDh(totals.totalDiscount))}</span></li>` : ""}
      <li><strong>Total HT</strong><span>${escapeHtml(formatDh(totals.totalHt))}</span></li>
      <li><strong>TVA</strong><span>${escapeHtml(formatDh(totals.tva))}</span></li>
      <li><strong>Total TTC</strong><span>${escapeHtml(formatDh(totals.totalTtc))}</span></li>
    </ul>
    ${renderCommercialSchedule(payload.file.schedule)}
  `;
  renderCommercialDeliverables(payload.deliverables);
  renderCommercialMissingInformation(payload.missingInformation);
  fileFiles.innerHTML = "";
}

function renderCommercialSchedule(schedule) {
  if (!schedule) {
    return card("Échéancier", "Aucun échéancier choisi pour ce dossier.", "warning");
  }
  return `
    <h3>Échéancier</h3>
    <ul class="summary-list">
      ${schedule.installments.map((entry) => `
        <li>
          <strong>${escapeHtml(String(entry.percent))} %</strong>
          <span>${escapeHtml(formatDh(entry.amountTtc))}</span>
          <span class="muted">${escapeHtml(entry.condition)}</span>
        </li>
      `).join("")}
    </ul>
  `;
}

// Client-facing and internal are kept visibly apart: the point of the split is
// that nobody sends an internal working paper to a customer by accident.
function renderCommercialDeliverables(deliverables) {
  const group = (audience) => deliverables
    .filter((entry) => entry.audience === audience)
    .map((entry) => `
      <li>
        <strong>${escapeHtml(entry.label)}</strong>
        <span class="tag ${entry.audience === "client" ? "ok" : ""}">${entry.audience === "client" ? "CLIENT" : "INTERNE"}</span>
        ${entry.audienceConfirmed ? "" : '<span class="tag warning">destinataire à confirmer</span>'}
        ${entry.rendering.available
          ? `<button type="button" class="secondary" data-render="${escapeHtml(entry.kind)}">Générer</button>`
          : `<span class="muted">${escapeHtml(entry.rendering.reason)}</span>`}
      </li>
    `).join("");

  fileDeliverables.innerHTML = `
    <h3>Documents client</h3>
    <ul class="summary-list">${group("client")}</ul>
    <h3>Livrables internes</h3>
    <ul class="summary-list">${group("internal")}</ul>
  `;

  fileDeliverables.querySelectorAll("[data-render]").forEach((button) => {
    button.addEventListener("click", () => generateCommercialDeliverable(button.dataset.render));
  });
}

// Reported, never filled in.
function renderCommercialMissingInformation(missing) {
  if (!missing || missing.length === 0) {
    fileMissing.innerHTML = "";
    return;
  }
  fileMissing.innerHTML = `
    <h3>Informations manquantes</h3>
    <ul class="summary-list">
      ${missing.map((entry) => `
        <li>
          <strong>${escapeHtml(entry.label)}</strong>
          <span class="muted">${escapeHtml(entry.message)}</span>
          ${entry.critical ? '<span class="tag warning">bloquante</span>' : ""}
        </li>
      `).join("")}
    </ul>
  `;
}

async function generateCommercialDeliverable(deliverable) {
  fileState.textContent = "Génération en cours...";
  try {
    const payload = await postJson("/api/commercial-files/render", {
      ...collectCommercialFileInput(),
      deliverable
    });
    fileFiles.innerHTML = `
      <h3>${escapeHtml(payload.deliverable.label)}</h3>
      <ul class="summary-list">
        ${["pdf", "docx"].map((format) => `
          <li>
            <strong>${format.toUpperCase()}</strong>
            <button type="button" class="link-button" data-download-url="${escapeHtml(payload.files[format].downloadUrl)}" data-download-name="${escapeHtml(payload.files[format].name)}">${escapeHtml(payload.files[format].name)}</button>
          </li>
        `).join("")}
      </ul>
    `;
    fileFiles.querySelectorAll("[data-download-url]").forEach((button) => {
      button.addEventListener("click", async () => {
        try {
          await downloadGeneratedDocument(button.dataset.downloadUrl, button.dataset.downloadName);
        } catch (error) {
          fileState.textContent = error.message;
        }
      });
    });
    fileState.textContent = "Document généré. Aucun envoi client n'a été effectué.";
  } catch (error) {
    fileFiles.innerHTML = card("Erreur génération", escapeHtml(error.message), "warning");
    fileState.textContent = error.message;
  }
}

// Last, because it is the only part that runs rather than declares. It used to
// sit above the declarations, where the top level await suspended evaluation
// before let apiToken was reached: refreshApprovals then read a binding still in
// its temporal dead zone and the approvals panel showed
// "Cannot access 'apiToken' before initialization" on every page load.
//
// Function declarations hoist, so the call looked fine; let bindings do not.
// Anything that runs must therefore come after everything it depends on.
showView(globalThis.location?.hash?.slice(1));
currentTheme = applyTheme(readStoredTheme());
// The shell's own behaviours: the menu that folds, the account's menu, the
// command palette. They read the page as it stands and call no route.
initShell();
renderGreeting();
// A cockpit left open overnight still greets with the right day.
setInterval(() => renderGreeting(), 60_000)?.unref?.();
renderAgentRoster([]);
updateOverview({});
// A company that set its own payment plans sees them, and only them, in the
// document forms; the pilot keeps the options written in the page.
async function applyCompanyPaymentPlans() {
  try {
    const response = await fetch("/api/company", { headers: await authHeaders() });
    const company = response.ok ? await response.json() : {};
    const plans = company.paymentPlans ?? null;
    // The « Abonnements » view, on the cockpit that sells the subscriptions; a
    // suspended company is told why nothing can be changed.
    const sells = company.saas === true;
    document.querySelector("#saas-nav").hidden = !sells;
    document.querySelector("#saas-sheet").hidden = !sells;
    document.querySelector("#suspended-banner").hidden = company.suspended !== true;
    applyPublicDemo(company.publicDemo ?? null);
    applyCompanyVatRates(company.vatRates);
    if (sells) {
      refreshSaas();
    }
    if (!Array.isArray(plans) || plans.length === 0) {
      return;
    }
    const options = plans.map((plan) => `<option value="${escapeHtml(plan.id)}"${plan.standard ? " selected" : ""}>${escapeHtml(plan.label)}${plan.standard ? " — standard" : ""}</option>`).join("");
    const documentTerms = document.querySelector("#document-payment-terms");
    if (documentTerms) {
      documentTerms.innerHTML = `<option value="" data-hide-for="purchase_order">Saisie manuelle requise</option>${options}`;
    }
    const fileRule = document.querySelector("#file-payment-rule");
    if (fileRule) {
      fileRule.innerHTML = options;
    }
  } catch {
    // The page's own options stay.
  }
}

// The document form computes with the company's usual rate; the choice shows
// only where its sheet gives another rate than 20 %.
function applyCompanyVatRates(rates) {
  const select = document.querySelector("#document-vat");
  if (!select || !Array.isArray(rates) || rates.length === 0) {
    return;
  }
  select.innerHTML = rates.map((rate) => `<option value="${escapeHtml(String(rate))}">${escapeHtml(String(rate).replace(".", ","))} %</option>`).join("");
  select.closest(".field").hidden = rates.length === 1 && rates[0] === 20;
}

// --- Public demonstration ------------------------------------------------------
// The cockpit of an invented company, open to anyone and read only (the server
// says so with the company, and refuses every change itself). The page tells
// it in a banner, hides the session box — there is no account to manage — and
// offers a short visit of the views (demo-tour.js).
let publicDemo = null;
const DEMO_TOUR_SEEN_KEY = "le-gerant-demo-visite";
const DEMO_REENTRY_KEY = "le-gerant-demo-retour";
const demoTour = { index: 0, signup: null };

function applyPublicDemo(demo) {
  publicDemo = demo && typeof demo === "object" ? demo : null;
  document.querySelector("#demo-banner").hidden = publicDemo === null;
  if (!publicDemo) {
    return;
  }
  document.querySelector("#session-box").hidden = true;
  voicePlaceholder.title = "Dans votre espace, vous pouvez aussi dicter votre demande.";
  demoTour.signup = safeSignupUrl(publicDemo.signupUrl);
  const banner = document.querySelector("#demo-signup");
  banner.hidden = demoTour.signup === null;
  banner.href = demoTour.signup ?? "#";
  document.querySelector("#demo-tour-signup").href = demoTour.signup ?? "#";
  // The visit opens by itself the first time; the banner brings it back.
  let seen = false;
  try {
    seen = globalThis.localStorage?.getItem(DEMO_TOUR_SEEN_KEY) === "1";
  } catch {
    // Private browsing: the visit is offered again, which harms nothing.
  }
  if (!seen) {
    showDemoTour(0);
  }
}

function showDemoTour(index) {
  const step = tourStep(index);
  demoTour.index = step.index;
  showView(step.view);
  document.querySelector("#demo-tour-count").textContent = `Visite guidée · ${step.index + 1} / ${step.count}`;
  document.querySelector("#demo-tour-title").textContent = step.title;
  document.querySelector("#demo-tour-text").textContent = step.text;
  document.querySelector("#demo-tour-back").hidden = step.first;
  document.querySelector("#demo-tour-next").textContent = step.last ? "Terminer" : "Suivant";
  document.querySelector("#demo-tour-signup").hidden = !step.last || demoTour.signup === null;
  document.querySelector("#demo-tour").hidden = false;
}

function closeDemoTour() {
  document.querySelector("#demo-tour").hidden = true;
  try {
    globalThis.localStorage?.setItem(DEMO_TOUR_SEEN_KEY, "1");
  } catch {
    // Private browsing: nothing to remember.
  }
}

// The session of the demonstration ended (it was built again): the page is
// loaded anew and enters the new one by itself. Once a minute at most, so that
// a demonstration that would refuse its own session cannot turn the page in a loop.
function reenterDemo() {
  try {
    const last = Number(globalThis.sessionStorage?.getItem(DEMO_REENTRY_KEY) ?? 0);
    if (Date.now() - last < 60_000) {
      return false;
    }
    globalThis.sessionStorage?.setItem(DEMO_REENTRY_KEY, String(Date.now()));
  } catch {
    return false;
  }
  globalThis.location?.reload?.();
  return true;
}

document.querySelector("#demo-tour-open").addEventListener("click", () => showDemoTour(0));
document.querySelector("#demo-tour-close").addEventListener("click", closeDemoTour);
document.querySelector("#demo-tour-back").addEventListener("click", () => showDemoTour(demoTour.index - 1));
document.querySelector("#demo-tour-next").addEventListener("click", () => (tourStep(demoTour.index).last ? closeDemoTour() : showDemoTour(demoTour.index + 1)));

// --- Rapports de la direction (Briefing view) -------------------------------
// The reports sent each working morning, each Monday and each first working
// day of a month, composed by the server from the books. The direction alone
// sees them, turns each on or off, and looks at one now without sending it.
const reportsPanel = document.querySelector("#reports-panel");
const reportsForm = document.querySelector("#reports-form");
const reportsPreview = document.querySelector("#reports-preview");
const reportsList = document.querySelector("#reports-list");
const REPORT_WHEN = Object.freeze({ jour: "chaque matin ouvrable, sur la veille", semaine: "le lundi, sur la semaine passée", mois: "le premier jour ouvrable, sur le mois passé" });

function reportHtml(report, { open = false, meta = "" } = {}) {
  return `<details class="report-entry"${open ? " open" : ""}><summary><strong>${escapeHtml(report.title)}</strong>${meta ? `<small class="muted">${escapeHtml(meta)}</small>` : ""}</summary>${report.sections.map((section) => `<h3>${escapeHtml(section.title)}</h3><ul>${section.lines.map((line) => `<li>${escapeHtml(line)}</li>`).join("")}</ul>`).join("")}</details>`;
}

async function refreshReports() {
  try {
    const response = await fetch("/api/reports", { headers: await authHeaders() });
    if (response.status === 401 || response.status === 403) {
      reportsPanel.hidden = true;
      return;
    }
    if (!response.ok) {
      throw new Error("Impossible de charger les rapports.");
    }
    renderReports(await response.json());
  } catch (error) {
    reportsPanel.hidden = false;
    reportsList.innerHTML = card("Rapports indisponibles", escapeHtml(error.message), "warning");
  }
}

// The report's options (cahier des charges WhatsApp, section 13: « résumé
// quotidien personnalisable »): its parts, its hour, its form, who gets it.
function reportOptionsHtml({ options, sections, forms, hours, owners, whatsApp }) {
  const chosen = options.recipients;
  const hourOptions = Array.from({ length: hours.last - hours.first + 1 }, (_, index) => hours.first + index);
  return `
    <fieldset class="report-options" data-report-options>
      <legend>Personnaliser le rapport</legend>
      <div class="report-option-row"><span>Parties</span>${Object.entries(sections).map(([id, label]) => `<label class="cash-confidential"><input type="checkbox" data-report-section="${escapeHtml(id)}"${options.sections.includes(id) ? " checked" : ""}><span>${escapeHtml(label)}</span></label>`).join("")}</div>
      <div class="report-option-row">
        <label>Heure d'envoi<select data-report-hour>${hourOptions.map((hour) => `<option value="${hour}"${hour === options.hour ? " selected" : ""}>${hour} h</option>`).join("")}</select></label>
        <label>Forme<select data-report-form>${Object.entries(forms).map(([id, label]) => `<option value="${escapeHtml(id)}"${id === options.form ? " selected" : ""}>${escapeHtml(label)}${id === "court" ? " : ce qui presse, en quelques lignes" : " : toutes les lignes"}</option>`).join("")}</select></label>
      </div>
      <div class="report-option-row"><span>Envoyé à</span>
        <label class="cash-confidential"><input type="radio" name="report-recipients" value="tous"${chosen === "tous" ? " checked" : ""}${whatsApp ? "" : " disabled"}><span>tous les numéros de la direction</span></label>
        ${owners.length > 1 ? owners.map((owner) => `<label class="cash-confidential"><input type="checkbox" data-report-owner="${escapeHtml(owner.number)}"${Array.isArray(chosen) && chosen.includes(owner.number) ? " checked" : ""}${whatsApp ? "" : " disabled"}><span>${escapeHtml(owner.label)}</span></label>`).join("") : ""}
        <label class="cash-confidential"><input type="radio" name="report-recipients" value="cockpit"${chosen === "cockpit" ? " checked" : ""}><span>le cockpit seulement</span></label>
      </div>
    </fieldset>`;
}

async function saveReportOptions(options) {
  const response = await fetch("/api/reports", { method: "PUT", headers: { "content-type": "application/json", ...(await authHeaders()) }, body: JSON.stringify({ options }) });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.error ?? "Le réglage n'a pas été enregistré.");
  }
  return payload;
}

function renderReports(state) {
  const { settings, options, kinds, reports, whatsApp } = state;
  const at = `${options?.hour ?? 8} h`;
  reportsPanel.hidden = false;
  reportsForm.innerHTML = `${Object.entries(kinds).map(([kind, label]) => `<div class="report-kind"><label class="cash-confidential"><input type="checkbox" name="${escapeHtml(kind)}"${settings[kind] ? " checked" : ""}><span>${escapeHtml(label)} <small>${REPORT_WHEN[kind] ?? ""}</small></span></label><button type="button" class="secondary" data-report-preview="${escapeHtml(kind)}">Voir maintenant</button></div>`).join("")}${options ? reportOptionsHtml(state) : ""}<p class="muted text-[12.5px]">${whatsApp && options?.recipients !== "cockpit" ? `Envoyés sur WhatsApp à partir de ${at}, et gardés ici.` : `Gardés ici, à partir de ${at}${whatsApp ? "" : " : WhatsApp n'est pas connecté"}.`}</p>`;
  reportsList.innerHTML = reports.length === 0
    ? `<p class="muted">Aucun rapport envoyé pour l'instant : le premier part au prochain jour ouvrable, à partir de ${escapeHtml(at)}.</p>`
    : `<h3 class="reports-heading">Envoyés</h3>${reports.map((report) => reportHtml(report, { meta: `${formatStamp(report.at)} · ${report.sentBy === "whatsapp" ? "WhatsApp et cockpit" : "cockpit"}` })).join("")}`;
}

reportsForm.addEventListener("change", async (event) => {
  const input = event.target;
  const panel = input.closest?.("[data-report-options]");
  if (panel) {
    const options = {};
    if (input.matches("[data-report-section]")) {
      options.sections = [...panel.querySelectorAll("[data-report-section]:checked")].map((box) => box.dataset.reportSection);
    } else if (input.matches("[data-report-hour]")) {
      options.hour = Number(input.value);
    } else if (input.matches("[data-report-form]")) {
      options.form = input.value;
    } else if (input.matches("[data-report-owner]")) {
      const numbers = [...panel.querySelectorAll("[data-report-owner]:checked")].map((box) => box.dataset.reportOwner);
      options.recipients = numbers.length > 0 ? numbers : "tous";
    } else if (input.name === "report-recipients") {
      options.recipients = input.value;
    }
    try {
      renderReports(await saveReportOptions(options));
      showToast("Rapport personnalisé.");
    } catch (error) {
      showToast(error.message, "warn");
      refreshReports();
    }
    return;
  }
  if (!input.matches("input[type='checkbox']")) {
    return;
  }
  try {
    const response = await fetch("/api/reports", { method: "PUT", headers: { "content-type": "application/json", ...(await authHeaders()) }, body: JSON.stringify({ settings: { [input.name]: input.checked } }) });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload.error ?? "Le réglage n'a pas été enregistré.");
    }
    showToast(input.checked ? "Rapport activé." : "Rapport arrêté : il ne sera plus envoyé.");
    renderReports(payload);
  } catch (error) {
    input.checked = !input.checked;
    showToast(error.message, "warn");
  }
});

reportsForm.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-report-preview]");
  if (!button) {
    return;
  }
  button.disabled = true;
  try {
    const response = await fetch("/api/reports/preview", { method: "POST", headers: { "content-type": "application/json", ...(await authHeaders()) }, body: JSON.stringify({ kind: button.dataset.reportPreview }) });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload.error ?? "Le rapport n'a pas pu être composé.");
    }
    reportsPreview.innerHTML = reportHtml(payload.report, { open: true, meta: "aperçu, non envoyé" });
  } catch (error) {
    showToast(error.message, "warn");
  } finally {
    button.disabled = false;
  }
});

// --- Bilan commercial (Devis view) --------------------------------------------
// The complete report of a period from /api/commercial/report: the totals
// against the period before and the month's target, and one axis at a time.
const salesPeriodForm = document.querySelector("#sales-period");
const salesTiles = document.querySelector("#sales-tiles");
const salesObjective = document.querySelector("#sales-objective");
const salesTargetForm = document.querySelector("#sales-target-form");
const salesAxes = document.querySelector("#sales-axes");
const salesTable = document.querySelector("#sales-table");
const salesHint = document.querySelector("#sales-hint");
const salesView = { data: null, axis: "produit" };

salesPeriodForm.addEventListener("submit", (event) => {
  event.preventDefault();
  refreshSales();
});

salesAxes.addEventListener("click", (event) => {
  const button = event.target.closest("[data-axis]");
  if (button && salesView.data) {
    salesView.axis = button.dataset.axis;
    renderSales(salesView.data);
  }
});

salesTargetForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = new FormData(salesTargetForm);
  try {
    const response = await fetch("/api/commercial/targets", { method: "PUT", headers: { "content-type": "application/json", ...(await authHeaders()) }, body: JSON.stringify({ month: form.get("month"), amount: form.get("amount") }) });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload.error ?? "L'objectif n'a pas été enregistré.");
    }
    showToast(Number(form.get("amount")) > 0 ? "Objectif enregistré." : "Objectif retiré.");
    refreshSales();
  } catch (error) {
    showToast(error.message, "warn");
  }
});

async function refreshSales() {
  try {
    const field = (name) => salesPeriodForm.querySelector?.(`[name='${name}']`)?.value ?? "";
    const query = new URLSearchParams(Object.fromEntries([["from", field("from")], ["to", field("to")]].filter(([, value]) => value)));
    const response = await fetch(`/api/commercial/report${query.size > 0 ? `?${query}` : ""}`, { headers: await authHeaders() });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload.error ?? "Impossible de charger le bilan commercial.");
    }
    salesView.data = payload;
    renderSales(payload);
    salesChart.sales(payload.report);
    // The briefing draws the period the report opens on, not one chosen since.
    const period = `${payload.report?.from}/${payload.report?.to}`;
    dashboardSalesPeriod ??= period;
    if (period === dashboardSalesPeriod) {
      dashboard.sales(payload.report);
    }
  } catch (error) {
    salesTiles.innerHTML = `<p class="muted text-[13px]">${escapeHtml(error.message)}</p>`;
    salesChart.sales(null);
    if (dashboardSalesPeriod === null) {
      dashboard.sales(null);
    }
  }
}

function salesVariation(now, before) {
  if (before === 0) {
    return now === 0 ? "stable" : "nouveau";
  }
  const change = Math.round(((now - before) / before) * 100);
  return `${change >= 0 ? "+" : ""}${change} %`;
}

function renderSales({ report, axes, targets, canDecide }) {
  const fromField = salesPeriodForm.querySelector("[name='from']");
  const toField = salesPeriodForm.querySelector("[name='to']");
  if (fromField && !fromField.value) fromField.value = report.from;
  if (toField && !toField.value) toField.value = report.to;
  const now = report.totals;
  const before = report.previous.totals;
  const percent = (value) => (value === null ? "—" : `${value} %`);
  const tiles = [
    ["Prospects", String(now.prospects), `avant : ${before.prospects}`],
    ["Devis émis", String(now.issued.count), `${formatDh(now.issued.totalTtc)} · avant : ${before.issued.count}`],
    ["Transformation", percent(now.conversion), `avant : ${percent(before.conversion)}`],
    ["CA commandé", formatDh(now.signed.totalTtc), `${now.signed.count} BC · ${salesVariation(now.signed.totalTtc, before.signed.totalTtc)} (avant : ${formatDh(before.signed.totalTtc)})`],
    ["CA facturé", formatDh(now.invoiced.totalTtc), `avoirs déduits · ${salesVariation(now.invoiced.totalTtc, before.invoiced.totalTtc)}`],
    ["CA encaissé", formatDh(now.paid.total), `caisse : acomptes, soldes, comptant · ${salesVariation(now.paid.total, before.paid.total)}`],
    ["Publicité", formatDh(now.adSpend?.total ?? 0), now.adSpend?.total > 0
      ? [now.costPerLead === null ? "" : `${formatDh(now.costPerLead)} par prospect`, now.costPerSale === null ? "" : `${formatDh(now.costPerSale)} par commande`].filter(Boolean).join(" · ") || "rien à diviser sur la période"
      : "dépenses « Publicité et marketing » de la caisse"]
  ];
  salesTiles.innerHTML = tiles.map(([label, value, hint]) => `<div class="pilot-tile">${tileIcon(label)}<span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong><small>${escapeHtml(hint)}</small></div>`).join("")
    + `<p class="pilot-foot muted">Du ${escapeHtml(formatIsoDay(report.from))} au ${escapeHtml(formatIsoDay(report.to))}, comparé au ${escapeHtml(formatIsoDay(report.previous.from))} – ${escapeHtml(formatIsoDay(report.previous.to))}.</p>`;

  salesObjective.hidden = !report.objective;
  if (report.objective) {
    salesObjective.innerHTML = `<strong>Objectif du mois : ${escapeHtml(formatDh(report.objective.target))}</strong> · ${escapeHtml(formatDh(report.objective.achieved))} commandés, soit ${report.objective.percent} %<span class="sales-meter" aria-hidden="true"><span style="width:${Math.min(100, report.objective.percent)}%"></span></span>`;
  }
  salesTargetForm.hidden = !canDecide;
  if (canDecide && !salesTargetForm.contains(document.activeElement)) {
    const month = report.from.slice(0, 7);
    salesTargetForm.querySelector("[name='month']").value = month;
    salesTargetForm.querySelector("[name='amount']").value = targets[month]?.amount ?? "";
  }

  salesAxes.innerHTML = Object.entries(axes).map(([axis, label]) => `<button type="button" role="tab" class="chip" data-axis="${escapeHtml(axis)}" aria-selected="${axis === salesView.axis}">${escapeHtml(label)}</button>`).join("");
  const rows = report.axes[salesView.axis] ?? [];
  salesTable.innerHTML = rows.length === 0
    ? `<p class="muted">Rien à compter sur cette période.</p>`
    : `<div class="answer-table"><table><thead><tr><th>${escapeHtml(axes[salesView.axis])}</th><th class="num">Prospects</th><th class="num">Devis émis</th><th class="num">Transfo.</th><th class="num">CA commandé</th><th class="num">CA facturé</th><th class="num">CA encaissé</th>${salesView.axis === "campagne" ? `<th class="num">Publicité</th><th class="num">Coût / commande</th>` : ""}</tr></thead><tbody>${rows.map((row) => {
        const refs = [...row.issued.refs, ...row.signed.refs, ...row.invoiced.refs, ...row.paid.refs, ...row.lost.refs.map((ref) => `${ref} (perdu)`)];
        const label = refs.length > 0 ? `<details class="sales-refs"><summary>${escapeHtml(row.label)}</summary><small>${escapeHtml([...new Set(refs)].join(" · "))}</small></details>` : escapeHtml(row.label);
        return `<tr><td>${label}</td><td class="num">${row.prospects || "—"}</td><td class="num">${row.issued.count}</td><td class="num">${percent(row.conversion)}</td><td class="num">${escapeHtml(formatDh(row.signed.totalTtc))}</td><td class="num">${escapeHtml(formatDh(row.invoiced.totalTtc))}</td><td class="num">${escapeHtml(formatDh(row.paid.total))}</td>${salesView.axis === "campagne" ? `<td class="num">${row.adSpend?.total > 0 ? escapeHtml(formatDh(row.adSpend.total)) : "—"}</td><td class="num">${row.costPerSale === null || row.costPerSale === undefined ? "—" : escapeHtml(formatDh(row.costPerSale))}</td>` : ""}</tr>`;
      }).join("")}</tbody></table></div>`;
  const unknown = report.unattributed.quotes;
  salesHint.hidden = !["canal", "vendeur", "campagne"].includes(salesView.axis) || unknown.length === 0;
  salesHint.textContent = `Canal non renseigné pour le devis n° ${unknown.slice(0, 8).join(", ")}${unknown.length > 8 ? "…" : ""}. Dites-le au Gérant : « le devis ${unknown[0] ?? "170"} vient d'Instagram, campagne de la rentrée, vendu par Nadia ».`;
}

async function loadPanels() {
  await checkAgentStatus();
  loadAgentPicker();
  await refreshEmail();
  applyCompanyPaymentPlans();
  refreshPlans();
  refreshOrders();
  refreshCash();
  refreshImprovement();
  refreshWhatsApp();
  refreshRegister();
  refreshStock();
  refreshHr();
  refreshAdmin();
  refreshReports();
  refreshSales();
  refreshBrief();
  renderHistory();
  // The view the page was opened on, when it is one the lines above do not
  // load: it asked for its lines before the session was known.
  const open = globalThis.location?.hash?.slice(1);
  if (["clients", "team", "company", "saas"].includes(open)) {
    showView(open);
  }
  await refreshApprovals();
}
// Without a session the page finishes loading behind the sign-in, and the
// panels load once the person has signed in.
if (await ensureSession()) {
  await loadPanels();
} else {
  askLogin().then(async (session) => {
    showSession(session);
    await loadPanels();
  });
}
