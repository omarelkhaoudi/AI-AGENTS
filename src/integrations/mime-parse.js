// An e-mail as it arrives (RFC 5322 and MIME), read into what the cockpit keeps:
// who sent it, to whom, its subject and date, its text, and its attachments.
// Only what a mail program shows is kept: the text part (or the HTML one
// turned into text), and the files joined. Nothing in it is ever run.

export const MAX_TEXT = 20_000;

const latin1 = new TextDecoder("latin1");

function decodeBytes(bytes, charset = "utf-8") {
  const name = String(charset || "utf-8").trim().toLowerCase().replace(/^"|"$/g, "");
  try {
    return new TextDecoder(name === "us-ascii" ? "utf-8" : name, { fatal: false }).decode(bytes);
  } catch {
    return latin1.decode(bytes);
  }
}

function quotedPrintable(text, { header = false } = {}) {
  const source = header ? text.replace(/_/g, " ") : text.replace(/=\r?\n/g, "");
  const bytes = [];
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (char === "=" && /^[0-9A-Fa-f]{2}$/.test(source.slice(index + 1, index + 3))) {
      bytes.push(Number.parseInt(source.slice(index + 1, index + 3), 16));
      index += 2;
    } else {
      const code = char.charCodeAt(0);
      if (code < 0x80) {
        bytes.push(code);
      } else {
        bytes.push(...Buffer.from(char, "utf8"));
      }
    }
  }
  return Buffer.from(bytes);
}

// « =?UTF-8?B?...?= » and « =?iso-8859-1?Q?...?= » words, as headers write
// what is not plain ASCII; two encoded words side by side join without space.
export function decodeHeader(value) {
  return String(value ?? "")
    .replace(/(=\?[^?]+\?[BbQq]\?[^?]*\?=)\s+(?==\?)/g, "$1")
    .replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g, (_match, charset, encoding, text) => {
      const bytes = encoding.toUpperCase() === "B" ? Buffer.from(text, "base64") : quotedPrintable(text, { header: true });
      return decodeBytes(bytes, charset.replace(/\*.*$/, ""));
    })
    .replace(/\s+/g, " ")
    .trim();
}

// The headers of a part: unfolded, names in lower case, the first of each kept.
function readHeaders(text) {
  const headers = {};
  for (const line of text.replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/)) {
    const colon = line.indexOf(":");
    if (colon > 0) {
      const name = line.slice(0, colon).trim().toLowerCase();
      if (!(name in headers)) {
        headers[name] = line.slice(colon + 1).trim();
      }
    }
  }
  return headers;
}

