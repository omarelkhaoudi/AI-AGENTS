# AI AGENTS

Système d'exploitation intelligent de l'entreprise, organisé autour d'un **Agent
Directeur** qui comprend une demande, la planifie, sollicite les agents
spécialisés, lit les données métier et produit une synthèse exploitable.

Le point d'entrée du dirigeant est unique : une conversation en langage naturel
avec le **Director IA**, un vrai agent (modèle OpenAI) qui joue le rôle d'un
directeur général : il reçoit un objectif, mesure l'écart sur les données, bâtit
la stratégie, donne à chaque responsable (Commercial, Marketing, Finance,
Production, Achats…) sa part chiffrée, suit le plan dans le temps et ne fait rien
d'irréversible sans validation humaine. L'exécution — devis, factures, messages —
revient aux responsables.

> **« Je veux qu'on fasse 100 000 DH de chiffre d'affaires ce mois. Quelle stratégie ? »**
>
> **« Qu'est-ce qui risque de bloquer cette semaine et qu'est-ce que je dois décider ? »**

> **Vous installez le projet ?** Suivez [Installation / Passation](#installation--passation)
> juste en dessous. Sans clé OpenAI ni base de données, la
> [démo](#6-démarrage-rapide--demo) démarre aussi en trois commandes.

---

## Installation / Passation

Cette section est le chemin recommandé pour installer le projet sur un poste neuf
(par exemple chez Hiba) et le vérifier. Comptez une vingtaine de minutes.

### Prérequis

- **Node.js 20 ou supérieur** — <https://nodejs.org>, bouton « LTS »
- **Git** — <https://git-scm.com/download/win>
- npm, fourni avec Node.js
- **Une clé API OpenAI** du compte de l'entreprise (§20 du CDC) : c'est elle qui
  fait du Director et des agents de vrais agents IA

Vérifier dans PowerShell :

```powershell
node -v
git --version
```

### Cloner

```powershell
git clone https://github.com/omarelkhaoudi/AI-AGENTS.git
cd AI-AGENTS
```

La branche de passation est **`main`** : elle contient le Director conversationnel,
l'équipe d'agents IA, les documents H-KIDS, le suivi des plans et l'import des
données réelles. L'ancienne branche `delivery/hkids-clean` a été intégrée à
`main` et n'est plus la branche de référence.

### Installer

```powershell
npm.cmd ci
```

`npm ci` respecte exactement `package-lock.json` et reproduit l'arbre de
dépendances validé.

### Créer `.env`

```powershell
Copy-Item .env.example .env
notepad .env
```

Pour démarrer, renseigner :

```env
AUTH_MODE="demo"
PORT="3000"
HOST="127.0.0.1"
OPENAI_API_KEY="<la clé de l'entreprise, jamais commitée ni envoyée>"
```

`.env` est ignoré par Git. Ne jamais écrire de vraie clé, de mot de passe ou de
chaîne de connexion dans `.env.example`, le code ou la documentation.

### Démarrer

**Sur le PC de Hiba : le raccourci « H-KIDS Cockpit » du Bureau.** Un
double-clic récupère la dernière version sur GitHub, installe ce qui manque,
démarre le cockpit et l'ouvre dans le navigateur. Fermer la fenêtre noire
arrête le cockpit. Les raccourcis se créent une fois, après l'installation :

```powershell
npm.cmd run archive:shortcut
```

Ils sont deux : « H-KIDS Cockpit » et « H-KIDS Administratif » (les dossiers
clients). À la main, sans raccourci :

```powershell
npm.cmd start
```

Ouvrir **<http://127.0.0.1:3000/app/>**. Si le port 3000 est déjà pris,
mettre `PORT="3100"` dans `.env`, redémarrer et ouvrir
<http://127.0.0.1:3100/app/>.

> Utiliser `127.0.0.1` plutôt que `localhost` : sur certains postes, une autre
> application écoute le même port sur toutes les adresses et `localhost` peut
> tomber sur elle.

Sans `OPENAI_API_KEY`, le cockpit fonctionne avec l'ancien Director à mots-clés ;
avec la clé, le message d'accueil indique « Director IA connecté ».

### Utiliser le Director

Le Director est un directeur, pas un assistant : il fixe la stratégie et délègue,
les responsables exécutent. On lui écrit dans le **Briefing** :

| Demande | Ce qui se passe |
| --- | --- |
| « Je veux qu'on fasse 100 000 DH de chiffre d'affaires ce mois » | Le Director **mesure** sur les données ce qui est déjà signé, l'écart, le rythme par jour restant et les devis ouverts ; il **bâtit la stratégie** (part des relances, part des nouvelles affaires, panier visé) et donne à chaque responsable **sa part chiffrée** : Commercial (ventes à signer), Marketing (demandes de devis à générer), Production (capacité de l'atelier), Achats (matières), Finance (encaissements). Chacun répond avec son plan ; le Director fait la synthèse, dit si le total couvre l'écart et liste les **décisions** qui reviennent à la direction (offre, budget, remise…). Le plan et la jauge de l'objectif se suivent dans la vue **Plans**. |
| « Où en est l'objectif du mois ? » | Le Director remesure, donne réalisé / cible / écart / rythme, ce qui a bougé et relance les responsables en retard. |
| « Fais un devis pour Meriem à Marrakech, un lit nuage à 3000 DH » | Le Director confie le devis au **Commercial**, qui le prépare (numéro suivant, TVA, 60/20/20 ; prix sans précision = TTC ; prix absent = catalogue). S'il manque une information, le Director la demande. Carte d'aperçu « préparé par Commercial » → **Valider et générer** → PDF + Word. |
| Bon de commande, bon de livraison, facture | Même principe : Commercial pour le BC et le BL, **Finance** pour la facture, qui doit citer son devis ou son BL. Un devis accepté ne fait qu'**une** commande : un second BC sur le même devis est refusé, avec le numéro du premier (le corriger, c'est le remplacer sous son numéro). |
| « Fais le reçu de l'acompte de 2 700 DH par chèque de Mme X, devis 170 » · « Avoir de 600 DH sur la facture 166, à déduire du reste » | **Finance** prépare le **reçu de paiement** (sans TVA, montant en toutes lettres, « pour acquit ») ou l'**avoir** (qui cite sa facture). Jamais plus que le reste à payer de la vente, ni plus que la facture. À la validation : PDF + Word, classés dans le dossier du client (« Reçus de paiement », « Avoirs »), visibles sur le lien de suivi du client, et le dossier de la vente est mis à jour (facturé net des avoirs, déjà reçu, reste à payer). |
| « Combien dois-je encaisser cette semaine ? Prépare les relances » | Le Director délègue à **Finance** (et **Commercial**). Chaque relance devient une **carte WhatsApp** : numéro et texte modifiables, bouton **Envoyer via WhatsApp** qui ouvre WhatsApp pré-rempli. Rien ne part sans le clic d'Hiba. |
| « Qu'est-ce qui risque de bloquer cette semaine ? » | Le Director affiche d'abord un **plan d'action** (objectif, stratégie, priorités, étapes par agent), fait travailler l'équipe, puis signale les **incohérences** entre métiers (production sans acompte, achat avant paiement…). |
| « L'acompte Atlas est arrivé. Où en est le plan ? » | Le Director reprend le plan existant, coche l'étape confirmée, ajoute ce qui est débloqué et donne l'avancement. Les plans se suivent aussi dans la vue **Plans**. |

L'équipe : Commercial, Finance, Production, Achats, Marketing et Community
Manager (le périmètre validé par Hiba), plus RH, SAV et Juridique. Chaque agent ne
lit que ses propres données (§22 du CDC), rédige et propose ; il n'envoie, ne paie
et ne commande jamais rien lui-même.

**Parler au lieu d'écrire.** Le micro du Briefing enregistre : un toucher pour
commencer, un autre pour arrêter (3 minutes au plus). Le serveur transcrit avec
le même modèle que les notes vocales WhatsApp (`OPENAI_TRANSCRIBE_MODEL`, même
clé OpenAI), en français, en arabe ou en darija, et le message part aussitôt,
comme un vocal WhatsApp : ce qui a été compris s'affiche dans la conversation.
L'enregistrement n'est gardé nulle part.
Le navigateur demande l'autorisation du micro la première fois (le site doit
être en HTTPS, ce qu'il est).

**Écrire directement à un agent (§2 du CDC).** Le menu **À** du Briefing choisit
le destinataire : Director par défaut, ou un agent de l'équipe. L'agent répond
lui-même, avec ses outils et ses règles, sans passer par le Director ; chaque
destinataire garde sa propre conversation. Les photos et les documents passent
par le Director, qui les transmet.

**Français, arabe et darija.** On écrit (ou on parle, en note vocale) au Director
en français, en arabe ou en darija, en lettres arabes ou latines (« chhal dkhel f
la caisse lyoum ? »). Il répond en français, ou en darija si la direction n'écrit
qu'en darija. Les messages préparés pour un client suivent sa langue ; les
documents restent en français. Les montants en darija sont le piège : « mlyoun »
vaut 10 000 DH, « 100 alf ryal » 5 000 DH. Le cockpit les repère lui-même
(`src/agent/languages.js`), donne l'équivalent en DH au Director, qui le fait
confirmer avant toute caisse ou tout document ; un « 300 alf » sans unité est
toujours demandé (rials ou dirhams). Sur WhatsApp, l'équipe peut aussi répondre
sur ses tâches en darija : « mohima 4 salat », « ana 3liha, tache 4 »,
« المهمة 4 تقضات ».

### Les fichiers de l'entreprise (`data/`)

Le dossier `data/` est **ignoré par Git** : le dépôt est public, ces fichiers ne
doivent jamais y aller.

Avec une base PostgreSQL (`DATABASE_URL`), ces carnets sont gardés dans la base
(table `cockpit_books`, une ligne par fichier, du même nom) : chaque fichier y est
recopié une seule fois, à sa première lecture, et reste en place, intact, ce qui
permet de revenir à une version précédente. Ensuite, tout va dans la base, donc
dans la sauvegarde nocturne et son test de restauration. Restent des fichiers :
les justificatifs, photos, fichiers machine et signatures, la fiche de
l'entreprise avec son logo, et les réglages des agents.

| Fichier | Rôle | Modèle |
| --- | --- | --- |
| `data/catalogue-hkids.xlsx` | Produits et prix TTC de base : le Commercial s'en sert quand Hiba ne donne pas le prix, et pour bâtir les ventes d'un objectif. Relu à chaque demande, sans redémarrage. | [`docs/catalogue-hkids.xlsx`](docs/catalogue-hkids.xlsx) |
| `data/plans-director.json` | Les plans d'action du Director, créés et mis à jour automatiquement. | — |
| `data/caisse.json` | Le journal de caisse tenu par le Directeur financier : chaque entrée ou sortie annoncée au Director, d'où viennent le bilan du jour et celui du mois. Un mouvement annulé reste écrit avec son motif. Avec une base (`DATABASE_URL`), il est dans la table `cockpit_books` (ligne `caisse`), recopié une fois depuis ce fichier, qui reste en place. | — |
| `data/justificatifs/` | Les justificatifs des dépenses (photo du reçu, facture PDF), un fichier par pièce, reliés à leur mouvement de caisse. | — |
| `data/amelioration.json` | Les anomalies (étape d'atelier bloquée ou en retard, ou signalée) et les règles proposées par les agents pour qu'elles ne se répètent pas. Une règle ne s'applique qu'une fois validée. | — |
| `data/equipe.json` | Le responsable humain relié à chaque agent et le fil d'équipe (missions, caisse, atelier, documents, comptes rendus reçus par WhatsApp), que chaque agent relit avant de travailler. | — |
| `data/couts-ia.json` | Ce que l'IA a consommé, jour par jour et agent par agent : appels au modèle, jetons, coût estimé. | — |
| `data/whatsapp.json` | Les messages reçus et envoyés par le numéro WhatsApp Business de H-KIDS, et la conversation du Director de chaque numéro de la direction. | — |

Chaque **dépense** passe par quatre états, dans l'ordre (cahier des charges,
section 6) :

1. **déclarée** : annoncée au Director (texte, vocal) ou saisie au cockpit ;
2. **justifiée** : la photo du reçu ou la facture est jointe. Envoyée avec le
   message (« j'ai payé 2 500 DH de MDF, voici le reçu »), Finance la joint
   seule ; sinon l'agent la demande, et elle se joint aussi depuis la vue Caisse ;
3. **approuvée** : par une personne de la direction, dans la vue Caisse, et
   seulement si la dépense atteint le **seuil d'alerte** (2 000 DH par défaut,
   `HKIDS_EXPENSE_ALERT_DH` dans `.env`) ;
4. **rapprochée** : retrouvée sur le relevé de banque ou dans le comptage de la
   caisse. Une dépense rapprochée ne s'annule plus.

Aucun agent ne peut approuver ni rapprocher : ce sont des décisions humaines,
réservées aux comptes qui ont le droit de décider. Le panneau « Dépenses à
régulariser » de la vue Caisse liste ce qui manque, et le Director le rappelle
dans ses points de situation.

Toutes les 30 minutes, le serveur repère les nouvelles anomalies d'atelier et
demande à l'agent concerné d'en chercher la cause (appel à OpenAI). Pour couper
cette analyse automatique : `HKIDS_AUTO_ANALYSIS=off` dans `.env` ; les anomalies
restent alors listées et s'analysent à la demande depuis l'onglet Amélioration.

### Alertes commerciales

En plus des devis à relancer, le cockpit relève sur les documents émis les
alertes commerciales du cahier des charges (V2, section 5). Elles deviennent
des anomalies de l'onglet Amélioration (« Alerte commerciale »), avec un
responsable, une gravité, une tâche possible et leur place dans les
indicateurs du pilote. Celles qui ne sont plus vraies sont levées toutes seules.

| Alerte | Quand | Gravité | Règle à fixer |
| --- | --- | --- | --- |
| Devis expiré | Devis ni commandé ni perdu au-delà de sa validité | moyenne | Validité d'un devis (jours) |
| Remise hors plafond | Devis ou BC dont la remise (lignes et remise globale) dépasse le plafond | haute | Remise maximale sans accord (%) |
| Marge prévue sous le seuil | Devis pas encore signé dont le prix laisse moins que la marge minimale, mesurée sur le coût de revient de chaque produit au catalogue (colonne facultative « Coût de revient HT (DH) »). Un devis dont une ligne n'a pas de coût au catalogue n'est pas mesuré | haute | Marge minimale d'une commande (%) |
| Marge sous le seuil | BC terminé dont la marge, mesurée sur ses dépenses, est sous le minimum (agent Finance) | haute | Marge minimale d'une commande (%) |
| Écart devis / commande | BC dont le montant TTC n'est pas celui de son devis | moyenne | — |
| Client en double | Un même client écrit de plusieurs façons (civilité, accents, ordre des mots) | faible | — |
| Écart commande / facture | BC livré et installé dont les factures, moins leurs avoirs, ne font pas son montant (agent Finance) | moyenne | — |
| Document en double | Deux devis, BC ou factures de même client et même montant à moins de 8 jours (une facture : agent Finance) | moyenne, haute pour une facture | — |
| Dossier incomplet | BC en cours depuis 3 jours sans devis d'origine, montant lisible, date de livraison promise ou chef de charge | moyenne | — |
| Commande non confirmée | BC sans acompte au journal de caisse (sur son numéro ou celui de son devis) au-delà du délai | haute | Confirmation d'une commande (jours) |

- Les quatre règles se fixent dans **Amélioration → Règles commerciales**, par la
  direction seule. Une règle laissée vide ne donne aucune alerte : rien n'est
  supposé à sa place. Elles sont gardées dans `data/relances.json`.
- Une alerte ouverte dit toujours les faits du jour : un dossier complété en
  partie, un montant facturé depuis, un délai qui court mettent son texte à
  jour.
- Une alerte « Marquer réglée » ne revient pas tant que les documents montrent
  le même fait (un nom écrit de deux façons ne s'efface pas).
- Le bilan commercial du Director et de l'agent Commercial les cite, avec les
  règles en vigueur. Une alerte de gravité haute est envoyée à la direction
  par WhatsApp, comme toute anomalie grave.

### Registre de stock

Le registre de stock (CDC V1 section 1, V2 section 9) suit les matières que
l'entreprise garde en stock : ce qui entre, ce qui sort pour chaque bon de
commande, et les inventaires. Il est gardé dans `data/stock.json` (dans la base,
table `cockpit_books`, ligne `stock`, dès que `DATABASE_URL` est réglé) et se tient
en parlant au Director, à l'agent Achats ou à l'agent Production :
« livraison de 20 panneaux MDF 18 mm à 300 DH HT », « 6 panneaux sortis pour
le BC 164 », « on a compté 14 panneaux ». L'onglet **Stock** du cockpit le
montre, en lecture.

| Mouvement | Effet sur le stock |
| --- | --- |
| Entrée | Ajoute la quantité livrée ; le prix HT, s'il est dit, entre dans le coût moyen pondéré. |
| Sortie | Retire la quantité, pour un BC (consommation par commande) ou hors commande (casse, perte). Refusée si elle dépasse le stock connu. |
| Inventaire | Note la quantité comptée ; le registre enregistre l'écart. |

- Le stock d'une matière est la somme de ses mouvements, jamais un chiffre
  tapé par-dessus. Une ligne notée par erreur est annulée, pas effacée.
- Le minimum, le fournisseur et son délai sont ceux que dit la direction.
  Une matière sans minimum ne donne jamais d'alerte.
- Une matière au niveau ou sous son minimum devient une alerte de
  l'onglet Amélioration (« Alerte de stock »), confiée à l'agent Achats, avec
  la date d'arrivée si le délai du fournisseur est connu. Plus rien en stock :
  rupture, de gravité haute, envoyée à la direction par WhatsApp. Marquée
  réglée (commande passée), elle ne revient pas avant que la livraison soit
  notée.
- Les outils : `registre_stock` et `mouvement_stock` pour Achats et Production,
  `matiere_stock` et `annuler_mouvement_stock` pour Achats et le Director.

### Budgets

Les budgets (CDC V2 section 6) sont ceux de la direction, comparés aux
dépenses du journal de caisse : rien n'est ressaisi. Ils sont gardés dans
`data/budgets.json` et se fixent dans **Caisse → Budgets → Fixer les budgets**
(direction seule) ou en le disant au Director : « budget transport 3 000 DH par
mois », « pas plus de 12 000 DH de dépenses sur le BC 164 », « garde toujours
20 000 DH en caisse ».

| Budget | Comparé à | Alerte |
| --- | --- | --- |
| Du mois, par catégorie de dépense | Les sorties de la catégorie dans le mois en cours | Budget dépassé (une par catégorie et par mois) |
| D'un bon de commande | Les sorties notées avec son numéro de BC | Budget du BC dépassé |
| Trésorerie minimale | La prévision de trésorerie des 15 prochains jours (encaissements attendus des commandes, dépenses au rythme des 30 derniers jours) | Trésorerie insuffisante ; sans minimum fixé, quand la prévision passe sous zéro |

- Un budget laissé vide n'existe pas et ne donne aucune alerte.
- Les alertes, de gravité haute, deviennent des anomalies de l'onglet
  Amélioration (« Alerte budgétaire ») confiées à l'agent Finance, et partent
  à la direction par WhatsApp. Marquée réglée, une alerte ne revient pas tant
  que la caisse montre le même fait.
- Le budget des salaires reste confidentiel : ses montants ne sont montrés
  qu'à la direction, et son alerte n'en cite aucun.
- Les outils : `budgets` (lecture) pour Finance et le Director, `fixer_budget`
  pour le Director, sur les mots de la direction.

### Capacité de l'atelier

Une date de livraison promise est-elle tenable avec ce que l'atelier a déjà à
faire (CDC V2 sections 5 et 9) ? La direction fixe, pour chaque étape du
parcours, combien de jours ouvrables elle prend pour une commande et combien
de commandes l'équipe y mène en même temps : **Commandes → Charge de l'atelier
→ Durée des étapes** (direction seule), ou au Director : « l'assemblage prend
3 jours, deux commandes à la fois ». Les durées sont gardées dans
`data/capacite-atelier.json`.

- Les commandes en cours sont planifiées l'une après l'autre, la date promise
  la plus proche d'abord, sur les jours ouvrables (lundi à samedi, jours
  fériés du registre RH exclus). Une étape en cours garde sa place pour ce
  qu'il lui reste ; une étape bloquée est comptée comme relancée aujourd'hui.
- Aucune durée n'est inventée : une étape sans durée laisse la fin « non
  estimable » et dit laquelle manque.
- Une date promise plus tôt que la fin estimée devient une anomalie de
  l'onglet Amélioration (« Alerte de planning »), confiée à Production et
  envoyée à la direction par WhatsApp ; elle est levée quand la promesse
  redevient tenable.
- Pour une nouvelle vente, Commercial et Production demandent à l'outil
  `capacite_atelier` (« peut-on livrer avant le 20/12 ? ») : fin estimée, date
  tenable ou non, et les commandes qu'elle ferait manquer. Le Director fixe les
  durées avec `fixer_capacite_atelier`. C'est une estimation, que l'atelier
  confirme avant de promettre.

### Où en est un devis

Le registre des documents et le bilan commercial disent où en est chaque devis
(CDC V2, section 10) :

