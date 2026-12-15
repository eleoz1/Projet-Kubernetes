# TaskBoard - Conteneurisation et orchestration (Docker & Kubernetes)

Équipe : Adam, Léo, Soubikcha, Rayan.

## 1. Prérequis et versions

Le déploiement a été testé sur un cluster local **minikube** (driver Docker) sous Windows.

| Outil | Commande de vérification | Version utilisée |
|---|---|---|
| Docker | `docker version` | 28.4.0 (Docker Desktop 4.46.0) |
| minikube | `minikube version` | v1.39.0 (Kubernetes v1.37.0, driver docker, CNI Calico) |
| kubectl | `minikube kubectl -- version` | client et serveur v1.37.0 |

- kubectl doit être dans la même version mineure que le cluster (à une version près). Le kubectl fourni avec Docker Desktop (1.32) est trop ancien pour Kubernetes 1.37 : utiliser celui de minikube, par exemple dans PowerShell avec `function kubectl { minikube kubectl -- @args }`.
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

Toutes les commandes se lancent depuis la racine du dépôt cloné.

**1. Démarrer le cluster** (avec le plugin réseau Calico, nécessaire pour que la NetworkPolicy de la base `22-db-networkpolicy.yaml` soit appliquée)
```
minikube start --cni=calico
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

Commandes à lancer dans PowerShell, depuis la racine du dépôt, après le déploiement de la section 4.
Sous PowerShell 5.1, utiliser `curl.exe` (et non `curl`, qui est un alias d'Invoke-WebRequest).
Les captures de chaque scénario sont dans `docs/captures/` (`T1.png` à `T9.png`, plus `bonus-hpa-ingress-networkpolicy.png`). T2 est une capture d'écran du navigateur ; les autres sont des images de la sortie réelle des commandes. Recette réalisée le 15/12/2026 sur un cluster vierge (`minikube delete` puis `minikube start --driver=docker --cni=calico`), à partir de `main`.

Récupérer d'abord l'adresse de l'application (laisser cette fenêtre ouverte avec le driver Docker) :
```
minikube service web -n taskboard --url
```
Dans les commandes ci-dessous, `<URL>` désigne l'adresse affichée (par exemple `http://127.0.0.1:54321`).

