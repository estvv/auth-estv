# auth-estv

Connexion unique des apps estv : un seul compte, une seule page de connexion (https://auth.estv.fr) pour piano, learn, music, notes, todo, bookmarks, calendar et news.

## Comment ça marche

1. Une app sans session renvoie le navigateur sur `https://auth.estv.fr/login?next=<page>`.
2. Après connexion, auth-estv pose le cookie `estv_session` (`HttpOnly`, `Secure`, `Domain=estv.fr`) : toutes les apps le reçoivent.
3. Le backend de chaque app demande à auth-estv, par le réseau Docker, à qui il appartient : `GET http://auth-backend-estv:8080/internal/session?app=notes`. La réponse est gardée 30 s.
4. Chaque compte ouvre les apps cochées par l'admin ; un admin les ouvre toutes.

`/internal` n'est jamais servi au public (nginx répond 404).

## Brancher une app

Copier tel quel :

| Fichier | Dans l'app |
|---|---|
| `clients/sso.ts` | `backend/src/auth/sso.ts` (Express) |
| `clients/sso.go` | à côté de `main.go` (Go) |
| `clients/sso-frontend.ts` | `frontend/src/lib/sso.ts` |

Backend : `app.use('/api', sso('<app>'))` puis `requireSso` sur les routes protégées. Frontend : `redirectIfSignedOut(res)` sur chaque réponse de l'API, et `logoutUrl()` pour le bouton « Se déconnecter ».

En dev (hors production), `AUTH_DEV_USER=estv` dans l'environnement du backend de l'app connecte d'office ce compte admin, sans auth-estv.

Nouvelle app : l'ajouter à `backend/src/apps.ts`.

## Comptes

Sur https://auth.estv.fr/admin (admin), ou en ligne de commande sur le VPS :

```bash
docker exec auth-backend-estv node dist/scripts/users.js create estv --admin
docker exec auth-backend-estv node dist/scripts/users.js create ami --apps piano,music
docker exec auth-backend-estv node dist/scripts/users.js list | reset <u> | grant <u> <app>… | revoke <u> <app>…
```

Un mot de passe généré (création, réinitialisation) doit être changé à la première connexion.

Reprendre les comptes existants de piano, learn et music (une fois, sur le VPS), en deux temps :

```bash
deploy/migrate-accounts.sh plan    # écrit ~/estv-accounts.tsv : chaque compte de chaque app
nano ~/estv-accounts.tsv           # dernière colonne : le compte estv (même nom = même personne)
deploy/migrate-accounts.sh apply   # sauvegarde, renomme dans les apps si besoin, crée les comptes
```

Les mots de passe sont gardés (pour un compte fusionné : celui de la première ligne). Un nom différent dans la dernière colonne renomme aussi le compte dans l'app, qui retrouve ainsi ses données. Sauvegardes dans `~/estv-accounts-backups/`. Relancer ne refait que ce qui manque.

## Dev

```bash
make dev          # docker compose + override : http://127.0.0.1:8097
npm run dev:backend   # ou sans Docker : :3020
npm run dev:frontend  # :5180
npm test
```

Déploiement : voir [docs/DEPLOY.md](docs/DEPLOY.md).
