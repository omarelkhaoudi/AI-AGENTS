import { AccountError, normalizeEmail } from "./accounts.js";
import { isEmailAddress } from "../integrations/email-smtp.js";
import { siteLanguage } from "./languages/index.js";

// A question asked from the portal's public page, by someone who has no
// account yet. It is kept in the portal's journal, where the platform's
// administration reads it (screen 11), and sent to its administrators by
// e-mail. Nothing here opens an account, and the answer goes by e-mail, from a
// person: the portal never writes back on its own.
//
// The page is open to everyone, so is this: what is typed is trimmed and
// bounded, a field no person sees catches the robots that fill everything,
// and one day takes no more than MAX_PER_DAY messages in all.

export const CONTACT_MESSAGE = "contact_message";
export const MAX_PER_DAY = 100;
const MAX_NAME = 120;
const MIN_MESSAGE = 10;
const MAX_MESSAGE = 2000;
const DAY_MS = 24 * 3600 * 1000;

const oneLine = (value) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "");

function readMessage(input = {}) {
  const name = oneLine(input.name);
  if (!name) {
    throw new AccountError("Indiquez votre nom.", "NAME_REQUIRED");
  }
  if (name.length > MAX_NAME) {
    throw new AccountError(`Le nom ne doit pas dépasser ${MAX_NAME} caractères.`, "NAME_TOO_LONG");
  }
  const email = normalizeEmail(input.email);
  if (!isEmailAddress(email)) {
    throw new AccountError("Cette adresse e-mail n'est pas valide.", "EMAIL_INVALID");
  }
  const company = oneLine(input.company);
  if (company.length > MAX_NAME) {
    throw new AccountError(`Le nom de l'entreprise ne doit pas dépasser ${MAX_NAME} caractères.`, "COMPANY_TOO_LONG");
  }
  // The message keeps its lines; the rest of its spaces are tidied.
  const message = typeof input.message === "string" ? input.message.replace(/\r\n?/g, "\n").replace(/[^\S\n]+/g, " ").replace(/\n{3,}/g, "\n\n").trim() : "";
  if (message.length < MIN_MESSAGE) {
    throw new AccountError("Écrivez votre question en quelques mots.", "MESSAGE_TOO_SHORT");
  }
  if (message.length > MAX_MESSAGE) {
    throw new AccountError(`Le message ne doit pas dépasser ${MAX_MESSAGE} caractères.`, "MESSAGE_TOO_LONG");
  }
  return { name, email, company, message, language: siteLanguage(input.language).code };
}

export function createContactService({ store, mailer, clock = () => new Date(), adminEmails = [], log = () => {} }) {
  const admins = [...new Set(adminEmails.map((email) => normalizeEmail(email)).filter(Boolean))];

  return Object.freeze({
    async send(input = {}) {
      // « website » is in the form and hidden from people: filled, a robot
      // wrote. It is told what a person is told, and nothing is kept.
      if (oneLine(input.website) !== "") {
        return { received: true };
      }
      const entry = readMessage(input);
      const since = clock().getTime() - DAY_MS;
      const today = (await store.events({ type: CONTACT_MESSAGE, since: new Date(since).toISOString() })).length;
      if (today >= MAX_PER_DAY) {
        throw new AccountError("Beaucoup de messages sont arrivés aujourd'hui. Réessayez demain.", "CONTACT_FULL", 429);
      }
      await store.record({ type: CONTACT_MESSAGE, metadata: entry });
      // Kept first, sent after: a mail server that refuses loses nothing.
      for (const to of admins) {
        await mailer.send({
          to,
          kind: CONTACT_MESSAGE,
          subject: `Question reçue sur le portail : ${entry.name}`,
          text: [
            `De : ${entry.name} <${entry.email}>`,
            entry.company ? `Entreprise : ${entry.company}` : null,
            entry.language === "fr" ? null : `Page lue en : ${siteLanguage(entry.language).label}`,
            "",
            entry.message,
            "",
            "Répondez à cette personne à son adresse : le portail ne lui écrit pas."
          ].filter((line) => line !== null).join("\n")
        }).catch((error) => log(`Question du portail gardée au journal, e-mail non parti : ${error?.message ?? error}`));
      }
      return { received: true };
    },

    // The last questions, newest first, for the platform's administration.
    async recent({ limit = 20 } = {}) {
      return (await store.events({ type: CONTACT_MESSAGE })).slice(-limit).reverse().map((event) => ({
        at: event.at,
        name: event.metadata?.name ?? "",
        email: event.metadata?.email ?? "",
        company: event.metadata?.company ?? "",
        message: event.metadata?.message ?? "",
        language: siteLanguage(event.metadata?.language).label
      }));
    }
  });
}
