import { SPECIALISTS } from "./agent-team.js";
import { TranscriptionError } from "./transcriber.js";
import { LANGUAGES, detectLanguage, languageOfMessages, saidIn, taskIntent, taskWords } from "./languages.js";
import { MAX_CNC_FILE_BYTES, WorkshopError, isCncFileName } from "./workshop-book.js";
import { DOCUMENT_LABELS } from "./document-register.js";
import { MAX_TEXT_LENGTH, WhatsAppCloudError, parseWebhookMessages, parseWebhookStatuses } from "../integrations/whatsapp-cloud.js";
import { taskMessageText } from "./improvement-book.js";

// What happens to a message written to the company's WhatsApp number, by who
// wrote it:
// - the direction (WHATSAPP_OWNER_NUMBERS): it is an order for the Director,
//   exactly as if typed in the cockpit, and the Director's answer goes back on
//   WhatsApp, with its files: a document found in the register, a PDF or an
//   Excel file it made. A document it prepared (a quote, an order, an
//   invoice…) comes as a PDF marked as a preview, and is generated when the
//   direction answers « valide » (« annule » drops it); a message prepared for
//   a client leaves when it answers « envoie ». Nothing is generated or sent
//   without that word, and what is sensitive (an expense to approve, a CNC
//   file, a rule) is still decided in the cockpit;
// - a team member linked to an agent: it is a report. It goes in the team
//   feed, where the Director and that agent read it, and is acknowledged;
// - anyone else (a client, a supplier): it is kept for the cockpit and nobody
//   answers automatically. A person decides.
//
// Tasks (CDC recette scenario 5): the person a task is given to is told, and
// answers « tâche 4 prise en charge », then « tâche 4 résolue : … »; the
// direction is told it is resolved and answers « clôture tâche 4 » (or
// « rouvrir tâche 4 : … »). A grave anomaly is told to the direction at once,
// the others in a summary each morning, and a task past its deadline is
// reminded to its person each day until it is resolved.
//
// The chef de charge and the draughtsman of an order (their numbers are on the
// order, in the design office) report like members of the Production team.
// The chef de charge is told on WhatsApp of each step of their order that
// gets blocked or late, once per anomaly. A G-code or DXF file
// sent by them, by the team or by the direction goes on the order named in its
// caption (« BC 171 »), or on their only order in progress, and waits there for
// the direction's validation, which is told at once.
//
// A voice note from the direction is transcribed and its words are said back
// first: nothing is done before the direction answers « oui », or writes the
// corrected words, which are then read as the order (cahier des charges
// WhatsApp, section 3: « transcrire → afficher et corriger → valider
// l'instruction »). « non » drops it. A voice note from the team is a report:
// transcribed into the feed. A photo or a document from the direction reaches
// the Director as if joined in the cockpit.

// A voice note waiting for the direction's « oui »: one per number, the last
// one heard, and only for two hours: a « oui » sent later goes to the Director
// as any other message.
const HEARD_KEY = "vocal";
const HEARD_MINUTES = 120;
const YES_WORDS = "oui|ouais|ok|okay|d'accord|dac|vas-y|vas y|go|lance|lance-le|c'est bon|c'est ça|exact|parfait|wakha|waxa|iyeh|eyeh|نعم|واخا|إيه|ايه";
const YES = new RegExp(`^\\s*(?:(?:${YES_WORDS})[\\s,.!]*)+$`, "iu");
const NO = /^\s*(?:non|nan|annul(?:e|er|ez)?|laisse tomber|oublie|la|lla|لا)[\s,.!]*$/iu;

// The Director's own limits for what it reads (src/agent/director-agent.js).
const MAX_PHOTO_BYTES = 3 * 1024 * 1024;
const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;
const DOCUMENT_EXTENSIONS = Object.freeze({
  "application/pdf": "pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "text/plain": "txt",
  "text/csv": "csv"
});
// The Director's errors the sender can act on, told word for word.
const TOLD_AS_IS = Object.freeze(["AGENT_FORBIDDEN", "AGENT_NOT_CONFIGURED", "AGENT_MODEL_UNAVAILABLE", "AGENT_PHOTO_INVALID", "AGENT_FILE_INVALID", "AGENT_BUDGET_REACHED"]);

// The direction's word on what waits for it: « valide », « validé »,
// « je valide le devis 172 », « annule », « envoie », « ok envoie le message ».
// After « valide » or « annule » only the document may be named: « valide le
// planning de demain » is a message for the Director. Returns null for
// anything else.
const NAMED = "(?:le|la|les|l|tout|tous|toutes|ce|ces|cette|devis|bons?|de|du|commande|livraison|factures?|avoirs?|re[çc]us?|paiement|documents?|bc|bl|n|no|num[ée]ro|stp|svp|merci|\\d+)";
const AFTER_WORD = `((?:[\\s,.!'°-]+${NAMED})*)[\\s.!]*$`;
const BEFORE_WORD = "^(?:(?:ok|oui|non|c'est bon|d'accord)[\\s,.!]*)?(?:je\\s+|tu peux\\s+)?";
const VALIDATE_WORD = new RegExp(`${BEFORE_WORD}valid(?:ée|é|ez|er|ons|e)${AFTER_WORD}`, "i");
const CANCEL_WORD = new RegExp(`${BEFORE_WORD}annul(?:ée|é|ez|er|e)${AFTER_WORD}`, "i");
const SEND_WORD = new RegExp(`${BEFORE_WORD}envo(?:ie|yer|yez|ies)(?:\\s*-\\s*(?:le|les))?(?:\\s+(?:le|les|l'))?(?:\\s*messages?)?(?:[\\s,.:]+(?:code\\s*:?\\s*)?(\\d{6}))?[\\s.!]*$`, "i");

// « valide 172 482913 »: the document's number, then the six-digit code of the
// direction's authenticator app. A lone number of six digits is the code: the
// documents' numbers are shorter.
export function decisionWord(text) {
  const said = String(text ?? "").trim();
  const validate = VALIDATE_WORD.exec(said);
  const cancel = validate ? null : CANCEL_WORD.exec(said);
  if (validate || cancel) {
    const numbers = ((validate ?? cancel)[1] ?? "").match(/\d+/g) ?? [];
    const codeAt = validate ? numbers.findLastIndex((value) => /^\d{6}$/.test(value)) : -1;
    const rest = numbers.filter((_, index) => index !== codeAt);
    return { action: validate ? "valider" : "annuler", number: rest[0] ?? null, code: codeAt === -1 ? null : numbers[codeAt] };
  }
  // « envoie 482913 »: the code, since a message leaving for a client speaks
  // for the company.
  const send = SEND_WORD.exec(said);
  return send ? { action: "envoyer", number: null, code: send[1] ?? null } : null;
}

// « valide 172 K7QM-4XPA »: a recovery code, which only opens the cockpit.
const RECOVERY_LIKE = /\b[A-Za-z0-9]{4}-[A-Za-z0-9]{4}\b/g;
const VALIDATION_START = /^\W*(?:(?:ok|oui)\W+)?(?:je\s+)?valid/i;
// A document named in a team member's words: devis, BC, commande, facture,
// BL, avoir, with its number.
const OTHER_DOCUMENT = /\b(?:devis|bc|bon de commande|commande|facture|bl|bon de livraison|avoir|chantier)\s*(?:n\s*[°o.]?\s*)?\d{2,6}\b/i;

