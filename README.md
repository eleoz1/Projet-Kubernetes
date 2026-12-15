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
### Création du vrai Secret (obligatoire avant le déploiement)

Le mot de passe de la base n'est jamais dans le dépôt. Le Secret se crée à la main,
après le namespace et avant le reste :

```bash
kubectl apply -f k8s/00-namespace.yaml
kubectl create secret generic db-credentials -n taskboard --from-literal=DB_PASSWORD='<votre-mot-de-passe>'
```

Le fichier `k8s/11-secret.example.yaml` n'est qu'un modèle : tout y est en commentaire
et il n'est pas listé dans `kustomization.yaml`.

> Le mot de passe est figé dans le volume au premier démarrage de la base. Pour le changer
> ensuite, il faut supprimer le StatefulSet, le PVC `db-data-db-0` et le Secret, puis tout recréer
> (les données sont alors perdues).

### Rôle de chaque fichier

| Fichier | Rôle |
|---|---|
| `scripts/init.sql` | Script SQL source : table `tasks` et 3 tâches d'exemple |
| `k8s/00-namespace.yaml` | Namespace `taskboard` |
| `k8s/10-configmap.yaml` | ConfigMap `web-config` : configuration non sensible (hôte, port, nom de base, utilisateur) |
| `k8s/11-secret.example.yaml` | Modèle du Secret `db-credentials`, sans valeur |
| `k8s/12-db-init-configmap.yaml` | ConfigMap `db-init` : copie de `init.sql`, montée dans `/docker-entrypoint-initdb.d` |
| `k8s/20-db-statefulset.yaml` | StatefulSet `db` : PostgreSQL 16, PVC de 1 Gi, sondes, ressources |
| `k8s/21-db-service.yaml` | Service `db` de type ClusterIP, port 5432 |
| `k8s/22-db-networkpolicy.yaml` | NetworkPolicy (bonus) : seuls les Pods `tier: web` accèdent à la base |
| `k8s/kustomization.yaml` | Déploiement complet avec `kubectl apply -k k8s/` |

### Test de persistance (scénario T4)

```bash
kubectl exec -n taskboard db-0 -- psql -U taskboard -d taskboard -c "select * from tasks;"
kubectl delete pod db-0 -n taskboard
kubectl get pods -n taskboard -w
kubectl exec -n taskboard db-0 -- psql -U taskboard -d taskboard -c "select * from tasks;"
```

Le Pod `db-0` est recréé automatiquement, rattaché au même volume, et les tâches sont
toujours présentes.

### Isolation de la base (scénario T7)

```bash
kubectl get svc -n taskboard
```

Le Service `db` est de type `ClusterIP`, sans NodePort. La NetworkPolicy
(`minikube start --cni=calico` requis) bloque en plus tout Pod qui n'est pas `tier: web`.

## 10. Déploiement web et sécurité (Rayan)

## 11. Répartition du travail
