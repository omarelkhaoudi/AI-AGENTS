import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { createSmtpMailer, emailSettingsFromEnv } from "../src/integrations/email-smtp.js";
import { retryingFetch, withRetry } from "../src/integrations/retry.js";
import { PrismaRepository } from "../src/persistence/prisma-repository.js";
import { createSecretBox, createSecretBoxFromEnv, isSealed, readSecretKey } from "../src/security/secret-box.js";
import { createTotpSecret, currentStep, totpCode, verifyTotp } from "../src/security/two-factor.js";

// What remained of the CDC's security: the authenticator's secret sealed in
// the database, and a second try when an outside service fails for a moment.
// Every name, key and address below is invented for the test.

const key = () => randomBytes(32);

// The one table the two-step sign-in touches, as Prisma answers.
function fakePrisma(rows) {
  return {
    rows,
    userCredential: {
      findUnique: async ({ where }) => (rows.has(where.userId) ? { ...rows.get(where.userId) } : null),
      update: async ({ where, data }) => {
        rows.set(where.userId, { ...rows.get(where.userId), ...data });
        return { ...rows.get(where.userId) };
      }
    }
  };
}

test("a sealed secret opens under its key only, and is never read as an absent one", () => {
  const box = createSecretBox(key());
  const secret = createTotpSecret();
  const sealed = box.seal(secret);
  assert.ok(isSealed(sealed));
  assert.equal(sealed.includes(secret), false);
  assert.notEqual(box.seal(secret), sealed, "sealed twice, written differently");
  assert.equal(box.open(sealed), secret);
  assert.equal(box.seal(sealed), sealed, "what is sealed is not sealed again");
  assert.equal(box.seal(null), null);
  assert.equal(box.open("SECRETENCLAIR"), "SECRETENCLAIR", "a secret written before the key reads as it is");

  assert.throws(() => createSecretBox(key()).open(sealed), { code: "SECRET_UNREADABLE" }, "another key");
  // Altered in the middle of its data: the last base64 letter may carry
  // unused bits only, and changing it would change no byte at all.
  const at = sealed.lastIndexOf(".") + 2;
  const altered = `${sealed.slice(0, at)}${sealed[at] === "A" ? "B" : "A"}${sealed.slice(at + 1)}`;
  assert.throws(() => box.open(altered), { code: "SECRET_UNREADABLE" }, "altered");
  assert.throws(() => createSecretBox(null).open(sealed), { code: "SECRET_KEY_MISSING" }, "no key");
  assert.equal(createSecretBox(null).seal(secret), secret, "without a key nothing is sealed");
});

test("the key is 32 bytes, in base64 or hexadecimal, or the server does not start", () => {
  const bytes = key();
  assert.deepEqual(readSecretKey(bytes.toString("base64")), bytes);
  assert.deepEqual(readSecretKey(bytes.toString("hex")), bytes);
  assert.equal(readSecretKey(""), null);
  assert.throws(() => readSecretKey("trop-court"), { code: "SECRET_KEY_INVALID" });
  assert.throws(() => createSecretBoxFromEnv({ TWO_FACTOR_SECRET_KEY: "abcd" }), { code: "SECRET_KEY_INVALID" });
  assert.equal(createSecretBoxFromEnv({}).configured, false);
});

test("in the database the authenticator's secret is sealed; the sign-in still checks its codes", async () => {
  const prisma = fakePrisma(new Map([["direction", { userId: "direction", passwordHash: "hash" }]]));
  const repository = new PrismaRepository({ prisma, secretBox: createSecretBox(key()) });
  const secret = createTotpSecret();
  const now = new Date("2026-12-10T09:00:00Z");

  await repository.updateTwoFactor("direction", { pendingSecret: secret });
  assert.ok(isSealed(prisma.rows.get("direction").totpPendingSecret));
  const saved = await repository.updateTwoFactor("direction", { secret, pendingSecret: null, enabledAt: now.toISOString() });
  const stored = prisma.rows.get("direction");
  assert.ok(isSealed(stored.totpSecret));
  assert.equal(JSON.stringify(stored).includes(secret), false, "the database holds no secret in clear");
  assert.equal(stored.totpPendingSecret, null);
  assert.equal(saved.secret, secret);

  const read = await repository.getTwoFactor("direction");
  assert.equal(verifyTotp(read.secret, totpCode(secret, currentStep(now)), { now }), currentStep(now));
});

