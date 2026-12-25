# Guide de branchement WhatsApp — une nouvelle entreprise

Ce guide sert à brancher l'API officielle WhatsApp Business (Cloud API de Meta) sur le cockpit d'une entreprise. Il faut compter une heure de travail, plus les délais de Meta : vérification de l'entreprise et approbation des modèles.

Les clés ne s'écrivent que dans le `.env` de l'entreprise sur le serveur, avec `scripts/set-secret.sh`. Elles ne vont jamais dans le code, dans un message, ni dans ce document.

## 1. Chez Meta (la direction de l'entreprise, ou Omar avec son accès)

1. **Business Manager** de l'entreprise : le créer s'il n'existe pas, puis lancer la **vérification de l'entreprise** (documents légaux). Sans elle, Meta limite les envois et le nombre de numéros.
2. Sur [developers.facebook.com](https://developers.facebook.com) : créer une application de type **Business** et y ajouter le produit **WhatsApp**.
3. **Le numéro** : un numéro dédié, ou le numéro actuel en **coexistence** avec l'application WhatsApp Business (six mois d'historique récupérés). C'est une décision de la direction. Commencer par le **numéro de test** que Meta fournit.
4. **Le jeton** : créer un **utilisateur système** dans le Business Manager, lui donner l'application et le compte WhatsApp, puis générer un **jeton permanent** avec les permissions `whatsapp_business_messaging` et `whatsapp_business_management`.
5. Relever :
   - l'**identifiant du numéro** (« Phone number ID », WhatsApp → Étape 1. Faites un essai) ;
   - l'**identifiant du compte WhatsApp Business** (« ID du compte de messagerie », sur la même page) ;
   - la **clé secrète de l'application** (Paramètres de l'application → Général).
6. **Pour un essai seulement** : « Générer un token », sur la page de l'étape 1, donne un jeton **temporaire**. Il suffit pour essayer, mais il expire vite : Le Gérant ne répond alors plus sur WhatsApp. Le remplacer par le jeton permanent avant le pilote. Avec le numéro de test, ajouter aussi dans **Destinataire** chaque téléphone qui doit recevoir des messages (cinq au plus).
7. **Les modèles de message**, à soumettre dès maintenant (Gestionnaire WhatsApp → Modèles de message) :
   - Catégorie **Utilitaire**, langue **Français**, par exemple `<entreprise>_message_en_attente` : « Bonjour {{1}}, <Entreprise> a un message pour vous concernant {{2}}. Répondez à ce message pour le recevoir. » (exemples demandés par Meta : « Mme Alami », « votre devis »).
   - Un modèle de rappel de tâche, sur le même principe, avant le pilote.

## 2. Sur le serveur (Omar, connecté en SSH)

Depuis `/opt/hkids`, pour l'entreprise `<slug>` :

```
sh scripts/set-secret.sh --file=deploy/tenants/<slug>/.env WHATSAPP_ACCESS_TOKEN
sh scripts/set-secret.sh --file=deploy/tenants/<slug>/.env WHATSAPP_APP_SECRET
sh scripts/set-secret.sh --file=deploy/tenants/<slug>/.env WHATSAPP_VERIFY_TOKEN
sh scripts/set-secret.sh --visible --file=deploy/tenants/<slug>/.env WHATSAPP_PHONE_NUMBER_ID
sh scripts/set-secret.sh --visible --file=deploy/tenants/<slug>/.env WHATSAPP_BUSINESS_ACCOUNT_ID
sh scripts/set-secret.sh --visible --file=deploy/tenants/<slug>/.env WHATSAPP_OWNER_NUMBERS
```

Chaque commande demande la valeur sans l'afficher (sauf avec `--visible`).