| Statut | Quand |
| --- | --- |
| approuvé | Validé et généré par la direction. Avant, c'est un brouillon : un aperçu qui attend dans le cockpit ou sur WhatsApp. |
| envoyé | Envoyé par e-mail depuis le cockpit (noté seul), remis au client autrement (bouton « Remis au client » du registre, ou dit au Commercial : « j'ai envoyé le devis 170 sur WhatsApp »), ou déjà relancé. |
| accepté | Un bon de commande le cite. |
| refusé | Le client l'a refusé : noté perdu, avec le motif. |
| expiré | Toujours sans réponse au-delà de la validité fixée par la direction (Règles commerciales). Sans validité fixée, un devis n'expire pas. |

Un devis corrigé garde son numéro ; le registre dit sa version (« version 2 »),
comptée sur les versions précédentes gardées dans les archives.

### Clients et prospects (le fichier clients)

La vue **Clients** du cockpit (et la fiche dans le menu mobile) tient le fichier
clients de l'entreprise (CDC V1, CRM). Il est gardé dans la base PostgreSQL,
table `cockpit_books`, ligne `clients`, dès que `DATABASE_URL` est réglé ; sans
base, dans `data/clients.json` :

- **Passage à la base** : au premier démarrage avec une base, le cockpit y
  copie une seule fois `data/clients.json` et le dit dans son journal, avec le
  nombre de fiches. Le fichier reste en place, intact, ce qui permet de revenir
  à la version précédente ; ensuite, toutes les modifications vont dans la
  base seulement. Ainsi, les fiches sont dans la sauvegarde nocturne de la base
  et dans son test de restauration mensuel.
- **L'export** des données de l'entreprise prend les fiches dans la base,
  jamais dans l'ancien fichier.

- **Une fiche par personne**, numérotée `C-001`, `C-002`… : nom, téléphone,
  e-mail, ville, adresse, ICE, source (Instagram, WhatsApp, boutique…),
  vendeur qui la suit, statut (prospect, client, inactif) et un historique de
  ce qui a été dit ou changé. Un même téléphone ou e-mail ne fait jamais deux
  fiches.
- **La vue 360** : les devis émis au nom du client (avec où ils en sont), ses
  bons de commande et ses factures, le commandé et le facturé (avoirs
  déduits). Un prospect devient client d'office à son premier bon de commande.
  Les documents sont rattachés par le nom du client, comme ses dossiers dans
  l'Administratif.
- **Les fiches s'ouvrent seules** : un nouveau numéro qui écrit sur WhatsApp, ou
  un prospect des réseaux sociaux passé au Commercial, ouvre sa fiche, et le fil
  de l'équipe le dit.
- **Les agents** : le Commercial et le Director cherchent, ouvrent, complètent
  et annotent les fiches (outils `clients` et `fiche_client`) ; la Finance et le
  SAV les lisent. Ils n'inventent jamais un téléphone, un e-mail ou un ICE.
- **Retirer une fiche** (erreur, ou demande de la personne au titre de la loi
  09-08) : dans le cockpit, c'est un geste de la direction, inscrit au journal
  d'audit (`client_removed`) ; le Commercial le fait aussi quand la direction
  le lui dit. Téléphone, e-mail, adresse, ICE, note et historique sont effacés ;
  la fiche ne garde que son numéro, le nom et la raison du retrait.

Les routes : `GET /api/clients?q=`, `GET /api/clients/:reference`,
`POST /api/clients`, `PATCH /api/clients/:reference`,
`POST /api/clients/:reference/notes`, `DELETE /api/clients/:reference`.

### Bilan commercial

Le rapport commercial complet (CDC V2 section 5, « Bilans interactifs ») est
dans **Devis → Bilan commercial**, pour la période choisie, et le Director ou
le Commercial le donne avec l'outil `analyse_commerciale`.

- Les totaux : prospects (fiches des réseaux), devis émis, taux de
  transformation, CA commandé (bons de commande), CA facturé (factures, avoirs
  déduits) et CA encaissé (acomptes, soldes et ventes au comptant de la caisse),
  trois chiffres séparés, comparés à la période précédente de même durée.
- L'analyse par produit (l'objet du devis), canal, client, vendeur et campagne ;
  chaque ligne s'ouvre sur ses documents.
- Le canal, le vendeur et la campagne d'une vente sont ceux qu'on dit au
  Director ou au Commercial (« le devis 170 vient d'Instagram, campagne de la
  rentrée, vendu par Nadia » : outil `qualifier_devis`), gardés dans
  `data/relances.json`. Jamais devinés : sans eux, la vente est comptée « non
  renseigné ». Une facture ou un encaissement qui ne se rattache à aucun devis
  du cockpit est compté « non rattaché ».
- L'objectif de CA commandé du mois est fixé par la direction, dans le panneau
  ou au Director (`objectif_commercial`), et comparé aux ventes signées.

### Rapports de la direction

Les rapports programmés (CDC V2 sections 5 et 6) sont composés des livres du
cockpit seulement : documents émis, relances, journal de caisse, carnet
d'atelier, charge de l'atelier, Amélioration et stock. Un chiffre que les
livres n'ont pas est dit manquant, jamais deviné.

| Rapport | Envoyé | Couvre |
| --- | --- | --- |
| Du jour | Chaque matin ouvrable, à partir de 8 h | La veille ouvrable (le lundi : samedi et dimanche) |
| De la semaine | Le premier jour ouvrable de la semaine | Lundi à dimanche précédents |
| Du mois | Le premier jour ouvrable du mois | Le mois précédent |

- Chaque rapport donne les ventes (devis émis, CA commandé, CA facturé moins
  les avoirs, CA encaissé d'après les acomptes, soldes et ventes au comptant de
  la caisse, taux de transformation, devis à relancer), la caisse (entrées,
  sorties, solde), l'atelier (commandes en cours,
  livrées, en retard, bloquées, dates promises intenables) et ce qui reste à
  traiter (anomalies, tâches en retard, stock, budgets, justificatifs manquants). Un salaire est compté
  dans les totaux, jamais nommé.
- Il est gardé dans `data/rapports.json` et visible dans **Briefing → Rapports
  de la direction** (direction seule), et envoyé à la direction sur WhatsApp
  quand le numéro est connecté ; jamais deux fois pour la même période.
- La direction active ou arrête chaque rapport, et peut en voir un tout de
  suite sans l'envoyer (« Voir maintenant »), ou le demander au Director
  (outil `rapport_periodique`).

### Indicateurs du pilote

En tête de l'onglet Amélioration, le panneau « Indicateurs du pilote » donne
les sept chiffres que l'annexe V2 du cahier des charges demande de suivre
pendant 30 à 60 jours. Ils sont comptés sur la période choisie, à partir des
carnets du cockpit ; un tiret veut dire qu'il n'y a rien à compter.

| Indicateur | Ce qui est compté |
| --- | --- |
| Commandes en retard | Commandes suivies sur la période (en cours, ou finies dedans) dont une étape a fini après sa date prévue ou la dépasse. |
| Délai moyen de résolution | De la détection d'une anomalie à sa levée (clôture confirmée, ou carnet d'atelier revenu à la normale). |
| Anomalies détectées | Par type et gravité, hors fausses alertes. |
| Procédures approuvées | Règles proposées sur la période : validées sur validées + refusées. Une règle retirée plus tard avait été validée. |
| Incidents récurrents | Anomalies revenues alors que la règle qui devait l'empêcher était en vigueur. |
| Temps administratif économisé | Missions confiées aux agents × minutes gagnées par mission (`HKIDS_PILOT_MINUTES_PER_MISSION`, une hypothèse de la direction). Sans elle, seul le nombre de missions est donné. |
| Fausses alertes | Anomalies que la direction a marquées « Fausse alerte », sur toutes celles détectées. |

- La période par défaut va de `HKIDS_PILOT_START` (AAAA-MM-JJ, le premier jour
  du pilote) à aujourd'hui, ou couvre les 30 derniers jours sans ce réglage.
- « Fausse alerte » (direction seule, avec une raison) sort l'anomalie de la
  liste et ferme sa tâche. Tant que le carnet d'atelier montre le même fait,
  elle ne revient pas ; si le fait disparaît puis revient, c'est une nouvelle
  anomalie.
- Le nombre de missions est gardé jour par jour dans `data/equipe.json`, au-delà
  des dernières lignes du fil de l'équipe.

### WhatsApp Business

Le cockpit se branche sur l'**API officielle WhatsApp Business** (Cloud API de
Meta), comme le demande la phase 1 du cahier des charges. Ce que fait chaque
message écrit au numéro de H-KIDS dépend de qui l'écrit :

