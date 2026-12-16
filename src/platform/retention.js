// How long the portal keeps what it no longer needs. The privacy page says
// these same numbers (legal-texts.js): change them here, it follows.
//
// Kept for as long as the account or the company exists: the account itself,
// and the journal of what changes a company (its creation, its offers, its
// members, the support's entries), which is a proof.

export const QUESTIONS_MONTHS = 24;
export const SIGN_INS_MONTHS = 12;

const QUESTIONS = ["contact_message"];
const SIGN_INS = ["login_succeeded", "login_failed", "login_refused_suspended", "logout", "company_entered", "password_reset_requested", "password_reset", "signup_existing_email"];

function monthsBefore(date, months) {
  const then = new Date(date);
  then.setUTCMonth(then.getUTCMonth() - months);
  return then.toISOString();
}

export async function applyRetention({ store, clock = () => new Date() }) {
  const now = clock();
  return {
    questions: await store.deleteEvents({ types: QUESTIONS, before: monthsBefore(now, QUESTIONS_MONTHS) }),
    signIns: await store.deleteEvents({ types: SIGN_INS, before: monthsBefore(now, SIGN_INS_MONTHS) }),
    expired: await store.deleteExpired(new Date(now.getTime() - 86_400_000).toISOString())
  };
}
