# Fiche du jour J — brancher WhatsApp sur H-KIDS

Cette fiche sert le jour où la carte SIM est là. Elle se suit dans l'ordre, une étape à la fois. Le guide général, pour les autres entreprises, est [GUIDE-BRANCHEMENT-WHATSAPP.md](GUIDE-BRANCHEMENT-WHATSAPP.md).

Règle à garder : les clés et les codes ne se collent dans aucun message, ni à Claude. Omar les tape lui-même chez Meta et sur le serveur.

## Avant de commencer

| Qui | Quoi |
| --- | --- |
| Hiba | Confirme : un **nouveau** numéro pour Le Gérant ; le numéro actuel de H-KIDS ne change pas. |
| Hiba ou Omar | La carte SIM, au nom de H-KIDS de préférence. Elle reçoit les SMS et les appels, y compris de l'étranger. **WhatsApp n'est jamais installé dessus.** |
| Hiba | Est d'accord pour la clé permanente (étape 3). |
| Hiba | Ajoute la carte bancaire de H-KIDS chez Meta (étape 7). |
| Hiba | Dans le cockpit H-KIDS : la fiche de l'entreprise est complète (aucun nombre orange à côté d'« Entreprise ») et son compte a la double authentification. |

## Ce que cela coûte

Prix lus sur le site officiel de Meta le 25/12/2026, pour un destinataire au Maroc. À relire le jour J.

| Message envoyé | Prix |
| --- | --- |
| Réponse à quelqu'un qui a écrit il y a moins de 24 h | 1 000 gratuites par mois et par numéro, puis 0,0230 $ chacune |
| Rappel ou suivi envoyé en premier (modèle « Utilitaire ») | 0,0230 $ chacun, dès le premier |
| Publicité (modèle « Marketing ») | 0,0414 $ chacune |
| Message reçu | gratuit |

Les réponses à Hiba et à l'équipe comptent dans les 1 000. Sans carte bancaire, Meta n'envoie plus de réponses une fois les 1 000 passées. L'intelligence artificielle est payée à part.

Sources : [tarifs de Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing) et [calculateur par pays](https://whatsappbusiness.com/products/platform-pricing/).

## Étape 1 — Mettre le cockpit en arrêt (Hiba, ou Omar avec son compte)

Cockpit H-KIDS → **Équipe IA** → **Tout arrêter**.

Pourquoi : dès que WhatsApp est branché, les rappels de tâches et de devis partent tout seuls vers les vraies personnes reliées aux agents. Avec l'arrêt, ils attendent la fin des essais. Le Gérant répond quand même à la direction, et une anomalie grave est quand même signalée à la direction.

## Étape 2 — Ajouter le numéro chez Meta (Omar)

Application « H KIDS Cockpit » → WhatsApp → ajouter un numéro de téléphone.

1. Nom affiché : **H-KIDS**. Meta l'examine. Si Meta demande une devise, choisir le dollar (USD) : le dirham n'est pas proposé, et la devise ne se change plus ensuite.
2. Taper le numéro de la carte SIM, puis le code reçu par SMS ou par appel.
3. Choisir ce nouveau numéro dans la liste, et noter les deux identifiants affichés (ils ne sont pas secrets) : **identifiant du numéro** et **identifiant du compte WhatsApp**. Ce ne sont plus ceux du numéro de test.

## Étape 3 — Créer la clé permanente (Omar, avec l'accord de Hiba)

Paramètres du portefeuille H KIDS → Utilisateurs système → créer un utilisateur, lui donner l'application **et** le compte WhatsApp du nouveau numéro. Puis générer la clé, sans date d'expiration, avec `whatsapp_business_messaging` et `whatsapp_business_management`.

Meta ne la montre qu'une fois : la garder ouverte pour l'étape 4.

## Étape 4 — Enregistrer les réglages sur le serveur (Omar)

D'abord, l'identifiant du compte de Hiba dans le cockpit (colonne `id`) :

```powershell
ssh -i "$env:USERPROFILE\.ssh\hkids-oracle-new" ubuntu@82.70.224.89 'cd /opt/hkids/deploy && echo ''select format($$select id, name, role, status from %I order by name$$, $$User$$) \gexec'' | docker compose exec -T db psql -U hkids -d hkids'
```

Puis six réglages. Chaque commande demande la valeur :

1. La clé permanente de l'étape 3 :

```powershell
ssh -t -i "$env:USERPROFILE\.ssh\hkids-oracle-new" ubuntu@82.70.224.89 'cd /opt/hkids && sh scripts/set-secret.sh WHATSAPP_ACCESS_TOKEN'
```

2. La clé secrète de l'application (Paramètres de l'application → Général) :

```powershell
ssh -t -i "$env:USERPROFILE\.ssh\hkids-oracle-new" ubuntu@82.70.224.89 'cd /opt/hkids && sh scripts/set-secret.sh WHATSAPP_APP_SECRET'
```

3. Un mot de passe long, inventé, à retaper à l'étape 6 :

```powershell
ssh -t -i "$env:USERPROFILE\.ssh\hkids-oracle-new" ubuntu@82.70.224.89 'cd /opt/hkids && sh scripts/set-secret.sh WHATSAPP_VERIFY_TOKEN'
```

4. L'identifiant du numéro :