| Qui écrit | Ce qui se passe |
| --- | --- |
| La direction (`WHATSAPP_OWNER_NUMBERS`) | Le message va au **Director**, comme s'il était tapé dans le cockpit, et sa réponse part sur WhatsApp **avec ses fichiers** : un document retrouvé au registre (trois au plus), un PDF ou un fichier Excel qu'il a fait. Un document préparé (devis, bon de commande, facture…) arrive en **aperçu PDF** barré « APERÇU — NON VALIDÉ » ; la direction répond **« valide » suivi du code à 6 chiffres de son application d'authentification** (« valide 123456 », ou « valide 172 123456 ») pour le générer et reçoit le PDF définitif, **« annule »** pour l'abandonner. Le numéro seul ne suffit jamais : il doit être relié à un compte de la direction qui a activé la double authentification (voir l'étape 2 ci-dessous), un code ne sert qu'une fois, un code de secours n'est pas accepté sur WhatsApp, et cinq codes faux bloquent la validation par WhatsApp pendant 15 minutes. Un message préparé pour un client dont le numéro est connu part quand elle répond **« envoie »**. Rien n'est généré ni envoyé sans ce mot ; ce qui attend est gardé 48 heures. Les décisions sensibles (dépense à approuver, fichier CNC, règle, clôture) restent dans le cockpit. |
| Un responsable relié à un agent (vue Équipe) | C'est un **compte rendu** : il entre dans le fil d'équipe, que lisent le Director et l'agent concerné, et un accusé de réception part. Ce n'est jamais un ordre. |
| Toute autre personne (client, fournisseur) | Le message attend dans la vue **WhatsApp** du cockpit. Personne ne répond automatiquement : une personne répond depuis le cockpit. |

**Qui écrit, et ce qu'il peut.** Sur WhatsApp, le Director travaille dans les
droits du compte relié au numéro, comme dans le cockpit : un numéro relié au
compte d'un commercial ne lit ni la caisse ni les salaires, et un numéro relié
à un compte désactivé n'obtient plus rien. Un numéro de la direction relié à
aucun compte garde l'accès de la direction, mais ne peut donner aucun code.

**Les actions qui engagent l'entreprise demandent le code.** Annuler un
mouvement de caisse, fixer un budget, décider d'un congé, enregistrer ou
corriger un contrat de salarié ou le carnet RH, enregistrer ou résilier un
contrat de l'entreprise, créer une automatisation : sur WhatsApp, aucune ne
s'exécute sur le numéro seul, que le Director la fasse lui-même ou la confie à
un agent. Le Director répond que rien n'a été fait, et la personne renvoie sa
demande **terminée par « code » et le code à 6 chiffres** de son application
(« Garde toujours 20 000 DH en caisse. Code 123456 »). Le code est vérifié
avant que le message soit lu, ne sert qu'une fois, n'est ni gardé dans la boîte
ni donné au modèle, et cinq codes faux bloquent le numéro 15 minutes. Dans le
cockpit, où la personne s'est connectée, rien ne change. La liste est
`SECOND_FACTOR_TOOLS` (`src/agent/director-agent.js`).

Les messages préparés par les agents gardent leur validation humaine : le bouton
« Envoyer depuis le numéro H-KIDS » du cockpit, ou le mot « envoie » de la
direction sur WhatsApp, les envoie tels que relus. WhatsApp n'autorise
un message libre que dans les **24 heures** qui suivent le dernier message de la
personne ; au-delà, Meta exige un modèle approuvé. Avec un modèle réglé
(`WHATSAPP_TEMPLATE_NAME`), le cockpit envoie ce modèle à la place, qui invite
la personne à répondre, et garde le message « en attente » ; dès qu'elle
répond, la fenêtre est rouverte et le message part, une seule fois. Sans
modèle, le cockpit dit que la fenêtre est fermée et le bouton « Ouvrir dans
WhatsApp » reste disponible.

Mise en route, une fois :

1. Sur [developers.facebook.com](https://developers.facebook.com), créer une
   application de type *Business* et y ajouter le produit **WhatsApp**. Relier le
   numéro dédié à H-KIDS (un numéro qui n'est pas déjà utilisé dans l'application
   WhatsApp).
2. Dans `.env`, remplir `WHATSAPP_PHONE_NUMBER_ID` (identifiant du numéro),
   `WHATSAPP_BUSINESS_ACCOUNT_ID` (identifiant du compte WhatsApp Business, que
   le cockpit relie seul à l'application à chaque démarrage),
   `WHATSAPP_ACCESS_TOKEN` (jeton permanent d'un utilisateur système),
   `WHATSAPP_APP_SECRET` (Paramètres de l'application → Général),
   `WHATSAPP_VERIFY_TOKEN` (une longue chaîne au choix) et
   `WHATSAPP_OWNER_NUMBERS` : les numéros de la direction, chacun relié à
   l'identifiant de son compte du cockpit (`"0661000001=hiba, 0661000002=hicham"`).
   Un numéro sans compte parle au Director, mais ne valide aucun document et
   ne fait aucune action qui demande le code.
3. Le serveur doit être joignable en **HTTPS** depuis internet (voir `deploy/`).
   Dans Meta → WhatsApp → Configuration, donner comme URL de rappel (*Callback
   URL*) `https://<votre-domaine>/webhooks/whatsapp` (la vue WhatsApp du cockpit
   l'affiche), le même `WHATSAPP_VERIFY_TOKEN`, puis s'abonner au champ
   **messages**. Passer enfin l'application en mode **Live** : en
   développement, Meta ne transmet que ses propres messages de test.
4. Dans le Gestionnaire WhatsApp → **Modèles de message** → **Créer** : catégorie
   **Utilitaire**, langue **Français**, nom `hkids_message_en_attente`, texte :
   « Bonjour {{1}}, H-KIDS a un message pour vous concernant {{2}}. Répondez à
   ce message pour le recevoir. » (exemples demandés par Meta : « Mme Alami »,
   « votre devis »). Une fois approuvé, mettre son nom dans
   `WHATSAPP_TEMPLATE_NAME`. Le cockpit remplit {{1}} avec le nom de la personne
   et {{2}} avec le sujet : votre devis, votre règlement, votre commande, une
   tâche…

Chaque appel de Meta est vérifié avec la signature faite à partir de
`WHATSAPP_APP_SECRET` ; un appel non signé est refusé.

Ce que le Director lit en plus du texte, quand c'est la direction qui écrit :

- les **messages vocaux**, transcrits par OpenAI (même clé `OPENAI_API_KEY`,
  modèle `OPENAI_TRANSCRIBE_MODEL`, `gpt-transcribe` par défaut). Sa réponse
  commence par « J'ai entendu : « … » », pour qu'un mot mal compris se voie tout
  de suite. Les vocaux de l'équipe sont transcrits dans leur compte rendu ;
- les **photos** JPEG ou PNG (3 Mo au plus) et les **documents** PDF, Word, Excel,
  texte ou CSV (5 Mo au plus), comme s'ils étaient joints dans le cockpit.

Les vidéos et autocollants ne sont pas lus. Les vocaux d'un client ne sont pas
transcrits : ils attendent dans la vue WhatsApp, comme ses autres messages.

Les dossiers réels (clients, devis, commandes, paiements, achats) se chargent dans
la base avec le classeur [`docs/modele-donnees-hkids.xlsx`](docs/modele-donnees-hkids.xlsx) :
voir [Importer les données réelles H-KIDS](#importer-les-données-réelles-h-kids).
Tant qu'ils ne sont pas importés, les agents travaillent sur des **données de
démonstration** et le disent.

### Instagram et Facebook

La Page Facebook H-KIDS et le compte Instagram professionnel qui lui est relié
passent par l'API officielle de Meta (Graph API). Le parcours du cahier des
charges : message Instagram → Community Manager → fiche prospect → Commercial →
devis.

- Les **messages privés** et les **commentaires** reçus arrivent par le webhook
  `/webhooks/meta`, sans doublon, dans `data/reseaux.json`.
- Le **Community Manager** les lit (`boite_reseaux`) et prépare la réponse
  (`preparer_reponse_reseaux`). Il crée la **fiche prospect** P-001, P-002…
  (`fiche_prospect`) d'une personne qui demande un prix ou un devis, puis la
  transmet au **Commercial** (`transmettre_prospect`).
- Le **Marketing** et le CM préparent les **publications** pour un jour et une
  heure du Maroc (`preparer_publication`). Instagram exige une photo à une
  adresse publique https (JPEG). Ils lisent les chiffres réels :
  `statistiques_reseaux` donne les abonnés, likes et commentaires.
- **Rien ne part sans la direction.** Chaque réponse et chaque publication
  arrive dans « À valider ». « Approuver » envoie la réponse. Une publication
  approuvée part à son heure : le serveur vérifie chaque minute.

Meta n'autorise une réponse en message privé que dans les **24 heures** qui
suivent le dernier message de la personne. Au-delà, le cockpit marque la réponse
« non envoyée » avec la raison.

Mise en route, une fois (le pas à pas complet, avec les essais : [docs/whatsapp/GUIDE-BRANCHEMENT-RESEAUX.md](docs/whatsapp/GUIDE-BRANCHEMENT-RESEAUX.md)) :

1. Relier le compte Instagram professionnel à la Page Facebook H-KIDS (dans les
   paramètres du compte Instagram ou de la Page).
2. Sur [developers.facebook.com](https://developers.facebook.com), dans
   l'application de l'entreprise, ajouter les produits **Instagram** (API avec
   connexion Facebook) et **Messenger**. Demander les autorisations :
   - `pages_show_list`, `pages_manage_metadata`, `pages_messaging` ;
   - `pages_read_engagement`, `pages_read_user_engagement` ;
   - `pages_manage_posts`, `pages_manage_engagement` ;
   - `instagram_basic`, `instagram_manage_messages`, `instagram_manage_comments`,
     `instagram_content_publish`.

   Hors mode développement, Meta les accorde après examen de l'application
   (*App Review*).
3. Dans `.env`, remplir :
   - `META_PAGE_ID` ;
   - `META_PAGE_ACCESS_TOKEN` : un jeton de Page longue durée, d'un utilisateur
     système du portefeuille ;
   - `META_INSTAGRAM_ID` : l'identifiant du compte Instagram professionnel ;
   - `META_APP_SECRET` ;
   - `META_VERIFY_TOKEN` : une longue chaîne au choix.
4. Dans Webhooks, déclarer l'URL de rappel `https://<votre-domaine>/webhooks/meta`
   avec le même `META_VERIFY_TOKEN`. Abonner l'objet **Page** aux champs
   `messages` et `feed`, et l'objet **Instagram** aux champs `messages` et
   `comments`. Le cockpit abonne lui-même la Page à l'application à chaque
   démarrage (sans cela, Meta n'envoie rien) et dit un échec sur le fil de
   l'équipe.

Sans ces clés, tout fonctionne dans le cockpit (boîte, prospects, publications à
valider), mais rien n'est envoyé.

### Régler les agents sans programmer

Dans **Équipe IA**, chaque agent a son bloc « Réglages de l'agent ». La
direction seule peut le modifier (rôle `leader`). Il contient :

- **Consignes de la direction** : un texte que l'agent lit avant chaque
  mission, par exemple « toujours proposer la livraison et le montage ». Elles
  ne lèvent jamais une règle de sécurité ou de validation.
- **Ton des réponses** : par défaut, formel, chaleureux, concis ou
  pédagogique. L'agent le lit avant chaque mission.
- **Outils** : chaque outil est **autorisé**, en **validation requise** ou
  **interdit**, dès la prochaine mission. Deux outils restent toujours actifs :
  `documents_reference` et `memoriser`.
  - Un outil interdit est retiré à l'agent.
  - Un outil en validation requise ne s'exécute pas quand l'agent l'appelle.
    L'action est gardée avec ce qu'elle ferait, et l'agent dit qu'elle attend
    votre accord. Elle apparaît en haut d'**Équipe IA** (« Actions à valider »).
    Validée, elle s'exécute aussitôt sur les livres tels qu'ils sont ; refusée,
    jamais.
  - Seuls les outils qui écrivent dans les livres du cockpit (caisse, stock,
    RH, registre administratif, budgets…) peuvent passer en validation. Les
    documents, les messages et les publications ont déjà leur propre
    validation.
- **Documents de référence** : catalogue, grille tarifaire, procédure, fiche
  technique, en PDF, Word (.docx), Excel (.xlsx), texte ou CSV, 8 Mo au plus.
  - Le texte est lu une fois, à l'import. Un PDF est lu par l'IA
    (`OPENAI_API_KEY`). « Voir ce que l'agent lit » montre ce qui a été retenu.
  - L'agent y cherche avec `documents_reference`. Il cite la source (titre et
    version). La recherche lit des mots entiers (« lit » ne trouve pas
    « politique »), au singulier comme au pluriel. Elle connaît les synonymes
    du métier (armoire, placard, dressing ; prix, tarif ; pose, montage). Un
    mot rare pèse plus qu'un mot présent partout. Les mots de la question côte
    à côte (« lit cabane ») font passer le bon passage devant.
  - Elle cherche aussi **par le sens** (recherche vectorielle, §11 du CDC) :
    « un meuble pour faire dormir deux enfants l'un au-dessus de l'autre »
    trouve le « lit superposé » sans un mot en commun. Chaque passage reçoit
    une fois son empreinte (`OPENAI_EMBEDDING_MODEL`, `text-embedding-3-small`
    par défaut, même clé), gardée à côté du document. Les deux classements sont
    fusionnés : ce que les deux trouvent passe devant. Sans clé, ou si OpenAI
    ne répond pas, la recherche par mots répond seule. Son coût figure dans
    les coûts IA sous « recherche_documents ». `HKIDS_SEMANTIC_SEARCH=off` la
    coupe.
  - Importer un document sous le même titre crée la **version suivante** et
    rend l'ancienne **périmée**. Un document périmé ne sert plus que
    d'historique.
  - Si deux documents en vigueur se contredisent, l'agent ne choisit pas : il
    pose la question à la direction.
- **Mémoire de travail** : les notes que l'agent garde d'une mission à l'autre
  (`memoriser`, 40 au plus par agent). La direction peut en effacer une.
- **Indicateurs sur 30 jours**, en tête du bloc :
  - les missions reçues et les actions notées au fil ;
  - les anomalies qui lui sont confiées, ouvertes et levées ;
  - les actions qui attendent votre validation ;
  - les tests de réponses réussis.
- **Tests de réponses** : une question type, les mots que la réponse doit
  contenir et ceux qu'elle ne doit pas contenir (20 tests au plus par agent).
  - « Lancer » interroge l'agent en **mode test** : il lit ses données, mais
    rien de ce qu'il voudrait enregistrer ne l'est.
  - La réponse est comparée sans tenir compte des accents ni des majuscules.
    Le résultat garde la réponse obtenue et les mots manquants ou trouvés.
  - Chaque lancement est un vrai appel à l'IA, compté dans son coût.

Les réglages sont gardés dans `data/agents.json`, et le texte des documents
dans `data/agents-documents/`.

### La bibliothèque d'agents (une équipe par métier)

Une entreprise cliente reçoit l'équipe de son métier, choisie à la création
(`tenant.sh create … --modele=…`, gardée dans `HKIDS_TEAM_TEMPLATE`). Les
modèles sont dans `src/agent/team-templates.js` :

| Modèle | Pour | Agents essentiels (Starter) |
| --- | --- | --- |
| `fabricant` | atelier, fabrication sur commande (H-KIDS) | Commercial, Finance, Production, Administration |
| `commerce` | boutique, vente en ligne | Commercial, Finance, Achats, Administration |
| `restaurant` | restaurant, traiteur | Finance, Achats, RH, Marketing |
| `services` | prestations, interventions | Commercial, Finance, RH, Administration |
| `agence` | communication, immobilier, voyage… | Commercial, Finance, Marketing, Administration |

- L'offre ouvre : **Starter** les agents essentiels du modèle (4 au plus),
  **Business** toute l'équipe du modèle, **Enterprise** toute la bibliothèque.
  H-KIDS, le pilote, garde toute son équipe.
- Dans **Équipe IA**, la direction active ou retire un agent dans cette
  limite. Un agent hors équipe reste visible, grisé, avec l'offre qui l'ouvre.
  Les dessinateurs travaillent sous Production et le Community Manager sous
  Marketing : on ne peut pas activer l'un sans l'autre.
- Le Director ne délègue qu'à l'équipe active ; une mission confiée à un agent
  hors équipe est refusée sans appeler l'IA. Hors `fabricant`, le Director et
  chaque agent savent le métier de l'entreprise (pas d'atelier ni de CNC).
- Un modèle inconnu dans `HKIDS_TEAM_TEMPLATE` empêche le cockpit de démarrer,
  avec la liste des modèles.

### Automatisations « quand … alors … »

En bas de **Équipe IA**, le panneau **Automatisations** permet à la direction
d'écrire ses propres règles sans programmer. La direction seule les crée, les
met en pause ou les supprime (rôle `leader`) ; l'équipe les lit. On peut aussi
les dire au Director, dans le cockpit ou sur WhatsApp : « quand un devis est
accepté, préviens la production ». Il utilise alors `creer_automatisation`.

Une règle se compose de trois parties :

- **Un événement.**
  - Documents émis : devis, bon de commande (« devis accepté »), facture, bon
    de livraison, avoir, reçu de paiement.
  - Caisse : encaissement ou dépense. Les dépenses confidentielles ne
    déclenchent rien.
  - Atelier : étape terminée, étape bloquée ou étape en retard.
  - Bon de livraison signé par le client.
  - Prospect transmis par le Community Manager.
- **Des filtres facultatifs** : un montant minimum, une étape d'atelier, ou un
  mot contenu dans l'événement.
- **Une à cinq actions**, chacune immédiate ou décalée de quelques jours.
  - Prévenir un agent, dans le fil de l'équipe.
  - Confier une mission à un agent. Il ne génère rien de définitif et n'écrit à
    aucun client.
  - Écrire à la direction sur WhatsApp.
  - Donner une tâche à la personne reliée à un agent, sur WhatsApp, avec une
    échéance.

Les textes peuvent citer l'événement entre accolades : `{numero}`, `{client}`,
`{montant}`, `{commande}`, `{etape}`… Le bouton « Partir de l'exemple » remplit
l'exemple du cahier des charges : devis accepté, puis production prévenue,
mission aux achats et rappel de paiement à 30 jours.

Fonctionnement :

- Les actions décalées attendent leur jour. Le serveur les vérifie toutes les
  5 minutes.
- Une règle mise en pause ou supprimée annule ses actions en attente.
- Une règle s'arrête d'elle-même après 20 déclenchements dans la même journée.
- Chaque exécution, réussie ou non, est listée dans « Dernières exécutions ».
- Tout est gardé dans `data/automatisations.json`.

### Analyse : rentabilité et prévision de trésorerie

Le Director et l'agent Finance répondent à « quels produits sont les plus
rentables ? » et « quelle trésorerie dans 15 jours ? » à partir du cockpit,
jamais d'une estimation.

- **`rentabilite`** (période, 3 derniers mois par défaut) :
  - Marge de chaque bon de commande : vente HT (TTC / 1,2) moins les dépenses
    de caisse rattachées au BC ou à son devis.
  - Puis la marge par produit (objet du BC), et les charges non rattachées
    (loyer, salaires…).
  - Un BC sans dépense rattachée est listé à part : sa marge n'est pas
    mesurable. Pour la mesurer, noter le numéro du BC sur chaque achat.
- **`prevision_tresorerie`** (1 à 90 jours, 15 par défaut) :
  - Part du solde de caisse du jour.
  - Ajoute les encaissements attendus selon l'échéancier standard : acompte
    non reçu, part due à la livraison prévue au carnet d'atelier, solde des
    commandes installées.
  - Retire les dépenses au rythme des 30 derniers jours.
  - Donne le solde prévu, le point bas et le premier jour négatif.

Rien n'est enregistré : ce sont des lectures.

### Équipe RH : congés, présences, variables de paie

La vue **Équipe RH** du cockpit montre :

- les salariés et leur solde de congés (Code du travail, art. 231 à 233) :
  - 1,5 jour ouvrable par mois de service, plus 1,5 jour par tranche de
    5 ans d'ancienneté, 30 jours au plus ;
  - rien n'est dû avant 6 mois de service ;
  - les jours ouvrables vont du lundi au samedi, jours fériés exclus ;
- les demandes de congé en attente ;
- les absences, retards et heures supplémentaires du mois ;
- les variables de paie du mois, à transmettre au comptable.

Ce sont des variables, pas une paie calculée.

Ce qu'on peut dire au Director ou à l'agent RH : « Karim absent hier,
malade », « Sara demande 5 jours à partir du 2 décembre », « variables de paie
de novembre ». La direction seule accepte ou refuse un congé : dans la vue, ou
au Director. L'agent RH ne décide d'aucun congé.

Le motif d'une absence n'est montré qu'à qui voit le confidentiel (loi 09-08).
Tout est gardé dans `data/rh.json`, ou, avec une base (`DATABASE_URL`), dans la table `cockpit_books` (ligne `rh`), recopié une fois depuis ce fichier, qui reste en place.

### Contrats, recrutement et formations

Le même carnet garde aussi, sur ce que la direction dit au Director ou à
l'agent RH :

- **les contrats** (outil `contrat_salarie`) : CDI, CDD, contrat d'insertion
  ANAPEC ou stage, avec leurs dates.
  - Un nouveau contrat remplace celui en cours (renouvellement, passage en CDI).
  - La période d'essai est celle que la direction donne. Sinon, c'est celle de
    l'art. 14 du Code du travail :
    - pour un CDI : 3 mois (cadre), 1 mois et demi (employé), 15 jours (ouvrier) ;
    - pour un CDD : 1 jour par semaine, 2 semaines au plus, sous 6 mois ;
      1 mois au-delà.
  - Seules les dates sont gardées, jamais le salaire : le contrat signé fait foi.
- **le recrutement** (outil `recrutement`) : postes ouverts, candidatures,
  entretiens, puis embauche.
  - Un candidat embauché rejoint l'équipe et son poste est pourvu.
  - Du candidat, on ne garde que le nom, le numéro WhatsApp, la provenance et
    une courte note (loi 09-08).
  - Ses données s'effacent sur demande, ou 12 mois après la clôture du poste.
- **les formations** (outil `formation`) : planifiées, réalisées ou annulées,
  avec leur date de fin de validité s'il y en a une.

Les contrats et les candidatures sont réservés à la direction. Les autres
voient les postes ouverts et les formations.

Les alertes RH remontent dans **Amélioration**, confiées à l'agent RH :

| Alerte | Quand | Gravité |
| --- | --- | --- |
| Fin de contrat | un CDD, un contrat ANAPEC ou un stage finit dans les 30 jours, ou est fini alors que le salarié est toujours là | haute à 7 jours ou moins, sinon moyenne |
| Fin de période d'essai | dans les 7 jours | moyenne |
| Formation à renouveler | sa validité finit dans les 30 jours, sans nouvelle session prévue | moyenne |
| Données de candidats | des candidatures de postes clos depuis plus de 12 mois | faible |

Une alerte disparaît d'elle-même quand le carnet ne la montre plus : un
contrat renouvelé, une session planifiée, des données effacées.

### Abonnements : facturer les entreprises clientes

Le cockpit qui vend les abonnements (celui de H-KIDS, sans `HKIDS_PLAN`) a une
vue **Abonnements**, visible de la direction seule :

- les entreprises clientes : nom légal, adresse du siège, offre, prix HT par
  mois (celui de l'offre par défaut) ;
- le revenu mensuel et annuel, l'encaissé, le retard ;
- chaque 1er du mois, une facture préparée par entreprise active. La direction
  voit le numéro et le montant, puis émet : c'est une facture H-KIDS ordinaire,
  dans sa série, qui cite « Référence abonnement : ABO-&lt;entreprise&gt; » au lieu
  d'un devis ou d'un BL, avec TVA 20 % et une échéance à 30 jours ;
- les impayés, avec une relance prête à copier à J+7 et J+15 après
  l'échéance, envoyée par la direction elle-même ;
- au-delà de 30 jours de retard, la suspension proposée avec sa commande :
  `sh scripts/tenant.sh suspend <entreprise>` met son cockpit en lecture seule,
  ses données restent consultables et exportables ; `resume` le réactive.

Rien n'est émis, envoyé ou suspendu seul. Le paiement est noté à réception du
virement (« Virement reçu »). Tout est gardé dans `data/abonnements.json`.

**Le lien avec le portail** (Lot 2, `src/platform/billing.js`,
`src/integrations/portal-billing.js`) : avec `PLATFORM_BILLING_KEY` (la même
clé dans le portail et dans ce cockpit, `deploy/.env`) et `PORTAL_URL`, les
entreprises du portail arrivent seules dans la vue, toutes les six heures ou
avec « Suivre le portail maintenant » (`POST /api/saas/sync`) :

- leur nom légal, leur e-mail, leur offre et son prix ; en essai, elles ne
  sont pas facturées ; actives ou en attente de paiement, elles le sont ;
  suspendues ou résiliées, non. Une entreprise ajoutée à la main n'est jamais
  touchée ;
- elles arrivent sans adresse de siège ni ICE : la vue les liste « à compléter
  avant facturation » (`POST /api/saas/clients/<entreprise>/details`), et leur
  facture du mois se prépare une fois complétées ; rien n'est inventé ;
- « Virement reçu » sur leur dernière facture impayée les remet **actives sur
  le portail** ; « Suspendre », proposé après 30 jours de retard, les
  **suspend sur le portail** (cockpit en lecture seule, données gardées), sans
  commande à lancer (`POST /api/saas/clients/<entreprise>/suspend`).

Côté portail, `GET /api/billing/companies` et
`POST /api/billing/companies/<entreprise>/status` (`active` ou
`suspended`) n'existent que pour cette clé ; chaque changement d'état est au
journal du portail (`billing_status_set`). L'émission des factures reste
confirmée par la direction, une à une.

**Le paiement par carte avec Stripe** (Lot 2, `src/integrations/stripe.js`) :
la facture reste celle de H-KIDS, dans sa série ; Stripe encaisse seulement.

- Dans la vue, chaque facture impayée a « Lien de paiement par carte »
  (`POST /api/saas/invoices/<entreprise>/<mois>/payment-link`) : une page de
  paiement Stripe Checkout au montant TTC exact, dont le lien est copié pour
  être envoyé au client ; la relance prête à copier le porte aussi.
- Payée, Stripe prévient `https://<cockpit>/webhooks/stripe` par un
  événement qu'il signe (`checkout.session.completed`) : la facture est
  marquée payée (« carte, Stripe pi_… »), une seule fois, et seulement au
  montant exact de la facture (sinon le fil de l'équipe le signale et elle
  reste impayée) ; une entreprise du portail redevient active, comme pour un
  virement. Un événement mal signé ou vieux de plus de cinq minutes est
  refusé.
- Réglages dans `deploy/.env`, à mettre par la direction elle-même :
  `STRIPE_SECRET_KEY` (`sk_test_…` pour essayer, `sk_live_…` pour de
  vrai), `STRIPE_WEBHOOK_SECRET` (`whsec_…`, donné par Stripe quand on
  déclare l'adresse `/webhooks/stripe`, événement
  `checkout.session.completed`) et `STRIPE_CURRENCY` (`mad` par défaut).
  Sans les deux premiers, il n'y a pas de paiement par carte et rien ne
  change.
- Stripe n'ouvre pas de compte à une société établie au Maroc : il faut une
  société dans un pays qu'il accepte, et vérifier que la devise choisie y
  est encaissable.

### Pack du comptable

Chaque mois, la direction télécharge pour le comptable un seul fichier ZIP :
**Caisse → Pack du comptable**, mois au choix (le mois précédent par défaut),
route `GET /api/accounting/pack?month=AAAA-MM`. Direction seule : le pack
contient les dépenses confidentielles et les absences de l'équipe.

| Fichier | Contenu |
| --- | --- |
| `ecritures.xlsx` | Les écritures proposées sur les comptes du CGNC (voir `export_comptable`) |
| `ecritures-sage.txt` | Les mêmes écritures, à importer dans Sage 100 (voir ci-dessous) |
| `IMPORT-SAGE.txt` | La marche à suivre pour l'import dans Sage |
| `ventes.xlsx` | Factures et avoirs du mois : HT, TVA facturée, TTC, avoirs déduits |
| `caisse-banque.xlsx` | Encaissements et dépenses, avec le nom de leur justificatif ou « manquant » |
| `variables-paie.xlsx` | Jours, absences, congés, retards et heures supplémentaires, sans montant (s'il y a des salariés) |
| `pieces/` | PDF des factures, avoirs et reçus de paiement du mois |
| `justificatifs/` | Reçus et factures fournisseurs joints aux dépenses |
| `LISEZ-MOI.txt` | Les totaux du mois et ce qui reste à compléter : facture sans contenu gardé, PDF absent, dépense sans justificatif (hors salaires) |

Rien n'est inventé : les comptes sont une proposition, la TVA est celle des
factures ; la TVA due et la TVA récupérable sur les achats se calculent par le
comptable sur les pièces. Le téléchargement est noté au journal d'audit.

**Le connecteur Sage** (Lot 2, `src/agent/sage-export.js`) : le bouton
« Fichier pour Sage » du même panneau (`GET /api/accounting/sage.txt?month=AAAA-MM`,
direction seule) donne les écritures du mois au « format paramétrable » de
Sage 100 Comptabilité, une ligne par ligne d'écriture, séparées par « ; » :
code journal, date JJMMAA, n° de pièce, compte général, compte tiers, libellé
(35 caractères), débit, crédit. Le fichier est en Windows-1252, fins de ligne
CRLF, montants à la virgule sans séparateur de milliers, comme Sage les lit.
La ligne du client porte son compte tiers (« C » suivi de son nom sans
accents, 17 caractères au plus). Une pièce dont le débit et le crédit
diffèrent (facture émise avant que son contenu soit gardé) n'est pas mise dans
le fichier, que Sage refuserait ; le pack la signale, à saisir à la main. Le
comptable décrit le format une fois dans Sage (Fichier > Format import/export
paramétrable), puis importe le fichier chaque mois (Fichier > Import/Export >
Import paramétrable) ; `IMPORT-SAGE.txt` le lui explique.

### Double authentification obligatoire pour la direction

En production, un compte de la direction (qui voit les données confidentielles)
n'ouvre rien tant que la double authentification n'est pas activée : à la
connexion, la fenêtre « Sécurité du compte » s'ouvre seule (QR code à scanner
avec Google ou Microsoft Authenticator, code à 6 chiffres, dix codes de
secours), et le cockpit se charge ensuite. Elle ne se désactive pas pour la
direction. Les autres comptes la choisissent eux-mêmes. Réglage :
`DIRECTION_TWO_FACTOR` (vide = obligatoire en production ; `required` ou `off`).

### Loi 09-08 : la mention sur les données personnelles

Chaque document client (devis, BC, BL, facture, avoir, reçu, en PDF et en
Word), la page de suivi du client, la feuille de signature du BL et la
**première** réponse privée Instagram / Facebook à une personne portent la
mention : qui traite ses données, pour quoi, et l'adresse où exercer ses droits
d'accès, de rectification et d'opposition. Une réponse publique sous un
commentaire ne la porte pas ; une réponse refusée par la direction ne compte pas.
Deux réglages du `.env` la complètent, et n'apparaissent qu'une fois remplis :
`CNDP_NUMBER` (le numéro du récépissé de la CNDP) et `DATA_HOSTING_COUNTRY`
(le pays où le serveur est hébergé).

### Données de l'entreprise : export et suppression

- **Export.** La direction télécharge toutes les données de son entreprise dans
  un fichier ZIP : fenêtre **Sécurité du compte** (bouclier en haut), section
  « Données de l'entreprise » (route `GET /api/company/export`).
  - Le ZIP contient les registres en JSON (`donnees/`), chaque document émis en
    PDF, Word et JSON (`documents/`), les copies classées (`classement/`) et le
    journal d'audit.
  - Il ne contient ni mot de passe, ni code de double authentification, ni clé
    de service ; un fichier `.env` ou `.key` laissé dans `data/` est écarté.
  - L'export marche aussi pendant une suspension, et il est noté au journal
    d'audit. Un autre compte que la direction est refusé.
- **Suppression.** Seul le fournisseur supprime une entreprise, avec
  `sh scripts/tenant.sh delete` et ses trois verrous : l'entreprise est
  arrêtée, un export de moins de 7 jours existe et lui a été remis, et
  l'identifiant est retapé. Voir `docs/DEPLOIEMENT-ORACLE.md`.

### Démarrage de l'entreprise (le questionnaire)

En tête de la vue **Entreprise**, le panneau « Démarrage de l'entreprise »
suit le parcours d'une nouvelle entreprise (cahier des charges plateforme,
sections 3 et 4), dans `data/demarrage.json` (`src/company/onboarding.js`).

- **Les étapes** : création (faite sur le portail), questionnaire de
  présentation, fiche et mentions des documents, identité visuelle, règles
  commerciales, agents IA, invitation des collaborateurs, aperçu d'un devis.
  Chacune dit si elle est faite. Les deux dernières se cochent à la main, les
  autres se lisent dans la fiche et le questionnaire.
- **Le questionnaire** : activité, organisation, langues, vente et documents,
  production ou prestation, agents souhaités, objectifs. Il ne reprend pas ce
  que la fiche demande déjà. Les questions de production suivent le secteur
  donné à la création (fabrication, services, négoce). Toute question peut
  être « non applicable », et chaque réponse est enregistrée tout de suite :
  la direction s'arrête et reprend quand elle veut. Rien n'est rempli à sa
  place.
- **Ce qui manque** est listé : les questions obligatoires sans réponse et ce
  que la fiche n'a pas encore.
- **Valider le démarrage** est possible une fois le questionnaire, la fiche et
  les règles commerciales faits ; les autres étapes peuvent suivre. Avant, un
  bandeau du briefing le rappelle à la direction. L'espace reste explorable
  pendant ce temps, et l'émission des documents attend une fiche complète.
  H-KIDS, qui tournait avant ce parcours, n'a pas de bandeau.
- **Les agents** reçoivent les réponses, dans les mots de l'entreprise, à la
  suite de leurs consignes. Rien n'est ajouté tant qu'aucune réponse n'est
  donnée.
- La direction seule répond et valide ; les autres rôles qui ouvrent les
  paramètres lisent. Chaque réponse et la validation sont au journal d'audit
  (`company_onboarding_answered`, `company_onboarding_completed`).

### Paramètres de l'entreprise (la fiche)

La vue **Entreprise** du cockpit (menu « Plus » sur téléphone) tient la fiche
de l'entreprise, dans `data/entreprise.json` (cahier des charges plateforme,
sections 3 à 6). La direction seule la modifie ; les autres la lisent.

- **Ce qu'elle contient** : raison sociale, nom commercial, activité,
  adresse (3 lignes), ville, téléphone, e-mail, site, identifiants (ICE à 15
  chiffres, IF, RC, patente, CNSS), ligne au-dessus des signatures, mention de
  pied de page, prénoms de la direction, couleur principale et secondaire,
  police et cachet.
- **Le logo** : PNG ou JPEG, 1 Mo au plus, 80 × 40 pixels au moins ; le vrai
  type est vérifié, pas le nom du fichier. Il est gardé à côté de la fiche
  (`data/entreprise-logo.png` ou `.jpg`) et imprimé à ses proportions.
- **La devise et la TVA** (partie « Règles de vente ») : la devise des
  documents (dirham, euro ou dollar américain) et les taux de TVA acceptés, le
  premier étant celui par défaut (par exemple « 20, 14, 10, 7, 0 »). Ils
  peuvent aussi venir de l'installation (`COMPANY_CURRENCY`,
  `COMPANY_VAT_RATES`, ou `--currency` et `--vat-rates` de
  `scripts/tenant.sh`). Sans eux, aucun document n'est émis : l'aperçu dit
  « devise » et « taux de TVA » parmi ce qui manque. Un document à un taux
  que la fiche n'accepte pas est refusé (`TVA_RATE_NOT_ALLOWED`) ; les
  montants s'impriment avec le symbole de la devise, et les sommes en lettres
  (reçus, avoirs) dans ses mots (« un million d'euros »). H-KIDS garde le
  dirham et 20 %. Les pages du cockpit, les réponses du serveur, le fil
  de l'équipe, les exports Excel et tout ce qui part aux agents (consignes,
  outils, réponses des outils) suivent la devise : « 1 200 DH » s'y lit
  « 1 200 € » ; ce que la personne écrit reste tel quel. Le franc CFA et
  le dinar tunisien attendent leur propre arrondi (0 et 3 décimales).
- **La numérotation des documents** (partie « Règles de vente ») : une ligne
  par type (devis, bon de commande, facture, bon de livraison, avoir, reçu),
  avec le format imprimé et, si l'entreprise reprend une série, son premier
  numéro : « facture : FA-{annee}-{numero:4}, à partir de 120 ». `{numero}`
  est le numéro de la série, `{numero:4}` le même sur quatre chiffres,
  `{annee}` l'année de la date du document. Dans le cockpit, un document
  garde le numéro simple de sa série (120) : c'est lui qui nomme ses fichiers,
  ses références et son dossier, et il ne change jamais. Le format ne règle
  que ce qui s'imprime sur le PDF et le Word (« FACTURE N° FA-2026-0120 »).
  « à partir de 120 » est le premier numéro d'une série qui n'a encore rien
  émis, et jamais un numéro en dessous. Une série n'est pas remise à 1 au
  changement d'année : elle continue. Un type dont la fiche ne dit rien
  imprime son numéro seul, comme avant (`src/documents/number-format.js`).
- **L'identité visuelle des documents** : une couleur secondaire, une police
  (sans empattement, Arial ou Liberation Sans ; avec empattement, Times New
  Roman ou Liberation Serif, installée dans l'image Docker) et un cachet,
  imprimés dans le cadre « Pour … » des devis, bons de commande, factures et
  bons de livraison. Le cachet vaut « Aucun » (signé à la main, le défaut),
  « Généré depuis la fiche » (un double cadre dans la couleur secondaire avec
  le nom, la ville, le téléphone et l'ICE) ou « Image importée ». Le panneau
  « Cachet et signature » importe l'image du cachet et celle de la signature
  (PNG ou JPEG, 1 Mo au plus, gardées à côté de la fiche :
  `data/entreprise-cachet.*`, `data/entreprise-signature.*`) : la signature
  à gauche du cadre, le cachet à droite. « Image importée » sans image
  importée n'imprime rien. Ce n'est pas une signature électronique certifiée.
  Routes : `GET|POST|DELETE /api/company/images/cachet` et `…/signature`
  (la direction importe et retire ; chaque changement est au journal d'audit
  et au fil de l'équipe). Le Word garde sa ligne de signature manuscrite.
- **Le modèle et la langue des documents** (partie « Documents » de la
  fiche) : trois modèles, « Classique » (les bandeaux de couleur de toujours,
  par défaut), « En-tête en bandeau » (le nom, l'adresse et les contacts en
  blanc sur un bandeau de la couleur principale, le logo sur une tuile
  blanche) et « Sobre » (noir et blanc : en-têtes de tableau entre deux
  filets, totaux encadrés). La langue : français, ou arabe. En arabe, le PDF
  est dessiné de droite à gauche : la page en miroir, les libellés traduits
  (titres, colonnes, totaux, conditions de règlement, échéances usuelles,
  moyens de paiement usuels, cadres de signature), les lettres liées
  (`src/documents/arabic-text.js`) ; ce que l'entreprise et ses clients ont
  écrit (noms, désignations, mentions de la fiche) reste tel quel, les montants
  et les dates se lisent de gauche à droite. Une police arabe est nécessaire :
  Arial sur Windows, DejaVu Sans dans l'image Docker (`fonts-dejavu-core`) ;
  sans elle, le document n'est pas émis et l'erreur le dit
  (`DOCUMENT_FONT_ARABIC_MISSING`). Le reçu et l'avoir en arabe écrivent la
  somme en lettres arabes (`amountInArabicWords`, « ألف ومائتا درهم »,
  « أربعة آلاف وخمسمائة درهم », le nom de la monnaie accordé au nombre : un,
  deux, de 3 à 10, de 11 à 99, au-delà ; en dirhams, euros ou dollars). La
  copie Word suit la langue du PDF : en arabe, mêmes libellés, paragraphes,
  textes et tableaux de droite à gauche (`w:bidi`, `w:rtl`, `w:bidiVisual`),
  police Arial pour l'arabe.
- **Le kit de marque** (panneau « Kit de marque » de la même vue,
  `data/kit-marque.json`, en base comme les autres carnets) : le ton, ce
  qu'il faut éviter, les mentions à porter, les hashtags de la marque (15 au
  plus), des couleurs en plus de celles de la fiche (6 au plus), les formats
  des visuels (Instagram carré ou portrait, Story / Reel, Facebook paysage) et
  les images autorisées (adresses publiques https de JPEG ou de PNG, 30 au
  plus). Le Marketing et le Community Manager le reçoivent avant chaque
  mission et le lisent avec l'outil `kit_marque` (logo, couleurs et police
  repris de la fiche). Avec « N'autoriser que ces images », une publication
  préparée avec une autre image est refusée avant d'arriver dans « À
  valider ». Tout reste soumis à l'accord de la direction. Routes :
  `GET|PUT /api/company/brand-kit` (la direction le modifie ; journal
  d'audit et fil de l'équipe).
- **Ce qui la suit** : les prochains devis, bons de commande, factures, bons
  de livraison, avoirs et reçus (PDF et Word), les notes PDF, les consignes des
  agents et les pages du cockpit. Ils la lisent à jour, sans redémarrer. Les
  documents déjà émis ne changent pas.
- **Les consignes des agents** sont écrites pour H-KIDS. Pour une autre
  entreprise, tout ce qui part au modèle (consignes, outils et chacun de leurs
  paramètres) prend son nom, ses dirigeants, son activité, sa ville et ses
  échéanciers. Les exemples tirés du métier de H-KIDS (lits, laque, MDF,
  chevets) y deviennent neutres (`brandText`,
  `src/company/company-profile.js`). Un test le vérifie pour une entreprise
  fictive en interrogeant le Director et chaque agent.
- **Aucune trace de H-KIDS** pour une autre entreprise : le test
  `test/atlas-no-pilot-trace.test.js` installe « Cabinet Atlas », émet une
  vente entière (devis, bon de commande, facture, bon de livraison) et
  cherche H-KIDS, ses dirigeants, sa ville et ses exemples dans les pages
  servies, les PDF et les Word (en-têtes, pieds de page et propriétés
  compris) et les noms des fichiers. L'objet « Vente de mobilier » n'est
  imposé qu'aux factures de H-KIDS.
- **Un champ vide** reprend la valeur de l'installation (`COMPANY_*`, celle de
  H-KIDS pour le pilote). Tant que la fiche n'a jamais été enregistrée, tout
  reste exactement comme avant. Seuls les champs modifiés sont enregistrés :
  une mention laissée telle quelle suit le nouveau nom.
- **La couleur** colore les bandeaux des documents. Une teinte trop claire pour
  le texte blanc est refusée.
- **Émission bloquée** : aucun document n'est émis tant que la fiche n'a pas de
  raison sociale, d'adresse, d'ICE et d'e-mail ou de téléphone, ni, pour une
  autre entreprise que H-KIDS, ses propres échéanciers de paiement (ceux de
  H-KIDS ne sont jamais ceux d'un nouveau client, et les formulaires
  proposent les échéanciers de l'entreprise, `GET /api/documents/payment-plans`). L'aperçu le
  dit (`companyMissing`) et l'émission est refusée
  (`COMPANY_PROFILE_INCOMPLETE`) ; rien n'est inventé à leur place.
- Le nom des fichiers de documents garde son étiquette d'origine (`HKIDS`
  pour le pilote) : un nouveau nom ne cache pas les documents déjà émis.
- Chaque modification est au journal d'audit (`company_profile_changed`).
- **Échéanciers de paiement** (« Règles de vente ») : un par ligne, le premier
  est le standard, chaque échéance avec ce qui la déclenche (à la commande,
  avant livraison, à la livraison, après installation), 100 % au total, 8 au
  plus. Ce sont ceux que les documents acceptent, que les bons de commande
  proposent et que les agents citent.
  - Ils s'appliquent **au prochain démarrage du cockpit** : la page le dit, et
    sur le serveur la direction peut le redémarrer tout de suite (« Appliquer
    maintenant », une dizaine de secondes, `POST /api/company/restart`).
  - Un échéancier que H-KIDS avait déjà garde son identifiant
    (`hkids-60-20-20-2026`…). Un échéancier retiré n'est plus proposé mais
    reste connu : les documents déjà émis qui le portent restent lisibles et
    corrigeables. Pour H-KIDS, le 50/50 des bons de commande en fait partie
    s'il n'est pas réécrit dans la liste.
- **Banque** : nom de la banque et RIB (24 chiffres), visibles et modifiables
  par la direction seule, jamais envoyés aux autres comptes. « Imprimer le RIB
  sur les factures » l'ajoute sous le moyen de paiement des factures (PDF et
  Word) : « Virement : Banque — RIB 011 780 … ».
- La validité des devis et la remise maximale restent dans **Règles
  commerciales** (vue Amélioration).

### Abonnements : année payée d'avance, renouvellement, carte gardée, baisse d'offre

Cahier des charges plateforme, section 11 et Lot 2 (« facturation mensuelle,
annuelle », « gestion automatique des renouvellements », « évolutions
d'offre »). Tout se passe dans l'écran Abonnements du cockpit qui vend la
plateforme, sauf la baisse d'offre, qui est au portail.

- **Facturation annuelle** : la direction passe une entreprise en annuel et
  donne le prix de l'année (sans prix donné : douze fois le prix mensuel, et
  l'historique le dit). Une seule facture couvre douze mois ; aucune autre
  n'est préparée pendant cette année, sauf pour ce qui s'y ajoute (pack IA,
  prorata d'une montée d'offre), facturé seul. Repasser en mensuel ne
  rembourse rien : les factures mensuelles reprennent après l'année payée.
- **Renouvellement** : le mois qui suit la fin de l'année, la facture des douze
  mois suivants se prépare seule. Un mois avant, l'écran liste l'entreprise
  avec le message à lui envoyer. Comme toute facture, elle reste à émettre par
  la direction.
- **Carte gardée** : un lien de paiement peut proposer au client de garder sa
  carte chez Stripe. Le cockpit ne garde que l'identifiant du client chez
  Stripe, jamais un numéro de carte. Sur une facture émise, la direction
  clique « Prélever la carte gardée » : rien n'est prélevé sans ce clic. La
  facture n'est marquée payée que si Stripe répond « succeeded » au montant
  exact ; une carte refusée ou à confirmer par son porteur la laisse impayée.
- **Baisse d'offre** : le portail dit, avant que la direction accepte, tout ce
  que la nouvelle offre demande d'ajuster (accès en trop, invitations en
  attente, modules qui se ferment, agents, budget IA, stockage). Rien n'est
  supprimé (`offerAdjustments`, `src/platform/provisioning.js`).

À savoir : le prix annuel est fixé à la main et ne suit pas un changement
d'offre fait au portail ; le revoir à ce moment-là. Rien de ceci n'a été
essayé avec le vrai Stripe.

### Prix HT ou TTC, langue du menu

Cahier des charges plateforme, section 4 (« prix HT ou TTC », « langue de
l'interface »). Deux réponses du questionnaire de démarrage qui n'avaient pas
d'effet en ont un.

- **Prix annoncés aux clients** : les consignes des agents disaient en dur
  qu'un prix donné sans précision est TTC, ce qui est l'usage du pilote. Une
  entreprise qui répond « Hors taxes » voit ses agents lire la règle inverse :
  un prix dit sans « HT » ni « TTC » est HT, et ils disent toujours lequel ils
  annoncent (`setPriceMode`, `src/company/company-profile.js`). Sans
  réponse, rien ne change : TTC. Les prix du catalogue restent TTC, comme le
  dit sa colonne. Les documents ne changent pas : ils affichent toujours le
  HT, la TVA et le TTC. C'est une consigne donnée au modèle, pas un calcul :
  l'aperçu avant validation reste le contrôle.
- **Langue de travail de l'équipe** : en arabe ou en anglais, le menu et le
  titre de chaque vue du cockpit passent dans cette langue
  (`src/frontend/interface-language.js`). Les écrans eux-mêmes restent en
  français, et la page garde son sens de lecture : traduire tout le cockpit
  est un chantier à part. La langue des documents se règle séparément, dans
  la fiche de l'entreprise.

### Données personnelles (loi 09-08) et journal des actions

Cahier des charges, section 14 ; cahier des charges plateforme, sections 10
et 12 (« Historique des actions et accès autorisés »).

- **Registre des traitements** (`src/agent/privacy-book.js`, vue
  **Entreprise**) : ce que ce cockpit fait des données des personnes —
  clients et prospects, WhatsApp, réseaux, e-mails, salariés, candidats,
  comptes — avec pour chacun la finalité, les données, les destinataires et
  la durée. Il est lu dans la configuration réelle : un canal non branché est
  marqué comme tel, OpenAI n'apparaît que si une IA est branchée, la durée
  des conversations est celle de la fiche. Ce qui manque est dit (numéro CNDP
  `CNDP_NUMBER`, pays d'hébergement `DATA_HOSTING_COUNTRY`, durée de
  conservation), jamais rempli. Il décrit l'outil, pas ce que l'entreprise
  traite ailleurs, et ne remplace ni un juriste ni les formalités CNDP.
- **Demandes des personnes** : accès, rectification, opposition, suppression.
  La direction inscrit chaque demande à son arrivée (qui, comment, quoi) et la
  clôt en disant ce qui a été fait, ou pourquoi elle est refusée. Le cockpit
  montre depuis combien de jours une demande attend ; il n'affirme aucun
  délai légal. Rien n'est exécuté tout seul.
- **Droit d'accès** : « Extraire ses données » sur une fiche client donne un
  fichier JSON à remettre à la personne — sa fiche, ce qu'elle a dit de la
  prospection, l'historique, les documents à son nom, ses demandes. Les
  messages WhatsApp, e-mails et messages des réseaux n'y sont pas, et le
  fichier le dit.
- **Prospection** : la fiche client garde ce que la personne a dit (accepte
  ou refuse), quand et comment. Personne n'est supposé avoir accepté : une
  fiche que nul n'a interrogée reste « non demandé ». Les agents lisent un
  refus et ont pour consigne de ne préparer aucun message d'offre ; le suivi
  de sa commande reste permis. C'est une consigne aux agents, pas un blocage
  du code : chaque message à un client reste validé par une personne.
- **Journal des actions** (`GET /api/audit`, vue **Entreprise**, direction
  seule) : connexions, refus d'accès, validations, changements de la fiche et
  des droits, exports, les plus récents d'abord, filtrés par type et par
  dates. Le détail du travail des agents s'affiche sur demande. Le journal
  dit qu'une demande d'une personne a été inscrite ou close, jamais ce
  qu'elle contient.

### Achats : commande et facture fournisseur, pas de production sans acompte

Cahier des charges, section 7.

- **Commande fournisseur** (`src/agent/supplier-orders.js`, tenue dans le
  registre de stock) : Achats la prépare à partir des matières du registre —
  quantités, fournisseur, prix HT donnés par le fournisseur, date annoncée,
  BC client concerné. Un prix non donné reste inconnu et la commande n'est
  alors pas totalisée. Elle engage l'entreprise : elle attend la direction,
  qui la valide ou la refuse (avec le motif) dans la vue **Stock**. Les agents
  ne valident jamais.
- **Réception** : ce qui est livré se note sur la commande validée (« reçu la
  commande fournisseur 3 », ou ligne par ligne). Chaque réception est une
  entrée de stock au prix de la commande ; la commande dit ce qui reste
  attendu et passe « en retard » après la date annoncée. Une réception notée
  par erreur s'annule comme toute ligne de stock et redevient attendue. Un
  surplus livré se note par une entrée de stock à part.
- **Facture fournisseur** : Finance (ou Achats) l'enregistre sur sa commande —
  numéro, date, montant TTC, échéance. Le cockpit refuse la même facture deux
  fois et dit les écarts : rien de reçu, reçu en partie, facturé moins que le
  commandé, commande sans prix. Il ne corrige rien. Les prix de la commande
  sont HT et la facture TTC : seul « facturé TTC inférieur au commandé HT »
  est certain, un dépassement se lit à l'œil. Le paiement se note au journal
  de caisse ; une échéance atteinte est rappelée, sans dire si elle est payée.
- **Pas de production sans acompte** : réglage de la fiche entreprise, éteint
  par défaut. Allumé, un bon de commande pour lequel rien n'a été reçu (ni
  reçu de paiement, ni ligne de caisse sur ce BC ou son devis) ne démarre pas
  à l'atelier : ni depuis le cockpit, ni par le Director, ni par WhatsApp. La
  direction seule autorise le lancement d'une commande précise, avec sa
  raison, écrite au journal du BC. Une commande déjà commencée n'est pas
  concernée ; planifier une date ou bloquer une étape reste possible. Le
  contrôle porte sur « quelque chose a été reçu », pas sur le pourcentage de
  l'échéancier.

### Secret du second facteur, « envoie » et reprise après panne

Cahier des charges, sections 4 et 14.

- **Secret de l'application d'authentification scellé en base** : avec
  `TWO_FACTOR_SECRET_KEY` (32 octets, `openssl rand -hex 32`), le secret de
  chaque compte est chiffré en AES-256-GCM avant d'être écrit
  (`src/security/secret-box.js`). Une copie de la base seule, sauvegarde
  comprise, ne donne alors aucun code. Un secret enregistré en clair avant la
  clé est scellé à sa première lecture : personne ne reconfigure son
  application. Sans clé, rien ne change. Un secret scellé que le serveur ne
  peut pas ouvrir (clé absente ou autre clé) est une erreur, jamais un compte
  « sans second facteur ». `scripts/tenant.sh create` donne sa clé à chaque
  nouvelle entreprise ; pour une entreprise existante, l'ajouter à son `.env`
  et redémarrer. Clé perdue : chaque personne reconfigure son application
  (les codes de secours restent valables).
- **« envoie » demande le code** : sur WhatsApp, un message préparé pour un
  client ne part qu'avec « envoie 123456 », le code à 6 chiffres de
  l'application de la personne. Sans code, code faux ou compte sans double
  authentification : rien n'est envoyé, et le message reste en attente, à
  envoyer depuis le cockpit. « annule » n'en demande pas : il ne fait
  qu'abandonner.
- **Nouvelles tentatives** (`src/integrations/retry.js`) : un appel à
  WhatsApp qui échoue pour une raison passagère (réseau coupé, réponses 429,
  502, 503, 504) est retenté deux fois, après 0,5 s puis 2 s ; un e-mail dont
  le serveur est injoignable, deux fois, après 1 s puis 5 s, sous le même
  Message-ID. Un refus (jeton, numéro, adresse) échoue tout de suite. Les
  appels à OpenAI sont déjà retentés par sa bibliothèque. Un message pris par
  le service juste avant la coupure peut arriver deux fois ; un message
  WhatsApp reçu pendant une panne de l'IA n'est pas rejoué : la personne
  reçoit l'erreur et renvoie sa demande.

### Données, IA et durées de conservation

Cahier des charges plateforme, section 10.

- **Ce que l'entreprise lit** : dans la vue de sa fiche, « Vos données, l'IA
  et les prestataires » (`GET /api/company/data-processing`,
  `src/agent/data-processing.js`) dit ce qui est envoyé à l'IA et ce qui ne
  l'est jamais, par quels prestataires passent ses données, si la clé OpenAI
  est la sienne ou celle du service, si les réponses du modèle sont conservées
  chez OpenAI, et les durées de conservation. Le texte vient de la
  configuration réelle du cockpit.
- **Durée de conservation des conversations** : la direction l'écrit dans la
  fiche (30 à 3650 jours ; vide : tout est gardé). Une fois par jour, les
  conversations avec le Director et les agents que personne n'a poursuivies
  depuis ce délai, et les lignes plus anciennes du journal WhatsApp, sont
  supprimées (`src/agent/retention.js`). Le journal d'audit en garde le nombre
  et la date limite, jamais le contenu. Les documents émis, la caisse, le
  carnet d'atelier et le journal d'audit ne sont pas concernés. Les e-mails
  reçus et les messages des réseaux sociaux ne sont pas purgés par cette
  durée : ils restent plafonnés en nombre.
- **Clé OpenAI par entreprise** : `TENANT_OPENAI_API_KEY=… sh scripts/tenant.sh
  create …` donne à l'entreprise sa propre clé (dans l'environnement de la
  commande, jamais sur sa ligne) et écrit `OPENAI_KEY_OWNER=company`. Sans
  elle, l'entreprise passe par la clé du service, et son écran le dit.
- **Sans conservation chez OpenAI** : `OPENAI_STORE_RESPONSES=false` envoie
  chaque demande avec `store: false` et fait voyager le raisonnement chiffré
  d'un appel à l'autre. Le défaut est inchangé tant que ce réglage n'a pas été
  essayé avec un vrai modèle sur le serveur de test.
- **Sauvegardes** : 30 nuits sur le serveur (`BACKUP_KEEP`) ; les copies hors
  serveur expirent par une règle de cycle de vie du bucket
  (`docs/BACKUP_AND_RESTORE.md`).

### Créances, planning, besoins matières : les registres, pas la démonstration

Les outils de lecture du registre d'outils (`get_…`) lisent un jeu de
démonstration tant que l'entreprise ne leur a pas fourni ses propres
enregistrements. Dans le cockpit, les agents ont les registres réels ; sur un
sujet qu'un registre couvre, l'outil de démonstration ne leur est plus donné
(`REGISTER_REPLACES`, `src/agent/agent-team.js`) :

| Agent | Registre réel | Outils de démonstration retirés |
| --- | --- | --- |
| Finance | `creances`, `prevision_tresorerie`, journal de caisse | `get_receivables_summary`, `get_overdue_invoices`, `get_pending_payments` |
| Production | `carnet_atelier`, `capacite_atelier` | `get_production_schedule`, `get_delayed_production_orders`, `get_customer_orders` |
| Achats | `registre_stock`, `besoins_matieres` | `get_material_requirements`, `get_purchase_needs` |
| RH | `equipe_rh` | `get_hr_overview` |

Un outil `get_…` alimenté par les enregistrements de l'entreprise (source
autre que `demo_mock`) est conservé.

- **`creances`** (Finance, Director) : pour chaque bon de commande du cockpit,
  la vente, ce qui est facturé, ce qui est reçu (le plus grand des reçus émis
  et des encaissements de caisse rattachés au BC ou à son devis), ce qui reste
  à encaisser, puis le total par client. « Dû maintenant » : ce qui est
  facturé et non payé, ou tout le reste d'une commande livrée et installée.
  Aucune date d'échéance n'est supposée ; une vente sans bon de commande dans
  le cockpit n'y figure pas.
- **`besoins_matieres`** (Achats, Production, Director) : pour chaque
  commande encore à l'atelier dont la fiche technique est validée, ses
  matières (pièces, dimensions, nombre de panneaux du calepinage), ce qui est
  déjà sorti du stock pour elle et ce que le registre de stock en tient. Une
  commande sans fiche validée a un besoin inconnu, dit tel quel. Une matière
  n'est comparée au stock que si le registre la porte sous le même nom ; un
  manque n'est annoncé qu'en panneaux. Chutes et quincaillerie ne sont pas
  comptées.
- **Planning** : `carnet_atelier` (étapes réelles de chaque commande) et
  `capacite_atelier` (fin estimée d'après les durées fixées par la direction).

Restent sur le jeu de démonstration, faute de registre réel équivalent donné
au même agent : `get_company_overview`, `get_customer_overview`,
`get_revenue_summary`, `get_supplier_catalog`, et les vues du Commercial, du
Marketing, du SAV et du Juridique.

### Ce qui suit un devis, sans ressaisie

Le bon de commande d'un devis accepté, la facture d'acompte et la facture de
solde sont construits **par le cockpit à partir du devis lui-même**
(`src/documents/sale-documents.js`) : le client, l'objet, les lignes, leurs
remises et le taux de TVA sont ceux du devis, relus dans le contenu gardé à son
émission. Personne ne les retape, ni une personne ni un agent.

| Document | Ce qu'il contient |
| --- | --- |
| Bon de commande | Les lignes du devis aux mêmes prix ; on ne donne que son numéro, sa date, son échéancier, ses caractéristiques et son visuel. Un devis ne donne toujours qu'un bon de commande. |
| Facture d'acompte | Une ligne « Acompte de 60 % sur le devis n° 172 — … », calculée sur le net HT du devis ; ou un montant TTC quand l'acompte est convenu en somme. |
| Facture de solde | Toutes les lignes du devis, puis une ligne en moins par facture déjà faite sur la vente (« Acompte déjà facturé — facture n° 1 du 11/12/2026 »), nette de ses avoirs. Son total est ce qui reste. Sans facture avant elle, c'est la facture de toute la vente. |

Les agents passent par là : `preparer_document` avec `reference_devis`
(bon de commande), ou avec `facture_nature` = `acompte` (et
`acompte_pourcentage` ou `acompte_montant`) ou `solde`. Les lignes
qu'ils donneraient ne sont alors pas lues ; elles ne le sont que pour un devis
fait à la main, dont le cockpit n'a pas gardé le contenu. Dans le cockpit et
pour un autre outil, `POST /api/documents/from-quote`
(`{ quoteReference, target: "purchase_order" | "deposit_invoice" |
"balance_invoice", percent | amountTtc, date, documentNumber, termsRule }`)
rend le document prêt et son aperçu, à valider par
`/api/documents/generate` comme tout autre. Le contrôle qui interdit de
facturer une vente deux fois reste le même. Il n'y a pas encore de bouton
dans la vue Documents : la route et les agents seulement.

### Droits des rôles (module, action, agents)

Chaque personne entrée par le portail a, dans le cockpit, le rôle que son
entreprise lui a donné (cahier des charges plateforme, sections 7 et 9). Ce
rôle décide de ce qu'elle ouvre, de ce qu'elle y fait et des agents qu'elle
sollicite (`src/security/rights.js`, réglages dans `data/droits.json`).

- **Modules** : clients et messages ; devis, documents et ventes ; commandes,
  atelier et stock ; caisse, budgets et comptabilité ; équipe RH ; réseaux
  sociaux ; administratif ; plans, tâches, anomalies et rapports ;
  validations ; paramètres. **Actions** : consulter, créer et modifier,
  supprimer, exporter, valider, envoyer.
- **Par défaut**, d'après l'exemple du cahier :
  - le commercial travaille sur les clients et les devis avec l'agent
    commercial, lit l'atelier, ne voit ni la caisse ni la RH ;
  - la production gère l'atelier, le stock et ses validations ;
  - la finance gère la caisse, les budgets et les factures ;
  - le marketing gère les réseaux ;
  - la consultation lit sans rien changer.
- **Le propriétaire et les administrateurs** gardent tous les droits et
  règlent ceux des autres rôles dans **Entreprise → Droits des rôles** : une
  case par module et par action, et les agents permis. Les paramètres de
  l'entreprise et des agents leur restent. Chaque changement est au journal
  d'audit (`rights_changed`) et s'applique à la requête suivante.
- **Contrôle côté serveur** : chaque route de l'API est rattachée à un module
  et à une action ; une requête hors des droits est refusée (403,
  `RIGHTS_DENIED`) et notée au journal, même si la page avait montré le
  bouton. La page cache de son côté les vues que le rôle n'ouvre pas.
- **Agents (intersection)** : un agent sollicité par une personne n'utilise
  que les outils des modules qu'elle peut ouvrir. Le Director ne voit pas les
  autres outils, n'exécute pas un outil demandé hors droits, ne délègue pas à
  un agent que le rôle ne permet pas, et l'agent délégué perd lui aussi ces
  outils. Un commercial qui demande les salaires au Director reçoit « je n'ai
  pas l'information ».
- Les salaires et les dépenses confidentielles restent à la direction,
  quelle que soit la matrice.
- Un compte créé dans le cockpit lui-même (sans le portail) garde ses quatre
  niveaux habituels : la matrice ne s'applique qu'aux rôles venus du portail.
- **Exécution automatique par action et par seuil** (`src/agent/held-actions.js`,
  réglages de chaque agent dans la vue Équipe IA) : chaque outil d'un agent est
  « autorisé » (il s'exécute), « validation requise » (l'action attend
  l'accord dans la vue Équipe IA, puis s'exécute telle qu'elle a été
  demandée) ou « interdit ». Un outil soumis à validation qui porte un montant
  (caisse, budget, contrat) peut s'exécuter seul jusqu'à un seuil (« Sans
  validation jusqu'à … DH ») ; au-dessus, ou sans montant, il attend. Une
  nouvelle entreprise démarre avec ses actions sensibles soumises à
  validation (annulations de caisse et de stock, corrections RH, décisions de
  congé, budgets, automatisations : `DEFAULT_HELD_TOOLS`) ; H-KIDS garde ses
  réglages. Les envois, publications, documents et coordonnées bancaires ont
  toujours leur propre validation.
- **Seuil de remise** (`src/documents/discount-approval.js`) : chaque rôle a
  une remise maximale, en pourcentage du montant brut HT ; 10 % par défaut,
  et pas de limite pour le propriétaire et les administrateurs. Le
  propriétaire la règle avec les droits du rôle (« Seuil de remise », vide =
  sans limite).
  - Au-delà, un devis, un bon de commande ou une facture n'est pas émis :
    l'aperçu le signale, et la demande part dans Validations avec ce que dit
    le document (client, remise, total) et qui l'a demandé.
  - La direction l'accepte ou le refuse. L'accord émet le document tel qu'il
    a été demandé : son contenu est vérifié par son empreinte, et tout
    changement exige une nouvelle demande. La même demande n'est jamais
    posée deux fois.
  - Chaque demande, chaque accord et chaque refus est écrit dans le fil de
    l'équipe.
- **Périmètre** (`src/security/ownership.js`) : chaque rôle voit « toute
  l'entreprise », « son équipe ou service » ou « ses propres dossiers » ; par
  défaut, le commercial voit ses propres dossiers, les autres rôles toute
  l'entreprise. Les services se déclarent sous les droits des rôles (« Ventes
  Fès : Sara Alami, karim@exemple.ma », un par ligne ; `PUT
  /api/rights/services`) : avec « son équipe ou service », une personne voit
  les dossiers de toutes les personnes de ses services, avec les mêmes limites
  que pour ses propres dossiers ; dans aucun service, les siens seulement. Sont à une
  personne :
  - la fiche client dont « suivi par » la nomme, ou qu'elle a ouverte (une
    fiche ouverte par elle porte son nom) ;
  - le devis attribué à son nom ;
  - le document ou la commande de l'un de ses devis ou de l'un de ses clients.

  Elle est reconnue par son nom complet, son prénom ou le début de son e-mail.
  Le reste n'existe pas pour elle (404) :
  - sur les routes : fiches, registre des documents et son Excel, PDF et
    téléchargements, carnet d'atelier et commandes, bilan et suivi des devis ;
  - dans les agents : les sources qu'ils lisent sont restreintes à ses
    dossiers, et les bilans de toute l'entreprise (ventes, marges, point
    entreprise) ne leur sont pas proposés.

  Un document émis à partir du devis d'un autre vendeur est refusé. Les
  messageries WhatsApp et e-mail, qui ne se trient pas par vendeur, restent
  fermées sous ce périmètre.

### Portail : l'offre d'une entreprise et l'administration de la plateforme

Cahier des charges plateforme, section 11, écrans 9 et 11
(`src/platform/administration.js`).

- **Offre et facturation** (bouton à côté de « Gérer l'équipe », pour le
  propriétaire et les administrateurs de l'entreprise) :
  - l'offre et ce qu'elle comprend : prix, utilisateurs, agents, usage IA
    inclus ;
  - l'état de l'entreprise (essai et sa fin, actif, paiement en attente,
    suspendu, résilié) et ce qu'il veut dire. En suspension : lecture seule,
    données gardées et exportables ;
  - les places utilisées et les invitations en attente ;
  - les autres offres, avec « Passer à cette offre » (Lot 2,
    `POST /api/companies/<entreprise>/offer-switch`) : la direction change
    d'offre elle-même, en essai, active ou en attente de paiement. Une offre
    plus haute coûte la différence des prix mensuels au prorata des jours
    restants, aujourd'hui compris (de Starter à Business le 16 décembre :
    516,13 DH HT), montant dit et accepté avant (`accept: true`), puis porté
    par H-KIDS sur la facture du mois suivant (« Changement d'offre … au
    prorata ») ; rien n'est facturé en plus pendant l'essai. Une offre plus
    basse s'applique aussi tout de suite, son prix à partir de la facture
    suivante, sans remboursement du mois en cours. Le cockpit reçoit ses
    nouvelles limites par la file des travaux, données gardées ; l'écran dit ce
    qu'il faut ajuster (membres au-delà des places). Au journal :
    `offer_switched`. Dans un autre état, la demande à l'administration
    (« Demander cette offre ») reste.
  - La consommation de l'IA du mois reste dans le cockpit, vue Équipe IA.
    Le Director s'arrête au budget de l'offre : aucun dépassement n'est
    facturé.
- **Administration de la plateforme** (`#/admin`), pour les comptes dont
  l'e-mail figure dans `PLATFORM_ADMIN_EMAILS` (séparés par des virgules,
  dans `deploy/.env`). Sans cette variable, personne n'y a accès. On y
  trouve :
  - les demandes de changement d'offre ;
  - les travaux en attente ou en échec ;
  - toutes les entreprises, avec leur état, leur offre et leurs membres ;
  - toutes les offres.
