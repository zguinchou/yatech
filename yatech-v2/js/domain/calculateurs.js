/* ==========================================================================
   YATECH — la mémoire des calculateurs
   --------------------------------------------------------------------------
   Le temps perdu en électronique, ce n'est pas la lecture : c'est la demi-heure
   passée à chercher par où entrer. Un EDC17 qui se lit par la prise mais ne
   s'écrit qu'au bench, on ne le découvre qu'en essayant — une fois. La
   deuxième fois, l'atelier doit s'en souvenir à notre place.

   Ce module ne devine rien et ne contient aucune base de données : tout sort
   des interventions déjà enregistrées dans ce garage. Ce qu'on sait, on le
   sait parce qu'on l'a fait.

   Une voie, ici, c'est un couple opération + accès : « lecture par OBD »,
   « écriture au bench ». C'est ça qu'on retient, pas le calculateur tout seul :
   savoir qu'un EDC17C64 « se fait par OBD » ne sert à rien si c'est vrai en
   lecture et faux en écriture.
   ========================================================================== */

import { PROTOCOLES, OPERATIONS_ELECTRO, MODIFICATIONS_ELECTRO,
  CONTROLES_ELECTRO, OPERATIONS_QUI_ECRIVENT } from './schema.js';
import { nombre } from '../core/util.js';
import { prixPrestation, ligneChiffree } from './calculs.js';

/** La clé de regroupement : deux orthographes du même boîtier doivent tomber
 *  ensemble. « EDC17 C64 », « edc17-c64 » et « EDC17C64 » sont le même. */
