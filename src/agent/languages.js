// French, Arabic and Darija (CDC section 3: « compréhension du français, de
// l'arabe, de la darija et des notes vocales »). The agents read all three, in
// Arabic letters or in Latin ones with digits (« 3 » for ع, « 7 » for ح, « 9 »
// for ق). Documents stay in French.
//
// The trap is money: in Darija an amount is often counted in rials or
// centimes, twenty to the dirham. « mlyoun » is 10 000 DH, « 100 alf » usually
// 100 000 rials, 5 000 DH. An agent reading « mlyoun » as a million would record
// a payment a hundred times too big, so the cockpit spots these words itself,
// works out the dirhams and has the amount confirmed before anything is kept.

const UNDERSTAND = "Langues : on écrit en français, en arabe ou en darija marocaine, en lettres arabes ou latines (« 3 » = ع, « 7 » = ح, « 9 » = ق, « 2 » = ء, « 5 » = خ ; ex. « bghit devis dyal sarir », « chhal khelsat Mme Alami ? »), et une note vocale transcrite peut mélanger les trois. Comprends-les toutes, sans demander de traduire.";
const DIRECTION_REPLY = "Réponds à la direction dans sa langue : en français si elle écrit en français, en darija (dans la même écriture qu'elle) si sa phrase est en darija ou en arabe, même avec des mots français du métier (« devis », « client », « facture », « commande ») : ces mots font partie de la darija courante. Si le message est vraiment moitié français, moitié darija, réponds en français ; ne mélange jamais lettres arabes et latines dans un même mot ou une même phrase. Une mission confiée à un responsable s'écrit toujours en français, montants en DH.";
const DRAFTS = "Un message préparé pour un client est écrit dans la langue et l'écriture du client quand on la connaît (ses messages, la mission), en français sinon. Les documents (devis, factures, bons…) restent toujours en français, comme les noms de produits du catalogue.";
const AMOUNTS = "Montants en darija : on compte souvent en rials (20 rials = 1 DH) ou en centimes (100 centimes = 1 DH). « mlyoun » / « مليون » = 10 000 DH ; « jouj mlayn » = 20 000 DH ; « alf ryal » = 50 DH ; « 100 alf » sans unité = le plus souvent 100 000 rials = 5 000 DH ; « alf derham » / « ألف درهم » = 1 000 DH. Quand un montant est dit ainsi, écris l'équivalent en DH et fais-le confirmer en une question (« Je comprends 10 000 DH, c'est bien ça ? ») AVANT de l'enregistrer en caisse, de le mettre dans un document ou de le transmettre à un responsable.";

// For the Director, who talks with the direction.
export const DIRECTOR_LANGUAGE_RULE = [UNDERSTAND, DIRECTION_REPLY, DRAFTS, AMOUNTS].join("\n");
// For the specialists, who answer the Director in French but read the
// clients' messages and write to them.
export const TEAM_LANGUAGE_RULE = [UNDERSTAND, DRAFTS, AMOUNTS].join("\n");

const DIGITS = { "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4", "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9" };
const COUNTS = new Map([
  ["wa7ed", 1], ["wahed", 1], ["jouj", 2], ["jooj", 2], ["juj", 2], ["zouj", 2], ["tlata", 3], ["tlat", 3], ["rb3a", 4], ["reb3a", 4], ["arba3a", 4], ["khamsa", 5], ["5amsa", 5], ["setta", 6], ["sitta", 6], ["sb3a", 7], ["seb3a", 7], ["tmenya", 8], ["tmanya", 8], ["ts3ud", 9], ["tes3oud", 9], ["3achra", 10], ["achra", 10],
  ["واحد", 1], ["جوج", 2], ["زوج", 2], ["تلاتة", 3], ["ثلاثة", 3], ["ربعة", 4], ["أربعة", 4], ["خمسة", 5], ["ستة", 6], ["سبعة", 7], ["تمنية", 8], ["تسعود", 9], ["عشرة", 10]
]);
const HALF = /^(?:o\s*nos|w\s*nos|ou\s*nos|و\s*نص|ونص)/i;

