import { createHmac, timingSafeEqual } from "node:crypto";
import { normalizeWhatsAppNumber } from "../agent/whatsapp.js";
import { neverSent } from "./retry.js";

// The official WhatsApp Business Platform (Meta's Cloud API), as the CDC asks
// for phase 1. Two directions:
// - in: Meta calls our webhook with each message written to the company number;
// - out: a message validated in the cockpit leaves from that number, and the
//   Director answers the direction there, with its files (a PDF, an Excel
//   export) sent as documents.
//
// Meta lets a business write freely only within 24 hours of the person's last
// message. Outside that window it requires a template approved by Meta. The
// cockpit needs one only (WHATSAPP_TEMPLATE_NAME): it tells the person a
// message waits for them and asks them to answer; their answer reopens the
// window and the message leaves (see whatsapp-gateway.js). Without it, the
// cockpit says the window is closed and keeps the wa.me button.

const GRAPH = "https://graph.facebook.com";
const DEFAULT_API_VERSION = "v27.0";
// Meta's limit for the body of a text message.
export const MAX_TEXT_LENGTH = 4096;
// WhatsApp's own limit for a voice note is 16 MB; a photo or a document the
// Director reads is held to less by the Director itself.
export const MAX_MEDIA_BYTES = 16 * 1024 * 1024;
// Meta's limits for a document sent, and for the text under it.
export const MAX_DOCUMENT_BYTES = 100 * 1024 * 1024;
export const MAX_CAPTION_LENGTH = 1024;
const MEDIA_TYPES = Object.freeze(["image", "audio", "document", "video", "sticker"]);
const REQUIRED_KEYS = Object.freeze({
  accessToken: "WHATSAPP_ACCESS_TOKEN",
  phoneNumberId: "WHATSAPP_PHONE_NUMBER_ID",
  verifyToken: "WHATSAPP_VERIFY_TOKEN",
  appSecret: "WHATSAPP_APP_SECRET"
});

export class WhatsAppCloudError extends Error {
  constructor(message, code, details = {}) {
    super(message);
    this.name = "WhatsAppCloudError";
    this.code = code;
    this.details = details;
  }
}

// « 0661000001=hiba, 0661000002 »: [number, account or ""], numbers that
// cannot be read left out.
function ownerEntries(text) {
  return text
    .split(/[,;]/)
    .map((entry) => {
      const [number, account = ""] = entry.split("=");
      return [normalizeWhatsAppNumber(number), account.trim()];
    })
    .filter(([number]) => Boolean(number));
}

// Read from .env. All four keys are needed: without the app secret the webhook
// could not tell Meta's calls from anyone else's, so it stays closed.
export function loadWhatsAppCloudConfig(env = process.env) {
  const value = (name) => (typeof env[name] === "string" ? env[name].trim() : "");
  const config = {
    accessToken: value("WHATSAPP_ACCESS_TOKEN"),
    phoneNumberId: value("WHATSAPP_PHONE_NUMBER_ID"),
    verifyToken: value("WHATSAPP_VERIFY_TOKEN"),
    appSecret: value("WHATSAPP_APP_SECRET"),
    // The WhatsApp Business account the number belongs to (« ID du compte de
    // messagerie »): the cockpit links it to the application at its start.
    accountId: value("WHATSAPP_BUSINESS_ACCOUNT_ID"),
    apiVersion: value("WHATSAPP_API_VERSION") || DEFAULT_API_VERSION,
    // The template approved by Meta that reopens the 24-hour window, with two
    // variables: {{1}} the person's name, {{2}} what the message is about.
    template: value("WHATSAPP_TEMPLATE_NAME")
      ? Object.freeze({ name: value("WHATSAPP_TEMPLATE_NAME"), language: value("WHATSAPP_TEMPLATE_LANGUAGE") || "fr" })
      : null,
    // The direction's own numbers: a message from one of them is an order
    // given to the Director, like a message typed in the cockpit. Each may be
    // linked to its cockpit account (« 0661000001=hiba »): the code of that
    // account's authenticator app is then asked to validate a document.
    ownerNumbers: ownerEntries(value("WHATSAPP_OWNER_NUMBERS")).map(([number]) => number),
    ownerAccounts: Object.freeze(Object.fromEntries(ownerEntries(value("WHATSAPP_OWNER_NUMBERS")).filter(([, account]) => account)))
  };
  // Named as in .env, so the cockpit can say which line is missing.
  const missing = Object.entries(REQUIRED_KEYS).filter(([key]) => config[key] === "").map(([, name]) => name);
  return Object.freeze({ ...config, configured: missing.length === 0, missing: Object.freeze(missing) });
}

