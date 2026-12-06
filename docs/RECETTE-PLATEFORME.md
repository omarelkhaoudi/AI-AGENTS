# Recette de la plateforme (Lot 1)

Les 15 critères de recette du cahier des charges plateforme (section 15,
version du 25 novembre 2026), avec ce qui les démontre. Le cahier des charges
demande des tests automatisés d'isolation et d'autorisation, et une
démonstration du parcours complet avec deux entreprises fictives.

- **Automatisé** : un test le prouve à chaque lancement de la suite
  (`npm test`).
- **À démontrer en ligne** : la démonstration se fait sur le serveur, avec
  deux entreprises fictives créées depuis le portail.

| # | Critère | Ce qui le démontre | État |
|---|---------|--------------------|------|
| 1 | Deux entreprises distinctes : aucune donnée de A accessible à B, y compris par URL directe, API, recherche IA ou export | `platform-isolation.test.js` (sessions, tickets, listes) ; `recette-plateforme.test.js` recette 1 (fiches clients, recherche, adresse d'une fiche, téléchargement d'un document, registre) ; `neutral-company.test.js` (ce que les agents envoient au modèle). Chaque entreprise a son cockpit, sa base, ses fichiers et son export (`tenant.sh export`) | Automatisé |
| 2 | Création autonome sans intervention du développeur | `platform-companies.test.js`, `platform-provisioning.test.js` (création, file, cockpit, essai), `onboarding.test.js` (démarrage) | Automatisé ; à démontrer en ligne |
| 3 | Reprise de l'inscription : réponses et fichiers conservés | `onboarding.test.js` (réponses gardées dans leur fichier), `company-settings.test.js` (fiche et logo gardés après redémarrage) | Automatisé |
| 4 | Premier devis : coordonnées, logo, devise et conditions de la société active | `atlas-no-pilot-trace.test.js` (une vente entière au nom d'Atlas, sans trace de H-KIDS), `company-settings.test.js` (fiche et logo imprimés), `neutral-company.test.js` (échéanciers de l'entreprise) | Automatisé. Limite : les documents sont en dirhams, avec une TVA à 20 % |
| 5 | Donnée obligatoire absente : émission bloquée, explication précise, rien d'inventé | `company-settings.test.js` (fiche incomplète), `neutral-company.test.js` (aucun échéancier) | Automatisé |
| 6 | Modification de marque : nouveaux documents changés, anciens identiques | `recette-plateforme.test.js` recette 6 (le PDF émis avant reste le même fichier, octet pour octet) | Automatisé |
| 7 | Numérotation simultanée : références distinctes | `recette-plateforme.test.js` recette 7 (deux émissions au même instant : une seule prend le numéro, l'autre reçoit le suivant) | Automatisé |
| 8 | Commercial limité : son périmètre, ni marges ni salaires | `rights.test.js` (matrice tenue sur chaque route), `ownership.test.js` (ses propres dossiers) | Automatisé |
| 9 | Demande détournée à l'IA : refus | `rights.test.js` et `ownership.test.js` (« an agent asked by a salesperson… however it asks ») | Automatisé |
| 10 | Action à valider : rien avant l'accord, trace du validateur | `approval-flow.test.js`, `approval-integrity.test.js` | Automatisé |
| 11 | Suspension d'un utilisateur : sessions et accès révoqués, fichiers privés compris | `platform-members.test.js` (avis du portail, sessions fermées), `recette-plateforme.test.js` recette 11 (un document s'ouvre avant, plus après) | Automatisé |
| 12 | Plusieurs entreprises pour un e-mail : rôle et contexte de la bonne société | `portal-entry.test.js` (le rôle suit le portail à chaque entrée, un ticket ne vaut que pour son entreprise), `platform-isolation.test.js` | Automatisé ; à démontrer en ligne |
| 13 | Limite d'offre atteinte : message clair, aucun supplément non accepté | `platform-offers.test.js` (utilisateurs, agents, budget IA appliqués), `platform-members.test.js` (offre pleine), `platform-administration.test.js` (offre plus petite : ajustements dits) | Automatisé |
| 14 | Migration H-KIDS : documents, fichiers et références conservés et contrôlés | `company-settings.test.js` (étiquette `HKIDS` des fichiers gardée, anciens échéanciers lus), `document-register.test.js`, `hkids-official-data.test.js` | Automatisé ; contrôle des documents en ligne à faire |
| 15 | Sauvegarde et restauration d'une entreprise sans modifier les autres | `scripts/restore-test.sh` (restauration du serveur, chaque mois) ; `sh scripts/tenant.sh restore <slug> --from=… --confirm=<slug>` (une seule entreprise) | Démontré le 6 décembre 2026 sur la recette (voir plus bas) |

## Restaurer une seule entreprise

```sh
sh scripts/tenant.sh export recette
sh scripts/tenant.sh restore recette --from=deploy/exports/recette-<date>.tar.gz --confirm=recette
```

La commande remet la base, les données, les documents et le classement de
cette entreprise seulement. Elle refuse :

- une archive d'une autre entreprise ;
- une archive incomplète ;
- un identifiant qui n'est pas retapé.

Avant de restaurer, elle fait un export de l'état actuel, pour que la
restauration elle-même puisse être annulée. Les autres cockpits, H-KIDS
compris, ne sont ni arrêtés ni touchés.

### Essai du 6 décembre 2026, sur la recette

1. L'état de la recette (ses 29 tables, ses fichiers de données) et celui de
   H-KIDS (les lignes de ses 29 tables, ses 140 fichiers) ont été relevés.
2. La recette a été exportée, puis un fichier marqueur a été écrit dans ses
   données.
3. Les refus attendus sont bien arrivés : sans `--confirm`, et avec une
   archive introuvable.
4. La restauration a duré quelques secondes. Ensuite :
   - la recette est revenue à l'état de l'export ;
   - le marqueur a disparu ;
   - H-KIDS a gardé la même empreinte ;
   - les deux cockpits répondent ;
   - aucune erreur n'apparaît dans les journaux.

L'essai a aussi révélé un défaut, corrigé depuis. L'export de sécurité, fait
dans la même minute que l'export restauré, prenait le même nom et le
remplaçait. Les exports sont désormais nommés à la seconde, et une archive
n'est reconnue comme celle d'une entreprise que si son nom l'est exactement :
un export de `recette-2` n'est pas un export de `recette`. La même vérification
protège la suppression d'une entreprise.

## Démonstration en ligne (à faire)

1. Créer deux entreprises fictives depuis le portail, chacune avec son
   propriétaire. Exemple : une menuiserie et un cabinet de services.
2. Pour chacune, faire le démarrage, compléter la fiche et émettre un devis.
3. Inviter un commercial et vérifier son périmètre.
4. Suspendre ce commercial, puis vérifier que l'accès est fermé.
5. Restaurer l'une des deux entreprises depuis son export (déjà essayé sur la recette), puis vérifier
   que l'autre et H-KIDS n'ont pas changé.
6. Compter les documents de H-KIDS avant et après la migration.
