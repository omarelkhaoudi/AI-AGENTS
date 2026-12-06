import { clientReference } from "./client-book.js";
import { parseEmail } from "../integrations/mime-parse.js";

// The company's mailbox read at intervals (IMAP_POLL_MINUTES): each new e-mail
// is kept (email-inbox.js), tied to the client sheet that has the sender's
// address, written in the sheet's history and told to the team; only then is it
// marked seen on the mail server, so a message kept is never lost and a message
// lost is read again. One reading at a time.
//
// Nothing an e-mail says is acted upon here: no agent is asked by it.

export function createEmailPoller({ reader, inbox, clients = null, teamFeed = null, log = () => {} }) {
  let running = null;

  async function sheetOf(address) {
    if (!clients || !address) {
      return null;
    }
    const found = (await clients.list()).find((client) => String(client.email ?? "").trim().toLowerCase() === address);
    return found ? { reference: clientReference(found.number), name: found.name, number: found.number } : null;
  }

  async function read() {
    const messages = await reader.unseen({ max: 20 });
    const seen = [];
    const added = [];
    for (const message of messages) {
      const parsed = parseEmail(message.tooLarge ? message.headers : message.raw);
      const client = await sheetOf(parsed.from.address);
      const { entry, added: isNew } = await inbox.receive(parsed, { uid: message.uid, client, tooLarge: Boolean(message.tooLarge) });
      seen.push(message.uid);
      if (!isNew) {
        continue;
      }
      added.push(entry);
      const sender = entry.from.name || entry.from.address || "expéditeur inconnu";
      if (client) {
        await clients.note(client.reference, `E-mail reçu : « ${entry.subject} » (e-mail n° ${entry.number}).`, { by: "e-mail" }).catch(() => {});
      }
      await teamFeed?.log({
        agent: "commercial",
        kind: "email",
        text: `E-mail reçu de ${sender}${client ? ` (fiche ${client.reference})` : ""} : « ${entry.subject} »${entry.attachments.length ? `, ${entry.attachments.length} pièce${entry.attachments.length > 1 ? "s" : ""} jointe${entry.attachments.length > 1 ? "s" : ""}` : ""}.`,
        ref: `email:${entry.number}`,
        by: "e-mail"
      });
    }
    await reader.markSeen(seen);
    return { read: messages.length, added: added.length, entries: added };
  }

  return Object.freeze({
    // Read now; a reading already under way is joined, not doubled.
    async check() {
      if (!running) {
        running = read().finally(() => {
          running = null;
        });
      }
      return running;
    },

    // Every « minutes », until stopped; a failure is logged, the next try comes.
    start(minutes) {
      const timer = setInterval(() => {
        this.check().catch((error) => log(`Boîte e-mail : ${error.message}`));
      }, minutes * 60 * 1000);
      timer.unref?.();
      return () => clearInterval(timer);
    }
  });
}
