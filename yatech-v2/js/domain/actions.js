/* ==========================================================================
   YATECH — les gestes du métier
   --------------------------------------------------------------------------
   Tout ce qui change quelque chose passe par ici. Les écrans ne touchent
   jamais l'état directement : ils appellent un geste, qui connaît les règles.

   Exemple : sortir une pièce du stock, ce n'est pas « qte moins un ». C'est
   décrémenter, écrire un mouvement daté et signé, marquer la ligne du dossier
   comme servie, et refuser si la quantité n'y est pas. Écrit une fois ici,
   c'est juste partout ; recopié dans trois écrans, c'est faux dans deux.
   ========================================================================== */

import { S, maj, noter } from '../core/store.js';
import { id, nombre, cts, plusJours, plaqueNue, plaqueJolie, JOUR } from '../core/util.js';
import {
  nouveauDossier, nouveauDevis, nouvelleFacture, nouveauMouvement, nouvelleLigne,
  nouvelleIntervention, nouveauCreneau, prochainNumero, ETAPES_OUVERTES, CLES_ETAPES,
  nouveauClient, nouveauVehicule, codeMoteurNet
} from './schema.js';
import { devisExpress, reglageAuto, piecesHabituelles, stockDisponible } from './recettes.js';
import { totaux, contexte, figerLignes, lignesDeDevis, CHAMPS_ACHAT, prixPiece, prixPrestation } from './calculs.js';
import * as lit from './selecteurs.js';

const qui = () => (S.moi ? S.moi.id : null);

/* ==========================================================================
   DOSSIERS
   ========================================================================== */

/** Ouvre un dossier et lui donne son numéro. */
export function ouvrirDossier(champs) {
  return maj('Dossier ouvert', (e) => {
    const d = nouveauDossier(Object.assign({ numero: prochainNumero(e, 'dossier') }, champs));
    if (!d.clientId && d.vehiculeId) {
      const v = lit.vehicule(e, d.vehiculeId);
      if (v) d.clientId = v.clientId;
    }
    e.dossiers.push(d);
    return d;
  });
}

/**
 * Fait avancer un dossier d'une étape à l'autre, avec ce que cela entraîne.
 * C'est la fonction la plus importante de l'outil : c'est elle qui garde le
 * parc, le planning et la facturation d'accord entre eux.
 */
/** Les étapes où l'on travaille sur la voiture : on y est entré parce que le
 *  client a dit oui. « Rendu » n'en est pas : on s'en sert aussi pour ranger
 *  une demande restée sans suite, et la prendre pour du travail fait
 *  apprendrait à l'outil un devis que personne n'a accepté. */
const ETAPES_DE_TRAVAIL = ['piece', 'atelier', 'controle', 'pret'];

/**
 * Le client a dit oui : la demande de prix devient un vrai dossier.
 *
 * Pendant qu'il réfléchissait, le rayon a pu être pris par un autre dossier —
 * une demande de prix ne réserve rien. On le relit donc AVANT de lever la
 * marque (le dossier ne se compte pas lui-même), et ce qui n'y est plus passe
 * « à commander », en le disant. Sinon le même dernier filtre était promis à
 * deux voitures, et aucune des deux ne le faisait commander.
 */
function confirmerDemande(e, d) {
  if (!d || !d.demandeDePrix) return;
  const dispo = stockDisponible(e);
  const passees = [];
  for (const l of d.lignes || []) {
    if (l.type !== 'piece' || !l.pieceId || l.commande || l.sortieFaite) continue;
    const reste = dispo.has(l.pieceId) ? dispo.get(l.pieceId) : 0;
    const q = nombre(l.qte, 0);
    if (reste >= q) { dispo.set(l.pieceId, reste - q); continue; }
    const p = lit.piece(e, l.pieceId);
    l.commande = 'a_commander';
    l.fournisseurId = l.fournisseurId || (p && p.fournisseurId) || null;
    passees.push(l.libelle || l.ref || 'pièce');
  }
  d.demandeDePrix = false;
  if (passees.length) {
    if (!Array.isArray(d.notes)) d.notes = [];
    d.notes.push({ id: id('not'), quand: Date.now(), qui: qui(),
      texte: (passees.length > 1 ? passees.length + ' pièces passées' : '1 pièce passée')
        + ' à commander : le rayon a été pris par un autre dossier pendant que le client réfléchissait ('
        + passees.join(', ') + ').' });
  }
}

export function changerEtape(dossierId, etape) {
  if (!CLES_ETAPES.includes(etape)) return null;
  return maj('Dossier déplacé en « ' + etape + ' »', (e) => {
    const d = lit.dossier(e, dossierId);
    if (!d || d.etape === etape) return d;
    const avant = d.etape;
    d.etape = etape;
    d.maj = Date.now();
    /* Le travail commence (le client a dit oui au téléphone, sans signer de
       devis) : la demande de prix devient un vrai dossier — son panier, des
       commandes à passer ; ses pièces en rayon, du stock pris. */
    if (ETAPES_DE_TRAVAIL.includes(etape)) confirmerDemande(e, d);

    /* Le véhicule est rendu : il ne prend plus de place, et la date de sortie
       s'inscrit toute seule. Personne ne pense à libérer une place à la main. */
    if (etape === 'livre') {
      d.place = null;
      if (!d.sortie) d.sortie = Date.now();
    } else if (avant === 'livre') {
      d.sortie = null;         // retour en arrière : le véhicule est de nouveau là
    }

    /* Le motif d'occupation du parc suit l'étape : c'est ce qui colore le plan
       sans qu'on ait à le tenir à jour deux fois. */
    if (d.place) {
      if (etape === 'piece') d.motifParc = 'piece';
      else if (etape === 'atelier' || etape === 'controle') d.motifParc = 'travaux';
      else if (etape === 'pret') d.motifParc = 'pret';
      else if (etape === 'accord' || etape === 'devis' || etape === 'accueil') d.motifParc = 'attente';
    }
    return d;
  }, { cible: { type: 'dossiers', id: dossierId } });
}

export function assigner(dossierId, userId) {
  return maj('Dossier assigné', (e) => {
    const d = lit.dossier(e, dossierId);
    if (!d) return null;
    const i = d.assignes.indexOf(userId);
    if (i >= 0) d.assignes.splice(i, 1);
    else d.assignes.push(userId);
    d.maj = Date.now();
    return d;
  }, { cible: { type: 'dossiers', id: dossierId } });
}

export function noterDansDossier(dossierId, texte) {
  const t = String(texte || '').trim();
  if (!t) return null;
  return maj('Note ajoutée au dossier', (e) => {
    const d = lit.dossier(e, dossierId);
    if (!d) return null;
    d.notes.push({ id: id('not'), quand: Date.now(), qui: qui(), texte: t });
    d.maj = Date.now();
    return d;
  }, { cible: { type: 'dossiers', id: dossierId } });
}

