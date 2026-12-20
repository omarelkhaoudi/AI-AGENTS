# Matrice des droits

Ce que chaque rôle d'entreprise peut faire par défaut dans le cockpit et sur WhatsApp. Le fichier est produit par `node scripts/rights-matrix.mjs` à partir de `src/security/rights.js` : il dit ce que le serveur applique, et un test vérifie qu'il est à jour.

Légende : **C** consulter, **M** créer et modifier, **S** supprimer, **E** exporter, **V** valider, **Env** envoyer. « tout » : toutes les actions. « — » : le module ne s'ouvre pas.

| Module | Propriétaire | Administrateur entreprise | Commercial | Production | Finance | Marketing | Consultation |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Clients et messages | tout | tout | C M E Env | C | C | C M | C |
| Messagerie WhatsApp de l'entreprise | tout | tout | — | — | — | — | — |
| Devis, documents et ventes | tout | tout | C M E Env | C | C M E Env | C | C |
| Commandes, atelier et stock | tout | tout | C | C M S E V | C | — | C |
| Caisse, budgets et comptabilité | tout | tout | — | — | C M S E V | — | — |
| Équipe RH | tout | tout | — | — | — | — | — |
| Réseaux sociaux | tout | tout | C | — | — | C M E Env | C |
| Administratif | tout | tout | — | — | C | — | C |
| Plans, tâches, anomalies et rapports | tout | tout | C | C | C | C | C |
| Validations | tout | tout | — | — | C V | — | — |
| Paramètres de l'entreprise et des agents | tout | tout | — | — | — | — | — |

## Agents et périmètre

| Rôle | Agents qu'il peut solliciter | Périmètre |
| --- | --- | --- |
| Propriétaire | tous | Toute l'entreprise |
| Administrateur entreprise | tous | Toute l'entreprise |
| Commercial | Le Gérant, Commercial, Community Manager | Ses propres dossiers |
| Production | Le Gérant, Production, Dessinateur 2D/3D, Dessinateur méthodes, Achats, SAV | Toute l'entreprise |
| Finance | Le Gérant, Finance, Administratif | Toute l'entreprise |
| Marketing | Le Gérant, Marketing, Community Manager | Toute l'entreprise |
| Consultation | Le Gérant | Toute l'entreprise |

## Ce qui s'ajoute aux défauts

- **Le propriétaire ajuste chaque rôle** (Entreprise → Droits) : modules, actions, agents, périmètre. Les rôles Propriétaire et Administrateur restent entiers, et les paramètres leur restent réservés.
- **Exceptions par personne** : au-dessus de son rôle, le propriétaire donne ou retire des actions et des agents à une personne nommée en entier, jusqu'à une date s'il le veut. Jamais les paramètres.
- **Remise** : au-delà de 10 % par défaut, une remise attend la validation de la direction.
- **L'offre** de l'entreprise peut fermer un module, quel que soit le rôle.
- **WhatsApp** : la messagerie de l'entreprise appartient à la direction tant que le propriétaire ne l'ouvre pas à un rôle ou à une personne. Les messages préparés par les agents restent dans le module Clients (centre de validation). Sur WhatsApp, le Gérant travaille dans les droits du compte relié au numéro.
- **Ce qui ne change jamais un droit** : un message reçu sur WhatsApp, d'un client comme de l'équipe, ou une consigne donnée à un agent. Seules les routes du propriétaire dans le cockpit changent un droit, et chaque changement entre au journal.
