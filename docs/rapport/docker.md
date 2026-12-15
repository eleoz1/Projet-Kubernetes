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
[Lister les exclusions : node_modules, .git, .env, *.md...] Le code est copié fichier par fichier (pas de `COPY . .`). `docker history` ne montre aucun mot de passe : le mot de passe est fourni à l'exécution par variable d'environnement (`.env` en local, Secret Kubernetes dans le cluster).

## 5. Résultats de Trivy
[Résumé des vulnérabilités, renvoi vers docs/trivy.md]

## 6. Docker Compose
[Healthcheck pg_isready + depends_on service_healthy ; volume nommé ; script init.sql monté en lecture seule]

## 7. Difficultés rencontrées
[Tes vraies difficultés : par exemple le mot de passe de test à ne pas commiter dans .env.example, l'attente du code d'Adam pour tester le build, etc.]