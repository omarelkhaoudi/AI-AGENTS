// The guided visit of the public demonstration (cahier des charges de refonte,
// section 9): a few cards that walk a visitor through the views that tell the
// product, each opening its view. The page draws the card (app.js); this
// module holds what it says, so that it can be read and checked on its own.

export const DEMO_TOUR_STEPS = Object.freeze([
  { view: "director", title: "Le point du jour", text: "Chaque matin, Le Gérant résume l'entreprise : ce qu'il faut faire en premier, les décisions qui vous attendent, les retards et les alertes. Tout est lu dans les registres, rien n'est inventé." },
  { view: "director", title: "Parlez au Gérant", text: "Posez-lui une question comme à un collaborateur : « Quelles commandes risquent d'être en retard ? ». Ici ses réponses sont préparées ; dans votre espace, il répond à tout sur vos propres chiffres et confie le travail aux bons agents." },
  { view: "team", title: "Votre équipe d'agents", text: "Commercial, financier, production, administratif, marketing, achats et stock : chaque agent a son rôle, son nom et sa couleur. Vous choisissez ceux que vous mettez au travail." },
  { view: "approvals", title: "Rien ne part sans vous", text: "Une remise au-delà du seuil, une dépense importante, un message à un client : l'agent prépare, vous acceptez ou refusez. Chaque décision est tracée." },
  { view: "quotes", title: "Devis et relances", text: "Chaque devis est suivi jusqu'à sa signature. Ceux qui restent sans nouvelles sont signalés, avec la relance prête à partir." },
  { view: "orders", title: "L'atelier, étape par étape", text: "Chaque commande avance d'étape en étape, avec ses dates, son équipe et son contrôle qualité. Un retard se voit ici avant que le client ne le découvre." },
  { view: "cash", title: "La caisse et les encaissements", text: "Entrées, sorties, justificatifs et reste à encaisser, à jour à chaque mouvement. Au-dessus du seuil que vous fixez, une dépense attend votre approbation." },
  { view: "director", title: "À vous de jouer", text: "Explorez librement : tout est fictif et rien n'est enregistré. Quand vous êtes prêt, créez votre entreprise : Le Gérant vous accueille, vous pose ses questions de départ et recommande les agents à mettre au travail." }
].map((step) => Object.freeze(step)));

// The step shown at an index, kept within the visit.
export function tourStep(index) {
  const last = DEMO_TOUR_STEPS.length - 1;
  const at = Math.min(Math.max(Number.isInteger(index) ? index : 0, 0), last);
  return { ...DEMO_TOUR_STEPS[at], index: at, count: DEMO_TOUR_STEPS.length, first: at === 0, last: at === last };
}

// Where « Créer mon entreprise » leads: only an https address (or a local
// one) is offered, whatever the server sent.
export function safeSignupUrl(value) {
  return typeof value === "string" && /^(https:\/\/|http:\/\/(localhost|127\.0\.0\.1)[:/])/.test(value) ? value : null;
}
