import { createHmac, timingSafeEqual } from "node:crypto";

// Card payment of H-KIDS' subscription invoices through Stripe (cahier des
// charges plateforme, Lot 2). The invoice is still H-KIDS' own, in its series:
// Stripe only takes the payment. A Checkout page is made for one invoice and
// its link sent to the client; once paid, Stripe tells this cockpit at
// /webhooks/stripe (an event it signs), which marks the invoice paid.
//
// Read from .env: STRIPE_SECRET_KEY (the account's secret key, « sk_test_… »
// to try, « sk_live_… » for real), STRIPE_WEBHOOK_SECRET (« whsec_… », given
// by Stripe for the webhook's address) and STRIPE_CURRENCY (the currency the
// card is charged in, « mad » by default). Without the secret key, there is no
// card payment and nothing changes. No library: Stripe's HTTP API, form-encoded.

const API = "https://api.stripe.com/v1";
// Stripe's own tolerance: an event older than five minutes is refused, a
// replay of an old one with it.
const SIGNATURE_TOLERANCE_SECONDS = 300;

export class StripeError extends Error {
  constructor(message, code = "STRIPE_FAILED") {
    super(message);
    this.name = "StripeError";
    this.code = code;
  }
}

export function stripeSettingsFromEnv(env = process.env) {
  const value = (name) => String(env[name] ?? "").trim();
  const secretKey = value("STRIPE_SECRET_KEY");
  const webhookSecret = value("STRIPE_WEBHOOK_SECRET");
  const missing = [...(secretKey ? [] : ["STRIPE_SECRET_KEY"]), ...(webhookSecret ? [] : ["STRIPE_WEBHOOK_SECRET"])];
  return Object.freeze({
    configured: Boolean(secretKey),
    // Payments are taken only once Stripe can also tell us they arrived.
    complete: missing.length === 0,
    missing,
    secretKey,
    webhookSecret,
    currency: (value("STRIPE_CURRENCY") || "mad").toLowerCase(),
    testMode: secretKey.startsWith("sk_test_")
  });
}

// { a: { b: 1 } } → "a[b]=1": the form Stripe's API reads.
export function formEncode(value, prefix = "") {
  const parts = [];
  for (const [key, entry] of Object.entries(value ?? {})) {
    if (entry === undefined || entry === null) {
      continue;
    }
    const name = prefix ? `${prefix}[${key}]` : key;
    if (typeof entry === "object") {
      parts.push(formEncode(entry, name));
    } else {
      parts.push(`${encodeURIComponent(name)}=${encodeURIComponent(String(entry))}`);
    }
  }
  return parts.filter(Boolean).join("&");
}

// The « Stripe-Signature » header of an event: « t=<seconds>,v1=<hex> »,
// the HMAC-SHA256 of « <t>.<raw body> » with the webhook's secret.
export function verifyStripeSignature(rawBody, header, secret, { now = new Date() } = {}) {
  if (!secret || typeof header !== "string") {
    return false;
  }
  const fields = Object.fromEntries(header.split(",").map((part) => part.trim().split("=")).filter((pair) => pair.length === 2 && pair[0] === "t").map(([key, value]) => [key, value]));
  const signatures = header.split(",").map((part) => part.trim()).filter((part) => part.startsWith("v1=")).map((part) => part.slice(3));
  const timestamp = Number(fields.t);
  if (!Number.isFinite(timestamp) || signatures.length === 0 || Math.abs(now.getTime() / 1000 - timestamp) > SIGNATURE_TOLERANCE_SECONDS) {
    return false;
  }
  const expected = createHmac("sha256", secret).update(`${timestamp}.`).update(Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody ?? ""))).digest();
  return signatures.some((signature) => {
    const given = Buffer.from(signature, "hex");
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}

export function createStripeClient(settings, { fetchImpl = globalThis.fetch } = {}) {
  async function call(path, body, { method = "POST", idempotencyKey = "" } = {}) {
    if (!settings.configured) {
      throw new StripeError("Le paiement par carte n'est pas configuré (STRIPE_SECRET_KEY dans .env).", "STRIPE_NOT_CONFIGURED");
    }
    let response;
    try {
      response = await fetchImpl(`${API}${path}${method === "GET" && body ? `?${formEncode(body)}` : ""}`, {
        method,
        headers: { authorization: `Bearer ${settings.secretKey}`, ...(method === "GET" ? {} : { "content-type": "application/x-www-form-urlencoded" }), ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}) },
        ...(method === "GET" ? {} : { body: formEncode(body) }),
        signal: AbortSignal.timeout(15_000)
      });
    } catch (error) {
      throw new StripeError(`Stripe ne répond pas (${error.message}).`, "STRIPE_UNREACHABLE");
    }
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new StripeError(`Stripe a refusé : ${payload.error?.message ?? response.status}.`, payload.error?.code ? `STRIPE_${String(payload.error.code).toUpperCase()}` : "STRIPE_REFUSED");
    }
    return payload;
  }

  return Object.freeze({
    configured: settings.configured,
    complete: settings.complete,
    testMode: settings.testMode,
    currency: settings.currency,

    // A Checkout page for one invoice: its amount TTC, its client's e-mail,
    // what Stripe gives back in the event (the invoice it pays).
    // saveCard: the page also asks the payer's agreement to keep the card for
    // the invoices to come (Stripe keeps it, never this cockpit).
    async checkoutForInvoice({ amountTtc, description, email = "", reference, metadata, successUrl, cancelUrl, saveCard = false }) {
      const minor = Math.round(Number(amountTtc) * 100);
      if (!(minor > 0)) {
        throw new StripeError("Montant à payer invalide.", "STRIPE_AMOUNT_INVALID");
      }
      const session = await call("/checkout/sessions", {
        mode: "payment",
        line_items: { 0: { quantity: 1, price_data: { currency: settings.currency, unit_amount: minor, product_data: { name: description } } } },
        ...(email ? { customer_email: email } : {}),
        ...(saveCard ? { customer_creation: "always" } : {}),
        client_reference_id: reference,
        metadata,
        payment_intent_data: { metadata, description, ...(saveCard ? { setup_future_usage: "off_session" } : {}) },
        success_url: successUrl,
        cancel_url: cancelUrl
      });
      return { id: session.id, url: session.url };
    },

    // An issued invoice taken from the card its payer agreed to keep. The
    // same invoice is never taken twice: Stripe answers a second call with
    // the first one's result (idempotency key). Returns what Stripe did;
    // « succeeded » alone means paid.
    async chargeSavedCard({ customerId, amountTtc, description, metadata, idempotencyKey }) {
      const minor = Math.round(Number(amountTtc) * 100);
      if (!(minor > 0)) {
        throw new StripeError("Montant à payer invalide.", "STRIPE_AMOUNT_INVALID");
      }
      const cards = await call("/payment_methods", { customer: customerId, type: "card", limit: 1 }, { method: "GET" });
      const card = cards.data?.[0];
      if (!card?.id) {
        throw new StripeError("Stripe ne garde plus de carte pour cette entreprise : envoyez-lui un lien de paiement.", "STRIPE_NO_SAVED_CARD");
      }
      const intent = await call("/payment_intents", { amount: minor, currency: settings.currency, customer: customerId, payment_method: card.id, off_session: true, confirm: true, description, metadata }, { idempotencyKey });
      return { id: intent.id, status: intent.status, amountReceived: Number(intent.amount_received ?? 0) };
    }
  });
}