- `WHATSAPP_VERIFY_TOKEN` : une longue chaîne choisie au hasard. Elle sera retapée chez Meta à l'étape 3.
- `WHATSAPP_BUSINESS_ACCOUNT_ID` : Le Gérant s'en sert pour relier seul le compte à l'application, à chaque démarrage. Sans cette liaison, Meta n'envoie aucun message, et ne le dit nulle part.
- `WHATSAPP_OWNER_NUMBERS` : les numéros de la direction, chacun relié à l'identifiant de son compte du cockpit, par exemple `0661000001=sara, 0661000002=karim`. Un numéro relié à un compte peut valider avec le code de son application ; un numéro sans compte parle au Gérant, mais ne valide rien. Pour créer un compte : `sh scripts/tenant.sh user <slug> --id=sara --email=… --name=… --role=leader`, qui demande le mot de passe sans l'afficher.
- Une fois le modèle approuvé par Meta : `WHATSAPP_TEMPLATE_NAME` (son nom), et `WHATSAPP_TEMPLATE_LANGUAGE` (`fr` par défaut), tous deux avec `--visible`.
- `WHATSAPP_API_VERSION` : `v27.0` par défaut ; à ne changer que si Meta retire cette version. Une valeur plus ancienne laissée dans le `.env` l'emporte : la retirer (Meta retire `v21.0` le 21 janvier 2027).

Puis redémarrer le cockpit de l'entreprise :

```
sh scripts/tenant.sh stop <slug>
sh scripts/tenant.sh start <slug>
```

Les quatre premières clés sont indispensables. Il en manque une : le webhook reste fermé, et les messages partent comme avant, en ouvrant WhatsApp sur le téléphone. La vue WhatsApp du cockpit dit laquelle manque.

## 3. Le webhook, chez Meta

Dans l'application Meta → WhatsApp → **Étape 2. Configuration de la production** → **Configurer des webhooks** :

- URL de rappel (*Callback URL*) : `https://<slug>.legerant.ma/webhooks/whatsapp`. La vue WhatsApp du cockpit l'affiche aussi.
- Jeton de vérification : le même `WHATSAPP_VERIFY_TOKEN`.
- « Vérifier et enregistrer », puis s'abonner au champ **messages** dans la liste qui apparaît.

Puis passer l'application en mode **Live** (le bouton en haut de la page). En mode développement, Meta ne transmet que ses propres messages de test, pas les vrais. Meta demande d'abord une page de confidentialité : Paramètres de l'app → Général → **URL de Politique de confidentialité**, par exemple `https://legerant.ma/confidentialite`.

**Un vrai numéro** (pas celui de test) doit encore être enregistré auprès de Meta par une commande, avec un code PIN de 6 chiffres à garder : elle est dans [FICHE-BRANCHEMENT-HKIDS.md](FICHE-BRANCHEMENT-HKIDS.md), étape 5. Pour une autre entreprise, elle se lance dans le conteneur de son cockpit.

Chaque appel de Meta est vérifié avec la signature faite à partir de `WHATSAPP_APP_SECRET` ; un appel non signé est refusé.

## 4. Dans le cockpit (la direction)

Avant le premier devis, deux choses sans lesquelles aucun document ne se valide :

- **La fiche de l'entreprise** : Entreprise → Fiche et règles de vente. Il faut la raison sociale, l'adresse, l'ICE (15 chiffres), un e-mail ou un téléphone, la devise, le taux de TVA et les échéanciers de paiement. Tant qu'il manque quelque chose, un nombre orange reste à côté d'« Entreprise ». Des échéanciers enregistrés ici ne s'appliquent qu'après un redémarrage du cockpit.
- **Le code à 6 chiffres** : la personne se connecte une fois au cockpit avec son compte, active la double authentification avec Google Authenticator ou Microsoft Authenticator, et garde ses codes de secours. C'est ce code qui valide sur WhatsApp : « valide 123456 ».

Ensuite :

1. **WhatsApp** : le bandeau doit dire que le numéro est connecté. Le panneau **Numéros de l'entreprise** montre le numéro principal ; « Vérifier chez Meta » doit répondre avec le numéro et le nom approuvé.
2. **Entreprise → Droits** : décider qui, en plus de la direction, ouvre la messagerie WhatsApp de l'entreprise (par défaut, personne).
3. **Équipe IA** : sur la carte de chaque agent, **Relier** la personne qui reçoit ses tâches (nom, fonction, numéro WhatsApp).
4. **Amélioration → Mesure du pilote** : renseigner le coût d'une heure de travail administratif et les heures d'avant, puis confirmer les hypothèses.