/** Archive un dossier : il sort des écrans courants sans être détruit. */
export function archiverDossier(dossierId, oui) {
  return maj(oui === false ? 'Dossier ressorti des archives' : 'Dossier archivé', (e) => {
    const d = lit.dossier(e, dossierId);
    if (!d) return null;
    d.archive = oui !== false;
    if (d.archive) d.place = null;
    d.maj = Date.now();
    return d;
  }, { cible: { type: 'dossiers', id: dossierId } });
}

/* ==========================================================================
   LIGNES DE TRAVAUX
   Elles vivent dans le dossier. Le devis et la facture en prennent une copie
   figée au moment où on les édite.
   ========================================================================== */

export function ajouterLigne(dossierId, champs) {
  return maj('Ligne ajoutée', (e) => {
    const d = lit.dossier(e, dossierId);
    if (!d) return null;
    const l = nouvelleLigne(champs);
    d.lignes.push(l);
    d.maj = Date.now();
    return l;
  }, { cible: { type: 'dossiers', id: dossierId }, journal: false });
}

/** Ajoute une ligne depuis le catalogue, au bon prix pour ce client. */
export function ajouterPrestation(dossierId, prestationId, qte) {
  return maj('Prestation ajoutée', (e) => {
    const d = lit.dossier(e, dossierId);
    const p = lit.prestation(e, prestationId);
    if (!d || !p) return null;
    const ctx = lit.prixDe(e, d.clientId);
    const cli = lit.client(e, d.clientId);

    const l = nouvelleLigne({
      type: p.type === 'piece' ? 'piece' : (p.type === 'electro' ? 'electro' : (p.type === 'forfait' ? 'forfait' : 'mo')),
      ref: p.code,
      libelle: p.libelle,
      detail: p.detail || '',
      qte: nombre(qte, 1) || 1,
      unite: p.type === 'mo' ? 'h' : 'u',
      prixHT: prixPrestation(p, ctx),
      /* La remise de la fiche client pré-remplit la ligne : elle se voit, et
         on peut la retirer d'un geste si elle ne s'applique pas ici. */
      remise: nombre(cli && cli.remise, 0),
      horsRoute: !!p.horsRoute,
      prestationId: p.id
    });
    /* Une prestation de main-d'œuvre se facture au temps : la quantité, c'est
       le nombre d'heures, et le prix unitaire, le taux horaire. Sauf si le
       catalogue fixe un prix : alors c'est un forfait déguisé, quantité 1. */
    if (p.type === 'mo' && nombre(p.prixHT) === 0 && nombre(p.temps) > 0) {
      l.qte = nombre(qte, p.temps) || p.temps;
      l.prixHT = ctx.taux;
    }
    d.lignes.push(l);
    d.maj = Date.now();
    return l;
  }, { cible: { type: 'dossiers', id: dossierId } });
}

/** Ajoute une pièce du stock à un dossier. Ne décompte rien : la sortie
 *  physique se fait au moment où on la prend sur l'étagère. */
export function ajouterPieceAuDossier(dossierId, pieceId, qte) {
  return maj('Pièce ajoutée au dossier', (e) => {
    const d = lit.dossier(e, dossierId);
    const p = lit.piece(e, pieceId);
    if (!d || !p) return null;
    const ctx = lit.prixDe(e, d.clientId);
    const l = nouvelleLigne({
      type: 'piece',
      ref: p.ref || p.refFabricant,
      libelle: p.libelle,
      qte: nombre(qte, 1) || 1,
      unite: p.unite || 'u',
      prixHT: prixPiece(p, ctx),
      pieceId: p.id,
      sortieFaite: false
    });
    d.lignes.push(l);
    d.maj = Date.now();
    return l;
  }, { cible: { type: 'dossiers', id: dossierId } });
}

export function modifierLigne(dossierId, ligneId, champs) {
  return maj(null, (e) => {
    const d = lit.dossier(e, dossierId);
    if (!d) return null;
    const l = d.lignes.find(x => x.id === ligneId);
    if (!l) return null;
    Object.assign(l, champs);
    d.maj = Date.now();
    return l;
  }, { journal: false });
}

export function supprimerLigne(dossierId, ligneId) {
  return maj('Ligne supprimée', (e) => {
    const d = lit.dossier(e, dossierId);
    if (!d) return false;
    const i = d.lignes.findIndex(x => x.id === ligneId);
    if (i < 0) return false;
    d.lignes.splice(i, 1);
    d.maj = Date.now();
    return true;
  }, { cible: { type: 'dossiers', id: dossierId } });
}

/** Déplace une ligne dans l'ordre du devis. */
export function deplacerLigne(dossierId, ligneId, versIndex) {
  return maj(null, (e) => {
    const d = lit.dossier(e, dossierId);
    if (!d) return false;
    const i = d.lignes.findIndex(x => x.id === ligneId);
    if (i < 0) return false;
    const cible = Math.max(0, Math.min(d.lignes.length - 1, versIndex));
    const [l] = d.lignes.splice(i, 1);
    d.lignes.splice(cible, 0, l);
    d.maj = Date.now();
    return true;
  }, { journal: false });
}

/* ==========================================================================
   LE STOCK
   ========================================================================== */

/**
 * Écrit un mouvement et met la quantité à jour. C'est le SEUL chemin par
 * lequel une quantité de stock a le droit de changer.
 * @returns {object|null} le mouvement, ou null si le stock ne suit pas
 */
export function mouvementStock(champs, options) {
  const o = options || {};
  return maj('Mouvement de stock', (e) => {
    const p = lit.piece(e, champs.pieceId);
    if (!p) return null;

    const signe = champs.sens === 'entree' || champs.sens === 'retour' ? 1
      : (champs.sens === 'inventaire' ? 0 : -1);
    const q = Math.abs(nombre(champs.qte, 0));
    if (!q && champs.sens !== 'inventaire') return null;

    const avant = nombre(p.qte, 0);
    let apres;
    if (champs.sens === 'inventaire') {
      apres = nombre(champs.qte, avant);       // l'inventaire pose la vérité
      p.inventorieLe = Date.now();
    } else {
      apres = avant + signe * q;
    }

    /* On refuse de descendre sous zéro : un stock négatif ne veut rien dire,
       et il masque l'erreur de saisie qui l'a créé. Sauf si l'appelant assume
       (régularisation d'inventaire). */
    if (apres < 0 && !o.autoriseNegatif) return null;

    p.qte = apres;
    p.maj = Date.now();

    const m = nouveauMouvement(Object.assign({}, champs, {
      avant, apres, qte: champs.sens === 'inventaire' ? apres - avant : q, qui: qui(), quand: Date.now()
    }));
    e.mouvements.push(m);
    return m;
  }, { cible: { type: 'pieces', id: champs.pieceId } });
}

