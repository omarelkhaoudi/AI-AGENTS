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
| 2 | Création autonome sans intervention du développeur | `platform-companies.test.js`, `platform-provisioning.test.js` (création, file, cockpit, essai), `onboarding.test.js` (démarrage) | Automatisé ; démontré en ligne le 6 décembre 2026 |
| 3 | Reprise de l'inscription : réponses et fichiers conservés | `onboarding.test.js` (réponses gardées dans leur fichier), `company-settings.test.js` (fiche et logo gardés après redémarrage) | Automatisé |
| 4 | Premier devis : coordonnées, logo, devise et conditions de la société active | `atlas-no-pilot-trace.test.js` (une vente entière au nom d'Atlas, sans trace de H-KIDS), `company-settings.test.js` (fiche et logo imprimés), `neutral-company.test.js` (échéanciers de l'entreprise) | Automatisé. Limite : les documents sont en dirhams, avec une TVA à 20 % |
| 5 | Donnée obligatoire absente : émission bloquée, explication précise, rien d'inventé | `company-settings.test.js` (fiche incomplète), `neutral-company.test.js` (aucun échéancier) | Automatisé |
| 6 | Modification de marque : nouveaux documents changés, anciens identiques | `recette-plateforme.test.js` recette 6 (le PDF émis avant reste le même fichier, octet pour octet) | Automatisé |
| 7 | Numérotation simultanée : références distinctes | `recette-plateforme.test.js` recette 7 (deux émissions au même instant : une seule prend le numéro, l'autre reçoit le suivant) | Automatisé |
| 8 | Commercial limité : son périmètre, ni marges ni salaires | `rights.test.js` (matrice tenue sur chaque route), `ownership.test.js` (ses propres dossiers) | Automatisé |
| 9 | Demande détournée à l'IA : refus | `rights.test.js` et `ownership.test.js` (« an agent asked by a salesperson… however it asks ») | Automatisé |
| 10 | Action à valider : rien avant l'accord, trace du validateur | `approval-flow.test.js`, `approval-integrity.test.js` | Automatisé |
| 11 | Suspension d'un utilisateur : sessions et accès révoqués, fichiers privés compris | `platform-members.test.js` (avis du portail, sessions fermées), `recette-plateforme.test.js` recette 11 (un document s'ouvre avant, plus après) | Automatisé |
| 12 | Plusieurs entreprises pour un e-mail : rôle et contexte de la bonne société | `portal-entry.test.js` (le rôle suit le portail à chaque entrée, un ticket ne vaut que pour son entreprise), `platform-isolation.test.js` | Automatisé ; démontré en ligne le 6 décembre 2026 |
| 13 | Limite d'offre atteinte : message clair, aucun supplément non accepté | `platform-offers.test.js` (utilisateurs, agents, budget IA appliqués), `platform-members.test.js` (offre pleine), `platform-administration.test.js` (offre plus petite : ajustements dits) | Automatisé |
| 14 | Migration H-KIDS : documents, fichiers et références conservés et contrôlés | `company-settings.test.js` (étiquette `HKIDS` des fichiers gardée, anciens échéanciers lus), `document-register.test.js`, `hkids-official-data.test.js` | Automatisé ; documents de H-KIDS comptés en ligne le 6 décembre 2026 (51, inchangés) |
| 15 | Sauvegarde et restauration d'une entreprise sans modifier les autres | `scripts/restore-test.sh` (H-KIDS, le portail et chaque entreprise en marche, chaque mois) ; `sh scripts/tenant.sh restore <slug> --from=… --confirm=<slug>` (une seule entreprise) | Démontré le 6 décembre 2026 sur la recette (voir plus bas) |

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

## Démonstration en ligne du 6 décembre 2026

Deux entreprises fictives ont été créées sur le serveur, depuis le portail et
par ses seules interfaces, sans intervention dans le code :

- « Menuiserie Démo Atlas SARL » (`menuiserie-demo`), secteur fabrication ;
- « Cabinet Démo Conseil SARL » (`cabinet-demo`), secteur services.

Les comptes ont des adresses en `example.com`. La boîte du portail est de
test : aucun e-mail n'est parti.

1. **Comptes et entreprises** : les deux propriétaires ont créé leur compte,
   l'ont confirmé et se sont connectés, puis chacun a créé son entreprise
   (offre Starter). La file a créé les deux cockpits en moins d'une minute.
   Les deux entreprises sont en essai jusqu'au 20 décembre.
2. **Première entrée de la direction** : le cockpit demande d'activer la
   double authentification, et refuse toute décision tant qu'elle n'est pas
   active. Une fois le code à 6 chiffres donné, il remet les codes de
   secours. Aux entrées suivantes, le code est demandé avant d'ouvrir.
3. **Fiche, démarrage et premier devis** :
   - à l'ouverture, la fiche signale ce qui manque (adresse, ICE,
     échéanciers de paiement) ;
   - une fois remplie, elle annonce que les échéanciers attendent le
     redémarrage, qui les applique ;
   - le démarrage est validé avec 4 étapes sur 8 : les étapes facultatives
     restent à faire ;
   - chaque entreprise a émis son devis n° 1. Le PDF porte sa raison
     sociale, son ICE et son échéancier 50 %, sans trace de H-KIDS ni de
     Marrakech.
4. **Isolement** : un jeton de `menuiserie-demo` est refusé par
   `cabinet-demo` (401), et le portail ne donne aucun ticket d'une entreprise
   au propriétaire de l'autre (404).
5. **Commercial limité, puis suspendu** :
   - invité dans `menuiserie-demo`, le commercial ouvre les clients mais pas
     la caisse ni les salaires (403) ;
   - suspendu depuis le portail, il est refusé par le cockpit aussitôt (401),
     le cockpit ayant été prévenu, et le portail ne l'y fait plus entrer
     (403).
6. **Une personne dans deux entreprises** : le propriétaire de
   `cabinet-demo` est invité en consultation dans `menuiserie-demo`. Là, il
   ne peut que consulter (création refusée, 403). Dans `cabinet-demo`, il
   reste propriétaire et décide, après avoir donné son code.
7. **H-KIDS** : ses 51 fichiers de documents sont les mêmes avant et après,
   et son site a répondu tout du long.
8. **Restauration** : essayée sur la recette (voir plus haut).

Les deux entreprises de démonstration restent sur le serveur, avec leurs
accès dans `deploy/demo-recette/comptes.txt` (lisible par le compte du
serveur seul). Elles se suppriment avec `sh scripts/tenant.sh stop`, puis
`export` et `delete`, et leur fiche au portail par l'administration.
