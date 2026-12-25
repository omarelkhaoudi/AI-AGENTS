# Guide de branchement Facebook et Instagram — une entreprise

Ce guide branche la Page Facebook de l'entreprise et son compte Instagram professionnel sur son cockpit, par l'API officielle de Meta (Graph API, « Instagram API with Facebook Login »). Il faut compter une heure de travail. Il faut ajouter les délais de Meta si l'examen de l'application est demandé (voir l'étape 1.6).

Ce qui marche une fois branché :
- les messages privés et les commentaires arrivent dans le cockpit ;
- le Community Manager prépare les réponses ;
- le Marketing prépare les publications ;
- **rien ne part sans une personne**, dans « Validations », quel que soit le niveau d'autonomie.

Sans branchement, tout se prépare dans le cockpit, mais rien n'est envoyé.

Les clés ne s'écrivent que dans le `.env` de l'entreprise sur le serveur, avec `scripts/set-secret.sh`. Elles ne vont jamais dans le code, dans un message, ni dans ce document.

## 1. Chez Meta (la direction de l'entreprise, ou Omar avec son accès)

1. **Le compte Instagram** doit être un compte **professionnel** (Entreprise ou Créateur). Il faut le **relier à la Page Facebook** de l'entreprise : paramètres de la Page → Comptes liés → Instagram, ou depuis l'application Instagram.
2. **Le portefeuille d'entreprise** (Business Manager) doit contenir la Page et le compte Instagram. C'est le même portefeuille que pour WhatsApp, s'il existe déjà.
3. Sur [developers.facebook.com](https://developers.facebook.com), dans l'application **Business** de l'entreprise (la même que pour WhatsApp, si elle existe), ajouter :
   - le cas d'usage **Instagram**, version « API avec connexion Facebook » ;
   - le cas d'usage **Messenger**.
4. **Les autorisations** à ajouter à l'application :
   - Page : `pages_show_list`, `pages_manage_metadata`, `pages_messaging`, `pages_read_engagement`, `pages_read_user_engagement`, `pages_manage_posts`, `pages_manage_engagement` ;
   - Instagram : `instagram_basic`, `instagram_manage_messages`, `instagram_manage_comments`, `instagram_content_publish` ;
   - `business_management`, que Meta demande en plus pour les messages.
5. **Le jeton** : dans le portefeuille, créer un **utilisateur système**, puis lui confier l'application, la Page et le compte Instagram. Générer un **jeton de Page longue durée**, avec les autorisations de l'étape 4.
6. **L'examen de l'application** (*App Review*) :
   - Meta n'exige ni l'examen ni la vérification de l'entreprise quand l'application ne sert qu'à **sa propre Page**. C'est le cas ici : chaque entreprise a son application, ou H-KIDS seule.
   - Si Meta refuse une autorisation à l'essai, il faut demander l'**accès avancé**. Il passe par l'examen et la vérification de l'entreprise : description, vidéo de l'écran, et préciser « boîte de réception personnalisée ».
   - Une application qui servirait plusieurs entreprises à la fois demanderait toujours l'examen. Ce n'est pas le montage prévu.
7. **Passer l'application en mode « Publié »** (*Live*). En mode développement, Meta ne transmet que les messages des personnes qui ont un rôle sur l'application. C'est utile pour les premiers essais (étape 5), mais pas pour les vrais clients.
8. Relever :
   - l'**identifiant de la Page** (paramètres de la Page → À propos, ou l'outil Graph API Explorer) ;
   - l'**identifiant du compte Instagram professionnel**, dans le Graph API Explorer : `GET {id-de-la-page}?fields=instagram_business_account` ;
   - la **clé secrète de l'application** (Paramètres de l'application → Général).

## 2. Sur le serveur (Omar, connecté en SSH)

Depuis `/opt/hkids`, pour l'entreprise `<slug>` :

```
sh scripts/set-secret.sh --file=deploy/tenants/<slug>/.env META_PAGE_ACCESS_TOKEN
sh scripts/set-secret.sh --file=deploy/tenants/<slug>/.env META_APP_SECRET
sh scripts/set-secret.sh --file=deploy/tenants/<slug>/.env META_VERIFY_TOKEN
sh scripts/set-secret.sh --visible --file=deploy/tenants/<slug>/.env META_PAGE_ID
sh scripts/set-secret.sh --visible --file=deploy/tenants/<slug>/.env META_INSTAGRAM_ID
```

Chaque commande demande la valeur sans l'afficher, sauf avec `--visible`.

- `META_VERIFY_TOKEN` : une longue chaîne choisie au hasard, différente de celle de WhatsApp. Il faudra la retaper chez Meta à l'étape 3.
- `META_INSTAGRAM_ID` est facultatif : sans lui, seule la Page Facebook est branchée.
- `META_API_VERSION` : `v27.0` par défaut. Il ne faut la changer que si Meta retire cette version.