async function keptFor(write, waits = [500, 2000, 5000]) {
  for (const wait of waits) {
    try {
      return await write();
    } catch {
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
  return write();
}

export function looksLikeRecoveryValidation(text) {
  const said = String(text ?? "");
  return VALIDATION_START.test(said) && [...said.matchAll(RECOVERY_LIKE)].some(([found]) => /[A-Za-z]/.test(found));
}

// « Annule le mouvement 12, il est en double. Code 482913 »: an order to the
// Director that ends with the code of the authenticator app. Only at the end
// and only after the word, so an amount or a phone number is never taken for
// a code.
const ACTION_CODE = /(?:^|[\s,.;:!?])code\s*:?\s*(\d{6})[\s.!]*$/i;
export function actionCode(text) {
  return ACTION_CODE.exec(String(text ?? ""))?.[1] ?? null;
}

// What is kept of a message that carries a code: neither the code of the app
// nor a recovery code is written in the inbox or given to the Director.
export function withoutCode(text) {
  if (typeof text !== "string") {
    return text;
  }
  const word = decisionWord(text);
  let kept = word?.code ? text.replace(new RegExp(`\\b${word.code}\\b`), "••••••") : text;
  const ordered = word ? null : actionCode(kept);
  if (ordered) {
    kept = kept.replace(new RegExp(`${ordered}([\\s.!]*)$`), "••••••$1");
  }
  if (looksLikeRecoveryValidation(kept)) {
    kept = kept.replace(RECOVERY_LIKE, (found) => (/[A-Za-z]/.test(found) ? "••••-••••" : found));
  }
  return kept;
}

// Wrong codes in a row before the number's validations wait, and for how long.
export const MAX_WRONG_CODES = 5;
export const WRONG_CODES_LOCK_MS = 15 * 60 * 1000;

// A document found in the register is sent as a file when the search was
// precise; a longer list is told, for the direction to name the one it wants.
const MAX_FOUND_SENT = 3;

// documents: what the gateway needs to hand files over and to generate what
// the direction validates: previewPdf(prepared), generate(item, { by }),
// issuedPdf(found). Without it, documents wait in the cockpit as before.
// What a held message is about, in the template's {{2}}: « H-KIDS a un
// message pour vous concernant {{2}} ».
const TEMPLATE_SUBJECTS = Object.freeze({
  relance_devis: "votre devis",
  relance_paiement: "votre règlement",
  retard: "votre commande",
  commande_fournisseur: "notre commande",
  sav: "votre demande de service après-vente",
  tache_equipe: "une tâche",
  tache: "une tâche",
  alerte: "une alerte du cockpit",
  reponse: "votre message",
  autre: "votre demande"
});

function firstName(name) {
  return String(name ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
}

// secondFactor: check(number, code) says whether the code is the one of the
// authenticator app of the account linked to this number (WHATSAPP_OWNER_NUMBERS
// « number=account »): "ok", "wrong", "no_account" or "not_enabled". Without it,
// no document is validated on WhatsApp: the number alone never proves who
// validates (CDC section 4).
// identity: of(number) gives the account linked to a number of the direction
// and what its role opens: { active, name, rights, ownership, confidential },
// or null when the number is linked to none. The Director then works within
// that person's rights, as in the cockpit; a number whose account is closed
// gets nothing.
// clients: the clients' sheets (client-book.js); an unknown number that writes
// gets its prospect sheet.
export function createWhatsAppGateway({ config, client, inbox, teamBook, agent, pieces = null, workshop = null, recordFollowUp = null, tasks = null, transcriber = null, documents = null, secondFactor = null, identity = null, clients = null, lines = null, audit = null, suspended = false, halted = async () => false, messageDrafts = null, draftCheck = null, clock = () => new Date(), log = () => {} }) {
  const wrongCodes = new Map();
  // One number's messages are handled in the order they came.
  const lanes = new Map();
  const inLane = (number, task) => {
    const run = (lanes.get(number) ?? Promise.resolve()).then(task, task);
    const settled = run.catch(() => {});
    lanes.set(number, settled);
    settled.then(() => {
      if (lanes.get(number) === settled) {
        lanes.delete(number);
      }
    });
    return run;
  };

  async function teamMemberOf(number) {
    const members = await teamBook.members();
    const found = Object.entries(members).find(([, member]) => member.phone === number);
    return found ? { agent: found[0], member: found[1] } : null;
  }

  // Who this number is on the orders in progress: their chef de charge, their
  // draughtsman. orders: those they draw for.
  async function orderPersonOf(number) {
    if (!workshop) {
      return null;
    }
    const open = (await workshop.book()).filter((order) => !order.finished);
    const orders = open.filter((order) => order.team?.drafterPhone === number);
    const leads = open.filter((order) => order.team?.leadPhone === number);
    if (orders.length === 0 && leads.length === 0) {
      return null;
    }
    return { name: orders[0]?.team.drafter || leads[0]?.team.lead || "Équipe atelier", orders };
  }

  // The company's number a message leaves from (whatsapp-lines.js): the one
  // asked, else the main one; a number suspended or disconnected sends
  // nothing. Without the book of numbers, the number of the configuration.
  async function senderOf(preferred = null) {
    if (!lines) {
      return "";
    }
    try {
      return (await lines.sender(preferred)) ?? "";
    } catch (error) {
      throw new WhatsAppCloudError(error.message, error.code ?? "WHATSAPP_LINE_SUSPENDED");
    }
  }

  // line: the company's number to send from (an answer leaves from the number
  // it answers).
  async function send({ to, text, name = "", by, kind = "autre", line = null }) {
    if (!client) {
      throw new WhatsAppCloudError("L'API WhatsApp Business n'est pas configurée.", "WHATSAPP_NOT_CONFIGURED");
    }
    let from = "";
    try {
      from = await senderOf(line);
      const result = await client.sendText(to, text, { from });
      return await inbox.sent({ number: result.to, name, text: text.slice(0, MAX_TEXT_LENGTH), by, kind, metaId: result.id, line: from || null });
    } catch (error) {
      // Outside the 24-hour window: the approved template tells the person a
      // message waits for them, and the message leaves when they answer.
      if (error?.code === "WHATSAPP_WINDOW_CLOSED" && config.template && typeof client.sendTemplate === "function") {
        return holdBehindTemplate({ to, text, name, by, kind, from });
      }
      if (error instanceof WhatsAppCloudError) {
        await inbox.sent({ number: String(to), name, text, by, kind, status: "failed", error: error.message, line: from || line || null });
      }
      throw error;
    }
  }

  async function holdBehindTemplate({ to, text, name, by, kind, from = "" }) {
    try {
      const result = await client.sendTemplate(to, { parameters: [firstName(name) || "Madame, Monsieur", TEMPLATE_SUBJECTS[kind] ?? "votre demande"], from });
      return await inbox.hold({ number: result.to, name, text: text.slice(0, MAX_TEXT_LENGTH), by, kind, line: from || null });
    } catch (error) {
      if (error instanceof WhatsAppCloudError) {
        await inbox.sent({ number: String(to), name, text, by, kind, status: "failed", error: error.message, line: from || null });
      }
      throw error;
    }
  }

  // The person answered: what was held for them leaves now, oldest first,
  // from the number they answered; kept while that number sends nothing.
  async function deliverHeld(number, line = null) {
    const held = await inbox.heldFor(number);
    if (held.length === 0) {
      return;
    }
    let from;
    try {
      from = await senderOf(line);
    } catch {
      return;
    }
    for (const item of held) {
      try {
        const result = await client.sendText(number, item.text, { from });
        await inbox.release(number, item.id, { status: "sent", metaId: result.id });
        // A task whose message waited behind the template is sent now.
        await tasks?.released?.(item.id, result.id)?.catch?.(log);
      } catch (error) {
        await inbox.release(number, item.id, { status: "failed", error: error.message });
        log(error);
      }
    }
  }

  // A file for this number: a PDF, an Excel export, a G-code.
  async function sendFile({ to, bytes, filename, mimeType = "application/pdf", caption = "", name = "", by = "director", kind = "fichier", line = null }) {
    const text = `[Fichier] ${filename}${caption ? ` — ${caption}` : ""}`;
    let from = "";
    try {
      from = await senderOf(line);
      const result = await client.sendDocument(to, { bytes, filename, mimeType, caption, from });
      return await inbox.sent({ number: result.to, name, text, by, kind, metaId: result.id, line: from || null });
    } catch (error) {
      if (error instanceof WhatsAppCloudError) {
        await inbox.sent({ number: String(to), name, text, by, kind, status: "failed", error: error.message, line: from || line || null });
      }
      throw error;
    }
  }

  // What the Director's answer brings besides its words: the files to send
  // after it, what now waits for the direction's word, and the lines saying so.
  async function deliveryOf(outcome, kept = []) {
    const lines = [];
    const files = [];
    const pending = [];
    const prepared = outcome.documents ?? [];
    if (prepared.length > 0 && documents) {
      for (const entry of prepared) {
        const document = entry.preview.document;
        const label = `${DOCUMENT_LABELS[document.documentType] ?? "Document"} n° ${document.documentNumber}`;
        const total = Number.isFinite(document.totals?.totalTtc) ? formatDh(document.totals.totalTtc) : "";
        pending.push({ key: `document:${document.documentType}:${document.documentNumber}`, kind: "document", number: String(document.documentNumber), label, client: document.client?.name ?? "", total, input: entry.input, replaces: entry.replaces === true });
        files.push({
          load: () => documents.previewPdf(entry),
          filename: `APERCU_${slugOf(label)}.pdf`,
          caption: `Aperçu à valider — ${label}${document.client?.name ? ` — ${document.client.name}` : ""}${total ? ` — ${total} TTC` : ""}`
        });
      }
      lines.push(prepared.length === 1
        ? `${pending[0].label} préparé${pending[0].replaces ? " (correction : l'ancienne version sera archivée)" : ""} : l'aperçu PDF suit. Répondez « valide » pour le générer, ou « annule ».`
        : `${prepared.length} documents préparés (${pending.map((item) => item.label).join(", ")}) : les aperçus PDF suivent. Répondez « valide » pour tout générer, « valide ${pending[0].number} » pour un seul, ou « annule ».`);
      // Said with the preview, not once the code has been typed.
      const missing = prepared[0].preview.companyMissing ?? [];
      if (missing.length > 0) {
        lines.push(`Avant de valider, complétez la fiche de l'entreprise dans le cockpit, vue « Entreprise » : il manque ${missing.join(", ")}.`);
      }
    } else if (prepared.length > 0) {
      lines.push(`${prepared.length} document(s) préparé(s) : à retrouver dans le cockpit.`);
    }

    const drafts = outcome.messages ?? [];
    const sendable = drafts.filter((draft) => draft.phone);
    for (const draft of sendable) {
      const draftNumber = kept.find((entry) => entry.recipient.toLowerCase() === String(draft.recipient).toLowerCase() && entry.kind === draft.kind && (entry.task ?? null) === (draft.task ?? null))?.number ?? null;
      pending.push({ key: `message:${draft.phone}:${draft.kind}`, kind: "message", draftNumber, label: `message pour ${draft.recipient}`, recipient: draft.recipient, phone: draft.phone, messageKind: draft.kind, text: draft.message });
    }
    if (sendable.length > 0) {
      lines.push(...sendable.map((draft) => `Message préparé pour ${draft.recipient} (${draft.phone}) :\n« ${clip(draft.message, 900)} »`));
      lines.push(`Répondez « envoie » suivi du code à 6 chiffres de votre application d'authentification pour ${sendable.length === 1 ? "l'envoyer" : "les envoyer"}, ou « annule ».`);
    }
    if (drafts.length > sendable.length) {
      lines.push(`${drafts.length - sendable.length} message(s) préparé(s) sans numéro connu : à relire et envoyer depuis le cockpit.`);
    }

    const found = outcome.foundDocuments ?? [];
    if (documents && found.length > 0 && found.length <= MAX_FOUND_SENT) {
      for (const entry of found) {
        files.push({
          load: async () => (await documents.issuedPdf(entry))?.bytes ?? null,
          filename: `${slugOf(`${entry.typeLabel} ${entry.number} ${entry.client}`)}.pdf`,
          caption: `${entry.typeLabel} n° ${entry.number} — ${entry.client}${entry.date ? ` — ${entry.date}` : ""}`,
          missing: `Le PDF du ${entry.typeLabel.toLowerCase()} n° ${entry.number} manque au registre.`
        });
      }
    } else if (documents && found.length > MAX_FOUND_SENT) {
      lines.push(`${found.length} documents trouvés : dites-moi lequel vous voulez en PDF (par exemple « envoie-moi le devis ${found[0].number} »).`);
    }

    for (const file of outcome.exports ?? []) {
      files.push({ load: async () => Buffer.from(file.data, "base64"), filename: file.name, mimeType: file.mimeType, caption: file.title ?? "" });
    }
    return { lines, files, pending };
  }

  // The files of an answer, one by one after its words. One that cannot be
  // sent is said, never dropped in silence.
  async function sendFiles(message, files) {
    for (const file of files) {
      try {
        const bytes = await file.load();
        if (!bytes) {
          await reply(message, file.missing ?? `Le fichier « ${file.filename} » est introuvable.`);
          continue;
        }
        await sendFile({ to: message.from, bytes, filename: file.filename, mimeType: file.mimeType ?? "application/pdf", caption: file.caption, name: message.name, line: message.line ?? null });
      } catch (error) {
        log(error);
        await reply(message, `Le fichier « ${file.filename} » n'a pas pu être envoyé${error instanceof WhatsAppCloudError ? ` : ${error.message}` : "."} Vous le retrouvez dans le cockpit.`);
      }
    }
  }

  // Why the code does not let these documents be generated, or null when it
  // does. What waits stays waiting, for the code or for the cockpit.
  // chosen: the documents to validate; null for an order to the Director that
  // ends with a code (« … code 123456 »).
  // drafts: the messages to send (« envoie 123456 »).
  async function refusedCode(number, code, chosen, drafts = null) {
    const example = drafts ? "« envoie 123456 »" : chosen ? `« valide${chosen.length === 1 && chosen[0].number ? ` ${chosen[0].number}` : ""} 123456 »` : "votre demande, terminée par « code 123456 »";
    const nothing = drafts ? "Rien n'a été envoyé." : chosen ? "Rien n'a été généré." : "Rien n'a été fait.";
    const elsewhere = drafts ? "Envoyez depuis le cockpit" : chosen ? "Validez dans le cockpit" : "Passez par le cockpit";
    if (!secondFactor) {
      return drafts ? "L'envoi de messages par WhatsApp n'est pas activé : relisez-les et envoyez-les depuis le cockpit." : chosen ? "La validation des documents par WhatsApp n'est pas activée : validez-les dans le cockpit." : "La validation par code n'est pas activée sur WhatsApp : faites cette action dans le cockpit.";
    }
    const lock = wrongCodes.get(number);
    if (lock?.until && lock.until > clock().getTime()) {
      return `Trop de codes refusés : la validation par WhatsApp est bloquée 15 minutes. ${elsewhere}, ou réessayez plus tard.`;
    }
    if (!code) {
      return `Pour ${drafts ? "envoyer" : "valider"}, ajoutez le code à 6 chiffres de votre application d'authentification : ${example}. ${nothing}`;
    }
    const outcome = await secondFactor.check(number, code);
    if (outcome === "ok") {
      wrongCodes.delete(number);
      return null;
    }
    if (outcome === "no_account") {
      return `Ce numéro n'est relié à aucun compte de la direction : ${elsewhere.toLowerCase()}. ${nothing}`;
    }
    if (outcome === "not_enabled") {
      return `La double authentification n'est pas activée sur votre compte : activez-la dans le cockpit (Sécurité du compte), ou ${drafts ? "envoyez-y le message" : chosen ? "validez-y le document" : "faites-y cette action"}. ${nothing}`;
    }
    const failures = (lock?.failures ?? 0) + 1;
    wrongCodes.set(number, failures >= MAX_WRONG_CODES ? { failures: 0, until: clock().getTime() + WRONG_CODES_LOCK_MS } : { failures, until: null });
    return failures >= MAX_WRONG_CODES
      ? `Code refusé, pour la cinquième fois : la validation par WhatsApp est bloquée 15 minutes. ${nothing}`
      : `Code refusé (déjà utilisé, expiré ou faux) : renvoyez ${example} avec le code affiché maintenant. ${nothing}`;
  }

  // How to give the code, said after the Director's answer when an action
  // waited for it.
  const CODE_HOW = "Pour cette action, renvoyez votre demande en la terminant par « code » suivi du code à 6 chiffres de votre application d'authentification (par exemple : « … code 123456 »). Rien n'a été fait.";

  // The direction's word on what waits for it: « valide 172 123456 »,
  // « envoie », « annule ». Null when the message is something else, or when
  // nothing waits: it then goes to the Director like any other.
  async function directionDecision(message) {
    if (message.type !== "text") {
      return null;
    }
    const word = decisionWord(message.text);
    if (!word) {
      if (looksLikeRecoveryValidation(message.text) && (await inbox.pendingOf(message.from)).some((item) => item.kind === "document")) {
        return { text: "Les codes de secours ne servent qu'à se connecter au cockpit. Pour valider ici, envoyez le code à 6 chiffres de votre application : « valide 123456 ». Rien n'a été généré." };
      }
      return null;
    }
    const waitingItems = await inbox.pendingOf(message.from);
    const { number } = word;
    if (word.action === "annuler") {
      const dropped = number ? waitingItems.filter((item) => item.number === number) : waitingItems;
      if (dropped.length === 0) {
        return null;
      }
      await inbox.removePending(message.from, dropped.map((item) => item.key));
      // A message dropped here is refused in the cockpit's validation centre too.
      for (const item of dropped.filter((entry) => entry.kind === "message" && entry.draftNumber && messageDrafts)) {
        await messageDrafts.refuse(item.draftNumber, { reason: "annulé sur WhatsApp", by: "direction (WhatsApp)" }).catch(() => {});
      }
      return { text: `Abandonné : ${dropped.map((item) => item.label).join(", ")}. Rien n'a été généré ni envoyé.` };
    }
    if (word.action === "envoyer") {
      const drafts = waitingItems.filter((item) => item.kind === "message");
      if (drafts.length === 0) {
        return null;
      }
      // A message to a client engages the company: the number alone does not
      // send it. What waits stays waiting, for the code or for the cockpit.
      const refused = await refusedCode(message.from, word.code, null, drafts);
      if (refused) {
        return { text: refused };
      }
      const lines = [];
      for (const draft of drafts) {
        // The one in the validation centre: its rights read again, and taken
        // once, so a message validated in the cockpit does not leave twice.
        const tracked = Boolean(draft.draftNumber && messageDrafts);
        if (tracked) {
          const refusedDraft = draftCheck ? await draftCheck(draft.draftNumber).catch((error) => error.message) : null;
          if (refusedDraft) {
            lines.push(`Message pour ${draft.recipient} non envoyé : ${refusedDraft}`);
            continue;
          }
          try {
            await messageDrafts.claim(draft.draftNumber, { by: "direction (WhatsApp)" });
          } catch (error) {
            lines.push(`Message pour ${draft.recipient} non envoyé : ${error.message}`);
            continue;
          }
        }
        try {
          const line = await send({ to: draft.phone, text: draft.text, name: draft.recipient, by: "direction (WhatsApp)", kind: draft.messageKind ?? "autre" });
          if (tracked) {
            await messageDrafts.settle(draft.draftNumber, { status: "envoye", by: "direction (WhatsApp)", via: "validé sur WhatsApp", line, permission: word.code ? "Numéro de la direction sur WhatsApp, code de l'application vérifié" : "Numéro de la direction sur WhatsApp" }).catch(log);
          }
          lines.push(`Message envoyé à ${draft.recipient}.`);
        } catch (error) {
          if (tracked) {
            await messageDrafts.settle(draft.draftNumber, { status: "echec", by: "direction (WhatsApp)", error: error.message, unsure: error?.code === "WHATSAPP_SEND_UNSURE", permission: word.code ? "Numéro de la direction sur WhatsApp, code de l'application vérifié" : "Numéro de la direction sur WhatsApp" }).catch(log);
          }
          log(error);
          lines.push(`Message pour ${draft.recipient} non envoyé${error instanceof WhatsAppCloudError ? ` : ${error.message}` : "."}`);
        }
      }
      await inbox.removePending(message.from, drafts.map((draft) => draft.key));
      return { text: lines.join("\n") };
    }
    const waitingDocuments = waitingItems.filter((item) => item.kind === "document");
    const chosen = number ? waitingDocuments.filter((item) => item.number === number) : waitingDocuments;
    if (!documents || chosen.length === 0) {
      return waitingDocuments.length > 0 && number ? { text: `Aucun document n° ${number} n'attend votre validation. En attente : ${waitingDocuments.map((item) => item.label).join(", ")}.` } : null;
    }
    const refused = await refusedCode(message.from, word.code, chosen);
    if (refused) {
      return { text: refused };
    }
    const lines = [];
    const files = [];
    const kept = [];
    for (const item of chosen) {
      const generated = await documents.generate(item, { from: message.from });
      if (!generated.ok) {
        lines.push(`${item.label} non généré : ${generated.erreur}`);
        // Refused for what the direction can put right: it still waits.
        if (generated.keep) {
          kept.push(item.key);
        }
        continue;
      }
      lines.push(`${item.label} généré${item.client ? ` pour ${item.client}` : ""}${item.total ? ` : ${item.total} TTC` : ""}.`);
      files.push({ load: async () => generated.pdf.bytes, filename: generated.pdf.name, caption: `${item.label}${item.client ? ` — ${item.client}` : ""}${item.total ? ` — ${item.total} TTC` : ""}` });
      await teamBook.log({ agent: "director", kind: "document", text: `${item.label}${item.client ? ` pour ${item.client}` : ""} validé par la direction sur WhatsApp et généré.`, ref: `${item.input?.documentType ?? "document"}:${item.number}`, by: "direction (WhatsApp)" }).catch(log);
    }
    await inbox.removePending(message.from, chosen.map((item) => item.key).filter((key) => !kept.includes(key)));
    return { text: lines.join("\n"), files };
  }

  // What the file joined to a message brings: the words of a voice note, a
  // photo or a document for the Director. A file that cannot be read gives a
  // problem to tell the sender, never a guess.
  async function readMedia(message, { forDirector }) {
    const media = message.media;
    if (!media) {
      return {};
    }
    try {
      if (message.type === "audio") {
        if (!transcriber) {
          return { problem: "Je ne peux pas écouter les vocaux : la clé OpenAI n'est pas configurée. Écrivez-moi le message." };
        }
        const file = await client.downloadMedia(media.id);
        const heard = await transcriber.transcribe({ bytes: file.bytes, mimeType: file.mimeType || media.mimeType });
        return heard ? { heard } : { problem: "Je n'ai rien entendu dans ce vocal. Pouvez-vous le refaire ou l'écrire ?" };
      }
      if (!forDirector) {
        return {};
      }
      if (message.type === "image") {
        const file = await client.downloadMedia(media.id, { maxBytes: MAX_PHOTO_BYTES });
        const mimeType = file.mimeType || media.mimeType;
        if (!["image/jpeg", "image/png"].includes(mimeType)) {
          return { problem: "Je ne lis que les photos JPEG ou PNG." };
        }
        return { photos: [`data:${mimeType};base64,${file.bytes.toString("base64")}`] };
      }
      if (message.type === "document") {
        const file = await client.downloadMedia(media.id, { maxBytes: MAX_DOCUMENT_BYTES });
        const name = media.filename || `document.${DOCUMENT_EXTENSIONS[file.mimeType] ?? "pdf"}`;
        return { files: [{ name, data: `data:${file.mimeType || "application/octet-stream"};base64,${file.bytes.toString("base64")}` }] };
      }
      return { problem: "Je ne lis pas les vidéos ni les autocollants. Écrivez-moi le message, ou envoyez une photo." };
    } catch (error) {
      if (error instanceof WhatsAppCloudError || error instanceof TranscriptionError) {
        return { problem: `${error.message} Écrivez-moi le message, ou envoyez la pièce depuis le cockpit.` };
      }
      throw error;
    }
  }

  // The person behind the number: the Director works within the rights of
  // their role, as in the cockpit. A number linked to a closed account gets
  // nothing; a number linked to none is the direction named at installation.
  async function personOf(message) {
    const person = identity ? await identity.of(message.from) : null;
    if (person && !person.active) {
      await reply(message, "Ce numéro est relié à un compte qui n'est plus actif : je ne peux rien faire pour lui. Voyez la direction.");
      return { closed: true };
    }
    return { person };
  }

  // A voice note from the direction: transcribed, said back, and kept until
  // its « oui ». Nothing is asked of the Director yet.
  async function heardFromDirection(message, recorded) {
    const { closed } = await personOf(message);
    if (closed) {
      return;
    }
    const read = await readMedia(message, { forDirector: true });
    if (!read.heard) {
      return reply(message, read.problem ?? "Je n'ai rien entendu dans ce vocal. Pouvez-vous le refaire ou l'écrire ?");
    }
    await inbox.transcribed(recorded.id, read.heard);
    await inbox.addPending(message.from, [{ key: HEARD_KEY, kind: "vocal", label: `le vocal « ${clip(read.heard, 60)} »`, text: read.heard }]);
    const heardIn = detectLanguage(read.heard);
    return reply(message, `J'ai compris${heardIn && heardIn !== "fr" ? ` (${LANGUAGES[heardIn]})` : ""} : « ${clip(read.heard, 900)} »\n\nRépondez « oui » pour que je m'en occupe, ou écrivez la version corrigée. « Non » : je laisse tomber.`);
  }

  // The direction's answer to a voice note said back: « oui » runs it (with
  // the code joined to the « oui », if any), « non » drops it, anything else
  // written replaces it and is read as usual. True when the answer was used.
  async function answerToHeard(message) {
    if (message.type !== "text") {
      return false;
    }
    const waiting = (await inbox.pendingOf(message.from)).find((item) => item.key === HEARD_KEY);
    if (!waiting) {
      return false;
    }
    await inbox.removePending(message.from, [HEARD_KEY]);
    if (Date.parse(waiting.at) < clock().getTime() - HEARD_MINUTES * 60 * 1000) {
      return false;
    }
    const said = withoutCode(message.text);
    if (YES.test(said)) {
      // The journal keeps the transcription as the direction validated it.
      await Promise.resolve(audit?.({ type: "voice_instruction_confirmed", from: message.from, heard: waiting.text, at: waiting.at })).catch(log);
      const code = actionCode(message.text);
      await fromDirection({ ...message, text: code ? `${waiting.text} code ${code}` : waiting.text }, { voice: true });
      return true;
    }
    if (NO.test(said)) {
      await reply(message, "Entendu, je laisse tomber ce vocal. Rien n'a été fait.");
      return true;
    }
    // Other words written in its place: the journal keeps both. A « valide »
    // is about a document that waits, not about the voice note.
    if (!decisionWord(message.text)) {
      await Promise.resolve(audit?.({ type: "voice_instruction_corrected", from: message.from, heard: waiting.text, said, at: waiting.at })).catch(log);
    }
    return false;
  }

  async function fromDirection(message, { voice = false } = {}) {
    const { person, closed } = await personOf(message);
    if (closed) {
      return;
    }
    // An order that ends with « code 123456 »: the code is checked before
    // anything is read or done, and used once.
    const code = message.type === "text" ? actionCode(message.text) : null;
    if (code) {
      const refused = await refusedCode(message.from, code, null);
      if (refused) {
        return reply(message, refused);
      }
    }
    // A voice note comes here only once confirmed (heardFromDirection), its
    // words in place of the « oui »: a photo or a document is read here.
    const read = await readMedia(message, { forDirector: true });
    const typed = voice ? `(Message vocal) ${withoutCode(message.text)}` : withoutCode(message.text);
    const hasContent = typed !== "" || read.photos || read.files;
    if (!hasContent) {
      return reply(message, read.problem ?? "Je n'ai rien trouvé à lire dans ce message.");
    }
    let answer;
    let delivery = { lines: [], files: [], pending: [] };
    try {
      const outcome = await agent.chat({
        message: typed,
        photos: read.photos ?? [],
        files: read.files ?? [],
        conversationId: await inbox.conversationOf(message.from),
        userId: `whatsapp:${message.from}`,
        channel: "whatsapp",
        secondFactor: code ? "verified" : "missing",
        ...(person ? { rights: person.rights ?? null, ownership: person.ownership ?? null, confidential: person.confidential === true, author: person.name ?? "" } : {})
      });
      await inbox.setConversation(message.from, outcome.conversationId);
      // The messages prepared wait in the validation centre as well.
      const kept = messageDrafts && (outcome.messages ?? []).length > 0
        ? await messageDrafts.record(outcome.messages, { origin: "whatsapp", objective: typed, by: person?.name || "direction (WhatsApp)", conversationId: outcome.conversationId ?? null }).catch((error) => {
          log(error);
          return [];
        })
        : [];
      delivery = await deliveryOf(outcome, kept);
      if (outcome.needsCode) {
        delivery.lines.push(CODE_HOW);
      }
      if (delivery.pending.length > 0) {
        await inbox.addPending(message.from, delivery.pending);
      }
      answer = [forWhatsApp(outcome.reply), ...delivery.lines].join("\n\n");
    } catch (error) {
      log(error);
      answer = TOLD_AS_IS.includes(error.code)
        ? error.message
        : "Je n'ai pas pu traiter ce message. Réessayez dans un instant, ou passez par le cockpit.";
    }
    await reply(message, [
      read.problem ?? "",
      answer
    ].filter(Boolean).join("\n\n"));
    await sendFiles(message, delivery.files);
  }

  // The language a number writes in, from its last messages received (the
  // one being handled included): the cockpit answers in it.
  async function languageOf(number, fallback = "fr") {
    const texts = (await inbox.messages({ limit: 500 }))
      .filter((line) => line.number === number && line.direction === "in" && line.text)
      .slice(0, 5)
      .reverse()
      .map((line) => line.text);
    return languageOfMessages(texts) ?? fallback;
  }

  async function fromTeam(message, { agent: agentId, member }, recorded) {
    const label = SPECIALISTS[agentId]?.label ?? agentId;
    const read = await readMedia(message, { forDirector: false });
    if (read.heard) {
      await inbox.transcribed(recorded.id, [read.heard, message.text].filter(Boolean).join("\n\n"));
    }
    const said = [read.heard ? `(vocal) ${read.heard}` : "", message.text].filter(Boolean).join(" — ");
    await teamBook.log({
      agent: agentId,
      kind: "compte_rendu",
      text: `Compte rendu de ${member.name} par WhatsApp : ${said || `(${message.type} sans texte)`}`,
      by: member.name
    });
    const language = await languageOf(message.from);
    const task = await fromTaskWords(said, member.name, message, language);
    // « Relance du devis 170 faite, elle réfléchit » is a follow-up made.
    const quote = /relanc/i.test(said) ? /devis\s*(?:n\s*[°o.]?\s*)?(\d{2,6})(?!\d)/i.exec(said)?.[1] : null;
    const followUp = quote && recordFollowUp ? await recordFollowUp(quote, { note: said, by: member.name }) : null;
    return reply(message, [
      saidIn("recu", language, { name: member.name, label }),
      followUp ? (followUp.ok ? `Relance du devis n° ${quote} enregistrée.` : followUp.erreur) : "",
      task ?? "",
      read.problem && !said ? read.problem : ""
    ].filter(Boolean).join("\n\n"));
  }

  // A machine file: on its order, waiting for the direction. A draughtsman
  // only reaches the orders they draw for.
  async function fromDrafting(message, { name, orders = null }) {
    const named = orderNumberIn(message.text) ?? orderNumberIn(message.media.filename);
    const mine = orders?.map((order) => order.number) ?? null;
    const number = named ?? (mine?.length === 1 ? mine[0] : null);
    if (!number) {
      return reply(message, mine?.length > 1
        ? `Pour quel bon de commande ? Vous dessinez les BC n° ${mine.join(", ")}. Renvoyez le fichier avec « BC ${mine[0]} » en légende.`
        : "Pour quel bon de commande ? Renvoyez le fichier avec « BC 171 » (son numéro) en légende.");
    }
    if (mine && !mine.includes(number)) {
      return reply(message, `Vous n'êtes pas enregistré comme dessinateur du BC n° ${number}. Vos commandes en cours : BC n° ${mine.join(", ")}.`);
    }
    let order;
    try {
      const file = await client.downloadMedia(message.media.id, { maxBytes: MAX_CNC_FILE_BYTES });
      const current = await workshop.order(number);
      await workshop.depositCncFile(number, { content: file.bytes, name: message.media.filename, note: message.text, by: name, technicalSheetId: current?.technicalSheets?.at(-1)?.id, dossierId: current?.fabricationDossiers?.at(-1)?.id });
      order = await workshop.order(number);
    } catch (error) {
      if (error instanceof WorkshopError || error instanceof WhatsAppCloudError) {
        return reply(message, `Fichier non enregistré : ${error.message}`);
      }
      throw error;
    }
    const fileName = order.cnc.at(-1).name;
    await teamBook.log({ agent: "production", kind: "atelier", text: `BC ${number} (${order.client}) — fichier CNC « ${fileName} » reçu de ${name} par WhatsApp, à valider par la direction.`, ref: `bc:${number}`, by: name });
    await reply(message, `Bien reçu, ${name}. « ${fileName} » est enregistré sur le BC n° ${number} (${order.client}). Il attend la validation de la direction ; la découpe commencera après.`);
    // The direction is told at once; a number outside its 24-hour window
    // sees it in the cockpit instead.
    for (const owner of config.ownerNumbers.filter((candidate) => candidate !== message.from)) {
      await send({ to: owner, text: `${name} a envoyé le fichier CNC « ${fileName} » pour le BC n° ${number} (${order.client}) : à valider dans le cockpit, vue Atelier, avant la découpe.`, by: "director", kind: "alerte" }).catch(log);
    }
  }

  // « tâche 4 prise en charge », « je m'en occupe, tâche 4 », « tâche 4
  // résolue : … » from the person it was given to, or the same in Darija
  // (« mohima 4 salat », « ana 3liha, tache 4 »). Returns what to answer.
  //
  // A photo or a document sent with the words is kept as the task's proof.
  // « terminée » needs one: what was done, or the photo; reading a message
  // proves nothing. Only the person the task was given to moves it.
  async function fromTaskWords(said, by, message, language = "fr") {
    let word = tasks ? taskWords(said) : null;
    if (!word && tasks) {
      const free = await freeTaskAnswer(said, by, message, language);
      if (typeof free?.answer === "string") {
        return free.answer;
      }
      word = free?.word ?? null;
    }
    if (!word) {
      return null;
    }
    const { number, action, note } = word;
    if (action === "terminee" && !note && !["image", "document"].includes(message.type)) {
      return saidIn("preuve", language, { number });
    }
    if (action === "bloquee" && !note) {
      return saidIn("bloque_pourquoi", language, { number });
    }
    let proof = null;
    if (["image", "document"].includes(message.type) && message.media && typeof tasks.keepProof === "function") {
      try {
        const file = await client.downloadMedia(message.media.id, { maxBytes: MAX_DOCUMENT_BYTES });
        proof = await tasks.keepProof({ bytes: file.bytes, mimeType: file.mimeType || message.media.mimeType, name: message.media.filename || (message.type === "image" ? "photo" : "document") });
      } catch (error) {
        if (!(error instanceof WhatsAppCloudError) && error?.code !== "TASK_PROOF_TYPE") {
          throw error;
        }
        return `La pièce n'est pas enregistrée : ${error.message} La tâche n° ${number} n'a pas changé ; renvoyez une photo (JPEG ou PNG) ou un PDF.`;
      }
    }
    const result = await tasks.update(number, action, { note, by, proof, from: message.from });
    if (!result.ok) {
      return result.erreur;
    }
    return saidIn(action, language, { number, proof: Boolean(proof) });
  }

  // An answer about a task that does not name it (cahier des charges
  // WhatsApp, P1 « analyse des réponses »): the task is the one whose message
  // was answered with « Répondre », or the person's only task still worked.
  // Sure of it, the status its words say moves it, a question is told to the
  // direction, and anything else is kept on its history. Not sure, a status
  // word asks which task is meant; nothing moves.
  async function freeTaskAnswer(said, by, message, language = "fr") {
    if (typeof tasks.openOf !== "function") {
      return null;
    }
    const replied = message.replyTo && typeof tasks.ofMessage === "function" ? await tasks.ofMessage(message.replyTo) : null;
    const open = await tasks.openOf(message.from);
    // Without « Répondre », words about another document (« commande 165
    // terminée ») are a report, not an answer to the task.
    const elsewhere = !replied && OTHER_DOCUMENT.test(said);
    const sure = replied ?? (open.length === 1 && !elsewhere ? open[0].number : null);
    const intent = taskIntent(said);
    if (!sure) {
      if (intent && open.length > 1 && !elsewhere) {
        const words = { acceptee: "acceptée", en_cours: "en cours", bloquee: "bloquée : …", terminee: "terminée : ce qui a été fait" }[intent.action];
        const choices = open.slice(0, 4).map((task) => `n° ${task.number} (${task.fact.slice(0, 60)})`).join(" ou ");
        return { answer: saidIn("laquelle", language, { choices, example: `${open[0].number} ${words}`, number: open[0].number }) };
      }
      return null;
    }
    if (intent) {
      return { word: { number: String(sure), action: intent.action, note: intent.note } };
    }
    if (!said) {
      return null;
    }
    const question = said.includes("?");
    await tasks.noteReply(sure, `${question ? "Question" : "Réponse"} de ${by} par WhatsApp : « ${said.slice(0, 500)} »`, { by });
    if (question) {
      await toDirection(`${by} pose une question sur la tâche n° ${sure} : « ${said.slice(0, 300)} ». Répondez-lui dans la vue WhatsApp du cockpit.`);
      return { answer: saidIn("question", language, { number: sure }) };
    }
    return { answer: saidIn("rattachee", language, { number: sure }) };
  }

  // The direction's own word on a task: « clôture tâche 4 », « rouvrir tâche
  // 4 : le client rappelle ». Null when the message is not that.
  async function directionTaskWord(message) {
    if (!tasks || message.type !== "text") {
      return null;
    }
    const close = /^\s*(?:je\s+confirme\s+(?:la\s+)?)?(?:cl[ôo]tur|v[ée]rifi)\w*\s+(?:de\s+)?(?:la\s+)?t[âa]che\s*(?:n\s*[°o.]?\s*)?(\d+)\s*[.!]?\s*$/i.exec(message.text);
    const reopen = /^\s*rouvr\w*\s+(?:la\s+)?t[âa]che\s*(?:n\s*[°o.]?\s*)?(\d+)\s*[:,-]?\s*(.*)$/i.exec(message.text);
    if (!close && !reopen) {
      return null;
    }
    const number = (close ?? reopen)[1];
    const result = await tasks.update(number, close ? "cloturer" : "rouvrir", { note: reopen ? reopen[2].trim() : "", by: "direction (WhatsApp)" });
    return result.ok
      ? (close ? `Tâche n° ${number} vérifiée et clôturée.` : `Tâche n° ${number} rouverte : la personne en charge est prévenue.`)
      : result.erreur;
  }

  // To the direction's numbers, or to those of them given (a report's
  // recipients).
  // Meta's receipt: the line, the task and the draft follow it. A message
  // WhatsApp took and could not deliver is told to the direction once, and
  // on the team feed; nothing is sent again by itself.
  async function followReceipt(receipt) {
    const followed = typeof inbox.receipt === "function" ? await inbox.receipt(receipt.metaId, receipt) : null;
    if (tasks?.receipt) {
      await Promise.resolve(tasks.receipt(receipt)).catch(log);
    }
    if (!followed?.failedNow) {
      return;
    }
    const { line } = followed;
    const draft = messageDrafts?.deliveryFailed ? await messageDrafts.deliveryFailed(receipt.metaId, line.error).catch(() => null) : null;
    const who = line.name ? `${line.name} (${line.number})` : line.number;
    const where = draft ? ` Le message n° ${draft.number} attend de nouveau dans « Validations ».` : "";
    await teamBook.log({ agent: "director", kind: "whatsapp", text: `Message non livré à ${who} : ${line.error}${where}`, by: "whatsapp" }).catch(log);
    // A word to the direction, unless the message that failed was its own.
    if (!config.ownerNumbers.includes(line.number) && line.kind !== "alerte") {
      await toDirection(`Message non livré à ${who} : ${line.error}${where}`);
    }
  }

  async function toDirection(text, numbers = null) {
    if (!client) {
      return;
    }
    for (const owner of config.ownerNumbers.filter((number) => !numbers || numbers.includes(number))) {
      await send({ to: owner, text, by: "director", kind: "alerte" }).catch(log);
    }
  }

  async function reply(message, text) {
    try {
      await send({ to: message.from, text, name: message.name, by: "director", kind: "reponse", line: message.line ?? null });
    } catch (error) {
      log(error);
    }
  }

  // A photo, a document or a voice note from a client, a supplier or a
  // stranger (cahier des charges WhatsApp, section 10): downloaded at once —
  // Meta's link lasts a few days — and kept with the exchange's file. What
  // cannot be kept is said on the message, never lost in silence.
  async function keepContactPiece(message, line) {
    try {
      const file = await client.downloadMedia(message.media.id, { maxBytes: pieces.maxBytes });
      await pieces.keep(line.id, { bytes: file.bytes, mimeType: file.mimeType || message.media.mimeType, name: message.media.filename ?? "", type: message.type });
    } catch (error) {
      if (!(error instanceof WhatsAppCloudError)) {
        throw error;
      }
      await pieces.keep(line.id, { error: error.message, type: message.type });
    }
  }

  async function handle(message) {
    // The company's number it came to: one disconnected, or unknown to the
    // cockpit, keeps nothing (only counted); one suspended keeps it, and
    // nothing more is done.
    const line = lines ? await lines.lineOf(message.line) : null;
    if (lines && (!line || line.status === "deconnecte")) {
      if (line) {
        await lines.countIgnored(line.id);
      } else {
        log(new Error(`WhatsApp : message reçu sur un numéro que le cockpit ne connaît pas (${message.line}) : ignoré.`));
      }
      return;
    }
    const lineHeld = line?.status === "suspendu";
    const owner = config.ownerNumbers.includes(message.from);
    const team = owner ? null : await teamMemberOf(message.from);
    const drafter = owner || team ? null : await orderPersonOf(message.from);
    const taskPerson = owner || team || drafter || !tasks ? null : await tasks.personOf(message.from);
    const sender = owner ? "direction" : team || drafter || taskPerson ? "equipe" : "contact";
    // Meta was answered already and sends it only once: a book that does not
    // write for a moment is asked again.
    const recorded = await keptFor(() => inbox.receive({
      metaId: message.id,
      number: message.from,
      name: team?.member.name ?? drafter?.name ?? taskPerson?.name ?? message.name,
      sender,
      agent: team?.agent ?? (drafter ? "production" : taskPerson?.agent ?? null),
      type: message.type,
      text: owner ? withoutCode(message.text) : message.text,
      at: message.at,
      line: line?.id ?? null,
      held: lineHeld
    }));
    // Its file first, even on a suspended number: Meta's link does not wait.
    if (recorded && sender === "contact" && message.media?.id && message.type !== "sticker" && pieces) {
      await keepContactPiece(message, recorded).catch(log);
    }
    // A suspended company keeps what it receives; nothing is written nor asked
    // of the agents from there, as in its cockpit. So does a suspended number.
    if (!recorded || suspended || lineHeld) {
      return;
    }
    // Under the direction's general stop, the messages kept for the 24-hour
    // window stay kept: nothing leaves on its own.
    if (!(await halted())) {
      await deliverHeld(message.from, line?.id ?? null).catch(log);
    }
    if (workshop && message.type === "document" && isCncFileName(message.media?.filename) && (owner || team || drafter?.orders.length > 0)) {
      await fromDrafting(message, { name: owner ? "La direction" : team?.member.name ?? drafter.name, orders: drafter?.orders ?? null });
    } else if (owner && message.type === "audio") {
      await heardFromDirection(message, recorded);
    } else if (owner && await answerToHeard(message)) {
      // The voice note said back was run, or dropped.
    } else if (owner) {
      const word = await directionTaskWord(message);
      const decision = word ? null : await directionDecision(message);
      if (word) {
        await reply(message, word);
      } else if (decision) {
        // The Director did not see this exchange: without it, it believes that
        // a dropped document still waits.
        await agent.remember?.({ conversationId: await inbox.conversationOf(message.from), userId: `whatsapp:${message.from}`, said: withoutCode(message.text), answer: decision.text }).catch(log);
        await reply(message, decision.text);
        await sendFiles(message, decision.files ?? []);
      } else {
        await fromDirection(message);
      }
    } else if (team) {
      await fromTeam(message, team, recorded);
    } else if (drafter) {
      await fromTeam(message, { agent: "production", member: { name: drafter.name } }, recorded);
    } else if (taskPerson) {
      await fromTeam(message, { agent: taskPerson.agent, member: { name: taskPerson.name } }, recorded);
    } else if (clients) {
      // A client or a prospect: its sheet, opened at its first message.
      const opened = await clients.fromWhatsApp(message.from, message.name).catch((error) => {
        log(error);
        return null;
      });
      // The language it writes in, kept on its sheet for the agents.
      if (opened?.client) {
        const seen = await languageOf(message.from, null);
        if (seen) {
          await clients.languageSeen?.(message.from, seen).catch(log);
        }
      }
      if (opened?.created) {
        await teamBook.log({ agent: "commercial", kind: "client", text: `Nouveau contact WhatsApp : fiche C-${String(opened.client.number).padStart(3, "0")} ouverte (${opened.client.name}). Son message attend dans la vue WhatsApp.`, ref: `client:${opened.client.number}`, by: "whatsapp" }).catch(log);
      }
    }
  }

  return Object.freeze({
    configured: Boolean(client),

    // A webhook call. Each message is handled in the background, so Meta gets
    // its answer at once and does not send the call again.
    receive(body) {
      const messages = parseWebhookMessages(body);
      const receipts = parseWebhookStatuses(body);
      return Promise.all([
        ...messages.map((message) => inLane(message.from, () => handle(message).catch(log))),
        ...receipts.map((receipt) => followReceipt(receipt).catch(log))
      ]);
    },

    send,

    // A word for the direction's own numbers: a budget reached, for instance.
    tellDirection: toDirection,

    // The anomalies just found in the workshop book, told to the chef de
    // charge of their order. One without a number is seen in the cockpit
    // only; a message Meta refuses is written to the team feed.
    async alertLeads(anomalies, orders) {
      if (!client) {
        return;
      }
      // Under the general stop nothing leaves on its own: the anomalies stay
      // in the cockpit, and the team feed says they were not sent.
      if (await halted()) {
        const told = anomalies.filter((entry) => entry.source === "atelier");
        if (told.length > 0) {
          await teamBook.log({ agent: "director", kind: "atelier", text: `Arrêt général : ${told.length} alerte${told.length > 1 ? "s" : ""} d'atelier non envoyée${told.length > 1 ? "s" : ""} aux chefs de charge ; à voir dans Amélioration.`, by: "director" }).catch(log);
        }
        return;
      }
      for (const anomaly of anomalies.filter((entry) => entry.source === "atelier")) {
        const order = orders.find((candidate) => String(candidate.number) === anomaly.orderNumber);
        if (!order) {
          continue;
        }
        const { lead = "", leadPhone = "" } = order.team ?? {};
        const what = anomaly.fact.replace(/^BC \S+ \([^)]*\) : /, "");
        // A late delivery is also the Commercial's: the client is to be told.
        if (anomaly.step === "livraison_installation" && anomaly.kind === "retard") {
          const commercial = await teamBook.member("commercial");
          if (commercial?.phone) {
            await send({ to: commercial.phone, text: `Bonjour ${commercial.name}, la livraison du BC n° ${order.number} (${order.client}) est en retard : ${what}. Prévenez le client et convenez d'une nouvelle date avec lui.`, name: commercial.name, by: "director", kind: "alerte" })
              .then(() => teamBook.log({ agent: "commercial", kind: "relance", text: `Retard de livraison du BC ${order.number} signalé par WhatsApp à ${commercial.name}.`, ref: `bc:${order.number}`, by: "director" }))
              .catch(log);
          }
        }
        if (!leadPhone) {
          continue;
        }
        const text = `Bonjour${lead ? ` ${lead}` : ""}, alerte sur le BC n° ${order.number} (${order.client}) dont vous êtes chef de charge : ${what}. Répondez ici avec la cause et la nouvelle date : la direction et l'agent Production seront informés.`;
        try {
          await send({ to: leadPhone, text, name: lead, by: "director", kind: "alerte" });
          await teamBook.log({ agent: anomaly.owner, kind: "atelier", text: `Alerte envoyée par WhatsApp à ${lead || leadPhone} (chef de charge) : ${anomaly.fact}`, ref: `bc:${order.number}`, by: "director" });
        } catch (error) {
          log(error);
          await teamBook.log({ agent: anomaly.owner, kind: "atelier", text: `Alerte non envoyée à ${lead || leadPhone} (chef de charge) : ${error.message}`, ref: `bc:${order.number}`, by: "director" });
        }
      }
    },

    // The quotes with no news for too long: to the person behind the
    // Commercial agent, and to the direction for those twice as late (or all
    // of them when nobody is behind the Commercial). One message each.
    async remindFollowUps(quotes, { days }) {
      if (!client || quotes.length === 0) {
        return;
      }
      const commercial = await teamBook.member("commercial");
      const line = (quote) => `- Devis n° ${quote.number}, ${quote.client}${quote.totalTtc === null ? "" : `, ${formatDh(quote.totalTtc)}`} : ${quote.daysSilent} jours sans nouvelles${quote.followUps.length > 0 ? " (dernière relance le " + frenchDate(quote.followUps.at(-1).day) + ")" : ""}`;
      const late = quotes.filter((quote) => quote.level === 2);
      const toDirection = commercial?.phone ? late : quotes;
      if (commercial?.phone) {
        await send({
          to: commercial.phone,
          text: [`Bonjour ${commercial.name}, devis à relancer :`, ...quotes.map(line), "Une fois la relance faite, répondez ici, par exemple « relance du devis " + quotes[0].number + " faite, le client réfléchit »."].join("\n"),
          name: commercial.name, by: "director", kind: "relance"
        }).catch(log);
      }
      if (toDirection.length > 0) {
        const intro = commercial?.phone
          ? `Relances en retard (sans nouvelles depuis ${days * 2} jours ou plus ; ${commercial.name} a été prévenu(e)) :`
          : `Devis à relancer (sans nouvelles depuis ${days} jours ou plus ; aucun responsable commercial relié) :`;
        for (const owner of config.ownerNumbers) {
          await send({ to: owner, text: [intro, ...toDirection.map(line)].join("\n"), by: "director", kind: "relance" }).catch(log);
        }
      }
      await teamBook.log({ agent: "commercial", kind: "relance", text: `Rappel de relance envoyé par WhatsApp : devis n° ${quotes.map((quote) => quote.number).join(", ")}.`, by: "director" });
    },

    // A grave anomaly, told to the direction as soon as it is found.
    async alertSevere(anomalies) {
      for (const anomaly of anomalies.filter((entry) => entry.severity === "haute")) {
        await toDirection(`Anomalie grave n° ${anomaly.number} : ${anomaly.fact}. Confiez-la en répondant par exemple « assigne l'anomalie ${anomaly.number} à ${SPECIALISTS[anomaly.owner]?.label ?? "la production"} pour le ${frenchDate(inDays(2))} ».`);
      }
    },

    // The task's message, from the company's number: the inbox line it gave
    // (sent, or waiting behind the template), or null.
    async taskAssigned(anomaly) {
      const { task } = anomaly;
      if (!client || !task.phone) {
        return null;
      }
      return send({
        to: task.phone,
        text: taskMessageText(anomaly, [], { language: await languageOf(task.phone) }),
        name: task.person, by: "director", kind: "tache"
      }).catch((error) => {
        log(error);
        return null;
      });
    },

    async taskBlocked(anomaly) {
      await toDirection(`Tâche n° ${anomaly.number} bloquée par ${anomaly.task.blockedBy} : ${anomaly.task.blockedReason} (${anomaly.fact}). Répondez pour décider de la suite, ou voyez la tâche dans le cockpit.`);
    },

    async taskResolved(anomaly) {
      const files = (anomaly.task.proofs ?? []).filter((proof) => proof.file).length;
      await toDirection(`Tâche n° ${anomaly.number} terminée par ${anomaly.task.resolvedBy} : ${anomaly.task.resolution} (${anomaly.fact}).${files > 0 ? ` ${files === 1 ? "Une pièce jointe" : `${files} pièces jointes`} à voir dans le cockpit.` : ""} Après vérification, répondez « clôture tâche ${anomaly.number} », ou « rouvrir tâche ${anomaly.number} : pourquoi ».`);
    },

    // A linked task the cockpit could not prepare: why, and that it waits.
    async linkedTaskStopped(number, line) {
      await toDirection(`Tâche n° ${number} : ${clip(line, 900)} La tâche attend votre décision dans le cockpit, vue « Amélioration ».`);
    },

    async taskReopened(anomaly) {
      const { task } = anomaly;
      if (client && task.phone) {
        await send({ to: task.phone, text: `La direction rouvre la tâche n° ${anomaly.number} (${anomaly.fact}) : ${task.reopenReason}. Répondez « tâche ${anomaly.number} terminée : ce qui a été fait » une fois réglée.`, name: task.person, by: "director", kind: "tache" }).catch(log);
      }
    },

    // The morning summary for the direction.
    async anomalySummary(board, today) {
      const list = (entries, describe) => entries.slice(0, 6).map((anomaly) => `  · n° ${anomaly.number} ${describe(anomaly)}`);
      const short = (anomaly) => clip(anomaly.fact.replace(/^BC \S+ \([^)]*\) : /, `BC ${anomaly.orderNumber} : `), 90);
      // The direction's own instructions are tasks, not anomalies.
      const isTask = (anomaly) => anomaly.source === "instruction";
      const open = board.open.filter((anomaly) => !isTask(anomaly)).length;
      const severe = board.severe.filter((anomaly) => !isTask(anomaly)).length;
      const given = board.open.length - open;
      await toDirection([
        `Résumé des anomalies du ${frenchDate(isoDate(today))} : ${open} ouverte(s)${severe > 0 ? `, dont ${severe} grave(s)` : ""}.${given > 0 ? ` Tâches de vos instructions en cours : ${given}.` : ""}`,
        ...(board.unassigned.length > 0 ? [`- Sans responsable (${board.unassigned.length}) :`, ...list(board.unassigned, short)] : []),
        ...(board.late.length > 0 ? [`- En retard sur l'échéance (${board.late.length}) :`, ...list(board.late, (anomaly) => `${anomaly.task.person || anomaly.task.agent}, prévue le ${frenchDate(anomaly.task.dueDate)}`)] : []),
        ...((board.blocked ?? []).length > 0 ? [`- Bloquées (${board.blocked.length}) :`, ...list(board.blocked, (anomaly) => `${anomaly.task.person || anomaly.task.agent} : ${clip(anomaly.task.blockedReason ?? "", 80)}`)] : []),
        ...(board.toConfirm.length > 0 ? [`- Terminées, à vérifier (${board.toConfirm.length}) :`, ...list(board.toConfirm, (anomaly) => `${clip(anomaly.task.resolution ?? "", 80)} → « clôture tâche ${anomaly.number} »`)] : []),
        board.unassigned.length > 0 ? `Pour confier une tâche : « assigne l'anomalie ${board.unassigned[0].number} à la production pour le ${frenchDate(inDays(2, today))} ».` : ""
      ].filter(Boolean).join("\n"));
    },

    // Each day, to the person whose task is past its deadline.
    async taskReminders(anomalies) {
      for (const anomaly of anomalies) {
        const { task } = anomaly;
        let reminded = false;
        if (client && task.phone) {
          reminded = await send({ to: task.phone, text: `Rappel : la tâche n° ${anomaly.number} (${anomaly.fact}) devait être réglée le ${frenchDate(task.dueDate)}. Où en êtes-vous ? Répondez « tâche ${anomaly.number} terminée : … » une fois réglée.`, name: task.person, by: "director", kind: "tache" }).then(() => true, (error) => {
            log(error);
            return false;
          });
        }
        await teamBook.log({ agent: SPECIALISTS[task.agent] ? task.agent : anomaly.owner, kind: "amelioration", text: `Tâche n° ${anomaly.number} en retard (échéance ${frenchDate(task.dueDate)}) : rappel ${!task.phone ? "impossible, aucun numéro" : reminded ? `envoyé à ${task.person || task.phone}` : `non envoyé à ${task.person || task.phone} (WhatsApp indisponible)`}.`, by: "director" });
      }
    },

    // For tests: resolves once every number's messages were handled.
    async idle() {
      while (lanes.size > 0) {
        await Promise.all(lanes.values());
      }
    }
  });
}

// A file name from a label: « Devis n° 172 » → devis-n-172.
function slugOf(label) {
  return String(label).normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80) || "document";
}

