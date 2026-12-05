// Suivi des clientes du SITE e-commerce (identifiées par numéro de téléphone, pas de vrai
// compte client — voir CommandeEnLigne) : deux états utiles à Anaïs qui vend uniquement en
// ligne — "Clientes à remercier" (commandes livrées récemment) et "Clientes à relancer"
// (aucune commande depuis longtemps) — avec un pointage manuel "message envoyé".
const express = require("express");
const prisma = require("../prisma");
const { requireAuth, requirePermission } = require("../middleware/auth");

const router = express.Router();
router.use(requireAuth, requirePermission("clients"));

function parseDateRange(dateDebut, dateFin) {
  const where = {};
  if (dateDebut) where.gte = new Date(`${dateDebut}T00:00:00`);
  if (dateFin) {
    const fin = new Date(`${dateFin}T00:00:00`);
    fin.setDate(fin.getDate() + 1);
    where.lt = fin;
  }
  return Object.keys(where).length ? where : undefined;
}

async function suiviPour(telephones) {
  if (telephones.length === 0) return {};
  const suivis = await prisma.clientSite.findMany({ where: { telephone: { in: telephones } } });
  const map = {};
  suivis.forEach((s) => { map[s.telephone] = s; });
  return map;
}

// GET /api/clients-site/a-remercier?dateDebut=&dateFin=
// Clientes dont une commande a été LIVRÉE dans la période (par défaut : les 30 derniers jours),
// avec le nombre total de commandes livrées (toutes périodes confondues) devant le nom —
// 1 = nouvelle cliente — et le pointage "message envoyé".
router.get("/a-remercier", async (req, res) => {
  let { dateDebut, dateFin } = req.query;
  if (!dateDebut && !dateFin) {
    const il30j = new Date();
    il30j.setDate(il30j.getDate() - 30);
    dateDebut = il30j.toISOString().slice(0, 10);
  }
  const plage = parseDateRange(dateDebut, dateFin);

  const commandesPeriode = await prisma.commandeEnLigne.findMany({
    where: { statut: "Livree", updatedAt: plage },
    orderBy: { updatedAt: "desc" },
  });

  // Regroupe par téléphone (une cliente peut avoir plusieurs commandes livrées dans la période —
  // on ne la liste qu'une fois, avec sa commande la plus récente).
  const parTelephone = {};
  commandesPeriode.forEach((c) => {
    if (!parTelephone[c.telephoneClient] || c.updatedAt > parTelephone[c.telephoneClient].updatedAt) {
      parTelephone[c.telephoneClient] = c;
    }
  });

  const telephones = Object.keys(parTelephone);
  const [totauxParTelephone, suivis] = await Promise.all([
    Promise.all(telephones.map((t) =>
      prisma.commandeEnLigne.count({ where: { telephoneClient: t, statut: "Livree" } }).then((n) => [t, n])
    )),
    suiviPour(telephones),
  ]);
  const totaux = Object.fromEntries(totauxParTelephone);

  const resultat = telephones
    .map((t) => ({
      telephone: t,
      nom: parTelephone[t].nomClient,
      derniereCommandeNumero: parTelephone[t].numero,
      derniereCommandeDate: parTelephone[t].updatedAt,
      nombreCommandesLivrees: totaux[t] || 0,
      nouvelleCliente: (totaux[t] || 0) <= 1,
      messageEnvoye: !!suivis[t]?.dateMessageRemerciement,
      dateMessageEnvoye: suivis[t]?.dateMessageRemerciement || null,
    }))
    .sort((a, b) => new Date(b.derniereCommandeDate) - new Date(a.derniereCommandeDate));

  res.json(resultat);
});

// GET /api/clients-site/a-relancer?mois=3
// Clientes ayant déjà commandé au moins une fois (statut Livree) mais sans AUCUNE commande
// livrée depuis "mois" mois (3 par défaut) — à l'exclusion des commandes en cours (EnAttente/
// Confirmee/Preparee), qui ne doivent pas déclencher une relance.
router.get("/a-relancer", async (req, res) => {
  const mois = Math.max(1, parseInt(req.query.mois, 10) || 3);
  const cutoff = new Date();
  cutoff.setMonth(cutoff.getMonth() - mois);

  const toutesLivrees = await prisma.commandeEnLigne.findMany({
    where: { statut: "Livree" },
    orderBy: { updatedAt: "desc" },
  });

  const parTelephone = {};
  toutesLivrees.forEach((c) => {
    if (!parTelephone[c.telephoneClient]) {
      parTelephone[c.telephoneClient] = { nom: c.nomClient, derniereDate: c.updatedAt, nombreCommandes: 0 };
    }
    parTelephone[c.telephoneClient].nombreCommandes += 1;
  });

  const aRelancer = Object.entries(parTelephone).filter(([, v]) => v.derniereDate < cutoff);
  const telephones = aRelancer.map(([t]) => t);
  const suivis = await suiviPour(telephones);

  const resultat = aRelancer
    .map(([telephone, v]) => ({
      telephone,
      nom: v.nom,
      nombreCommandes: v.nombreCommandes,
      derniereCommandeDate: v.derniereDate,
      messageEnvoye: !!suivis[telephone]?.dateMessageRelance,
      dateMessageEnvoye: suivis[telephone]?.dateMessageRelance || null,
    }))
    .sort((a, b) => new Date(a.derniereCommandeDate) - new Date(b.derniereCommandeDate));

  res.json(resultat);
});

// PUT /api/clients-site/:telephone/message  { type: "remerciement" | "relance" }
// Bascule le pointage "message envoyé" (réversible, comme le bouton "Appelée" de La Pointure) :
// si déjà marqué, le retire ; sinon, pose la date du jour.
router.put("/:telephone/message", async (req, res) => {
  const { type } = req.body;
  if (type !== "remerciement" && type !== "relance") {
    return res.status(400).json({ error: "Le type doit être « remerciement » ou « relance »." });
  }
  const champ = type === "remerciement" ? "dateMessageRemerciement" : "dateMessageRelance";
  const telephone = req.params.telephone;

  const existant = await prisma.clientSite.findUnique({ where: { telephone } });
  const nouvelleValeur = existant?.[champ] ? null : new Date();

  const suivi = existant
    ? await prisma.clientSite.update({ where: { telephone }, data: { [champ]: nouvelleValeur } })
    : await prisma.clientSite.create({ data: { telephone, [champ]: nouvelleValeur } });

  res.json(suivi);
});

module.exports = router;