// « text/plain; charset="utf-8"; name*=UTF-8''devis%20170.pdf » → value and parameters.
function parameters(value) {
  const [main, ...rest] = String(value ?? "").split(";");
  const params = {};
  for (const part of rest) {
    const equal = part.indexOf("=");
    if (equal < 0) {
      continue;
    }
    let name = part.slice(0, equal).trim().toLowerCase();
    let raw = part.slice(equal + 1).trim().replace(/^"(.*)"$/, "$1");
    if (name.endsWith("*")) {
      name = name.slice(0, -1);
      const match = /^([^']*)'[^']*'(.*)$/.exec(raw);
      if (match) {
        raw = decodeBytes(Buffer.from(match[2].replace(/%([0-9A-Fa-f]{2})/g, (_m, hex) => String.fromCharCode(Number.parseInt(hex, 16))), "latin1"), match[1] || "utf-8");
      }
    }
    params[name] = name in params ? params[name] + raw : raw;
  }
  return { value: main.trim().toLowerCase(), params };
}

function bodyBytes(body, encoding) {
  const kind = String(encoding ?? "").trim().toLowerCase();
  if (kind === "base64") {
    return Buffer.from(body.toString("latin1").replace(/[^A-Za-z0-9+/=]/g, ""), "base64");
  }
  if (kind === "quoted-printable") {
    return quotedPrintable(body.toString("latin1"));
  }
  return body;
}

// An HTML body as a person reads it: no script nor style, breaks where blocks end.
export function htmlToText(html) {
  return String(html ?? "")
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, "\"")
    .replace(/&#(\d+);/g, (_m, code) => String.fromCodePoint(Number(code)))
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n\s*\n+/g, "\n\n")
    .trim();
}

// « Mme Alami <alami@exemple.ma> » → { name, address }.
export function parseAddress(value) {
  const text = decodeHeader(value);
  const angle = /^(.*?)<([^<>\s]+@[^<>\s]+)>/.exec(text);
  if (angle) {
    return { name: angle[1].trim().replace(/^"|"$/g, ""), address: angle[2].trim().toLowerCase() };
  }
  const bare = /([^\s<>",;]+@[^\s<>",;]+)/.exec(text);
  return { name: "", address: bare ? bare[1].toLowerCase() : "" };
}

function walk(raw, found, depth = 0) {
  const split = raw.indexOf("\r\n\r\n") >= 0 ? raw.indexOf("\r\n\r\n") : raw.indexOf("\n\n");
  const separator = raw.indexOf("\r\n\r\n") >= 0 ? 4 : 2;
  const headerText = split >= 0 ? raw.subarray(0, split).toString("latin1") : raw.toString("latin1");
  const body = split >= 0 ? raw.subarray(split + separator) : Buffer.alloc(0);
  const headers = readHeaders(headerText);
  const type = parameters(headers["content-type"] || "text/plain");
  const disposition = parameters(headers["content-disposition"] || "");
  if (type.value.startsWith("multipart/") && type.params.boundary && depth < 10) {
    const boundary = Buffer.from(`--${type.params.boundary}`);
    let start = body.indexOf(boundary);
    while (start >= 0) {
      const lineEnd = body.indexOf("\n", start);
      if (lineEnd < 0 || body.subarray(start + boundary.length, start + boundary.length + 2).toString() === "--") {
        break;
      }
      const next = body.indexOf(boundary, lineEnd);
      const part = body.subarray(lineEnd + 1, next >= 0 ? next : body.length);
      walk(part.subarray(0, part.length - (part.subarray(-2).toString() === "\r\n" ? 2 : part.subarray(-1).toString() === "\n" ? 1 : 0)), found, depth + 1);
      start = next;
    }
    return headers;
  }
  if (type.value === "message/rfc822" && depth < 10) {
    found.attachments.push({ name: "message-joint.eml", type: type.value, bytes: bodyBytes(body, headers["content-transfer-encoding"]) });
    return headers;
  }
  const bytes = bodyBytes(body, headers["content-transfer-encoding"]);
  const name = decodeHeader(disposition.params.filename || type.params.name || "");
  const attached = disposition.value === "attachment" || (name && !type.value.startsWith("text/"));
  if (attached || (!type.value.startsWith("text/") && type.value !== "")) {
    found.attachments.push({ name: name || `piece-jointe-${found.attachments.length + 1}`, type: type.value || "application/octet-stream", bytes });
  } else if (type.value === "text/html") {
    found.html.push(decodeBytes(bytes, type.params.charset));
  } else {
    found.text.push(decodeBytes(bytes, type.params.charset));
  }
  return headers;
}

// raw: the whole message, bytes. The text is the plain one when there is one,
// else the HTML one read as text, cut at MAX_TEXT characters.
export function parseEmail(raw) {
  const bytes = Buffer.isBuffer(raw) ? raw : Buffer.from(String(raw ?? ""), "latin1");
  const found = { text: [], html: [], attachments: [] };
  const headers = walk(bytes, found);
  const plain = found.text.join("\n\n").trim();
  const text = (plain || htmlToText(found.html.join("\n\n"))).replace(/\r\n/g, "\n");
  const date = new Date(headers.date ?? "");
  return {
    from: parseAddress(headers.from ?? ""),
    replyTo: headers["reply-to"] ? parseAddress(headers["reply-to"]) : null,
    to: decodeHeader(headers.to ?? "").slice(0, 300),
    subject: decodeHeader(headers.subject ?? "").slice(0, 300),
    date: Number.isNaN(date.getTime()) ? null : date.toISOString(),
    messageId: String(headers["message-id"] ?? "").trim().slice(0, 300),
    text: text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text,
    truncated: text.length > MAX_TEXT,
    attachments: found.attachments
  };
}