function dh(value) {
  return `${Math.round(value).toLocaleString("fr-FR").replace(/ | /g, " ")} DH`;
}

function countBefore(words) {
  const last = words.at(-1) ?? "";
  if (/^\d+(?:[.,]\d+)?$/.test(last)) {
    return Number(last.replace(",", "."));
  }
  return COUNTS.get(last.toLowerCase()) ?? null;
}

// The Darija amounts in a message, each with what it is in dirhams. Only the
// ways of saying that are not in doubt: « mlyoun » and « ryal », said with
// their unit. A bare « 100 alf » is flagged, its unit to be asked.
export function darijaAmounts(text) {
  const said = String(text ?? "").replace(/[٠-٩]/g, (digit) => DIGITS[digit]);
  const found = [];
  // Whole words only: « malfaçon » holds no « alf ».
  const pattern = /(?<![\p{L}])(mly?o?u?n|mlayen|mlayn|mlyoun|malayin|مليون|ملايين|ملاين|alf|alaf|ألف|الف|آلاف|ryal|riyal|rial|ريال|centimes?|santim|سنتيم)(?![\p{L}])/giu;
  let match;
  while ((match = pattern.exec(said)) !== null) {
    const word = match[0].toLowerCase();
    const before = said.slice(0, match.index).trim().split(/\s+/).filter(Boolean);
    const after = said.slice(match.index + match[0].length);
    const isMillion = /^(?:mly?o?u?n|mlayen|mlayn|mlyoun|malayin|مليون|ملايين|ملاين)$/i.test(word);
    const isThousand = /^(?:alf|alaf|ألف|الف|آلاف)$/i.test(word);
    const isRial = /^(?:ryal|riyal|rial|ريال|centimes?|santim|سنتيم)$/i.test(word);
    if (isMillion) {
      const count = countBefore(before) ?? (/(mlayen|mlayn|ملايين|ملاين|malayin)/i.test(word) ? null : 1);
      if (count !== null) {
        const half = HALF.test(after.trim()) ? 0.5 : 0;
        found.push({ said: [before.at(-1) && countBefore(before) !== null ? before.at(-1) : "", match[0], half ? "o nos" : ""].filter(Boolean).join(" "), dirhams: (count + half) * 10_000 });
      }
    } else if (isThousand) {
      const count = countBefore(before) ?? 1;
      const unit = /^\s*(ryal|riyal|rial|ريال|centimes?|santim|سنتيم|derham|dirham|dh|درهم)/i.exec(after)?.[1]?.toLowerCase() ?? "";
      if (/^(ryal|riyal|rial|ريال|centimes?|santim|سنتيم)$/.test(unit)) {
        const perDirham = /^(ryal|riyal|rial|ريال)$/.test(unit) ? 20 : 100;
        found.push({ said: `${countBefore(before) !== null ? before.at(-1) : ""} ${match[0]} ${unit}`.trim(), dirhams: count * 1000 / perDirham });
        pattern.lastIndex = match.index + match[0].length + unit.length + 1;
      } else if (!unit && count >= 10) {
        found.push({ said: `${count} ${match[0]}`, dirhams: count * 1000 / 20, doubtful: true });
      }
    } else if (isRial) {
      const count = countBefore(before);
      if (count !== null && !/(alf|alaf|ألف|الف|آلاف)$/i.test(before.at(-1) ?? "")) {
        found.push({ said: `${before.at(-1)} ${match[0]}`, dirhams: count / (/^(ryal|riyal|rial|ريال)$/.test(word) ? 20 : 100) });
      }
    }
  }
  // « 50 centimes » is no trap worth a question.
  return found.filter((amount) => amount.dirhams >= 1);
}