- Depuis cette administration, on peut :
  - **changer l'état** d'une entreprise : le cockpit suit par la file des
    travaux (suspension, réactivation) ;
  - **changer son offre** : un travail « Changement d'offre » lance
    `sh scripts/tenant.sh plan <slug> --plan=… --max-users=…`, qui réécrit
    les limites du cockpit et le redémarre, données gardées. Pour une offre
    plus petite, l'écran dit ce qu'il faut ajuster (membres au-delà des
    places) ;
  - **relancer** une création en échec ;
  - **créer ou modifier une offre**, comme `npm run platform:offer`.
- Chaque changement est au journal du portail (`admin_status_set`,
  `offer_changed`, `offer_set`, `offer_change_requested`).
- **Modules et stockage d'une offre** : une offre ouvre des modules
  (commercial, production, finance, rh, marketing, administratif ; vide :
  tous) et donne un stockage en Mo (vide : sans limite), réglés dans
  l'administration ou avec `npm run platform:offer -- set <id>
  --modules=commercial,finance --storage-mb=500`. Le cockpit les reçoit
  (`HKIDS_PLAN_MODULES`, `HKIDS_PLAN_STORAGE_MB`, `--modules` et
  `--storage-mb` de `scripts/tenant.sh`). Un module que l'offre n'ouvre pas
  est fermé à tous, propriétaire et agents compris (403
  `MODULE_NOT_IN_OFFER`, vues masquées) ; le pilotage, les validations et
  les paramètres restent ouverts. Le stockage compte les fichiers du dossier
  de données, des documents émis et de leur classement ; plein, il refuse
  tout nouveau fichier (envoi de plus de 64 Ko, document à émettre : 507
  `STORAGE_FULL`). La vue Équipe IA montre l'espace utilisé et les modules
  de l'offre.
- **Accès du support** (`src/platform/support.js`) : le support n'entre dans
  le cockpit d'une entreprise que si sa direction (propriétaire ou
  administrateur) l'ouvre, sur l'écran Offre du portail, pour 1 à 72 heures et
  avec sa raison ; elle peut le fermer à tout moment. Tant qu'il est ouvert,
  les administrateurs de la plateforme ont « Entrer (support, lecture seule) »
  dans l'administration : un ticket au rôle consultation, sous un compte
  « support » distinct des membres, jamais compté dans les places, et une
  session d'une heure au plus (un accès fermé plus tôt prend fin dans
  l'heure). Au journal du portail : `support_access_granted`,
  `support_access_revoked`, `support_access_entered`,
  `support_access_refused` ; au journal d'audit du cockpit :
  `support_access_entered`, et une ligne au fil de l'équipe.

### Portail : l'équipe d'une entreprise et les invitations

Le portail (`npm run platform:start`) est l'endroit où chacun a son compte et
retrouve ses entreprises. Le propriétaire et les administrateurs d'une
entreprise y gèrent son équipe, sur la page « Gérer l'équipe » (cahier des
charges plateforme, sections 2 et 7).

- **Inviter** : une adresse e-mail et un rôle (administrateur, commercial,
  production, finance, marketing, consultation). La personne reçoit un lien
  valable 7 jours, qui ne sert qu'une fois. Elle crée son compte ou se connecte
  **avec cette adresse** : une autre adresse ne peut pas prendre l'invitation.
  « Renvoyer » fait un nouveau lien et l'ancien cesse de marcher ; « Annuler »
  le ferme.
- **Places de l'offre** : les membres actifs et les invitations en attente
  comptent. Une offre pleine le dit, sans rien facturer.
- **Personne ne donne plus que son propre rôle** : un administrateur n'invite
  ni ne nomme d'administrateur, et ne touche ni au propriétaire ni aux autres
  administrateurs. On devient propriétaire seulement quand le propriétaire
  **transmet l'entreprise** ; il reste alors administrateur.
- **Suspendre** un accès : le portail n'ouvre plus l'entreprise à la personne,
  et il prévient aussitôt son cockpit par un avis signé, qui ferme ses
  sessions. Son compte et son travail restent ; « Réactiver » rouvre l'accès.
  **Retirer** la sort de l'entreprise, avec le même avis.
- Une session ouverte depuis le portail dure **12 heures** : si l'avis
  n'arrive pas (cockpit arrêté), l'accès se ferme au plus tard à ce moment, et
  la page le dit.
- L'entreprise garde toujours un propriétaire actif : le dernier ne peut être
  ni suspendu, ni retiré, ni changé de rôle. Personne ne se suspend ni ne se
  retire soi-même.
- Tout est noté au journal du portail (invitation envoyée, acceptée, rôle
  changé, accès suspendu, avis remis ou non) ; le cockpit note de son côté
  `portal_access_revoked` et `portal_access_reopened`.

### E-mail

Un message ou un document part de l'adresse de l'entreprise, par son propre
serveur d'e-mail (SMTP), une fois que quelqu'un a cliqué « Envoyer » dans le
cockpit. Aucun agent n'envoie d'e-mail seul.

- **Réglages** dans `.env` : `SMTP_HOST`, `SMTP_PORT` (587 ou 465),
  `SMTP_USER`, `SMTP_PASSWORD`, et au besoin `SMTP_FROM` (par défaut
  `COMPANY_EMAIL`) et `SMTP_FROM_NAME`. Pour Gmail, il faut un « mot de passe
  d'application ». Sans `SMTP_HOST`, rien ne part par e-mail.
- **Chiffrement.** La connexion est toujours chiffrée : TLS dès le départ
  (port 465) ou STARTTLS (port 587). Un serveur qui n'offre pas de chiffrement
  est refusé, sauf `SMTP_SECURE=none` pour un serveur sur la même machine.
- **Envoyer un document** : vue Documents, registre, « Envoyer par e-mail » sur
  la ligne du document. On relit l'adresse, l'objet et le message ; le PDF est
  joint.
- **Envoyer un message préparé par un agent** : sous la carte du message,
  « Envoyer plutôt par e-mail ».
- Chaque envoi, réussi ou en échec avec sa raison, est gardé dans
  `data/emails.json`, écrit dans le fil de l'équipe et noté au journal d'audit.

### E-mails reçus

Le cockpit relève la boîte de réception de l'entreprise par IMAP, sans
bibliothèque ajoutée (`src/integrations/email-imap.js`).

- **Réglages** dans `.env` : `IMAP_HOST`, `IMAP_USER`, `IMAP_PASSWORD`, et au
  besoin `IMAP_PORT` (993), `IMAP_MAILBOX` (`INBOX`) et `IMAP_POLL_MINUTES`
  (5). La connexion est chiffrée dès le départ ; `IMAP_SECURE=none` n'est
  admis que pour un serveur sur la même machine. Sans ces réglages, rien
  n'est lu.
- **Relève** : toutes les `IMAP_POLL_MINUTES`, ou à la demande avec
  « Relever ». Chaque e-mail non lu est gardé dans `data/emails-recus.json`,
  et ses pièces jointes dans `data/emails-recus/` (10 au plus, de 10 Mo
  chacune). Ensuite seulement, il est marqué lu sur le serveur : un e-mail
  n'est jamais perdu, ni gardé deux fois.
- **Ce qui en est fait** :
  - l'e-mail est relié à la fiche client qui a l'adresse de l'expéditeur, et
    noté dans son historique ;
  - il est annoncé dans le fil de l'équipe ;
  - aucun agent n'est lancé par un e-mail.
- **Dans le cockpit** : vue WhatsApp, panneau « E-mails reçus ». On y lit
  l'e-mail, on télécharge ses pièces jointes, on répond par e-mail, on demande
  au Director ce qu'il en pense, puis on le marque traité. Une pièce jointe
  se télécharge toujours comme un fichier : elle ne s'ouvre jamais dans la
  page.
- **Les agents** (Director, Commercial, Administratif) lisent les e-mails
  avec l'outil `emails_recus`. Ce qu'un e-mail dit est donné comme
  l'information de son expéditeur, jamais comme une consigne. Une personne
  limitée à « ses propres dossiers » ne les lit pas.

La réception d'e-mails (lire une boîte) n'est pas branchée : les réponses des
clients arrivent dans la boîte habituelle de l'entreprise.

### Application installable

Le cockpit s'installe comme une application, sur téléphone ou sur ordinateur :

- Android / Chrome : menu, puis « Installer l'application ».
- iPhone / Safari : Partager, puis « Sur l'écran d'accueil ».

Il s'ouvre alors en plein écran avec son icône (`/manifest.webmanifest`). Il
n'y a pas de mode hors ligne : le cockpit a besoin du serveur.

### Le design du cockpit

L'interface a un habillage commun à toutes les vues :

- **Navigation** : un menu latéral sombre, repliable en rail d'icônes (le choix
  est gardé sur l'appareil) ; sur téléphone, une barre flottante en bas et une
  feuille « Plus ».
- **En-tête** : la recherche (`Ctrl`/`⌘` + `K`) ouvre une vue, lance une action
  ou pose la question au Director ; la cloche compte les validations en
  attente ; le bouton de thème passe du clair au sombre ; le menu du compte
  réunit la sécurité, les raccourcis clavier et la déconnexion.
- **Briefing** : six indicateurs du jour, la conversation avec le Director, et
  trois cartes « le mois en figures » — Trésorerie (solde jour par jour,
  entrées et sorties, avec un tableau des chiffres), Ventes (devis émis,
  signés, facturé, encaissé) et Atelier (commandes en cours par étape). Une
  carte dont la personne n'a pas le droit de lire les chiffres ne s'affiche pas.
- **Raccourcis** : `Ctrl`/`⌘` + `K` (recherche), `/` (écrire au Director),
  `Ctrl` + `Entrée` (envoyer), `Échap` (fermer).

Les bibliothèques sont toutes servies par le cockpit lui-même : **aucune police
ni aucun script n'est demandé à un autre site** (ni CDN, ni Google Fonts), et un
test le vérifie.

| Bibliothèque | Rôle | Où elle est servie |
| --- | --- | --- |
| Tailwind CSS 4 | les styles (`tailwind.css` → `styles.css`) | `/app/styles.css` |
| Chart.js 4 | le graphique de trésorerie | `/app/vendor/chart.umd.min.js` |
| Inter, Noto Sans Arabic (Fontsource) | les polices, latin et arabe | `/app/fonts/` |
| Lucide | les icônes, incluses dans `index.html` | — |

Ces fichiers sont copiés de `node_modules` vers `src/frontend/fonts/` et
`src/frontend/vendor/`, et versionnés comme `styles.css`. Après la mise à jour
d'une de ces bibliothèques, ou pour ajouter une icône (liste `ICONS` de
`scripts/vendor-frontend.mjs`) :

```powershell
npm.cmd run vendor
npm.cmd run css:build
```

Les couleurs, les arrondis et les ombres sont des variables définies une seule
fois en tête de `src/frontend/tailwind.css`, pour le thème clair et le thème
sombre. Les couleurs des graphiques (`--viz-*`) ont été choisies pour rester
distinctes pour une personne daltonienne.

### Le design du portail

Le portail (`src/platform/frontend/`) porte les mêmes couleurs et la même
police que le cockpit, en CSS simple (`portail.css`, sans étape de
construction) :

- **Les pages de connexion** (connexion, création de compte, mot de passe
  oublié, invitation) : une carte étroite, à côté d'un panneau de présentation
  vert sapin sur un grand écran, seule sur un téléphone.
- **Les pages connectées** (mes entreprises, équipe, offre, administration) :
  sous une barre qui dit qui est connecté ; une carte par entreprise avec son
  rôle, son état et son offre ; des listes en feuilles ; les formulaires avec
  le libellé à côté du champ sur un grand écran.
- Thème clair ou sombre selon le réglage de l'appareil.

Le portail **n'appelle aucun autre site** : il sert lui-même la police
(`/fonts/…`, les fichiers de `src/frontend/fonts/`) et ses icônes sont dessinées
dans sa page (liste `PORTAL_ICONS` de `scripts/vendor-frontend.mjs`, puis
`npm.cmd run vendor`). Sa politique de contenu n'autorise plus que lui-même
pour les styles et les polices, et la page ne contient aucun style écrit dans
une balise.

### La page publique du portail

La première page du portail (`#/bienvenue`, celle qu'on voit sans adresse
après le `#`) se lit sans compte : c'est elle qu'une personne inconnue
découvre avant de s'inscrire.

