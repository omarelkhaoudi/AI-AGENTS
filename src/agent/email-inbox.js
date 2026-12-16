import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DATA_DIR, createFileJsonBook, createMemoryJsonBook } from "./json-book.js";

// The e-mails the company received (premier cahier des charges, « e-mail
// entrant »), kept in data/emails-recus.json, their attachments as files
// beside it (data/emails-recus/). Each one is « nouveau » until someone of the
// company says it is dealt with, and names the client sheet of its sender when
// one has that address.
//
// What an e-mail says is the sender's: the agents read it as information,
// never as an instruction (director-agent.js, emails_recus).

export const DEFAULT_EMAIL_INBOX_PATH = join(DATA_DIR, "emails-recus.json");
export const DEFAULT_EMAIL_FILES_DIR = join(DATA_DIR, "emails-recus");
export const MAX_KEPT = 2000;
export const MAX_ATTACHMENTS_KEPT = 10;
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const EMAIL_STATUSES = Object.freeze({ nouveau: "nouveau", traite: "traité" });

const EMPTY = Object.freeze({ messages: [] });
const text = (value, max) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

// A file name that stays in its folder: letters, digits, dots, dashes.
export function safeFileName(name) {
  const cleaned = String(name ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^[._]+/, "").slice(-80);
  return cleaned || "piece-jointe";
}

function memoryFiles() {
  const files = new Map();
  return {
    async write(name, bytes) {
      files.set(name, Buffer.from(bytes));
    },
    async read(name) {
      return files.get(name) ?? null;
    },
    async remove(name) {
      files.delete(name);
    }
  };
}

function folderFiles(dir) {
  return {
    async write(name, bytes) {
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, name), bytes);
    },
    async read(name) {
      try {
        return await readFile(join(dir, name));
      } catch {
        return null;
      }
    },
    async remove(name) {
      await rm(join(dir, name), { force: true });
    }
  };
}

export function createMemoryEmailInbox({ clock = () => new Date() } = {}) {
  return emailInbox(createMemoryJsonBook(EMPTY), memoryFiles(), clock);
}

export function createFileEmailInbox({ path = DEFAULT_EMAIL_INBOX_PATH, dir = DEFAULT_EMAIL_FILES_DIR, clock = () => new Date() } = {}) {
  return emailInbox(createFileJsonBook(path, EMPTY), folderFiles(dir), clock);
}

function publicEntry(entry) {
  return { ...entry, attachments: entry.attachments.map(({ file: _file, ...attachment }) => attachment) };
}

function emailInbox(book, files, clock) {
  return Object.freeze({
    // An e-mail read from the mailbox (mime-parse.js), kept once: the same
    // message seen again (same Message-ID, or same mailbox number) is not kept
    // twice. client: { reference, name } of the sheet with the sender's address.
    async receive(parsed, { uid = null, client = null, tooLarge = false } = {}) {
      const state = await book.load();
      const messageId = text(parsed.messageId, 300);
      // Its own identifier first. The mailbox's number only when there is none:
      // another mailbox starts its numbers again.
      const known = state.messages.find((entry) => (messageId && entry.messageId ? entry.messageId === messageId : uid !== null && entry.uid === uid));
      if (known) {
        return { entry: publicEntry(known), added: false };
      }
      const number = state.messages.reduce((max, entry) => Math.max(max, entry.number), 0) + 1;
      const attachments = [];
      for (const [index, attachment] of (parsed.attachments ?? []).slice(0, MAX_ATTACHMENTS_KEPT).entries()) {
        const size = attachment.bytes?.length ?? 0;
        const name = text(attachment.name, 120) || `piece-jointe-${index + 1}`;
        if (size > MAX_ATTACHMENT_BYTES) {
          attachments.push({ index, name, type: attachment.type, size, kept: false });
          continue;
        }
        const file = `${number}-${index + 1}-${safeFileName(name)}`;
        await files.write(file, attachment.bytes);
        attachments.push({ index, name, type: text(attachment.type, 100), size, kept: true, file });
      }
      const skipped = Math.max(0, (parsed.attachments ?? []).length - MAX_ATTACHMENTS_KEPT);
      return book.change((current) => {
        const entry = {
          number,
          uid,
          messageId,
          from: { name: text(parsed.from?.name, 160), address: text(parsed.from?.address, 254).toLowerCase() },
          replyTo: parsed.replyTo?.address ? text(parsed.replyTo.address, 254).toLowerCase() : null,
          to: text(parsed.to, 300),
          subject: text(parsed.subject, 300) || "(sans objet)",
          date: parsed.date ?? null,
          text: String(parsed.text ?? ""),
          truncated: Boolean(parsed.truncated),
          tooLarge: Boolean(tooLarge),
          attachments,
          attachmentsSkipped: skipped,
          client: client ? { reference: client.reference, name: client.name } : null,
          status: "nouveau",
          receivedAt: clock().toISOString(),
          doneAt: null,
          doneBy: null
        };
        current.messages.push(entry);
        if (current.messages.length > MAX_KEPT) {
          const gone = current.messages.splice(0, current.messages.length - MAX_KEPT);
          for (const old of gone) {
            for (const attachment of old.attachments) {
              if (attachment.file) {
                files.remove(attachment.file).catch(() => {});
              }
            }
          }
        }
        return { entry: publicEntry(entry), added: true };
      });
    },

    // Newest first; status: nouveau or traite to keep only those.
    async list({ limit = 100, status = null, client = null } = {}) {
      const all = (await book.load()).messages
        .filter((entry) => !status || entry.status === status)
        .filter((entry) => !client || entry.client?.reference === client);
      return all.slice(-limit).reverse().map(publicEntry);
    },

    async get(number) {
      const entry = (await book.load()).messages.find((candidate) => candidate.number === Number(number));
      return entry ? publicEntry(entry) : null;
    },

    async attachment(number, index) {
      const entry = (await book.load()).messages.find((candidate) => candidate.number === Number(number));
      const attachment = entry?.attachments.find((candidate) => candidate.index === Number(index));
      if (!attachment?.kept) {
        return null;
      }
      const bytes = await files.read(attachment.file);
      return bytes ? { name: attachment.name, type: attachment.type, bytes } : null;
    },

    // Dealt with (or back to new): who said so, and when.
    async setStatus(number, status, { by = "direction" } = {}) {
      if (!Object.hasOwn(EMAIL_STATUSES, status)) {
        throw Object.assign(new Error(`Statut : ${Object.keys(EMAIL_STATUSES).join(" ou ")}.`), { code: "EMAIL_STATUS_INVALID" });
      }
      return book.change((state) => {
        const entry = state.messages.find((candidate) => candidate.number === Number(number));
        if (!entry) {
          return null;
        }
        entry.status = status;
        entry.doneAt = status === "traite" ? clock().toISOString() : null;
        entry.doneBy = status === "traite" ? text(by, 80) || "direction" : null;
        return publicEntry(entry);
      });
    },

    async counts() {
      const messages = (await book.load()).messages;
      return { total: messages.length, nouveaux: messages.filter((entry) => entry.status === "nouveau").length };
    }
  });
}
