# API CampusConnect (ECES), contrat pour le frontend

Document destiné au développeur frontend. Il est complété au fil de la construction du backend : chaque module terminé ajoute sa section.

**Statut des modules**

| Module | Statut |
|---|---|
| Auth (inscription, connexion, sessions, mot de passe oublié) | Terminé |
| Filières (liste publique) | Terminé |
| Users : profil, modification, matières, profil d'un étudiant | Terminé |
| Abonnements (suivre, abonnés, abonnements) | Terminé |
| Annuaire et recherche multicritères | À venir |
| Posts, commentaires, likes, signalements | À venir |
| Groupes d'étude | À venir |
| Chat temps réel (Socket.io) et notifications | À venir |
| Suggestions | À venir |
| Administration | À venir |

---

## 1. Règles générales

### URL de base
- Développement : `http://localhost:4000/api`
- Production : à communiquer au déploiement.

### Format des échanges
- Corps des requêtes : JSON, avec l'en-tête `Content-Type: application/json`. Taille maximale : 100 Ko.
- **Tout champ non prévu est rejeté** (erreur 400 `VALIDATION_ERROR`). N'envoyez que les champs documentés.
- Les identifiants sont des chaînes (cuid). Les dates sont au format ISO 8601.

### Format des réponses

Succès :

```json
{ "success": true, "data": { } }
```

Erreur :

```json
{
  "success": false,
  "error": { "code": "CODE_STABLE", "message": "Message lisible", "details": { } }
}
```

- Le frontend doit se baser sur **`error.code`**, qui est stable. Le `message` est destiné à l'affichage et peut évoluer.
- Pour `VALIDATION_ERROR`, `details` contient les erreurs champ par champ : `{ "password": ["Le mot de passe doit contenir au moins une majuscule"] }`.

### Cookies et CORS (obligatoire)
- **Toutes les requêtes doivent inclure les cookies** : `fetch(url, { credentials: 'include' })`, ou `withCredentials: true` avec axios. Sans cela, la connexion ne fonctionnera pas.
- Les jetons sont dans des cookies **HttpOnly** : le JavaScript ne peut pas les lire, et ils ne sont **jamais** renvoyés dans le corps des réponses. Ne cherchez pas de jeton à stocker (ni `localStorage`, ni état global).
- Cookies posés par l'API :

| Cookie | Chemin | Durée | Rôle |
|---|---|---|---|
| `cc_access` | `/` | 15 minutes | Jeton d'accès |
| `cc_refresh` | `/api/auth` | 30 jours | Jeton de rafraîchissement |

- L'API n'accepte que **l'origine du frontend officiel** (variable `FRONTEND_URL` côté backend). Communiquez au backend l'adresse exacte de votre frontend (schéma, domaine, port) en développement et en production.
- Les cookies sont en `SameSite=Strict` : le frontend et l'API doivent être sur le **même site** (par exemple `localhost:3000` et `localhost:4000` en local, ou `app.exemple.cg` et `api.exemple.cg` en production). Si le déploiement impose des domaines différents, le réglage sera modifié côté backend : prévenez-nous.

### Codes d'erreur transverses

| Statut | Code | Signification et action |
|---|---|---|
| 400 | `VALIDATION_ERROR` | Données invalides : afficher `details` champ par champ |
| 400 | `INVALID_JSON` | Corps non valide : erreur de programmation |
| 401 | `UNAUTHORIZED` | Pas de session (ou cookie expiré) : tenter un rafraîchissement |
| 401 | `TOKEN_EXPIRED` | Jeton expiré : tenter un rafraîchissement |
| 401 | `INVALID_TOKEN` | Jeton invalide : rediriger vers la connexion |
| 403 | `EMAIL_NOT_VERIFIED` | Adresse non confirmée : rediriger vers la saisie du code |
| 403 | `ACCOUNT_SUSPENDED` | Compte suspendu temporairement : afficher un message |
| 403 | `ACCOUNT_BANNED` | Compte banni : afficher un message |
| 403 | `INSUFFICIENT_ROLE` | Droits insuffisants (routes admin) |
| 404 | `NOT_FOUND`, `ROUTE_NOT_FOUND` | Ressource ou route inexistante |
| 409 | `ALREADY_EXISTS`, `CONFLICT` | Doublon ou conflit |
| 413 | `PAYLOAD_TOO_LARGE` | Corps trop volumineux |
| 429 | `TOO_MANY_REQUESTS` | Limite de débit dépassée : afficher le message et patienter |
| 500 | `INTERNAL_ERROR` | Erreur serveur : message générique |

