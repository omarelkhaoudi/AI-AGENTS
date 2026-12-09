// H-KIDS' cockpit, which invoices the platform's subscriptions, talking to the
// portal (platform/billing.js): it reads the companies, their offer and their
// state, and tells the portal what its invoices decided. The portal's address
// is PORTAL_URL, the key PLATFORM_BILLING_KEY, the same as the portal's;
// without both, there is no link and the « Abonnements » view stays manual.

export class PortalBillingError extends Error {
  constructor(message, code = "PORTAL_BILLING_FAILED") {
    super(message);
    this.name = "PortalBillingError";
    this.code = code;
  }
}

export function createPortalBilling({ url = null, key = null, fetchImpl = globalThis.fetch } = {}) {
  const base = String(url ?? "").trim().replace(/\/+$/, "");
  const secret = String(key ?? "").trim();
  const configured = Boolean(base && secret && typeof fetchImpl === "function");

  async function call(path, { method = "GET", body } = {}) {
    if (!configured) {
      throw new PortalBillingError("Le lien avec le portail n'est pas configuré (PORTAL_URL et PLATFORM_BILLING_KEY).", "PORTAL_BILLING_NOT_CONFIGURED");
    }
    let response;
    try {
      response = await fetchImpl(`${base}${path}`, {
        method,
        headers: { authorization: `Bearer ${secret}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(10_000)
      });
    } catch (error) {
      throw new PortalBillingError(`Le portail ne répond pas (${error.message}).`, "PORTAL_BILLING_UNREACHABLE");
    }
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new PortalBillingError(payload.error ?? `Le portail a refusé (${response.status}).`, payload.details?.code ?? "PORTAL_BILLING_REFUSED");
    }
    return payload;
  }

  return Object.freeze({
    configured,
    async companies() {
      return (await call("/api/billing/companies")).companies ?? [];
    },
    async setStatus(slug, status, reason = "") {
      return call(`/api/billing/companies/${encodeURIComponent(slug)}/status`, { method: "POST", body: { status, reason } });
    }
  });
}
