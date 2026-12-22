import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { createMemoryPlatformStore } from "../src/platform/memory-store.js";
import { createPlatformMailer, createTestInbox } from "../src/platform/mailer.js";
import { buildPlatform, readCookie, SESSION_COOKIE } from "../src/platform/server.js";
import { googleConfigFrom } from "../src/platform/google-signin.js";

// « Continuer avec Google » on the portal, against an invented Google: no real
// client, no real secret, no real person.
const BASE_URL = "https://portail.exemple.ma";
const GOOGLE = Object.freeze({ clientId: "client-essai.apps.googleusercontent.com", clientSecret: "secret-essai" });
const PASSWORD = "example-atelier-26";
const COOKIE = "__Host-portal_google";

const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
const idToken = (claims) => `${encode({ alg: "RS256", typ: "JWT" })}.${encode(claims)}.signature-non-lue`;

function setUp({ google = GOOGLE, person = {}, tokenStatus = 200 } = {}) {
  let now = new Date("2026-12-22T09:00:00Z");
  const clock = () => now;
  const store = createMemoryPlatformStore({ clock });
  const mailer = createPlatformMailer({ env: {}, inbox: createTestInbox({ clock }) });
  const calls = [];
  // Google's token endpoint: it answers for the nonce of the last start.
  let nonce = "";
  const fetchImpl = async (url, init) => {
    const form = new URLSearchParams(init.body);
    calls.push({ url, form });
    return {
      ok: tokenStatus === 200,
      status: tokenStatus,
      json: async () => ({
        access_token: "jeton-essai",
        id_token: idToken({ iss: "https://accounts.google.com", aud: GOOGLE.clientId, exp: Math.floor(clock().getTime() / 1000) + 3600, nonce, email: "nadia@atelier.ma", email_verified: true, name: "Nadia Alaoui", sub: "1234", ...person })
      })
    };
  };
  const app = buildPlatform({ store, mailer, baseUrl: BASE_URL, clock, fetchImpl, google });
  const start = async (query = "langue=fr&source=instagram") => {
    const response = await app.inject({ method: "GET", url: `/api/auth/google?${query}` });
    const location = new URL(response.headers.location);
    nonce = location.searchParams.get("nonce");
    return { response, location, cookie: readCookie(String(response.headers["set-cookie"]), COOKIE) };
  };
  const back = (query, cookie) => app.inject({ method: "GET", url: `/api/auth/google/retour?${query}`, headers: cookie ? { cookie: `${COOKIE}=${cookie}` } : {} });
  const sessionOf = (response) => readCookie([response.headers["set-cookie"]].flat().join("; "), SESSION_COOKIE);
  return { app, store, calls, start, back, sessionOf, advance: (minutes) => { now = new Date(now.getTime() + minutes * 60_000); } };
}

test("Google is offered only with its client id and secret", async () => {
  assert.equal(googleConfigFrom({ GOOGLE_CLIENT_ID: "x" }), null);
  assert.deepEqual(googleConfigFrom({ GOOGLE_CLIENT_ID: " a ", GOOGLE_CLIENT_SECRET: " b " }), { clientId: "a", clientSecret: "b" });
  const { app } = setUp({ google: null });
  assert.equal((await app.inject({ method: "GET", url: "/api/auth/google" })).statusCode, 404);
  assert.equal((await app.inject({ method: "GET", url: "/api/config" })).json().google, false);
  const offered = setUp();
  assert.equal((await offered.app.inject({ method: "GET", url: "/api/config" })).json().google, true);
});

