// What Le Gérant answers in the public demonstration (cahier des charges de
// refonte, section 9). No model is called there: a visitor has no account, and
// what anyone may type must cost nothing and reach no service. Each answer is
// composed from the day's brief of the demonstration's own books
// (day-brief.js), so its figures are the ones the visitor reads in the views,
// and it says of itself that it is a prepared answer.
//
// Nothing of what the visitor wrote is kept or repeated: the message only
// chooses the subject.

// The questions the demonstration offers, each answered below.
export const DEMO_QUESTIONS = Object.freeze([
  "Quelles sont mes priorités aujourd'hui ?",
  "Quelles commandes risquent d'être livrées en retard ?",
  "Quelle est ma situation de trésorerie ?",
  "Quels devis dois-je relancer ?",
  "Qu'est-ce qui attend ma validation ?",
  "Fais-moi le bilan de l'équipe."
]);

export const DEMO_ANSWER_NOTE = "Démonstration : réponse préparée à partir des données fictives de cette société. Dans votre espace, Le Gérant répond à toutes vos questions sur vos propres chiffres.";

// Lower case, no accent, no apostrophe, no hyphen: « Trésorerie » and
// « TRESORERIE » ask the same thing, « sais-tu » and « sais tu » too.
const plain = (value) => String(value ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[’'-]/g, " ");

// The subjects, the most specific first: « relancer un devis » is about the
// quotes before it is about a request to act.
const SUBJECTS = Object.freeze([
  ["decisions", /\b(valid|decision|decide|accord|approuv|autoris|attend)/],
  ["tresorerie", /\b(tresor|caisse|argent|encaiss|banque|solde|paiement|payer|paye|factur|finance|depens|budget|rentab|marge)/],
  ["devis", /\b(devis|relanc|client|prospect|commercial|vente|vendu|chiffre d affaires|ca du mois)/],
  ["stock", /\b(stock|achat|achet|fournisseur|matiere|approvisionn|commander)/],
  ["retards", /\b(retard|livr|commande|atelier|production|planning|delai|fabrication|chantier)/],
  ["alertes", /\b(alerte|risque|anomal|probleme|bloqu|urgence)/],
  ["bilan", /\b(bilan|semaine|resume|recap|realis|equipe|agent|travail fait)/],
  ["aide", /\b(aide|peux tu|sais tu|capable|comment ca marche|qui es tu|que fais tu|fonctionn|demonstration|demo)/],
  ["priorites", /\b(priorit|aujourd|point du jour|bonjour|salut|salam|quoi de neuf|commenc|urgent|important)/]
]);

// A request to do something, which the demonstration does not do.
const ACTION = /\b(prepar|cree|creer|envoi|envoy|redig|ecri|genere|planifi|ajout|modifi|supprim|emet|lance|effectu|regle|fais moi un devis|fais un devis)/;

export function demoSubject(message) {
  const said = plain(message);
  return SUBJECTS.find(([, pattern]) => pattern.test(said))?.[0] ?? "accueil";
}

const bullet = (entry) => `- **${entry.title}**${entry.detail ? ` — ${entry.detail}` : ""}`;
const numbered = (entry, index) => `${index + 1}. **${entry.title}**${entry.detail ? ` — ${entry.detail}` : ""}`;
const figure = (brief, id) => (brief.figures ?? []).find((entry) => entry.id === id) ?? null;
const figureLine = (entry) => `- ${entry.label} : **${entry.value}**${entry.hint ? ` (${entry.hint})` : ""}`;
const more = (count, shown, where) => (count > shown ? `\n\nEt ${count - shown} de plus, dans « ${where} ».` : "");

// The answer to one message: text the conversation shows as it shows an
// agent's (bold, lists), always ending on what it is.
export function composeDemoAnswer({ message = "", brief = {}, company = "" } = {}) {
  const said = plain(message);
  const subject = demoSubject(message);
  const asksToAct = ACTION.test(said);
  const summary = brief.summary ?? [];
  const counts = brief.counts ?? {};
  const named = company ? ` de ${company}` : "";
  const parts = [];

  if (asksToAct) {
    parts.push("Dans votre espace, je préparerais cette action avec l'agent concerné, puis elle attendrait votre accord avant de partir : rien ne s'exécute sans vous. Ici, rien n'est créé ni envoyé — c'est une démonstration. Voici ce que disent les registres sur ce sujet.");
  }

  if (subject === "priorites" || subject === "accueil") {
    if (subject === "accueil" && !asksToAct) {
      parts.push(`Je suis Le Gérant${named}. Voici où en est l'entreprise ce matin.`);
    }
    if (summary.length > 0) {
      parts.push(summary.join(" "));
    }
    if ((brief.priorities ?? []).length > 0) {
      parts.push(`À faire en premier :\n${brief.priorities.map(numbered).join("\n")}`);
    } else {
      parts.push("Rien ne presse : aucune décision en attente, aucun retard, aucune alerte.");
    }
    if (subject === "accueil") {
      parts.push(`Vous pouvez me demander, par exemple :\n${DEMO_QUESTIONS.slice(1).map((question) => `- ${question}`).join("\n")}`);
    }
  } else if (subject === "decisions") {
    const list = brief.decisions ?? [];
    parts.push(list.length > 0
      ? `${counts.decisions ?? list.length} décision${(counts.decisions ?? list.length) > 1 ? "s attendent" : " attend"} votre accord :\n${list.map(bullet).join("\n")}${more(counts.decisions ?? list.length, list.length, "Validations")}`
      : "Aucune décision n'attend votre accord pour l'instant.");
    parts.push("Chaque demande dit qui la fait et pourquoi. Vous acceptez ou refusez dans « Validations » ; un agent n'envoie, ne paie ni ne modifie rien d'important sans ce oui.");
  } else if (subject === "retards") {
    const list = brief.delays ?? [];
    // The sentence of the orders, not the cash's, which names them too.
    const orders = summary.find((line) => /commandes? (sont|est) en cours|^Aucune commande/.test(line));
    if (orders) {
      parts.push(orders);
    }
    parts.push(list.length > 0
      ? `Les retards à rattraper :\n${list.map(bullet).join("\n")}${more(counts.delays ?? list.length, list.length, "Commandes")}`
      : "Aucune commande n'est en retard : chaque étape tient sa date.");
    const deliveries = figure(brief, "livraisons");
    if (deliveries) {
      parts.push(`Livraisons cette semaine : **${deliveries.value}**${deliveries.hint ? ` (${deliveries.hint})` : ""}.`);
    }
    parts.push("L'agent de production suit chaque commande étape par étape ; il peut proposer un nouveau planning et le message qui prévient le client, que vous validez.");
  } else if (subject === "alertes") {
    const list = brief.alerts ?? [];
    parts.push(list.length > 0
      ? `${counts.alerts ?? list.length} alerte${(counts.alerts ?? list.length) > 1 ? "s sont" : " est"} à suivre :\n${list.map(bullet).join("\n")}${more(counts.alerts ?? list.length, list.length, "Amélioration")}`
      : "Aucune alerte ouverte : les registres ne signalent rien d'anormal.");
    parts.push("Une alerte naît d'un fait relevé dans les registres (un retard, un contrôle qualité non conforme, un budget dépassé). Elle reçoit un responsable et une échéance, et se clôt quand vous le confirmez.");
  } else if (subject === "tresorerie") {
    const cash = summary.find((line) => /caisse/i.test(line));
    parts.push(cash ?? "Le journal de caisse donne le solde du jour, les entrées et les sorties.");
    const lines = [figure(brief, "a-encaisser"), figure(brief, "a-facturer"), figure(brief, "devis-ouverts")].filter(Boolean);
    if (lines.length > 0) {
      parts.push(lines.map(figureLine).join("\n"));
    }
    const money = (brief.advice ?? []).filter((entry) => ["encaisser", "facturer", "justificatifs"].includes(entry.id));
    if (money.length > 0) {
      parts.push(`Ce que je recommande :\n${money.map(bullet).join("\n")}`);
    }
    parts.push("L'agent financier tient ce suivi à jour à chaque encaissement et à chaque dépense ; au-dessus du seuil que vous fixez, une dépense attend votre approbation.");
  } else if (subject === "devis") {
    const quotes = summary.find((line) => /devis (sont|est) ouverts?/.test(line));
    parts.push(quotes ?? "Aucun devis n'est ouvert pour l'instant.");
    const followUp = (brief.advice ?? []).find((entry) => entry.id === "relances");
    parts.push(followUp
      ? `${bullet(followUp)}`
      : "Aucun devis n'est resté sans nouvelles : rien à relancer aujourd'hui.");
    parts.push("L'agent commercial prépare les relances et les devis avec les prix de votre catalogue ; chaque message attend votre accord avant de partir chez le client.");
  } else if (subject === "stock") {
    const stock = (brief.advice ?? []).find((entry) => entry.id === "stock");
    parts.push(stock ? bullet(stock) : "Aucune matière n'est sous son minimum : rien à commander aujourd'hui.");
    parts.push("L'agent achats et stock surveille les matières, rapproche les besoins des commandes en cours et prépare les commandes fournisseurs, que vous validez avant qu'elles n'engagent l'entreprise.");
  } else if (subject === "bilan") {
    const list = brief.done ?? [];
    parts.push(list.length > 0
      ? `Depuis hier, l'équipe a mené ${counts.done ?? list.length} action${(counts.done ?? list.length) > 1 ? "s" : ""}. Les dernières :\n${list.slice(0, 6).map((entry) => `- ${entry.title}`).join("\n")}`
      : "Aucune action n'est notée depuis hier dans le fil de l'équipe.");
    const figures = (brief.figures ?? []).slice(0, 4);
    if (figures.length > 0) {
      parts.push(`Où en sont les chiffres :\n${figures.map(figureLine).join("\n")}`);
    }
    parts.push("Chaque matin, chaque lundi et chaque début de mois, un rapport reprend ces éléments ; vous le retrouvez dans le cockpit.");
  } else {
    parts.push(`Je suis Le Gérant${named} : je centralise ce que font vos agents (commercial, financier, production, administratif, marketing, achats et stock), je dégage les priorités et je vous présente les décisions à prendre.`);
    parts.push("Vous m'écrivez ou me dictez votre demande ; je réponds avec les chiffres de vos registres, je propose une action, et elle attend votre accord quand elle est sensible.");
    parts.push(`Dans cette démonstration, je réponds sur :\n${DEMO_QUESTIONS.map((question) => `- ${question}`).join("\n")}`);
  }

  parts.push(DEMO_ANSWER_NOTE);
  return parts.filter(Boolean).join("\n\n");
}
