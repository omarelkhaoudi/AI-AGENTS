# Journal des changements — WhatsApp (cahier des charges du 17/12/2026)

Ce qui a été livré pour WhatsApp — le MVP (P0), puis P1 et P2 —, dans l'ordre, avec le commit de chaque livraison. Chaque livraison est passée par la recherche de secrets, le contrôle du code et toute la suite de tests, puis a été mise en ligne sur les cinq cockpits du serveur. Les fonctionnalités qui existaient avant sont gardées.

| Date | Commit | Ce qui change pour l'utilisateur | Section du cahier |
| --- | --- | --- | --- |
| 17/12 | `4795f85` | Un vocal de la direction sur WhatsApp est relu (« J'ai compris : … ») et attend « oui ». La direction peut aussi corriger par écrit, ou dire « non ». | 3, 16 |
| 17/12 | `1125515` | **Tout arrêter** dans Équipe IA : plus rien ne part tout seul. Un bandeau le dit à toute l'équipe, et **Reprendre** relance. | 6, 12, 16 |
| 18/12 | `a800b37` | Le centre de validation : chaque message préparé par un agent attend, avec son objectif. Il part une fois validé, et une seule fois (Valider, Modifier, Refuser, Reporter, validation groupée). | 7 |
| 18/12 | `70ba08e` | Les actions retenues des agents et les documents rejoignent **Validations**, avec les mêmes quatre boutons. Avant d'agir, le cockpit vérifie que l'agent a toujours son outil. | 6, 7 |
| 18/12 | `eb5d063` | Les tâches ont dix statuts, de « à valider » à « vérifiée ». « Terminée » demande une preuve, et un registre se filtre par statut, métier et retard. | 8 |
| 18/12 | `8abc685` | Dans le cockpit, un vocal est relu avant de partir : on peut le corriger, le supprimer ou l'envoyer. Il ne part jamais seul. | 3 |
| 18/12 | `11845bd` | Une instruction à plusieurs actions devient des tâches liées. Le message au client attend leurs réponses, puis la validation. | 3, 8 |
| 20/12 | `d540ada` | La messagerie WhatsApp de l'entreprise appartient à la direction, sauf si le propriétaire l'ouvre. Il peut donner ou retirer des droits à une personne, jusqu'à une date. | 5 |
| 20/12 | `a1d105f` | Plusieurs numéros par entreprise, chacun suspendu, déconnecté ou rebranché depuis le cockpit. On répond depuis le numéro auquel la personne a écrit. | 2 |
| 20/12 | `7b3cb11` | Le journal suit chaque message, du début à la fin : envoyé, non parti ou refusé. On l'exporte, et chaque ligne porte une empreinte. Un envoi coupé en route n'est jamais renvoyé tout seul. | 11, 14 |
| 20/12 | `0fcf562` | La mesure du pilote : temps gagné, tâches administratives faites par les agents, suivi des clients, argent économisé. Chaque chiffre est estimé à partir d'une hypothèse, que la direction confirme. | 13 |
| 20/12 | `977f77a` | Le plan de tests, les fiches par rôle, le guide de branchement et la matrice des droits (ce dossier). S'y ajoute le test de sécurité du message client qui se fait passer pour un ordre. | 17 |

Puis P1, l'intelligence opérationnelle :

| Date | Commit | Ce qui change pour l'utilisateur | Section du cahier |
| --- | --- | --- | --- |
| 21/12 | `7c36612` | Chaque échange WhatsApp est rattaché à son dossier : la fiche du client et le devis, la commande, la facture… qu'il nomme. Le lien est sûr ou « à confirmer », avec sa raison ; la direction peut le rattacher, le changer ou le détacher. | 2, 10 |
| 21/12 | `1146bfb` | Une photo, un document, un vocal ou une vidéo d'un client est gardé dès réception avec l'échange, et s'ouvre depuis WhatsApp, la fiche du client et la commande. Ce qui n'est pas gardé dit pourquoi. | 2, 10 |
| 21/12 | `ae8c0c3` | Les relances des clients : un devis sans réponse, une facture non réglée. La direction fixe le délai, le rythme, le nombre maximal et le texte exact. Chaque relance attend dans « Validations », ou part seule si la direction l'a préautorisée, jusqu'à une date (90 jours au plus). L'arrêt général bloque aussi les alertes aux chefs de charge. | 6, 9, 12 |
| 22/12 | `ad05010` | Le point du jour devient le tableau de bord WhatsApp : messages à valider, clients qui attendent une réponse (urgent après 24 h), tâches en cours et en retard, actions de chaque agent, et pour la direction le temps gagné, estimé avec ses hypothèses. | 13 |
| 22/12 | `b860167` | La coordination des agents : une tâche qui attend une tâche refusée, bloquée ou en retard est signalée à la direction (fil de l'équipe, point du jour), qui choisit d'attendre, de la préparer sans elle ou de l'annuler. Une tâche rouverte retire le message préparé avec son ancienne réponse. Chaque instruction se lit en un bloc T1, T2, T3. | 3, 9, 13 |
| 22/12 | `b5a6ce8` | L'analyse des réponses : la réponse libre d'un collaborateur va à sa tâche quand le lien est sûr (« Répondre » sur le message de la tâche, ou sa seule tâche ouverte), sinon le cockpit demande laquelle ; sa question est notée et transmise. Le message d'un client est lu (accord, refus, question, délai, paiement annoncé, réclamation), en français, darija et arabe, et seulement proposé, à confirmer : vue WhatsApp, fiche client, point du jour. | 9, 12, 14 |
| 23/12 | `4504293` | Le multilingue : la langue de chaque personne est repérée dans ses messages (français, darija en lettres latines, darija ou arabe en lettres arabes, autre), gardée sur la fiche client où la direction peut la fixer, et montrée sur la conversation et la transcription d'un vocal. Les messages du cockpit aux collaborateurs (accusés, tâches) partent dans leur langue ; un message préparé pour un client dans une autre langue que la sienne est signalé dans « Validations ». Les messages en darija sont à relire : [MESSAGES-DARIJA-A-RELIRE.md](MESSAGES-DARIJA-A-RELIRE.md). | 3 |
| 23/12 | `0366027` | Le résumé quotidien personnalisable : le rapport du jour gagne une partie « WhatsApp et équipe » (messages à valider, contacts sans réponse, réponses de clients à confirmer, tâches retenues, actions des agents, temps économisé estimé) ; la direction choisit ses parties, son heure d'envoi (8 h à 19 h), sa forme (complète ou courte) et ses destinataires (tous ses numéros, certains, ou le cockpit seulement). | 13 |

Puis P2, l'automatisation avancée :

| Date | Commit | Ce qui change pour l'utilisateur | Section du cahier |
| --- | --- | --- | --- |
| 23/12 | `c6f949c` | L'anticipation des retards : une étape due dans deux jours ouvrés alors que la précédente n'est pas finie, une matière attendue après le jour où elle sert, une tâche proche que personne n'a prise, une promesse que la charge de l'atelier tient sans marge. Chacun est un « Risque de retard » dans Amélioration et le point du jour, jamais envoyé sur WhatsApp, et disparaît seul quand il n'est plus vrai. | 9, 13 |
| 23/12 | `b9feb25` | Les performances, sur une période (30 jours par défaut) : l'atelier par étape (jours réels contre jours prévus, retards), l'équipe par personne (tâches données, prises, finies, délais, blocages), les agents par métier et les relances (devis signés, factures réglées). Chaque chiffre dit sur combien de cas il repose ; lu par la direction seule. | 13 |
| 23/12 | `574a2c4` | Les recommandations, en tête des performances : ce que la direction peut changer (jours prévus d'une étape, délais donnés, texte ou rythme des relances, clients à appeler…), chacune avec ses chiffres et l'endroit où agir. Le cockpit n'applique rien lui-même. | 13 |
| 23/12 | `e6a7bca` | Un message que WhatsApp a pris puis n'a pas pu remettre n'est plus montré comme envoyé : il est marqué « non parti » avec la raison, revient dans « Validations » ou « à envoyer », et la direction est prévenue une fois. Rien n'est renvoyé tout seul. | 11, 14 |
| 24/12 | `1900d46` | L'autonomie personnalisable, dans Équipe IA sous « Tout arrêter » : niveau 1 « Assistant » par défaut (rien ne part sans une personne), niveau 2 « Semi-autonome » (demandes d'avancement et de preuve à l'équipe, relances préautorisées), niveau 3 « Autonomie encadrée » (un message part seul s'il est couvert par une autorisation : service, types, destinataires, nombre par jour, horaires, date de fin à 90 jours au plus, montant maximal). Un contrat, une question juridique ou RH, une commande fournisseur ou un montant au-delà attend toujours. Révocation immédiate, chaque décision au journal, choix de la direction seule. | 6, 12 |
| 24/12 | `c650e55` | Les e-mails : les agents les préparent comme les messages WhatsApp (adresse jamais inventée, objet, texte exact, PDF du registre à joindre). Ils attendent dans « Validations » et partent de l'adresse de l'entreprise une fois validés, au journal avec leur canal. Un client sans numéro mais avec une adresse est relancé par e-mail. Une autorisation de niveau 3 nomme ses canaux. | 7, 9, 11 |
| 24/12 | `bb88824` | Les réseaux sociaux : une réponse Instagram ou Facebook se **modifie** dans « Validations » avant d'être décidée (la nouvelle version attend sa validation, la mention loi 09-08 est gardée). Le journal garde chaque réponse envoyée, refusée, remplacée ou non partie, et chaque publication validée, refusée, mise en ligne ou non partie. Les réponses au public restent toujours validées par une personne. | 7, 11 |
| 25/12 | `e76f477` | La coordination entre les canaux : un client qui a répondu par e-mail, sur Instagram ou sur Facebook n'est plus relancé sur WhatsApp, et la relance part sur le canal où il a écrit en dernier. La fiche client montre « Tous les échanges » (WhatsApp, e-mail, réseaux), le dernier canal utilisé et ce qui l'attend dans « Validations » ; chacun n'y voit que les canaux que ses droits lui ouvrent. | 9, 10 |
| 25/12 | `142e5bc` | Une entreprise qui n'a pas fixé ses échéanciers de paiement ne se voit plus proposer ceux de H-KIDS (60/20/20) : ses agents le disent, et aucun document n'est préparé avant. | 12 |
| 25/12 | `d2198ed` | Le cockpit relie seul le compte WhatsApp à l'application de Meta, à chaque démarrage, et prévient la direction si Meta refuse. Le Gérant dit que l'aperçu PDF suit, et plus qu'il manque. | 2, 14 |
| 25/12 | `1f043f5` | Un document validé sur WhatsApp puis refusé dit pourquoi. Si la fiche de l'entreprise est incomplète, c'est dit dès l'aperçu, et le document reste en attente. Le Gérant sait ce que sont devenus les documents après « valide » et « annule ». | 7, 14 |
| 25/12 | `115ff76` | Une tâche rouverte puis refaite ne garde que sa nouvelle réponse. Quand le message au client ne peut pas être écrit, la direction l'apprend aussi sur WhatsApp, avec la raison. Le résumé du jour ne compte plus les tâches de la direction comme des anomalies, et aucun message n'est préparé pour la direction elle-même. | 3, 9, 14 |

Les quatre dernières corrections viennent des premiers essais avec le vrai WhatsApp, le 25/12 (voir [PLAN-DE-TESTS.md](PLAN-DE-TESTS.md)).

Pendant la même période, sans lien avec WhatsApp, le commit `3f53c61` (18/12) a ajouté au devis les unités, les lots avec sous-totaux et les lignes en option, comme Hiba l'avait demandé pour le devis de bureau de 70 m².

## Ce qui reste pour le pilote

- **Décisions de Hiba** :
  - le paiement à réception et les échéances du plan de paiement ;
  - le coût d'une heure administrative, les heures d'avant, et la confirmation des minutes par acte ;
  - les dates du pilote et les deux collaborateurs.
- **Chez Meta** : la vérification de l'entreprise et l'approbation des modèles de message (voir [GUIDE-BRANCHEMENT-WHATSAPP.md](GUIDE-BRANCHEMENT-WHATSAPP.md)).
- **Chez Meta, pour les réseaux** : brancher la Page Facebook et le compte Instagram de l'entreprise (voir [GUIDE-BRANCHEMENT-RESEAUX.md](GUIDE-BRANCHEMENT-RESEAUX.md)), puis essayer une réponse et une publication réelles. Les réseaux n'ont pas encore été essayés avec le vrai Meta.
- **WhatsApp avec le vrai Meta** : essais réussis le 25/12 sur l'entreprise d'essai, avec le numéro de test de Meta : le détail est dans [PLAN-DE-TESTS.md](PLAN-DE-TESTS.md). Restent l'accord de Hiba, le choix du numéro de H-KIDS (nouveau ou actuel), le jeton permanent et un vrai échange avec un client.
- **La section 18 du cahier** : Hiba confirme les trois niveaux d'autonomie, les validations sensibles et le pilote.
- **Le pilote H-KIDS** : deux semaines au niveau 1, suivies avec [PLAN-DE-TESTS.md](PLAN-DE-TESTS.md), puis le bilan. P0, P1 et P2 sont tous livrés : le pilote peut porter sur l'ensemble.