| # | Scénario | Commande exacte | Résultat attendu | Résultat obtenu |
|---|---|---|---|---|
| T1 | Déploiement complet | `kubectl apply -k k8s/` puis `kubectl get all -n taskboard` | Pods `web` (x2) et `db-0` en `Running` et `1/1` en moins de 2 minutes | OK : tous les Pods (`web` x2, `db-0`) `Running` et `1/1` en 24 s |
| T2 | Accès externe | `minikube service web -n taskboard` | L'application s'ouvre dans le navigateur et la liste des tâches s'affiche | OK : TaskBoard s'ouvre (http://127.0.0.1:50277), liste des tâches affichée, nom du Pod visible |
| T3 | Écriture et lecture | `curl.exe -X POST <URL>/api/tasks -H "Content-Type: application/json" -d '{\"titre\":\"Tache 1\"}'` (3 fois, titres 1 à 3), puis `curl.exe <URL>/api/tasks` | Les 3 tâches sont listées, aussi après un rafraîchissement de la page | OK : 3 tâches créées (id 4 à 6) et relues avec les 3 tâches d'exemple |
| T4 | Persistance | `kubectl delete pod db-0 -n taskboard`, `kubectl get pods -n taskboard -w`, puis `curl.exe <URL>/api/tasks` | `db-0` est recréé (même PVC `db-data-db-0`) et les 3 tâches sont toujours là | OK : `db-0` recréé en 17 s, même PVC `db-data-db-0` (1Gi, Bound), les 6 tâches toujours présentes |
| T5 | Auto-réparation | `kubectl get pods -n taskboard -l tier=web` puis `kubectl delete pod <nom-d-un-pod-web> -n taskboard` et `kubectl get pods -n taskboard -w` | Un nouveau Pod web remplace l'ancien ; l'application répond pendant ce temps (le 2e réplica sert les requêtes) | OK : nouveau Pod `web` en remplacement ; 20 requêtes pendant le remplacement, 0 échec |
| T6 | Readiness | `kubectl scale statefulset db --replicas=0 -n taskboard`, `kubectl get pods -n taskboard -w`, puis `kubectl scale statefulset db --replicas=1 -n taskboard` | Les Pods web passent `0/1` (non prêts) sans redémarrer (colonne RESTARTS inchangée), puis redeviennent `1/1` quand la base revient | OK : Pods web à `0/1` sans redémarrage (RESTARTS 0), de nouveau `1/1` au retour de la base |
| T7 | Isolation de la base | `kubectl get svc -n taskboard` | Service `db` de type `ClusterIP` sans NodePort ; seul `web` est en `NodePort` (`80:30080`) | OK : `db` en `ClusterIP` (5432/TCP), seul `web` en `NodePort` (80:30080/TCP) |
| T8 | Secrets | `git grep -n -i "password"` puis `docker history --no-trunc taskboard-web:1.0.0 \| findstr /i password` | Aucun mot de passe en clair : seulement le nom de variable `DB_PASSWORD` et le modèle `<mot_de_passe_choisi>` ; rien dans `docker history` | OK : seulement des noms de variables et des modèles (`changeme`, `<mot_de_passe_choisi>`) ; vrai mot de passe absent du dépôt et de l'image ; rien dans `docker history` |
| T9 | Mise à jour et retour arrière | `docker build -t taskboard-web:1.1.0 ./app`, `minikube image load taskboard-web:1.1.0`, `kubectl set image deployment/web web=taskboard-web:1.1.0 -n taskboard`, `kubectl rollout status deployment/web -n taskboard`, puis `kubectl rollout undo deployment/web -n taskboard` et `kubectl rollout history deployment/web -n taskboard` | Remplacement des Pods un par un (maxUnavailable 0, maxSurge 1) sans interruption ; `rollout undo` revient à 1.0.0 | OK : passage en 1.1.0 Pod par Pod, 60 requêtes pendant la mise à jour, 0 échec ; `rollout undo` revient en 1.0.0 |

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

### Rôle

TaskBoard est une petite application web de gestion de tâches : une API REST (JSON) et une page HTML, en **Node.js 20 + Express 4**, qui stocke les tâches dans **PostgreSQL 16** via le client `pg`. Le code est dans `app/` :

| Fichier | Contenu |
|---|---|
| `app/server.js` | Point d'entrée : routes de l'API, page d'accueil, sondes, gestionnaire d'erreurs, arrêt propre |
| `app/db.js` | Pool de connexions PostgreSQL (5 connexions max, délai de connexion 3 s) et fonction `ping()` (`SELECT 1`) |
| `app/package.json`, `app/package-lock.json` | Dépendances : `express`, `pg` ; `nodemon` en développement |

Lancement hors conteneur (pour développer) : `cd app && npm install && npm start`, après avoir défini les variables d'environnement ci-dessous.

### Routes

Dans les exemples, `URL` vaut `http://localhost:3000` en local, ou `http://<IP du nœud>:30080` dans Kubernetes (NodePort).

| Méthode | Route | Rôle | Réponses |
|---|---|---|---|
| GET | `/` | Page HTML : liste des tâches, formulaire d'ajout, boutons Terminer/Rouvrir et Supprimer, nom du Pod | 200, 500 si base injoignable |
| GET | `/api/tasks` | Liste des tâches (`id`, `titre`, `terminee`, `date_creation`), les plus récentes en premier | 200, 500 |
| POST | `/api/tasks` | Crée une tâche à partir de `{"titre": "..."}` | 201 + tâche créée, 400 |
| PUT | `/api/tasks/:id` | Modifie `terminee` et/ou `titre` | 200 + tâche modifiée, 400, 404 |
| DELETE | `/api/tasks/:id` | Supprime une tâche | 204, 400, 404 |
| GET | `/healthz` | Sonde de vie (livenessProbe) | toujours 200 `{"status":"ok"}` |
| GET | `/readyz` | Sonde de disponibilité (readinessProbe) | 200 `{"status":"ready"}` ou 503 `{"status":"not ready"}` |

```bash
URL=http://localhost:3000

# Page d'accueil (ou ouvrir l'URL dans un navigateur)
curl -i $URL/

# Lister les tâches
curl $URL/api/tasks

# Créer une tâche
curl -X POST -H "Content-Type: application/json" -d '{"titre":"Préparer la soutenance"}' $URL/api/tasks

# Marquer la tâche 1 comme terminée (on peut aussi envoyer "titre")
curl -X PUT -H "Content-Type: application/json" -d '{"terminee":true}' $URL/api/tasks/1

# Supprimer la tâche 1
curl -i -X DELETE $URL/api/tasks/1

# Sondes
curl -i $URL/healthz
curl -i $URL/readyz
```

> Sous Windows PowerShell, utiliser `curl.exe` (et non l'alias `curl`), ou `Invoke-RestMethod`.

### Validations et codes d'erreur

- **400** si :
  - le `titre` est absent ou vide (après suppression des espaces), en création ou en modification ;
  - `terminee` est fourni mais n'est pas un booléen (`true`/`false`) ;
  - un `PUT` ne contient ni `titre` ni `terminee` ;
  - l'`id` n'est pas un entier positif (`abc`, `0`, `-1`, `1.5`, ou trop grand pour la colonne `SERIAL`) ;
  - le body n'est pas du JSON valide (réponse `{"error":"body JSON invalide"}`, sans pile d'appels).
- **404** si la tâche n'existe pas (`PUT` ou `DELETE`).
- **500** si la base est injoignable, avec le message d'erreur en JSON (par exemple `{"error":"ECONNREFUSED"}`).

Toutes les requêtes SQL sont **paramétrées** (`$1`, `$2`…), ce qui empêche les injections SQL. Sur la page HTML, tout texte venant de la base est **échappé** (`escapeHtml`), ce qui empêche les attaques XSS.

### `/healthz` et `/readyz` : pourquoi deux sondes

- **`/healthz` → livenessProbe.** Elle répond 200 **sans interroger la base** (exigence APP-4). Elle indique seulement que le processus Node répond. Si elle échoue, Kubernetes **redémarre** le conteneur.
- **`/readyz` → readinessProbe.** Elle exécute `SELECT 1` sur la base (exigence APP-5). Si la base est injoignable, elle renvoie **503** : Kubernetes retire alors le Pod des endpoints du Service `web`, qui ne lui envoie plus de trafic, **sans le redémarrer**. Quand la base revient, `/readyz` repasse à 200 et le Pod revient dans le Service tout seul (**scénario T6**).

Si la livenessProbe testait la base, une panne de PostgreSQL ferait redémarrer en boucle tous les Pods web (CrashLoopBackOff), alors que le problème ne vient pas d'eux.

### Variables d'environnement

L'application ne lit **que** ces 6 variables, et aucune valeur n'est écrite en dur dans le code (exigence APP-3). Dans Kubernetes, elles viennent du ConfigMap `web-config` et du Secret `db-credentials`.

| Variable | Exemple | Source dans Kubernetes |
|---|---|---|
| `DB_HOST` | `db` (nom DNS du Service) | ConfigMap `web-config` |
| `DB_PORT` | `5432` (valeur par défaut si absente) | ConfigMap `web-config` |
| `DB_NAME` | `taskboard` | ConfigMap `web-config` |
| `DB_USER` | `taskboard` | ConfigMap `web-config` |
| `DB_PASSWORD` | *(jamais commité)* | Secret `db-credentials` |
| `APP_PORT` | `3000` (valeur par défaut si absente) | ConfigMap `web-config` |

### Nom du Pod (APP-6, bonus)

La page d'accueil affiche « Servi par le Pod : … » à partir de la variable `HOSTNAME`, que Kubernetes remplit automatiquement avec le nom du Pod (`os.hostname()` sert de secours). Avec les 2 réplicas du Deployment `web`, recharger la page plusieurs fois montre le Service qui répartit les requêtes entre les Pods.

### Arrêt propre (SIGTERM)

Avant de supprimer un Pod (mise à jour progressive, réduction du nombre de réplicas, suppression : **scénarios T5 et T9**), Kubernetes envoie `SIGTERM` au conteneur. À la réception de `SIGTERM` (ou de `SIGINT` / Ctrl+C en local), l'application :

1. arrête d'accepter de nouvelles connexions et laisse finir les requêtes en cours (`server.close()`) ;
2. ferme les connexions PostgreSQL (`pool.end()`) ;
3. s'arrête avec le code 0.

Si l'arrêt bloque, une sortie forcée (code 1) a lieu au bout de 10 s, avant les 30 s par défaut après lesquelles Kubernetes envoie `SIGKILL`.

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

**Fichiers** : `k8s/30-web-deployment.yaml`, `k8s/31-web-service.yaml`, `k8s/40-ingress.yaml`, `k8s/50-web-hpa.yaml`, `docs/captures/`, `docs/rapport/k8s-web.md`.

| Exigence | Où | Ce qui est fait |
|---|---|---|
| K8S-1 | tous mes manifestes | Namespace `taskboard`, labels `app: taskboard` et `tier: web` |
| K8S-2 | `30-web-deployment.yaml` | Deployment `web`, 2 réplicas, RollingUpdate `maxUnavailable: 0` / `maxSurge: 1` |
| K8S-3 | `30-web-deployment.yaml` | `envFrom` ConfigMap `web-config` (DB_HOST=db) et `DB_PASSWORD` via `secretKeyRef` du Secret `db-credentials` |
| K8S-4 | `30-web-deployment.yaml` | livenessProbe `/healthz` (sans la base) et readinessProbe `/readyz` (avec la base) |
| K8S-5 | `30-web-deployment.yaml` | requests 100m / 128Mi, limits 300m / 256Mi, justifiés en commentaire |
| K8S-6 | `31-web-service.yaml` | Service `web` NodePort : 80 vers 3000, nodePort 30080, sélecteur `tier: web` |
| SEC-2 | `30-web-deployment.yaml` | `runAsNonRoot: true`, `runAsUser: 1000`, `allowPrivilegeEscalation: false`, `capabilities.drop: ALL` |
| K8S-8 (bonus) | `40-ingress.yaml` | Ingress NGINX `taskboard.local` vers `web:80`, variante HTTPS avec Secret TLS auto-signé |
| K8S-9 (bonus) | `50-web-hpa.yaml` | HPA `autoscaling/v2`, 2 à 5 réplicas, cible CPU 70 % (nécessite `minikube addons enable metrics-server`) |

**Points clés pour la démonstration**
- La liveness ne dépend pas de la base : quand la base est coupée (T6), les Pods web deviennent seulement non prêts et ne redémarrent pas en boucle.
- La readiness retire du Service un Pod qui ne peut pas joindre la base, et retient le trafic vers un nouveau Pod tant qu'il n'est pas prêt (rolling update T9).
- `runAsUser: 1000` est nécessaire : l'image déclare `USER node` (un nom), que Kubernetes ne peut pas vérifier avec `runAsNonRoot` seul.
- Vérifier l'HPA : `kubectl get hpa -n taskboard` (la cible doit afficher un pourcentage, pas `<unknown>`).

Détails et justifications : `docs/rapport/k8s-web.md`.

## 11. Répartition du travail

Chaque membre a travaillé sur sa propre branche et n'a modifié que ses propres fichiers, ce qui a évité les conflits. Les noms partagés (variables d'environnement, table `tasks`, namespace `taskboard`, ConfigMap `web-config`, Secret `db-credentials`, Services `db` et `web`, labels) ont été fixés dès le départ dans un contrat commun. Les branches ont été fusionnées dans `main` par pull request, dans l'ordre des dépendances : `feat/app`, puis `feat/docker`, `feat/db` et `feat/k8s-web`.