### Limites de débit (429)
Les compteurs sont par adresse IP, et par couple IP + e-mail pour les actions sensibles. Les en-têtes standard `RateLimit` sont renvoyés. Valeurs actuelles :

| Action | Limite |
|---|---|
| Ensemble de l'API | 2000 requêtes / 15 min / IP |
| Connexion | 10 échecs / 15 min / (IP + e-mail) |
| Saisie d'un code | 10 échecs / 15 min / (IP + e-mail) |
| Demande de code | 5 / heure / (IP + e-mail) |
| Inscription | 100 / heure / IP |

---

## 2. Gestion de la session (à implémenter une seule fois, dans le client HTTP)

Le cookie `cc_access` disparaît du navigateur après 15 minutes. Passé ce délai, le serveur ne reçoit plus de cookie et répond `401 UNAUTHORIZED`. Le frontend doit donc le traiter comme un jeton expiré.

Algorithme à placer dans un intercepteur de requêtes :

1. Une requête protégée renvoie **401 avec le code `UNAUTHORIZED` ou `TOKEN_EXPIRED`**.
2. Appeler `POST /api/auth/refresh` (sans corps).
3. Si le rafraîchissement réussit (200), **rejouer une seule fois** la requête d'origine.
4. Si le rafraîchissement échoue avec `INVALID_REFRESH_TOKEN`, ou si le code est `INVALID_TOKEN` : vider l'état utilisateur du frontend et rediriger vers la connexion.