// What the cockpit tells the agents about the amounts it spotted: added to the
// turn's briefing, never to what the person wrote.
export function darijaAmountNote(text) {
  const found = darijaAmounts(text);
  if (found.length === 0) {
    return "";
  }
  const lines = found.map((amount) => amount.doubtful
    ? `« ${amount.said} » = ${dh(amount.dirhams)} si ce sont des rials (le plus courant), ${dh(amount.dirhams * 20)} si ce sont des dirhams : à demander`
    : `« ${amount.said} » = ${dh(amount.dirhams)}`);
  return `Note du cockpit, montants en darija repérés dans ce message : ${lines.join(" ; ")}. Fais confirmer le montant en DH avant de l'enregistrer, de le mettre dans un document ou de le transmettre.`;
}

// The language the direction just wrote in, told to the Director when it is not
// French: a Darija question with « devis » and « les clients » in it was
// answered in French on the real WhatsApp. Decided on each message, whatever
// language the conversation was in before.
export function darijaReplyNote(text) {
  const script = { darija: "lettres latines", arabe: "lettres arabes" }[detectLanguage(text)];
  return script
    ? `Note du cockpit, langue : ce message est en darija ou en arabe, en ${script}. Ta réponse à la direction s'écrit dans cette langue et en ${script}, même si les échanges d'avant étaient en français, sauf si ce message demande une autre langue. Les noms, les montants en DH et les mots du métier (devis, facture, commande) restent lisibles tels quels ; les missions aux responsables et les documents restent en français.`
    : "";
}

// A team member's word on their task, in French or Darija: « tâche 4 acceptée »,
// « tâche 4 en cours », « tâche 4 bloquée : … », « tâche 4 terminée : … »,
// « mohima 4 salat », « المهمة 4 تقضات », « ana 3la tâche 4 ». The status is
// the first word said (before a colon, if any); what follows it is the note:
// what blocks it, or what was done.
const TASK_NUMBER = /(?:t[âa]che|mo?u?hi?mm?a|مهمة|المهمة|مهمه)\s*(?:n\s*[°o.]?\s*|رقم\s*)?(\d+|[٠-٩]+)/i;
const RESOLVED = /r[ée]solue?s?|r[ée]gl[ée]e?s?|termin[ée]e?s?|\bfinie?s?|\bsal(?:a|at|it|et)\b|\btsal(?:a|at)\b|\bkmmel(?:t|at)?\b|\bkmel(?:t|at)?\b|\bt9ad(?:a|at)\b|\btqad(?:a|at)\b|\bsafi\b|تسالات|سالات|ساليت|كملت|كملات|تقضات|تقادات|صافي/i;
const TAKEN = /prise? en charge|m'en occupe|accept[ée]e?|ana\s*3l(?:i|ih)ha|ana\s*3liha|ghadi\s*n?dir(?:ha)?|انا\s*عليها|أنا\s*عليها|غادي\s*ندير/i;
const STARTED = /en cours|commenc[ée]e?|d[ée]marr[ée]e?|\bbdit\b|\bbdina\b|kan(?:dir|khdem)\s*(?:fiha|3liha)|بديت|كنخدم\s*عليها/i;
const BLOCKED = /bloqu[ée]e?|emp[êe]ch|\bwa9fa\b|\bw9eft\b|\bm7bous(?:a|sa)\b|محبوسة|واقفة|بلوكي/i;
const TASK_WORDS = Object.freeze([["terminee", RESOLVED], ["bloquee", BLOCKED], ["en_cours", STARTED], ["acceptee", TAKEN]]);

