# Journal des changements — WhatsApp (cahier des charges du 17/12/2026)

Ce qui a été livré pour le MVP WhatsApp (P0), dans l'ordre, avec le commit de chaque livraison. Chaque livraison est passée par la recherche de secrets, le contrôle du code et toute la suite de tests, puis a été mise en ligne sur les cinq cockpits du serveur. Les fonctionnalités qui existaient avant sont gardées.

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

Puis le début de P1 :

| Date | Commit | Ce qui change pour l'utilisateur | Section du cahier |
| --- | --- | --- | --- |
| 21/12 | `7c36612` | Chaque échange WhatsApp est rattaché à son dossier : la fiche du client et le devis, la commande, la facture… qu'il nomme. Le lien est sûr ou « à confirmer », avec sa raison ; la direction peut le rattacher, le changer ou le détacher. | 2, 10 |
| 21/12 | `1146bfb` | Une photo, un document, un vocal ou une vidéo d'un client est gardé dès réception avec l'échange, et s'ouvre depuis WhatsApp, la fiche du client et la commande. Ce qui n'est pas gardé dit pourquoi. | 2, 10 |
| 21/12 | `ae8c0c3` | Les relances des clients : un devis sans réponse, une facture non réglée. La direction fixe le délai, le rythme, le nombre maximal et le texte exact. Chaque relance attend dans « Validations », ou part seule si la direction l'a préautorisée, jusqu'à une date (90 jours au plus). L'arrêt général bloque aussi les alertes aux chefs de charge. | 6, 9, 12 |
| 22/12 | `ad05010` | Le point du jour devient le tableau de bord WhatsApp : messages à valider, clients qui attendent une réponse (urgent après 24 h), tâches en cours et en retard, actions de chaque agent, et pour la direction le temps gagné, estimé avec ses hypothèses. | 13 |
| 22/12 | `b860167` | La coordination des agents : une tâche qui attend une tâche refusée, bloquée ou en retard est signalée à la direction (fil de l'équipe, point du jour), qui choisit d'attendre, de la préparer sans elle ou de l'annuler. Une tâche rouverte retire le message préparé avec son ancienne réponse. Chaque instruction se lit en un bloc T1, T2, T3. | 3, 9, 13 |
| 22/12 | `b5a6ce8` | L'analyse des réponses : la réponse libre d'un collaborateur va à sa tâche quand le lien est sûr (« Répondre » sur le message de la tâche, ou sa seule tâche ouverte), sinon le cockpit demande laquelle ; sa question est notée et transmise. Le message d'un client est lu (accord, refus, question, délai, paiement annoncé, réclamation), en français, darija et arabe, et seulement proposé, à confirmer : vue WhatsApp, fiche client, point du jour. | 9, 12, 14 |
| 23/12 | `4504293` | Le multilingue : la langue de chaque personne est repérée dans ses messages (français, darija en lettres latines, darija ou arabe en lettres arabes, autre), gardée sur la fiche client où la direction peut la fixer, et montrée sur la conversation et la transcription d'un vocal. Les messages du cockpit aux collaborateurs (accusés, tâches) partent dans leur langue ; un message préparé pour un client dans une autre langue que la sienne est signalé dans « Validations ». Les messages en darija sont à relire : [MESSAGES-DARIJA-A-RELIRE.md](MESSAGES-DARIJA-A-RELIRE.md). | 3 |
| 23/12 | à venir | Le résumé quotidien personnalisable : le rapport du jour gagne une partie « WhatsApp et équipe » (messages à valider, contacts sans réponse, réponses de clients à confirmer, tâches retenues, actions des agents, temps économisé estimé) ; la direction choisit ses parties, son heure d'envoi (8 h à 19 h), sa forme (complète ou courte) et ses destinataires (tous ses numéros, certains, ou le cockpit seulement). | 13 |

Pendant la même période, sans lien avec WhatsApp, le commit `3f53c61` (18/12) a ajouté au devis les unités, les lots avec sous-totaux et les lignes en option, comme Hiba l'avait demandé pour le devis de bureau de 70 m².

## Ce qui reste pour le pilote

- **Décisions de Hiba** :
  - le paiement à réception et les échéances du plan de paiement ;
  - le coût d'une heure administrative, les heures d'avant, et la confirmation des minutes par acte ;
  - les dates du pilote et les deux collaborateurs.
- **Chez Meta** : la vérification de l'entreprise et l'approbation des modèles de message (voir [GUIDE-BRANCHEMENT-WHATSAPP.md](GUIDE-BRANCHEMENT-WHATSAPP.md)).
- **Le pilote H-KIDS** : deux semaines, suivies avec [PLAN-DE-TESTS.md](PLAN-DE-TESTS.md), puis le bilan.
- **Après le pilote** : P1, puis P2 du cahier des charges.