```powershell
ssh -t -i "$env:USERPROFILE\.ssh\hkids-oracle-new" ubuntu@82.70.224.89 'cd /opt/hkids && sh scripts/set-secret.sh --visible WHATSAPP_PHONE_NUMBER_ID'
```

5. L'identifiant du compte WhatsApp :

```powershell
ssh -t -i "$env:USERPROFILE\.ssh\hkids-oracle-new" ubuntu@82.70.224.89 'cd /opt/hkids && sh scripts/set-secret.sh --visible WHATSAPP_BUSINESS_ACCOUNT_ID'
```

6. Le numéro personnel de Hiba, relié à son compte, sous la forme `06XXXXXXXX=identifiant` :

```powershell
ssh -t -i "$env:USERPROFILE\.ssh\hkids-oracle-new" ubuntu@82.70.224.89 'cd /opt/hkids && sh scripts/set-secret.sh --visible WHATSAPP_OWNER_NUMBERS'
```

Enfin, relancer le cockpit pour qu'il lise ces réglages (environ une minute) :

```powershell
ssh -i "$env:USERPROFILE\.ssh\hkids-oracle-new" ubuntu@82.70.224.89 'cd /opt/hkids/deploy && docker compose up -d app'
```

## Étape 5 — Activer le numéro (Omar)

Ajouter le numéro ne suffit pas : Meta demande de l'enregistrer par une commande. Choisir un code PIN de 6 chiffres et le garder dans un endroit sûr, avec Hiba : Meta le redemande pour changer ou retirer le numéro.

```powershell
ssh -t -i "$env:USERPROFILE\.ssh\hkids-oracle-new" ubuntu@82.70.224.89 'cd /opt/hkids/deploy && echo Code PIN de 6 chiffres : && read -rs PIN && printf %s $PIN | docker compose exec -T app node -e ''const e=process.env;fetch(`https://graph.facebook.com/v27.0/${e.WHATSAPP_PHONE_NUMBER_ID}/register`,{method:`POST`,headers:{authorization:`Bearer ${e.WHATSAPP_ACCESS_TOKEN}`,[`content-type`]:`application/json`},body:JSON.stringify({messaging_product:`whatsapp`,pin:require(`fs`).readFileSync(0,`utf8`).trim()})}).then(r=>r.json()).then(r=>console.log(r.success?`Numero active`:`Refus de Meta : ${r.error?.message}`))'''
```

Réponse attendue : « Numero active ». Ne pas insister en cas de refus : Meta bloque pendant 72 heures après dix essais.

## Étape 6 — Diriger les messages vers H-KIDS (Omar)

Application Meta → WhatsApp → Étape 2. Configuration de la production → Configurer des webhooks :

- URL de rappel : `https://hkids.legerant.ma/webhooks/whatsapp`
- Jeton de vérification : le mot de passe inventé à l'étape 4.
- « Vérifier et enregistrer », puis contrôler que le champ **messages** est toujours abonné.

L'application n'a qu'une adresse : à partir de là, l'entreprise d'essai `recette` ne reçoit plus les messages du numéro de test. C'est normal.

## Étape 7 — La carte bancaire (Hiba elle-même)

Meta → Centre de facturation → le compte WhatsApp du nouveau numéro → ajouter un moyen de paiement. Hiba tape sa carte elle-même. Relire les prix ensemble avant. Les essais peuvent se faire sans la carte, dans les 1 000 réponses gratuites.

## Étape 8 — Les essais (Hiba avec son téléphone, Omar à côté)

1. Cockpit → WhatsApp : aucun avertissement, et **Vérifier chez Meta** donne le bon numéro.
2. Hiba écrit « Bonjour » au nouveau numéro : Le Gérant répond.
3. Un vocal : « J'ai compris : … », puis « oui ».
4. Un devis d'essai : l'aperçu arrive, « valide » sans code est refusé. Terminer par **« annule »** : valider créerait un vrai devis, avec un vrai numéro, dans les documents de H-KIDS.
5. Un autre téléphone écrit : le message attend dans la vue WhatsApp, sans réponse automatique.
6. **Avant de reprendre** : Équipe IA → vérifier la personne et le numéro reliés à chaque agent, et prévenir ces personnes.
7. Équipe IA → **Reprendre**.

## Si quelque chose ne va pas

Du plus simple au plus fort :

1. **Suspendre** : cockpit → WhatsApp → Numéros de l'entreprise → Suspendre. L'effet est immédiat : ce qui arrive est gardé, rien ne part. **Reprendre** remet en marche.
2. **Déconnecter**, au même endroit : le numéro n'est plus utilisé. **Rebrancher** revient en arrière.
3. **Si une clé a pu être vue par quelqu'un** : la révoquer chez Meta (utilisateur système), en créer une autre, refaire la première commande de l'étape 4 puis relancer le cockpit.

Le reste du cockpit continue de marcher dans tous les cas, et le numéro actuel de H-KIDS n'est jamais touché.

## Ce qui n'a pas encore été essayé pour de vrai

- L'étape 5 : la commande suit la documentation de Meta, mais le numéro de test n'en avait pas besoin.
- Un vrai client qui écrit et reçoit une réponse.
- Un message envoyé en premier, plus de 24 h après le dernier message de la personne : il faut un modèle approuvé par Meta (guide général, étape 1.7).
