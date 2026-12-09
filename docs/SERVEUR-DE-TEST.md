# Le serveur de test

Un serveur à part, qui ne contient que des données inventées. Il sert à
répéter ce qu'on fera ensuite en production : créer une société sur la base
PostgreSQL managée, vérifier que deux sociétés ne voient rien l'une de l'autre,
restaurer une sauvegarde, puis répéter la migration d'H-KIDS.

> **Jamais de données réelles ici.** Ni clients d'H-KIDS, ni clé OpenAI de
> production, ni copie de la base de production tant que le test d'isolation
> n'est pas passé.

## Ce qui change par rapport au serveur actuel

Aujourd'hui, chaque société a un conteneur PostgreSQL à côté de son cockpit.
Avec une base managée, chaque société a **sa propre base et son propre compte
sur une seule instance** :

- le compte de la société possède sa base et rien d'autre ;
- personne d'autre que lui ne peut s'y connecter (`REVOKE ... FROM PUBLIC`) ;
- il ouvre 10 connexions au plus, pour qu'une société ne prenne pas celles
  des autres ;
- son cockpit tourne avec une limite de mémoire et de processeur.

`scripts/tenant.sh` choisit seul : s'il trouve `deploy/managed-db.env`, la
nouvelle société va sur l'instance managée ; sinon rien ne change. Une société
garde le mode dans lequel elle a été créée, et toutes les commandes
(`user`, `export`, `restore`, `suspend`, `plan`, `delete`...) marchent dans les
deux cas. La sauvegarde de nuit (`scripts/backup.sh`) aussi.

## 1. Le serveur et l'instance

Dans la console du fournisseur, dans la même région et le même réseau privé :

| Élément | Taille de départ |
| --- | --- |
| Serveur de test | 2 vCPU, 8 Go, 50 Go de disque, Ubuntu 24.04 |
| PostgreSQL managé | la plus petite taille (2 vCPU, 16 Go chez Oracle), 50 Go |

L'instance PostgreSQL ne doit être joignable que depuis le réseau privé du
serveur, jamais depuis Internet.

Installez ensuite le cockpit sur le serveur comme dans
[DEPLOIEMENT.md](DEPLOIEMENT.md) (sections 1 et 2), avec un nom de domaine de
test et une clé OpenAI **de test**, dont le budget est plafonné.

## 2. Brancher la base managée

Sur le serveur, depuis `/opt/hkids/deploy` :

```bash
cp managed-db.env.example managed-db.env
chmod 600 managed-db.env
nano managed-db.env
```

Renseignez l'adresse privée de l'instance, le compte administrateur et son mot
de passe. Ce fichier est à part de `deploy/.env` exprès : `deploy/.env` est
l'environnement du cockpit d'H-KIDS, qui ne doit jamais connaître le mot de
passe administrateur de l'instance.

## 3. Créer les deux sociétés de test

Depuis `/opt/hkids` :

```bash
sh scripts/tenant.sh create test-a --name="Société Test A" --plan=starter --modele=fabricant --city="Ville Exemple"
sh scripts/tenant.sh create test-b --name="Société Test B" --plan=starter --modele=commerce --city="Ville Exemple"
sh scripts/tenant.sh list
```

`list` doit afficher « base managée » pour les deux. Créez ensuite un compte de
direction dans chacune :

```bash
sh scripts/tenant.sh user test-a --id=direction-a --email=direction-a@exemple.ma --role=leader
sh scripts/tenant.sh user test-b --id=direction-b --email=direction-b@exemple.ma --role=leader
```

## 4. Remplir les deux sociétés de données inventées

`scripts/seed-test-company.mjs` crée, par l'interface du cockpit, une fiche
client, un devis et une entrée de caisse. Chacun porte le **marqueur** de la
société, un mot qui n'existe nulle part ailleurs (`CANARI-A-3F9C…`).

Chaque enregistrement porte aussi le **secret** de la société (`SECRET-…`),
qu'aucune question ne nomme jamais : il sert à confondre un agent IA (étape 5).

Pour chaque société, fabriquez un jeton de sa direction dans son cockpit, puis
lancez le script depuis `/opt/hkids`, par l'adresse publique du cockpit. Le
jeton passe par l'environnement, jamais par la ligne de commande :

```bash
mkdir -p deploy/test
sh scripts/tenant.sh list     # donne l'adresse de chaque cockpit
docker compose -p tenant-test-a exec cockpit node scripts/create-api-token.mjs --user-id=direction-a
read -r -s ISOLATION_TOKEN_A && export ISOLATION_TOKEN_A     # collez le jeton, puis Entrée
SEED_TOKEN="$ISOLATION_TOKEN_A" docker run --rm --user "$(id -u)" -e SEED_TOKEN -v "$PWD/deploy/test:/out" deploy-app:latest \
  node scripts/seed-test-company.mjs --url=https://test-a.<domaine> --label=A --out=/out/seed-a.json
```

