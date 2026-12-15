# Déploiement web et sécurité du conteneur (Rayan)

Partie du rapport consacrée au déploiement de l'application web TaskBoard sur Kubernetes : `k8s/30-web-deployment.yaml`, `k8s/31-web-service.yaml`, `k8s/40-ingress.yaml` et `k8s/50-web-hpa.yaml`.

## 1. Pourquoi un Deployment

L'application Node.js est **sans état** : elle ne garde aucune donnée en mémoire ou sur disque, tout est dans PostgreSQL. Ses Pods sont donc interchangeables : n'importe lequel peut répondre à n'importe quelle requête, et un Pod perdu peut être remplacé par un Pod neuf sans conséquence.

C'est exactement le cas d'usage du **Deployment** :
- il maintient en permanence le nombre de réplicas demandé (2) et recrée tout Pod supprimé ou planté (scénario T5) ;
- il gère les mises à jour par un **rolling update** et garde l'historique des versions, ce qui permet `kubectl rollout undo` (scénario T9).

Un StatefulSet n'apporterait rien ici (identité stable et volume dédié ne servent qu'à un composant avec état, comme la base). Un Pod « nu » serait une erreur : s'il meurt, personne ne le recrée.

**Stratégie de mise à jour** : `maxUnavailable: 0` et `maxSurge: 1`. Kubernetes crée d'abord un Pod en version 1.1.0, attend qu'il soit prêt (readinessProbe), puis seulement supprime un Pod 1.0.0. Il y a donc toujours au moins 2 Pods prêts : la mise à jour se fait sans interruption.

**Configuration** : la configuration non sensible vient de la ConfigMap `web-config` (`envFrom`), dont `DB_HOST=db`, le nom du Service ClusterIP de la base, résolu par le DNS interne. Le mot de passe vient uniquement du Secret `db-credentials` (`secretKeyRef`) : il n'apparaît ni dans le dépôt ni dans l'image.

## 2. Choix du NodePort

Le Service `web` est de type **NodePort** (port 80 vers le port 3000 des conteneurs, `nodePort: 30080`) :
- c'est le moyen le plus simple d'exposer une application hors d'un cluster minikube, sans composant supplémentaire ;
- le port 30080 est fixé (et non attribué au hasard) pour que la démonstration et la documentation soient reproductibles ;
- le sélecteur `tier: web` envoie le trafic aux Pods du Deployment, et seulement à ceux qui sont prêts.

Le Service de la base reste en **ClusterIP** (scénario T7) : seul le web est exposé.

Limite : un NodePort ouvre un port sur chaque nœud, dans une plage peu pratique (30000-32767), sans nom d'hôte ni TLS. C'est pourquoi un Ingress est ajouté en bonus, et pourquoi on utiliserait autre chose en production (voir partie 7).

## 3. Valeurs des ressources

| | CPU | Mémoire |
|---|---|---|
| requests | 100m | 128Mi |
| limits | 300m | 256Mi |

- **requests** : ce que le scheduler réserve pour placer le Pod. Une API Express de gestion de tâches consomme très peu au repos ; 2 réplicas réservent 200m, ce qui tient largement sur un nœud minikube.
- **limit CPU 300m** : marge de 3 fois la request pour absorber le démarrage de Node.js et les rafales de requêtes. Au-delà, le conteneur est ralenti (throttling), pas tué.
- **mémoire** : un processus Node.js avec Express et le client PostgreSQL occupe environ 50 à 80 Mi. La request de 128Mi laisse de la marge ; la limite de 256Mi protège le nœud contre une fuite mémoire (au-delà, le conteneur est tué avec `OOMKilled` puis redémarré).
- La request CPU sert aussi de référence à l'HPA : la cible de 70 % correspond à 70m en moyenne par Pod.

Ces valeurs sont des estimations raisonnables pour un environnement de test. En production, on les ajusterait à partir de mesures réelles (`kubectl top pods`, outil de supervision).

## 4. Rôle des sondes

| Sonde | Route | Question posée | En cas d'échec |
|---|---|---|---|
| liveness | `/healthz` | Le processus répond-il ? | Le conteneur est **redémarré** |
| readiness | `/readyz` | Le Pod peut-il servir des requêtes (la base répond-elle) ? | Le Pod est **retiré du Service**, sans redémarrage |

Le point important est que **la liveness ne dépend pas de la base**. Si elle interrogeait PostgreSQL, une coupure de la base ferait redémarrer en boucle tous les Pods web, alors qu'ils ne sont pas en cause. Avec ce découpage, lors du scénario T6 (`kubectl scale statefulset db --replicas=0`), les Pods web passent en `0/1` (non prêts), leur compteur de redémarrages ne bouge pas, et ils redeviennent prêts tout seuls dès que la base revient.

La readiness sert aussi au rolling update : un nouveau Pod ne reçoit du trafic qu'une fois prêt.

Délais choisis : la readiness démarre après 5 s et vérifie toutes les 5 s (retour rapide dans le Service), la liveness démarre après 10 s et vérifie toutes les 10 s, avec 3 échecs tolérés, pour ne pas tuer un conteneur qui démarre ou qui subit un ralentissement passager.

## 5. securityContext