/* ==========================================================================
   UNE DEMANDE DE CONFRÈRE, REÇUE PAR MESSAGE
   --------------------------------------------------------------------------
   Le confrère a rempli sa page, envoyé un message, et collé un code. On le
   déballe et la demande entre au planning telle qu'il l'a écrite — sans
   retaper la plaque ni les prestations.
   ========================================================================== */

/**
 * @param {object} d  ce que `demandePro.deballerDemande` a rendu
 * @returns {object|null} le créneau créé
 */
export function recevoirDemandePro(d) {
  if (!d) return null;
  return maj('Demande de confrère reçue', (e) => {
    /* Le confrère est identifié par son id s'il existe encore ; sinon on
       garde son nom dans le titre plutôt que de perdre la demande. */
    const c = d.ci ? lit.client(e, d.ci) : null;
    const nom = c ? lit.nomClient(c) : (d.cn || 'Un confrère');
    const plaque = d.im ? plaqueJolie(d.im) : '';
    const debut = nombre(d.j, 0)
      ? nombre(d.j, 0) + nombre(d.h, 0) * 60000
      : Date.now() + JOUR;
    const duree = Math.max(30, (d.p || []).length * 60) * 60000;

    const prestations = (d.p || [])
      .map(([code, libelle, prix]) => '• ' + libelle
        + (code ? ' (' + code + ')' : '')
        + (nombre(prix, 0) ? ' — ' + nombre(prix, 0) + ' € HT' : ''));

    const cre = nouveauCreneau({
      clientId: c ? c.id : null,
      type: 'rdv',
      demande: true,
      debut,
      fin: debut + duree,
      titre: nom + (d.ve ? ' — ' + String(d.ve).slice(0, 40) : '')
        + (plaque ? ' (' + plaque + ')' : ''),
      note: [
        [d.ve, plaque].filter(Boolean).join(' · '),
        prestations.length ? prestations.join('\n') : '',
        d.t || '',
        d.te ? 'Le joindre : ' + d.te : ''
      ].filter(Boolean).join('\n')
    });
    e.creneaux.push(cre);
    return cre;
  });
}

/* ==========================================================================
   LES PIÈCES QU'ON COMMANDE
   --------------------------------------------------------------------------
   Une pièce qu'on n'a pas dans le rayon se commande. Trois états, et c'est
   tout : à commander, commandée, reçue. Le reste — chez qui, pour quand — se
   note à la commande, parce que c'est à ce moment-là qu'on l'a sous les yeux.
   ========================================================================== */

/** Met une ligne de dossier en suivi de commande, ou la retire du suivi. */
export function suivreCommande(dossierId, ligneId, suivre) {
  return maj(suivre ? 'Pièce à commander' : 'Pièce retirée des commandes', (e) => {
    const l = ligneDe(e, dossierId, ligneId);
    if (!l) return null;
    if (!suivre) {
      l.commande = null;
      l.fournisseurId = null; l.attendueLe = null; l.commandeLe = null; l.recueLe = null;
    } else if (!l.commande) {
      /* On ne commande pas une heure de main-d'œuvre. Le schéma le corrige
         déjà au chargement suivant, mais laisser passer ici ferait apparaître
         une pastille absurde jusqu'au prochain rechargement. */
      if (l.type !== 'piece') return null;
      l.commande = 'a_commander';
    }
    return l;
  }, { cible: { type: 'dossiers', id: dossierId } });
}

/**
 * Passe la commande d'une pièce.
 * @param {object} infos  { fournisseurId, attendueLe }
 */
export function commanderPiece(dossierId, ligneId, infos) {
  const o = infos || {};
  return maj('Pièce commandée', (e) => {
    const l = ligneDe(e, dossierId, ligneId);
    if (!l) return null;
    l.commande = 'commandee';
    l.fournisseurId = o.fournisseurId || null;
    l.attendueLe = o.attendueLe || null;
    l.commandeLe = Date.now();
    l.recueLe = null;
    return l;
  }, { cible: { type: 'dossiers', id: dossierId } });
}

/** La pièce est arrivée. */
export function recevoirPiece(dossierId, ligneId) {
  return maj('Pièce reçue', (e) => {
    const l = ligneDe(e, dossierId, ligneId);
    if (!l) return null;
    l.commande = 'recue';
    l.recueLe = Date.now();
    return l;
  }, { cible: { type: 'dossiers', id: dossierId } });
}

/** Revenir en arrière : la pièce n'était finalement pas là, ou pas la bonne. */
export function annulerReception(dossierId, ligneId) {
  return maj('Réception annulée', (e) => {
    const l = ligneDe(e, dossierId, ligneId);
    if (!l) return null;
    l.commande = l.commandeLe ? 'commandee' : 'a_commander';
    l.recueLe = null;
    return l;
  }, { cible: { type: 'dossiers', id: dossierId } });
}

/** Toutes les pièces d'un dossier passent d'un coup en commandé. */
export function commanderToutLeDossier(dossierId, infos) {
  const o = infos || {};
  let n = 0;
  maj('Commande passée', (e) => {
    const d = lit.dossier(e, dossierId);
    if (!d) return null;
    for (const l of d.lignes || []) {
      if (l.commande !== 'a_commander') continue;
      l.commande = 'commandee';
      l.fournisseurId = o.fournisseurId || l.fournisseurId || null;
      l.attendueLe = o.attendueLe || l.attendueLe || null;
      l.commandeLe = Date.now();
      n++;
    }
    return d;
  }, { cible: { type: 'dossiers', id: dossierId } });
  return n;
}

function ligneDe(e, dossierId, ligneId) {
  const d = lit.dossier(e, dossierId);
  if (!d) return null;
  return (d.lignes || []).find(l => l.id === ligneId) || null;
}

/** Sort les pièces d'un dossier du stock, d'un seul geste. Rend le compte de
 *  ce qui est sorti et de ce qui manquait. */
export function servirDossier(dossierId) {
  const sorties = [];
  const manques = [];
  maj('Pièces sorties du stock', (e) => {
    const d = lit.dossier(e, dossierId);
    if (!d) return;
    for (const l of d.lignes) {
      if (l.type !== 'piece' || !l.pieceId || l.sortieFaite) continue;
      const p = lit.piece(e, l.pieceId);
      if (!p) continue;
      const q = nombre(l.qte, 0);
      if (q <= 0) continue;
      if (p.qte < q) { manques.push({ piece: p, demande: q, dispo: p.qte }); continue; }

      const avant = p.qte;
      p.qte = cts(avant - q);
      p.maj = Date.now();
      e.mouvements.push(nouveauMouvement({
        pieceId: p.id, sens: 'sortie', qte: q, avant, apres: p.qte,
        prixUnit: nombre(p.prixAchat), dossierId: d.id,
        motif: 'Dossier ' + (d.numero || ''), qui: qui()
      }));
      l.sortieFaite = true;
      sorties.push({ piece: p, qte: q });
    }
    d.maj = Date.now();
  }, { cible: { type: 'dossiers', id: dossierId } });
  return { sorties, manques };
}

