import { nameKey } from "../agent/client-book.js";

// The scope « ses propres dossiers » of the rights (cahier des charges
// plateforme, section 7): a person held to it sees only the clients, quotes,
// documents and orders that are theirs. What makes a record theirs is what
// the cockpit already says of who sells:
// - a client sheet: its « suivi par » (seller) is the person, or the person
//   opened it;
// - a quote: its attribution names the person as its seller;
// - a document or an order: its quote is theirs, or its client is one of their
//   sheets.
// The person is known by the name the portal gave, whole or by first name
// (« Sara Alami » or « Sara »), as a seller is written on a sheet or a quote.

const fold = (value) => String(value ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

export function personKeys(principal) {
  const whole = fold(principal?.name);
  const keys = new Set();
  if (whole) {
    keys.add(whole);
    keys.add(whole.split(" ")[0]);
  }
  const mail = fold(principal?.email).split("@")[0];
  if (mail) {
    keys.add(mail);
  }
  return keys;
}

// The people of a person's services (rights.js): those of every service whose
// members name them, by name, first name or e-mail. Empty when they are in
// none: they then see their own records only.
export function teamOf(principal, services = []) {
  const own = personKeys(principal);
  const memberKeys = (member) => (member.includes("@") ? personKeys({ email: member }) : personKeys({ name: member }));
  const team = new Set();
  for (const service of services) {
    const members = service.members ?? [];
    if (members.some((member) => [...memberKeys(member)].some((key) => own.has(key)))) {
      for (const member of members) {
        team.add(member);
      }
    }
  }
  return [...team];
}

// The records of one person (and of their team, when held to it), read from
// the client sheets and the sales book.
export function createOwnership({ principal, clients = [], salesState = {}, team = [] }) {
  const keys = personKeys(principal);
  for (const member of team) {
    for (const key of member.includes("@") ? personKeys({ email: member }) : personKeys({ name: member })) {
      keys.add(key);
    }
  }
  const isPerson = (value) => keys.size > 0 && keys.has(fold(value));
  const userId = principal?.userId ?? null;
  const ownSheets = clients.filter((client) => isPerson(client.seller) || (userId && client.history?.[0]?.by === userId));
  const ownNames = new Set(ownSheets.map((client) => nameKey(client.name)));
  const quotes = salesState.quotes ?? {};
  const ownQuote = (number) => {
    const entry = number === undefined || number === null || number === "" ? null : quotes[String(number)];
    return Boolean(entry && isPerson(entry.attribution?.seller));
  };
  const ownClientName = (name) => Boolean(name) && ownNames.has(nameKey(typeof name === "object" ? name.name : name));
  const quoteOf = (document) => document?.quoteNumber ?? document?.quoteReference ?? document?.dossier?.quoteNumber ?? null;

  return Object.freeze({
    keys,
    ownClient: (client) => ownSheets.includes(client) || isPerson(client?.seller) || (userId && client?.history?.[0]?.by === userId),
    ownClientName,
    ownQuote,
    // A document: a quote by its own number, another by its quote; any by its client.
    ownDocument: (document) => {
      const type = document?.type ?? document?.documentType;
      const number = document?.number ?? document?.documentNumber;
      return (type === "quote" && ownQuote(number)) || ownQuote(quoteOf(document)) || ownClientName(document?.client);
    },
    ownOrder: (order) => ownQuote(order?.quoteNumber) || ownClientName(order?.client)
  });
}
