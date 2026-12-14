# TaskBoard - Conteneurisation et orchestration (Docker & Kubernetes)

Équipe : Adam, Léo, Soubikcha, Rayan.

## 1. Prérequis et versions

Le déploiement a été testé sur un cluster local **minikube** (driver Docker) sous Windows.

| Outil | Commande de vérification | Version utilisée |
|---|---|---|
| Docker | `docker version` | _à compléter_ |
| minikube | `minikube version` | _à compléter_ |
| kubectl | `kubectl version` | _à compléter (client et serveur)_ |
| Git | `git --version` | _à compléter_ |

- kubectl doit être dans la même version mineure que le cluster (à une version près).
- Ressources conseillées pour minikube : 2 CPU et 4 Go de RAM.
- Bonus Ingress (K8S-8) : `minikube addons enable ingress`.
- Bonus HPA (K8S-9) : `minikube addons enable metrics-server`.

## 2. Arborescence

```
Projet-Kubernetes/
|-- app/                          # code source Node.js (Adam) + Dockerfile, .dockerignore (Léo)
|-- compose.yaml                  # lancement local avec docker compose up (DOC-6)
|-- scripts/                      # scripts utilitaires
|-- k8s/
|   |-- kustomization.yaml        # déploiement complet : kubectl apply -k k8s/
|   |-- 00-namespace.yaml         # namespace taskboard
|   |-- 10-configmap.yaml         # ConfigMap web-config (APP_PORT, DB_HOST=db, DB_PORT, DB_NAME, DB_USER)
|   |-- 11-secret.example.yaml    # modèle du Secret db-credentials, sans vrai mot de passe
|   |-- 12-db-init-configmap.yaml # script SQL d'initialisation de la base
|   |-- 20-db-statefulset.yaml    # base PostgreSQL (StatefulSet + PVC 1 Gi)
|   |-- 21-db-service.yaml        # Service db (ClusterIP 5432)
|   |-- 30-web-deployment.yaml    # Deployment web (2 réplicas, sondes, ressources, securityContext)
|   |-- 31-web-service.yaml       # Service web (NodePort 30080)
|   |-- 40-ingress.yaml           # bonus : Ingress taskboard.local
|   `-- 50-web-hpa.yaml           # bonus : HorizontalPodAutoscaler web
|-- docs/
|   |-- captures/                 # captures d'écran des scénarios T1 à T9
|   `-- rapport/                  # rapport (PDF) et parties de chaque membre
`-- README.md
```

## 3. Lancement local (Docker Compose)

## 4. Déploiement Kubernetes

Toutes les commandes se lancent depuis la racine du dépôt cloné.

**1. Démarrer le cluster**
```
minikube start
kubectl get nodes        # le nœud doit être Ready
```

**2. Construire l'image de l'application**
```
docker build -t taskboard-web:1.0.0 ./app
```

**3. Charger l'image dans le cluster** (pas de registre : l'image locale est copiée dans minikube)
```
minikube image load taskboard-web:1.0.0
minikube image ls | findstr taskboard      # Linux/macOS : grep taskboard
```

**4. Créer le namespace**
```
kubectl apply -f k8s/00-namespace.yaml
```

**5. Créer le vrai Secret** (le mot de passe n'est jamais écrit dans un fichier du dépôt ; `k8s/11-secret.example.yaml` n'est qu'un modèle)
```
kubectl create secret generic db-credentials -n taskboard --from-literal=DB_PASSWORD=<mot_de_passe_choisi>
kubectl get secret db-credentials -n taskboard
```

**6. Déployer tout le reste en une seule commande** (K8S-7)
```
kubectl apply -k k8s/
kubectl get all -n taskboard
kubectl get pods -n taskboard -w     # attendre que tous les Pods soient Running et 1/1 (Ctrl+C pour quitter)
```

**7. Ouvrir l'application**
```
minikube service web -n taskboard
```
L'application s'ouvre dans le navigateur (Service NodePort 30080). Avec le driver Docker sous Windows, laisser la fenêtre de cette commande ouverte.

**Bonus : accès par l'Ingress** (voir les commentaires de `k8s/40-ingress.yaml`)
```
minikube addons enable ingress
minikube tunnel                      # dans un autre terminal, à laisser ouvert
```
Ajouter `127.0.0.1 taskboard.local` dans `C:\Windows\System32\drivers\etc\hosts` (en administrateur), puis ouvrir http://taskboard.local.

## 5. Scénarios de validation T1 à T9

## 6. Nettoyage

Supprimer l'application (namespace et tous ses objets, y compris le Secret et le volume de la base) :
```
kubectl delete namespace taskboard
```

Retirer l'image du cluster et arrêter minikube :
```
minikube image rm taskboard-web:1.0.0
minikube stop
```

Repartir d'un cluster complètement vierge (supprime toute la machine minikube) :
```
minikube delete
```

Si l'Ingress a été utilisé : retirer la ligne `taskboard.local` du fichier hosts.

## 7. Application (Adam)

## 8. Docker (Léo)

## 9. Base de données (Soubikcha)

## 10. Déploiement web et sécurité (Rayan)

## 11. Répartition du travail