| Membre | Branche | Responsabilités | Fichiers |
|---|---|---|---|
| **Adam** | `feat/app` | Application Node.js/Express (API, page d'accueil, sondes `/healthz` et `/readyz`, arrêt propre), tests en local, squelette du README, schéma d'architecture, assemblage du rapport | `app/server.js`, `app/db.js`, `app/package.json`, `app/package-lock.json`, README (squelette, sections 7 et 11), `docs/architecture.mmd`, `docs/architecture.png`, `docs/rapport/app.md`, `docs/rapport.pdf` |
| **Léo** | `feat/docker` | Image Docker (multi-étapes, non-root), lancement local avec Docker Compose, analyse de vulnérabilités avec Trivy | `app/Dockerfile`, `app/.dockerignore`, `compose.yaml`, `.env.example`, README (sections 3 et 8), `docs/trivy.md`, `docs/rapport/docker.md` |
| **Soubikcha** | `feat/db` | Base PostgreSQL sur Kubernetes (StatefulSet, PVC, initialisation, Service ClusterIP, NetworkPolicy), namespace, ConfigMap, modèle du Secret, Kustomize | `scripts/init.sql`, `k8s/00-namespace.yaml`, `k8s/10-configmap.yaml`, `k8s/11-secret.example.yaml`, `k8s/12-db-init-configmap.yaml`, `k8s/20-db-statefulset.yaml`, `k8s/21-db-service.yaml`, `k8s/22-db-networkpolicy.yaml`, `k8s/kustomization.yaml`, README (section 9), `docs/rapport/db.md` |
| **Rayan** | `feat/k8s-web` | Déploiement web sur Kubernetes (Deployment, sondes, ressources, securityContext, Service NodePort, Ingress, HPA), recette des scénarios T1 à T9 | `k8s/30-web-deployment.yaml`, `k8s/31-web-service.yaml`, `k8s/40-ingress.yaml`, `k8s/50-web-hpa.yaml`, README (sections 1, 2, 4, 5, 6 et 10), `docs/captures/`, `docs/rapport/k8s-web.md` |
