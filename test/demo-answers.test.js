import assert from "node:assert/strict";
import test from "node:test";
import { DEMO_ANSWER_NOTE, DEMO_QUESTIONS, composeDemoAnswer, demoSubject } from "../src/agent/demo-answers.js";

// What Le Gérant answers in the public demonstration (src/agent/demo-answers.js):
// prepared answers read from the day's brief, without a model. Invented figures.

const BRIEF = Object.freeze({
  summary: [
    "Aujourd'hui : 2 décisions attendent votre accord, 1 retard à rattraper et 1 alerte à suivre.",
    "La caisse est à 48 000 DH (+ 2 000 DH, − 500 DH aujourd'hui) ; 30 000 DH restent à encaisser sur 2 commandes.",
    "3 commandes sont en cours, dont 1 en retard ; 1 livraison est prévue cette semaine.",
    "2 devis sont ouverts pour 60 000 DH, dont 1 à relancer."
  ],
  figures: [
    { id: "a-encaisser", label: "Reste à encaisser", value: "30 000 DH", hint: "sur 2 commandes" },
    { id: "a-facturer", label: "Reste à facturer", value: "0 DH", hint: "" },
    { id: "devis-ouverts", label: "Devis ouverts", value: "60 000 DH", hint: "2 devis" },
    { id: "livraisons", label: "Livraisons", value: "1", hint: "cette semaine" }
  ],
  priorities: [{ title: "Décider de 2 actions", detail: "Rien ne s'exécute sans vous." }, { title: "Rattraper 1 commande en retard", detail: "BC n° 12." }],
  decisions: [{ title: "Remise de 12 %", detail: "Devis n° 31." }, { title: "Dépense de 9 000 DH", detail: "Panneaux." }],
  delays: [{ title: "BC n° 12", detail: "Finition, 3 jours de retard." }],
  alerts: [{ title: "Budget transport dépassé", detail: "120 %." }],
  advice: [
    { id: "encaisser", title: "Encaisser le solde de 1 commande", detail: "BC n° 9." },
    { id: "relances", title: "Relancer 1 devis", detail: "Devis n° 28, 20 jours." },
    { id: "stock", title: "Commander 2 matières sous leur minimum", detail: "MDF 18 mm." }
  ],
  done: [{ title: "Devis n° 31 émis" }, { title: "Encaissement de 2 000 DH" }],
  counts: { priorities: 2, decisions: 2, delays: 1, alerts: 1, advice: 3, done: 2 }
});
const answer = (message) => composeDemoAnswer({ message, brief: BRIEF, company: "Atelier Exemple" });

test("a question is answered on its subject, whatever its accents and its case", () => {
  assert.equal(demoSubject("Quelle est ma situation de TRÉSORERIE ?"), "tresorerie");
  assert.equal(demoSubject("quelle est ma situation de tresorerie"), "tresorerie");
  assert.equal(demoSubject("Quelles commandes risquent d'être livrées en retard ?"), "retards");
  assert.equal(demoSubject("Qu'est-ce qui attend ma validation ?"), "decisions");
  assert.equal(demoSubject("Quels devis dois-je relancer ?"), "devis");
  assert.equal(demoSubject("Qu'est-ce que je dois commander ?"), "stock");
  assert.equal(demoSubject("Fais-moi le bilan de l'équipe."), "bilan");
  assert.equal(demoSubject("Fais-moi le point sur mon entreprise aujourd'hui."), "priorites");
  assert.equal(demoSubject("Que sais-tu faire ?"), "aide");
  assert.equal(demoSubject("zzz"), "accueil");
  assert.equal(demoSubject(undefined), "accueil");
});

test("every question the demonstration offers has an answer of its own", () => {
  const subjects = DEMO_QUESTIONS.map(demoSubject);
  assert.ok(!subjects.includes("accueil"), subjects.join(", "));
  assert.equal(new Set(subjects).size, subjects.length, "two offered questions would give the same answer");
});

test("the figures of an answer are the brief's, and each answer says it is a prepared one", () => {
  const cash = answer("Quelle est ma situation de trésorerie ?");
  assert.match(cash, /La caisse est à 48 000 DH/);
  assert.match(cash, /Reste à encaisser : \*\*30 000 DH\*\* \(sur 2 commandes\)/);
  assert.match(cash, /Encaisser le solde de 1 commande/);
  assert.doesNotMatch(cash, /Relancer 1 devis/, "the quotes' advice belongs to another answer");

  assert.match(answer("Qu'est-ce qui attend ma validation ?"), /2 décisions attendent votre accord :\n- \*\*Remise de 12 %\*\* — Devis n° 31\./);
  assert.match(answer("Quelles commandes sont en retard ?"), /3 commandes sont en cours[\s\S]*- \*\*BC n° 12\*\*/);
  assert.match(answer("Quels devis dois-je relancer ?"), /2 devis sont ouverts[\s\S]*Relancer 1 devis/);
  assert.match(answer("Que dois-je commander ?"), /Commander 2 matières sous leur minimum/);
  assert.match(answer("Quelles sont les alertes ?"), /1 alerte est à suivre :\n- \*\*Budget transport dépassé\*\*/);
  assert.match(answer("Fais-moi le bilan de l'équipe."), /l'équipe a mené 2 actions[\s\S]*- Devis n° 31 émis/);
  assert.match(answer("Quelles sont mes priorités ?"), /1\. \*\*Décider de 2 actions\*\*[\s\S]*2\. \*\*Rattraper 1 commande en retard\*\*/);

  for (const question of [...DEMO_QUESTIONS, "zzz", "", "Prépare un devis"]) {
    assert.ok(answer(question).endsWith(DEMO_ANSWER_NOTE), question);
  }
});

test("a request to act is told that nothing is done here, then answered on its subject", () => {
  const asked = answer("Prépare-moi un devis pour ce client.");
  assert.match(asked, /^Dans votre espace, je préparerais cette action/);
  assert.match(asked, /rien n'est créé ni envoyé/);
  assert.match(asked, /2 devis sont ouverts/);
  assert.match(answer("Effectue le paiement de cette facture."), /^Dans votre espace/);
  assert.doesNotMatch(answer("Quels devis dois-je relancer ?"), /^Dans votre espace/);
});

test("nothing of what the visitor wrote is repeated, and an empty brief still answers", () => {
  const text = answer("Trésorerie ? Mon mot de passe est CODE-7781 <script>alert(1)</script>");
  assert.doesNotMatch(text, /CODE-7781|<script>/);
  const empty = composeDemoAnswer({ message: "Quelles sont mes priorités ?" });
  assert.match(empty, /Rien ne presse/);
  assert.ok(empty.endsWith(DEMO_ANSWER_NOTE));
  for (const question of [...DEMO_QUESTIONS, "zzz"]) {
    assert.ok(composeDemoAnswer({ message: question }).length > DEMO_ANSWER_NOTE.length, question);
  }
});
