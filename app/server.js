// server.js : point d'entrée de l'application TaskBoard (API Express).
//
// Le port d'écoute vient de la variable d'environnement APP_PORT (exigence
// APP-3) ; 3000 n'est qu'une valeur de repli.

const os = require("os");
const express = require("express");
const { pool, ping } = require("./db");

const APP_PORT = process.env.APP_PORT || 3000;

// Texte lisible d'une erreur. Certaines erreurs de connexion n'ont pas de
// message : avec DB_HOST=localhost, Node essaie IPv6 puis IPv4 et renvoie une
// AggregateError au message vide ; on se rabat alors sur son code
// (ex. ECONNREFUSED).
function messageErreur(err) {
  return err.message || err.code || "erreur inconnue";
}

const app = express();
app.use(express.json());

// Exigence APP-4 : sonde de vie (livenessProbe Kubernetes).
// Elle répond 200 SANS interroger la base : si PostgreSQL est indisponible,
// le conteneur de l'app ne doit pas être redémarré en boucle pour autant.
app.get("/healthz", (req, res) => {
  res.status(200).json({ status: "ok" });
});

// Exigence APP-5 : sonde de disponibilité (readinessProbe Kubernetes).
// Contrairement à /healthz (livenessProbe, qui ne touche jamais la base),
// /readyz vérifie que PostgreSQL répond (SELECT 1 via ping()).
// Si la base est injoignable, on renvoie 503 : Kubernetes retire alors le Pod
// des endpoints du Service (il ne reçoit plus de trafic) SANS le redémarrer,
// puisque /healthz continue de répondre 200. Dès que la base revient, le Pod
// redevient "ready" et réintègre le Service (scénario T6).
app.get("/readyz", async (req, res) => {
  try {
    await ping();
    res.status(200).json({ status: "ready" });
  } catch (err) {
    res.status(503).json({ status: "not ready" });
  }
});

// Liste toutes les tâches, les plus récentes en premier.
app.get("/api/tasks", async (req, res) => {
  try {
    const result = await pool.query(
      "SELECT id, titre, terminee, date_creation FROM tasks ORDER BY id DESC"
    );
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: messageErreur(err) });
  }
});

// Crée une tâche à partir du body JSON { "titre": "..." }.
app.post("/api/tasks", async (req, res) => {
  const titre = typeof req.body?.titre === "string" ? req.body.titre.trim() : "";
  if (!titre) {
    return res.status(400).json({ error: "le champ 'titre' est requis" });
  }

  try {
    // Requête paramétrée ($1) : protège contre les injections SQL.
    const result = await pool.query(
      "INSERT INTO tasks (titre, terminee) VALUES ($1, false) " +
        "RETURNING id, titre, terminee, date_creation",
      [titre]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: messageErreur(err) });
  }
});

// Convertit le paramètre :id en entier positif, ou renvoie null s'il est
// invalide ("abc", "-1", "0", "1.5"...). La borne haute correspond au maximum
// d'une colonne SERIAL (INTEGER), pour éviter une erreur 500 côté PostgreSQL.
function parseId(valeur) {
  if (!/^\d+$/.test(valeur)) return null;
  const id = Number(valeur);
  return id >= 1 && id <= 2147483647 ? id : null;
}