// « BC 171 », « bon de commande n° 171 », « BC171_panneaux.nc ».
function orderNumberIn(text) {
  return /(?<![a-z])(?:bc|bon de commande|commande)[\s_-]*(?:n\s*[°o.]?\s*)?(\d{2,6})(?!\d)/i.exec(String(text ?? ""))?.[1] ?? null;
}

// WhatsApp shows no table: each row of a Markdown table becomes a line of its
// own, its cells joined by dashes, and **bold** becomes WhatsApp's *bold*.
export function forWhatsApp(text) {
  return String(text ?? "")
    .split("\n")
    .filter((line) => !/^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line))
    .map((line) => (/^\s*\|.*\|\s*$/.test(line) ? `• ${line.trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim()).filter(Boolean).join(" — ")}` : line))
    .join("\n")
    .replace(/\*\*(.+?)\*\*/g, "*$1*");
}

function isoDate(date) {
  return date.toISOString().slice(0, 10);
}

function inDays(days, from = new Date()) {
  return isoDate(new Date(from.getTime() + days * 86400000));
}

function formatDh(amount) {
  return `${new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 }).format(amount).replace(/\u202f/g, " ")} DH`;
}

function frenchDate(iso) {
  const [year, month, day] = String(iso ?? "").split("-");
  return day ? `${day}/${month}/${year}` : "";
}

function clip(text, length) {
  return text.length > length ? `${text.slice(0, length - 1)}…` : text;
}
