// Champs personnalisés pour les fiches articles (ex: Couleur, Matière, Catégorie du site).
// Gestion réservée à l'administratrice : c'est elle qui décide quels champs existent et
// quelles options sont proposées dans chacun.
const express = require("express");
const prisma = require("../prisma");
const { requireAuth } = require("../middleware/auth");
const router = express.Router();
router.use(requireAuth);

function requireAdmin(req, res, next) {
  if (!req.user?.role?.systeme) {
    return res.status(403).json({ error: "Seule l'administratrice peut gérer les caractéristiques." });
  }
  next();
}

router.get("/", async (req, res) => {
  const champs = await prisma.caracteristiqueChamp.findMany({ orderBy: { createdAt: "asc" } });
  res.json(champs);
});

router.post("/", requireAdmin, async (req, res) => {
  const { nom, options } = req.body;
  if (!nom?.trim()) return res.status(400).json({ error: "Le nom du champ est obligatoire." });
  const optionsPropres = Array.isArray(options) ? options.map((o) => String(o).trim()).filter(Boolean) : [];
  try {
    const champ = await prisma.caracteristiqueChamp.create({
      data: { nom: nom.trim(), options: optionsPropres },
    });
    res.status(201).json(champ);
  } catch (err) {
    if (err.code === "P2002") return res.status(409).json({ error: "Un champ porte déjà ce nom." });
    throw err;
  }
});

router.put("/:id", requireAdmin, async (req, res) => {
  const { nom, options } = req.body;
  const data = {};
  if (nom !== undefined) {
    if (!nom.trim()) return res.status(400).json({ error: "Le nom du champ ne peut pas être vide." });
    data.nom = nom.trim();
  }
  if (options !== undefined) {
    data.options = Array.isArray(options) ? options.map((o) => String(o).trim()).filter(Boolean) : [];
  }
  try {
    const champ = await prisma.caracteristiqueChamp.update({ where: { id: req.params.id }, data });
    res.json(champ);
  } catch (err) {
    if (err.code === "P2002") return res.status(409).json({ error: "Un champ porte déjà ce nom." });
    if (err.code === "P2025") return res.status(404).json({ error: "Champ introuvable." });
    throw err;
  }
});

// Supprime le champ et toutes les valeurs saisies pour ce champ sur tous les articles
// (onDelete: Cascade côté schéma) — confirmation à faire côté écran avant d'appeler ceci.
router.delete("/:id", requireAdmin, async (req, res) => {
  try {
    await prisma.caracteristiqueChamp.delete({ where: { id: req.params.id } });
  } catch (err) {
    if (err.code === "P2025") return res.status(404).json({ error: "Champ introuvable." });
    throw err;
  }
  res.status(204).end();
});

module.exports = router;
