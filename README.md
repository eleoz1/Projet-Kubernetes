# TaskBoard - Conteneurisation et orchestration (Docker & Kubernetes)

Équipe : Adam, Léo, Soubikcha, Rayan.

## 1. Prérequis et versions

## 2. Arborescence

## 3. Lancement local (Docker Compose)
## 3. Lancement local (Docker Compose)

Prérequis : Docker et Docker Compose.

1. Créer le fichier `.env` depuis le modèle, puis remplacer `changeme` par un mot de passe de votre choix :
   ```bash
   cp .env.example .env
   ```
   (PowerShell : `Copy-Item .env.example .env`). Le fichier `.env` n'est jamais commité.
2. Lancer l'application et la base :
   ```bash
   docker compose up --build
   ```
3. Ouvrir http://localhost:3000. Vérifications : `curl http://localhost:3000/healthz` et `curl http://localhost:3000/readyz`.
4. Arrêter : `docker compose down` (ajouter `-v` pour supprimer aussi les données).

## 4. Déploiement Kubernetes

## 5. Scénarios de validation T1 à T9

## 6. Nettoyage

## 7. Application (Adam)

## 8. Docker (Léo)
## 8. Docker (Léo)

### Build de l'image versionnée
```bash
docker build -t taskboard-web:1.0.0 ./app
```
L'image est basée sur `node:20-alpine`, en build multi-étapes, et s'exécute avec l'utilisateur non-root `node` (uid 1000) sur le port 3000.

### Chargement dans le cluster minikube
```bash
minikube image load taskboard-web:1.0.0
```
Le Deployment utilise `imagePullPolicy: IfNotPresent` : l'image doit donc être chargée avant `kubectl apply`.

### Préparation de la version 1.1.0 (scénario T9)
```bash
docker tag taskboard-web:1.0.0 taskboard-web:1.1.0
minikube image load taskboard-web:1.1.0
```
Puis lancer la mise à jour progressive :
```bash
kubectl set image deployment/web web=taskboard-web:1.1.0 -n taskboard
kubectl rollout status deployment/web -n taskboard
kubectl rollout undo deployment/web -n taskboard   # retour arrière
```

### Vérifications de l'image
- `docker run --rm taskboard-web:1.0.0 whoami` affiche `node`.
- `docker history --no-trunc taskboard-web:1.0.0` ne montre aucun secret.
- Analyse de vulnérabilités : voir `docs/trivy.md`.

## 9. Base de données (Soubikcha)

## 10. Déploiement web et sécurité (Rayan)

## 11. Répartition du travail