/** Rend au stock ce qu'un dossier avait pris : annulation, pièce non montée. */
export function rendreAuStock(dossierId, ligneId) {
  return maj('Pièce rendue au stock', (e) => {
    const d = lit.dossier(e, dossierId);
    if (!d) return null;
    const l = d.lignes.find(x => x.id === ligneId);
    if (!l || !l.pieceId || !l.sortieFaite) return null;
    const p = lit.piece(e, l.pieceId);
    if (!p) return null;
    const q = nombre(l.qte, 0);
    const avant = p.qte;
    p.qte = cts(avant + q);
    p.maj = Date.now();
    e.mouvements.push(nouveauMouvement({
      pieceId: p.id, sens: 'retour', qte: q, avant, apres: p.qte,
      dossierId: d.id, motif: 'Retour dossier ' + (d.numero || ''), qui: qui()
    }));
    l.sortieFaite = false;
    return p;
  }, { cible: { type: 'dossiers', id: dossierId } });
}

/* ==========================================================================
   DEVIS
   ========================================================================== */

/** Fige l'état du dossier dans un devis numéroté. */
export function creerDevis(dossierId, champs) {
  return maj('Devis créé', (e) => {
    const d = lit.dossier(e, dossierId);
    if (!d) return null;
    return devisDuDossier(e, d, champs);
  }, { cible: { type: 'dossiers', id: dossierId } });
}

/* Le devis d'un dossier, fabriqué dans l'état qu'on a en main. Partagé par
   « Créer le devis » et par le devis express : écrit une fois, juste partout. */
function devisDuDossier(e, d, champs) {
  const r = e.reglages;
  const anciens = (e.devis || []).filter(x => x.dossierId === d.id);

  const dv = nouveauDevis(Object.assign({
    numero: prochainNumero(e, 'devis'),
    dossierId: d.id,
    clientId: d.clientId,
    vehiculeId: d.vehiculeId,
    version: anciens.length + 1,
    lignes: lignesDeDevis(d.lignes),
    remiseGlobale: d.remiseGlobale,
    objet: d.titre || '',
    valableJusquau: plusJours(Date.now(), nombre(r.validiteDevis, 30))
  }, champs));

  e.devis.push(dv);
  if (!Array.isArray(d.devisIds)) d.devisIds = [];
  d.devisIds.push(dv.id);
  d.maj = Date.now();
  return dv;
}

/* ==========================================================================
   LE DEVIS EXPRESS
   Une plaque, une prestation, et le devis est là — avec ses pièces, leurs
   prix, et ce qui manque au stock déjà mis au panier. Voir domain/recettes.js
   pour la façon dont l'outil sait quoi mettre.
   ========================================================================== */

/**
 * Prépare un devis d'un seul geste : le client et le véhicule s'il le faut,
 * le dossier, ses lignes, le panier — et le devis lui-même quand c'est permis.
 * Un seul geste, donc un seul « Annuler ».
 *
 * @param {object} o {
 *   vehiculeId | vehicule (champs d'un véhicule à créer),
 *   clientId | client (champs d'un client à créer),
 *   codeMoteur        à retenir sur le véhicule s'il ne le portait pas,
 *   prestationIds     ce qu'on chiffre,
 *   avec              clés des pièces « souvent ajoutées » qu'on prend aussi,
 *   demande           ce que le client a dit,
 *   creerLeDevis      vrai, faux, ou absent : alors le réglage décide
 * }
 * @returns {object|null} { dossier, devis, plan, vehicule, client }
 */
export function preparerDevisExpress(o) {
  const opts = o || {};
  /* Ce qui manque se voit AVANT de rien écrire : sinon le client était créé,
     puis le geste s'arrêtait faute de plaque — un client orphelin, et un
     « Annuler » de plus dans la pile. */
  const vehiculeConnu = opts.vehiculeId && lit.vehicule(S.etat, opts.vehiculeId);
  const plaqueDonnee = opts.vehicule && plaqueNue(opts.vehicule.immat);
  if (!vehiculeConnu && !plaqueDonnee) return null;
  if (!(opts.prestationIds || []).some(id => lit.prestation(S.etat, id))) return null;
  return maj('Devis express préparé', (e) => {
    /* --- le client ---------------------------------------------------------- */
    let client = opts.clientId ? lit.client(e, opts.clientId) : null;
    let vehicule = opts.vehiculeId ? lit.vehicule(e, opts.vehiculeId) : null;
    if (!client && vehicule && vehicule.clientId) client = lit.client(e, vehicule.clientId);
    if (!client && opts.client && (opts.client.nom || opts.client.societe || opts.client.tel)) {
      client = nouveauClient(opts.client);
      e.clients.push(client);
    }

    /* --- le véhicule -------------------------------------------------------- */
    if (!vehicule && opts.vehicule && plaqueNue(opts.vehicule.immat)) {
      vehicule = nouveauVehicule(Object.assign({}, opts.vehicule, { clientId: client ? client.id : null }));
      e.vehicules.push(vehicule);
    }
    if (!vehicule) return null;
    if (client && !vehicule.clientId) vehicule.clientId = client.id;
    /* Le code moteur, une fois tapé, est retenu : c'est ce qui fera que la
       prochaine fois, l'outil n'aura plus besoin qu'on le lui dise. */
    const code = codeMoteurNet(opts.codeMoteur);
    if (code && code !== vehicule.codeMoteur) { vehicule.codeMoteur = code; vehicule.maj = Date.now(); }

    /* --- le plan ------------------------------------------------------------
       Recalculé ICI, dans l'état qu'on modifie, plutôt que repris de l'écran :
       entre l'aperçu et le geste, un autre onglet a pu changer un prix. */
    const ids = (opts.prestationIds || []).filter(id => lit.prestation(e, id));
    if (!ids.length) return null;
    const ctx = lit.prixDe(e, client ? client.id : vehicule.clientId);
    const plan = devisExpress(e, vehicule, ids, ctx, null, opts.avec || []);
    const avec = new Set(opts.avec || []);

    /* --- le dossier --------------------------------------------------------- */
    const types = plan.blocs.map(b => b.ligne.type);
    const nature = types.every(t => t === 'electro') ? 'electro'
      : (types.some(t => t === 'electro') ? 'mixte' : 'meca');
    const d = nouveauDossier({
      numero: prochainNumero(e, 'dossier'),
      clientId: client ? client.id : vehicule.clientId,
      vehiculeId: vehicule.id,
      titre: plan.blocs.map(b => b.prestation.libelle).join(' + ').slice(0, 120),
      nature,
      /* Le véhicule n'est pas forcément au garage : c'est une demande de prix.
         L'étape le dit, et il n'occupe aucune place du parc. */
      etape: 'devis',
      demandeDePrix: true,
      demande: String(opts.demande || '').slice(0, 2000),
      entree: Date.now()
    });

    for (const b of plan.blocs) {
      const lp = nouvelleLigne(Object.assign({}, b.ligne, { auto: b.niveau ? b.confiance : 'a_completer' }));
      d.lignes.push(lp);
      const pieces = b.pieces.concat(b.suggestions.filter(x => avec.has(x.cle)));
      d.lignes.push(...lignesDesPieces(pieces, lp.id));
    }
    e.dossiers.push(d);

    /* --- le devis, quand c'est permis -------------------------------------- */
    const regl = reglageAuto(e);
    const creer = opts.creerLeDevis === true
      || (opts.creerLeDevis === undefined && regl.niveau === 'seul_si_sur' && plan.confiance === 'sur');
    const dv = creer ? devisDuDossier(e, d, {}) : null;

    return { dossier: d, devis: dv, plan, vehicule, client };
  });
}