Puis redémarrer le cockpit de l'entreprise :

```
sh scripts/tenant.sh stop <slug>
sh scripts/tenant.sh start <slug>
```

Les quatre clés `META_PAGE_ID`, `META_PAGE_ACCESS_TOKEN`, `META_VERIFY_TOKEN` et `META_APP_SECRET` sont indispensables. S'il en manque une, le webhook reste fermé et rien ne part.

## 3. Le webhook, chez Meta

Dans l'application Meta → **Webhooks** :

- URL de rappel (*Callback URL*) : `https://<slug>.legerant.ma/webhooks/meta`.
- Jeton de vérification : le même `META_VERIFY_TOKEN`.
- Objet **Page** : s'abonner aux champs **messages** et **feed** (les commentaires de la Page arrivent par `feed`).
- Objet **Instagram** : s'abonner aux champs **messages** et **comments**.

La Page doit aussi être **abonnée à l'application**, sinon Meta n'envoie rien, même si le webhook est bien déclaré. **Le cockpit le fait lui-même à chaque démarrage**, avec le jeton de la Page (champs `messages` et `feed`). S'il échoue, il l'écrit à la direction sur le fil de l'équipe, avec la raison donnée par Meta : le plus souvent, il manque l'autorisation `pages_manage_metadata` au jeton. Après un nouveau jeton, redémarrer le cockpit suffit.

Chaque appel de Meta est vérifié avec une signature faite à partir de `META_APP_SECRET`. Un appel non signé est refusé.

## 4. Dans le cockpit (la direction)

1. **Vérifier le jeton** : demander au Gérant « Donne-moi les statistiques de nos réseaux ». Le Marketing lit chez Meta les abonnés de la Page et du compte Instagram, et leurs dernières publications : si ces chiffres arrivent, le jeton marche. Le cockpit n'a pas d'écran dédié aux réseaux : les messages reçus passent par le Community Manager, et ses réponses par « Validations ».
2. **Entreprise → Droits** : décider qui, en plus de la direction, lit et traite les réseaux (module « Réseaux sociaux »).
3. **Équipe IA** : vérifier les consignes du Community Manager et du Marketing (ton, ce qu'ils ne promettent jamais).

## 5. Les essais avant d'ouvrir au public

D'abord en mode développement, avec un compte qui a un rôle sur l'application :

- **Un message privé Instagram** : envoyé depuis un compte de test, il arrive dans le cockpit. Le Community Manager prépare la réponse, qui attend dans **Validations**. **Modifier** puis **Valider** : la réponse part, avec la mention loi 09-08 au premier message.
- **Un commentaire** sous une publication de la Page, puis sous une publication Instagram : il arrive, et la réponse validée apparaît sous le commentaire.
- **Une publication** : le Marketing la prépare pour une heure proche. Validée, elle part à son heure. Instagram exige une photo JPEG à une adresse publique en https.
- **Refuser** une réponse : rien ne part.
- **Tout arrêter** (Équipe IA) : une publication validée attend, puis **Reprendre** la laisse partir.
- **Journal des actions** : chaque réponse et chaque publication y est, avec son canal et son résultat.
- **La fiche client** de la personne de test : **Tous les échanges** montre son message Instagram et la réponse.

Puis passer l'application en mode « Publié », et refaire un message privé depuis un compte sans rôle.

## En cas de problème

| Ce que dit le cockpit | Que faire |
| --- | --- |
| « La personne a écrit il y a plus de 24 heures » | C'est la règle de Meta : une réponse par message privé n'est possible que dans les 24 h qui suivent le dernier message de la personne. Répondre depuis l'application Instagram ou Facebook, ou attendre qu'elle réécrive. |
| « Meta a refusé la demande » avec un code de permission | Il manque une autorisation au jeton (étape 1.4), ou il faut l'accès avancé (étape 1.6). Générer un nouveau jeton, le remettre avec `set-secret.sh`, puis redémarrer le cockpit. |
| « Aucun compte Instagram n'est relié » | Il manque `META_INSTAGRAM_ID` : le relever (étape 1.8), puis le mettre avec `set-secret.sh --visible`. |
| « Instagram exige une photo à une adresse publique https » | Une publication Instagram doit avoir une photo JPEG en ligne. Facebook accepte un texte seul. |
| Rien n'arrive dans le cockpit | Dans l'ordre : l'URL de rappel et le jeton de vérification (étape 3), les champs abonnés, le message d'échec de l'abonnement de la Page sur le fil de l'équipe, puis le mode de l'application. En mode développement, seuls les comptes qui ont un rôle sont transmis. |