test("a new person signs up with Google: PKCE, state and nonce checked, an account opened and confirmed, a session", async () => {
  const context = setUp();
  const { response, location, cookie } = await context.start();
  assert.equal(response.statusCode, 302);
  assert.equal(location.origin + location.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
  assert.deepEqual(
    ["client_id", "redirect_uri", "response_type", "scope", "code_challenge_method", "prompt"].map((name) => location.searchParams.get(name)),
    [GOOGLE.clientId, `${BASE_URL}/api/auth/google/retour`, "code", "openid email profile", "S256", "select_account"]
  );
  const setCookie = String(response.headers["set-cookie"]);
  assert.match(setCookie, /^__Host-portal_google=[\w-]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=600; Secure$/);

  const done = await context.back(`code=code-essai&state=${location.searchParams.get("state")}`, cookie);
  assert.equal(done.statusCode, 302);
  assert.equal(done.headers.location, `${BASE_URL}/#/connecte`);
  const { form } = context.calls[0];
  assert.deepEqual([form.get("code"), form.get("client_id"), form.get("client_secret"), form.get("grant_type"), form.get("redirect_uri")], ["code-essai", GOOGLE.clientId, GOOGLE.clientSecret, "authorization_code", `${BASE_URL}/api/auth/google/retour`]);
  assert.equal(createHash("sha256").update(form.get("code_verifier")).digest("base64url"), location.searchParams.get("code_challenge"), "the verifier answers the challenge");

  const session = context.sessionOf(done);
  assert.ok(session);
  const me = (await context.app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie: `${SESSION_COOKIE}=${session}` } })).json();
  assert.deepEqual([me.account.email, me.account.name, me.account.emailVerified], ["nadia@atelier.ma", "Nadia Alaoui", true]);
  const created = (await context.store.events({ type: "account_created" }))[0];
  assert.deepEqual(created.metadata, { language: "fr", source: "instagram", method: "google" });
  assert.match([done.headers["set-cookie"]].flat().join(" | "), /__Host-portal_google=; Path=\/; HttpOnly; SameSite=Lax; Max-Age=0/, "the Google cookie is dropped");

  // Again, another day: the same account.
  const again = await context.start("langue=en");
  const second = await context.back(`code=code-2&state=${again.location.searchParams.get("state")}`, again.cookie);
  assert.equal(second.headers.location, `${BASE_URL}/en#/connecte`);
  assert.equal((await context.store.events({ type: "account_created" })).length, 1);
});

test("an account opened with a password and never confirmed loses that password when Google proves the address", async () => {
  const context = setUp();
  const post = (url, payload) => context.app.inject({ method: "POST", url, payload, headers: { "content-type": "application/json", origin: BASE_URL } });
  await post("/api/auth/signup", { name: "Quelqu'un", email: "nadia@atelier.ma", password: PASSWORD });
  const { location, cookie } = await context.start();
  const done = await context.back(`code=c&state=${location.searchParams.get("state")}`, cookie);
  assert.equal(done.headers.location, `${BASE_URL}/#/connecte`);
  const account = await context.store.findAccountByEmail("nadia@atelier.ma");
  assert.ok(account.emailVerifiedAt);
  assert.equal((await post("/api/auth/login", { email: "nadia@atelier.ma", password: PASSWORD })).statusCode, 401, "the password nobody proved is gone");

  // A confirmed account keeps its password.
  assert.equal((await post("/api/auth/forgot-password", { email: "nadia@atelier.ma" })).statusCode, 200);
});

test("what Google does not confirm, or a return that is not this browser's, opens no session and says why", async () => {
  const cases = [
    [{}, (ctx, start) => ctx.back(`code=c&state=autre-etat`, start.cookie), "erreur"],
    [{}, (ctx, start) => ctx.back(`code=c&state=${start.location.searchParams.get("state")}`, ""), "erreur"],
    [{}, (ctx, start) => ctx.back("error=access_denied", start.cookie), "annule"],
    [{}, async (ctx, start) => { ctx.advance(11); return ctx.back(`code=c&state=${start.location.searchParams.get("state")}`, start.cookie); }, "expire"],
    [{ person: { email_verified: false } }, (ctx, start) => ctx.back(`code=c&state=${start.location.searchParams.get("state")}`, start.cookie), "adresse"],
    [{ person: { aud: "un-autre-client" } }, (ctx, start) => ctx.back(`code=c&state=${start.location.searchParams.get("state")}`, start.cookie), "erreur"],
    [{ person: { iss: "https://faux.example" } }, (ctx, start) => ctx.back(`code=c&state=${start.location.searchParams.get("state")}`, start.cookie), "erreur"],
    [{ person: { nonce: "rejoue" } }, (ctx, start) => ctx.back(`code=c&state=${start.location.searchParams.get("state")}`, start.cookie), "erreur"],
    [{ person: { exp: 1 } }, (ctx, start) => ctx.back(`code=c&state=${start.location.searchParams.get("state")}`, start.cookie), "erreur"],
    [{ tokenStatus: 400 }, (ctx, start) => ctx.back(`code=c&state=${start.location.searchParams.get("state")}`, start.cookie), "refuse"]
  ];
  for (const [options, run, word] of cases) {
    const context = setUp(options);
    const start = await context.start();
    const response = await run(context, start);
    assert.equal(response.headers.location, `${BASE_URL}/#/connexion?google=${word}`, JSON.stringify(options));
    assert.equal(context.sessionOf(response), "");
    assert.equal(await context.store.findAccountByEmail("nadia@atelier.ma"), null);
  }
});
