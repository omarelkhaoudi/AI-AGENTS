// The start of a company as a conversation with Le Gérant (company/onboarding.js,
// welcomeConversation): which question comes, in which order, and how an answer
// reads. Nothing here touches the page — app.js draws it — so the conversation
// is tried without a browser.
//
// view: what /api/company/onboarding answers (sections, answers, welcome).
// passed: the questions the person put off, kept on their device; a passed
// question is asked again only when they ask to see them.

export const NOT_APPLICABLE = "na";

// An answer given, « non applicable » included.
export function answered(value) {
  return value === NOT_APPLICABLE || (Array.isArray(value) ? value.length > 0 : Boolean(value));
}

// The questions in the order of the conversation, each with its rubric.
// opens: the first of its rubric, where Le Gérant says what comes.
export function conversationQuestions(view) {
  const sections = Array.isArray(view?.sections) ? view.sections : [];
  const byId = new Map(sections.map((section) => [section.id, section]));
  const known = (view?.welcome?.order ?? []).filter((id) => byId.has(id));
  // A rubric the order does not name is asked last, never dropped.
  const order = [...known, ...sections.map((section) => section.id).filter((id) => !known.includes(id))];
  return order.flatMap((id) => byId.get(id).questions.map((question, index) => ({
    key: `${id}.${question.id}`,
    section: byId.get(id),
    question,
    opens: index === 0
  })));
}

// The question that comes now: the one taken back (again), else the first
// neither answered nor passed; null once none is left.
export function nextQuestion(view, { passed = new Set(), again = null } = {}) {
  const questions = conversationQuestions(view);
  const answers = view?.answers ?? {};
  return questions.find((entry) => entry.key === again)
    ?? questions.find((entry) => !answered(answers[entry.key]) && !passed.has(entry.key))
    ?? null;
}

// The questions passed and still without an answer.
export function openQuestions(view, passed = new Set()) {
  const answers = view?.answers ?? {};
  return conversationQuestions(view).filter((entry) => passed.has(entry.key) && !answered(answers[entry.key]));
}

// How far the questionnaire is: answers given out of the questions asked.
export function conversationProgress(view) {
  const questions = conversationQuestions(view);
  const answers = view?.answers ?? {};
  const done = questions.filter((entry) => answered(answers[entry.key])).length;
  return { answered: done, total: questions.length, percent: questions.length > 0 ? Math.round((done / questions.length) * 100) : 0 };
}

// An answer as the person reads it back: the words of the choices, not their ids.
export function answerText(question, value) {
  if (value === NOT_APPLICABLE) {
    return "Non applicable";
  }
  if (Array.isArray(value)) {
    return value.map((id) => question.choices?.[id] ?? id).join(", ");
  }
  return question.choices ? question.choices[value] ?? String(value ?? "") : String(value ?? "");
}

// What Le Gérant says when the conversation opens: his first words at the
// first visit, a shorter word to a person who comes back.
export function openingLines(view, { passed = new Set() } = {}) {
  const { answered: done, total } = conversationProgress(view);
  if (done === 0 && passed.size === 0) {
    return [...(view?.welcome?.greeting ?? [])];
  }
  if (nextQuestion(view, { passed }) === null) {
    return ["Bonjour, heureux de vous retrouver."];
  }
  const left = total - done;
  return [`Bonjour, reprenons où nous en étions : il reste ${left} question${left > 1 ? "s" : ""}.`];
}

// What he proposes for one question, while it has no answer: the choices shown
// ticked, saved only once the person validates them.
export function proposalFor(view, key) {
  if (answered(view?.answers?.[key])) {
    return null;
  }
  const proposal = view?.welcome?.recommendation?.proposals?.[key];
  return Array.isArray(proposal) && proposal.length > 0 ? [...proposal] : null;
}
