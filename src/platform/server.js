import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";
import rateLimit from "@fastify/rate-limit";
import { AccountError, createAccountService } from "./accounts.js";
import { GOOGLE_RETURN_PATH, GoogleSignInError, createGoogleSignIn, googleCookieName } from "./google-signin.js";
import { homeAddress } from "./languages/index.js";
import { createCompanyService, publicMembership } from "./companies.js";
import { createMemberService } from "./members.js";
import { createAdministration } from "./administration.js";
import { createSupportAccess } from "./support.js";
import { billingKeyMatches, createBillingService } from "./billing.js";
import { createContactService } from "./contact.js";
import { createSiteService } from "./site.js";
import { createAudienceService } from "./audience.js";
import { createPublicPages, etagOf, notModified } from "./public-pages.js";
import { LEGAL_PAGES } from "./legal-texts.js";
import { sendAgentMedia } from "../agent/agent-photos.js";
import { SITE_LANGUAGES } from "./languages/index.js";
import { signPortalNotice, signPortalTicket } from "../security/portal-token.js";

// The portal: the one place where a person signs up, signs in and, later,
// chooses the company to enter. It never serves a company's data; each company
// keeps its own cockpit and database (architecture hybride, cadrage du
// 25/11/2026).
//
// The session is an HttpOnly cookie, out of reach of the page's scripts. A
// request that changes something must be JSON (a form posted from another site
// cannot be) and, when the browser says where it comes from, come from here.

const FRONTEND_DIR = join(dirname(fileURLToPath(import.meta.url)), "frontend");
export const SESSION_COOKIE = "portal_session";
const SESSION_MAX_AGE = 30 * 24 * 3600;

// The fonts are the cockpit's own files (npm run vendor copies them into
// src/frontend/fonts): the portal serves them itself, so that none of its
// pages calls another site.
const FONTS_DIR = join(FRONTEND_DIR, "..", "..", "frontend", "fonts");
const font = (file) => ({ file, dir: FONTS_DIR, type: "font/woff2", cache: "public, max-age=2592000" });
const PAGES = Object.freeze({
  "/portail.css": { file: "portail.css", type: "text/css; charset=utf-8" },
  "/portail.js": { file: "portail.js", type: "text/javascript; charset=utf-8" },
  "/entree.js": { file: "entree.js", type: "text/javascript; charset=utf-8" },
  // What a shared link shows, a picture for each language.
  "/partage-fr.png": { file: "partage-fr.png", type: "image/png", cache: "public, max-age=86400" },
  "/partage-en.png": { file: "partage-en.png", type: "image/png", cache: "public, max-age=86400" },
  "/partage-ar.png": { file: "partage-ar.png", type: "image/png", cache: "public, max-age=86400" },
  // The platform's logo: the picture the portal's e-mails load (email-layout.js).
  "/logo.png": { file: "logo.png", type: "image/png", cache: "public, max-age=86400" },
  "/logo.svg": { file: "logo.svg", type: "image/svg+xml", cache: "public, max-age=86400" },
  "/cockpit-briefing.webp": { file: "cockpit-briefing.webp", type: "image/webp", cache: "public, max-age=86400" },
  "/cockpit-validation.webp": { file: "cockpit-validation.webp", type: "image/webp", cache: "public, max-age=86400" },
  "/cockpit-commandes.webp": { file: "cockpit-commandes.webp", type: "image/webp", cache: "public, max-age=86400" },
  "/le-gerant-presentation.jpg": { file: "le-gerant-presentation.jpg", type: "image/jpeg", cache: "public, max-age=86400" },
  "/fonts/inter-latin.woff2": font("inter-latin.woff2"),
  "/fonts/inter-latin-ext.woff2": font("inter-latin-ext.woff2"),
  "/fonts/noto-sans-arabic.woff2": font("noto-sans-arabic.woff2")
});

// The presentation video (cahier des charges de refonte, section 9) and the
// picture shown before it plays.
const VIDEO = Object.freeze({ path: "/le-gerant-presentation.mp4", file: "le-gerant-presentation.mp4" });

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "font-src 'self'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'"
].join("; ");

export function readCookie(header, name) {
  for (const part of String(header ?? "").split(";")) {
    const index = part.indexOf("=");
    if (index > 0 && part.slice(0, index).trim() === name) {
      return decodeURIComponent(part.slice(index + 1).trim());
    }
  }
  return "";
}