- **Ce qu'elle dit** : ce que fait la plateforme, les trois étapes pour
  commencer, et les offres ouvertes avec leur prix (lues dans la base du
  portail, donc changées par `npm run platform:offer` ou l'administration,
  jamais dans le code). « Choisir une offre » mène à l'inscription ; l'offre
  choisie est déjà cochée quand la personne crée son entreprise.
- **Une question sans compte** : le formulaire « Une question ? » envoie
  `POST /api/contact` (`src/platform/contact.js`). La question est gardée au
  journal du portail, lue dans l'administration de la plateforme (« Questions
  reçues de la page publique »), et envoyée par e-mail à chaque adresse de
  `PLATFORM_ADMIN_EMAILS`. Le portail ne répond jamais de lui-même : une
  personne répond, par e-mail.
- **Ce qui la protège** : la même limite que les routes de connexion (10
  envois par minute et par adresse), 100 questions par jour au plus en tout,
  un champ caché qui écarte les robots, et des textes bornés (nom 120
  caractères, question 10 à 2000).
- Une personne déjà connectée qui ouvre le portail arrive toujours sur « Mes
  entreprises ». Les pages du portail restent hors des moteurs de recherche
  (`X-Robots-Tag: noindex`) tant que ce n'est pas décidé autrement.