test("a secret written in clear before the key is sealed at its first reading; without a key nothing changes", async () => {
  const secret = createTotpSecret();
  const prisma = fakePrisma(new Map([["direction", { userId: "direction", passwordHash: "hash", totpSecret: secret }]]));
  const without = new PrismaRepository({ prisma, secretBox: createSecretBox(null) });
  assert.equal((await without.getTwoFactor("direction")).secret, secret);
  assert.equal(prisma.rows.get("direction").totpSecret, secret, "no key: stored as before");

  const box = createSecretBox(key());
  const withKey = new PrismaRepository({ prisma, secretBox: box });
  assert.equal((await withKey.getTwoFactor("direction")).secret, secret);
  assert.ok(isSealed(prisma.rows.get("direction").totpSecret), "sealed without the person setting the app up again");
  assert.equal(box.open(prisma.rows.get("direction").totpSecret), secret);

  // The key lost: the account does not open as if it had no second step.
  await assert.rejects(without.getTwoFactor("direction"), { code: "SECRET_KEY_MISSING" });
});

test("a call that fails for a moment is tried again; a refusal is not", async () => {
  const answers = [{ status: 503 }, { status: 429 }, { status: 200 }];
  const waits = [];
  let calls = 0;
  const fetchOk = retryingFetch(async () => answers[calls++], { delays: [10, 20], sleep: async (ms) => waits.push(ms) });
  assert.equal((await fetchOk("https://exemple.invalid")).status, 200);
  assert.deepEqual([calls, waits], [3, [10, 20]]);

  calls = 0;
  const refused = retryingFetch(async () => { calls += 1; return { status: 400 }; }, { delays: [10, 20], sleep: async () => {} });
  assert.equal((await refused("https://exemple.invalid")).status, 400);
  assert.equal(calls, 1, "a refusal is given back at once");

  calls = 0;
  const down = retryingFetch(async () => { calls += 1; return { status: 503 }; }, { delays: [10, 20], sleep: async () => {} });
  assert.equal((await down("https://exemple.invalid")).status, 503, "still failing: the last answer, for the caller to read");
  assert.equal(calls, 3);

  calls = 0;
  const offline = retryingFetch(async () => { calls += 1; throw new Error("réseau coupé"); }, { delays: [10, 20], sleep: async () => {} });
  await assert.rejects(offline("https://exemple.invalid"), /réseau coupé/);
  assert.equal(calls, 3);

  calls = 0;
  await assert.rejects(withRetry(async () => { calls += 1; throw Object.assign(new Error("refus"), { code: "REFUSED" }); }, { delays: [1], transient: (error) => error.code !== "REFUSED" }), /refus/);
  assert.equal(calls, 1);
  assert.equal(await withRetry(async (attempt) => { if (attempt === 0) throw new Error("une fois"); return "fait"; }, { delays: [1], sleep: async () => {} }), "fait");
});

test("an e-mail whose server cannot be reached is tried three times, then said to have failed", async () => {
  const settings = emailSettingsFromEnv({ SMTP_HOST: "127.0.0.1", SMTP_PORT: "1", SMTP_SECURE: "none", SMTP_FROM: "contact@exemple.ma" }, {});
  const waits = [];
  const mailer = createSmtpMailer(settings, { retryDelays: [5, 10], sleep: async (ms) => waits.push(ms) });
  await assert.rejects(mailer.send({ to: "client@exemple.ma", subject: "Essai", text: "Essai" }), { code: "EMAIL_UNREACHABLE" });
  assert.deepEqual(waits, [5, 10]);

  // An address the server would refuse is not tried again.
  await assert.rejects(mailer.send({ to: "pas une adresse", subject: "Essai", text: "Essai" }), { code: "EMAIL_ADDRESS_INVALID" });
  assert.deepEqual(waits, [5, 10]);
});
