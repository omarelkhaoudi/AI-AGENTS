import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

// « Continuer avec Google » on the portal: one way more to open an account
// and to sign in, beside the e-mail and the password (accounts.js).
//
// OpenID Connect's authorisation code, with PKCE: the browser goes to Google
// and comes back with a code; the portal exchanges it for Google's ID token
// directly with Google, over TLS, with its secret. The token is read only
// from that answer (OpenID Connect Core 3.1.3.7: an ID token received
// directly from the token endpoint over TLS may be trusted without checking
// its signature), and only if it is for this portal (aud), from Google (iss),
// not expired, answers this very request (nonce), and says that Google
// verified the address (email_verified).
//
// What ties the return to the browser that left: a cookie of 10 minutes,
// HttpOnly, « __Host- » on HTTPS so that no other site of the domain can set
// it, holding the state, the PKCE verifier and the nonce.
//
// The portal keeps no Google token: the person is found by their address.

export const GOOGLE_AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_CODE_EXCHANGE_URL = "https://oauth2.googleapis.com/token";
export const GOOGLE_RETURN_PATH = "/api/auth/google/retour";
const ISSUERS = Object.freeze(["https://accounts.google.com", "accounts.google.com"]);
const STATE_MINUTES = 10;

export class GoogleSignInError extends Error {
  constructor(message, code) {
    super(message);
    this.name = "GoogleSignInError";
    this.code = code;
  }
}

// GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET: both, or Google is not offered.
export function googleConfigFrom(env = process.env) {
  const clientId = String(env.GOOGLE_CLIENT_ID ?? "").trim();
  const clientSecret = String(env.GOOGLE_CLIENT_SECRET ?? "").trim();
  return clientId && clientSecret ? Object.freeze({ clientId, clientSecret }) : null;
}

export const googleCookieName = (secure) => (secure ? "__Host-portal_google" : "portal_google");

const random = (bytes) => randomBytes(bytes).toString("base64url");
const sameText = (a, b) => {
  const left = Buffer.from(String(a ?? ""));
  const right = Buffer.from(String(b ?? ""));
  return left.length > 0 && left.length === right.length && timingSafeEqual(left, right);
};

function readIdToken(token) {
  const parts = String(token ?? "").split(".");
  if (parts.length !== 3) {
    throw new GoogleSignInError("Réponse de Google illisible.", "GOOGLE_TOKEN_UNREADABLE");
  }
  try {
    return JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  } catch {
    throw new GoogleSignInError("Réponse de Google illisible.", "GOOGLE_TOKEN_UNREADABLE");
  }
}

export function createGoogleSignIn({ clientId, clientSecret, baseUrl, fetchImpl = globalThis.fetch, clock = () => new Date() }) {
  const redirectUri = `${new URL(baseUrl).origin}${GOOGLE_RETURN_PATH}`;

  return Object.freeze({
    redirectUri,

    // The address to send the browser to, and what the cookie keeps.
    start({ language = "fr", source = "" } = {}) {
      const state = random(24);
      const verifier = random(48);
      const nonce = random(24);
      const url = new URL(GOOGLE_AUTHORIZE_URL);
      url.search = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: "code",
        scope: "openid email profile",
        state,
        nonce,
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        code_challenge_method: "S256",
        prompt: "select_account"
      }).toString();
      const kept = { state, verifier, nonce, language: String(language).slice(0, 5), source: String(source).slice(0, 60), at: clock().getTime() };
      return { url: url.href, cookie: Buffer.from(JSON.stringify(kept)).toString("base64url") };
    },

    // The way back: who Google says it is, or why not.
    async finish({ code, state, cookie }) {
      let kept;
      try {
        kept = JSON.parse(Buffer.from(String(cookie ?? ""), "base64url").toString("utf8"));
      } catch {
        kept = null;
      }
      if (!kept || !sameText(kept.state, state)) {
        throw new GoogleSignInError("La connexion avec Google n'a pas abouti. Recommencez depuis le portail.", "GOOGLE_STATE");
      }
      if (clock().getTime() - Number(kept.at) > STATE_MINUTES * 60_000) {
        throw new GoogleSignInError("La connexion avec Google a pris trop de temps. Recommencez.", "GOOGLE_EXPIRED");
      }
      if (typeof code !== "string" || !code) {
        throw new GoogleSignInError("La connexion avec Google n'a pas abouti. Recommencez depuis le portail.", "GOOGLE_STATE");
      }
      let answer;
      try {
        const response = await fetchImpl(GOOGLE_CODE_EXCHANGE_URL, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
          body: new URLSearchParams({ code, client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, grant_type: "authorization_code", code_verifier: kept.verifier }).toString(),
          signal: AbortSignal.timeout(10_000)
        });
        answer = response.ok ? await response.json() : null;
      } catch {
        answer = null;
      }
      if (!answer?.id_token) {
        throw new GoogleSignInError("Google n'a pas confirmé la connexion. Réessayez dans un instant.", "GOOGLE_REFUSED");
      }
      const claims = readIdToken(answer.id_token);
      const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
      const now = Math.floor(clock().getTime() / 1000);
      if (!ISSUERS.includes(claims.iss) || !audiences.includes(clientId) || (audiences.length > 1 && claims.azp !== clientId)
        || !(Number(claims.exp) > now) || !sameText(claims.nonce, kept.nonce)) {
        throw new GoogleSignInError("La réponse de Google n'est pas valable pour ce portail.", "GOOGLE_TOKEN_INVALID");
      }
      if (claims.email_verified !== true || typeof claims.email !== "string" || !claims.email) {
        throw new GoogleSignInError("Google n'a pas confirmé cette adresse e-mail. Créez votre compte avec l'e-mail et un mot de passe.", "GOOGLE_EMAIL_UNVERIFIED");
      }
      return Object.freeze({
        email: claims.email,
        name: typeof claims.name === "string" ? claims.name : "",
        language: kept.language,
        source: kept.source
      });
    }
  });
}