## 5. Les essais avant d'ouvrir à l'équipe

Avec le numéro de test de Meta, puis le vrai numéro :

- La direction écrit « Bonjour » : le Gérant répond.
- La direction envoie un vocal : « J'ai compris : … », puis « oui ».
- La direction demande un devis : l'aperçu PDF arrive. « valide » sans code est refusé ; avec le code, le PDF définitif arrive.
- Une instruction en plusieurs tâches : elles apparaissent dans **Amélioration**, carte **Tâches**. Les réponses de l'équipe doivent correspondre aux carnets, sinon le message au client n'est pas écrit.
- Un agent prépare un message : il attend dans **Validations**, et part une fois validé.
- Un numéro qui n'est pas celui de la direction écrit : le message attend dans la vue WhatsApp, sans réponse automatique.
- **Tout arrêter** puis **Reprendre** (vue Équipe IA).
- **Journal des actions** : chaque essai y est, avec **Exporter**.

Le détail de chaque critère et des tests est dans [PLAN-DE-TESTS.md](PLAN-DE-TESTS.md).

## Un deuxième numéro

Dans le même compte WhatsApp Business : relever son identifiant chez Meta, puis **WhatsApp → Numéros → Ajouter un numéro** dans le cockpit. Le jeton reste celui du `.env`. Le cockpit accepte jusqu'à vingt numéros ; Meta en autorise moins tant que l'entreprise n'est pas vérifiée.

## En cas de problème

| Ce que dit le cockpit | Que faire |
| --- | --- |
| « Le jeton d'accès WhatsApp est refusé ou expiré » | Générer un nouveau jeton permanent (étape 1.4), le remettre avec `set-secret.sh`, puis redémarrer le cockpit. |
| Le Gérant ne répond plus, et le message reçu est bien dans la vue WhatsApp | Le plus souvent, le jeton temporaire a expiré : voir la ligne ci-dessus. Juste après une mise à jour, attendre une minute que le cockpit redémarre, puis réécrire. |
| « La fiche de l'entreprise est incomplète » | Compléter ce qui est nommé dans Entreprise → Fiche et règles de vente, puis valider de nouveau avec un nouveau code : le document attend toujours. |
| « Ce numéro n'est relié à aucun compte de la direction » | Relier le numéro à un compte dans `WHATSAPP_OWNER_NUMBERS` (étape 2), puis redémarrer le cockpit. |
| « Cette personne n'a pas écrit depuis plus de 24 h » | Normal : sans modèle approuvé, le message ne peut pas partir. Renseigner `WHATSAPP_TEMPLATE_NAME` une fois le modèle approuvé. |
| « Le message est peut-être parti » | La connexion a coupé pendant l'envoi. Regarder la conversation avant de renvoyer : le cockpit ne renvoie jamais tout seul. |
| Rien n'arrive dans le cockpit | Dans l'ordre : l'application est en mode **Live** ; le champ **messages** est abonné ; `WHATSAPP_BUSINESS_ACCOUNT_ID` est rempli et la vue WhatsApp ne signale pas de compte non relié ; l'URL de rappel et le jeton de vérification sont les bons. |
| « Le compte WhatsApp n'est pas relié à l'application chez Meta » | Vérifier l'identifiant du compte et les permissions du jeton (`whatsapp_business_management`), puis redémarrer le cockpit. |
| « Le compte OpenAI n'a plus de crédit ou est limité pour le moment » | WhatsApp marche : c'est la clé OpenAI de l'entreprise. Vérifier le crédit de son compte, ou que la clé est la bonne. |
| Aucun devis n'est préparé, « aucun échéancier de paiement n'est fixé » | Les régler dans le cockpit : Entreprise, Règles de vente. |