// A team member's answer about a task without its number (« c'est fini,
// livraison le 22 », « bloqué : la pièce n'est pas arrivée », « je m'en
// occupe »): the status its words say, and what follows as the note. Null when
// no status word is said, or when it is denied (« pas fini », « mazal ma
// kmeltch »). The gateway uses it only once it knows which task is meant.
const DENIED = /(?:\bpas\s+(?:encore\s+)?|\bplus\s+|\bjamais\s+|\bmazal\s+(?:ma\s+)?|\bma\s+|ماشي\s+|مازال\s+(?:ما\s+)?|ما\s+)$/i;
export function taskIntent(said) {
  const text = String(said ?? "").trim();
  if (!text) {
    return null;
  }
  const colon = text.indexOf(":");
  const head = colon >= 0 ? text.slice(0, colon) : text;
  const found = TASK_WORDS.map(([action, words]) => ({ action, match: words.exec(head) })).filter((entry) => entry.match).sort((a, b) => a.match.index - b.match.index)[0];
  if (!found || DENIED.test(head.slice(Math.max(0, found.match.index - 16), found.match.index))) {
    return null;
  }
  const after = colon >= 0 ? text.slice(colon + 1) : head.slice(found.match.index + found.match[0].length);
  return { action: found.action, note: after.replace(/^[\s,;.!:\-–—]+|[\s,;]+$/g, "").trim() };
}

export function taskWords(said) {
  const text = String(said ?? "").replace(/[٠-٩]/g, (digit) => DIGITS[digit]);
  const number = TASK_NUMBER.exec(text)?.[1] ?? null;
  if (!number) {
    return null;
  }
  const colon = text.indexOf(":");
  const head = colon >= 0 ? text.slice(0, colon) : text;
  const found = TASK_WORDS.map(([action, words]) => ({ action, match: words.exec(head) })).filter((entry) => entry.match).sort((a, b) => a.match.index - b.match.index)[0];
  if (!found) {
    return null;
  }
  const after = colon >= 0 ? text.slice(colon + 1) : head.slice(found.match.index + found.match[0].length);
  const note = after.replace(new RegExp(TASK_NUMBER.source, "gi"), "").replace(/^[\s,;.!:\-–—]+|[\s,;]+$/g, "").trim();
  return { number, action: found.action, note };
}

// --- Which language a person writes in (cahier des charges WhatsApp,
// section 3: « français, arabe, darija, puis autres langues ») -------------
// Words, not a model: French, Darija in Latin letters, Darija or Arabic in
// Arabic letters (the two are not told apart: the same answer suits both),
// or another language, answered in French by the cockpit's own messages.
export const LANGUAGES = Object.freeze({
  fr: "français",
  darija: "darija (lettres latines)",
  arabe: "darija ou arabe (lettres arabes)",
  autre: "autre langue"
});

const FRENCH_WORDS = new Set("le la les un une des du de et est pour avec vous nous je tu il elle on pas que qui quoi dans sur mais ou où bonjour merci votre notre mon ma mes ce cette c'est j'ai suis sont avez être fait faire bien très aussi encore déjà quand comment combien demain aujourd'hui oui non svp madame monsieur".split(" "));
const DARIJA_WORDS = new Set("wach wesh bghit bghina bghiti dyal dial dyali dyalek chhal ch7al chno chnou chnu achno 3lach 3la mzyan mzyana wakha waxa safi rah raha rani kayn kayna makaynch ana nta nti ntiya ntoma 7na hna daba ghadi ghda lyoum l9it lqit bzaf chwiya chwia kifach kif fin imta mn mnin wla hadchi hadi hada hadik smhli sm7li salam labas bikhir khoya khti lflous flous b7al bhal 3afak 3fak baraka llah inchallah nchallah tbarkallah choukran chokran mazal mazel 3ndi 3andi 3ndek ma3ndich bach mli hit ila walo zwin zwina 9bel mn b3d mohima mohimma salat salit kmelt kmlt sift siftli lia liya 3liha wa9fa bdit tsalat".split(" "));
const OTHER_WORDS = new Set("the is are and you please thanks thank hello hi what when where how my your yes no can will would el los las por gracias hola cuando donde usted quiero".split(" "));