// Modifie une tâche : body JSON { "terminee": true/false } et/ou { "titre": "..." }.
app.put("/api/tasks/:id", async (req, res) => {
  const id = parseId(req.params.id);
  if (id === null) {
    return res.status(400).json({ error: "l'id doit être un entier positif" });
  }

  const body = req.body || {};
  const champs = []; // morceaux du SET, ex. "terminee = $1"
  const valeurs = []; // valeurs des paramètres, dans le même ordre

  if (body.terminee !== undefined) {
    if (typeof body.terminee !== "boolean") {
      return res.status(400).json({ error: "le champ 'terminee' doit être un booléen" });
    }
    valeurs.push(body.terminee);
    champs.push(`terminee = $${valeurs.length}`);
  }

  if (body.titre !== undefined) {
    const titre = typeof body.titre === "string" ? body.titre.trim() : "";
    if (!titre) {
      return res.status(400).json({ error: "le champ 'titre' ne peut pas être vide" });
    }
    valeurs.push(titre);
    champs.push(`titre = $${valeurs.length}`);
  }

  if (champs.length === 0) {
    return res.status(400).json({ error: "fournir au moins 'titre' ou 'terminee'" });
  }

  try {
    // Seuls les noms de colonnes (fixés ci-dessus) sont dans le texte SQL ;
    // toutes les valeurs passent par des paramètres ($1, $2, ...).
    valeurs.push(id);
    const result = await pool.query(
      `UPDATE tasks SET ${champs.join(", ")} WHERE id = $${valeurs.length} ` +
        "RETURNING id, titre, terminee, date_creation",
      valeurs
    );
    if (result.rowCount === 0) {
      return res.status(404).json({ error: "tâche introuvable" });
    }
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: messageErreur(err) });
  }
});

// Supprime une tâche : 204 (sans contenu) si elle existait, 404 sinon.
app.delete("/api/tasks/:id", async (req, res) => {
  const id = parseId(req.params.id);
  if (id === null) {
    return res.status(400).json({ error: "l'id doit être un entier positif" });
  }

  try {
    const result = await pool.query("DELETE FROM tasks WHERE id = $1", [id]);
    if (result.rowCount === 0) {
      return res.status(404).json({ error: "tâche introuvable" });
    }
    res.status(204).end();
  } catch (err) {
    res.status(500).json({ error: messageErreur(err) });
  }
});

// Échappe les caractères spéciaux HTML : tout texte venant de la base (ou de
// l'environnement) passe par ici avant d'être inséré dans la page, pour qu'un
// titre comme "<script>..." s'affiche tel quel au lieu d'être exécuté (XSS).
function escapeHtml(texte) {
  return String(texte)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Bonus APP-6 : nom du Pod qui a servi la requête. Dans Kubernetes, la
// variable HOSTNAME vaut le nom du Pod ; os.hostname() sert de secours.
// Avec plusieurs réplicas, on voit ce nom changer en rechargeant la page.
const NOM_POD = process.env.HOSTNAME || os.hostname();

// Page d'accueil HTML : formulaire d'ajout + liste des tâches.
// Les boutons appellent l'API en fetch, puis rechargent la page.
app.get("/", async (req, res) => {
  let taches;
  try {
    const result = await pool.query(
      "SELECT id, titre, terminee, date_creation FROM tasks ORDER BY id DESC"
    );
    taches = result.rows;
  } catch (err) {
    console.error("Page d'accueil : base injoignable :", messageErreur(err));
    return res
      .status(500)
      .send(
        "<!DOCTYPE html><html lang=\"fr\"><head><meta charset=\"utf-8\">" +
          "<title>TaskBoard - erreur</title></head><body>" +
          "<h1>TaskBoard</h1><p>Erreur 500 : la base de données est injoignable. " +
          "Réessayez dans quelques instants.</p>" +
          `<p><small>Pod : ${escapeHtml(NOM_POD)}</small></p></body></html>`
      );
  }

  const lignes = taches
    .map((t) => {
      const date = new Date(t.date_creation).toLocaleString("fr-FR", {
        timeZone: "Europe/Paris",
      });
      return `
      <li class="${t.terminee ? "terminee" : ""}">
        <span class="titre">${escapeHtml(t.titre)}</span>
        <small>${escapeHtml(date)}</small>
        <button data-action="basculer" data-id="${t.id}" data-terminee="${t.terminee}">
          ${t.terminee ? "Rouvrir" : "Terminer"}
        </button>
        <button data-action="supprimer" data-id="${t.id}">Supprimer</button>
      </li>`;
    })
    .join("");

  res.send(`<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>TaskBoard</title>
  <style>
    body { font-family: system-ui, sans-serif; max-width: 640px; margin: 2rem auto; padding: 0 1rem; }
    .pod { color: #555; }
    form { display: flex; gap: .5rem; margin: 1rem 0; }
    form input { flex: 1; padding: .4rem; }
    ul { list-style: none; padding: 0; }
    li { display: flex; align-items: center; gap: .5rem; padding: .4rem 0; border-bottom: 1px solid #ddd; }
    li .titre { flex: 1; }
    li small { color: #777; }
    li.terminee .titre { text-decoration: line-through; color: #888; }
  </style>
</head>
<body>
  <h1>TaskBoard</h1>
  <p class="pod">Servi par le Pod : <strong>${escapeHtml(NOM_POD)}</strong></p>

  <form id="ajout">
    <input name="titre" placeholder="Nouvelle tâche" required maxlength="200">
    <button type="submit">Ajouter</button>
  </form>

  <ul>${lignes || "<li>Aucune tâche pour le moment.</li>"}</ul>

  <script>
    // Appelle l'API puis recharge la page ; affiche l'erreur éventuelle.
    async function appeler(methode, url, corps) {
      const options = { method: methode, headers: { "Content-Type": "application/json" } };
      if (corps) options.body = JSON.stringify(corps);
      const rep = await fetch(url, options);
      if (!rep.ok) {
        const data = await rep.json().catch(() => ({}));
        alert("Erreur " + rep.status + " : " + (data.error || "requête refusée"));
        return;
      }
      location.reload();
    }

    document.getElementById("ajout").addEventListener("submit", (e) => {
      e.preventDefault();
      appeler("POST", "/api/tasks", { titre: e.target.titre.value });
    });

    document.querySelectorAll("button[data-action]").forEach((bouton) => {
      bouton.addEventListener("click", () => {
        const url = "/api/tasks/" + bouton.dataset.id;
        if (bouton.dataset.action === "basculer") {
          appeler("PUT", url, { terminee: bouton.dataset.terminee !== "true" });
        } else if (confirm("Supprimer cette tâche ?")) {
          appeler("DELETE", url);
        }
      });
    });
  </script>
</body>
</html>`);
});

// Gestionnaire d'erreurs Express (doit être déclaré après les routes).
// Sans lui, un body JSON mal formé renvoie la page d'erreur par défaut
// d'Express, avec la pile d'appels et les chemins des fichiers du serveur.
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err.type === "entity.parse.failed") {
    return res.status(400).json({ error: "body JSON invalide" });
  }
  const status = err.status || 500;
  if (status >= 500) console.error("Erreur non gérée :", err.message);
  // Erreurs 4xx (ex. body trop gros) : message utile ; 5xx : message générique.
  res.status(status).json({ error: status < 500 ? err.message : "erreur interne du serveur" });
});

