import net from "node:net";
import tls from "node:tls";
import { EmailError } from "./email-smtp.js";

// The company's mailbox, read (premier cahier des charges, « e-mail entrant »):
// the cockpit asks its mail server (IMAP) for the messages not yet seen,
// fetches each one whole without marking it, and marks it seen only once it is
// kept (email-inbox.js). No library: the conversation with the server is a few
// commands, as for sending (email-smtp.js).
//
// The connection is encrypted from the start (port 993). IMAP_SECURE=none is
// for a server on the same machine only, and for the tests.

export const MAX_MESSAGE_BYTES = 15 * 1024 * 1024;
const TIMEOUT_MS = 30_000;

// IMAP_HOST, IMAP_PORT (993), IMAP_SECURE (tls | none), IMAP_USER,
// IMAP_PASSWORD, IMAP_MAILBOX (INBOX) and IMAP_POLL_MINUTES (5).
export function imapSettingsFromEnv(env = process.env) {
  const value = (name) => String(env[name] ?? "").trim();
  const port = Number.parseInt(value("IMAP_PORT") || "993", 10);
  const minutes = Number.parseInt(value("IMAP_POLL_MINUTES") || "5", 10);
  const missing = [
    ...(value("IMAP_HOST") ? [] : ["IMAP_HOST"]),
    ...(value("IMAP_USER") ? [] : ["IMAP_USER"]),
    ...(value("IMAP_PASSWORD") ? [] : ["IMAP_PASSWORD"])
  ];
  return Object.freeze({
    configured: missing.length === 0,
    missing,
    host: value("IMAP_HOST"),
    port: Number.isInteger(port) && port > 0 ? port : 993,
    secure: value("IMAP_SECURE").toLowerCase() === "none" ? "none" : "tls",
    user: value("IMAP_USER"),
    password: value("IMAP_PASSWORD"),
    mailbox: value("IMAP_MAILBOX") || "INBOX",
    pollMinutes: Number.isInteger(minutes) && minutes >= 1 ? Math.min(minutes, 60) : 5
  });
}

// An IMAP string: quoted, its backslashes and quotes escaped; a line break
// never reaches the server.
export function imapString(value) {
  return `"${String(value ?? "").replace(/[\r\n]/g, "").replace(/(["\\])/g, "\\$1")}"`;
}