Règles impératives :
- **Un seul rafraîchissement à la fois.** Si plusieurs requêtes échouent en même temps, elles doivent attendre le même appel de rafraîchissement (mutualisation d'une seule promesse). Cela évite d'envoyer plusieurs rafraîchissements simultanés.
- Si `POST /auth/refresh` répond `401 REFRESH_CONFLICT` (un autre onglet vient de rafraîchir), **ne pas déconnecter** : attendre environ 500 ms, puis rejouer la requête d'origine, car les nouveaux cookies sont déjà en place.
- Ne jamais rejouer une requête plus d'une fois, pour éviter les boucles.
- Au chargement de l'application, la connexion de l'utilisateur sera connue grâce à la route `GET /api/users/me` (module Users, à venir).

---

## 3. Module Auth, routes `/api/auth`

Toutes les routes sont en **POST**. Aucune ne nécessite d'être connecté.

### Règles de saisie

| Champ | Règle |
|---|---|
| `email` | Adresse valide, 254 caractères maximum. Espaces retirés et minuscules appliqués par l'API. |
| `password` | 10 à 128 caractères, au moins une minuscule, une majuscule et un chiffre |
| `firstName`, `lastName` | 1 à 50 caractères : lettres (accents inclus), espaces, tirets, apostrophes, points |
| `level` | `L1`, `L2`, `L3`, `M1` ou `M2` |
| `filiereId` | Identifiant d'une filière active (la liste sera fournie par le module Users) |
| `code` | Exactement 6 chiffres |

### Principe de réponse neutre
Pour protéger la vie privée des étudiants, **l'API ne révèle jamais si une adresse e-mail est déjà inscrite** : l'inscription, le renvoi de code et le mot de passe oublié répondent toujours la même chose. Les messages affichés doivent rester génériques, par exemple « Si cette adresse peut être utilisée, un code vient de lui être envoyé ».

### 3.1 `POST /api/auth/register`, inscription

Corps :

```json
{
  "email": "jean.dupont@exemple.cg",
  "password": "MotDePasse-2026",
  "firstName": "Jean",
  "lastName": "Dupont",
  "filiereId": "cm...",
  "level": "L1"
}
```

Réponse `202` :

```json
{ "success": true, "data": { "message": "Si cette adresse peut être utilisée, un code de confirmation vient de lui être envoyé." } }
```

Erreurs : `400 VALIDATION_ERROR`, `400 INVALID_FILIERE` (filière inexistante ou inactive), `429`.

Après la réponse, rediriger vers l'écran de saisie du code. Le compte est créé en statut « en attente » : il ne peut pas se connecter avant la confirmation.

### 3.2 `POST /api/auth/verify-email`, confirmation de l'adresse

Corps : `{ "email": "...", "code": "123456" }`

Réponse `200` : `{ "success": true, "data": { "message": "Adresse e-mail confirmée. Vous pouvez vous connecter." } }`

Erreurs : `400 INVALID_OTP`, `400 VALIDATION_ERROR`, `429`.

- `INVALID_OTP` couvre tous les échecs : code faux, expiré, déjà utilisé, ou adresse inconnue. Un seul message à afficher : « Code invalide ou expiré ».
- Un code est valable **15 minutes**, utilisable **une seule fois**, avec **5 essais maximum**. Au-delà, il faut en demander un nouveau.

### 3.3 `POST /api/auth/resend-otp`, renvoyer le code de confirmation

Corps : `{ "email": "..." }`. Réponse `200` toujours identique. Erreurs : `400 VALIDATION_ERROR`, `429`.

- Un nouveau code annule les précédents.
- Si un code vient d'être envoyé (moins de 60 secondes), la demande est ignorée sans erreur. **Le bouton « Renvoyer le code » doit donc être désactivé pendant 60 secondes** côté interface.

### 3.4 `POST /api/auth/login`, connexion

Corps : `{ "email": "...", "password": "..." }`

Réponse `200` (les cookies `cc_access` et `cc_refresh` sont posés) :

```json
{
  "success": true,
  "data": {
    "user": {
      "id": "cm...",
      "institutionId": "cm...",
      "email": "jean.dupont@exemple.cg",
      "firstName": "Jean",
      "lastName": "Dupont",
      "avatarUrl": null,
      "bio": null,
      "level": "L1",
      "isMentor": false,
      "role": "STUDENT",
      "filiere": { "id": "cm...", "name": "Informatique", "code": "INFO" }
    }
  }
}
```

Erreurs :

| Statut | Code | Action |
|---|---|---|
| 401 | `INVALID_CREDENTIALS` | « E-mail ou mot de passe incorrect » (même message dans les deux cas) |
| 403 | `EMAIL_NOT_VERIFIED` | Rediriger vers la saisie du code, avec un bouton de renvoi |
| 403 | `ACCOUNT_SUSPENDED` | Afficher le message |
| 403 | `ACCOUNT_BANNED` | Afficher le message |
| 400 | `VALIDATION_ERROR` | Afficher les erreurs de champ |
| 429 | `TOO_MANY_REQUESTS` | Afficher le message |

Le statut du compte (non confirmé, suspendu, banni) n'est révélé **qu'après un mot de passe correct**.

Rôles possibles : `STUDENT` ou `ADMIN`. L'interface d'administration ne doit être proposée qu'aux `ADMIN`, mais ce contrôle d'affichage ne remplace pas la vérification faite par l'API.

### 3.5 `POST /api/auth/refresh`, renouveler la session

Pas de corps. Le navigateur envoie automatiquement `cc_refresh`. Réponse `200` : de nouveaux cookies sont posés.

Erreurs :

| Statut | Code | Action |
|---|---|---|
| 401 | `INVALID_REFRESH_TOKEN` | Session terminée : rediriger vers la connexion |
| 401 | `REFRESH_CONFLICT` | Attendre ~500 ms et rejouer la requête d'origine (voir section 2) |
| 403 | `EMAIL_NOT_VERIFIED`, `ACCOUNT_SUSPENDED`, `ACCOUNT_BANNED` | Session terminée : afficher le message |

### 3.6 `POST /api/auth/logout`, déconnexion

Pas de corps. Répond toujours `200`, même sans session. Les cookies sont supprimés. Vider ensuite l'état utilisateur du frontend.

### 3.7 `POST /api/auth/forgot-password`, mot de passe oublié

Corps : `{ "email": "..." }`. Réponse `200` toujours identique. Erreurs : `400 VALIDATION_ERROR`, `429`.

Seuls les comptes actifs reçoivent un code. Rediriger vers l'écran de saisie du code et du nouveau mot de passe.

### 3.8 `POST /api/auth/reset-password`, nouveau mot de passe

Corps : `{ "email": "...", "code": "123456", "newPassword": "NouveauMotDePasse-2026" }`

Réponse `200` : `{ "success": true, "data": { "message": "Mot de passe modifié. Vous pouvez vous reconnecter." } }`

Erreurs : `400 INVALID_OTP`, `400 VALIDATION_ERROR`, `429`.

**Toutes les sessions de l'étudiant sont révoquées** (tous ses appareils). Rediriger vers la connexion.

---

## 4. Parcours à implémenter

1. **Inscription** : `register`, puis écran de code, puis `verify-email`, puis connexion.
2. **Connexion** : `login`, puis lecture de `data.user`.
3. **Compte non confirmé** : sur `EMAIL_NOT_VERIFIED`, proposer `resend-otp` puis `verify-email`.
4. **Mot de passe oublié** : `forgot-password`, puis `reset-password`, puis connexion.

---

## 5. Santé de l'API

`GET /api/health` renvoie `{ "success": true, "data": { "status": "ok" } }`. Utile pour vérifier que l'API est joignable.