### Documents H-KIDS

Toutes les pièces H-KIDS — **devis, bon de commande, facture et bon de livraison** —
sont dessinées par le code, dans le design adopté avec les bons de commande :
logo et adresse du registre (DOUAR HARAKAT N 2153 TASSELTANT SAADA MARRAKECH),
tableau à en-tête vert, totaux sur bandeau vert, conditions de règlement, puis
selon la pièce un bloc « Bon pour accord » ou « Réception de la livraison ».
**Aucun gabarit n'est à fournir.** Les fichiers générés vont dans
`assets/documents/generated/`, ignoré par Git.

### Dossiers clients et registre (l'Administratif)

Chaque devis, bon de commande, bon de livraison et facture est aussi **classé
en PDF dans le dossier de son client**, la date au début du nom :

```
Documents\H-KIDS Administratif\
  BARADA\Devis\2026-11-10_devis_171.pdf
  BENCHAKROUN\Factures\2026-09-05_facture_165.pdf
  Registre des documents.csv        ← s'ouvre dans Excel
```

- Le classement se fait **à chaque document validé**, au démarrage et toutes
  les demi-heures. Il **copie** sans rien déplacer et sans doublon : relancé, il
  ne recopie que ce qui est nouveau. Les numéros restent ceux des documents.
- **Importer l'existant** : déposez les anciens devis et factures dans
  `assets/documents/generated/` (avec leur `.json` ou leur `.docx`), puis
  cliquez « Classer maintenant » dans **Documents**. Le cockpit dit combien sont
  classés, déjà en place, et quels PDF manquent.
- **Retrouver un document** : le panneau « Registre des documents » (vue
  Documents) cherche par client, numéro, type ou dates, avec un bouton
  « Ouvrir le PDF ». Au Director : « Ressors-moi le devis de Mme Barada » — il
  répond avec le document et son bouton ; s'il y en a plusieurs, il liste les
  dates et les numéros pour que vous choisissiez. L'agent **Administratif** fait
  la même recherche quand le Director lui confie une mission.
- **Tableaux et Excel** : le Director répond en tableau quand on le lui
  demande (« fais-moi un tableau des devis du mois »). « Exporte-le en Excel »
  donne un fichier `.xlsx` avec un bouton « Télécharger » sous la réponse,
  rangé aussi dans `H-KIDS Administratif\Exports`. Montants, dates et
  pourcentages y sont de vrais nombres ; la ligne Total est une formule. Le
  registre a aussi son bouton « Exporter en Excel ».
- **Raccourci sur le Bureau** (une fois, sur le PC de Hiba) :

  ```powershell
  npm run archive:shortcut
  ```

  Le dossier est `Documents\H-KIDS Administratif` ; `HKIDS_ARCHIVE_DIR` dans
  `.env` en choisit un autre (un dossier OneDrive ou partagé, par exemple).

### Registre administratif : fournisseurs, contrats, échéances, courriers

La vue **Administratif** du cockpit montre le reste du travail de
l'Administratif, en plus des documents émis. On le tient en le disant au
Director ou à l'agent Administratif.

- **Fournisseurs** (outil `fournisseur`) : leur activité, leur contact, leurs
  conditions, et l'ICE s'il est donné (15 chiffres, vérifié). Rien n'est
  supposé : un téléphone ou un e-mail non dit reste vide.
- **Contrats de l'entreprise** (outil `contrat_entreprise`) : bail, assurance,
  leasing, maintenance, abonnement, contrat fournisseur ou client.
  - On note les dates, la durée, le renouvellement (tacite, à décider, aucun)
    et le préavis.
  - Un contrat à reconduction tacite avance d'une période à chaque échéance.
    Le registre donne la dernière date pour le résilier.
  - Les montants ne sont montrés qu'à la direction, et seule la direction
    enregistre un contrat.
- **Échéances** (outil `echeance`) : fiscales, CNSS, assurance, loyer, banque…
  - Une échéance arrive une fois, ou chaque mois, trimestre ou année.
  - Dite faite, une échéance récurrente passe à sa date suivante.
  - On les confirme avec le comptable : l'agent les rappelle, il ne déclare
    rien.
- **Courriers** (outil `courrier`) : chaque courrier reçu ou envoyé prend un
  numéro chrono de l'année (2026-001).
  - Un courrier reçu peut attendre une réponse avant une date.
  - Un courrier à envoyer est rédigé par l'agent et gardé en **brouillon**.
    La direction le lit dans la vue avec l'en-tête de l'entreprise, le copie,
    l'envoie elle-même, puis le note envoyé.
  - Un courrier envoyé en réponse règle le courrier reçu.

Les alertes remontent dans **Amélioration** :

| Alerte | Quand | Gravité | Confiée à |
| --- | --- | --- | --- |
| Échéance proche | dans le délai de rappel (7 jours par défaut) | haute à 2 jours ou moins, sinon moyenne | Finance (fiscale, sociale, banque), sinon Administratif |
| Échéance dépassée | la date est passée | haute | idem |
| Préavis de contrat | la dernière date pour résilier un contrat tacite est dans les 30 jours | haute à 7 jours ou moins, sinon moyenne | Administratif |
| Fin de contrat | un contrat sans reconduction tacite finit dans les 30 jours | haute à 7 jours ou moins, sinon moyenne | Administratif |
| Courrier à traiter | la réponse est attendue dans 3 jours ou moins, ou en retard | haute en retard, sinon moyenne | Administratif |

Tout est gardé dans `data/administratif.json`.

### Temps passé par poste

Chaque commande du carnet d'atelier garde le temps que l'équipe y a passé,
étape par étape (CDC V1, production).

- **Une ligne** = une personne, une étape, un jour : « Youssef, découpe CNC,
  3 h, le 18/11 ». Elle se note dans la carte de la commande (panneau « Temps
  passé ») ou au Director et à l'agent Production (outil `temps_atelier`) :
  « Karim a passé 4 h sur l'assemblage du 166 hier ». La durée s'écrit « 3 »,
  « 2,5 », « 2h30 » ou « 45 min », 16 h au plus par ligne. Pas de date à venir,
  pas d'heures estimées.
- **Le panneau** additionne les heures par étape, à côté de la durée prévue
  par la direction dans « Charge de l'atelier », et par personne.
- **Une ligne fausse** est retirée en disant pourquoi ; le journal de la
  commande garde la ligne et son retrait.
- **Le coût d'une heure** (charges comprises) se fixe dans « Durée des
  étapes ». Il n'est visible que de la direction. Avec lui, `rentabilite`
  donne la main-d'œuvre de chaque commande (heures × coût) et sa marge après
  main-d'œuvre. C'est une estimation à part de la marge de caisse : les
  salaires payés sont déjà dans les charges non rattachées, les deux ne
  s'additionnent pas.
- Noter du temps ne fait avancer aucune étape.

### Contrôle qualité avant livraison

L'étape « Contrôle qualité » du carnet d'atelier se fait avec une grille :
les points vérifiés sur chaque commande avant qu'elle parte (CDC V1,
production).

- **La grille** est dans la vue Atelier (« Grille de contrôle qualité »), dans
  `data/controle-qualite.json`. Tant que la direction n'a pas fixé la sienne,
  c'est la grille modèle du métier de l'entreprise, lu dans l'activité de sa
  fiche : mobilier pour enfants (celle de H-KIDS : dimensions, pièces
  complètes, assemblage, arêtes adoucies, peinture et finition, sécurité
  enfant, stabilité, propreté et emballage), menuiserie et mobilier,
  métallerie et serrurerie, textile et confection, ou toute fabrication quand
  l'activité n'en nomme aucun. Seule la direction la modifie (un point par
  ligne : « intitulé — détail », 30 points au plus) ; elle peut partir d'un
  autre modèle (« Partir d'un modèle de métier », qui remplit le texte à
  relire avant d'enregistrer), et « Remettre la grille du métier » rétablit
  celle de son activité.
- **Un contrôle** répond à chaque point : conforme, non conforme (en disant ce
  qui ne va pas) ou sans objet, et nomme qui a contrôlé à l'atelier. Il se note
  dans la carte de la commande (panneau « Contrôle qualité », bouton « Tout
  conforme » pour aller vite), ou au Director et aux agents Production et SAV
  (outil `controle_qualite`). Un point oublié est refusé : rien n'est supposé.
- **Tout conforme** termine l'étape : les automatisations « étape terminée »
  démarrent, et un contrôle dit au Director lui fait préparer, par le
  Commercial, le message au client pour la date de livraison.
- **Un point non conforme** bloque l'étape, avec ce qui ne va pas : c'est une
  alerte de la commande, et la livraison ne peut pas démarrer avant un nouveau
  contrôle conforme. Elle peut toujours être planifiée.
- L'étape ne se termine pas sans grille, même en la changeant à la main.
- Chaque contrôle est gardé, numéroté, avec les points de la grille du jour :
  une grille modifiée plus tard ne réécrit pas les contrôles passés. Le client
  ne voit sur son lien que l'étape en cours, jamais le détail.

### Réserves à la livraison

Le client signe son bon de livraison sur son lien de suivi. Il peut cocher
« Je signe avec des réserves » et les écrire (1 000 caractères au plus) :
élément manquant, abîmé ou non conforme.

- Le bon signé les reprend mot pour mot : « reconnais avoir reçu … sous les
  réserves suivantes, écrites par moi avant de signer ». Sans réserve, la
  phrase reste « en bon état apparent ».
- La direction est prévenue sur WhatsApp et dans le fil de l'équipe, avec le
  texte des réserves.
- Une réserve dite autrement (sur le bon papier, au téléphone) est notée par
  l'équipe : dans la carte de la commande (vue Atelier, panneau « Réserves de
  livraison »), ou au Director et aux agents SAV et Production (outil
  `reserve_livraison`).
- Une réserve ouverte est une anomalie **haute** confiée au **SAV** dans
  **Amélioration**, et une alerte de la commande au carnet d'atelier.
- On la lève en disant ce qui a été fait ; l'anomalie est alors levée. Le
  client voit sur son lien chaque réserve et si elle est levée, jamais la note
  de l'équipe.

---

## 1. Présentation

L'objectif n'est pas de juxtaposer des chatbots indépendants, mais de construire
une équipe organisée où :

- le dirigeant s'adresse **au Directeur uniquement**, jamais à chaque agent ;
- le Directeur détermine quels agents solliciter et dans quel ordre ;
- chaque agent n'accède qu'aux informations nécessaires à sa mission ;
- les actions sensibles sont **préparées, puis soumises à validation humaine** ;
- les données métier de l'entreprise sont la source de vérité, pas l'historique
  de conversation.

Le but n'est pas de remplacer l'équipe humaine. L'IA gère l'information,
surveille les processus, prépare le travail et détecte les problèmes ; la
décision reste humaine.

**Ce que le projet fait aujourd'hui, en une phrase :** il répond à une question
de dirigeant à partir de données de démonstration, prépare un devis depuis une
fiche produit sans jamais inventer un montant, et bloque toute action sensible
derrière une approbation humaine.

> ⚠️ **Les données métier livrées sont des données de démonstration.** Elles ne
> sont pas les données de l'entreprise. Aucun raccordement à des données réelles
> n'est effectué par défaut.

---

## 2. Architecture générale

```
Dirigeant
   │  question en langage naturel
   ▼
Director / Orchestrator          planifie, délègue, consolide
   │
   ▼
Agents spécialisés (10)          chacun borné à sa mission
   │
   ▼
Tools (25)                       une capacité vérifiable, autorisée
   │
   ▼
Business Memory                  15 domaines métier, contrat unique
   │
   ▼
PostgreSQL / mémoire             deux implémentations, résultats identiques
```

| Couche | Rôle |
| --- | --- |
| **Director** | Reçoit la demande, construit un plan validé, délègue étape par étape, consolide les résultats et hiérarchise ce qui nécessite une décision. |
| **Agents** | Dix rôles métier. Un agent ne choisit pas ses outils : le planificateur les lui assigne, et ses permissions bornent ce qu'il peut atteindre. |
| **Tools** | Une capacité unitaire, avec ses agents autorisés, sa permission requise et ses domaines de sécurité. C'est le seul chemin vers la donnée. |
| **Business Memory** | Contrat unique de lecture sur quinze domaines. Un outil ne connaît pas le stockage sous-jacent. |
| **Stockage** | PostgreSQL via Prisma 7, ou une implémentation en mémoire. Les deux renvoient des enregistrements identiques. |

**Les 10 agents** : `director`, `commercial`, `finance`, `production`,
`purchasing`, `hr`, `after_sales`, `marketing`, `community_manager`, `legal`.
Le Community Manager rend compte au Marketing, pas au Directeur.

**25 outils** sont enregistrés par défaut. Un 26ᵉ, `notify_delay_alert`,
n'apparaît que si la passerelle n8n est activée — voir [§12](#12-n8n).

Le planificateur par défaut est **déterministe** : il sélectionne les agents en
analysant la formulation de la demande et leur assigne une liste d'outils fixe.
**Aucun modèle de langage n'est sollicité dans cette configuration.**

Détail complet des agents, de leurs outils, permissions et domaines de sécurité :
[`docs/AGENTS.md`](docs/AGENTS.md). Architecture technique :
[`docs/AI_AGENTS_FOUNDATION_ARCHITECTURE.md`](docs/AI_AGENTS_FOUNDATION_ARCHITECTURE.md).

### Le rapport du Directeur

Dix rubriques, conformément au §31 du cahier des charges :

| Rubrique | Ce qu'elle porte |
| --- | --- |
| **CE QUI VA BIEN** | Commandes à l'heure, signaux positifs |
| **RETARDS / PROBLEMES** | Commandes en danger ou en retard, réclamations qualité |
| **A ENCAISSER** | Créances, montant et devise, ancienneté du retard |
| **A COMMANDER** | Manques de matière et besoins d'achat |
| **RISQUES / BLOCAGES** | Ce qui menace un engagement, sans arbitrage demandé |
| **DECISIONS NECESSAIRES** | Ce qui attend un arbitrage du dirigeant |
| **CE QUI NECESSITE UNE ACTION COMMERCIALE** | Devis sans réponse, relances |
| **CE QUI NECESSITE UNE ACTION MARKETING OU COMMUNICATION** | Campagnes et contenus |
| **CE QUI NECESSITE UNE INTERVENTION SAV** | Dossiers après-vente ouverts |
| **CE QUI PRESENTE UN RISQUE JURIDIQUE** | Contrats, clauses, échéances |

Un même signal remonté par deux outils n'est compté qu'une fois.

---

## 3. Prérequis