export function createWhatsAppCloudClient({ config, fetchImpl = globalThis.fetch } = {}) {
  if (!config?.configured) {
    return null;
  }
  return Object.freeze({
    // Sends a text and returns Meta's message id.
    // from: the identifier of the number it leaves from (several numbers in
    // the same account); the number of the configuration when not given.
    async sendText(to, body, { from = "" } = {}) {
      const number = normalizeWhatsAppNumber(to);
      if (!number) {
        throw new WhatsAppCloudError("Numéro WhatsApp illisible.", "WHATSAPP_NUMBER_INVALID");
      }
      const text = typeof body === "string" ? body.trim() : "";
      if (text === "") {
        throw new WhatsAppCloudError("Le message est vide.", "WHATSAPP_MESSAGE_EMPTY");
      }
      let response;
      try {
        response = await fetchImpl(`${GRAPH}/${config.apiVersion}/${encodeURIComponent(from || config.phoneNumberId)}/messages`, {
          method: "POST",
          headers: { authorization: `Bearer ${config.accessToken}`, "content-type": "application/json" },
          body: JSON.stringify({
            messaging_product: "whatsapp",
            recipient_type: "individual",
            to: number,
            type: "text",
            text: { body: text.slice(0, MAX_TEXT_LENGTH), preview_url: true }
          })
        });
      } catch (error) {
        throw cutDuringSend(error);
      }
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw sendRefusal(payload?.error, response.status);
      }
      return Object.freeze({ id: payload?.messages?.[0]?.id ?? null, to: number });
    },

    // The template that reopens the window: its two variables filled, never
    // empty, on one line (Meta refuses a variable with a line break).
    async sendTemplate(to, { parameters = [], from = "" } = {}) {
      const number = normalizeWhatsAppNumber(to);
      if (!number) {
        throw new WhatsAppCloudError("Numéro WhatsApp illisible.", "WHATSAPP_NUMBER_INVALID");
      }
      if (!config.template) {
        throw new WhatsAppCloudError("Aucun modèle de message WhatsApp n'est réglé (WHATSAPP_TEMPLATE_NAME).", "WHATSAPP_TEMPLATE_MISSING");
      }
      const filled = parameters.map((value) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, 60) || "-");
      let response;
      try {
        response = await fetchImpl(`${GRAPH}/${config.apiVersion}/${encodeURIComponent(from || config.phoneNumberId)}/messages`, {
          method: "POST",
          headers: { authorization: `Bearer ${config.accessToken}`, "content-type": "application/json" },
          body: JSON.stringify({
            messaging_product: "whatsapp",
            recipient_type: "individual",
            to: number,
            type: "template",
            template: {
              name: config.template.name,
              language: { code: config.template.language },
              components: [{ type: "body", parameters: filled.map((text) => ({ type: "text", text })) }]
            }
          })
        });
      } catch (error) {
        throw cutDuringSend(error);
      }
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        const refused = sendRefusal(payload?.error, response.status);
        throw refused.code === "WHATSAPP_SEND_FAILED"
          ? new WhatsAppCloudError(`Le modèle « ${config.template.name} » a été refusé par WhatsApp (non approuvé, ou variables différentes de {{1}} et {{2}})${payload?.error?.message ? ` : ${payload.error.message}` : ""}.`, "WHATSAPP_TEMPLATE_REFUSED", refused.details)
          : refused;
      }
      return Object.freeze({ id: payload?.messages?.[0]?.id ?? null, to: number });
    },

    // A file sent as a document (a PDF, an Excel file, a G-code): uploaded to
    // Meta first, which gives it an id, then sent with its name and caption.
    async sendDocument(to, { bytes, filename, mimeType = "application/pdf", caption = "", from = "" } = {}) {
      const number = normalizeWhatsAppNumber(to);
      if (!number) {
        throw new WhatsAppCloudError("Numéro WhatsApp illisible.", "WHATSAPP_NUMBER_INVALID");
      }
      if (!Buffer.isBuffer(bytes) || bytes.length === 0) {
        throw new WhatsAppCloudError("Le fichier est vide.", "WHATSAPP_MESSAGE_EMPTY");
      }
      if (bytes.length > MAX_DOCUMENT_BYTES) {
        throw new WhatsAppCloudError("Le fichier dépasse 100 Mo : WhatsApp ne le prend pas.", "WHATSAPP_FILE_TOO_LARGE");
      }
      const name = String(filename ?? "document").replace(/[\\/]/g, "_").slice(-200) || "document";
      const authorization = { authorization: `Bearer ${config.accessToken}` };
      const base = `${GRAPH}/${config.apiVersion}/${encodeURIComponent(from || config.phoneNumberId)}`;
      // Sending the file twice to Meta's media is harmless; the message is not.
      let posting = false;
      try {
        const form = new FormData();
        form.append("messaging_product", "whatsapp");
        form.append("type", mimeType);
        form.append("file", new Blob([bytes], { type: mimeType }), name);
        const uploaded = await fetchImpl(`${base}/media`, { method: "POST", headers: authorization, body: form });
        const media = await uploaded.json().catch(() => ({}));
        if (!uploaded.ok || typeof media?.id !== "string") {
          throw metaError(media?.error, uploaded.status);
        }
        posting = true;
        const response = await fetchImpl(`${base}/messages`, {
          method: "POST",
          headers: { ...authorization, "content-type": "application/json" },
          body: JSON.stringify({
            messaging_product: "whatsapp",
            recipient_type: "individual",
            to: number,
            type: "document",
            document: { id: media.id, filename: name, ...(caption ? { caption: String(caption).slice(0, MAX_CAPTION_LENGTH) } : {}) }
          })
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) {
          throw sendRefusal(payload?.error, response.status);
        }
        return Object.freeze({ id: payload?.messages?.[0]?.id ?? null, to: number, mediaId: media.id });
      } catch (error) {
        if (error instanceof WhatsAppCloudError) {
          throw error;
        }
        if (posting) {
          throw cutDuringSend(error);
        }
        throw new WhatsAppCloudError("WhatsApp est injoignable : vérifiez la connexion internet.", "WHATSAPP_UNREACHABLE", { cause: error.message });
      }
    },

    // The WhatsApp account linked to the application: without it Meta sends
    // nothing to the webhook, however well it is declared, and says nothing
    // of it. Asking again changes nothing, so it is asked at each start.
    async subscribeAccount() {
      let response;
      let payload;
      try {
        response = await fetchImpl(`${GRAPH}/${config.apiVersion}/${encodeURIComponent(config.accountId)}/subscribed_apps`, { method: "POST", headers: { authorization: `Bearer ${config.accessToken}` } });
        payload = await response.json().catch(() => ({}));
      } catch (error) {
        throw new WhatsAppCloudError("WhatsApp est injoignable : vérifiez la connexion internet.", "WHATSAPP_UNREACHABLE", { cause: error.message });
      }
      if (Number(payload?.error?.code) === 190 || response.status === 401) {
        throw metaError(payload?.error, response.status);
      }
      if (!response.ok || payload?.success !== true) {
        throw new WhatsAppCloudError(`Meta n'a pas relié le compte WhatsApp à l'application${payload?.error?.message ? ` : ${payload.error.message}` : ""}.`, "WHATSAPP_SUBSCRIBE_FAILED", { status: response.status });
      }
      return Object.freeze({ accountId: config.accountId });
    },

    // What Meta says of one of the company's numbers: the number shown, the
    // name approved, its quality and the state of that name.
    async describeLine(id) {
      try {
        const response = await fetchImpl(`${GRAPH}/${config.apiVersion}/${encodeURIComponent(id)}?fields=display_phone_number,verified_name,quality_rating,name_status`, { headers: { authorization: `Bearer ${config.accessToken}` } });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) {
          throw Number(payload?.error?.code) === 190 || response.status === 401
            ? metaError(payload?.error, response.status)
            : new WhatsAppCloudError(`Meta ne reconnaît pas ce numéro dans le compte${payload?.error?.message ? ` : ${payload.error.message}` : ""}.`, "WHATSAPP_LINE_UNKNOWN", { status: response.status });
        }
        return Object.freeze({
          display: String(payload.display_phone_number ?? ""),
          verifiedName: String(payload.verified_name ?? ""),
          quality: String(payload.quality_rating ?? ""),
          nameStatus: String(payload.name_status ?? "")
        });
      } catch (error) {
        if (error instanceof WhatsAppCloudError) {
          throw error;
        }
        throw new WhatsAppCloudError("WhatsApp est injoignable : vérifiez la connexion internet.", "WHATSAPP_UNREACHABLE", { cause: error.message });
      }
    },

    // A photo, voice note or document received: Meta gives its address for a
    // few minutes, and the file itself only with the access token.
    async downloadMedia(mediaId, { maxBytes = MAX_MEDIA_BYTES } = {}) {
      const authorization = { authorization: `Bearer ${config.accessToken}` };
      try {
        const described = await fetchImpl(`${GRAPH}/${config.apiVersion}/${encodeURIComponent(mediaId)}`, { headers: authorization });
        const media = await described.json().catch(() => ({}));
        if (!described.ok || typeof media?.url !== "string") {
          throw Number(media?.error?.code) === 190 || described.status === 401
            ? metaError(media?.error, described.status)
            : new WhatsAppCloudError("WhatsApp n'a pas rendu le fichier.", "WHATSAPP_MEDIA_UNAVAILABLE", { status: described.status });
        }
        if (Number(media.file_size) > maxBytes) {
          throw new WhatsAppCloudError(`Le fichier dépasse ${Math.round(maxBytes / 1024 / 1024)} Mo.`, "WHATSAPP_MEDIA_TOO_LARGE");
        }
        const file = await fetchImpl(media.url, { headers: authorization });
        if (!file.ok) {
          throw new WhatsAppCloudError("WhatsApp n'a pas rendu le fichier.", "WHATSAPP_MEDIA_UNAVAILABLE", { status: file.status });
        }
        const bytes = Buffer.from(await file.arrayBuffer());
        if (bytes.length > maxBytes) {
          throw new WhatsAppCloudError(`Le fichier dépasse ${Math.round(maxBytes / 1024 / 1024)} Mo.`, "WHATSAPP_MEDIA_TOO_LARGE");
        }
        return Object.freeze({ bytes, mimeType: String(media.mime_type ?? file.headers?.get?.("content-type") ?? "").split(";")[0].trim() });
      } catch (error) {
        if (error instanceof WhatsAppCloudError) {
          throw error;
        }
        throw new WhatsAppCloudError("WhatsApp est injoignable : vérifiez la connexion internet.", "WHATSAPP_UNREACHABLE", { cause: error.message });
      }
    }
  });
}