/**
 * Les lignes de pièces d'une proposition, rattachées à leur prestation.
 *
 * Le panier : ce qui n'est pas au stock et dont on connaît la référence part
 * en « à commander », chez le fournisseur habituel. On ne commande rien — on
 * prépare, la commande reste un geste. Une ligne sans référence n'a rien à
 * commander.
 */
function lignesDesPieces(pieces, pour) {
  return pieces.map(p => {
    const l = nouvelleLigne(Object.assign({}, p.ligne, { pour, auto: p.confiance }));
    if (!p.enStock && l.ref) {
      l.commande = 'a_commander';
      l.fournisseurId = p.fournisseurId || null;
    }
    return l;
  });
}

/**
 * Pose sous une prestation du dossier les pièces que l'outil y met
 * d'habitude — et, parmi les « souvent ajoutées », celles qu'on a cochées.
 * Recalculé ici, sur l'état qu'on modifie : entre l'affichage et le geste, un
 * prix a pu changer, ou quelqu'un a déjà posé ces pièces dans un autre onglet.
 *
 * @returns {object|null} { ajoutees, panier }
 */
export function ajouterPiecesHabituelles(dossierId, ligneId, avec) {
  /* Rien à poser, rien à annuler : un geste vide ne doit pas laisser dans
     la pile un « Annuler » qui ne ferait rien — ou pire, qui défairait le
     geste d'avant sans qu'on le voie. */
  const d0 = lit.dossier(S.etat, dossierId);
  if (!d0 || !piecesHabituelles(S.etat, d0, lit.prixDe(S.etat, d0.clientId))
    .some(x => x.ligne.id === ligneId)) return null;
  return maj('Pièces habituelles ajoutées', (e) => {
    const d = lit.dossier(e, dossierId);
    if (!d) return null;
    const ctx = lit.prixDe(e, d.clientId);
    const cible = piecesHabituelles(e, d, ctx).find(x => x.ligne.id === ligneId);
    if (!cible) return null;
    const p = cible.proposition;
    const voulues = new Set(avec || []);
    const lignes = lignesDesPieces(p.pieces.concat(p.suggestions.filter(x => voulues.has(x.cle))), ligneId);
    if (!lignes.length) return null;

    /* Sous la prestation, après ce qui la suit déjà jusqu'à la prochaine
       prestation : la lecture du dossier reste celle d'un devis. */
    const i = d.lignes.findIndex(l => l.id === ligneId);
    let j = i + 1;
    while (j < d.lignes.length && !['mo', 'forfait', 'electro', 'titre'].includes(d.lignes[j].type)) j++;
    d.lignes.splice(j, 0, ...lignes);
    d.maj = Date.now();
    return { ajoutees: lignes.length, panier: lignes.filter(l => l.commande === 'a_commander').length };
  }, { cible: { type: 'dossiers', id: dossierId } });
}

export function envoyerDevis(devisId) {
  return maj('Devis envoyé', (e) => {
    const dv = lit.devis(e, devisId);
    if (!dv) return null;
    dv.statut = 'envoye';
    dv.envoyeLe = Date.now();
    /* Ce qui est parti chez le client a été relu par celui qui l'envoie. */
    for (const l of dv.lignes || []) l.auto = null;
    /* Le devis parti est un engagement de prix, TVA comprise : le TTC que le
       client a sous les yeux doit rester celui-là, quoi qu'on règle ensuite. */
    figerLaTvaDe(e, dv);
    dv.maj = Date.now();
    /* Le dossier passe en attente de réponse : c'est l'état réel, et le
       tableau de l'atelier doit le montrer sans qu'on y pense. */
    const d = lit.dossier(e, dv.dossierId);
    if (d && (d.etape === 'devis' || d.etape === 'diag' || d.etape === 'accueil')) d.etape = 'accord';
    return dv;
  }, { cible: { type: 'devis', id: devisId } });
}

/** Le client dit oui. Les travaux peuvent commencer. */
export function accepterDevis(devisId, signature) {
  return maj('Devis accepté', (e) => {
    const dv = lit.devis(e, devisId);
    if (!dv) return null;
    dv.statut = 'accepte';
    dv.repondeLe = Date.now();
    if (signature) dv.signature = Object.assign({ quand: Date.now() }, signature);
    dv.maj = Date.now();

    const d = lit.dossier(e, dv.dossierId);
    if (d) {
      /* Les lignes acceptées redeviennent celles du dossier : c'est ce que
         l'atelier va faire, et c'est ce qui partira en facture.
         Mais ce qui s'est passé DANS le dossier depuis la création du devis
         reste vrai : une pièce commandée entre-temps est commandée, une pièce
         déjà sortie du rayon est sortie. On le reprend ligne par ligne, par
         identifiant (un devis garde ceux des lignes qu'il fige). Recopier le
         devis tel quel remettait « à commander » une pièce déjà commandée. */
      const avant = new Map((d.lignes || []).map(l => [l.id, l]));
      d.lignes = figerLignes(dv.lignes).map(l => {
        const a = avant.get(l.id);
        for (const k of CHAMPS_ACHAT) l[k] = a ? (a[k] === undefined ? null : a[k]) : null;
        l.fournisseurId = a ? (a.fournisseurId || null) : null;
        if (a && a.sortieFaite) l.sortieFaite = true;
        if (a && a.fait) l.fait = true;
        /* Le client a accepté ces lignes : il n'y a plus rien à relire. */
        l.auto = null;
        return l;
      });
      /* Ce qui a été ajouté au dossier APRÈS le devis, et déjà acheté ou sorti
         du rayon, ne disparaît pas avec l'accord : une pièce commandée est en
         route, qu'elle soit au devis ou non. Ce qui n'était qu'au panier s'en
         va avec les lignes que le client n'a pas eues sous les yeux. On le dit. */
      const ids = new Set((dv.lignes || []).map(l => l.id));
      const gardees = [], perdues = [];
      for (const a of avant.values()) {
        if (ids.has(a.id) || a.type !== 'piece') continue;
        if (a.commande === 'commandee' || a.commande === 'recue' || a.sortieFaite) gardees.push(a);
        else if (a.commande === 'a_commander') perdues.push(a);
      }
      d.lignes.push(...gardees);
      if (gardees.length || perdues.length) {
        if (!Array.isArray(d.notes)) d.notes = [];
        d.notes.push({ id: id('not'), quand: Date.now(), qui: qui(), texte: 'Accord du devis '
          + (dv.numero || '') + ' : '
          + (gardees.length ? gardees.length + ' pièce(s) achetée(s) hors devis gardée(s) au dossier ('
            + gardees.map(l => l.libelle || l.ref).join(', ') + ') — elles iront sur la facture, le client ne les a pas vues au devis. ' : '')
          + (perdues.length ? perdues.length + ' pièce(s) hors devis retirée(s) du panier ('
            + perdues.map(l => l.libelle || l.ref).join(', ') + ').' : '') });
      }
      d.remiseGlobale = dv.remiseGlobale;
      confirmerDemande(e, d);
      if (d.etape === 'accord' || d.etape === 'devis') d.etape = 'atelier';
      d.maj = Date.now();
    }
    return dv;
  }, { cible: { type: 'devis', id: devisId } });
}

