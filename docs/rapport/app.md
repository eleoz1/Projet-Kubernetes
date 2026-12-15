# Partie Application (Adam)

## Choix de Node.js et Express

L'application TaskBoard est écrite en **Node.js 20** (version LTS) avec **Express 4** et le client PostgreSQL **`pg`**. Ce choix répond aux besoins du projet :

- **Légèreté** : trois dépendances seulement (`express`, `pg`, et `nodemon` en développement). L'image Docker reste petite et la surface d'attaque analysée par trivy est réduite.
- **Simplicité** : Express permet d'écrire une API REST et une page HTML en un seul fichier lisible, sans framework lourd ni étape de compilation.
- **Adapté aux conteneurs** : un processus Node démarre en moins d'une seconde, ce qui accélère les mises à jour progressives et les redémarrages de Pods.

## Structure du code

| Fichier | Rôle |
|---|---|
| `app/server.js` | Point d'entrée : routes, page d'accueil, sondes, gestionnaire d'erreurs, arrêt propre |
| `app/db.js` | Pool de connexions PostgreSQL et fonction `ping()` (`SELECT 1`) |
| `app/package.json`, `app/package-lock.json` | Dépendances, versions figées par le fichier de verrouillage |

Le pool (`db.js`) est limité à **5 connexions**, avec un délai de connexion de **3 s** : en cas de panne, l'application échoue vite au lieu de rester bloquée. Un gestionnaire `pool.on("error")` journalise les coupures de connexion (par exemple au redémarrage de la base) sans faire planter le processus.

## Routes

| Méthode | Route | Rôle |
|---|---|---|
| GET | `/` | Page HTML : liste, formulaire d'ajout, boutons Terminer/Rouvrir et Supprimer, nom du Pod |
| GET | `/api/tasks` | Liste des tâches (les plus récentes en premier) |
| POST | `/api/tasks` | Création → 201 |
| PUT | `/api/tasks/:id` | Modification de `titre` et/ou `terminee` → 200 |
| DELETE | `/api/tasks/:id` | Suppression → 204 |
| GET | `/healthz` | Sonde de vie |
| GET | `/readyz` | Sonde de disponibilité |

Les entrées sont validées : **400** si le titre est vide, si `terminee` n'est pas un booléen ou si l'id n'est pas un entier positif ; **404** si la tâche n'existe pas. Toutes les requêtes SQL sont **paramétrées** (`$1`, `$2`…), ce qui empêche les injections SQL. Sur la page HTML, tout texte venant de la base est **échappé**, ce qui empêche les attaques XSS. Le nom du Pod affiché sur la page (bonus APP-6) vient de la variable `HOSTNAME`, que Kubernetes remplit automatiquement : en rechargeant la page, on voit le Service répartir les requêtes entre les 2 réplicas.

## Deux sondes séparées : `/healthz` et `/readyz`

Les deux sondes répondent à deux questions différentes :

- **`/healthz` (livenessProbe)** : « le processus est-il vivant ? ». Elle répond toujours 200 **sans interroger la base**. Si elle échoue, Kubernetes **redémarre** le conteneur.
- **`/readyz` (readinessProbe)** : « le Pod peut-il servir des requêtes ? ». Elle exécute `SELECT 1` et renvoie **503** si la base est injoignable. Kubernetes **retire** alors le Pod des endpoints du Service, sans le redémarrer.

Si une seule sonde testait la base, une panne de PostgreSQL ferait redémarrer en boucle tous les Pods web (CrashLoopBackOff), alors que le problème ne vient pas d'eux, et le retour de la base serait retardé. Avec deux sondes séparées, les Pods web restent en vie et reviennent dans le Service dès que la base répond (scénario T6).

## Configuration par variables d'environnement

L'application ne lit que six variables : `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` et `APP_PORT`. Aucune valeur n'est écrite en dur (exigence APP-3). La **même image** fonctionne ainsi partout : avec Docker Compose en local, et dans Kubernetes, où les valeurs viennent du ConfigMap `web-config` et du Secret `db-credentials`. Le mot de passe n'apparaît jamais dans le code ni dans le dépôt.

## Arrêt propre

Avant de supprimer un Pod (mise à jour, réduction du nombre de réplicas, suppression : scénarios T5 et T9), Kubernetes envoie le signal `SIGTERM`. L'application arrête alors d'accepter de nouvelles connexions, laisse finir les requêtes en cours (`server.close()`), ferme le pool PostgreSQL (`pool.end()`) puis s'arrête avec le code 0. Si l'arrêt bloque, une sortie forcée a lieu au bout de 10 s, bien avant le `SIGKILL` que Kubernetes envoie après 30 s par défaut. Aucune requête n'est donc coupée net pendant une mise à jour.

## Problèmes trouvés aux tests et corrections

L'application a été testée en local avec un conteneur `postgres:16-alpine` initialisé par `scripts/init.sql` : toutes les routes, tous les cas d'erreur, et une panne de la base (`/readyz` passe à 503 pendant que `/healthz` reste à 200, puis retour automatique à 200). Deux problèmes ont été trouvés et corrigés :

1. **Body JSON invalide.** Une requête avec un body mal formé (par exemple `{oops`) renvoyait la page d'erreur HTML par défaut d'Express, avec **la pile d'appels et les chemins des fichiers du serveur**. C'est une fuite d'informations utiles à un attaquant. **Correction** : un gestionnaire d'erreurs Express renvoie maintenant `400 {"error":"body JSON invalide"}`, et un message générique pour les erreurs 5xx.
2. **Message d'erreur vide quand la base est injoignable.** Avec `DB_HOST=localhost`, Node essaie IPv6 puis IPv4 et renvoie une erreur combinée (`AggregateError`) dont le message est vide. L'API répondait donc `{"error":""}` et les journaux n'indiquaient rien. **Correction** : une fonction `messageErreur()` utilise le code de l'erreur quand le message est vide (`{"error":"ECONNREFUSED"}`).