// Meta signs each webhook call with the app secret over the raw body.
export function verifyWebhookSignature(rawBody, header, appSecret) {
  if (!appSecret || typeof header !== "string" || !header.startsWith("sha256=")) {
    return false;
  }
  const expected = Buffer.from(createHmac("sha256", appSecret).update(rawBody).digest("hex"), "utf8");
  const given = Buffer.from(header.slice("sha256=".length), "utf8");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

// Meta's receipts in a webhook call: each message the company sent that was
// sent, delivered to the phone, read, or failed. A task follows its message
// by them (improvement-book.js).
export function parseWebhookStatuses(body) {
  const found = [];
  for (const entry of Array.isArray(body?.entry) ? body.entry : []) {
    for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
      for (const status of Array.isArray(change?.value?.statuses) ? change.value.statuses : []) {
        if (typeof status?.id !== "string" || !["sent", "delivered", "read", "failed"].includes(status.status)) {
          continue;
        }
        const reason = status.status === "failed" ? (Array.isArray(status.errors) ? status.errors[0] : null) : null;
        found.push(Object.freeze({
          metaId: status.id,
          status: status.status,
          at: Number.isFinite(Number(status.timestamp)) ? new Date(Number(status.timestamp) * 1000).toISOString() : null,
          ...(status.status === "failed" ? { error: metaError(reason ? { code: reason.code, message: reason.title ?? reason.message ?? "" } : null, null).message } : {})
        }));
      }
    }
  }
  return found;
}

