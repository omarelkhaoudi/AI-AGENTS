// A second and a third try when an outside service fails for a moment (CDC
// section 14, « reprise après panne ») : the network drops, Meta answers
// « too many requests » or a gateway error, the mail server does not pick up.
//
// Only what is passing is tried again. A refusal (a wrong token, a number
// that does not exist, a message Meta will not take) fails at once: trying
// again would change nothing.
//
// A try that failed after the service took the message may send it twice.
// An e-mail keeps the same Message-ID on each try. A WhatsApp message has no
// such key, and the spec asks that a send tried again after a failure never
// leaves twice (« échecs sans doublon »): a call marked once is tried again
// only when it surely did not reach the service — the connection never
// opened, or Meta answered « too many requests » or « unavailable ».

const DEFAULT_DELAYS = Object.freeze([500, 2000]);
const TRANSIENT_STATUSES = Object.freeze([429, 502, 503, 504]);
// What a service answers without having taken the call. A 502 or a 504 comes
// from a gateway that may have passed it on.
const NOT_TAKEN_STATUSES = Object.freeze([429, 503]);
// The connection never opened: nothing reached the service.
const NEVER_SENT_CODES = Object.freeze(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "ENETUNREACH", "EHOSTUNREACH", "UND_ERR_CONNECT_TIMEOUT"]);

export function neverSent(error) {
  const code = error?.code ?? error?.cause?.code;
  return NEVER_SENT_CODES.includes(code);
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// run() is tried once, then once more after each delay while it throws an
// error `transient` says is passing. The last error is thrown as it came.
export async function withRetry(run, { delays = DEFAULT_DELAYS, transient = () => true, sleep = wait, onRetry = () => {} } = {}) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await run(attempt);
    } catch (error) {
      if (attempt >= delays.length || !transient(error)) {
        throw error;
      }
      onRetry(error, attempt + 1);
      await sleep(delays[attempt]);
    }
  }
}

// fetch, tried again when it throws (no network) or answers 429, 502, 503 or
// 504. The last answer is given back as it is, for the caller to read.
// once(url, options): true for a call that must never reach the service
// twice (a message sent).
export function retryingFetch(fetchImpl = globalThis.fetch, { delays = DEFAULT_DELAYS, sleep = wait, onRetry = () => {}, once = () => false } = {}) {
  return async (url, options) => {
    const single = once(url, options) === true;
    const statuses = single ? NOT_TAKEN_STATUSES : TRANSIENT_STATUSES;
    for (let attempt = 0; ; attempt += 1) {
      const last = attempt >= delays.length;
      try {
        const response = await fetchImpl(url, options);
        if (last || !statuses.includes(response.status)) {
          return response;
        }
        onRetry(new Error(`HTTP ${response.status}`), attempt + 1);
      } catch (error) {
        if (last || (single && !neverSent(error))) {
          throw error;
        }
        onRetry(error, attempt + 1);
      }
      await sleep(delays[attempt]);
    }
  };
}
