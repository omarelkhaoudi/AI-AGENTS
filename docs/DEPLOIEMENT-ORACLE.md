# Mettre le cockpit H-KIDS en ligne gratuitement (Oracle Cloud)

Le cockpit sur un serveur Oracle **gratuit à vie** (« Always Free »), allumé
24 h/24, en HTTPS, avec un identifiant et un mot de passe par personne. Hiba,
Omar et l'équipe l'ouvrent depuis n'importe quel ordinateur ou téléphone.

Comptez **1 h 30** la première fois. Seule la clé OpenAI reste payante.

## Ce qu'il faut avant de commencer

- Une **carte bancaire** : Oracle la demande pour vérifier l'identité (un petit
  montant peut être bloqué puis rendu ; rien n'est facturé tant qu'on reste
  dans l'offre gratuite).
- Une adresse email et un téléphone.
- La **clé OpenAI** (celle du fichier `.env` du PC).
- Ce PC Windows, avec PowerShell (ssh et scp y sont déjà).

## 1. Créer le compte Oracle Cloud

1. Allez sur <https://www.oracle.com/cloud/free/> → **Start for free**.
2. Remplissez le formulaire. **Région d'origine** (« Home Region ») : prenez la
   plus proche, par exemple **Spain Central (Madrid)** ou **France South
   (Marseille)**. Elle ne peut plus être changée ensuite.
3. Validez l'email, le téléphone et la carte. L'ouverture du compte peut
   prendre de quelques minutes à quelques heures.

## 2. Créer le serveur

Dans la console Oracle : menu ☰ → **Compute** → **Instances** → **Create instance**.

