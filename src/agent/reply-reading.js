// What a client's WhatsApp answer says (cahier des charges WhatsApp, P1
// « analyse des réponses »): an agreement, a refusal, a question, a request
// for time, a payment announced, or a complaint — in French, Darija written in
// Latin letters, or Arabic.
//
// A reading is a proposal, always « à confirmer »: an outside message is
// untrusted data (section 12). It never changes a document, a right, an amount
// or a payment; it tells the direction what the client seems to say, and the
// direction decides. A payment announced is a payment to check against the
// cash book, never a payment recorded.
//
// Words, not a model: the same message always reads the same, at no cost,
// and every rule is tested.

export const REPLY_INTENTS = Object.freeze({
  reclamation: "réclamation",
  refus: "refus",
  paiement: "paiement annoncé",
  delai: "demande de délai",
  accord: "accord",
  question: "question"
});

// In order of weight: a complaint or a refusal outweighs a polite « ok ».
const RULES = Object.freeze([
  ["reclamation", /r[ée]clamation|pas content|m[ée]content|d[ée][çc]u|probl[èe]me|ab[îi]m[ée]|cass[ée]|d[ée]fectueu|d[ée]faut|ray[ée]e?s?\b|fissur|toujours pas (?:re[çc]u|livr)|pas encore (?:re[çc]u|livr)|jamais (?:re[çc]u|livr)|mal (?:fait|pos[ée]|mont[ée])|erreur|ghalat|mkhs(?:s)?r|mkhs(?:s)?ra|mhers|m[3a]?ttal|mochkil|machi mzyan|مشكل|خاسر|مكسور|مهرس|معطل|ماشي مزيان|غلط/i],
  ["refus", /pas d'accord|je refuse|on refuse|non merci|pas int[ée]ress|trop cher|on annule|j'annule|annule[rz]? (?:la commande|le devis)|on ne (?:va|peut) pas|on laisse tomber|on a choisi (?:un |une )?autre|on ne donne pas suite|pas donner suite|ma bghitch|mabghitch|ma bghinach|mabghinach|ghali bzaf|ghalia bzaf|ما بغيتش|ما بغيناش|لا شكرا|غالي بزاف|غالية بزاف/i],
  ["paiement", /virement|j'ai (?:pay[ée]|r[ée]gl[ée]|vers[ée]|fait le (?:paiement|virement|versement))|paiement (?:fait|effectu[ée]|envoy[ée])|(?:fait|envoy[ée]|d[ée]pos[ée]) (?:le|un) (?:ch[èe]que|paiement|versement)|ch[èe]que|versement|re[çc]u de paiement|khllst|khallast|khlst|sift (?:lik |likom )?(?:l)?flous|حولت|تحويل|خلصت|صيفطت (?:ليك |ليكم )?(?:ال)?فلوس|شيك/i],
  ["delai", /plus tard|reporter|d[ée]caler|repousser|la semaine prochaine|le mois prochain|pas avant|apr[èe]s les f[êe]tes|on (?:r[ée]fl[ée]chit|va r[ée]fl[ée]chir)|je (?:r[ée]fl[ée]chis|vais r[ée]fl[ée]chir)|laissez[- ]moi (?:un peu de )?temps|un peu de temps|pas urgent|je vous (?:rappelle|recontacte|redis)|on vous (?:rappelle|recontacte|redit)|ghadi n3awd|n3awd n3ayt|mn b3d|men b3d|nfkr|nfakar|من بعد|غادي نعاود|نفكر|نتسنى/i],
  ["accord", /\b(?:d'accord|ok|okay|c'est bon|parfait|valid[ée]e?|je valide|on valide|j'accepte|on accepte|accept[ée]e?|on y va|vous pouvez (?:commencer|lancer|y aller)|allez[- ]y|[çc]a marche|top|wakha|waxa|mzyan|mzyana|safi)\b|نعم|واخا|موافق|مزيان|صافي/i],
  ["question", /\?|^\s*(?:est-ce|quand|combien|o[ùu]|comment|pourquoi|quel(?:le)?s?|wach|imta|fo9ash|ch7al|chhal|kifach|fin)\b|^\s*(?:واش|إمتى|امتى|شحال|كيفاش|فين|علاش)/i]
]);

// A word said with a negation before it does not count for it: « pas
// d'accord » is a refusal, « pas de problème » is no complaint.
const NEGATED = /(?:\bpas\s+(?:de\s+|du\s+|d')?|\bsans\s+|\baucun(?:e)?\s+|\bma\s+kayn(?:ch)?\s+|\bmakaynch\s+|\bbla\s+|بلا\s+|بدون\s+|ما كاين(?:ش)?\s+)$/i;

// The reading of one message: its main intent, the others it also carries,
// and the words that gave each. Null when nothing is recognised, or when
// there is no text (a photo alone, a voice note not transcribed).
export function readClientReply(text) {
  const said = String(text ?? "").trim().slice(0, 2000);
  if (!said) {
    return null;
  }
  const found = [];
  for (const [intent, pattern] of RULES) {
    const global = new RegExp(pattern.source, `${pattern.flags.replace("g", "")}g`);
    for (const match of said.matchAll(global)) {
      const before = said.slice(Math.max(0, match.index - 20), match.index);
      if (NEGATED.test(before) && intent !== "refus") {
        continue;
      }
      found.push({ intent, words: match[0].trim() });
      break;
    }
  }
  if (found.length === 0) {
    return null;
  }
  // An agreement with a question mark is still an agreement first; a question
  // alone is a question.
  const [main, ...also] = found;
  return Object.freeze({
    intent: main.intent,
    label: REPLY_INTENTS[main.intent],
    words: main.words,
    also: Object.freeze(also.map((entry) => entry.intent)),
    toConfirm: true
  });
}

// What the direction may do from a reading, by its intent and the document
// the message is linked to: never done for it, only offered.
export function readingActions(reading, dossier = null) {
  if (!reading) {
    return [];
  }
  const quote = dossier?.type === "quote" ? dossier : null;
  return {
    accord: quote ? [{ id: "bon_de_commande", label: `Faire préparer le bon de commande du devis ${quote.number}` }] : [],
    refus: quote ? [{ id: "devis_perdu", label: `Noter le devis ${quote.number} perdu` }] : [],
    paiement: [{ id: "verifier_caisse", label: "Vérifier le règlement dans la caisse" }],
    reclamation: [{ id: "sav", label: "Signaler au Gérant" }],
    delai: [],
    question: []
  }[reading.intent] ?? [];
}