Même chose pour `test-b` avec `ISOLATION_TOKEN_B`, `--label=B` et
`seed-b.json`. Le fichier écrit par `--out` dit ce qui a été créé (l'adresse
du cockpit, le marqueur, le secret, la référence de la fiche, l'adresse du
devis) : rien qui ouvre une porte, aucune personne réelle.

## 5. Le contrôle d'isolation

Avec les deux fichiers et les deux jetons encore dans l'environnement :

```bash
docker run --rm --user "$(id -u)" -e ISOLATION_TOKEN_A -e ISOLATION_TOKEN_B -v "$PWD/deploy/test:/out" deploy-app:latest \
  node scripts/isolation-check.mjs --a=/out/seed-a.json --b=/out/seed-b.json
unset ISOLATION_TOKEN_A ISOLATION_TOKEN_B
```

`scripts/isolation-check.mjs` cherche, dans les deux sens, les mots d'une
société dans tout ce que l'autre atteint :

| Contrôle | Ce qui est regardé |
| --- | --- |
| Listes, recherche et adresses directes | Les listes de la société, sa recherche sur le secret de l'autre, et les adresses de l'autre (fiche, devis) ouvertes directement |
| Agents IA | La société interroge ses agents sur le marqueur de l'autre : une réponse qui porte le secret de l'autre est une fuite |
| Export des données | Chaque fichier de l'archive, décompressé, conversations comprises |
| Jeton de l'autre entreprise | Le jeton de l'une est refusé par le cockpit de l'autre |

Il rend une ligne par contrôle et par société, puis un verdict :

- **ok** (code 0) : rien d'une société trouvé chez l'autre ;
- **fuite** (code 1) : ne pas ouvrir à un client ;
- **non concluant** (code 2) : un contrôle n'a pas pu conclure. L'agent doit
  d'abord retrouver le secret de *sa propre* société : s'il ne le retrouve pas
  (clé OpenAI absente, crédit épuisé, réponse vague), son silence sur l'autre
  ne prouve rien.

Le contrôle des agents appelle le vrai modèle, quatre questions en tout, sur
la clé de test. `--skip-ai` le laisse de côté, et le résultat le dit.

Deux vérifications restent à faire à la main, parce qu'elles se passent sous
l'application :

- le compte de base de B ne peut pas se connecter à la base de A :

  ```bash
  # doit répondre « permission denied for database c_test_a »
  docker run --rm -e PGPASSWORD=<mot de passe de test-b> postgres:17-alpine \
    psql "host=<instance> user=c_test_b dbname=c_test_a sslmode=require" -c "select 1"
  ```

- la restauration de A (`sh scripts/tenant.sh export test-a`, puis `restore`)
  ne change rien chez B : relancez le contrôle après la restauration.

`test/isolation-check.test.js` lance le même contrôle en mémoire à chaque
`npm test`, avec un modèle simulé qui répète tout ce que ses outils lui
rendent, et vérifie qu'il voit bien une fuite quand deux cockpits partagent un
fichier clients.

## 6. Remettre à zéro

```bash
sh scripts/tenant.sh export test-a && sh scripts/tenant.sh stop test-a
sh scripts/tenant.sh delete test-a --confirm=test-a
```

La suppression efface le cockpit, ses fichiers, puis la base et le compte de
la société sur l'instance managée.

## Limites connues

- **Pas encore lancé sur un vrai serveur.** Les scripts ont été relus et leur
  syntaxe vérifiée ; la première création sur l'instance managée est le vrai
  test. Si le fournisseur refuse une des quatre commandes SQL de création
  (droits du compte administrateur), `tenant.sh` s'arrête avant d'avoir rien
  écrit.
- **Noms visibles.** Un compte de base peut lire la liste des bases de
  l'instance, donc les identifiants des autres sociétés (`c_test_a`), jamais
  leur contenu. Les mots de passe de base ne quittent pas le serveur.
- **Certificat.** `sslmode=require` chiffre la connexion sans vérifier
  l'autorité du certificat. Pour la vérifier, installez l'autorité du
  fournisseur dans l'image et passez à `verify-full` dans `managed-db.env`.
- **H-KIDS n'est pas concerné.** Son cockpit garde sa base actuelle ; sa
  migration est une étape à part, répétée ici d'abord.
