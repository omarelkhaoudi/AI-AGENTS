import { isEmailAddress } from "../integrations/email-smtp.js";
import { AccountError, normalizeEmail } from "./accounts.js";

// What the platform publishes of itself: who is behind the site (the legal
// notice), and whether search engines may list it. Both are set by the
// platform's administrators on their screen, never in the code: a legal
// identity is given by the company, not guessed.
//
// Until the site is opened to search engines, every page asks them not to
// list it (public-pages.js).

const KEY = "public_site";
const CACHE_MS = 30_000;

// « needed »: what article 29 of the law 31-08 asks of a company that sells
// online. The screen says which are missing; the page shows what is filled.
export const IDENTITY_FIELDS = Object.freeze([
  Object.freeze({ id: "legalName", label: "Raison sociale", needed: true }),
  Object.freeze({ id: "legalForm", label: "Forme juridique", needed: false }),
  Object.freeze({ id: "capital", label: "Capital social", needed: true }),
  Object.freeze({ id: "address", label: "Siège social", needed: true }),
  Object.freeze({ id: "tradeRegister", label: "Registre du commerce (ville et numéro)", needed: true }),
  Object.freeze({ id: "taxId", label: "Identifiant fiscal (IF)", needed: true }),
  Object.freeze({ id: "ice", label: "ICE", needed: false }),
  Object.freeze({ id: "phone", label: "Téléphone", needed: true }),
  Object.freeze({ id: "email", label: "E-mail de contact", needed: true }),
  Object.freeze({ id: "publisher", label: "Responsable de la publication", needed: false }),
  Object.freeze({ id: "cndp", label: "CNDP : numéros de récépissé ou d'autorisation", needed: false })
]);
const MAX_VALUE = 300;

const emptyIdentity = () => Object.fromEntries(IDENTITY_FIELDS.map(({ id }) => [id, ""]));

function readIdentity(input = {}) {
  const identity = emptyIdentity();
  for (const { id, label } of IDENTITY_FIELDS) {
    const value = typeof input[id] === "string" ? input[id].replace(/\s+/g, " ").trim() : "";
    if (value.length > MAX_VALUE) {
      throw new AccountError(`${label} : ${MAX_VALUE} caractères au plus.`, "SITE_INVALID");
    }
    identity[id] = value;
  }
  if (identity.email) {
    identity.email = normalizeEmail(identity.email);
    if (!isEmailAddress(identity.email)) {
      throw new AccountError("L'e-mail de contact n'est pas valide.", "EMAIL_INVALID");
    }
  }
  if (identity.phone && !/^\+?[\d\s().-]{8,30}$/.test(identity.phone)) {
    throw new AccountError("Le téléphone : des chiffres, avec l'indicatif si possible (+212…).", "SITE_INVALID");
  }
  return identity;
}

export const missingIdentity = (identity) => IDENTITY_FIELDS.filter(({ id, needed }) => needed && !identity[id]).map(({ label }) => label);

export function createSiteService({ store, clock = () => new Date(), assertAdmin, log = () => {} }) {
  let cached = null;
  let readAt = 0;

  // Read at most every half minute: the public page asks at each visit. A
  // database that does not answer closes nothing but the search engines.
  async function read() {
    if (cached && clock().getTime() - readAt < CACHE_MS) {
      return cached;
    }
    try {
      const saved = await store.getSetting(KEY);
      cached = { identity: { ...emptyIdentity(), ...(saved?.identity ?? {}) }, indexable: saved?.indexable === true };
      readAt = clock().getTime();
    } catch (error) {
      log(`Réglages du site public illisibles : ${error?.message ?? error}`);
      return cached ?? { identity: emptyIdentity(), indexable: false };
    }
    return cached;
  }

  const screen = ({ identity, indexable }) => ({ fields: IDENTITY_FIELDS, identity, indexable, missing: missingIdentity(identity) });

  return Object.freeze({
    read,

    async settings(account) {
      assertAdmin(account);
      return screen(await read());
    },

    async save(account, input = {}) {
      assertAdmin(account);
      const identity = readIdentity(input.identity);
      const indexable = input.indexable === true;
      const missing = missingIdentity(identity);
      if (indexable && missing.length > 0) {
        throw new AccountError(`Avant d'ouvrir le site aux moteurs de recherche, complétez : ${missing.join(", ")}.`, "SITE_INCOMPLETE", 409);
      }
      const before = await read();
      await store.setSetting(KEY, { identity, indexable });
      cached = { identity, indexable };
      readAt = clock().getTime();
      const changed = IDENTITY_FIELDS.filter(({ id }) => identity[id] !== before.identity[id]).map(({ id }) => id);
      await store.record({ type: "public_site_set", accountId: account.id, metadata: { changed, indexable } });
      return screen(cached);
    }
  });
}
