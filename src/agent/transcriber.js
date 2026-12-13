// Voice notes turned into text, so the Director reads what Hiba said on
// WhatsApp as it reads what she types. Same OpenAI key as the agents; no
// language is imposed, since a note may mix French and Darija.

import { COMPANY, isPilotCompany } from "../company/company-profile.js";

// OpenAI retires its models at dates it announces (gpt-4o-transcribe, its mini
// and whisper-1 on 26 February 2027): the model is a setting,
// OPENAI_TRANSCRIBE_MODEL, and this is only where it starts. gpt-transcribe is
// the one OpenAI names for a recording sent whole (gpt-live-transcribe is for
// audio still arriving): same call, same prompt, billed by the minute.
export const DEFAULT_TRANSCRIBE_MODEL = "gpt-transcribe";
// Words the model would otherwise mishear in a furniture workshop's notes.
// The last sentence tells it a note may switch between French and Darija, so
// a Darija sentence is written as heard instead of forced into French.
// Another company's notes get its own name and city, not the pilot's
// furniture words.
const VOCABULARY = isPilotCompany()
  ? "H-KIDS, mobilier pour enfants, Marrakech. Devis, bon de commande (BC), facture, acompte, DH, dirhams, lit cabane, CNC, laque, MDF. Wakha, safi, bghit, chhal, mlyoun, ryal."
  : `${[COMPANY.shortName, COMPANY.city].filter(Boolean).join(", ")}. Devis, bon de commande (BC), facture, acompte, DH, dirhams. Wakha, safi, bghit, chhal, mlyoun, ryal.`;

export class TranscriptionError extends Error {
  constructor(message, code) {
    super(message);
    this.name = "TranscriptionError";
    this.code = code;
  }
}

// onUsage: told what each transcription consumed, for the AI cost ledger.
export function createOpenAiTranscriberFromEnv({ env = process.env, clientFactory = defaultClientFactory, onUsage = null } = {}) {
  const apiKey = typeof env.OPENAI_API_KEY === "string" ? env.OPENAI_API_KEY.trim() : "";
  if (apiKey === "") {
    return null;
  }
  const model = typeof env.OPENAI_TRANSCRIBE_MODEL === "string" && env.OPENAI_TRANSCRIBE_MODEL.trim() !== "" ? env.OPENAI_TRANSCRIBE_MODEL.trim() : DEFAULT_TRANSCRIBE_MODEL;
  return createOpenAiTranscriber({ apiKey, model, clientFactory, onUsage });
}

export function createOpenAiTranscriber({ apiKey, model = DEFAULT_TRANSCRIBE_MODEL, clientFactory = defaultClientFactory, onUsage = null }) {
  let client = null;
  return Object.freeze({
    async transcribe({ bytes, mimeType = "audio/ogg", filename = "" }) {
      client ??= await clientFactory({ apiKey });
      const { toFile } = await import("openai");
      const run = async (prompt) => {
        try {
          const result = await client.audio.transcriptions.create({
            file: await toFile(bytes, filename || `vocal.${extensionOf(mimeType)}`, { type: mimeType }),
            model,
            ...(prompt ? { prompt } : {})
          });
          if (typeof onUsage === "function" && result?.usage) {
            await Promise.resolve(onUsage({ model, usage: result.usage })).catch(() => {});
          }
          return (typeof result === "string" ? result : String(result?.text ?? "")).trim();
        } catch (cause) {
          throw new TranscriptionError(refusalOf(cause), "TRANSCRIPTION_FAILED");
        }
      };
      const text = await run(VOCABULARY);
      // On a note it hears badly (one of Hiba's, in November 2026) the model
      // gave back the vocabulary itself as what was said. Then it is asked
      // again without it, and the vocabulary is never passed on as words.
      if (!echoesVocabulary(text)) {
        return text;
      }
      const again = await run("");
      return echoesVocabulary(again) ? "" : again;
    }
  });
}

// What to tell the person who spoke. A model OpenAI has retired answers 404
// like a model that never existed: its message says which, and each names the
// setting to change, as the Director does for its own model.
function refusalOf(cause) {
  const status = cause?.status ?? null;
  if (status === 401) {
    return "La clé OpenAI est refusée : vérifiez OPENAI_API_KEY dans .env.";
  }
  if (status === 404) {
    return /deprecat/i.test(String(cause?.message ?? ""))
      ? "OpenAI a retiré le modèle de transcription configuré (code 404) : mettez un modèle en service dans OPENAI_TRANSCRIBE_MODEL (.env)."
      : "Le modèle de transcription demandé n'existe pas pour ce compte (code 404) : vérifiez OPENAI_TRANSCRIBE_MODEL dans .env.";
  }
  return "Le message vocal n'a pas pu être transcrit.";
}

export function echoesVocabulary(text) {
  const words = (value) => value.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").match(/[a-z0-9]+/g) ?? [];
  const heard = words(text);
  if (heard.length === 0) {
    return false;
  }
  const vocabulary = new Set(words(VOCABULARY));
  return heard.filter((word) => vocabulary.has(word)).length / heard.length >= 0.8;
}

function extensionOf(mimeType) {
  return { "audio/ogg": "ogg", "audio/mpeg": "mp3", "audio/mp4": "m4a", "audio/aac": "aac", "audio/amr": "amr", "audio/wav": "wav", "audio/webm": "webm" }[mimeType] ?? "ogg";
}

async function defaultClientFactory({ apiKey }) {
  const { default: OpenAI } = await import("openai");
  return new OpenAI({ apiKey });
}