export function cleCalculateur(type) {
  return String(type || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** Le type saisi sur une intervention, tel quel. */
export function typeCalculateur(i) {
  return String((i && i.ecu && i.ecu.type) || '').trim();
}

/** La médiane, pas la moyenne : une intervention qui a traîné trois heures
 *  parce que le client parlait ne doit pas fausser l'estimation. */
function mediane(liste) {
  const l = liste.filter(n => n > 0).sort((a, b) => a - b);
  if (!l.length) return 0;
  const m = Math.floor(l.length / 2);
  return l.length % 2 ? l[m] : Math.round((l[m - 1] + l[m]) / 2);
}

function voieNeuve(operation, protocole) {
  return {
    operation, protocole,
    ok: 0, ko: 0, dernier: 0,
    minutes: [], credits: [],
    /* Ce que l'intervention réussie la plus récente a laissé comme note :
       c'est souvent là qu'est le piège de branchement. */
    astuce: ''
  };
}

/**
 * Tout ce que le garage sait d'un type de calculateur.
 * @param {object} etat   l'état complet
 * @param {string} type   le type cherché ; la casse et les tirets sont ignorés
 * @param {string} [sauf] identifiant d'une intervention à ne PAS compter.
 *        Une fiche ouverte en modification s'apprendrait sinon à elle-même :
 *        elle citerait son propre accès comme s'il avait fait ses preuves, et
 *        annoncerait un boîtier « déjà ouvert 3 fois » alors qu'on est en
 *        train d'écrire la troisième.
 * @returns {object|null} null si on ne l'a jamais ouvert
 */
export function ficheCalculateur(etat, type, sauf) {
  const cle = cleCalculateur(type);
  if (!cle) return null;

  const fiche = {
    type: String(type || '').trim(), marque: '', nb: 0, reussies: 0, dernier: 0,
    vehicules: [], voies: [], operations: [], modifications: []
  };
  const voies = new Map();
  const vus = new Set();
  const modifs = new Map();

  for (const i of etat.interventions || []) {
    if (sauf && i.id === sauf) continue;
    if (cleCalculateur(typeCalculateur(i)) !== cle) continue;
    /* Une intervention prévue ou annulée n'apprend rien : elle n'a pas eu
       lieu. On ne retient que ce qui a été tenté pour de bon. */
    if (i.etat !== 'ok' && i.etat !== 'echec') continue;

    fiche.nb++;
    if (i.etat === 'ok') fiche.reussies++;
    if (i.vehiculeId && !vus.has(i.vehiculeId)) { vus.add(i.vehiculeId); fiche.vehicules.push(i.vehiculeId); }
    if (i.quand > fiche.dernier) {
      fiche.dernier = i.quand;
      fiche.type = typeCalculateur(i) || fiche.type;
      if (i.ecu && i.ecu.marque) fiche.marque = i.ecu.marque;
    }

    /* Ce qu'on a déjà fait sur ce boîtier : au troisième Stage 1 sur le même
       calculateur, on sait ce qu'on vend et combien de temps ça prend. */
    if (i.etat === 'ok') {
      for (const m of i.modifications || []) {
        if (!MODIFICATIONS_ELECTRO[m]) continue;
        modifs.set(m, (modifs.get(m) || 0) + 1);
      }
    }

    const k = i.operation + '|' + i.protocole;
    let v = voies.get(k);
    if (!v) { v = voieNeuve(i.operation, i.protocole); voies.set(k, v); }
    if (i.etat === 'ok') {
      v.ok++;
      if (nombre(i.dureeMin, 0) > 0) v.minutes.push(nombre(i.dureeMin, 0));
      if (nombre(i.credits, 0) > 0) v.credits.push(nombre(i.credits, 0));
      if (i.quand >= v.dernier && (i.notes || '').trim()) v.astuce = String(i.notes).trim();
    } else {
      v.ko++;
    }
    if (i.quand > v.dernier) v.dernier = i.quand;
  }

  if (!fiche.nb) return null;

  fiche.voies = Array.from(voies.values()).map(v => Object.assign(v, {
    minutesTypiques: mediane(v.minutes),
    creditsTypiques: mediane(v.credits),
    nomOperation: (OPERATIONS_ELECTRO[v.operation] || {}).nom || v.operation,
    nomProtocole: (PROTOCOLES[v.protocole] || {}).nom || v.protocole
  }));

  /* Regroupé par opération, parce que c'est la question qu'on se pose devant
     la voiture : « pour l'écrire, je passe par où ? » */
  const parOp = new Map();
  for (const v of fiche.voies) {
    if (!parOp.has(v.operation)) {
      parOp.set(v.operation, {
        operation: v.operation, nom: v.nomOperation, voies: [],
        sure: null, echouees: []
      });
    }
    parOp.get(v.operation).voies.push(v);
  }

  for (const op of parOp.values()) {
    /* La voie à conseiller : celle qui a le plus de réussites. À égalité, la
       plus récente — un boîtier peut avoir changé de firmware entre-temps. */
    op.voies.sort((a, b) => (b.ok - a.ok) || (b.dernier - a.dernier));
    op.sure = op.voies.find(v => v.ok > 0) || null;
    /* Un accès qui n'a jamais rien donné et qui a déjà échoué : c'est le
       quart d'heure qu'on ne repassera pas dessus. */
    op.echouees = op.voies.filter(v => v.ok === 0 && v.ko > 0);
  }

  fiche.modifications = Array.from(modifs.entries())
    .map(([cle, nb]) => Object.assign({ cle, nb }, MODIFICATIONS_ELECTRO[cle]))
    .sort((a, b) => b.nb - a.nb);

  const ordre = Object.keys(OPERATIONS_ELECTRO);
  fiche.operations = Array.from(parOp.values())
    .sort((a, b) => ordre.indexOf(a.operation) - ordre.indexOf(b.operation));

  return fiche;
}

/**
 * Tous les calculateurs déjà ouverts, du plus récent au plus ancien.
 * @param {object} etat
 * @returns {object[]} des fiches, comme ficheCalculateur()
 */
export function calculateursConnus(etat) {
  const cles = new Map();
  for (const i of etat.interventions || []) {
    const t = typeCalculateur(i);
    const c = cleCalculateur(t);
    if (!c || cles.has(c)) continue;
    cles.set(c, t);
  }
  return Array.from(cles.values())
    .map(t => ficheCalculateur(etat, t))
    .filter(Boolean)
    .sort((a, b) => b.dernier - a.dernier);
}

/**
 * La phrase à lire devant la voiture, pour une opération donnée.
 * Rend null quand le garage n'a rien à en dire — on préfère se taire plutôt
 * que d'affirmer à partir d'une seule tentative douteuse.
 */
export function conseilAcces(fiche, operation) {
  if (!fiche) return null;
  const op = fiche.operations.find(o => o.operation === operation);
  if (!op) return null;
  return {
    operation: op.operation, nom: op.nom,
    sure: op.sure, echouees: op.echouees,
    voies: op.voies
  };
}


/* ==========================================================================
   LE DÉROULÉ QU'ON NE SAUTE PAS
   ========================================================================== */

/** L'opération écrit-elle dans le calculateur ? */
export function ecritDansLeBoitier(operation) {
  return OPERATIONS_QUI_ECRIVENT.indexOf(operation) >= 0;
}

/**
 * Les contrôles bloquants qui n'ont pas été cochés, pour une intervention
 * qu'on s'apprête à déclarer réussie. Vide quand tout va bien — et vide aussi
 * quand l'opération n'écrit rien : relever des défauts ne brique personne.
 */
export function controlesManquants(intervention) {
  const i = intervention || {};
  if (!ecritDansLeBoitier(i.operation)) return [];
  if (i.etat && i.etat !== 'ok') return [];
  const coches = i.controles || {};
  return Object.keys(CONTROLES_ELECTRO)
    .filter(k => CONTROLES_ELECTRO[k].bloquant && !coches[k])
    .map(k => Object.assign({ cle: k }, CONTROLES_ELECTRO[k]));
}

/* ==========================================================================
   CE QUE L'ATELIER PROGRAMME LE PLUS
   ========================================================================== */

/**
 * Les modifications les plus faites, sur une période.
 * @param {object} etat
 * @param {number} [depuis]  début de période en millisecondes ; tout si absent
 * @returns {object[]} [{ cle, nom, famille, route, nb, minutes }]
 */
export function programmesFrequents(etat, depuis) {
  const par = new Map();
  for (const i of etat.interventions || []) {
    if (i.etat !== 'ok') continue;
    if (depuis && i.quand < depuis) continue;
    for (const m of i.modifications || []) {
      const def = MODIFICATIONS_ELECTRO[m];
      if (!def) continue;
      let x = par.get(m);
      if (!x) { x = Object.assign({ cle: m, nb: 0, minutes: [] }, def); par.set(m, x); }
      x.nb++;
      if (nombre(i.dureeMin, 0) > 0) x.minutes.push(nombre(i.dureeMin, 0));
    }
  }
  return Array.from(par.values())
    .map(x => Object.assign(x, { minutesTypiques: mediane(x.minutes) }))
    .sort((a, b) => b.nb - a.nb);
}

/* ==========================================================================
   CE QUI A ÉTÉ PROGRAMMÉ, ET CE QUI EST FACTURÉ
   --------------------------------------------------------------------------
   Le trou le plus coûteux de l'outil, et le plus discret.

   Une intervention enregistre ce qu'on a réellement écrit dans le boîtier :
   `modifications` porte les clés de MODIFICATIONS_ELECTRO. Les lignes du
   dossier, elles, sont ce qui partira en devis puis en facture. Rien ne
   rapprochait les deux.

   Dans le jeu de démonstration, le cas est là : un Stage 1, un retrait FAP et
   un retrait AdBlue programmés sur la même Mercedes, facturés
   « Reprogrammation calculateur (bench) 300 € + Lecture 70 € ». Le catalogue
   du garage lui-même chiffre ces trois programmes 810 € en grille confrère.
   Quatre cent quarante euros de travail offerts, sur un seul dossier, et rien
   à l'écran pour le dire au moment où l'on crée le devis.
   ========================================================================== */

/** Enlève accents et casse, pour comparer des libellés écrits par des humains. */
const nu = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Les mots d'un libellé, une fois réduits : « Retrait FAP / DPF » → [retrait, fap, dpf]. */
const motsDe = (texte) => nu(texte).split(/[^a-z0-9]+/).filter(Boolean);

/*
 * LES NOMS SOUS LESQUELS UN PROGRAMME SE RECONNAÎT.
 *
 * « FAP / DPF » en a deux, et le second est celui qu'emploient les confrères
 * et les fiches constructeur : DPF, SCR, TCU, popcorn. N'en garder que le
 * premier — ce que faisait une première version — rendait invisible une ligne
 * « Retrait DPF », donc faisait refacturer le programme.
 *
 * DEUX EXIGENCES, PARCE QUE LES DEUX ERREURS NE COÛTENT PAS PAREIL.
 *
 * Pour CHOISIR une prestation à facturer, on exige quatre lettres : « clé » se
 * retrouve dans « clé à choc » et dans « toutes clés perdues », « egr » dans
 * « nettoyage vanne EGR » qui est de la mécanique. Se tromper là, c'est écrire
 * sur la facture d'un client une ligne à 280 € pour un travail qui en valait
 * 110, et le lui décrire de travers. Ces programmes-là n'ont donc pas de
 * repli : il faut les déclarer dans les Tarifs.
 *
 * Pour RECONNAÎTRE qu'un programme est déjà facturé, trois lettres suffisent.
 * Se tromper là ne fait que taire une alerte — c'est l'état d'avant, et ça se
 * voit en regardant. Ne PAS reconnaître une ligne « Retrait FAP » tapée à la
 * main, en revanche, ferait poser une seconde ligne : une facture en double.
 * Entre une alerte muette et une facture en double, le choix est clair. Et le
 * risque est tenu par ailleurs : ce repli ne regarde qu'une ligne
 * électronique ou forfaitaire qui ne vient d'aucune prestation du catalogue.
 */
function nomsDuProgramme(def, mini) {
  return nu(def.nom).split(/\s*\/\s*/)
    .map(x => x.trim())
    .filter(x => x.length >= (mini || 4));
}

/** Vrai si le libellé contient l'un des noms du programme, en mot entier. */
function libelleDesigne(texte, noms) {
  if (!noms.length) return false;
  const mots = motsDe(texte);
  return noms.some(n => {
    const morceaux = n.split(/[^a-z0-9]+/).filter(Boolean);
    return morceaux.length === 1
      ? mots.includes(morceaux[0])
      : morceaux.every(m => mots.includes(m));
  });
}

/** Les prestations actives qui DÉCLARENT facturer ce programme. */
export function prestationsQuiDeclarent(etat, cle) {
  return (etat.prestations || []).filter(p => p.actif && (p.modifs || []).includes(cle));
}

/**
 * La prestation du catalogue qui facture ce programme-là.
 *
 * D'abord `modifs`, la déclaration explicite du garage. À défaut le libellé,
 * en mot entier et sur une prestation électronique seulement.
 *
 * Et dans les deux cas : S'IL Y A PLUSIEURS CANDIDATES, ON NE CHOISIT PAS ICI.
 * Prendre la première du tableau, c'était proposer « Toutes clés perdues »
 * à 280 € pour la programmation d'une clé qui en valait 110, et décrire au
 * client un travail qui n'avait pas été fait. Une devinette n'a pas le droit
 * d'écrire une ligne sur une facture : on rend null. Plusieurs libellés, le
 * garage tranche une fois pour toutes dans les Tarifs ; plusieurs
 * DÉCLARANTES, c'est le dossier qui départage (voir prestationsDuDossier).
 *
 * @returns {object|null} la prestation, ou null si aucune ou plusieurs
 */
export function prestationQuiFacture(etat, cle) {
  const def = MODIFICATIONS_ELECTRO[cle];
  if (!def) return null;
  const actives = (etat.prestations || []).filter(p => p.actif);

  const declarees = prestationsQuiDeclarent(etat, cle);
  if (declarees.length) return declarees.length === 1 ? declarees[0] : null;

  const noms = nomsDuProgramme(def, 4);
  const trouvees = actives.filter(p => p.type === 'electro' && libelleDesigne(p.libelle, noms));
  return trouvees.length === 1 ? trouvees[0] : null;
}

/** Vrai si la prestation est DÉCLARÉE pour ce programme, et non déduite. */
export function estDeclaree(presta, cle) {
  return !!presta && (presta.modifs || []).includes(cle);
}

/**
 * Vrai si une ligne du document facture ce programme.
 *
 * Trois chemins, du plus sûr au plus faible :
 *  - la ligne vient de la prestation qui facture le programme ;
 *  - elle porte son code ;
 *  - son libellé nomme le programme.
 *
 * Une ligne venue d'une AUTRE prestation du catalogue répond par ce que
 * cette prestation déclare facturer. Le catalogue est pris EN ENTIER, actives
 * et désactivées : le garage qui arrête de vendre le « Retrait FAP / DPF »
 * seul n'a pas dé-facturé la ligne posée lundi. La juger d'après les seules
 * prestations actives faisait reproposer le pack FAP + EGR mercredi : le FAP
 * facturé deux fois, et un EGR jamais fait facturé une fois.
 *
 * Le libellé ne s'applique qu'à une ligne susceptible de porter de
 * l'électronique : « Nettoyage vanne EGR », qui est de la mécanique, faisait
 * passer le retrait EGR logiciel pour facturé et éteignait l'alerte en
 * silence — exactement le trou que tout ceci existe pour boucher. Il sert
 * aussi quand la prestation d'origine ne dit rien : supprimée du catalogue
 * depuis, ou importée sans déclaration. Répondre « non » là refaisait la même
 * double facturation par une autre porte.
 *
 * @param {Map} catalogue  id → prestation, TOUTES les prestations
 */
function ligneFacture(ligne, cles, presta, catalogue) {
  if (!ligne || ligne.type === 'titre') return false;
  if (presta) {
    if (ligne.prestationId && ligne.prestationId === presta.id) return true;
    if (ligne.ref && presta.code && ligne.ref === presta.code) return true;
  }
  /* Une ligne qui vient d'une prestation déclarée a déjà dit ce qu'elle
     facture : on la croit, qu'elle soit encore vendue ou non. */
  const origine = ligne.prestationId && catalogue ? catalogue.get(ligne.prestationId) : null;
  if (origine && (origine.modifs || []).length) {
    return origine.modifs.some(k => cles.includes(k));
  }
  if (ligne.type !== 'electro' && ligne.type !== 'forfait') return false;
  const noms = [];
  for (const cle of cles) {
    const def = MODIFICATIONS_ELECTRO[cle];
    if (def) noms.push(...nomsDuProgramme(def, 3));
  }
  return libelleDesigne(ligne.libelle, noms) || libelleDesigne(ligne.detail, noms);
}

/*
 * EST-CE QUE CETTE PRESTATION EST DÉJÀ FACTURÉE ?
 *
 * La question se pose au niveau de la PRESTATION, pas du programme, et c'est
 * tout sauf un détail. REP-08 facture le catalyseur et la sonde lambda d'un
 * seul tenant. Une ligne « Retrait catalyseur » tapée à la main nomme le
 * premier et pas le second : décidé programme par programme, le catalyseur
 * passait pour facturé, la sonde restait réclamée — et le bouton posait une
 * SECONDE ligne REP-08. Deux cent cinquante euros de travail facturés cinq
 * cents, ce qui est exactement le reproche qu'on fait au défaut d'origine.
 *
 * Une prestation est donc facturée dès qu'une ligne lui correspond : par son
 * identifiant, par son code, ou par le nom de N'IMPORTE LEQUEL des programmes
 * qu'elle facture.
 */
function prestationFacturee(lignes, presta, clesDuDossier, catalogue) {
  if (!presta) return false;
  /* Toutes ses clés, pas seulement celles programmées sur ce dossier : une
     ligne qui nomme la sonde lambda facture bien REP-08. */
  const cles = Array.from(new Set((presta.modifs || []).concat(clesDuDossier)));
  return lignes.some(l => ligneFacture(l, cles, presta, catalogue));
}

/*
 * QUELLE PRESTATION POUR QUEL PROGRAMME, SUR CE DOSSIER-LÀ.
 *
 * Plusieurs déclarantes, c'est le cas normal dès que le garage crée son
 * « Pack Stage 1 + décata », comme l'écran Tarifs le lui conseille : la clé
 * Stage 1 a alors deux déclarantes, REP-01 et le pack. N'en choisir aucune
 * faisait taire pour toujours l'alerte de chaque Stage 1 oublié — le cœur du
 * métier — et la rangeait parmi les programmes « normalement compris dans une
 * autre ligne ».
 *
 * On départage par les programmes ENCORE À FACTURER sur ce dossier, et sur
 * les seules déclarations, sans rien deviner :
 *  - une prestation seule à déclarer l'un d'eux sera posée de toute façon ;
 *    ce qu'elle facture est pris, et un pack qui le facturerait aussi est
 *    écarté (REP-08 imposée par la sonde lambda écarte le pack décata) ;
 *  - une déclarante qui facture un programme qui n'est pas à facturer ici est
 *    écartée (le pack, sur un Stage 1 sans décata : on n'écrit pas au client
 *    un décata qui n'a pas été fait, ni un Stage 1 déjà sur une ligne) ;
 *  - parmi les autres, celle qui couvre le plus de programmes l'emporte (le
 *    pack, sur un Stage 1 + décata : une ligne à 560 €).
 * Une vraie égalité reste sans réponse : `enConcurrence` porte les rivales,
 * et l'écran demande au garage de choisir pour CE dossier.
 *
 * Et un dernier garde-fou : deux prestations retenues qui facturent le même
 * programme le factureraient deux fois. Aucune des deux n'est posée.
 *
 * @returns {Map} cle → { presta, enConcurrence }
 */
/** Les programmes que deux prestations facturent toutes deux, par leur nom. */
function communs(p, q) {
  return (p.modifs || []).filter(m => (q.modifs || []).includes(m))
    .map(m => (MODIFICATIONS_ELECTRO[m] || {}).nom || m);
}

function prestationsDuDossier(etat, cles, aFacturer) {
  const choix = new Map();
  for (const k of cles) choix.set(k, { presta: prestationQuiFacture(etat, k), enConcurrence: [], recouvre: [] });

  const imposees = [];
  for (const k of aFacturer) {
    const p = choix.get(k).presta;
    if (p && estDeclaree(p, k) && !imposees.includes(p)) imposees.push(p);
  }
  const pris = new Set(imposees.flatMap(p => p.modifs));

  for (const k of aFacturer) {
    const c = choix.get(k);
    const declarantes = prestationsQuiDeclarent(etat, k);
    if (c.presta || declarantes.length < 2) continue;
    const imposee = imposees.find(p => p.modifs.includes(k));
    const tenables = declarantes.filter(p => p.modifs.every(m => aFacturer.includes(m))
      && !p.modifs.some(m => pris.has(m)));
    const couverture = (p) => new Set(p.modifs).size;
    const meilleure = Math.max(0, ...tenables.map(couverture));
    const gagnantes = tenables.filter(p => couverture(p) === meilleure);
    c.presta = imposee || (gagnantes.length === 1 ? gagnantes[0] : null);
    if (!c.presta) c.enConcurrence = declarantes;
  }

  const retenues = Array.from(new Set(aFacturer.map(k => choix.get(k).presta).filter(Boolean)));
  for (const p of retenues) {
    const rivales = retenues.filter(q => q !== p
      && (q.modifs || []).some(m => (p.modifs || []).includes(m)));
    if (!rivales.length) continue;
    for (const k of aFacturer) {
      const c = choix.get(k);
      if (c.presta !== p) continue;
      c.presta = null;
      /* Ne sont candidates que celles qui facturent CE programme : proposer
         « Stage 1 : X ou Y ? » quand Y ne facture pas le Stage 1, c'était
         inviter à poser une ligne qui ne règle rien. Les autres sont dites à
         part : elles recouvrent la candidate. */
      c.enConcurrence = [p].concat(rivales).filter(q => estDeclaree(q, k));
      c.recouvre = rivales.filter(q => !estDeclaree(q, k))
        .map(q => ({ prestation: q, posee: false, communs: communs(p, q) }));
    }
  }
  return choix;
}

/**
 * Les programmes écrits dans le boîtier pour ce dossier, et pour chacun : la
 * prestation qui le facture, son prix tel qu'il sera POSÉ sur la ligne, et
 * s'il est déjà facturé.
 *
 * Seules comptent les interventions RÉUSSIES : un échec ne se facture pas, et
 * une intervention prévue n'a encore rien écrit.
 *
 * ON COMPARE AUX LIGNES DU DOCUMENT QUI FACTURE. Si le dossier a déjà une
 * facture, ce sont SES lignes qui comptent : la facture prend une copie figée
 * des lignes du dossier et ne se resynchronise jamais. Comparer au dossier
 * laissait donc éteindre l'alerte en ajoutant des lignes qui n'iraient nulle
 * part, et le trou restait ouvert là où il coûte — sur la facture.
 *
 * @param {object} etat
 * @param {object} dossier
 * @param {object} ctx  le contexte de prix du client (voir calculs.contexte)
 * @returns {object[]} [{ cle, nom, route, prestation, enConcurrence, candidats,
 *   recouvre, declaree, prix, facture }] — `enConcurrence` : les déclarantes
 *   entre lesquelles on n'a pas pu trancher, vide sinon ; `candidats` : les
 *   mêmes, avec ce que chacune facturerait en trop ; `recouvre` : les
 *   prestations qui facturent déjà, ou factureraient, une partie de la seule
 *   candidate — elles ne sont PAS des choix
 */
export function programmesDuDossier(etat, dossier, ctx) {
  if (!dossier) return [];
  const faits = (etat.interventions || [])
    .filter(i => i.dossierId === dossier.id && i.etat === 'ok');

  /* Dédupliqué : deux passages au banc pour le même FAP ne se facturent pas
     deux fois. */
  const cles = [];
  for (const i of faits) {
    for (const m of i.modifications || []) {
      if (MODIFICATIONS_ELECTRO[m] && !cles.includes(m)) cles.push(m);
    }
  }

  const facture = dossier.factureId
    ? (etat.factures || []).find(f => f.id === dossier.factureId) : null;
  const lignes = Array.isArray(facture && facture.lignes) ? facture.lignes
    : (Array.isArray(dossier.lignes) ? dossier.lignes : []);
  /* Tout le catalogue, désactivé compris : c'est lui qui dit ce qu'une ligne
     déjà posée facture (voir ligneFacture). */
  const catalogue = new Map((etat.prestations || []).map(p => [p.id, p]));

  /* Ce qui reste à facturer, programme par programme : c'est sur cela qu'on
     départage les déclarantes. Un programme déjà sur une ligne ne doit pas
     faire choisir un pack qui le facturerait une seconde fois. */
  const aFacturer = cles.filter(k => !lignes.some(l => ligneFacture(l, [k], null, catalogue)));

  const choix = prestationsDuDossier(etat, cles, aFacturer);

  return cles.map(cle => {
    const def = MODIFICATIONS_ELECTRO[cle];
    let { presta, enConcurrence, recouvre } = choix.get(cle);
    let facture = !aFacturer.includes(cle);

    if (!facture && presta) {
      /* Le drapeau se décide par PRESTATION quand on en connaît une : ses
         programmes sont facturés ensemble ou pas du tout, puisqu'ils tiennent
         sur une seule ligne. Mais seulement sur les lignes qui ne viennent pas
         d'une AUTRE prestation déclarée : celle-là a dit ce qu'elle facture,
         et ce n'est pas ce programme (sinon il ne serait pas à facturer).
         Le pack Stage 1 + décata posé ne facture pas la sonde lambda ; le
         compter comme une ligne de REP-08 faisait passer la sonde pour
         facturée, pastille verte, sans qu'aucune ligne ne la facture. */
      const ailleurs = [];
      const siennes = lignes.filter(l => {
        const origine = l && l.prestationId && l.prestationId !== presta.id
          ? catalogue.get(l.prestationId) : null;
        if (!origine || !(origine.modifs || []).length) return true;
        if ((origine.modifs || []).some(m => (presta.modifs || []).includes(m))
          && !ailleurs.includes(origine)) ailleurs.push(origine);
        return false;
      });
      facture = prestationFacturee(siennes, presta, [cle], catalogue);
      /* Rien de la prestation sur les lignes, mais une autre ligne facture
         déjà une partie de ce qu'elle facture : la poser facturerait le
         catalyseur deux fois, ne rien dire laisserait la sonde gratuite.
         Le choix est propre à ce dossier : il passe à trancher. */
      if (!facture && ailleurs.length) {
        /* Seule elle facture ce programme : elle reste la seule candidate.
           Les lignes déjà posées ne sont pas des choix — proposer le pack
           déjà posé « pour la sonde » faisait facturer Stage 1 et décata une
           seconde fois sans rien régler. On dit ce qu'elle refacturerait. */
        enConcurrence = [presta];
        recouvre = ailleurs.map(q => ({ prestation: q, posee: true, communs: communs(presta, q) }));
        presta = null;
      }
    } else if (!facture) {
      /* Sans prestation retenue, une ligne compte si elle vient d'une des
         rivales (identifiant ou code), ou si son origine déclare CE
         programme. La règle « par prestation » vaut pour LA prestation qui
         facture, pas pour une candidate : appliquée à toutes les modifs du
         pack, elle faisait d'une ligne REP-01 (Stage 1) la preuve que le
         décata était facturé — l'alerte se taisait sur 250 €, pastille verte
         « Sur une ligne du dossier ». */
      facture = enConcurrence.some(p => lignes.some(l => ligneFacture(l, [cle], p, catalogue)));
    }

    /* Le prix tel que la ligne sera posée : `ajouterPrestation` pré-remplit la
       remise de la fiche client, donc l'annoncer sans elle faisait promettre
       un montant que le dossier ne gagnait pas. */
    const prix = presta
      ? ligneChiffree({
        qte: 1, prixHT: prixPrestation(presta, ctx),
        remise: nombre(ctx && ctx.remiseClient, 0)
      }, ctx).ht
      : 0;
    /* Pour chaque candidate, ce qu'elle facturerait EN PLUS de ce qui est à
       facturer ici : un programme pas fait, ou déjà sur une ligne. Une
       candidate sans rien en trop correspond au travail ; aucune, et c'est
       une ligne à poser à la main. */
    const candidats = enConcurrence.map(p => ({
      prestation: p,
      enTrop: (p.modifs || []).filter(m => m !== cle && !aFacturer.includes(m))
        .map(m => (MODIFICATIONS_ELECTRO[m] || {}).nom || m)
    }));
    return {
      cle,
      nom: def.nom,
      route: def.route !== false,
      prestation: presta,
      enConcurrence,
      candidats,
      recouvre: recouvre || [],
      declaree: estDeclaree(presta, cle),
      prix,
      facture
    };
  });
}

/**
 * Ce qui a été programmé et n'est sur aucune ligne.
 *
 * Trois listes, parce que ce ne sont pas trois fois le même problème :
 *
 * - `manquants` : UNE ENTRÉE PAR PRESTATION, pas par programme. C'est de
 *   l'argent qui part, et il y a un geste à faire. Le regroupement n'est pas
 *   cosmétique : REP-08 facture le catalyseur ET la sonde lambda, c'est le
 *   même passage au banc et la même prestation à 250 €. Une entrée par clé
 *   annonçait 500 € et posait deux lignes — la correction censée récupérer de
 *   l'argent oublié facturait en double.
 * - `aTrancher` : plusieurs prestations DÉCLARENT le facturer et le dossier
 *   ne permet pas de choisir. Ce n'est pas un réglage à faire dans les
 *   Tarifs, c'est un choix propre à ce dossier : on le montre DANS l'alerte,
 *   sans prix ni bouton. Le ranger avec les programmes sans tarif le faisait
 *   passer pour « normalement compris dans une autre ligne » — l'alerte se
 *   taisait sur de l'argent bien réel.
 * - `sansTarif` : rien au catalogue ne le facture, ou deux libellés le
 *   désignent sans déclaration. Une réponse de pédale ou un hot start se
 *   règlent normalement DANS un Stage 1 ; les réclamer chaque fois serait un
 *   reproche permanent qu'on apprendrait à ignorer. On les mentionne, sans
 *   les compter.
 * - `total` : la somme de `manquants`, donc une fois par prestation ; ce qui
 *   est à trancher n'a pas de prix et n'y entre pas.
 *
 * @returns {object} { manquants:[...], aTrancher:[...], sansTarif:[...], total }
 */
export function programmesNonFactures(etat, dossier, ctx) {
  const dus = programmesDuDossier(etat, dossier, ctx).filter(x => !x.facture);

  const parPrestation = new Map();
  const sansTarif = [];
  const aTrancher = [];
  for (const x of dus) {
    if (!x.prestation && (x.enConcurrence.length || x.recouvre.length)) { aTrancher.push(x); continue; }
    if (!x.prestation || nombre(x.prix, 0) <= 0) { sansTarif.push(x); continue; }
    const deja = parPrestation.get(x.prestation.id);
    if (deja) { deja.noms.push(x.nom); deja.cles.push(x.cle); continue; }
    parPrestation.set(x.prestation.id, Object.assign({}, x, {
      noms: [x.nom], cles: [x.cle]
    }));
  }

  const manquants = Array.from(parPrestation.values());
  return {
    manquants,
    aTrancher,
    sansTarif,
    total: manquants.reduce((s, x) => s + nombre(x.prix, 0), 0)
  };
}
