// How long the conversations are kept (cahier des charges plateforme,
// section 10, « durées de conservation »).
//
// The company sets a number of days in its sheet; nothing is set, nothing is
// purged. Once a day the cockpit then removes, for good:
//
// - the Director's conversations (and those held directly with an agent) that
//   nobody continued for that long;
// - the lines of the WhatsApp journal older than that.
//
// What a conversation produced is not a conversation and stays: the documents
// issued, the cash book, the workshop book, the anomalies, the audit trail.

export const MIN_RETENTION_DAYS = 30;
export const MAX_RETENTION_DAYS = 3650;

export class RetentionError extends Error {
  constructor(message) {
    super(message);
    this.name = "RetentionError";
    this.code = "RETENTION_INVALID";
  }
}

// "" (nothing set) → null; otherwise a whole number of days within bounds.
export function readRetentionDays(value) {
  const written = String(value ?? "").trim();
  if (written === "") {
    return null;
  }
  const days = Number(written);
  if (!/^\d+$/.test(written) || days < MIN_RETENTION_DAYS || days > MAX_RETENTION_DAYS) {
    throw new RetentionError(`Durée de conservation des conversations : un nombre de jours entre ${MIN_RETENTION_DAYS} et ${MAX_RETENTION_DAYS}, ou vide pour tout garder.`);
  }
  return days;
}

// Removes what is older than `days`. Returns what was removed and the limit.
export async function purgeConversations({ days, conversations = null, whatsApp = null, now = new Date() }) {
  if (!Number.isInteger(days) || days < MIN_RETENTION_DAYS) {
    return { purged: false, conversations: 0, whatsAppMessages: 0, before: null };
  }
  const before = new Date(now.getTime() - days * 86_400_000).toISOString();
  let removed = 0;
  if (typeof conversations?.list === "function") {
    for (const entry of await conversations.list()) {
      // A conversation without a date was written before dates were kept: it
      // is older than any limit the company can set.
      if (!entry.updatedAt || entry.updatedAt < before) {
        await conversations.remove(entry.id);
        removed += 1;
      }
    }
  }
  const messages = typeof whatsApp?.purgeBefore === "function" ? await whatsApp.purgeBefore(before) : 0;
  return { purged: true, conversations: removed, whatsAppMessages: messages, before };
}