| Paramètre | Rôle |
|---|---|
| `runAsNonRoot: true` | Kubernetes refuse de démarrer le conteneur s'il devait tourner en root |
| `runAsUser: 1000` | UID de l'utilisateur `node` de l'image |
| `allowPrivilegeEscalation: false` | Aucun processus ne peut obtenir plus de droits que son parent (sudo, binaires setuid) |
| `capabilities.drop: ALL` | Retire toutes les capacités Linux : une API sur le port 3000 (> 1024) n'en a besoin d'aucune |

Si un attaquant exploitait une faille de l'application, il se retrouverait avec un utilisateur sans privilèges, sans capacités système et sans moyen d'en gagner.

`runAsUser: 1000` est indispensable : le Dockerfile déclare `USER node`, c'est-à-dire un **nom**. Avec `runAsNonRoot` seul, le kubelet ne peut pas vérifier qu'un nom ne correspond pas à root, et il refuse de démarrer le conteneur (erreur `CreateContainerConfigError`). Avec l'UID numérique, la vérification est possible.

## 6. Ingress et HPA (bonus)

**Ingress (K8S-8)** : un Ingress NGINX route les requêtes vers `taskboard.local` jusqu'au Service `web:80`. Il ajoute un nom d'hôte et la possibilité de terminer le HTTPS, avec un certificat auto-signé stocké dans un Secret TLS (`kubectl create secret tls`). Il nécessite `minikube addons enable ingress` et une entrée `taskboard.local` dans le fichier hosts. Aucune réécriture de chemin n'est faite, pour que `/api/tasks` arrive intact à l'application.

**HPA (K8S-9)** : un HorizontalPodAutoscaler `autoscaling/v2` fait varier le Deployment `web` entre 2 et 5 réplicas selon l'utilisation CPU moyenne (cible 70 % de la request). Le minimum de 2 conserve la haute disponibilité ; le maximum de 5 protège le nœud minikube. Il nécessite `minikube addons enable metrics-server`, sinon la cible reste `<unknown>`.

## 7. Paramètres à adapter pour le cloud et la production

| Paramètre | Local (minikube) | Cloud / production |
|---|---|---|
| Exposition | Service NodePort 30080 | Service `LoadBalancer` (IP publique fournie par le cloud) ou, mieux, un Ingress unique derrière un LoadBalancer, avec un vrai nom de domaine |
| HTTPS | Certificat auto-signé | Certificat d'une autorité reconnue, renouvelé automatiquement (cert-manager avec Let's Encrypt) |
| Images | `minikube image load`, `imagePullPolicy: IfNotPresent` | Registre (Docker Hub, GHCR, ECR, Artifact Registry), images signées et scannées, `imagePullSecrets` si le registre est privé |
| Stockage de la base | StorageClass par défaut de minikube (disque local du nœud) | StorageClass du fournisseur (disque réseau répliqué, sauvegardes), ou base managée (RDS, Cloud SQL) |
| Réplicas | 2, HPA de 2 à 5 | Au moins 3 réplicas répartis sur plusieurs nœuds ou zones (anti-affinité), PodDisruptionBudget, bornes de l'HPA selon la charge réelle |
| Ressources | Valeurs estimées | Valeurs mesurées, quotas (`ResourceQuota`, `LimitRange`) par namespace |
| Secrets | Secret créé à la main (base64) | Chiffrement au repos d'etcd, Sealed Secrets ou coffre externe (Vault, gestionnaire de secrets du cloud) |
| Réseau | Pas de filtrage | NetworkPolicy (seuls les Pods `tier: web` accèdent à la base) avec un CNI compatible |

## 8. Difficultés rencontrées

- **runAsNonRoot refusé** : avec seulement `runAsNonRoot: true`, le conteneur ne démarre pas car l'image déclare un utilisateur par son nom (`node`). Résolu en ajoutant `runAsUser: 1000`.
- **Ingress qui cassait l'API** : une annotation de réécriture de chemin (`rewrite-target`), souvent proposée dans les exemples, modifiait les chemins et cassait `/api/tasks`. Elle a été retirée : les chemins arrivent tels quels à l'application.
- **Accès avec le driver Docker sous Windows** : l'IP du nœud minikube n'est pas joignable directement. Il faut laisser ouverte la fenêtre de `minikube service web -n taskboard` (NodePort) ou de `minikube tunnel` (Ingress, avec `127.0.0.1 taskboard.local` dans le fichier hosts).
- **HPA sans métriques** : sans l'addon metrics-server, l'HPA affiche `<unknown>/70%` et ne fait rien. Ajouté dans les prérequis.
- **Travail à quatre sur un même dépôt** : pour éviter les conflits, chacun ne modifie que ses propres fichiers et les noms communs (ConfigMap `web-config`, Secret `db-credentials`, Service `db`, labels) ont été fixés dès le départ dans un contrat commun. Les problèmes repérés dans les fichiers d'un autre membre lui sont signalés au lieu d'être corrigés directement.
- **Commandes PowerShell** : les variables d'environnement s'écrivent `$env:USERPROFILE` et non `%USERPROFILE%` (syntaxe de CMD), et `curl` est un alias d'`Invoke-WebRequest` : il faut utiliser `curl.exe`.