export function refuserDevis(devisId, motif) {
  return maj('Devis refusé', (e) => {
    const dv = lit.devis(e, devisId);
    if (!dv) return null;
    dv.statut = 'refuse';
    dv.repondeLe = Date.now();
    if (motif) dv.motDuJour = motif;
    dv.maj = Date.now();

    /* Les lignes du dossier peuvent être celles d'un AUTRE devis, accepté ou
       encore en attente : vider tout « le panier » au refus d'une version 1
       vidait celui de la version 2 signée. On ne retire donc du panier que ce
       qui n'appartient qu'au devis refusé — un complément dont le client ne
       veut pas — et on dit ce qui reste dans le dossier, qui partirait sinon
       sur la facture. Le panier d'une demande de prix, lui, ne compte nulle
       part tant que le client n'a pas dit oui. */
    const d = lit.dossier(e, dv.dossierId);
    const autres = (e.devis || []).filter(x => x.dossierId === dv.dossierId && x.id !== dv.id
      && (x.statut === 'accepte' || x.statut === 'envoye'));
    if (d && !d.demandeDePrix) {
      if (!Array.isArray(d.notes)) d.notes = [];
      if (autres.some(x => x.statut === 'accepte')) {
        const vivantes = new Set(autres.flatMap(x => (x.lignes || []).map(l => l.id)));
        const duRefus = new Set((dv.lignes || []).map(l => l.id));
        const seules = (d.lignes || []).filter(l => duRefus.has(l.id) && !vivantes.has(l.id));
        let retirees = 0;
        for (const l of seules) {
          if (l.commande !== 'a_commander') continue;
          l.commande = null; l.fournisseurId = null;
          retirees++;
        }
        const commandees = seules.filter(l => l.commande === 'commandee' || l.commande === 'recue');
        if (seules.length) {
          d.notes.push({ id: id('not'), quand: Date.now(), qui: qui(), texte: 'Devis ' + (dv.numero || '')
            + ' refusé : ' + (retirees ? retirees + ' pièce(s) retirée(s) du panier. ' : '')
            + (commandees.length ? commandees.length + ' déjà commandée(s) : à décommander ou à garder ('
              + commandees.map(l => l.libelle || l.ref).join(', ') + '). ' : '')
            + seules.length + ' ligne(s) qu’il était seul à porter restent au dossier ('
            + seules.map(l => l.libelle || l.ref).join(', ') + ') — à retirer, sinon elles iront sur la facture.' });
        }
      } else {
        const restent = (d.lignes || []).filter(l => l.commande === 'a_commander').length;
        if (restent) {
          d.notes.push({ id: id('not'), quand: Date.now(), qui: qui(),
            texte: 'Devis refusé : ' + restent + (restent > 1 ? ' pièces restent' : ' pièce reste')
              + ' « à commander » dans le dossier — à retirer si le client n’en veut plus.' });
        }
      }
    }
    return dv;
  }, { cible: { type: 'devis', id: devisId } });
}

/* ==========================================================================
   FACTURES
   EBP tient la facturation officielle. Ici on prépare, on suit, on encaisse —
   et on reporte le numéro qu'EBP a donné.
   ========================================================================== */

export function creerFacture(dossierId, champs) {
  return maj('Facture préparée', (e) => {
    const d = lit.dossier(e, dossierId);
    if (!d) return null;
    if (d.factureId) return lit.facture(e, d.factureId);   // jamais deux fois

    const r = e.reglages;

    /* Le dernier devis accepté sert de référence : c'est ce que le client a
       signé, et c'est ce qu'on doit pouvoir lui remontrer. On le cherche
       AVANT de fabriquer la facture, parce qu'il porte une chose qu'elle doit
       savoir : l'acompte qui avait été demandé. */
    const acceptes = (e.devis || []).filter(x => x.dossierId === d.id && x.statut === 'accepte');
    const accepte = acceptes.slice()
      .sort((a, b) => (b.repondeLe || 0) - (a.repondeLe || 0))[0];

    /* Mais l'acompte ne se lit pas sur ce seul dernier devis. Un avenant
       (« Nouvelle version », ou « Créer un devis » depuis le dossier) repart
       avec un acompte à zéro : la facture oubliait alors les 500 € laissés à
       la signature de la v1, et rien ne les rappelait. On retient donc le PLUS
       GRAND acompte des versions acceptées, pas leur somme : l'acompte d'un
       devis est le total demandé pour ce document (l'impression le déduit de
       son total), et une version tirée d'un brouillon le recopie — l'ajouter
       le compterait deux fois. Un complément se saisit donc en nouveau total
       sur la v2. Revers assumé : une v2 remise à zéro exprès ne fait pas
       taire la v1 ; ce n'est qu'un rappel, qui s'éteint dès que les
       règlements le couvrent. */
    const acompteDemande = acceptes.reduce((m, x) => Math.max(m, nombre(x.acompte, 0)), 0);

    const f = nouvelleFacture(Object.assign({
      numero: prochainNumero(e, 'facture'),
      dossierId: d.id,
      clientId: d.clientId,
      vehiculeId: d.vehiculeId,
      lignes: figerLignes(d.lignes).map(l => Object.assign(l, { auto: null })),
      remiseGlobale: d.remiseGlobale,
      statut: 'attente',
      echeanceLe: plusJours(Date.now(), nombre(r.delaiPaiement, 30)),
      acompteDemande
    }, champs));

    if (accepte) f.devisId = accepte.id;

    e.factures.push(f);
    d.factureId = f.id;
    /* On facture : le travail a été fait, ce n'est plus une demande de prix. */
    d.demandeDePrix = false;
    d.maj = Date.now();
    return f;
  }, { cible: { type: 'dossiers', id: dossierId } });
}