function sessionCookie(value, { secure, maxAge }) {
  return [`${SESSION_COOKIE}=${encodeURIComponent(value)}`, "Path=/", "HttpOnly", "SameSite=Lax", `Max-Age=${maxAge}`, ...(secure ? ["Secure"] : [])].join("; ");
}

export function buildPlatform({
  store,
  mailer,
  baseUrl,
  signingKey = null,
  clock = () => new Date(),
  secureCookies = baseUrl.startsWith("https://"),
  trustProxy = false,
  logger = false,
  rateLimits = { auth: 10, other: 120 },
  // How the portal reaches a cockpit to close a member's access there.
  fetchImpl = globalThis.fetch,
  notifyCockpit = null,
  // The platform's administrators, by their e-mail (PLATFORM_ADMIN_EMAILS).
  adminEmails = [],
  // The key H-KIDS' cockpit, which invoices the subscriptions, gives to read
  // the companies and set their state (PLATFORM_BILLING_KEY); null: closed.
  billingKey = null,
  // The public demonstration's address (PLATFORM_DEMO_URL): « Voir la
  // démonstration » leads there. Null: the page shows its own examples.
  demoUrl = null,
  // « Continuer avec Google » (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET): null,
  // the portal offers the e-mail and the password only.
  google = null
}) {
  const demoAddress = typeof demoUrl === "string" && /^(https:\/\/|http:\/\/(localhost|127\.0\.0\.1)[:/])/.test(demoUrl.trim()) ? demoUrl.trim() : null;
  const accounts = createAccountService({ store, mailer, clock, baseUrl });
  const googleSignIn = google ? createGoogleSignIn({ ...google, baseUrl, fetchImpl, clock }) : null;
  const googleCookie = googleCookieName(secureCookies);
  const companies = createCompanyService({ store, clock });
  // A notice signed for that company and person, posted to its cockpit: true
  // once the cockpit says it closed the access.
  const tellCockpit = notifyCockpit ?? (async ({ company, accountId }) => {
    if (!signingKey || !company.cockpitUrl || typeof fetchImpl !== "function") {
      return false;
    }
    const response = await fetchImpl(`${company.cockpitUrl}/api/auth/portal/revoke`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: signPortalNotice({ accountId, company: company.slug, use: "revoke", now: clock() }, signingKey) }),
      signal: AbortSignal.timeout(5000)
    });
    return response.ok;
  });
  const members = createMemberService({ store, mailer, clock, baseUrl, notifyCockpit: tellCockpit });
  const administration = createAdministration({ store, clock, adminEmails });
  const support = createSupportAccess({ store, administration, signingKey, clock });
  const billing = createBillingService({ store, clock, signingKey, fetchImpl });
  const contact = createContactService({ store, mailer, clock, adminEmails, log: (line) => app.log.warn(line) });
  const site = createSiteService({ store, clock, assertAdmin: administration.assertAdmin, log: (line) => app.log.warn(line) });
  const audience = createAudienceService({ store, clock });
  const pages = createPublicPages({ baseUrl, site });
  const origin = new URL(baseUrl).origin;
  const app = Fastify({ logger, bodyLimit: 64 * 1024, trustProxy });

  // What anyone may send without being signed in is counted apart, and less
  // of it is taken: the sign-in routes, and the public page's question.
  const guarded = (request) => (request.method === "POST" && (request.url.startsWith("/api/auth/") || request.url === "/api/contact")) || request.url.startsWith("/api/auth/google");
  app.register(rateLimit, {
    global: true,
    max: (request) => (guarded(request) ? rateLimits.auth : rateLimits.other),
    timeWindow: 60_000,
    keyGenerator: (request) => `${request.ip}:${guarded(request) ? "auth" : "other"}`,
    errorResponseBuilder: () => ({ statusCode: 429, error: "Trop de tentatives. Réessayez dans une minute.", details: { code: "RATE_LIMITED" } })
  });

  app.addHook("onSend", async (request, reply) => {
    reply
      .header("X-Content-Type-Options", "nosniff")
      .header("X-Frame-Options", "DENY")
      .header("Referrer-Policy", "no-referrer")
      .header("Content-Security-Policy", CONTENT_SECURITY_POLICY);
    // Search engines list the public pages alone, once the platform opened
    // them (site.js); the rest of the portal, never.
    if (!reply.hasHeader("X-Robots-Tag")) {
      reply.header("X-Robots-Tag", "noindex, nofollow");
    }
    if (request.url.startsWith("/api/")) {
      reply.header("Cache-Control", "no-store");
    }
  });

  // A document the browser keeps and asks about each time: it is sent again
  // only if it changed.
  const send = (request, reply, { type, content, cache = "no-cache" }) => {
    const etag = etagOf(content);
    reply.header("Cache-Control", cache).header("ETag", etag);
    return notModified(request, etag) ? reply.code(304).send() : reply.type(type).send(content);
  };
  const sendPage = async (request, reply, content) => {
    reply.header("X-Robots-Tag", (await site.read()).indexable ? "index, follow" : "noindex, nofollow");
    return send(request, reply, { type: "text/html; charset=utf-8", content });
  };

  // An address that does not exist: said in the page's language to a person,
  // in JSON to a script.
  app.setNotFoundHandler(async (request, reply) => {
    reply.code(404);
    if (request.method === "GET" && !request.url.startsWith("/api/") && String(request.headers.accept ?? "").includes("text/html")) {
      return reply.type("text/html; charset=utf-8").send(await pages.lost(request.url));
    }
    return reply.send({ error: "Introuvable.", details: { code: "NOT_FOUND" } });
  });

  // A change requested from another site is refused, whatever it carries.
  app.addHook("preHandler", async (request, reply) => {
    if (request.method !== "POST") {
      return;
    }
    const from = request.headers.origin;
    if (from && from !== origin) {
      return reply.code(403).send({ error: "Requête refusée : elle ne vient pas du portail.", details: { code: "ORIGIN_REFUSED" } });
    }
    if (!String(request.headers["content-type"] ?? "").startsWith("application/json")) {
      return reply.code(415).send({ error: "Format de requête non accepté.", details: { code: "JSON_REQUIRED" } });
    }
  });

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof AccountError) {
      return reply.code(error.status).send({ error: error.message, details: { code: error.code } });
    }
    if (error.statusCode === 429) {
      return reply.code(429).send(error);
    }
    if (error.statusCode && error.statusCode < 500) {
      return reply.code(error.statusCode).send({ error: "Requête illisible.", details: { code: "BAD_REQUEST" } });
    }
    app.log.error(error);
    return reply.code(500).send({ error: "Le portail a rencontré une erreur. Réessayez dans un instant.", details: { code: "INTERNAL" } });
  });

  const body = (request) => (request.body && typeof request.body === "object" ? request.body : {});
  const sessionOf = (request) => readCookie(request.headers.cookie, SESSION_COOKIE);
  const signedIn = async (request) => {
    const account = await accounts.accountForSession(sessionOf(request));
    if (!account) {
      throw new AccountError("Connectez-vous.", "NOT_SIGNED_IN", 401);
    }
    return account;
  };

  // After the rate limiter has loaded: its hook attaches to the routes declared
  // from then on, not to those declared before.
  app.after(() => {
    app.get("/health", async () => ({ status: "ok", service: "portail" }));

    // The presentation video, in pieces: a browser asks for the part it plays
    // (Safari plays nothing that does not answer a range), and the whole file
    // is never sent to a visitor who does not press play.
    app.get(VIDEO.path, async (request, reply) => {
      const content = await readFile(join(FRONTEND_DIR, VIDEO.file));
      const size = content.length;
      reply.header("Accept-Ranges", "bytes").header("Cache-Control", "public, max-age=86400").type("video/mp4");
      const asked = /^bytes=(\d*)-(\d*)$/.exec(String(request.headers.range ?? ""));
      if (!asked || (asked[1] === "" && asked[2] === "")) {
        return reply.send(content);
      }
      const start = asked[1] === "" ? Math.max(0, size - Number(asked[2])) : Number(asked[1]);
      const end = asked[1] === "" || asked[2] === "" ? size - 1 : Math.min(Number(asked[2]), size - 1);
      if (start >= size || start > end) {
        return reply.code(416).header("Content-Range", `bytes */${size}`).send();
      }
      return reply.code(206).header("Content-Range", `bytes ${start}-${end}/${size}`).send(content.subarray(start, end + 1));
    });

    // The agents' photos and clips (src/frontend/visages), by their name only.
    app.get("/visages/:file", async (request, reply) => sendAgentMedia(request, reply, request.params.file));

    for (const [path, page] of Object.entries(PAGES)) {
      app.get(path, async (request, reply) => send(request, reply, { type: page.type, cache: page.cache, content: await readFile(join(page.dir ?? FRONTEND_DIR, page.file)) }));
    }

    // The portal and its legal pages, at an address for each language.
    for (const { code, home } of Object.values(SITE_LANGUAGES)) {
      app.get(home, async (request, reply) => {
        reply.header("Vary", "Cookie");
        return sendPage(request, reply, await pages.home(code, { signedIn: Boolean(sessionOf(request)) }));
      });
      app.get(LEGAL_PAGES.notice[code], async (request, reply) => sendPage(request, reply, await pages.notice(code)));
      app.get(LEGAL_PAGES.privacy[code], async (request, reply) => sendPage(request, reply, await pages.privacy(code)));
      if (code !== "fr") {
        app.get(`/langues/${code}.js`, async (request, reply) => send(request, reply, { type: "text/javascript; charset=utf-8", content: pages.script(code) }));
      }
    }
    app.get("/robots.txt", async (request, reply) => send(request, reply, { type: "text/plain; charset=utf-8", content: await pages.robots() }));
    app.get("/sitemap.xml", async (request, reply) => {
      if (!(await site.read()).indexable) {
        throw new AccountError("Introuvable.", "NOT_FOUND", 404);
      }
      return send(request, reply, { type: "application/xml; charset=utf-8", content: pages.sitemap() });
    });

    // One more visit, demonstration opened or sign-up form opened: a count,
    // with nothing of who it was (audience.js).
    app.post("/api/audience", async (request, reply) => reply.code(202).send(await audience.count(body(request))));

    app.post("/api/auth/signup", async (request) => accounts.signUp(body(request)));
    app.post("/api/auth/verify-email", async (request) => ({ account: await accounts.verifyEmail(body(request)) }));
    app.post("/api/auth/resend-verification", async (request) => accounts.resendVerification(body(request)));
    app.post("/api/auth/forgot-password", async (request) => accounts.requestPasswordReset(body(request)));
    app.post("/api/auth/reset-password", async (request) => accounts.resetPassword(body(request)));

    // The public page's question: kept in the journal and sent to the
    // platform's administrators (contact.js). No account is needed.
    app.post("/api/contact", async (request, reply) => reply.code(201).send(await contact.send(body(request))));

    app.post("/api/auth/login", async (request, reply) => {
      const { account, session } = await accounts.logIn(body(request));
      reply.header("Set-Cookie", sessionCookie(session.secret, { secure: secureCookies, maxAge: SESSION_MAX_AGE }));
      return { account };
    });

    // « Continuer avec Google »: to Google, and back with a session. Whatever
    // goes wrong comes back to the sign-in page with a word of why, never
    // with Google's own message.
    app.get("/api/auth/google", async (request, reply) => {
      if (!googleSignIn) {
        throw new AccountError("Introuvable.", "NOT_FOUND", 404);
      }
      const language = typeof request.query?.langue === "string" ? request.query.langue : "fr";
      const source = typeof request.query?.source === "string" ? request.query.source : "";
      const { url, cookie } = googleSignIn.start({ language, source });
      reply.header("Set-Cookie", [`${googleCookie}=${cookie}`, "Path=/", "HttpOnly", "SameSite=Lax", "Max-Age=600", ...(secureCookies ? ["Secure"] : [])].join("; "));
      return reply.redirect(url, 302);
    });
    app.get(GOOGLE_RETURN_PATH, async (request, reply) => {
      if (!googleSignIn) {
        throw new AccountError("Introuvable.", "NOT_FOUND", 404);
      }
      const kept = readCookie(request.headers.cookie, googleCookie);
      let language = "fr";
      try {
        language = JSON.parse(Buffer.from(kept, "base64url").toString("utf8")).language ?? "fr";
      } catch {
        // The sign-in page in French.
      }
      const cleared = [`${googleCookie}=`, "Path=/", "HttpOnly", "SameSite=Lax", "Max-Age=0", ...(secureCookies ? ["Secure"] : [])].join("; ");
      const back = (hash) => reply.header("Set-Cookie", cleared).redirect(`${homeAddress(baseUrl, language)}#/${hash}`, 302);
      if (typeof request.query?.error === "string") {
        return back("connexion?google=annule");
      }
      try {
        const person = await googleSignIn.finish({ code: request.query?.code, state: request.query?.state, cookie: kept });
        const { session } = await accounts.signInWithGoogle(person);
        reply.header("Set-Cookie", [cleared, sessionCookie(session.secret, { secure: secureCookies, maxAge: SESSION_MAX_AGE })]);
        return reply.redirect(`${homeAddress(baseUrl, language)}#/connecte`, 302);
      } catch (error) {
        if (error instanceof GoogleSignInError || error instanceof AccountError) {
          await store.record({ type: "google_signin_failed", accountId: null, metadata: { code: error.code } }).catch(() => {});
          const word = { GOOGLE_EXPIRED: "expire", GOOGLE_EMAIL_UNVERIFIED: "adresse", ACCOUNT_SUSPENDED: "suspendu", GOOGLE_REFUSED: "refuse" }[error.code] ?? "erreur";
          return back(`connexion?google=${word}`);
        }
        throw error;
      }
    });

    app.post("/api/auth/logout", async (request, reply) => {
      await accounts.logOut(sessionOf(request));
      reply.header("Set-Cookie", sessionCookie("", { secure: secureCookies, maxAge: 0 }));
      return { ok: true };
    });

    app.get("/api/auth/me", async (request) => {
      const account = await signedIn(request);
      return { account, platformAdmin: administration.isAdmin(account), minPasswordLength: accounts.minPasswordLength };
    });

    // Only the companies the person belongs to: there is no way to name another.
    app.get("/api/companies", async (request) => ({ companies: await companies.listForAccount(await signedIn(request)) }));
    app.post("/api/companies", async (request, reply) => {
      const company = await companies.create(await signedIn(request), body(request));
      return reply.code(201).send({ company });
    });

    // A code for a longer trial, checked as the creation form is filled.
    app.post("/api/promo-codes/check", async (request) => {
      await signedIn(request);
      return { promoCode: await companies.promoCode(body(request).code) };
    });

    // The way into one company: a ticket of 60 seconds for that company alone,
    // handed in the address after the # so that no server log keeps it.
    app.post("/api/companies/:slug/enter", async (request) => {
      const account = await signedIn(request);
      const entry = (await store.listMemberships(account.id)).find((membership) => membership.company.slug === request.params.slug);
      const company = entry ? publicMembership(entry) : null;
      if (entry && entry.status !== "active") {
        throw new AccountError("Votre accès à cette entreprise est suspendu. Voyez avec son responsable.", "MEMBER_SUSPENDED", 403);
      }
      if (!company?.cockpitUrl) {
        throw new AccountError(entry ? "Cette entreprise n'est pas ouverte pour le moment." : "Vous n'êtes pas membre de cette entreprise.", entry ? "COMPANY_CLOSED" : "NOT_A_MEMBER", entry ? 409 : 404);
      }
      if (!signingKey) {
        throw new AccountError("L'entrée par le portail n'est pas encore configurée.", "PORTAL_KEY_MISSING", 503);
      }
      const ticket = signPortalTicket({ account, company: company.slug, role: entry.role, now: clock() }, signingKey);
      await store.record({ type: "company_entered", accountId: account.id, metadata: { slug: company.slug } });
      return { url: `${company.cockpitUrl}/#portail=${ticket}` };
    });

    // The team of a company, for its owner and administrators.
    const slugOf = (request) => request.params.slug;
    app.get("/api/companies/:slug/team", async (request) => members.team(await signedIn(request), slugOf(request)));
    app.post("/api/companies/:slug/invitations", async (request, reply) => reply.code(201).send({ invitation: await members.invite(await signedIn(request), slugOf(request), body(request)) }));
    app.post("/api/companies/:slug/invitations/:id/resend", async (request) => ({ invitation: await members.resend(await signedIn(request), slugOf(request), request.params.id, body(request)) }));
    app.post("/api/companies/:slug/invitations/:id/cancel", async (request) => members.cancel(await signedIn(request), slugOf(request), request.params.id));
    app.post("/api/companies/:slug/members/:accountId/role", async (request) => members.setRole(await signedIn(request), slugOf(request), request.params.accountId, body(request).role));
    app.post("/api/companies/:slug/members/:accountId/status", async (request) => members.setStatus(await signedIn(request), slugOf(request), request.params.accountId, body(request).status));
    app.post("/api/companies/:slug/members/:accountId/remove", async (request) => members.remove(await signedIn(request), slugOf(request), request.params.accountId));
    app.post("/api/companies/:slug/members/:accountId/transfer", async (request) => members.transfer(await signedIn(request), slugOf(request), request.params.accountId));

    // The offer of a company, for its owner and administrators (screen 9).
    app.get("/api/companies/:slug/offer", async (request) => administration.offerOf(await signedIn(request), slugOf(request)));
    app.post("/api/companies/:slug/offer-request", async (request) => administration.requestOffer(await signedIn(request), slugOf(request), body(request)));
    app.post("/api/companies/:slug/offer-switch", async (request) => administration.switchOffer(await signedIn(request), slugOf(request), body(request)));

    // The platform's administration (screen 11).
    // H-KIDS' invoicing of the subscriptions (billing.js): its cockpit alone,
    // with the shared key; without a key, these routes answer « not found ».
    const billed = (request) => {
      if (!billingKeyMatches(request.headers.authorization, billingKey)) {
        throw new AccountError("Introuvable.", "NOT_FOUND", 404);
      }
    };
    app.get("/api/billing/companies", async (request) => {
      billed(request);
      return { companies: await billing.companies() };
    });
    app.post("/api/billing/companies/:slug/status", async (request) => {
      billed(request);
      return billing.setStatus(slugOf(request), body(request).status, { reason: body(request).reason });
    });

    // The support's access to a company: opened and closed by its direction,
    // used by the platform's administrators (support.js).
    app.get("/api/companies/:slug/support", async (request) => support.status(await signedIn(request), slugOf(request)));
    app.post("/api/companies/:slug/support", async (request) => support.grant(await signedIn(request), slugOf(request), body(request)));
    app.post("/api/companies/:slug/support/revoke", async (request) => support.revoke(await signedIn(request), slugOf(request)));
    app.post("/api/admin/companies/:slug/support-enter", async (request) => support.enter(await signedIn(request), slugOf(request)));
    app.get("/api/admin/overview", async (request) => {
      const overview = await administration.overview(await signedIn(request));
      // Until when each company lets the support in, if it does.
      for (const company of overview.companies) {
        const found = await store.findCompanyBySlug(company.slug);
        company.supportUntil = found ? await support.openUntil(found) : null;
      }
      // What was asked from the public page, newest first.
      overview.messages = await contact.recent();
      overview.site = await site.settings(await signedIn(request));
      return overview;
    });
    app.get("/api/admin/audience", async (request) => {
      administration.assertAdmin(await signedIn(request));
      return audience.report(request.query?.jours);
    });
    app.post("/api/admin/site", async (request) => ({ site: await site.save(await signedIn(request), body(request)) }));
    app.post("/api/admin/companies/:slug/status", async (request) => administration.setStatus(await signedIn(request), slugOf(request), body(request).status));
    app.post("/api/admin/companies/:slug/offer", async (request) => administration.changeOffer(await signedIn(request), slugOf(request), body(request).offerId));
    app.post("/api/admin/companies/:slug/requeue", async (request) => administration.requeue(await signedIn(request), slugOf(request)));
    app.post("/api/admin/promo-codes", async (request, reply) => reply.code(201).send({ promoCode: await administration.createPromoCode(await signedIn(request), body(request)) }));
    app.post("/api/admin/promo-codes/:code/active", async (request) => ({ promoCode: await administration.setPromoCodeActive(await signedIn(request), request.params.code, body(request).active) }));
    app.post("/api/admin/offers/:id", async (request) => ({ offer: await administration.setOffer(await signedIn(request), request.params.id, body(request)) }));

    // The invitation link: what it is for, then taken once signed in.
    app.post("/api/invitations/preview", async (request) => ({ invitation: await members.preview(body(request)) }));
    app.post("/api/invitations/accept", async (request) => ({ joined: await members.accept(await signedIn(request), body(request)) }));

    // « session »: a session's cookie came with the request. The page then asks
    // who it is, and asks nothing for a visitor who never signed in.
    app.get("/api/config", async (request) => ({ session: Boolean(sessionOf(request)), minPasswordLength: accounts.minPasswordLength, google: Boolean(googleSignIn), mail: mailer.mode, demoUrl: demoAddress, ...(await companies.choices()) }));
  });

  return app;
}
