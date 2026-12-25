// A client's exchanges on every channel, newest first (coordination of the
// channels, cahier des charges WhatsApp, P2): what they wrote and what the
// company answered on WhatsApp, by e-mail and on Instagram or Facebook, and
// what waits in « Validations » for them. Each channel is shown only to whom
// may read it: the WhatsApp conversations, the e-mails (sales) and the
// networks (marketing) keep their own rights.

export const EXCHANGE_CHANNELS = Object.freeze({ whatsapp: "WhatsApp", email: "E-mail", reseaux: "Réseaux" });
const MAX_EXCHANGES = 60;
const MAX_TEXT = 280;

const preview = (value) => {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT - 1)}…` : text;
};

// can(channel): whether the person reads that channel.
export function clientExchanges({ client, whatsapp = [], received = [], sent = [], socialItems = [], socialReplies = [], drafts = [], can = () => true }) {
  const phone = client?.phone || null;
  const email = client?.email ? String(client.email).toLowerCase() : null;
  const prospect = client?.prospect || null;
  const reference = client?.reference ?? null;
  const lines = [];
  if (can("whatsapp") && phone) {
    for (const message of whatsapp.filter((entry) => entry.number === phone)) {
      lines.push({ at: message.at, channel: "whatsapp", direction: message.direction === "in" ? "in" : "out", text: preview(message.text || (message.type ? `(${message.type})` : "")), status: message.direction === "out" ? message.status ?? null : null });
    }
  }
  if (can("email") && (email || reference)) {
    for (const entry of received.filter((mail) => (email && String(mail.from?.address ?? "").toLowerCase() === email) || (reference && mail.client?.reference === reference))) {
      lines.push({ at: entry.receivedAt ?? entry.date, channel: "email", direction: "in", subject: entry.subject ?? "", text: preview(entry.text) });
    }
    for (const entry of sent.filter((mail) => email && String(mail.to ?? "").toLowerCase() === email)) {
      lines.push({ at: entry.at, channel: "email", direction: "out", subject: entry.subject ?? "", text: preview(entry.text), status: entry.status ?? null, documents: entry.documents ?? [] });
    }
  }
  if (can("reseaux") && prospect) {
    const items = socialItems.filter((item) => item.prospect === prospect);
    const ids = new Set(items.map((item) => item.id));
    for (const item of items) {
      lines.push({ at: item.at ?? item.receivedAt, channel: "reseaux", direction: "in", platform: item.platform, text: preview(item.text || "(pièce jointe)") });
    }
    for (const reply of socialReplies.filter((entry) => ids.has(entry.itemId) && entry.status === "envoyee")) {
      lines.push({ at: reply.decidedAt ?? reply.preparedAt, channel: "reseaux", direction: "out", platform: reply.platform, text: preview(reply.text), status: "envoye" });
    }
  }
  const waiting = drafts
    .filter((draft) => ["a_valider", "reporte"].includes(draft.status))
    .filter((draft) => (draft.channel === "email" ? email && draft.email === email : phone && draft.phone === phone) || (client?.name && String(draft.recipient).toLowerCase() === client.name.toLowerCase()))
    .filter((draft) => can(draft.channel === "email" ? "email" : "whatsapp"))
    .map((draft) => ({ number: draft.number, channel: draft.channel === "email" ? "email" : "whatsapp", kind: draft.kind, subject: draft.subject ?? null, text: preview(draft.message), status: draft.status }));
  const exchanges = lines.filter((line) => line.at).sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, MAX_EXCHANGES);
  const lastIn = exchanges.find((line) => line.direction === "in") ?? null;
  return {
    exchanges,
    waiting,
    // Where the client last wrote: the channel to answer on.
    lastChannel: lastIn ? lastIn.channel : null,
    lastHeard: lastIn ? lastIn.at : null,
    hidden: Object.keys(EXCHANGE_CHANNELS).filter((channel) => !can(channel))
  };
}