// The messages in a webhook call, flattened. Delivery statuses (above) and
// other changes are left out. A message that is not text (photo, voice note…) is
// kept with its type and no text, so it is still seen in the cockpit.
export function parseWebhookMessages(body) {
  const found = [];
  for (const entry of Array.isArray(body?.entry) ? body.entry : []) {
    for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
      const value = change?.value ?? {};
      const names = new Map((value.contacts ?? []).map((contact) => [contact?.wa_id, contact?.profile?.name ?? ""]));
      for (const message of Array.isArray(value.messages) ? value.messages : []) {
        const from = normalizeWhatsAppNumber(message?.from);
        if (!from || typeof message?.id !== "string") {
          continue;
        }
        found.push(Object.freeze({
          id: message.id,
          from,
          name: names.get(message.from) ?? "",
          type: typeof message.type === "string" ? message.type : "unknown",
          text: messageText(message),
          media: mediaOf(message),
          // The company's message it answers, when the person used « Répondre ».
          replyTo: typeof message.context?.id === "string" ? message.context.id : null,
          // The company's number it was written to (several numbers).
          line: typeof value.metadata?.phone_number_id === "string" ? value.metadata.phone_number_id : null,
          at: Number.isFinite(Number(message.timestamp)) ? new Date(Number(message.timestamp) * 1000).toISOString() : null
        }));
      }
    }
  }
  return found;
}

