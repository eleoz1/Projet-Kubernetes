---
pdf_options:
  format: A4
  margin: 16mm 15mm 16mm 15mm
  printBackground: true
  displayHeaderFooter: true
  headerTemplate: '<div></div>'
  footerTemplate: '<div style="width:100%;font-size:8px;color:#888;text-align:center;font-family:Segoe UI,Arial,sans-serif">TaskBoard : Docker &amp; Kubernetes · page <span class="pageNumber"></span> / <span class="totalPages"></span></div>'
css: |-
  body { font-family: "Segoe UI", Arial, sans-serif; font-size: 10pt; line-height: 1.38; color: #1a1a1a; }
  h1 { font-size: 17pt; color: #1f4e79; border-bottom: 2px solid #1f4e79; padding-bottom: 3px; margin: 0 0 8px; }
  h2 { font-size: 12.5pt; color: #1f4e79; margin: 12px 0 5px; }
  h3 { font-size: 10.5pt; margin: 9px 0 3px; }
  p, ul, ol { margin: 3px 0 6px; }
  li { margin: 1px 0; }
  table { border-collapse: collapse; width: 100%; margin: 5px 0 8px; font-size: 9pt; }
  th, td { border: 1px solid #bbb; padding: 3px 6px; vertical-align: top; text-align: left; }
  th { background: #e8eef5; }
  code { font-family: Consolas, monospace !important; font-size: 8.6pt !important; background: #f2f2f2; padding: 0 2px; border-radius: 2px; }
  .page-break { page-break-after: always; }
  .titre { text-align: center; padding-top: 170px; }
  .titre h1 { border: none; font-size: 28pt; margin-bottom: 4px; }
  .titre .sous { font-size: 15pt; color: #444; margin-bottom: 70px; }
  .titre table { width: 60%; margin: 0 auto; font-size: 11pt; }
  .titre .infos { margin-top: 60px; font-size: 11pt; color: #333; }
  .schema { text-align: center; }
  .schema img { max-height: 205mm; max-width: 100%; }
  .grille { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 12px; }
  .capture { margin: 0; page-break-inside: avoid; break-inside: avoid; }
  .large { grid-column: 1 / 3; }
  .capture p { margin: 0 0 3px; font-weight: 600; font-size: 9.5pt; }
  .capture img { max-width: 100%; max-height: 64mm; border: 1px solid #ccc; }
  .note { font-size: 8.8pt; color: #555; }
---

<div class="titre">

# TaskBoard

<div class="sous">Conteneurisation et orchestration d'une application web<br>avec Docker et Kubernetes</div>

| Membre | Partie |
|---|---|
| Adam | Application Node.js, architecture, rapport |
| Léo | Image Docker, Docker Compose, Trivy |
| Soubikcha | Base de données sur Kubernetes |
| Rayan | Déploiement web, sécurité, recette T1 à T9 |

<div class="infos">

Projet de groupe · Rendu du 15 décembre 2026<br>
Dépôt : https://github.com/eleoz1/Projet-Kubernetes

</div>
</div>

<div class="page-break"></div>

# 1. Architecture

TaskBoard est une application de gestion de tâches : une API REST et une page HTML en **Node.js 20 + Express 4**, qui stocke les tâches dans **PostgreSQL 16**. Elle est déployée dans le namespace `taskboard` d'un cluster **minikube** (Kubernetes 1.37, CNI Calico). L'application web (Deployment, 2 réplicas) est exposée par un Service **NodePort 30080** et, en bonus, par un Ingress `taskboard.local`. La base (StatefulSet, 1 réplica) n'est joignable que dans le cluster, par le Service ClusterIP `db:5432`. La configuration vient du ConfigMap `web-config` et le mot de passe du Secret `db-credentials`, créé à la main.

<div class="schema">

![Schéma d'architecture TaskBoard](architecture.png)

</div>

<div class="page-break"></div>

# 2. Choix techniques justifiés

## 2.1 Application (Adam)

- **Node.js 20 et Express 4** : trois dépendances seulement (`express`, `pg`, `nodemon` en développement), une API et une page HTML dans un seul fichier lisible, un démarrage en moins d'une seconde qui accélère les mises à jour progressives.
- **Configuration uniquement par variables d'environnement** (`DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `APP_PORT`) : la même image fonctionne avec Docker Compose et dans Kubernetes, et aucun mot de passe n'est dans le code.
- **Sécurité applicative** : requêtes SQL paramétrées (contre l'injection SQL), échappement HTML (contre le XSS), validations (400 si données invalides, 404 si tâche absente), erreurs JSON sans pile d'appels.
- **Arrêt propre** : sur `SIGTERM`, envoyé par Kubernetes avant de supprimer un Pod (T5, T9), le serveur termine les requêtes en cours, ferme le pool PostgreSQL puis s'arrête. Une sortie forcée a lieu après 10 s, avant le `SIGKILL` de Kubernetes à 30 s.
- **Nom du Pod sur la page** (bonus APP-6), à partir de `HOSTNAME` : on voit le Service répartir les requêtes entre les réplicas.

## 2.2 Image Docker (Léo)

- **`node:20-alpine`** : image officielle, version fixée (jamais `latest`), distribution minimale. L'image finale fait environ 150 Mo, dont 5,6 Mo seulement pour le code et les dépendances.
- **Build multi-étapes** : l'étape `deps` installe les dépendances de production (`npm ci --omit=dev`) et l'image finale n'en récupère que `node_modules`. Aucune dépendance de développement ni outil de build dans l'image.
- **Utilisateur non-root** `node` (uid 1000) : si l'application était compromise, l'attaquant n'aurait pas les droits root.
- **`.dockerignore`** : exclut `node_modules`, `.git`, `.env` et `.env.*`. Le code est copié fichier par fichier, et `docker history` ne montre aucun secret.
- **Docker Compose** : healthcheck `pg_isready` sur la base et `depends_on … service_healthy` pour le web, volume nommé `db-data`, `init.sql` monté en lecture seule, mot de passe lu dans un `.env` non commité.

## 2.3 Base de données : StatefulSet plutôt que Deployment (Soubikcha)

La base est un composant **avec état**. Un Deployment crée des Pods interchangeables aux noms aléatoires et ne gère pas le stockage individuellement. Le **StatefulSet** apporte une **identité stable** (le Pod s'appelle toujours `db-0`), un **volume dédié** (PVC `db-data-db-0`, créé par `volumeClaimTemplates`, `ReadWriteOnce`, 1 Gi) rattaché au même Pod après recréation (T4), et un ordre de démarrage maîtrisé. Il n'y a qu'un réplica : PostgreSQL ne se réplique pas tout seul (une configuration primaire/secondaire sortirait du périmètre).

- `PGDATA` pointe vers un sous-dossier du volume, car un dossier `lost+found` à la racine empêcherait PostgreSQL de s'initialiser.
- Le ConfigMap **`db-init`** (copie de `init.sql`) est monté dans `/docker-entrypoint-initdb.d`. Il n'est exécuté qu'au premier démarrage, sur un volume vide, donc les tâches ne sont pas dupliquées.
- **Isolation** : Service `db` en **ClusterIP**, sans NodePort (T7), et une **NetworkPolicy** (bonus) qui n'autorise le port 5432 qu'aux Pods `tier: web`, appliquée grâce à Calico.

## 2.4 Application web sur Kubernetes (Rayan)

**Deployment** : l'application est sans état, donc ses Pods sont interchangeables. Le Deployment maintient 2 réplicas, recrée les Pods perdus (T5) et gère les mises à jour avec historique (`rollout undo`, T9). La stratégie `maxUnavailable: 0` / `maxSurge: 1` crée d'abord le nouveau Pod, attend qu'il soit prêt, puis seulement supprime l'ancien : la mise à jour se fait sans interruption.

**NodePort** : c'est le moyen le plus simple d'exposer l'application hors d'un cluster minikube, sans composant supplémentaire. Le port 30080 est fixé pour que la démonstration soit reproductible. Limites : un port ouvert sur chaque nœud, dans la plage 30000-32767, sans nom d'hôte ni TLS. D'où l'Ingress en bonus.

**Ressources (requests / limits)**

| Conteneur | requests CPU / mémoire | limits CPU / mémoire | Justification |
|---|---|---|---|
| web | 100m / 128Mi | 300m / 256Mi | API légère au repos (Node occupe environ 50 à 80 Mi). La limite CPU donne 3 fois la request pour les démarrages et les rafales ; la limite mémoire protège le nœud d'une fuite (`OOMKilled`). La request CPU sert de référence à l'HPA (70 % = 70m). |
| db | 100m / 128Mi | 500m / 512Mi | Valeurs de test, à ajuster à la charge réelle. |

**Sondes**

| Sonde | Route | Question | En cas d'échec |
|---|---|---|---|
| liveness | `/healthz` (ne touche pas la base) | Le processus répond-il ? | Conteneur **redémarré** |
| readiness | `/readyz` (`SELECT 1`, 503 si échec) | Le Pod peut-il servir des requêtes ? | Pod **retiré du Service**, sans redémarrage |

La liveness ne dépend pas de la base : sinon, une panne de PostgreSQL ferait redémarrer en boucle tous les Pods web (CrashLoopBackOff). Pendant T6, les Pods web passent à `0/1` sans redémarrer, puis redeviennent prêts quand la base revient. La readiness démarre après 5 s et vérifie toutes les 5 s. La liveness démarre après 10 s, vérifie toutes les 10 s et tolère 3 échecs.

**securityContext** : `runAsNonRoot: true` (refus de démarrer en root), `runAsUser: 1000` (UID de `node`, nécessaire car l'image déclare un nom et non un UID), `allowPrivilegeEscalation: false`, `capabilities.drop: ALL` (une API sur le port 3000 n'a besoin d'aucune capacité Linux).

**Bonus** : Ingress NGINX `taskboard.local`, avec une variante HTTPS par certificat auto-signé, et HPA `autoscaling/v2` de 2 à 5 réplicas (cible CPU 70 %, avec metrics-server).

# 3. Paramètres à adapter pour un autre environnement

| Paramètre | Local (minikube) | Cloud / production |
|---|---|---|
| Exposition | Service NodePort 30080 | Service `LoadBalancer`, ou mieux un Ingress unique derrière un LoadBalancer, avec un vrai nom de domaine |
| HTTPS | Certificat auto-signé | Autorité reconnue, renouvellement automatique (cert-manager, Let's Encrypt) |
| Images | `minikube image load`, `IfNotPresent` | Registre (Docker Hub, GHCR, ECR…), images signées et scannées, `imagePullSecrets` si privé |
| Stockage | StorageClass par défaut de minikube, PVC 1 Gi | StorageClass du fournisseur (disque réseau répliqué), taille adaptée, **sauvegardes** (un PVC n'est pas une sauvegarde), ou base managée (RDS, Cloud SQL) |
| Réplicas | 2, HPA de 2 à 5 | Au moins 3 réplicas sur plusieurs nœuds ou zones (anti-affinité), PodDisruptionBudget, bornes de l'HPA selon la charge mesurée |
| Ressources | Valeurs estimées | Valeurs mesurées (`kubectl top`, supervision), `ResourceQuota` et `LimitRange` |
| Image de base | Node 20 (imposé, en fin de vie depuis avril 2026) | Version LTS maintenue (Node 22 ou 24), reconstruite régulièrement |

# 4. Protection du Secret en production

Un Secret Kubernetes **n'est pas chiffré** : ses valeurs sont seulement **encodées en base64**, ce qui se décode en une commande. C'est pourquoi `db-credentials` est créé à la main (`kubectl create secret generic`) et n'est jamais versionné ; le dépôt ne contient qu'un modèle sans valeur (`11-secret.example.yaml`). En production, il faudrait ajouter :

- le **chiffrement au repos d'etcd** (`EncryptionConfiguration`), pour que les Secrets ne soient pas stockés en clair ;
- un **RBAC strict**, qui limite qui peut lire les Secrets du namespace ;
- **Sealed Secrets** : le Secret est chiffré avec une clé propre au cluster, et seule la version chiffrée est commitée ;
- un **coffre externe** (HashiCorp Vault, gestionnaire de secrets du cloud), synchronisé vers le cluster par un opérateur comme External Secrets.

# 5. Analyse de vulnérabilités (Trivy)

Commande : `trivy image --severity HIGH,CRITICAL taskboard-web:1.0.0` (Node 20.20.2, Alpine 3.23.4). Version de Trivy et date de l'analyse : non renseignées dans `docs/trivy.md`.

| Cible | CRITICAL | HIGH | Total |
|---|---|---|---|
| Système Alpine 3.23.4 (busybox, OpenSSL, musl, zlib) | 0 | 14 | 14 |
| Dépendances de l'application (`app/node_modules`) | 0 | 0 | 0 |
| npm embarqué dans l'image de base (`tar`, `cross-spawn`, `brace-expansion`…) | 2 | 35 | 37 |
| **Total** | **2** | **49** | **51** |

- **Aucune faille ne vient du code ni des dépendances de TaskBoard** : toutes viennent de l'image de base `node:20-alpine`, et toutes ont une version corrigée.
- **Risque réel limité** : le conteneur n'exécute que `node server.js`, jamais npm. Les failles OpenSSL concernent QUIC et PKCS7, que l'application n'utilise pas. Le conteneur tourne en non-root.
- **Mesures appliquées** dans le Dockerfile après l'analyse : `apk upgrade --no-cache` et suppression de npm/npx de l'image finale. Aucune nouvelle analyse n'a été faite après ces modifications.
- **Recommandations pour la production** : image de base à jour et reconstruite régulièrement (`docker build --pull`), passage à une version LTS de Node, Trivy dans la CI pour bloquer le build en cas de faille CRITICAL corrigeable.

# 6. Difficultés rencontrées et résolutions

| Partie | Difficulté | Résolution |
|---|---|---|
| Application | Un body JSON mal formé renvoyait la page d'erreur HTML d'Express, avec la pile d'appels et les chemins des fichiers du serveur | Gestionnaire d'erreurs : `400 {"error":"body JSON invalide"}`, message générique pour les erreurs 5xx |
| Application | Base injoignable : message d'erreur vide (`AggregateError` quand Node essaie IPv6 puis IPv4 sur `localhost`) | Fonction `messageErreur()` qui utilise le code de l'erreur (`ECONNREFUSED`) |
| Docker | Un mot de passe de test avait été commité dans `.env.example` | Remplacé par `changeme` au commit suivant ; il reste dans l'historique Git et ne doit servir nulle part |
| Docker | 51 vulnérabilités HIGH/CRITICAL dans l'image de base | `apk upgrade` et suppression de npm de l'image finale |
| Base | `kubectl` refusait la connexion | minikube n'était pas démarré : Docker Desktop puis `minikube start` |
| Base | Création du Secret en échec | Un espace s'était glissé dans `--from-literal` : commande retapée sur une ligne |
| Base | `Permission denied` au `git fetch`, merge bloqué dans Vim | Merge terminé avec `git commit` |
| Web | `runAsNonRoot` seul refusé (`CreateContainerConfigError`) | Ajout de `runAsUser: 1000` |
| Web | L'annotation `rewrite-target` de l'Ingress cassait `/api/tasks` | Annotation retirée |
| Web | Driver Docker sous Windows : IP du nœud non joignable | Laisser ouvert `minikube service` (NodePort) ou `minikube tunnel` (Ingress) |
| Web | HPA à `<unknown>/70%` | Addon `metrics-server` ajouté aux prérequis |
| Équipe | Travail à quatre sur un même dépôt | Une branche par membre, chacun ne modifie que ses fichiers, noms communs fixés dans un contrat dès le départ, merges dans l'ordre des dépendances |
| PowerShell | `%USERPROFILE%`, `curl` alias d'`Invoke-WebRequest` | `$env:USERPROFILE`, `curl.exe` |

# 7. Répartition du travail

| Membre | Branche | Responsabilités |
|---|---|---|
| **Adam** | `feat/app` | Application Node.js/Express (API, page, sondes, arrêt propre), tests en local, squelette du README et section Application, schéma d'architecture, assemblage du rapport |
| **Léo** | `feat/docker` | `Dockerfile` multi-étapes non-root, `.dockerignore`, `compose.yaml`, `.env.example`, analyse Trivy, sections Docker du README |
| **Soubikcha** | `feat/db` | `init.sql`, namespace, ConfigMaps `web-config` et `db-init`, modèle du Secret, StatefulSet et PVC, Service ClusterIP, NetworkPolicy, `kustomization.yaml`, section Base de données du README |
| **Rayan** | `feat/k8s-web` | Deployment web (sondes, ressources, securityContext), Service NodePort, Ingress, HPA, recette T1 à T9 et captures, sections déploiement et scénarios du README |

Le détail de chaque partie est dans `docs/rapport/` (`app.md`, `docker.md`, `db.md`, `k8s-web.md`) et dans le `README.md`.

# Annexe : captures des scénarios T1 à T9

<p class="note">Recette du 15/12/2026 sur un cluster vierge (<code>minikube delete</code> puis <code>minikube start --driver=docker --cni=calico</code>), à partir de <code>main</code>. Commandes exactes : section 5 du README.</p>

| # | Scénario | Résultat obtenu |
|---|---|---|
| T1 | Déploiement complet | Pods `web` ×2 et `db-0` en `Running` et `1/1` en 24 s |
| T2 | Accès externe | TaskBoard s'ouvre, liste affichée, nom du Pod visible |
| T3 | Écriture et lecture | 3 tâches créées et relues avec les 3 tâches d'exemple |
| T4 | Persistance | `db-0` recréé en 17 s, même PVC `db-data-db-0`, tâches toujours présentes |
| T5 | Auto-réparation | Nouveau Pod `web` ; 20 requêtes pendant le remplacement, 0 échec |
| T6 | Readiness | Pods web à `0/1` sans redémarrage (RESTARTS 0), `1/1` au retour de la base |
| T7 | Isolation de la base | `db` en ClusterIP, seul `web` en NodePort (80:30080) |
| T8 | Secrets | Aucun mot de passe en clair dans le dépôt ni dans `docker history` |
| T9 | Mise à jour et retour arrière | 1.1.0 Pod par Pod, 60 requêtes, 0 échec ; `rollout undo` revient en 1.0.0 |

<div class="grille">
<div class="capture"><p>T1 : déploiement complet</p><img src="captures/T1.png"></div>
<div class="capture"><p>T2 : accès externe (navigateur)</p><img src="captures/T2.png"></div>
<div class="capture"><p>T3 : écriture et lecture</p><img src="captures/T3.png"></div>
<div class="capture large"><p>T4 : persistance</p><img src="captures/T4.png"></div>
<div class="capture"><p>T5 : auto-réparation</p><img src="captures/T5.png"></div>
<div class="capture"><p>T6 : readiness</p><img src="captures/T6.png"></div>
<div class="capture"><p>T7 : isolation de la base</p><img src="captures/T7.png"></div>
<div class="capture large"><p>T8 : secrets</p><img src="captures/T8.png"></div>
<div class="capture"><p>T9 : mise à jour et retour arrière</p><img src="captures/T9.png"></div>
<div class="capture"><p>Bonus : HPA, Ingress et NetworkPolicy</p><img src="captures/bonus-hpa-ingress-networkpolicy.png"></div>
</div>