/*
 * FIGER LA TVA D'UN DOCUMENT QUI PART.
 *
 * Trois portes mènent dehors — émettre une facture, envoyer un devis,
 * encaisser au comptoir sans passer par « émettre ». Les trois doivent figer,
 * sinon la plus discrète laisse une facture payée se faire recalculer six mois
 * plus tard et partir en relance chez une cliente qui a tout réglé.
 *
 * On fige le taux ET l'assujettissement : « 0 % » et « pas assujetti » ne sont
 * pas la même chose, et un document à 0 % hors franchise n'a pas à porter la
 * mention de l'article 293 B.
 */
function figerLaTvaDe(etat, doc) {
  if (!doc || (doc.tauxTva !== null && doc.tauxTva !== undefined)) return doc;
  const ctx = lit.prixDe(etat, doc.clientId);
  doc.tauxTva = ctx.tvaApplicable ? nombre(ctx.tva, 0) : 0;
  doc.tvaFranchise = !ctx.tvaApplicable;
  return doc;
}

/**
 * Fige la TVA de TOUS les documents déjà partis, avec la valeur du jour.
 *
 * À appeler AVANT d'écrire un nouveau réglage de TVA : c'est le seul instant
 * où l'ancienne valeur est encore en main, donc le seul où l'on fige la vraie.
 * Changer le taux ne doit pas réécrire l'histoire — une facture émise,
 * encaissée et saisie dans EBP a un TTC qui est sur un papier, chez un client.
 *
 * Un devis en brouillon et une facture préparée ne sont pas concernés : ils
 * n'ont rien promis à personne et doivent suivre le nouveau réglage.
 *
 * @returns {number} combien de documents ont été figés
 */
export function figerLaTvaDesDocumentsPartis(etat) {
  const r = etat.reglages || {};
  const taux = r.tvaApplicable === false ? 0 : nombre(r.tauxTva, 20);
  const franchise = r.tvaApplicable === false;
  let combien = 0;

  const figer = (doc) => {
    if (doc.tauxTva !== null && doc.tauxTva !== undefined) return;
    doc.tauxTva = taux;
    doc.tvaFranchise = franchise;
    combien++;
  };

  for (const f of etat.factures || []) if (f.statut !== 'attente') figer(f);
  for (const d of etat.devis || []) if (d.statut !== 'brouillon') figer(d);
  return combien;
}

export function emettreFacture(factureId) {
  return maj('Facture émise', (e) => {
    const f = lit.facture(e, factureId);
    if (!f) return null;
    f.statut = 'emise';
    f.emiseLe = Date.now();
    if (!f.echeanceLe) f.echeanceLe = plusJours(Date.now(), nombre(e.reglages.delaiPaiement, 30));
    /* ÉMETTRE, C'EST FIGER. Le taux de TVA appartient désormais à cette
       facture et non plus aux réglages : ce qui est parti chez le client et
       dans EBP ne doit pas se recalculer parce qu'on a changé un réglage six
       mois plus tard. */
    figerLaTvaDe(e, f);
    f.maj = Date.now();
    return f;
  }, { cible: { type: 'factures', id: factureId } });
}

/** Enregistre un encaissement et met le statut d'accord avec le reste dû. */
export function encaisser(factureId, montant, mode, note) {
  return maj('Règlement enregistré', (e) => {
    const f = lit.facture(e, factureId);
    if (!f) return null;
    const m = cts(nombre(montant, 0));
    if (m === 0) return null;

    f.reglements.push({ id: id('reg'), quand: Date.now(), montant: m, mode: mode || 'cb', note: note || '', qui: qui() });
    if (!f.emiseLe) { f.emiseLe = Date.now(); }

    /* Encaisser au comptoir sans passer par « Émettre » est le geste normal
       d'un comptant : il fait sortir la facture de l'attente, donc il fige.
       Et il fige AVANT de calculer le reste dû, sinon le statut « soldée » se
       déciderait sur un taux qui n'est pas celui qu'on vient de fixer. */
    figerLaTvaDe(e, f);

    const t = totaux(f, lit.prixDe(e, f.clientId));
    f.statut = t.reste <= 0.005 ? 'reglee' : (t.regle > 0 ? 'partiel' : 'emise');
    f.maj = Date.now();
    return f;
  }, { cible: { type: 'factures', id: factureId } });
}

/** Marque une facture comme reportée dans EBP, avec son numéro là-bas. */
export function reporterDansEbp(quoi, identifiant, numeroEbp) {
  return maj('Reporté dans EBP', (e) => {
    const liste = quoi === 'client' ? e.clients : (quoi === 'devis' ? e.devis : e.factures);
    const x = (liste || []).find(o => o.id === identifiant);
    if (!x) return null;
    x.ebp = Date.now();
    if (numeroEbp) x.numeroEbp = numeroEbp;
    x.maj = Date.now();
    return x;
  });
}

/* ==========================================================================
   LE PARC
   ========================================================================== */

/** Pose un véhicule sur une place. Rend false si la place est déjà prise. */
export function garer(dossierId, place, motif) {
  let ok = true;
  maj('Véhicule garé', (e) => {
    const d = lit.dossier(e, dossierId);
    if (!d) { ok = false; return; }
    if (place) {
      const occupant = (e.dossiers || []).find(x =>
        x.id !== dossierId && !x.archive && x.place === place && ETAPES_OUVERTES.includes(x.etape));
      if (occupant) { ok = false; return; }
    }
    d.place = place || null;
    if (motif) d.motifParc = motif;
    if (place && !d.entree) d.entree = Date.now();
    d.maj = Date.now();
  }, { cible: { type: 'dossiers', id: dossierId } });
  return ok;
}

export const degarer = (dossierId) => garer(dossierId, null);

/* ==========================================================================
   LE PLANNING
   ========================================================================== */

export function poserCreneau(champs) {
  return maj('Créneau posé', (e) => {
    const c = Object.assign({ id: id('cre'), cree: Date.now() }, champs);
    if (typeof c.fin !== 'number' || c.fin <= c.debut) c.fin = c.debut + 30 * 60000;
    e.creneaux.push(c);
    return c;
  });
}

export function deplacerCreneau(creneauId, debut, userId) {
  return maj('Créneau déplacé', (e) => {
    const c = (e.creneaux || []).find(x => x.id === creneauId);
    if (!c) return null;
    const duree = c.fin - c.debut;
    c.debut = debut;
    c.fin = debut + duree;
    if (userId !== undefined && userId !== null) c.userId = userId;
    return c;
  }, { journal: false });
}

/** Accepte une demande venue du portail confrère : elle devient un vrai créneau. */
export function accepterDemande(creneauId, userId) {
  return maj('Demande de créneau acceptée', (e) => {
    const c = (e.creneaux || []).find(x => x.id === creneauId);
    if (!c) return null;
    c.demande = false;
    if (userId) c.userId = userId;
    return c;
  });
}

