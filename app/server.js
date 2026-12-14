// server.js : point d'entrée de l'application TaskBoard (API Express).
//
// Le port d'écoute vient de la variable d'environnement APP_PORT (exigence
// APP-3) ; 3000 n'est qu'une valeur de repli.

const express = require("express");
const { pool, ping } = require("./db");

const APP_PORT = process.env.APP_PORT || 3000;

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
    res.status(500).json({ error: err.message });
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
    res.status(500).json({ error: err.message });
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
    res.status(500).json({ error: err.message });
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
    res.status(500).json({ error: err.message });
  }
});

app.listen(APP_PORT, () => {
  console.log(`TaskBoard à l'écoute sur le port ${APP_PORT}`);
});
