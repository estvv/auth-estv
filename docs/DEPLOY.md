# CI/CD : déployer automatiquement

> Même fichier dans chaque projet estv : il se modifie dans `vps-manager-estv/templates`.
> Ce qui est propre à ce projet est dans `deploy/project.sh`.

Chaque push sur `main` :

1. **GitHub** lance les vérifications du projet (`deploy/test.sh`, s'il existe) puis construit les images Docker. Un échec s'arrête là.
2. **Le VPS** construit les images, pendant que le site actuel continue de tourner.
3. **Les données** sont sauvegardées (`backups/`, les 10 dernières ; certains projets font plus, voir `before_switch` dans `deploy/project.sh`).
4. **Bascule** : les nouveaux conteneurs démarrent.
5. **Contrôle** : `/health` doit répondre avec le bon commit. Sinon, retour automatique à la version précédente.

Les pull requests ne font que l'étape 1.

## Mise en place (une fois par projet)

1. **Pousser la CI/CD sur GitHub** : `git push`. Les vérifications se lancent, rien ne se déploie encore. Si le push est refusé avec « workflow scope » : `gh auth refresh -s workflow`.
2. **Lancer l'assistant** : `deploy/setup.sh`. Il te faut `gh` connecté (`gh auth login`) et ton accès SSH habituel au VPS. Il crée la clé, l'installe, enregistre les secrets et lance le premier déploiement. L'adresse du VPS est retenue pour les projets suivants.

La clé créée ne peut **que** lancer `deploy/deploy.sh` avec un commit de `main` (ligne `command="…",restrict` dans `authorized_keys`). Elle remplace l'ancienne clé root dans les secrets GitHub.

## Au quotidien

| | |
|---|---|
| Déployer | `git push` |
| Redéployer sans changement | `gh workflow run deploy.yml` |
| Suivre | `gh run watch` |
| Revenir en arrière | `git revert <commit> && git push` |
| Suspendre les déploiements | `gh variable set DEPLOY_ENABLED --body false` |
| Savoir ce qui est en ligne | `curl <site>/health` |
| Déployer depuis le VPS | `deploy/deploy.sh` (ou `make update`) |
| Lister les sauvegardes (VPS) | `deploy/restore.sh` |
| Restaurer (VPS) | `deploy/restore.sh <fichier>` |

Le retour automatique remet l'ancien **code**, pas les anciennes données : une mise à jour ne doit qu'ajouter (tables, colonnes, fichiers), jamais supprimer ni renommer, sinon l'ancien code ne saurait plus les lire.

Les sauvegardes restent sur le VPS : elles protègent d'une mauvaise mise à jour, pas de la perte du serveur.

## Ce qu'un projet doit fournir

- `deploy/project.sh` : son nom, ses services, d'où lire `/health`.
- `/health` qui répond `{"commit":"<APP_COMMIT>"}` : le conteneur reçoit `APP_COMMIT` par `docker-compose.yml`.
- `deploy/test.sh` (facultatif) : ses vérifications (types, tests).

## En cas de problème

| Message | Cause |
|---|---|
| `SSH_KEY manque` (ou autre) | secret ou variable absent : relance `deploy/setup.sh` |
| `Host key verification failed` | `VPS_KNOWN_HOSTS` faux, ou serveur réinstallé : relance `deploy/setup.sh` |
| `Permission denied (publickey)` | ligne absente de `authorized_keys`, ou mauvais `VPS_USER` |
| `Connection timed out` | pare-feu, ou mauvais port |
| `Des fichiers suivis ont été modifiés sur le VPS` | `git status` sur le VPS ; rien n'est écrasé |
| `Le VPS a des commits absents de GitHub` | quelqu'un a commité sur le VPS |
| `La nouvelle version ne répond pas` | `docker compose logs` sur le VPS ; l'ancienne version est revenue |

Pour retirer l'accès : enlève la ligne `<projet>-deploy` de `authorized_keys` sur le VPS.