/* ==========================================================================
   ÉLECTRONIQUE — Autotuner
   ========================================================================== */

export function enregistrerIntervention(champs) {
  return maj('Intervention électronique enregistrée', (e) => {
    const i = nouvelleIntervention(Object.assign({ par: qui() }, champs));
    e.interventions.push(i);
    reconcilierCredits(e, i);
    return i;
  });
}

export function terminerIntervention(interventionId, etat, resultat) {
  return maj('Intervention terminée', (e) => {
    const i = lit.intervention(e, interventionId);
    if (!i) return null;
    i.etat = etat || 'ok';
    if (resultat !== undefined) i.resultat = resultat;
    reconcilierCredits(e, i);
    return i;
  }, { cible: { type: 'interventions', id: interventionId } });
}

/** Modifie une intervention et remet le solde de crédits d'accord avec elle. */
export function modifierIntervention(interventionId, champs) {
  return maj('Intervention modifiée', (e) => {
    const i = lit.intervention(e, interventionId);
    if (!i) return null;
    Object.assign(i, champs);
    reconcilierCredits(e, i);
    return i;
  }, { cible: { type: 'interventions', id: interventionId } });
}

/**
 * Remet le solde d'accord avec CETTE intervention.
 *
 * Le solde de l'outil vaut ce qu'il vaut : la somme des interventions réussies
 * depuis la dernière mise à niveau sur l'appareil. Chaque intervention se
 * souvient donc de ce qu'elle a déjà fait retirer (`creditsDebites`), et on ne
 * bouge que l'écart.
 *
 * Trois cas, et c'est tout :
 *   • elle devient réussie      → on retire ce qui manque ;
 *   • on corrige son nombre de crédits → on ajuste de la différence ;
 *   • elle cesse d'être réussie → on rend ce qu'on avait retiré, parce que
 *     c'est l'enregistrement qui était faux, pas l'appareil. Si les crédits ont
 *     réellement été consommés, « Corriger le solde » a le dernier mot — c'est
 *     l'appareil qui fait foi, jamais nous.
 *
 * Sans cette réconciliation, rouvrir puis refermer une intervention mangeait
 * les crédits une deuxième fois, et changer son nombre de crédits après coup ne
 * changeait rien du tout.
 */
function reconcilierCredits(e, i) {
  /* Compteur éteint : on n'entretient pas un solde que personne ne regarde.
     Les crédits notés sur les interventions restent, ils ne bougent plus. */
  if (e.reglages.suiviCredits === false) return;
  if (!e.credits) e.credits = { solde: 0, historique: [] };
  const du = i.etat === 'ok' ? nombre(i.credits, 0) : 0;
  const deja = nombre(i.creditsDebites, 0);
  const ecart = cts(du - deja);
  if (ecart === 0) return;

  e.credits.solde = cts(nombre(e.credits.solde) - ecart);
  i.creditsDebites = du;
  e.credits.historique.push({
    id: id('cre'),
    quand: Date.now(),
    sens: ecart > 0 ? 'sortie' : 'retour',
    n: Math.abs(ecart),
    solde: e.credits.solde,
    qui: qui(),
    motif: (i.ecu && i.ecu.type) ? i.ecu.type : 'Intervention',
    interventionId: i.id
  });
}

/** Recharge de crédits Autotuner. */
export function rechargerCredits(n, cout, note) {
  return maj('Crédits Autotuner rechargés', (e) => {
    if (!e.credits) e.credits = { solde: 0, historique: [] };
    const q = nombre(n, 0);
    e.credits.solde = cts(nombre(e.credits.solde) + q);
    e.credits.historique.push({
      id: id('cre'), quand: Date.now(), sens: 'entree', n: q,
      solde: e.credits.solde, cout: nombre(cout, 0), motif: note || 'Recharge', qui: qui()
    });
    if (nombre(cout) > 0 && q > 0) e.reglages.prixCredit = cts(nombre(cout) / q);
    return e.credits.solde;
  });
}

/** Corrige le solde à la main, quand l'appareil et l'outil ne disent pas la
 *  même chose. C'est l'appareil qui a raison. */
export function ajusterCredits(solde, note) {
  return maj('Solde de crédits corrigé', (e) => {
    if (!e.credits) e.credits = { solde: 0, historique: [] };
    const avant = nombre(e.credits.solde);
    e.credits.solde = nombre(solde, 0);
    e.credits.historique.push({
      id: id('cre'), quand: Date.now(), sens: 'ajustement',
      n: cts(e.credits.solde - avant), solde: e.credits.solde,
      motif: note || 'Mise à niveau sur l’appareil', qui: qui()
    });
    return e.credits.solde;
  });
}

/* ==========================================================================
   PENSE-BÊTES ET APPELS
   ========================================================================== */

export function poserTache(champs) {
  return maj('Pense-bête posé', (e) => {
    const t = Object.assign({ id: id('tac'), par: qui(), cree: Date.now(), faite: false }, champs);
    e.taches.push(t);
    return t;
  });
}

export function cocherTache(tacheId, faite) {
  return maj(null, (e) => {
    const t = (e.taches || []).find(x => x.id === tacheId);
    if (!t) return null;
    t.faite = faite === undefined ? !t.faite : !!faite;
    t.faiteLe = t.faite ? Date.now() : null;
    return t;
  }, { journal: false });
}

export function enregistrerAppel(champs) {
  return maj('Appel enregistré', (e) => {
    const a = Object.assign({ id: id('app'), quand: Date.now(), par: qui() }, champs);
    e.appels.push(a);
    return a;
  });
}

/* ==========================================================================
   MÉNAGE
   Un outil qui ne jette rien finit par ne plus rien montrer. Ce ménage est
   toujours volontaire : jamais déclenché tout seul, jamais sans compte rendu.
   ========================================================================== */

export function menage(options) {
  const o = options || {};
  const bilan = { creneaux: 0, dossiers: 0, journal: 0, appels: 0 };
  maj('Ménage effectué', (e) => {
    const limite = Date.now() - nombre(o.jours, 90) * JOUR;

    if (o.creneaux !== false) {
      const avant = e.creneaux.length;
      e.creneaux = e.creneaux.filter(c => c.fin >= limite || c.demande);
      bilan.creneaux = avant - e.creneaux.length;
    }
    if (o.dossiers) {
      for (const d of e.dossiers) {
        if (!d.archive && d.etape === 'livre' && (d.sortie || d.maj || 0) < limite) {
          d.archive = true; bilan.dossiers++;
        }
      }
    }
    if (o.appels !== false) {
      const avant = e.appels.length;
      e.appels = e.appels.filter(a => !a.traite || a.quand >= limite);
      bilan.appels = avant - e.appels.length;
    }
    if (o.journal) {
      const avant = e.journal.length;
      e.journal = e.journal.filter(j => j.quand >= limite);
      bilan.journal = avant - e.journal.length;
    }
  });
  return bilan;
}