function messageText(message) {
  if (message.type === "text") {
    return String(message.text?.body ?? "").trim();
  }
  if (message.type === "button") {
    return String(message.button?.text ?? "").trim();
  }
  if (message.type === "interactive") {
    return String(message.interactive?.button_reply?.title ?? message.interactive?.list_reply?.title ?? "").trim();
  }
  // A caption sent with a photo or a document is still words the person wrote.
  return String(message[message.type]?.caption ?? "").trim();
}

// The file joined to a message, to be downloaded with downloadMedia.
function mediaOf(message) {
  const media = MEDIA_TYPES.includes(message.type) ? message[message.type] : null;
  if (typeof media?.id !== "string") {
    return null;
  }
  return Object.freeze({
    id: media.id,
    mimeType: String(media.mime_type ?? "").split(";")[0].trim(),
    filename: typeof media.filename === "string" ? media.filename : "",
    voice: media.voice === true
  });
}

// The connection cut while a message was being sent. Never opened: nothing
// left. Cut on the way: it may have left, so it is not sent again on its own;
// the person looks at the conversation first (CDC « échecs sans doublon »).
function cutDuringSend(error) {
  return neverSent(error)
    ? new WhatsAppCloudError("WhatsApp est injoignable : vérifiez la connexion internet.", "WHATSAPP_UNREACHABLE", { cause: error.message })
    : new WhatsAppCloudError("La connexion a coupé pendant l'envoi : le message est peut-être parti. Regardez la conversation sur WhatsApp avant de le renvoyer.", "WHATSAPP_SEND_UNSURE", { cause: error.message });
}

// Meta's gateway answered 502 or 504: the message may have gone through.
function sendRefusal(error, status) {
  return [502, 504].includes(status) && !error?.code
    ? new WhatsAppCloudError("WhatsApp n'a pas confirmé l'envoi : le message est peut-être parti. Regardez la conversation sur WhatsApp avant de le renvoyer.", "WHATSAPP_SEND_UNSURE", { status })
    : metaError(error, status);
}

function metaError(error, status) {
  const code = Number(error?.code);
  if (code === 131047 || code === 470) {
    return new WhatsAppCloudError(
      "Cette personne n'a pas écrit à l'entreprise depuis plus de 24 h : WhatsApp n'autorise alors qu'un modèle de message approuvé par Meta. Envoyez-le cette fois depuis votre téléphone.",
      "WHATSAPP_WINDOW_CLOSED",
      { metaCode: code }
    );
  }
  if (code === 190 || status === 401) {
    return new WhatsAppCloudError("Le jeton d'accès WhatsApp est refusé ou expiré : renouvelez WHATSAPP_ACCESS_TOKEN.", "WHATSAPP_TOKEN_REJECTED", { metaCode: code });
  }
  if (code === 131026 || code === 131030) {
    return new WhatsAppCloudError("Ce numéro ne peut pas recevoir de message WhatsApp (pas de compte, ou pas autorisé en mode test).", "WHATSAPP_RECIPIENT_REFUSED", { metaCode: code });
  }
  return new WhatsAppCloudError(`WhatsApp a refusé l'envoi${error?.message ? ` : ${error.message}` : ""}.`, "WHATSAPP_SEND_FAILED", { metaCode: Number.isFinite(code) ? code : null, status });
}
