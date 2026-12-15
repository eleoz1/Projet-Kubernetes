# Analyse de vulnérabilités de l'image (DOC-7)

Image analysée : `taskboard-web:1.0.0` (base `node:20-alpine` : Node 20.20.2, Alpine 3.23.4).
Outil : Trivy (version non renseignée), commande : `trivy image --severity HIGH,CRITICAL taskboard-web:1.0.0`
Date de l'analyse : non renseignée (seules les gravités HIGH et CRITICAL sont comptées)

## Résumé par gravité

| Cible | CRITICAL | HIGH | Total |
|---|---|---|---|
| Système Alpine 3.23.4 | 0 | 14 | 14 |
| Node.js : dépendances de l'application (`app/node_modules`) | 0 | 0 | 0 |
| Node.js : npm embarqué dans l'image de base (`/usr/local/lib/node_modules/npm`) | 2 | 35 | 37 |
| **Total** | **2** | **49** | **51** |

## Origine des vulnérabilités

**Aucune ne vient du code ou des dépendances de TaskBoard** : toutes les dépendances de l'application (express, pg, etc.) sont à 0 vulnérabilité. Les 51 failles viennent de l'image de base `node:20-alpine`.

- **Système Alpine (14)** : `busybox`/`ssl_client`/`busybox-binsh` (CVE-2026-140044), OpenSSL `libcrypto3`/`libssl3` (4 CVE : DoS sur QUIC, use-after-free dans PKCS7_verify), `musl`/`musl-utils` (CVE-2026-107891) et `zlib` (CVE-2026-85091).
- **npm embarqué (37)** : dépendances internes de npm, principalement `tar` (22, dont 1 CRITICAL), `brace-expansion` (5), `cross-spawn` (3, dont 1 CRITICAL), `minimatch` (3), `glob`, `ip-address`, `pacote` et `sigstore` (1 chacun).

## Corrigeables ou non

**Les 51 vulnérabilités ont une version corrigée (« Fixed Version »).** Aucune n'est sans correctif.
- Alpine : mise à jour des paquets (par exemple `libssl3` 3.5.6-r0 vers 3.5.10-r0, `zlib` 1.3.2-r0 vers 1.3.2-r1), ce qui se fait en reconstruisant l'image avec une base à jour ou avec `apk upgrade`.
- npm : mise à jour de npm lui-même, qui est fourni par l'image de base et non par nous ; elles disparaissent avec une image de base plus récente.

## Risque réel dans notre usage

- npm, `tar`, `glob`, `minimatch`, `cross-spawn`, etc. sont des **outils de build** : le conteneur exécute uniquement `node server.js`, jamais npm. Ces failles ne sont pas atteignables par le trafic HTTP de l'application.
- Les failles OpenSSL concernent QUIC et PKCS7, que notre application Express (HTTP simple, sans TLS ni QUIC) n'utilise pas. `busybox httpd` n'est pas lancé non plus.
- Le conteneur tourne en utilisateur non-root (`node`), ce qui limite l'impact d'une éventuelle exploitation.
- **Node 20 est en fin de vie depuis avril 2026** : le contrat du projet impose cette version, mais en production on passerait à une version LTS maintenue (Node 22 ou 24), ce qui supprimerait la plupart de ces failles d'un coup.

## Mesures recommandées pour la production

1. Passer à une image de base à jour et la reconstruire régulièrement (`docker build --pull`).
2. Supprimer npm de l'image finale, puisqu'il n'est pas utilisé à l'exécution.
3. Lancer `apk upgrade` à la construction pour récupérer les correctifs Alpine.
4. Intégrer Trivy dans la CI pour bloquer le build en cas de faille CRITICAL corrigeable.