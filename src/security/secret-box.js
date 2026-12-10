import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

// What must be read back and yet not lie in clear in the database: the secret
// of a person's authenticator app (CDC section 14, « chiffrement des données
// sensibles »). A password is hashed; this secret cannot be, since each code
// is computed from it.
//
// AES-256-GCM under a key the server holds outside the database
// (TWO_FACTOR_SECRET_KEY, 32 bytes written in base64 or in 64 hexadecimal
// characters). A copy of the database alone, a backup included, then gives
// no code. What is sealed is written « enc:v1:<iv>.<tag>.<data> ».
//
// Without a key nothing is sealed and everything reads as before. A value
// sealed that cannot be opened (no key, another key) is an error, never an
// absent secret: an account whose second step cannot be checked must not
// open as if it had none.

const PREFIX = "enc:v1:";

export class SecretBoxError extends Error {
  constructor(message, code) {
    super(message);
    this.name = "SecretBoxError";
    this.code = code;
  }
}

export function readSecretKey(written) {
  const value = String(written ?? "").trim();
  if (value === "") {
    return null;
  }
  const key = /^[0-9a-fA-F]{64}$/.test(value) ? Buffer.from(value, "hex") : Buffer.from(value, "base64");
  if (key.length !== 32) {
    throw new SecretBoxError("TWO_FACTOR_SECRET_KEY must be 32 bytes, in base64 or in 64 hexadecimal characters.", "SECRET_KEY_INVALID");
  }
  return key;
}

export const isSealed = (value) => typeof value === "string" && value.startsWith(PREFIX);

export function createSecretBox(key = null) {
  return Object.freeze({
    configured: key !== null,
    // null and "" stay as they are; what is already sealed is not sealed twice.
    seal(value) {
      if (key === null || value === null || value === undefined || value === "" || isSealed(value)) {
        return value ?? null;
      }
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      const data = Buffer.concat([cipher.update(String(value), "utf8"), cipher.final()]);
      return `${PREFIX}${iv.toString("base64url")}.${cipher.getAuthTag().toString("base64url")}.${data.toString("base64url")}`;
    },
    open(value) {
      if (!isSealed(value)) {
        return value ?? null;
      }
      if (key === null) {
        throw new SecretBoxError("A sealed secret cannot be read: TWO_FACTOR_SECRET_KEY is not set on this server.", "SECRET_KEY_MISSING");
      }
      const [iv, tag, data] = value.slice(PREFIX.length).split(".").map((part) => Buffer.from(part ?? "", "base64url"));
      try {
        const decipher = createDecipheriv("aes-256-gcm", key, iv);
        decipher.setAuthTag(tag);
        return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
      } catch {
        throw new SecretBoxError("A sealed secret cannot be read: it was sealed under another key, or altered.", "SECRET_UNREADABLE");
      }
    }
  });
}

export function createSecretBoxFromEnv(env = process.env) {
  return createSecretBox(readSecretKey(env.TWO_FACTOR_SECRET_KEY));
}