const server = app.listen(APP_PORT, () => {
  console.log(`TaskBoard à l'écoute sur le port ${APP_PORT}`);
});

// Arrêt propre. Avant de supprimer un Pod (mise à jour progressive, scale down,
// suppression : scénarios T5 et T9), Kubernetes envoie SIGTERM au conteneur.
// On arrête alors d'accepter de nouvelles connexions, on laisse finir les
// requêtes en cours (server.close), puis on ferme le pool PostgreSQL.
// SIGINT correspond au Ctrl+C en local.
let arretEnCours = false;

function arreter(signal) {
  if (arretEnCours) return; // évite un double arrêt (SIGTERM puis SIGINT...)
  arretEnCours = true;
  console.log(`${signal} reçu : arrêt propre en cours...`);

  // Filet de sécurité : si l'arrêt bloque (connexion qui ne se ferme pas),
  // on force la sortie après 10 s. unref() : ce minuteur n'empêche pas à lui
  // seul le process de se terminer.
  setTimeout(() => {
    console.error("Arrêt propre trop long : sortie forcée.");
    process.exit(1);
  }, 10000).unref();

  server.close(async () => {
    try {
      await pool.end();
      console.log("Serveur HTTP et connexions PostgreSQL fermés. Au revoir.");
      process.exit(0);
    } catch (err) {
      console.error("Erreur à la fermeture du pool :", err.message);
      process.exit(1);
    }
  });
}

process.on("SIGTERM", () => arreter("SIGTERM"));
process.on("SIGINT", () => arreter("SIGINT"));