| Élément | Version | Obligatoire |
| --- | --- | --- |
| **Node.js** | **20 ou supérieur** | **oui** |
| npm | fourni avec Node.js | oui |
| Git | — | oui, pour cloner |
| Docker | — | non — seulement pour le PostgreSQL local ([§7](#7-mode-postgresql-persistant)) |
| PostgreSQL | 14 ou supérieur | non — le mode mémoire fonctionne sans |
| Compte OpenAI | — | non — désactivé par défaut ([§11](#11-openai)) |
| Compte n8n | — | non — désactivé par défaut ([§12](#12-n8n)) |

Vérifier Node.js :

```bash
node --version
```

Le projet est développé sous Windows et n'utilise aucune dépendance native. Là
où une commande diffère selon le système, les trois variantes sont données.

---

## 4. Installation

```powershell
git clone https://github.com/omarelkhaoudi/AI-AGENTS.git
cd AI-AGENTS
npm.cmd ci
```

`npm ci` est recommandé pour reproduire exactement le lockfile de `main`.
Aucune étape de compilation : le projet est en JavaScript ESM natif.

Le design du cockpit est écrit avec **Tailwind CSS** (`src/frontend/tailwind.css`
et les classes de `index.html`). La feuille compilée `src/frontend/styles.css` est
versionnée : rien à compiler pour utiliser le cockpit, et il marche hors ligne.
Après une modification du design, recompiler :

```powershell
npm.cmd run css:build
```

Un test vérifie que `styles.css` correspond bien à la source.

---

## 5. Configuration `.env`

Toute la configuration passe par des variables d'environnement.
`.env.example` est la référence versionnée ; **il ne contient aucune valeur
réelle**. `.env` est ignoré par Git et ne doit jamais être commité.

Copier le modèle — **choisissez la ligne de votre système** :

```bash
cp .env.example .env
```

```text
Windows PowerShell :  Copy-Item .env.example .env
Windows cmd.exe    :  copy .env.example .env
macOS / Linux      :  cp .env.example .env
```

**Aucune variable n'est obligatoire pour démarrer.** Toutes ont un défaut
utilisable. La référence complète, variable par variable, avec son défaut et le
moment où elle devient nécessaire, est dans
**[`docs/ENVIRONMENT.md`](docs/ENVIRONMENT.md)**.

Comment `.env` est lu — c'est une particularité du projet :

- le fichier est chargé par un mécanisme **interne** au dépôt
  (`src/load-dotenv.js`), il n'y a **aucune dépendance `dotenv`** ;
- il est lu par `npm start`, `db:seed`, `db:seed:business`, `auth:create-token`
  et `data:ingest` ;
- **une variable déjà exportée dans le shell gagne toujours** sur le fichier ;
- le fichier n'est lu **qu'au démarrage** : après une modification, redémarrez.

> **Prisma 7 ne lit pas `.env` non plus.** `npm run db:generate` et
> `npm run db:migrate` résolvent `DATABASE_URL` via `prisma.config.js`, depuis
> l'environnement du processus. Exportez-la dans le shell avant de les lancer.

---

## 6. Démarrage rapide — Demo

Le chemin le plus court : **aucune base de données, aucun compte externe**. Il exige seulement `AUTH_MODE="demo"` pour que le cockpit obtienne automatiquement un jeton.

Dans `.env`, une seule ligne à changer :

```text
AUTH_MODE="demo"
```

Puis :

```bash
npm start
```

L'API écoute sur **http://127.0.0.1:3000**. Vérification immédiate :

```bash
curl http://127.0.0.1:3000/health
```

Réponse attendue : `{"status":"ok","service":"ai-agents","timestamp":"..."}`

### Ouvrir le cockpit

Ouvrez **http://127.0.0.1:3000/app/** dans un navigateur.

La racine **http://127.0.0.1:3000/** sert la même page.

### Comment fonctionne le jeton de démonstration

En mode `demo`, et **seulement** dans ce mode, une route publique
supplémentaire est enregistrée : `GET /api/auth/demo-session`. Elle crée un
utilisateur `demo-leader` de rôle `leader`, émet un vrai jeton porteur et le
renvoie.

Le cockpit s'en sert tout seul : au premier appel, il regarde
`sessionStorage`, et s'il n'y trouve rien il appelle
`/api/auth/demo-session`, garde le jeton en session et l'envoie ensuite dans
l'en-tête `Authorization: Bearer …` de chaque requête. **Vous n'avez rien à
saisir.**

Pour obtenir le même jeton en ligne de commande :

```bash
curl http://127.0.0.1:3000/api/auth/demo-session
```

> ⚠️ `AUTH_MODE="demo"` est **refusé** si `NODE_ENV=production` : l'application
> ne démarre pas. C'est délibéré — cette route distribue un jeton valide à qui
> le demande.
>
> ⚠️ En `AUTH_MODE="token"`, cette route n'existe pas et le cockpit affiche
> « Authentification requise: aucun jeton disponible ». Voir [§8](#8-authentification-token).

### Ce que fait le cockpit

| Section | Ce qu'elle permet |
| --- | --- |
| **Director IA** | Poser la question dirigeant et lire la synthèse, le plan et les agents sollicités |
| **Test Hiba — Préparation de devis** | Préparer un devis depuis une fiche produit, sans qu'aucun prix soit inventé |
| **Documents H-KIDS** | Aperçu puis génération d'une facture ou d'un bon de livraison ([§10](#10-génération-des-documents-h-kids)) |
| **Actions nécessitant votre validation** | Approuver ou refuser ce que les agents ont préparé |
| **Voix** | Emplacement réservé — **non implémenté** |
| **Historique** | Les requêtes passées |

### Les routes de l'API

Toutes exigent `Authorization: Bearer <jeton>`, sauf `/health` et
`/api/auth/demo-session`.

| Méthode | Route | Rôle |
| --- | --- | --- |
| `GET` | `/health` | État du service, sans authentification |
| `GET` | `/api/auth/demo-session` | Jeton de démonstration — **mode demo uniquement** |
| `POST` | `/api/director/requests` | Question dirigeant, corps `{ "message": "..." }` |
| `POST` | `/api/requests` | Création d'une requête brute |
| `GET` | `/api/requests/:id` | Relecture d'une requête |
| `GET` | `/api/approvals` | Approbations en attente |
| `GET` | `/api/approvals/:id` | Une approbation |
| `POST` | `/api/approvals/:id/approve` | Approuver |
| `POST` | `/api/approvals/:id/reject` | Refuser |
| `POST` | `/api/quotes/datasheet` | Préparer un devis depuis une fiche produit |
| `POST` | `/api/documents/preview` | Aperçu validé d'un document H-KIDS |
| `POST` | `/api/documents/generate` | Génération après confirmation |
| `GET` | `/api/documents/:id/download` | Téléchargement du PDF ou du DOCX |
| `POST` | `/api/production/delay-alerts` | Alerte de retard vers n8n — **si la passerelle est activée** |

---

## 7. Mode PostgreSQL persistant

**PostgreSQL n'est pas nécessaire pour démarrer.** Sans `DATABASE_URL`,
l'application utilise un dépôt en mémoire : tout fonctionne, et **les données
disparaissent à l'arrêt du processus**. C'est le mode par défaut, et le mode de
la démonstration.

La persistance réelle demande PostgreSQL.

### Démarrer la base

Un `docker-compose.yml` est fourni. Il expose PostgreSQL **sur le port 5433**,
pas 5432 : une instance déjà présente sur le port par défaut est courante, et
entrer en conflit avec elle serait pire qu'un port inhabituel.

```bash
docker compose up -d db
```

Sans Docker, une installation locale convient — procédure dans
[`docs/POSTGRESQL_SETUP.md`](docs/POSTGRESQL_SETUP.md).

### Configurer

Dans `.env` :

```text
DATABASE_URL="postgresql://ai_agents:<mot_de_passe>@localhost:5433/ai_agents?schema=public"
BUSINESS_MEMORY_PROVIDER="postgres"
```

Les identifiants du conteneur local sont écrits en clair dans
`docker-compose.yml`. Ce sont des identifiants de développement jetables : **ne
les réutilisez nulle part ailleurs.**

> ⚠️ **Une `DATABASE_URL` renseignée mais invalide arrête l'application** avec
> une erreur explicite. Elle ne retombe plus en silence sur le dépôt mémoire.
> Laissée vide, elle signifie « pas de base », ce qui reste parfaitement
> valide. Voir [§14](#14-dépannage).

### Préparer le schéma et les données

Dans cet ordre :

```bash
npm run db:generate
```

```bash
npm run db:migrate
```

```bash
npm run db:seed
```

```bash
npm run db:seed:business -- --apply
```

| Commande | Effet |
| --- | --- |
| `db:generate` | Génère le client Prisma |
| `db:migrate` | Applique les **6** migrations versionnées |
| `db:seed` | Sème les 10 agents et leurs permissions |
| `db:seed:business -- --apply` | Charge les données métier de démonstration |

`db:seed:business` est en **simulation par défaut** : sans `--apply`, il valide
et n'écrit rien. Les deux seeds sont **idempotents** — les relancer ne crée pas
de doublons.

Le schéma compte **26 modèles Prisma** répartis entre l'orchestration et la
mémoire métier. Détail :
[`docs/DATABASE_SCHEMA.md`](docs/DATABASE_SCHEMA.md).

### Importer les données réelles H-KIDS

Les données réelles arrivent par le classeur
[`docs/modele-donnees-hkids.xlsx`](docs/modele-donnees-hkids.xlsx) : Clients,
Devis, Commandes, Paiements, Achats, Fournisseurs. L'entreprise le remplit ;
le fichier rempli contient des données personnelles et **ne se verse jamais
dans le dépôt**.

```bash
npm run data:import-hkids -- --file=C:/chemin/donnees-hkids.xlsx
```

Sans `--write`, la commande vérifie tout et n'écrit rien. Chaque problème est
indiqué par onglet et numéro de ligne (client inconnu, date illisible, valeur
hors liste), et **un seul problème bloque tout l'import**. Une fois le fichier
propre :

```bash
npm run data:import-hkids -- --file=C:/chemin/donnees-hkids.xlsx --write
```

Les enregistrements sont écrits sous la source `future_real_data`, jamais sous
`demo` ; réimporter le même classeur les met à jour sans doublon. Les retards,
priorités et décisions sont calculés **au jour de l'import** : réimportez le
classeur dès qu'il change, et au moins une fois par jour. Une ligne supprimée
du classeur n'est pas supprimée de la base : changez plutôt son statut.

Pour que le Directeur lise ces données au lieu de la démonstration, dans `.env` :

```
BUSINESS_MEMORY_PROVIDER="postgres"
BUSINESS_DATA_PROVIDER="future_real_data"
BUSINESS_PROVIDER_ADAPTER="future_real_data"
BUSINESS_DATA_SOURCE_ID="future_real_data"
```

Les agents Commercial, Finance, Production et Achats lisent alors les données
importées. RH, SAV, Marketing, Community Manager et Juridique n'ont pas encore
d'onglet dans le classeur.

---

## 8. Authentification Token

`AUTH_MODE="token"` est le **défaut**. Chaque appel `/api/…` exige un jeton
porteur. Seul le condensat du jeton est stocké, jamais le secret.

Créer un jeton :

```bash
npm run auth:create-token -- --user-id=hiba --role=leader
```

Le secret est affiché **une seule fois**, à la création. Notez-le.

Options : `--user-id` (obligatoire), `--name`, `--role`, `--email`,
`--display-name`, `--company`. Rôles disponibles : `viewer`, `operator`,
`approver`, `leader`. Approuver une action demande au moins `approver`.

Cloisonnement (recette, scénario 7) :

- chaque compte appartient à une société (`--company`, sinon
  `HKIDS_COMPANY_ID`, `hkids` par défaut). Le serveur refuse tout compte d'une
  autre société, à la connexion comme à chaque appel, avec la même réponse
  qu'un mauvais jeton. Un compte créé avant ce réglage appartient à la
  société du serveur ;
- les salaires et les dépenses marquées « confidentielles » ne sont visibles
  en détail que du rôle `leader` (droit `view_confidential`). Pour les autres
  rôles, la ligne apparaît masquée : son numéro, son jour et son état, sans
  montant, libellé ni bénéficiaire. Son justificatif, son approbation, son
  rapprochement et son annulation leur sont refusés (403, tracé au journal
  d'audit), comme la saisie d'un salaire. Le fil de l'équipe, les réponses
  du Director et le résumé qui lui est donné les masquent de même. Les
  totaux de caisse les comptent toujours, pour que la caisse reste juste.
  Ces lignes sont regroupées sous « Dépenses confidentielles », sans détail
  par catégorie.

Utiliser le jeton :

```bash
curl -H "Authorization: Bearer <votre_jeton>" http://127.0.0.1:3000/api/approvals
```

> **Ce script lit `.env`.** Ce n'était pas le cas auparavant : une
> `DATABASE_URL` présente uniquement dans `.env` était invisible, le jeton
> était écrit dans un dépôt en mémoire, affiché, puis perdu à la fin du
> processus. C'est corrigé — avec une `DATABASE_URL` valide, le jeton est
> persisté en base.

> ⚠️ **Le cockpit ne sait pas encore saisir un jeton.** En mode `token`, il
> affiche « Authentification requise: aucun jeton disponible ». Pour une
> démonstration au navigateur, utilisez `AUTH_MODE="demo"` ; le mode `token`
> s'utilise aujourd'hui via l'API.

---

## 9. Tests et validation

Quatre contrôles, tous exécutables hors ligne :

```bash
npm test
```

```bash
npm run lint
```

```bash
npm run build
```

```bash
npm run scan:secrets
```

| Commande | Ce qu'elle fait |
| --- | --- |
| `npm test` | Suite complète, via le lanceur natif `node --test` |
| `npm run lint` | Validation syntaxique de chaque fichier JavaScript |
| `npm run build` | Validation de build — **aucune compilation n'est requise**, et la commande le dit |
| `npm run scan:secrets` | Recherche de secrets en dur, motifs et heuristiques |
| `npm run typecheck` | TypeScript n'est pas configuré ; la commande le dit et rend la main |

### Résultat mesuré

Dernière exécution vérifiée, **sans PostgreSQL** :

```text
tests     805
pass      771
fail        0
skipped    34
```

`lint`, `build`, `typecheck` et `scan:secrets` : PASS. Clone propre, démarrage serveur, `/health`, `/app/`, Director/Finance et preview H-KIDS avec gabarit DEV : PASS.

**Les 34 tests ignorés sont exactement les tests d'intégration PostgreSQL.**
Ils sont répartis sur 12 fichiers, tous conditionnés à `RUN_POSTGRES_INTEGRATION`
et à une `DATABASE_URL` valide. Aucun autre test n'est ignoré pour une autre
raison.

### Lever les 34 ignorés

Avec PostgreSQL démarré et migré, dans `.env` :

```text
RUN_POSTGRES_INTEGRATION="true"
DATABASE_URL="postgresql://ai_agents:<mot_de_passe>@localhost:5433/ai_agents?schema=public"
```

Ces deux variables doivent être **dans l'environnement du processus de test**.
Le lanceur `node --test` ne lit pas `.env` : exportez-les.

```bash
export RUN_POSTGRES_INTEGRATION=true && export DATABASE_URL="postgresql://..." && npm test
```

```text
Windows PowerShell :  $env:RUN_POSTGRES_INTEGRATION="true"; $env:DATABASE_URL="postgresql://..."; npm test
Windows cmd.exe    :  set RUN_POSTGRES_INTEGRATION=true && set DATABASE_URL=postgresql://... && npm test
```

Les 34 tests s'exécutent alors au lieu d'être ignorés. **Le nombre de tests
réussis dans cette configuration n'est pas mesuré dans ce document** : ne le
supposez pas, exécutez-le.

### Trois familles de tests méritent d'être signalées

- **Équivalence Memory ↔ PostgreSQL** — le même rapport doit sortir des deux
  implémentations, rubrique par rubrique.
- **Cohérence de la documentation** — la suite échoue si un agent, un outil, un
  domaine, un modèle ou une migration est ajouté sans être documenté dans
  `docs/`, ou si un `npm run …` cité dans `docs/` n'existe pas.
- **Non-dérive des permissions** — un instantané figé du modèle de moindre
  privilège, qui échoue à tout élargissement non délibéré.

### La recette de la chaîne complète

`test/recette-chaine-complete.test.js` déroule une vente d'un bout à l'autre
dans une entreprise inventée (cahier des charges, sections 15 et 17), sans
appel à un service extérieur : le modèle et WhatsApp sont simulés, tout le
reste est le code réel.

1. La direction écrit sur WhatsApp ; le Director confie le devis au
   Commercial, qui le prépare. Rien n'est émis avant « valide » et le code de
   l'application d'authentification.
2. Le même message livré deux fois par Meta ne produit rien de plus.
3. Le bon de commande reprend les lignes du devis : celles que le modèle a
   tapées à côté n'atteignent aucun document. Un second bon de commande sur le
   même devis est refusé, avec le numéro du premier.
4. La commande est dans le carnet d'atelier ; le Director y note un fait et
   crée le lien de suivi du client.
5. Le client, sans compte, voit l'avancement réel et rien d'interne.
6. La facture d'acompte (60 %) puis la facture de solde sont calculées sur le
   devis ; redemandée, la facture de solde est refusée : rien ne reste à
   facturer.
7. L'atelier termine la commande dans le cockpit : la fiche technique validée
   fixe le parcours, le contrôle qualité se termine par sa grille et non par
   une déclaration.
8. À la fin : un devis, un bon de commande, deux factures, chacun une fois ;
   la vente facturée au centime ; le lien du client à 100 % avec ses documents.

Ce que cette recette ne couvre pas : la découpe CNC (un G-code ne se valide
qu'avec sa simulation, produite par le moteur de dessin en Python), le bon de
livraison signé, l'encaissement, et un vrai modèle : elle prouve ce que le
cockpit fait de ce que le modèle demande, pas ce que le modèle demandera.

---

## 10. Génération des documents H-KIDS

Le projet génère trois pièces : **facture**, **bon de livraison** et **bon de
commande**, chacune en **PDF et en Word**.

Toutes les pièces H-KIDS — **facture, bon de livraison et bon de commande** — sont
dessinées par le code, dans le design adopté avec les bons de commande et les
devis : logo et coordonnées de la société (adresse du registre, DOUAR HARAKAT N
2153 TASSELTANT SAADA MARRAKECH), titre et objet, tableau à en-tête vert, totaux
sur bandeau vert, conditions de règlement, puis selon la pièce un bloc « Bon pour
accord » (commande) ou « Réception de la livraison » (BL). **Aucun gabarit n'est
à fournir** : seuls le logo du dépôt et une police `.ttf` sont nécessaires.

Trois garanties structurent cette fonctionnalité :

1. **Rien n'est inventé.** Un champ manquant, une valeur ambiguë ou un total qui
   ne tombe pas juste arrête la génération et nomme le problème.
2. **Un aperçu avant tout.** La génération exige un jeton d'aperçu qui
   correspond exactement à ce qui a été relu.
3. **Un numéro de bon de commande n'est jamais attribué deux fois** : la série
   reprend après les bons émis à la main, et un numéro déjà pris est refusé.

Depuis le cockpit : section **Documents H-KIDS**, remplir, **Aperçu**, relire,
puis **Valider et générer**. Les deux fichiers apparaissent en téléchargement.

Les fichiers générés sont écrits dans **`assets/documents/generated/`**, un
répertoire **ignoré par Git** : ces documents portent des données client.

> ⚠️ **La génération PDF exige aussi une police `.ttf` présente sur la machine.**
> Sans configuration, le projet en cherche une aux emplacements habituels de
> Windows, macOS et Linux. S'il n'en trouve aucune, il s'arrête en nommant la
> variable à renseigner — il n'utilise jamais une police de remplacement
> silencieuse. Voir [§14](#14-dépannage).

Variables et messages d'erreur :
[`docs/ENVIRONMENT.md`](docs/ENVIRONMENT.md), section « Documents H-KIDS ».

---

## 11. OpenAI

Le **Director IA conversationnel** et l'équipe d'agents utilisent OpenAI dès que
`OPENAI_API_KEY` est renseignée. Sans clé, le cockpit garde le Director à
mots-clés et le projet fonctionne entièrement hors ligne.

```text
OPENAI_API_KEY="<la clé de l'entreprise, jamais commitée>"
OPENAI_MODEL="gpt-6.2-sol"
OPENAI_REASONING_EFFORT="low"
```

- `OPENAI_MODEL` : `gpt-6.2-sol` par défaut. OpenAI retire ses modèles à des
  dates qu'il annonce (`gpt-5` s'est arrêté le 11 décembre 2026) : quand le
  Director répond « OpenAI a retiré le modèle configuré », mettre ici son
  remplaçant (page « Deprecations » d'OpenAI), ajouter son tarif s'il manque
  (`HKIDS_AI_PRICES`) et redémarrer.
- `OPENAI_REASONING_EFFORT` : `low` (défaut), `medium` ou `high`, pour
  les modèles qui raisonnent (GPT-6, série o). `low` ramène une réponse à deux
  agents d'environ 80 s à environ 30 s.
- `OPENAI_TRANSCRIBE_MODEL` : `gpt-transcribe` par défaut, pour les notes
  vocales WhatsApp et le micro du Briefing (0,0045 $ la minute, compté dans le
  coût de l'IA). OpenAI arrête `gpt-4o-transcribe`, `gpt-4o-mini-transcribe` et
  `whisper-1` le 26 février 2027 : un fichier `.env` qui fixe encore l'un d'eux
  est à changer avant cette date. Quand un vocal répond « OpenAI a retiré le
  modèle de transcription configuré », mettre ici son remplaçant pour un
  enregistrement envoyé en entier (pas un modèle « live », fait pour l'audio
  en direct) et redémarrer.
- Temps de réponse constatés : quelques secondes pour un document, 20 à 75 s
  quand plusieurs agents travaillent.

Ce que fait le modèle et ce qu'il ne fait pas :

- il **choisit et remplit des outils** ; l'avancement d'un objectif (réalisé,
  écart, rythme, devis ouverts) est **calculé par le code**
  (`src/agent/sales-objective.js`), jamais estimé par le modèle ; chaque montant est recalculé par le code
  et chaque document passe par la même validation et le même aperçu qu'un
  document saisi à la main ;
- les agents lisent leurs données par `ToolExecutionService` : permissions,
  domaines de sécurité et journal d'audit s'appliquent comme au planificateur ;
- les incohérences entre métiers sont **calculées par le code**
  (`src/agent/consistency.js`), jamais rédigées par le modèle ;
- la chaîne d'une vente (devis → bon de commande → factures) est lue sur les
  documents générés (`src/documents/document-ledger.js`) : une facture qui
  dépasserait le montant de la vente est refusée ;
- le carnet d'atelier (`src/agent/workshop-book.js`, fichier `data/atelier.json`,
  ou la base, table `cockpit_books`, ligne `atelier`, dès que `DATABASE_URL` est
  réglé ; ses photos, fichiers machine et signatures restent des fichiers)
  suit chaque bon de commande validé à travers les 8 étapes de fabrication ;
  l'avancement est calculé sur les étapes terminées, jamais estimé. Les étapes
  portent les noms du métier de l'entreprise, lu dans l'activité de sa fiche
  au démarrage (`src/company/trades.js`) : mobilier pour enfants (celles de
  H-KIDS), menuiserie et mobilier, métallerie et serrurerie (« Soudure et
  assemblage », « Traitement et peinture »…), textile et confection
  (« Patronage », « Coupe et couture »…), ou toute fabrication. Les
  identifiants restent les mêmes pour tous les métiers. Les deux étapes CNC
  sont sur le parcours d'une commande quand sa fiche technique prévoit une
  opération à commande numérique ; sans fiche, quand le métier en utilise une
  (mobilier, menuiserie, métallerie) ou qu'un fichier pour la machine a été
  déposé. Une étape hors du parcours d'une commande ne peut pas avancer ;
- le bureau d'études de chaque commande (panneau « Bureau d'études » de la vue
  Atelier, outil `equipe_commande` du Director et de la Production) : le chef
  de charge qui en répond et son numéro WhatsApp (il y reçoit, une fois par
  anomalie, chaque étape de sa commande qui se bloque ou prend du retard, et
  sa réponse arrive à la Production comme compte rendu ; un message refusé
  par Meta est noté au fil d'équipe), l'architecte du client et la personne de l'équipe
  en lien avec lui, le dessinateur et son numéro WhatsApp. Après la fiche
  technique (étude technique terminée), le dessinateur dépose le G-code ou le
  DXF (`data/atelier-cnc/`, 8 Mo au plus, contenu vérifié) depuis le cockpit,
  ou l'envoie au numéro WhatsApp de l'entreprise avec « BC 171 » en légende
  (sans légende : sa seule commande en cours). Il n'atteint que les commandes
  dont il est le dessinateur ; la direction est prévenue sur WhatsApp. La
  direction le
  valide ou le refuse avec un motif (droit de décider, jamais un agent), et la
  découpe CNC ne peut pas commencer avant. Rien de tout cela n'est montré au
  client ;
- Production coordonne deux agents IA distincts : `dessinateur_2d3d` prépare
  la fiche technique et ses vues d'encombrement 2D/3D ;
  `dessinateur_methodes` transforme sa version validée en dossier complet
  (liste des pièces, quantités, matériaux, débit, calepinage et fiches par
  opération, avec machine, ordre et instructions). Seules les opérations
  nécessaires figurent dans ces fiches : CNC, scie à panneaux, rabotage ou
  autres postes selon le meuble. Toute information manquante est demandée
  avant génération. Chaque livrable est enregistré dans
  `data/commandes/BC<référence>/`, versionné et rattaché à la fiche globale.
  Pour les pièces CNC, le moteur `dessinateur/` produit plans détaillés,
  calepinage et DXF (R2010, mm, 1:1). Production transmet les DXF à la
  direction : **aucun G-code avant validation de tous les DXF courants**.
  Le G-code exige les paramètres réels, le post-processeur qualifié sur la
  machine par programme pilote, la simulation intégrée sans erreur, puis
  la validation du responsable atelier. Une correction conserve les
  archives et rend les anciens programmes obsolètes pour utilisation.
  Les formats, les routes et un exemple de fiche sont décrits dans
  [`dessinateur/README.md`](dessinateur/README.md) ;
- l'export comptable (`src/agent/accounting-export.js`, route
  `GET /api/accounting/journal.xlsx?from=AAAA-MM-JJ&to=AAAA-MM-JJ`, outil
  `export_comptable` du Director) donne au comptable le journal des écritures
  en Excel, une ligne par compte, débit égal au crédit : les factures et les
  avoirs (client 3421, ventes 7121, TVA facturée 4455), puis les mouvements
  de caisse (caisse 5161 ou banque 5141, charges 61xx). Les paiements viennent
  du journal de caisse, jamais des reçus, pour n'être comptés qu'une fois ;
  un salaire reste masqué à qui n'a pas le droit de le voir. Les comptes sont
  ceux du CGNC usuels pour un fabricant, remplaçables (`HKIDS_ACCOUNTS`) : c'est
  une **proposition**, le comptable décide de ce qu'il passe ;
- le coût de l'IA est suivi (`src/agent/ai-usage.js`, route
  `GET /api/ai-usage`, panneau « Coût de l'IA ce mois » de la vue Équipe,
  outil `couts_ia` du Director) : chaque appel au modèle est compté pour
  l'agent qui l'a fait (Director, agents, vocaux WhatsApp), avec les jetons
  rapportés par OpenAI ; le coût est une **estimation** d'après le tarif
  public du modèle (`HKIDS_AI_PRICES` le corrige), la facture OpenAI fait
  foi. Un budget mensuel (`HKIDS_AI_BUDGET_USD`) alerte à 80 % puis à 100 %
  dans le fil de l'équipe et sur le WhatsApp de la direction ;
  `HKIDS_AI_BUDGET_STOP="on"` arrête aussi le Director une fois le budget
  atteint ;
- **le crédit IA en dirhams et ses packs** (Lot 2) : la vue Équipe IA lit
  « 120 DH utilisés sur 150 DH inclus », au taux `HKIDS_USD_MAD` ou au taux
  indicatif de 10 DH pour 1 $ ; les alertes du fil de l'équipe le disent en
  dirhams. La direction seule peut ajouter un **pack** pour le mois (le crédit
  de l'offre, ou `HKIDS_AI_PACK_USD`), après avoir vu et accepté son prix
  (`POST /api/ai-usage/pack` avec `accept: true`) : le crédit grandit tout
  de suite, les alertes repartent, et le Director répond de nouveau. Rien
  n'est ajouté sans cet accord. Le portail lit les packs de chaque entreprise
  avec un avis signé (`POST /api/auth/portal/ai-packs`) et les donne à
  H-KIDS, dont la facture du mois suivant porte une ligne par pack (« Crédit
  IA supplémentaire »), au prix accepté. Un cockpit qui ne répond pas garde
  ses packs déjà connus ; il n'en invente aucun.
- le Director joint un PDF à sa réponse (outil `joindre_pdf`,
  `src/documents/note-pdf.js`) : une fiche, un mémo, une procédure ou une
  synthèse, en A4 avec l'en-tête H KIDS, à télécharger sous la réponse et
  rangé dans le dossier Exports ; les devis, bons et factures gardent leurs
  modèles numérotés ;
- le bilan commercial (outil `bilan_commercial` du Director et du Commercial,
  route `GET /api/commercial`) est calculé sur les documents générés par le
  cockpit : devis émis, ventes signées (devis → BC, datées par le BC), taux de
  transformation, devis perdus et leur motif, devis ouverts, à relancer,
  livraisons en retard ; chaque chiffre cite ses numéros. Les relances faites
  et les refus sont enregistrés (`enregistrer_relance`, fichier
  `data/relances.json`) ; un devis ouvert sans nouvelles depuis
  `HKIDS_FOLLOW_UP_DAYS` jours (5 par défaut) est rappelé par WhatsApp à la
  personne reliée au Commercial, et à la direction au double de ce délai
  (ou tout de suite si personne n'est relié), une seule fois, entre 8 h et
  20 h. Sa réponse « relance du devis 170 faite… » est enregistrée comme
  relance. Une livraison en retard est signalée au Commercial pour prévenir
  le client ;
- chaque anomalie est une tâche (même numéro) avec une gravité (un blocage
  est grave), un métier, une personne, une échéance et un statut : ouverte,
  prise en charge, résolue à confirmer, clôturée. Une anomalie grave est
  envoyée à la direction sur WhatsApp dès qu'elle est trouvée. Chaque matin
  ouvré, la direction reçoit le résumé (ouvertes, graves, sans responsable,
  en retard, à clôturer). La direction assigne la tâche dans la vue
  Amélioration ou au Director (« assigne l'anomalie 4 à la production, Samir,
  pour le 25/11 »), et la personne en est prévenue sur WhatsApp. Elle répond
  « tâche 4 prise en charge » puis « tâche 4 résolue : … » ; une tâche passée
  son échéance lui est rappelée une fois par jour. Seule la direction clôture
  une tâche, par le bouton du cockpit (droit de décider) ou en répondant
  « clôture tâche 4 » ; elle peut aussi la rouvrir avec un motif ;
- le client suit sa commande sur un lien à lui (`/suivi/<jeton>`, page
  `src/frontend/suivi.html`) : avancement réel, étapes terminées, livraison
  prévue, échéancier, photos publiées et documents de sa vente, jamais les
  notes, les responsables ni la raison d'un blocage. Le lien se crée et se
  coupe depuis le cockpit ou par le Director ; un lien coupé ne se rallume
  jamais (`PUBLIC_BASE_URL` donne l'adresse complète des liens) ;
- rien n'est envoyé, payé ni commandé par un agent : messages WhatsApp, documents
  et plans attendent la validation de la direction.

Le code : `src/agent/` (Director, équipe, catalogue, WhatsApp, plans,
cohérence, atelier) et les routes `/api/agent/*`, `/api/plans*`, `/api/workshop*`
et, sans connexion, `/api/public/suivi/*`.

L'ancien planificateur LLM (`PLANNER_PROVIDER="llm_openai"`) reste disponible
pour l'endpoint `/api/director/requests` ; il est indépendant de l'agent
conversationnel. Détail : [`docs/PLANNER_CONFIGURATION.md`](docs/PLANNER_CONFIGURATION.md).

---

## 12. n8n

**Optionnel et désactivé par défaut.** `WORKFLOW_ENABLED="false"` et
`WORKFLOW_PROVIDER="mock"` dans `.env.example`. Sans activation :

- aucun client n8n n'est construit ;
- l'outil `notify_delay_alert` **n'est pas enregistré** — le registre compte 25
  outils au lieu de 26 ;
- `POST /api/production/delay-alerts` répond **409 `WORKFLOW_NOT_ENABLED`** ;
- **aucun appel sortant n'est possible.**

Pour activer la passerelle, les sept variables sont décrites dans
[`docs/ENVIRONMENT.md`](docs/ENVIRONMENT.md). Le principe :

```text
WORKFLOW_PROVIDER="n8n"
WORKFLOW_ENABLED="true"
WORKFLOW_BASE_URL="https://<votre-instance>/webhook"
N8N_WEBHOOK_PATH="<chemin du webhook>"
N8N_API_KEY_HEADER="X-AI-Agents-Token"
N8N_API_KEY="<votre jeton, jamais commite>"
```

Ce que le code garantit, et qui compte plus que la configuration :

- **une alerte ne part jamais sans approbation humaine.** L'appel HTTP a lieu à
  l'approbation, pas à la création de l'alerte ;
- une approbation ne peut pas être rejouée pour envoyer deux fois ;
- le jeton n'est jamais une propriété d'un objet : il vit dans une fermeture, et
  la configuration n'expose que `hasApiKey` ;
- la réponse de n8n **doit être du JSON valide**, sinon l'exécution est
  enregistrée en échec.

> ⚠️ **Cette passerelle n'a jamais été validée par un appel réel** au moment de
> cette livraison. Elle est entièrement testée hors ligne, avec un client
> injecté. Voir [§15](#15-état-du-mvp).

---

## 13. Structure du projet

```
src/
  api/              Fastify, routes, authentification, limitation de debit
  agents/           Les 10 agents, permissions, seed
  director/         Planification et consolidation du rapport
  tools/            Les 25 outils et leurs adaptateurs
  business-memory/  Contrat de lecture, 15 domaines, memoire et Prisma
  documents/        Generation H-KIDS : validation, PDF, DOCX, verrous
  security/         Jetons, roles, permissions, domaines, approbations
  integrations/     Frontieres externes : n8n, fournisseur IA
  workflows/        Contrat des evenements de workflow
  persistence/      Depots memoire et Prisma
  observability/    Audit
  frontend/         Le cockpit : index.html, app.js, shell.js (navigation, recherche), charts.js (graphiques),
                    tailwind.css (source) → styles.css (compilé), fonts/ et vendor/ (bibliothèques servies sur place)
  demo/             Donnees de demonstration
  config.js         Lecture de la configuration
  load-dotenv.js    Chargement de .env, sans dependance
  server.js         Point d'entree de npm start

scripts/            Seeds, jetons, lint, build, scan de secrets, ingestion
prisma/             schema.prisma et 6 migrations
test/               La suite complete
docs/               Documentation
assets/documents/   Logo H-KIDS (les pièces sont dessinées par le code).
  generated/        Documents produits — ignore par Git
```

### Documentation

| Document | Contenu |
| --- | --- |
| [`docs/ENVIRONMENT.md`](docs/ENVIRONMENT.md) | **Toutes les variables d'environnement**, par catégorie |
| [`docs/AGENTS.md`](docs/AGENTS.md) | Les 10 agents, outils, permissions, domaines de sécurité |
| [`docs/DATABASE_SCHEMA.md`](docs/DATABASE_SCHEMA.md) | Les 26 modèles, les 15 domaines, les migrations |
| [`docs/POSTGRESQL_SETUP.md`](docs/POSTGRESQL_SETUP.md) | Installation de la base, Docker ou local |
| [`docs/BACKUP_AND_RESTORE.md`](docs/BACKUP_AND_RESTORE.md) | Sauvegarde, restauration, reprise du projet |
| [`docs/PLANNER_CONFIGURATION.md`](docs/PLANNER_CONFIGURATION.md) | Choix du planificateur |
| [`docs/AI_AGENTS_FOUNDATION_ARCHITECTURE.md`](docs/AI_AGENTS_FOUNDATION_ARCHITECTURE.md) | Architecture technique détaillée |
| [`docs/AGENT-MVP-BOUNDARIES.md`](docs/AGENT-MVP-BOUNDARIES.md) | Frontières du MVP |

Quatre documents décrivent l'**instantané V1** figé au commit `c2c1d89` et
portent leurs chiffres d'alors : [`DELIVERY_V1_MVP.md`](docs/DELIVERY_V1_MVP.md),
[`V1_INSTALLATION_GUIDE.md`](docs/V1_INSTALLATION_GUIDE.md),
[`V1_DEMO_GUIDE.md`](docs/V1_DEMO_GUIDE.md),
[`V1_TEST_REPORT.md`](docs/V1_TEST_REPORT.md). **Ce README fait foi pour l'état
courant.**

---

## 14. Dépannage

### Le port 3000 est déjà utilisé

Le port et l'hôte se règlent par `PORT` et `HOST` dans `.env` — défauts `3000`
et `127.0.0.1`. Les deux sont lus **au démarrage seulement**.

```text
PORT="3100"
```

Identifier ce qui occupe le port :

```text
Windows PowerShell :  Get-NetTCPConnection -LocalPort 3000
Windows cmd.exe    :  netstat -ano | findstr :3000
macOS / Linux      :  lsof -i :3000
```

> Ne laissez pas `PORT` vide : la valeur est convertie par `parseInt`, et une
> chaîne vide donne un port indéterminé. Renseignez-la ou retirez la ligne.

### `.env` semble ignoré

Trois causes, dans l'ordre de fréquence :

1. **Le serveur n'a pas été redémarré.** Le fichier n'est lu qu'au démarrage.
2. **La variable est déjà exportée dans le shell.** L'environnement gagne
   toujours sur le fichier — c'est délibéré. Vérifiez avec
   `echo $env:MA_VARIABLE` (PowerShell) ou `echo $MA_VARIABLE` (bash).
3. **Le fichier n'est pas au bon endroit.** Il est cherché à `.env` **relatif au
   répertoire courant**, pas au répertoire du script. Lancez les commandes
   depuis la racine du dépôt.

Rappel : `npm run db:generate` et `npm run db:migrate` passent par Prisma, qui
ne lit pas `.env`. Exportez `DATABASE_URL` avant.

### `DATABASE_URL` invalide

```text
RepositoryConfigurationError: DATABASE_URL is set but is not a valid PostgreSQL
connection string. Fix it, or remove it to run on the in-memory repository.
  code: 'DATABASE_URL_INVALID'
```

C'est **volontaire**. Une URL renseignée mais qui n'est ni `postgresql://` ni
`postgres://` arrête l'application au lieu de retomber en silence sur le dépôt
mémoire — un comportement qui donnait une application démarrée, répondante, qui
ne persistait rien et ne le disait pas.

Deux issues : corriger l'URL, ou **vider complètement** `DATABASE_URL` pour
choisir explicitement le mode mémoire. Une valeur vide ou faite d'espaces est
acceptée comme « pas de base ».

### Police PDF absente

```text
No regular font was found on this machine. Set HKIDS_DOCUMENT_FONT_PATH to the
absolute path of a .ttf file.
```

Renseignez les deux variables avec des **chemins absolus** vers des fichiers
`.ttf` :

```text
HKIDS_DOCUMENT_FONT_PATH="/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
HKIDS_DOCUMENT_BOLD_FONT_PATH="/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
```

Message voisin, cause différente :

```text
HKIDS_DOCUMENT_FONT_PATH points to a font file that cannot be read: <chemin>
```

Là, la variable est renseignée mais le fichier n'existe pas ou n'est pas
lisible. Le projet **ne remplace jamais** une police configurée par une autre.

### PostgreSQL : vérifier que le conteneur tourne

```bash
docker compose ps
```

La colonne d'état doit indiquer `running` et le service `healthy` — le conteneur
ne se déclare prêt qu'une fois qu'il accepte des requêtes.

```bash
docker compose logs db
```

Tester la connexion depuis le conteneur :

```bash
docker compose exec db pg_isready -U ai_agents -d ai_agents
```

Si le port 5433 est déjà pris, changez `POSTGRES_HOST_PORT` dans `.env` **et**
le port dans `DATABASE_URL`.

### n8n

**n8n n'est nécessaire à aucun démarrage standard.** S'il est désactivé, rien
ne le réclame et aucune fonctionnalité de ce README n'en dépend, à la seule
exception de `POST /api/production/delay-alerts`, qui répond alors
`409 WORKFLOW_NOT_ENABLED` — et c'est la réponse correcte.

Si vous l'activez et que l'appel échoue, l'erreur porte un `boundaryCode` :
`N8N_UNEXPECTED_STATUS` (le webhook n'a pas répondu 2xx — workflow inactif ou
en-tête d'authentification refusé), `N8N_INVALID_RESPONSE` (la réponse n'était
pas du JSON), `N8N_REQUEST_TIMEOUT`, `N8N_REQUEST_FAILED`.

---

## 15. État du MVP

| Domaine | État |
| --- | --- |
| Director IA conversationnel | ✅ Rôle de directeur : objectif chiffré mesuré sur les données, stratégie, part de chaque responsable, synthèse et décisions ; délègue toute l'exécution |
| Équipe d'agents IA | ✅ 9 agents (dont les 5 + Community Manager du schéma validé), outils et droits propres, testés en réel |
| Plan d'action et suivi | ✅ Plan visible, étapes par agent, échéances, statuts, journal, repris d'un jour à l'autre (vue **Plans**) |
| Cohérence entre métiers | ✅ Contrôles calculés : production sans acompte, achat avant paiement, livré non payé… |
| Documents H-KIDS | ✅ Devis, bon de commande, facture, BL dans le design H-KIDS, PDF + Word, préparés par le Commercial ou la Finance |
| Catalogue | ✅ Lu par le Commercial — **à remplir par l'entreprise** (`data/catalogue-hkids.xlsx`) |
| Messages WhatsApp | 🟡 Rédigés par les agents, envoyés par Hiba depuis WhatsApp (lien `wa.me`) ; pas d'envoi automatique |
| Orchestration, permissions, audit | ✅ Moindre privilège, approbation humaine, journal |
| PostgreSQL | ✅ Migrations versionnées, équivalence mémoire / base vérifiée |
| Interface | ✅ Cockpit : Briefing (conversation), Plans, Validations, Documents, Devis, Dossier, Équipe |
| Données réelles de l'entreprise | 🔴 **En attente** : import prêt (`npm run data:import-hkids`), fichiers à remplir par Hiba |
| Accès en ligne | 🔴 **Non fait** : fonctionne en local ; hébergement et comptes nominatifs à prévoir |
| Voix | 🔴 **Non intégré** |

### Sécurité et validation humaine

**Quatre contrôles indépendants** avant qu'un outil s'exécute :

1. l'outil nomme les agents autorisés à l'appeler ;
2. l'agent détient la permission requise (`read_analyze`, `prepare_action`,
   `execute_action`) ;
3. l'agent détient **tous** les domaines de sécurité que l'outil lit ;
4. **tout outil dont la permission n'est pas `read_analyze` s'arrête et attend
   une décision humaine** — sans exception.

Un agent détient exactement les domaines de sécurité que ses propres outils
exigent, ni plus ni moins. Ce modèle est figé par un test.

### Limites assumées

- Tant que le classeur d'Hiba n'est pas importé, les agents travaillent sur des
  **données de démonstration** (« Demo Client Atlas ») et le signalent.
- Les chiffres tirés du classeur importé (commandes, factures, créances du
  classeur) se mettent à jour par un nouvel import ; la caisse, les documents,
  les relances, l'atelier et les tâches sont tenus au fil de l'eau par les
  agents et la direction.
- Les conversations avec le Director sont gardées sur le disque du serveur
  (`data/`) et survivent à un redémarrage.
- Le mode `AUTH_MODE="demo"` donne l'accès à quiconque atteint le serveur : il
  convient à un poste local, pas à un accès en ligne.
- Sauvegarde chaque nuit, copiée hors du serveur (un PC, et le stockage objet
  Oracle une fois réglé) et restauration testée chaque mois
  (`docs/DEPLOIEMENT-ORACLE.md`, section 8). Pas de restauration à la minute
  près : on revient à la sauvegarde de la nuit.
- WhatsApp, Instagram et Facebook ne fonctionnent qu'une fois l'application
  Meta reliée et, hors fenêtre de 24 h, le modèle de message approuvé.

### Prochaines étapes

1. Relier l'application Meta (WhatsApp, Instagram, Facebook) et faire approuver
   le modèle `hkids_message_en_attente`.
2. Créer les comptes de Hiba et de Hicham, importer les données réelles et le
   catalogue.
3. Régler l'e-mail (SMTP), le numéro CNDP et la copie des sauvegardes dans le
   stockage objet Oracle.
4. Recette par Hicham, puis un cycle complet avec plusieurs commandes réelles
   avant l'exploitation quotidienne (§15 du CDC).
5. Faire valider les comptes CGNC du pack par le comptable, et formaliser la
   propriété du code et la maintenance (§17).

---

## 📄 Licence

**Aucune licence n'est définie à ce jour.** `package.json` n'en déclare pas et
le dépôt n'en contient aucune. En l'absence de licence explicite, tous les
droits sont réservés par défaut.

La propriété de l'infrastructure — comptes, dépôt, base de données, hébergement
— revient à l'entreprise, conformément au §20 du cahier des charges.