| Réglage | Valeur |
| --- | --- |
| Name | `hkids-cockpit` |
| Image | **Canonical Ubuntu 24.04** (bouton « Change image ») |
| Shape | **Ampere** → `VM.Standard.A1.Flex`, **2 OCPU**, **12 Go** de mémoire (gratuit jusqu'à 4 OCPU / 24 Go) |
| Networking | « Create new virtual cloud network », sous-réseau **public**, **Assign a public IPv4 address** coché |
| Add SSH keys | **Generate a key pair for me** → **Save private key** |
| Boot volume | laisser 50 Go (gratuit jusqu'à 200 Go) |

Rangez la clé privée téléchargée dans `C:\Users\<vous>\.ssh\hkids-oracle.key`.
**Ne la perdez pas** : c'est la seule façon d'entrer sur le serveur.

Cliquez **Create**. Quand l'instance est **Running**, notez son **Public IP
address** (par exemple `152.67.xx.xx`).

> « Out of capacity for shape VM.Standard.A1.Flex » : les serveurs Ampere
> gratuits sont parfois tous pris. Réessayez plus tard, ou changez de
> « Availability domain » dans le formulaire.

## 3. Ouvrir les ports du site (80 et 443)

Sur la page de l'instance : **Primary VNIC** → le lien du **Subnet** →
**Security Lists** → **Default Security List** → **Add Ingress Rules**. Ajoutez
deux règles :

| Source CIDR | IP Protocol | Destination Port Range |
| --- | --- | --- |
| `0.0.0.0/0` | TCP | `80` |
| `0.0.0.0/0` | TCP | `443` |

(Le port 22, pour SSH, est déjà ouvert.)

## 4. Une adresse gratuite pour le cockpit (DuckDNS)

Le certificat HTTPS demande un nom, pas seulement une adresse IP.

1. Allez sur <https://www.duckdns.org>, connectez-vous (Google ou GitHub).
2. Créez un sous-domaine, par exemple `hkids-cockpit` →
   `hkids-cockpit.duckdns.org`.
3. Dans **current ip**, mettez l'adresse IP publique du serveur → **update ip**.

Si H-KIDS a déjà un nom de domaine (par exemple `hkids.ma`), créez plutôt un
enregistrement **A** `cockpit.hkids.ma` → l'IP du serveur, chez le registraire.

## 5. Installer le cockpit sur le serveur

Dans PowerShell, sur ce PC (remplacez l'IP) :

```powershell
icacls "$env:USERPROFILE\.ssh\hkids-oracle.key" /inheritance:r /grant:r "$($env:USERNAME):R"
ssh -i "$env:USERPROFILE\.ssh\hkids-oracle.key" ubuntu@152.67.xx.xx
```

(La première commande protège la clé : sans elle, ssh la refuse. À la
question « Are you sure you want to continue connecting », tapez `yes`.)

Une fois connecté au serveur, une seule commande installe tout (Docker, le
pare-feu, le cockpit) :

```bash
curl -fsSL https://raw.githubusercontent.com/omarelkhaoudi/AI-AGENTS/main/scripts/oracle-setup.sh | sh
```

Puis, comme elle le demande à la fin :

```bash
exit
```

Reconnectez-vous (même commande `ssh` qu'avant), et renseignez l'adresse et la
clé OpenAI :

```bash
nano /opt/hkids/deploy/.env
```

- `DOMAIN="hkids-cockpit.duckdns.org"` (votre adresse, sans `https://`) ;
- `OPENAI_API_KEY="..."` (la clé OpenAI).

Le mot de passe de la base est déjà rempli. Enregistrez : **Ctrl+O**, Entrée,
puis **Ctrl+X**. Démarrez :

```bash
cd /opt/hkids/deploy
docker compose up -d --build
docker compose ps
```

La première fois, la construction prend 5 à 10 minutes. Les trois services
`db`, `app` et `caddy` doivent être `Up`. Ouvrez
`https://hkids-cockpit.duckdns.org` : l'écran de connexion s'affiche.

## 6. Créer les comptes

Un compte par personne ; le mot de passe est demandé à l'écran (10 caractères
au moins) :

```bash
docker compose exec app npm run auth:create-user -- --id=hiba --name="Hiba" --email=hiba@exemple.ma --role=leader
docker compose exec app npm run auth:create-user -- --id=omar --name="Omar" --email=omar@exemple.ma --role=leader
```

Les rôles et la suite : [DEPLOIEMENT.md, section 2](DEPLOIEMENT.md#2-créer-les-comptes).
Pour une personne absente : `--provisoire` et un mot de passe provisoire donné
de vive voix ; elle choisit le sien à sa première connexion.

### Double authentification

Elle est **obligatoire pour la direction** (`DIRECTION_TWO_FACTOR`, actif par
défaut en production) : à sa première connexion, un compte de la direction ne
voit que la fenêtre d'activation, et ne peut pas la désactiver ensuite. Les
autres comptes l'activent s'ils le souhaitent, une fois connectés : bouton
bouclier à côté de son nom → **Activer** → scanner le QR code avec Google Authenticator ou
Microsoft Authenticator → taper le code affiché. Dix **codes de secours** sont
montrés une seule fois : à garder sur papier. Ensuite, la connexion demande le
mot de passe puis le code à 6 chiffres de l'application (ou un code de secours,
valable une fois). La désactiver demande le mot de passe et un code.

Téléphone **et** codes de secours perdus : sur le serveur, l'administrateur la
coupe pour ce compte, puis la personne la réactive depuis le cockpit.

```bash
docker compose exec app npm run auth:reset-2fa -- --id=hiba
```

## 7. Reprendre les données du PC de Hiba

Sans cette étape, la numérotation des devis et des bons repartirait de zéro.
Sur le PC qui a les vraies données, dans PowerShell, dans le dossier du projet :

```powershell
ssh -i "$env:USERPROFILE\.ssh\hkids-oracle.key" ubuntu@152.67.xx.xx "mkdir -p /opt/hkids/import"
scp -i "$env:USERPROFILE\.ssh\hkids-oracle.key" -r "assets/documents/generated" "data" ubuntu@152.67.xx.xx:/opt/hkids/import/
```

Puis sur le serveur :

```bash
cd /opt/hkids/deploy
docker compose cp ../import/generated/. app:/app/assets/documents/generated/
docker compose cp ../import/data/. app:/app/data/
docker compose exec -u root app chown -R node:node /app/assets/documents/generated /app/data
docker compose restart app
rm -rf ../import
```

Vérifiez en demandant au Director : « quel est le prochain numéro de bon de
commande ? » : le même que sur le PC.

## 8. Sauvegardes automatiques

Chaque nuit à 3 h (heure du serveur, UTC), la base, les documents, les données
et les dossiers clients, dans `deploy/backups/<date>/`. Les 30 dernières sont
gardées :

```bash
crontab -e
```

Ajoutez la ligne :

```
0 3 * * * cd /opt/hkids/deploy && mkdir -p backups && sh ../scripts/backup.sh >> backups/backup.log 2>&1
```

Une sauvegarde sur le même serveur ne protège pas d'une panne du serveur : un PC
qui a la clé SSH en garde une copie. Une seule fois, depuis le dossier du
projet sur ce PC :

```powershell
powershell -ExecutionPolicy Bypass -File scripts\copier-sauvegardes.ps1 -Installer
```

Une tâche planifiée Windows (« H-KIDS - copie des sauvegardes ») copie alors
chaque jour à midi, ou dès que le PC est allumé, les sauvegardes qu'il n'a pas
encore dans `Documents\Sauvegardes H-KIDS`, et y garde les 90 dernières. Chaque
copie écrit une ligne dans `copie.log`, « OK » ou « ERREUR ». Si votre serveur a
une autre adresse, ajoutez `-Serveur ubuntu@votre-adresse`.

**Une seconde copie, sans dépendre d'un PC allumé** : chaque sauvegarde est
aussi chiffrée (AES-256) et envoyée dans un compartiment (« bucket ») du
stockage objet Oracle, inclus dans l'offre gratuite. Une seule fois :

1. Console Oracle → **Stockage** → **Object Storage** → **Créer un
   compartiment** (nom : `hkids-sauvegardes`, niveau Standard).
2. Dans ce compartiment → **Demandes pré-authentifiées** → **Créer** : cible
   « Compartiment », accès « Autoriser la lecture et l'écriture des objets »,
   expiration lointaine (par exemple dans 5 ans). Copiez l'adresse affichée
   (elle n'est montrée qu'une fois).
3. Sur le serveur, dans `/opt/hkids/deploy` :

```bash
openssl rand -base64 32 > backup-passphrase && chmod 600 backup-passphrase
cp ../scripts/backup-offsite.env.example backup-offsite.env && chmod 600 backup-offsite.env
nano backup-offsite.env   # collez l'adresse dans BACKUP_OFFSITE_URL
cat backup-passphrase     # recopiez cette phrase et gardez-la hors du serveur
```

Sans la phrase, les copies du compartiment sont illisibles : gardez-la avec les
codes de secours, pas seulement sur le serveur. Le journal `backup.log` dit
chaque nuit « copie hors serveur envoyée » ou « ÉCHEC ».

**Tester la restauration chaque mois** (le cahier des charges le demande) : le
script remonte la dernière sauvegarde (celle du compartiment quand il est
réglé, téléchargée et déchiffrée) de H-KIDS, du portail et de chaque entreprise
cliente en marche. Chaque base est remontée dans un PostgreSQL temporaire, sans
réseau et supprimé à la fin, puis comparée table par table avec la base en
service, qui est seulement lue. Les archives sont lues aussi :

```
0 4 1 * * cd /opt/hkids/deploy && sh ../scripts/restore-test.sh >> backups/restore-test.log 2>&1
```

À la main : `sh ../scripts/restore-test.sh`. Il donne une ligne par entreprise,
puis finit par « restauration réussie », ou par « ÉCHEC » dès qu'une seule ne se
restaure pas ou manque dans la sauvegarde. Une entreprise arrêtée n'est plus
sauvegardée : il le dit, avec la date de sa dernière sauvegarde.

**Restaurer** une sauvegarde, sur le serveur, depuis `/opt/hkids/deploy` (cela
remplace les données actuelles : faites d'abord une sauvegarde de l'état
présent avec `sh ../scripts/backup.sh`) :

```bash
b=backups/2026-11-13_0300   # le dossier à restaurer
docker compose exec -T db pg_restore -U hkids -d hkids --clean --if-exists --no-owner < $b/base.dump
docker compose exec -T app tar -xzf - -C /app/assets/documents < $b/documents.tar.gz
docker compose exec -T app tar -xzf - -C /app < $b/data.tar.gz
docker compose exec -T app tar -xzf - -C /app < $b/archive.tar.gz
docker compose restart app
```

## 9. Mettre à jour

Après chaque nouveauté poussée sur GitHub :

```bash
cd /opt/hkids && git pull
cd deploy && docker compose build && docker compose up -d
```

Construire d'abord, démarrer ensuite : le portail utilise l'image du cockpit
sans la construire lui-même. Avec `docker compose up -d --build` en une seule
commande, le cockpit passe à la nouvelle version mais le portail reste sur la
précédente (constaté en production en décembre 2026) ; un second
`docker compose up -d` le rattrape. La sortie doit montrer
`deploy-app-1 Started` et `deploy-portal-1 Started`.

Les données, les documents et les dossiers clients sont dans des volumes
Docker : une mise à jour ne les touche pas.

S'il y a des entreprises clientes (section 10), passez-les aussi à la nouvelle
version :

```bash
cd /opt/hkids && sh scripts/tenant.sh upgrade
```

## 10. Entreprises clientes (SaaS)

Chaque entreprise cliente a son propre cockpit sur le même serveur, à côté de
celui d'H-KIDS. Il est entièrement séparé : sa propre base de données, ses
documents, ses données, ses réglages et sa propre adresse. Seuls l'image de
l'application et le Caddy d'H-KIDS (le HTTPS) sont communs. Chaque cockpit
client prend environ 110 Mo de mémoire.

**Créer une entreprise**, depuis `/opt/hkids` :

```bash
sh scripts/tenant.sh create atelier-exemple --name="Atelier Exemple" --plan=starter --modele=fabricant --city="Fès" --leaders="Sara" --activity="menuiserie sur mesure" --address="12 rue Exemple|Fès" --email=contact@exemple.ma --phone=0500000000 --legal="ICE ... - IF ... - RC ..."
```

- `--modele` est obligatoire : l'équipe d'agents de départ, selon le métier
  (`fabricant`, `commerce`, `restaurant`, `services` ou `agence`). L'offre
  décide combien de ces agents sont ouverts ; la direction les active ou les
  retire ensuite dans « Équipe IA ». Une entreprise créée avant cette option
  garde l'équipe `fabricant` ; pour en changer, ajoutez
  `HKIDS_TEAM_TEMPLATE=<modèle>` à son `.env` puis relancez-la.
- L'adresse est `atelier-exemple.<domaine d'H-KIDS>` (les sous-adresses DuckDNS
  pointent déjà sur le serveur). Une autre adresse se donne avec
  `--domain=...`.
- Ses échéanciers de paiement se donnent avec `--payment-plans`, le premier
  étant le standard, les échéanciers séparés par « | », les versements par
  « ; » : `--payment-plans="50 % à la commande ; 50 % à la livraison | 100 % à
  la commande"`. Les déclencheurs reconnus sont « à la commande », « avant
  livraison », « à la livraison » et « après installation ». Un échéancier qui
  ne fait pas 100 % empêche le cockpit de démarrer, avec la raison. Sans
  l'option, l'entreprise reçoit ceux d'H-KIDS (60/20/20 et ses exceptions).
- Ses fichiers de documents portent son nom court en capitales
  (`devis_ATELIEREX_1_….pdf`) au lieu de `HKIDS`.
- Le certificat HTTPS est obtenu automatiquement à la première visite.
- Les réglages sont dans `deploy/tenants/atelier-exemple/.env`, lisible par ce
  compte uniquement. Les clés WhatsApp et Meta propres à l'entreprise y vont
  aussi. Après une modification, relancez avec
  `sh scripts/tenant.sh start atelier-exemple`.
- Ce qui n'est pas donné reste vide sur les documents : rien d'H-KIDS n'est
  repris (ni adresse, ni ICE, ni logo, ni règles commerciales).
- Logo : déposez un JPEG dans le volume de données de l'entreprise et
  décommentez `HKIDS_LOGO_PATH=/app/data/logo.jpg` dans son `.env`.

**Créer le compte de sa direction.** Le mot de passe est tapé au clavier
(connexion `ssh -t`) :

```bash
sh scripts/tenant.sh user atelier-exemple --id=sara --email=sara@exemple.ma --name="Sara" --role=leader
```

**Les offres** (`--plan`). Les prix sont les hypothèses du cahier des charges,
à tester :

| Offre | Prix indicatif | Utilisateurs | Budget IA inclus |
| --- | --- | --- | --- |
| `starter` | 499 DH / mois | 3 | 15 $ / mois, le Director s'arrête au-delà |
| `business` | 1 499 DH / mois | 10 | 60 $ / mois, le Director s'arrête au-delà |
| `enterprise` | à partir de 3 999 DH / mois | illimités | aucun plafond |

- Un compte de plus que l'offre ne le permet est refusé.
- `HKIDS_AI_BUDGET_USD` dans le `.env` de l'entreprise remplace le budget de
  l'offre.
- L'offre est affichée dans **Équipe IA**, au-dessus du coût de l'IA.

**Les autres commandes :**

- `sh scripts/tenant.sh list` : les entreprises, leur adresse, leur offre et
  si elles tournent.
- `sh scripts/tenant.sh export atelier-exemple` : toutes ses données (base,
  documents, données, dossiers) en une archive, dans `deploy/exports/`.
- `sh scripts/tenant.sh stop atelier-exemple` : le cockpit s'arrête, ses données
  sont gardées. `start` le relance.
- `sh scripts/tenant.sh suspend atelier-exemple` : abonnement impayé, son
  cockpit passe en lecture seule (consulter et exporter, rien modifier).
  `resume` le réactive. La vue **Abonnements** du cockpit H-KIDS propose cette
  commande après 30 jours de retard.
- `sh scripts/tenant.sh delete atelier-exemple --confirm=atelier-exemple` :
  suppression définitive, encadrée par trois verrous.
  1. L'entreprise est arrêtée (`stop`).
  2. Un export de moins de 7 jours est dans `deploy/exports/` : faites-le
     pendant qu'elle tourne, puis remettez l'archive à l'entreprise. Ses pièces
     comptables sont à garder dix ans (loi n° 9-88).
  3. Son identifiant est retapé dans `--confirm`.

  Le cockpit, la base, les fichiers et les réglages sont effacés. L'export
  reste ; effacez-le une fois remis. Chaque suppression est notée dans
  `deploy/tenants-supprimees.log`.

**Facturer l'abonnement.** Ajoutez l'entreprise dans la vue **Abonnements** du
cockpit H-KIDS, avec le même identifiant que pour `tenant.sh create`, son nom
légal et l'adresse de son siège. Ses factures mensuelles y sont préparées le
1er de chaque mois, à émettre par la direction.

**Sauvegardes.** La sauvegarde de nuit (section 8) prend aussi chaque
entreprise en marche, dans `backups/<date>/tenants/<entreprise>/`.

**Limites actuelles.**

- Les échéanciers de paiement acceptés sur les documents restent ceux
  d'H-KIDS (60/20/20 et ses exceptions).
- Les noms des fichiers générés gardent le préfixe `HKIDS`.
- L'IA passe par la clé OpenAI du service. Son coût est plafonné par le budget
  de l'offre.

## 11. Passer à un nom de domaine à soi

La plateforme a démarré sur une adresse gratuite (`…duckdns.org`). Le jour où
elle a son nom de domaine (par exemple `exemple.ma`), tout change d'adresse en
une commande : le portail, le cockpit de H-KIDS et celui de chaque entreprise.

1. **Chez le registraire**, dans la gestion DNS du domaine, deux
   enregistrements **A** vers l'adresse IP du serveur : `@` (le domaine
   lui-même) et `*` (toutes les adresses en `quelquechose.exemple.ma`).
2. **Sur le serveur**, à jour (section 9), d'abord la vérification, qui n'écrit
   rien et dit si le DNS est prêt :

   ```sh
   cd /opt/hkids
   sh scripts/change-domain.sh --portal=exemple.ma --cockpit=hkids.exemple.ma --companies=exemple.ma --check
   ```

3. Puis la même commande sans `--check`. Elle garde une copie de chaque
   réglage (`.env.avant-<date>`), écrit les nouvelles adresses, les donne au
   portail et relance le tout. Elle refuse de commencer tant qu'un nouveau nom
   ne mène pas au serveur.

Ensuite :

- chacun se reconnecte une fois, à la nouvelle adresse ;
- les anciennes adresses renvoient vers les nouvelles, et reçoivent encore les
  webhooks (WhatsApp, Meta, Stripe) : changez leur adresse chez ces
  fournisseurs, là où une entreprise en a ;
- les prochaines entreprises naissent en `<identifiant>.exemple.ma`
  (`TENANT_BASE_DOMAIN` dans `deploy/.env`) ;
- pour revenir en arrière, la commande donne à la fin celle qui remet les
  anciens noms.

## Ce qui change pour Hiba

- Elle ouvre le cockpit à son adresse (`https://…duckdns.org`) avec son email
  et son mot de passe, depuis son PC ou son téléphone (sur le téléphone :
  « Ajouter à l'écran d'accueil »). Le raccourci « H-KIDS Cockpit » du Bureau
  n'est plus nécessaire.
- Les dossiers clients ne sont plus sur son Bureau mais sur le serveur. Elle
  retrouve chaque document dans **Documents → Registre des documents** (bouton
  « Ouvrir le PDF ») ou en le demandant au Director, et « Exporter en Excel »
  télécharge le registre.

## À savoir

- **Serveur inactif repris par Oracle.** Oracle peut récupérer un serveur
  gratuit qui ne travaille presque pas pendant 7 jours. Pour l'éviter, passez
  le compte en **Pay As You Go** (menu ☰ → Billing → Upgrade) : on reste
  gratuit tant qu'on ne dépasse pas les limites « Always Free », et le serveur
  n'est plus repris. Mettez aussi une **alerte de budget** à 1 € (Billing →
  Budgets) pour être prévenu au moindre centime.
- **Données personnelles (loi 09-08).** Les données des clients sont alors
  hébergées hors du Maroc. Vérifiez auprès de la CNDP la déclaration à faire
  pour ce transfert avant d'y mettre les vraies données.
- **Sécurité.** HTTPS, mots de passe, limite des essais de connexion : voir
  [DEPLOIEMENT.md, « Sécurité »](DEPLOIEMENT.md#sécurité-ce-qui-est-en-place).
  La clé `hkids-oracle.key` donne accès au serveur : gardez-la pour vous.
- **WhatsApp.** Une fois le cockpit en ligne, le numéro WhatsApp Business peut
  être branché : ses clés `WHATSAPP_*` vont dans `deploy/.env`.