// The language of one message, or null when it says too little to tell.
export function detectLanguage(text) {
  const said = String(text ?? "").toLowerCase().slice(0, 2000);
  const arabic = (said.match(/[\u0600-\u06ff]/g) ?? []).length;
  const latin = (said.match(/[a-zàâçéèêëîïôûùüÿœ]/g) ?? []).length;
  if (arabic === 0 && latin === 0) {
    return null;
  }
  if (arabic > latin) {
    return "arabe";
  }
  const words = said.split(/[^a-zàâçéèêëîïôûùüÿœ0-9']+/).filter(Boolean);
  const count = (set) => words.filter((word) => set.has(word) || set.has(word.replace(/^[a-z]'/, ""))).length;
  // Darija in Latin letters writes some sounds with digits: « 3 », « 7 », « 9 » inside a word.
  const darija = count(DARIJA_WORDS) + words.filter((word) => /[a-z][379]|[379][a-z]/.test(word)).length;
  const french = count(FRENCH_WORDS);
  const other = count(OTHER_WORDS);
  const best = Math.max(darija, french, other);
  if (best === 0) {
    return null;
  }
  if (darija === best && darija > french) {
    return "darija";
  }
  if (french >= other) {
    return "fr";
  }
  return "autre";
}

// The language of a person from their last messages (newest last): the most
// frequent of the five newest, the newest when they are even. Null when none
// can be told.
export function languageOfMessages(texts) {
  const seen = texts.map(detectLanguage).filter(Boolean).slice(-5);
  if (seen.length === 0) {
    return null;
  }
  const counts = new Map();
  for (const language of seen) {
    counts.set(language, (counts.get(language) ?? 0) + 1);
  }
  const top = Math.max(...counts.values());
  return seen.findLast((language) => counts.get(language) === top);
}

// The cockpit's own messages to a team member, in their language: French,
// Darija in Latin letters, or in Arabic letters. Another language gets French.
// The Darija ones are to be proofread by the direction before the pilot.
const SAID = Object.freeze({
  recu: {
    fr: ({ name, label }) => `Bien reçu, ${name}. Votre compte rendu est transmis à la direction et à l'agent ${label}.`,
    darija: ({ name, label }) => `Twaslna, ${name}. Lmessage dyalek wsel l l'idara w l l'agent ${label}.`,
    arabe: ({ name, label }) => `توصلنا، ${name}. الميساج ديالك وصل للإدارة و ل ${label}.`
  },
  preuve: {
    fr: ({ number }) => `Pour terminer la tâche n° ${number}, dites ce qui a été fait : « tâche ${number} terminée : … », ou envoyez une photo avec la légende « tâche ${number} terminée ».`,
    darija: ({ number }) => `Bach tsali lmohima ${number}, goul chno dderti : « mohima ${number} salat : … », wla sift tswira m3aha « mohima ${number} salat ».`,
    arabe: ({ number }) => `باش تسالي المهمة ${number}، قول شنو درتي : « المهمة ${number} سالات : … »، ولا صيفط تصويرة معاها « المهمة ${number} سالات ».`
  },
  bloque_pourquoi: {
    fr: ({ number }) => `Qu'est-ce qui bloque la tâche n° ${number} ? Répondez « tâche ${number} bloquée : … ».`,
    darija: ({ number }) => `Chno li m7bes lmohima ${number} ? Jawb « mohima ${number} wa9fa : … ».`,
    arabe: ({ number }) => `شنو اللي محبس المهمة ${number} ؟ جاوب « المهمة ${number} واقفة : … ».`
  },
  acceptee: {
    fr: ({ number }) => `Tâche n° ${number} acceptée. Répondez « tâche ${number} terminée : ce qui a été fait » une fois finie.`,
    darija: ({ number }) => `Lmohima ${number} t9yydat 3lik. Mli tsaliha, jawb « mohima ${number} salat : chno dderti ».`,
    arabe: ({ number }) => `المهمة ${number} تقيدات عليك. ملي تساليها، جاوب « المهمة ${number} سالات : شنو درتي ».`
  },
  en_cours: {
    fr: ({ number }) => `Tâche n° ${number} notée en cours.`,
    darija: ({ number }) => `Lmohima ${number} t9yydat bli khdama.`,
    arabe: ({ number }) => `المهمة ${number} تقيدات بلي خدامة.`
  },
  bloquee: {
    fr: ({ number }) => `Tâche n° ${number} notée bloquée : la direction est prévenue.`,
    darija: ({ number }) => `Lmohima ${number} t9yydat wa9fa : l'idara 3arfa.`,
    arabe: ({ number }) => `المهمة ${number} تقيدات واقفة : الإدارة عارفة.`
  },
  terminee: {
    fr: ({ number, proof }) => `Tâche n° ${number} notée terminée${proof ? ", avec la pièce jointe" : ""} : la direction va la vérifier.`,
    darija: ({ number, proof }) => `Lmohima ${number} t9yydat salat${proof ? " m3a lpièce" : ""} : l'idara ghadi tchoufha.`,
    arabe: ({ number, proof }) => `المهمة ${number} تقيدات سالات${proof ? " مع الوثيقة" : ""} : الإدارة غادي تشوفها.`
  },
  laquelle: {
    fr: ({ choices, example }) => `C'est pour quelle tâche : ${choices} ? Répondez par exemple « tâche ${example} ».`,
    darija: ({ choices, number }) => `Had lmessage 3la ina mohima : ${choices} ? Jawb b7al « mohima ${number} salat : … ».`,
    arabe: ({ choices, number }) => `هاد الميساج على إينا مهمة : ${choices} ؟ جاوب بحال « المهمة ${number} سالات : … ».`
  },
  question: {
    fr: ({ number }) => `Votre question sur la tâche n° ${number} est transmise à la direction.`,
    darija: ({ number }) => `Sow2al dyalek 3la lmohima ${number} wsel l l'idara.`,
    arabe: ({ number }) => `السؤال ديالك على المهمة ${number} وصل للإدارة.`
  },
  rattachee: {
    fr: ({ number }) => `Réponse rattachée à la tâche n° ${number}.`,
    darija: ({ number }) => `Ljawab dyalek t9yyed f lmohima ${number}.`,
    arabe: ({ number }) => `الجواب ديالك تقيد ف المهمة ${number}.`
  },
  consigne: {
    fr: ({ number }) => `Répondez « tâche ${number} acceptée » quand vous la prenez, « tâche ${number} bloquée : … » si quelque chose vous en empêche, et « tâche ${number} terminée : ce qui a été fait » une fois finie, avec une photo si possible.`,
    darija: ({ number }) => `Jawb « mohima ${number} ana 3liha » mli tbda, « mohima ${number} wa9fa : … » ila chi 7aja m7bsatek, w « mohima ${number} salat : chno dderti » mli tsaliha, m3a tswira ila mumkin.`,
    arabe: ({ number }) => `جاوب « المهمة ${number} أنا عليها » ملي تبدا، « المهمة ${number} واقفة : … » إلا شي حاجة محبساك، و « المهمة ${number} سالات : شنو درتي » ملي تساليها، مع تصويرة إلا ممكن.`
  }
});

export function saidIn(key, language, values = {}) {
  const forms = SAID[key];
  return (forms[language] ?? forms.fr)(values);
}

// Every Darija message, for the direction to proofread.
export function darijaMessagesToProofread() {
  const sample = { name: "Karim", label: "SAV", number: 12, proof: true, choices: "n° 12 (porte) ou n° 14 (tiroir)", example: "12 terminée : …" };
  return Object.entries(SAID).map(([key, forms]) => ({ key, fr: forms.fr(sample), darija: forms.darija(sample), arabe: forms.arabe(sample) }));
}
