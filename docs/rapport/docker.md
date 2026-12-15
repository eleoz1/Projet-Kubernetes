# Rapport : conteneurisation (Léo)

## 1. Choix de l'image de base
`node:20-alpine` : image officielle, version fixée (jamais `latest`) pour la reproductibilité.
Alpine est une distribution minimale : l'image finale fait environ 150 Mo, dont environ 145 Mo viennent de l'image de base (Alpine 3.23.4 : 9 Mo, binaire Node 20.20.2 : 130 Mo, Yarn : 5,5 Mo). Le code et les dépendances de l'application ne pèsent que 5,6 Mo.
Limite : Node 20 est en fin de vie depuis avril 2026 ; imposé par le cahier des charges, il serait remplacé par une version LTS maintenue en production.

## 2. Intérêt du build multi-étapes
L'étape `deps` installe les dépendances de production (`npm ci --omit=dev`) ; l'image finale n'en récupère que `node_modules`. Aucun outil de build ni dépendance de développement ne se retrouve dans l'image finale (`docker history` ne montre aucun `RUN npm ci`). Le cache Docker est aussi mieux utilisé : `package*.json` est copié avant le code.

## 3. Utilisateur non-root
`USER node` (uid 1000) : si l'application est compromise, l'attaquant n'a pas les droits root dans le conteneur. L'uid fixe permet à Kubernetes de valider `runAsNonRoot: true`. Vérifié par `docker run --rm taskboard-web:1.0.0 whoami` qui affiche `node`.

## 4. .dockerignore et absence de secrets
Le fichier `app/.dockerignore` exclut du contexte de build :
- `node_modules` et `npm-debug.log` : les dépendances locales ne sont jamais copiées, elles sont réinstallées proprement dans l'image par `npm ci` ;
- `.git` et `.gitignore` : l'historique Git n'a rien à faire dans l'image ;
- `.env` et `.env.*` : les fichiers de variables d'environnement, qui peuvent contenir le mot de passe, ne peuvent pas se retrouver dans l'image ;
- `Dockerfile`, `.dockerignore` et `*.md` : fichiers inutiles à l'exécution.

Le code est copié fichier par fichier (pas de `COPY . .`). `docker history` ne montre aucun mot de passe : le mot de passe est fourni à l'exécution par variable d'environnement (`.env` en local, Secret Kubernetes dans le cluster).

## 5. Résultats de Trivy
L'analyse complète est dans `docs/trivy.md` (commande `trivy image --severity HIGH,CRITICAL taskboard-web:1.0.0`, gravités HIGH et CRITICAL seulement) :

| Cible | CRITICAL | HIGH | Total |
|---|---|---|---|
| Système Alpine 3.23.4 | 0 | 14 | 14 |
| Dépendances de l'application (`app/node_modules`) | 0 | 0 | 0 |
| npm embarqué dans l'image de base | 2 | 35 | 37 |
| **Total** | **2** | **49** | **51** |

Aucune vulnérabilité ne vient du code ni des dépendances de TaskBoard : elles viennent toutes de l'image de base `node:20-alpine` (paquets Alpine et npm fourni avec Node). Les 51 ont une version corrigée. Le conteneur n'exécute que `node server.js`, jamais npm, ce qui limite le risque réel.

Suite à cette analyse, le Dockerfile a été modifié (voir §7) : `apk upgrade --no-cache` récupère les correctifs des paquets Alpine, et npm/npx sont supprimés de l'image finale, puisqu'ils ne servent pas à l'exécution. Ce sont les mesures 2 et 3 recommandées dans `docs/trivy.md`. Le dépôt ne contient pas de nouvelle analyse Trivy faite après ces modifications.

## 6. Docker Compose
`compose.yaml` lance l'application et sa base en local avec `docker compose up --build` :
- **Service `db`** : image `postgres:16-alpine`. Le script `scripts/init.sql` est monté **en lecture seule** dans `/docker-entrypoint-initdb.d`, et donc exécuté au premier démarrage uniquement. Les données sont dans un **volume nommé** `db-data`, qui survit à `docker compose down` (il faut `down -v` pour le supprimer).
- **Healthcheck** : `pg_isready -U taskboard -d taskboard` toutes les 5 s (délai 3 s, 10 essais). Le service `web` déclare `depends_on: db: condition: service_healthy` : il ne démarre qu'une fois la base réellement prête à accepter des connexions, et pas seulement quand son conteneur est lancé.
- **Service `web`** : construit depuis `./app`, port 3000 publié sur l'hôte. Il reçoit les 6 variables d'environnement du contrat commun, avec `DB_HOST: db`, le nom du service résolu par le DNS du réseau Compose.
- **Mot de passe** : il vient du fichier `.env`, qui n'est pas commité, créé à partir de `.env.example` (valeur modèle `changeme`). La syntaxe `${DB_PASSWORD:?...}` fait échouer le lancement avec un message clair si la variable manque, au lieu de démarrer une base sans mot de passe.

## 7. Difficultés rencontrées
*Section rédigée par Adam à partir de l'historique Git de la branche `feat/docker`.*

- **Mot de passe de test dans `.env.example`** : la première version de `.env.example` (commit du 14/12) contenait un mot de passe de test au lieu d'une valeur modèle. Il a été remplacé par `changeme` dans le commit suivant (« Remise du placeholder changeme dans .env.example »). Ce mot de passe reste visible dans l'historique Git : il ne doit être utilisé dans aucun environnement réel.
- **Vulnérabilités trouvées par Trivy** : l'analyse a trouvé 51 vulnérabilités HIGH et CRITICAL dans l'image de base. Le Dockerfile a ensuite été corrigé (commit « Dockerfile : mise à jour des paquets Alpine et suppression de npm de l'image finale ») : ajout de `apk upgrade --no-cache` et suppression de npm et npx de l'image finale.