// connect(options) -> socket: a seam for the tests, which run a server of
// their own.
export function createImapReader(settings, { connect = null } = {}) {
  async function session(work) {
    if (!settings.configured) {
      throw new EmailError(`La boîte de réception n'est pas configurée : renseignez ${settings.missing.join(", ")} dans .env.`, "IMAP_NOT_CONFIGURED");
    }
    const open = connect ?? ((options) => (options.tls ? tls.connect({ host: options.host, port: options.port, servername: options.host }) : net.connect({ host: options.host, port: options.port })));
    const socket = open({ host: settings.host, port: settings.port, tls: settings.secure === "tls" });
    const reader = responses(socket);
    let tag = 0;
    // A command and everything the server says until it answers it.
    const command = async (line, code = "IMAP_REFUSED") => {
      tag += 1;
      const id = `A${tag}`;
      socket.write(`${id} ${line}\r\n`);
      const untagged = [];
      for (;;) {
        const response = await reader.next();
        if (response.text.startsWith(`${id} `)) {
          const status = response.text.slice(id.length + 1, id.length + 3).toUpperCase();
          if (status !== "OK") {
            throw new EmailError(code === "IMAP_AUTH_FAILED"
              ? "Le serveur de la boîte refuse l'identifiant ou le mot de passe (IMAP_USER, IMAP_PASSWORD)."
              : `Le serveur de la boîte a répondu : ${response.text.slice(id.length + 1, 300)}`, code);
          }
          return untagged;
        }
        untagged.push(response);
      }
    };
    try {
      const greeting = await reader.next();
      if (!/^\* (OK|PREAUTH)\b/i.test(greeting.text)) {
        throw new EmailError(`Le serveur de la boîte refuse la connexion : ${greeting.text.slice(0, 200)}`, "IMAP_REFUSED");
      }
      if (!/^\* PREAUTH\b/i.test(greeting.text)) {
        await command(`LOGIN ${imapString(settings.user)} ${imapString(settings.password)}`, "IMAP_AUTH_FAILED");
      }
      await command(`SELECT ${imapString(settings.mailbox)}`);
      const result = await work(command);
      socket.write(`A${tag + 1} LOGOUT\r\n`);
      return result;
    } catch (error) {
      if (error instanceof EmailError) {
        throw error;
      }
      throw new EmailError(`Le serveur de la boîte ${settings.host} est injoignable (${error.code ?? error.message}).`, "IMAP_UNREACHABLE");
    } finally {
      reader.stop();
      socket.end();
      // The exchange is over: an error that comes after it changes nothing, and
      // unheard it would stop the whole server.
      socket.on("error", () => {});
    }
  }

  return Object.freeze({
    configured: settings.configured,
    mailbox: settings.mailbox,

    // The messages not yet seen, oldest first, max at a time: { uid, size,
    // raw } (raw: the whole message, bytes), or { uid, size, tooLarge: true,
    // headers } past MAX_MESSAGE_BYTES. Nothing is marked seen here.
    async unseen({ max = 20 } = {}) {
      return session(async (command) => {
        const found = await command("UID SEARCH UNSEEN");
        const uids = found.flatMap((response) => (/^\* SEARCH\b/i.test(response.text) ? response.text.replace(/^\* SEARCH/i, "").trim().split(/\s+/).filter(Boolean).map(Number) : []))
          .filter((uid) => Number.isInteger(uid) && uid > 0)
          .sort((a, b) => a - b)
          .slice(0, max);
        const messages = [];
        for (const uid of uids) {
          const sized = await command(`UID FETCH ${uid} (UID RFC822.SIZE)`);
          const size = Number(/RFC822\.SIZE (\d+)/i.exec(sized.map((response) => response.text).join(" "))?.[1] ?? 0);
          if (size > MAX_MESSAGE_BYTES) {
            const head = await command(`UID FETCH ${uid} (UID BODY.PEEK[HEADER])`);
            messages.push({ uid, size, tooLarge: true, headers: head.flatMap((response) => response.literals)[0] ?? Buffer.alloc(0) });
            continue;
          }
          const body = await command(`UID FETCH ${uid} (UID BODY.PEEK[])`);
          const raw = body.flatMap((response) => response.literals)[0];
          if (raw) {
            messages.push({ uid, size: raw.length, raw });
          }
        }
        return messages;
      });
    },

    // Marked seen once kept: a message is read once.
    async markSeen(uids) {
      const list = [...new Set(uids)].filter((uid) => Number.isInteger(uid) && uid > 0);
      if (list.length === 0) {
        return;
      }
      await session((command) => command(`UID STORE ${list.join(",")} +FLAGS.SILENT (\\Seen)`));
    }
  });
}

// The server's responses, one at a time, each with its literals: a line that
// ends with {n} is followed by n bytes, then the line goes on.
function responses(socket) {
  let buffer = Buffer.alloc(0);
  let current = null;
  let need = 0;
  const ready = [];
  const waiting = [];
  let failure = null;
  const settle = () => {
    while (ready.length > 0 && waiting.length > 0) {
      waiting.shift().resolve(ready.shift());
    }
    if (failure) {
      while (waiting.length > 0) {
        waiting.shift().reject(failure);
      }
    }
  };
  const parse = () => {
    for (;;) {
      if (need > 0) {
        if (buffer.length < need) {
          return;
        }
        current.literals.push(buffer.subarray(0, need));
        buffer = buffer.subarray(need);
        need = 0;
        continue;
      }
      const end = buffer.indexOf("\r\n");
      if (end < 0) {
        return;
      }
      const line = buffer.subarray(0, end).toString("utf8");
      buffer = buffer.subarray(end + 2);
      current = current ?? { text: "", literals: [] };
      current.text += line;
      const literal = /\{(\d+)\}$/.exec(line);
      if (literal) {
        need = Number(literal[1]);
        if (need === 0) {
          current.literals.push(Buffer.alloc(0));
        }
        continue;
      }
      ready.push(current);
      current = null;
    }
  };
  const onData = (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    parse();
    settle();
  };
  const onEnd = (error) => {
    failure = error instanceof Error ? error : Object.assign(new Error("connexion fermée"), { code: "ECONNRESET" });
    settle();
  };
  const onTimeout = () => {
    failure = Object.assign(new Error("délai dépassé"), { code: "ETIMEDOUT" });
    settle();
    socket.destroy();
  };
  socket.on("data", onData);
  socket.on("error", onEnd);
  socket.on("close", onEnd);
  socket.setTimeout?.(TIMEOUT_MS, onTimeout);
  return {
    next: () => new Promise((resolve, reject) => {
      waiting.push({ resolve, reject });
      settle();
    }),
    stop: () => {
      socket.off("data", onData);
      socket.off("error", onEnd);
      socket.off("close", onEnd);
    }
  };
}
