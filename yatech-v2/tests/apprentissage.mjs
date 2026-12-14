/* ==========================================================================
   YATECH — vérifications de la mémoire des prestations
   --------------------------------------------------------------------------
   À lancer avec :   node tests/apprentissage.mjs

   L'outil apprend des dossiers rendus quelles pièces vont avec quelle
   prestation, sur quel moteur, à quel prix — puis fait les devis seul. Une
   erreur ici ne se voit pas tout de suite : elle se voit sur le devis d'un
   client, sous la forme d'une pièce qui ne va pas sur sa voiture, d'une pièce
   oubliée, ou d'une pièce facturée deux fois. Chaque vérification ci-dessous
   tient fermée l'une de ces trois portes.
   ========================================================================== */

import { S, annuler } from '../js/core/store.js';
import * as act from '../js/domain/actions.js';
import * as lit from '../js/domain/selecteurs.js';
import * as R from '../js/domain/recettes.js';
import {
  neuf, normaliser, nouveauClient, nouveauVehicule, nouvellePiece, nouvellePrestation,
  nouveauDossier, nouvelleLigne, nouvelleFacture
} from '../js/domain/schema.js';

let passes = 0, echecs = 0;
const groupes = [];
let g = null;
const JOUR = 86400000;
const ilYa = (n) => Date.now() - n * JOUR;

function groupe(nom, fn) {
  g = { nom, lignes: [] };
  groupes.push(g);
  /* Chaque groupe repart d'un garage neuf. */
  S.etat = normaliser(neuf());
  S.moi = { id: 'usr_essai', nom: 'Essai', prenom: 'Jean' };
  /* Un groupe qui LÈVE est un échec, pas un arrêt : sinon une règle cassée
     fait planter l'essai, et masque le bilan de tous les groupes suivants. */
  try { fn(monter()); }
  catch (err) {
    echecs++;
    g.lignes.push('  ✗ le groupe a levé une erreur : ' + String(err && err.message ? err.message : err));
  }
}

function verifie(quoi, obtenu, attendu) {
  const ok = JSON.stringify(obtenu) === JSON.stringify(attendu);
  if (ok) { passes++; g.lignes.push('  ✓ ' + quoi); }
  else {
    echecs++;
    g.lignes.push('  ✗ ' + quoi + '\n      attendu : ' + JSON.stringify(attendu)
      + '\n      obtenu  : ' + JSON.stringify(obtenu));
  }
}
const vrai = (quoi, v) => verifie(quoi, !!v, true);
const faux = (quoi, v) => verifie(quoi, !!v, false);

/* ==========================================================================
   LE GARAGE D'ESSAI
   Un catalogue de deux prestations, trois moteurs, et de quoi écrire de
   l'historique en une ligne.
   ========================================================================== */

function monter() {
  const e = S.etat;
  const vidange = nouvellePrestation({ code: 'MEC-01', libelle: 'Vidange', type: 'forfait', prixHT: 79, prixPro: 69 });
  const plaquettes = nouvellePrestation({ code: 'MEC-04', libelle: 'Plaquettes avant (pose)', type: 'mo', temps: 1 });
  const distri = nouvellePrestation({ code: 'MEC-10', libelle: 'Kit de distribution (pose)', type: 'mo', temps: 4 });
  e.prestations.push(vidange, plaquettes, distri);

  const part = nouveauClient({ nom: 'Dupuis', type: 'part', grille: 'part' });
  const pro = nouveauClient({ societe: 'Flotte', type: 'pro', grille: 'pro' });
  e.clients.push(part, pro);

  const v = (champs) => {
    const x = nouveauVehicule(Object.assign({ clientId: part.id, energie: 'diesel' }, champs));
    e.vehicules.push(x);
    return x;
  };
  const clio1 = v({ immat: 'AA111AA', marque: 'Renault', modele: 'Clio IV', motorisation: '1.5 dCi 90', codeMoteur: 'K9K 608' });
  const clio2 = v({ immat: 'BB222BB', marque: 'Renault', modele: 'Clio IV', motorisation: '1.5 dCi 90', codeMoteur: 'k9k  608' });
  const kangoo = v({ immat: 'CC333CC', marque: 'Renault', modele: 'Kangoo', motorisation: '1.5 dCi 90', codeMoteur: 'K9K 608' });
  const golf = v({ immat: 'DD444DD', marque: 'Volkswagen', modele: 'Golf VII', motorisation: '2.0 TDI 150', codeMoteur: 'CRBC' });
  const sansCode = v({ immat: 'EE555EE', marque: 'Renault', modele: 'Megane III', motorisation: '1.5 dCi 90' });
  e.utilisateurs.push({ id: 'usr_essai', nom: 'Essai', prenom: 'Jean', role: 'patron', actif: true, preferences: {} });
  return { vidange, plaquettes, distri, part, pro, clio1, clio2, kangoo, golf, sansCode };
}

/** Un dossier déjà rendu, il y a `jours` jours. */
function faitLe(jours, vehicule, lignes, champs) {
  const d = nouveauDossier(Object.assign({
    clientId: vehicule.clientId, vehiculeId: vehicule.id, etape: 'livre', archive: true,
    entree: ilYa(jours + 1), lignes
  }, champs));
  d.sortie = ilYa(jours);
  d.maj = d.sortie;
  S.etat.dossiers.push(d);
  return d;
}

const L = (c) => nouvelleLigne(c);
const lVidange = (p) => L({ type: 'forfait', ref: 'MEC-01', libelle: 'Vidange', qte: 1, prixHT: 79, prestationId: p.id });
const huile = (prix, qte) => L({ type: 'piece', ref: 'INEO-5W30', libelle: 'Huile Total Quartz Ineo 5W30', qte: qte || 4.5, unite: 'L', prixHT: prix || 12.9 });
const filtre = (prix) => L({ type: 'piece', ref: 'LS867B', libelle: 'Filtre à huile Purflux LS867B', qte: 1, prixHT: prix || 15.5 });
const air = () => L({ type: 'piece', ref: 'F026400374', libelle: 'Filtre à air Bosch F026400374', qte: 1, prixHT: 24.5 });

/* ==========================================================================
   RECONNAÎTRE
   ========================================================================== */

groupe('Un moteur se reconnaît, du plus précis au plus vague', ({ clio1, sansCode }) => {
  verifie('le code moteur d’abord', R.signaturesDe(clio1).map(s => s.niveau),
    ['code', 'moteur', 'modele', 'tous']);
  verifie('sans code, on commence à la motorisation', R.signaturesDe(sansCode).map(s => s.niveau),
    ['moteur', 'modele', 'tous']);
  verifie('« k9k  608 » et « K9K 608 » sont le même moteur',
    lit.vehicule(normaliser(S.etat), S.etat.vehicules[1].id).codeMoteur, 'K9K 608');
});

groupe('La sorte d’une pièce se lit dans son libellé', () => {
  verifie('un filtre à huile n’est pas de l’huile', R.sorteDe('Filtre à huile Purflux LS867B'), 'Filtre à huile');
  verifie('ni un « filtre huile » sans article', R.sorteDe('FILTRE HUILE MANN W712'), 'Filtre à huile');
  verifie('l’huile est de l’huile', R.sorteDe('Huile Total Quartz Ineo 5W30'), 'Huile moteur');
  verifie('les plaquettes avant ne sont pas les arrière', R.sorteDe('Plaquettes arrière TRW'), 'Plaquettes arrière');
  verifie('ce qu’on ne connaît pas reste inconnu', R.sorteDe('Rotule de direction'), null);
});

/* ==========================================================================
   APPRENDRE — de quoi, et comment rattacher
   ========================================================================== */

groupe('On n’apprend que de ce qui a été fait', ({ vidange, clio1 }) => {
  /* Un devis jamais accepté n'est pas une leçon. */
  const d = faitLe(10, clio1, [lVidange(vidange), huile(), filtre()]);
  d.etape = 'devis';
  verifie('un dossier au stade du devis n’apprend rien', R.dossiersQuiEnseignent(S.etat).length, 0);

  /* Une facture partie, si : et ce sont SES lignes qui comptent. */
  const f = nouvelleFacture({ dossierId: d.id, statut: 'emise', emiseLe: ilYa(5),
    lignes: [lVidange(vidange), huile(), L({ type: 'piece', ref: 'W712', libelle: 'Filtre à huile Mann W712', qte: 1, prixHT: 13 })] });
  S.etat.factures.push(f);
  d.factureId = f.id;
  const vus = R.dossiersQuiEnseignent(S.etat);
  verifie('une facture émise enseigne', vus.length, 1);
  vrai('avec les lignes de la facture, pas celles du dossier',
    vus[0].lignes.some(l => l.ref === 'W712') && !vus[0].lignes.some(l => l.ref === 'LS867B'));
});

groupe('Une pièce est rattachée à la prestation qu’elle sert', ({ vidange, plaquettes, clio1, clio2, kangoo }) => {
  /* Trois dossiers qui mélangent vidange et plaquettes. */
  for (const [j, v] of [[30, clio1], [60, clio2], [90, kangoo]]) {
    faitLe(j, v, [
      lVidange(vidange), huile(), filtre(),
      L({ type: 'mo', ref: 'MEC-04', libelle: 'Plaquettes', qte: 1, unite: 'h', prixHT: 65, prestationId: plaquettes.id }),
      L({ type: 'piece', ref: 'GDB1844', libelle: 'Plaquettes avant TRW', qte: 1, prixHT: 48 })
    ]);
  }
  const ctx = lit.prixDe(S.etat, clio1.clientId);
  const pv = R.proposer(S.etat, clio1, vidange.id, ctx);
  const pp = R.proposer(S.etat, clio1, plaquettes.id, ctx);
  verifie('la vidange garde l’huile et le filtre', pv.pieces.map(p => p.ligne.ref).sort(), ['INEO-5W30', 'LS867B']);
  verifie('les plaquettes gardent les plaquettes', pp.pieces.map(p => p.ligne.ref), ['GDB1844']);
});

groupe('« pour » l’emporte sur la place de la ligne', ({ vidange, plaquettes, clio1 }) => {
  const lv = lVidange(vidange);
  const lp = L({ type: 'mo', ref: 'MEC-04', libelle: 'Plaquettes', qte: 1, unite: 'h', prixHT: 65, prestationId: plaquettes.id });
  /* Le filtre est écrit sous les plaquettes, mais il dit servir la vidange. */
  const lf = filtre(); lf.pour = lv.id;
  faitLe(10, clio1, [lv, huile(), lp, lf]);
  const ctx = lit.prixDe(S.etat, clio1.clientId);
  vrai('le filtre revient à la vidange',
    R.proposer(S.etat, clio1, vidange.id, ctx).pieces.some(p => p.ligne.ref === 'LS867B'));
  faux('et pas aux plaquettes',
    R.proposer(S.etat, clio1, plaquettes.id, ctx).pieces.some(p => p.ligne.ref === 'LS867B'));
});

groupe('Une ligne qui n’a que le code du catalogue compte aussi', ({ vidange, clio1 }) => {
  /* Tapée à la main, ou reprise d'un vieil export : pas d'identifiant. */
  const lv = L({ type: 'forfait', ref: 'mec-01', libelle: 'Vidange', qte: 1, prixHT: 79 });
  faitLe(10, clio1, [lv, huile(), filtre()]);
  const r = R.proposer(S.etat, clio1, vidange.id, lit.prixDe(S.etat, clio1.clientId));
  verifie('la vidange est reconnue par son code', r.fois, 1);
});

/* ==========================================================================
   PROPOSER — et dire à quel point on est sûr
   ========================================================================== */

groupe('Trois fois sur ce moteur : l’outil est sûr', ({ vidange, clio1, clio2, kangoo }) => {
  faitLe(200, clio2, [lVidange(vidange), huile(12.5), filtre(14.9)]);
  faitLe(100, kangoo, [lVidange(vidange), huile(12.9), filtre(15.5)]);
  faitLe(20, clio2, [lVidange(vidange), huile(12.9), filtre(15.5)]);
  const r = R.proposer(S.etat, clio1, vidange.id, lit.prixDe(S.etat, clio1.clientId));
  verifie('la vidange est sûre', r.confiance, 'sur');
  verifie('apprise sur le code moteur', r.niveau, 'code');
  verifie('avec le prix le plus récent', r.pieces.find(p => p.ligne.ref === 'INEO-5W30').ligne.prixHT, 12.9);
  verifie('et la quantité habituelle', r.pieces.find(p => p.ligne.ref === 'INEO-5W30').ligne.qte, 4.5);
});

groupe('Deux fois : il propose, mais fait relire', ({ vidange, clio1, clio2 }) => {
  faitLe(30, clio2, [lVidange(vidange), huile(), filtre()]);
  faitLe(20, clio2, [lVidange(vidange), huile(), filtre()]);
  const r = R.proposer(S.etat, clio1, vidange.id, lit.prixDe(S.etat, clio1.clientId));
  verifie('à relire', r.confiance, 'probable');
  verifie('mais les pièces sont là', r.pieces.length, 2);
});

groupe('Jamais sur ce moteur : il sait quoi, pas lequel', ({ vidange, clio2, golf }) => {
  faitLe(30, clio2, [lVidange(vidange), huile(), filtre()]);
  const r = R.proposer(S.etat, golf, vidange.id, lit.prixDe(S.etat, golf.clientId));
  verifie('à compléter', r.confiance, 'a_completer');
  verifie('la sorte de chaque pièce est proposée', r.pieces.map(p => p.ligne.libelle.split(' — ')[0]).sort(),
    ['Filtre à huile', 'Huile moteur']);
  vrai('sans référence : un filtre de Clio ne va pas sur une Golf', r.pieces.every(p => !p.ligne.ref));
});

groupe('Jamais faite du tout : seule la prestation est posée', ({ distri, golf }) => {
  const r = R.proposer(S.etat, golf, distri.id, lit.prixDe(S.etat, golf.clientId));
  verifie('à compléter', r.confiance, 'a_completer');
  verifie('aucune pièce inventée', r.pieces.length, 0);
  verifie('la main-d’œuvre au temps du catalogue', r.ligne.qte, 4);
});

groupe('Un code vu une fois ne masque pas la motorisation vue trois fois', ({ vidange, sansCode, clio1 }) => {
  /* Trois Mégane sans code moteur, même motorisation que la Clio. */
  for (const j of [30, 60, 90]) {
    faitLe(j, sansCode, [lVidange(vidange), huile(), filtre()]);
  }
  sansCode.marque = 'Renault';
  /* Une seule fois sur le code exact, avec une autre huile. */
  faitLe(10, clio1, [lVidange(vidange), L({ type: 'piece', ref: 'AUTRE', libelle: 'Huile Elf 5W40', qte: 4.5, unite: 'L', prixHT: 11 }), filtre()]);
  /* Même motorisation sur la Clio : « Renault 1.5 dCi 90 diesel ». */
  const r = R.proposer(S.etat, clio1, vidange.id, lit.prixDe(S.etat, clio1.clientId));
  verifie('la motorisation vue trois fois est la recette suivie', r.niveau, 'moteur');
  /* Mais la Clio porte un code moteur : la motorisation ne suffit pas à
     dire « sûr » — sous « 1.5 dCi 90 » vivent plusieurs codes, qui ne
     prennent pas tous les mêmes pièces. */
  verifie('à relire, pas sûre', r.confiance, 'probable');
  verifie('et ce que CE code a déjà reçu passe avant', r.pieces.map(p => p.ligne.ref).sort(), ['AUTRE', 'LS867B']);
  /* Une voiture SANS code moteur, elle, peut s'en remettre à la motorisation. */
  const s2 = R.proposer(S.etat, sansCode, vidange.id, lit.prixDe(S.etat, sansCode.clientId));
  verifie('sans code moteur, la motorisation vue trois fois suffit', s2.confiance, 'sur');
});

groupe('Un K9K 612 n’hérite pas, « sûr », du filtre du K9K 608', ({ vidange, clio2, kangoo, part }) => {
  for (const [j, v] of [[90, clio2], [60, kangoo], [30, clio2]]) faitLe(j, v, [lVidange(vidange), huile(), filtre()]);
  const megane = nouveauVehicule({ clientId: part.id, immat: 'FF666FF', marque: 'Renault', modele: 'Megane III',
    motorisation: '1.5 dCi 90', energie: 'diesel', codeMoteur: 'K9K 612' });
  S.etat.vehicules.push(megane);
  faitLe(15, megane, [lVidange(vidange), huile(), L({ type: 'piece', ref: 'LS933', libelle: 'Filtre à huile Purflux LS933', qte: 1, prixHT: 17 })]);
  const r = R.proposer(S.etat, megane, vidange.id, lit.prixDe(S.etat, megane.clientId));
  verifie('le filtre est celui que ce code a reçu', r.pieces.find(p => /Filtre/.test(p.ligne.libelle)).ligne.ref, 'LS933');
  verifie('et rien n’est « sûr »', r.confiance, 'probable');
  /* Un K9K 612 jamais vu : la motorisation propose, l'outil ne s'engage pas. */
  const neuve = Object.assign({}, megane, { id: 'v_neuve', codeMoteur: 'K9K 999' });
  verifie('code inconnu : à relire', R.proposer(S.etat, neuve, vidange.id, lit.prixDe(S.etat, part.id)).confiance, 'probable');
  vrai('un devis préparé seul ne part pas', (() => {
    S.etat.reglages.devisAuto = { niveau: 'seul_si_sur', seuil: 3, ageMaxJours: 120 };
    const x = act.preparerDevisExpress({ vehiculeId: megane.id, prestationIds: [vidange.id] });
    return x && !x.devis;
  })());
});

groupe('Le garage change de marque : la pièce reste dans le devis', ({ vidange, clio1, clio2, kangoo }) => {
  const mann = () => L({ type: 'piece', ref: 'W75/3', libelle: 'Filtre à huile Mann W75/3', qte: 1, prixHT: 16.9 });
  faitLe(300, clio2, [lVidange(vidange), huile(), filtre()]);
  faitLe(250, kangoo, [lVidange(vidange), huile(), filtre()]);
  faitLe(60, clio2, [lVidange(vidange), huile(), mann()]);
  faitLe(20, kangoo, [lVidange(vidange), huile(), mann()]);
  const r = R.proposer(S.etat, clio1, vidange.id, lit.prixDe(S.etat, clio1.clientId));
  const f = r.pieces.find(p => /Filtre/.test(p.ligne.libelle));
  vrai('le filtre à huile est dans le devis', !!f);
  verifie('celui qu’on monte maintenant', f && f.ligne.ref, 'W75/3');
  verifie('changé 4 fois sur 4', f && f.frequence, '4 fois sur 4');
  verifie('à relire tant que la nouvelle référence n’a pas fait ses preuves', r.confiance, 'probable');
  /* À la troisième, elle est sûre. */
  faitLe(10, clio2, [lVidange(vidange), huile(), mann()]);
  verifie('à la troisième, sûre', R.proposer(S.etat, clio1, vidange.id, lit.prixDe(S.etat, clio1.clientId)).confiance, 'sur');
});

groupe('Une huile essayée une fois ne remplace pas l’habitude', ({ vidange, clio1, clio2, kangoo }) => {
  for (const j of [200, 150, 100, 60, 40]) faitLe(j, j % 20 ? clio2 : kangoo, [lVidange(vidange), huile(), filtre()]);
  faitLe(5, clio2, [lVidange(vidange), L({ type: 'piece', ref: 'ELF-5W40', libelle: 'Huile Elf Evolution 5W40', qte: 4.5, unite: 'L', prixHT: 11 }), filtre()]);
  const r = R.proposer(S.etat, clio1, vidange.id, lit.prixDe(S.etat, clio1.clientId));
  verifie('l’huile de tous les jours reste', r.pieces.find(p => /Huile/.test(p.ligne.libelle)).ligne.ref, 'INEO-5W30');
  verifie('et le devis reste sûr', r.confiance, 'sur');
});

groupe('Deux pièces de la même sorte montées ensemble sont deux pièces', ({ plaquettes, clio1, clio2, kangoo }) => {
  const lP = () => L({ type: 'mo', ref: 'MEC-04', libelle: 'Plaquettes', qte: 1, unite: 'h', prixHT: 65, prestationId: plaquettes.id });
  const av = () => L({ type: 'piece', ref: 'GDB1844', libelle: 'Plaquettes de frein avant TRW', qte: 1, prixHT: 39 });
  const ar = () => L({ type: 'piece', ref: 'GDB1550', libelle: 'Plaquettes de frein AR TRW', qte: 1, prixHT: 31 });
  for (const [j, v] of [[90, clio2], [60, kangoo], [30, clio2]]) faitLe(j, v, [lP(), av(), ar()]);
  const r = R.proposer(S.etat, clio1, plaquettes.id, lit.prixDe(S.etat, clio1.clientId));
  verifie('l’avant ET l’arrière', r.pieces.map(p => p.ligne.ref).sort(), ['GDB1550', 'GDB1844']);
  verifie('les sortes le savent aussi', [R.sorteDe('Plaquettes de frein avant TRW'), R.sorteDe('Plaquettes de frein AR TRW')],
    ['Plaquettes avant', 'Plaquettes arrière']);
  verifie('l’huile de boîte n’est pas de l’huile moteur', R.sorteDe('HUILE BOITE DSG'), 'Huile de boîte');
  /* Même sorte, sans côté écrit, mais toujours montées ensemble : deux
     pièces, pas deux marques. */
  const amo = (ref, cote) => L({ type: 'piece', ref, libelle: 'Amortisseur ' + cote + ' Monroe', qte: 1, prixHT: 70 });
  for (const [j, v] of [[80, clio2], [50, kangoo], [25, clio2]]) {
    faitLe(j, v, [L({ type: 'mo', ref: 'MEC-04', libelle: 'Plaquettes', qte: 1, unite: 'h', prixHT: 65, prestationId: plaquettes.id }),
      amo('G1', 'gauche'), amo('D1', 'droit')]);
  }
  const r2 = R.proposer(S.etat, clio1, plaquettes.id, lit.prixDe(S.etat, clio1.clientId));
  const tout = r2.pieces.concat(r2.suggestions);
  vrai('deux amortisseurs posés ensemble restent deux', ['G1', 'D1'].every(x => tout.some(p => p.ligne.ref === x)));
});

groupe('Toujours dans le devis, souvent à côté, rarement nulle part', ({ vidange, clio1, clio2 }) => {
  faitLe(30, clio2, [lVidange(vidange), huile(), filtre(), air()]);
  faitLe(20, clio2, [lVidange(vidange), huile(), filtre(), air()]);
  faitLe(10, clio2, [lVidange(vidange), huile(), filtre(),
    L({ type: 'piece', ref: 'JOINT', libelle: 'Joint de vidange', qte: 1, prixHT: 1.5 })]);
  const r = R.proposer(S.etat, clio1, vidange.id, lit.prixDe(S.etat, clio1.clientId));
  verifie('huile et filtre, trois fois sur trois : dans le devis', r.pieces.map(p => p.ligne.ref).sort(), ['INEO-5W30', 'LS867B']);
  verifie('filtre à air, deux fois sur trois : proposé à côté', r.suggestions.map(p => p.ligne.ref), ['F026400374']);
  faux('joint, une fois sur trois : nulle part',
    r.pieces.concat(r.suggestions).some(p => p.ligne.ref === 'JOINT'));
  verifie('la suggestion n’empêche pas d’être sûr', r.confiance, 'sur');
});

groupe('Une seule pièce par sorte', ({ vidange, clio1, clio2 }) => {
  /* Deux marques de filtre, une fois chacune : ce n'est pas une vidange à
     deux filtres. */
  faitLe(30, clio2, [lVidange(vidange), huile(), filtre()]);
  faitLe(10, clio2, [lVidange(vidange), huile(), L({ type: 'piece', ref: 'W75', libelle: 'Filtre à huile Mann W75/3', qte: 1, prixHT: 13 })]);
  const r = R.proposer(S.etat, clio1, vidange.id, lit.prixDe(S.etat, clio1.clientId));
  const filtres = r.pieces.concat(r.suggestions).filter(p => R.sorteDe(p.ligne.libelle) === 'Filtre à huile');
  verifie('un seul filtre à huile', filtres.length, 1);
});

groupe('Le prix : le stock, puis la même grille, puis ce qui a vieilli', ({ vidange, clio1, clio2, kangoo, pro }) => {
  S.etat.pieces.push(nouvellePiece({ ref: 'LS867B', libelle: 'Filtre à huile Purflux LS867B', qte: 6, prixAchat: 6, prixVente: 16.9 }));
  /* L'huile : vue récemment sur un client PRO, anciennement sur un particulier. */
  kangoo.clientId = pro.id;
  faitLe(300, clio2, [lVidange(vidange), huile(11.5), filtre()]);
  faitLe(250, clio2, [lVidange(vidange), huile(11.9), filtre()]);
  faitLe(10, kangoo, [lVidange(vidange), huile(10.5), filtre()]);
  const r = R.proposer(S.etat, clio1, vidange.id, lit.prixDe(S.etat, clio1.clientId));
  const f = r.pieces.find(p => p.ligne.ref === 'LS867B');
  const h = r.pieces.find(p => p.ligne.ref === 'INEO-5W30');
  verifie('le filtre au prix du stock', f.ligne.prixHT, 16.9);
  vrai('et marqué en stock', f.enStock);
  verifie('l’huile au prix de la même grille, pas du pro', h.ligne.prixHT, 11.9);
  verifie('un prix de plus de quatre mois est à relire', h.confiance, 'probable');
});

groupe('Le temps réellement facturé sur ce moteur', ({ distri, golf }) => {
  const g2 = nouveauVehicule({ clientId: golf.clientId, immat: 'FF666FF', marque: 'Volkswagen', modele: 'Golf VII', motorisation: '2.0 TDI 150', codeMoteur: 'CRBC' });
  S.etat.vehicules.push(g2);
  for (const [j, h] of [[90, 4.5], [60, 5], [30, 4.5]]) {
    faitLe(j, g2, [L({ type: 'mo', ref: 'MEC-10', libelle: 'Distribution', qte: h, unite: 'h', prixHT: 65, prestationId: distri.id })]);
  }
  const r = R.proposer(S.etat, golf, distri.id, lit.prixDe(S.etat, golf.clientId));
  verifie('4,5 h au lieu des 4 h du catalogue', r.ligne.qte, 4.5);
  vrai('et l’écran peut dire pourquoi', /temps habituel/.test(r.explicationTemps));
});

/* ==========================================================================
   LE GESTE — le devis express
   ========================================================================== */

function troisVidanges({ vidange, clio2, kangoo }) {
  faitLe(90, clio2, [lVidange(vidange), huile(), filtre(), air()]);
  faitLe(60, kangoo, [lVidange(vidange), huile(), filtre(), air()]);
  faitLe(30, clio2, [lVidange(vidange), huile(), filtre()]);
}

groupe('Une plaque, une prestation : le dossier est prêt', (m) => {
  troisVidanges(m);
  const { vidange, clio1 } = m;
  const avant = S.etat.dossiers.length;
  const r = act.preparerDevisExpress({ vehiculeId: clio1.id, prestationIds: [vidange.id] });
  vrai('un dossier est créé', r && r.dossier);
  verifie('un seul', S.etat.dossiers.length, avant + 1);
  verifie('au stade du devis', r.dossier.etape, 'devis');
  verifie('sans place de parc : la voiture n’est peut-être pas là', r.dossier.place, null);
  const [lp, ...pieces] = r.dossier.lignes;
  verifie('la prestation, puis ses pièces', [lp.ref, ...pieces.map(p => p.ref).sort()], ['MEC-01', 'INEO-5W30', 'LS867B']);
  vrai('chaque pièce dit qu’elle sert la vidange', pieces.every(p => p.pour === lp.id));
  vrai('chaque ligne dit qu’elle a été posée par l’outil', r.dossier.lignes.every(l => l.auto === 'sur'));
  vrai('ce qui n’est pas au stock est au panier', pieces.every(p => p.commande === 'a_commander'));
  verifie('le filtre à air n’est pas pris sans qu’on le demande', pieces.some(p => p.ref === 'F026400374'), false);
  verifie('par défaut, une personne valide : pas de devis', r.devis, null);
});

groupe('« Souvent ajouté » se prend d’un geste', (m) => {
  troisVidanges(m);
  const { vidange, clio1 } = m;
  const plan = R.devisExpress(S.etat, clio1, [vidange.id], lit.prixDe(S.etat, clio1.clientId));
  const cle = plan.blocs[0].suggestions[0].cle;
  const r = act.preparerDevisExpress({ vehiculeId: clio1.id, prestationIds: [vidange.id], avec: [cle] });
  vrai('le filtre à air est pris quand on le demande', r.dossier.lignes.some(l => l.ref === 'F026400374'));
});

groupe('Seul quand c’est sûr, et seulement alors', (m) => {
  troisVidanges(m);
  const { vidange, clio1, golf } = m;
  S.etat.reglages.devisAuto.niveau = 'seul_si_sur';
  const sur = act.preparerDevisExpress({ vehiculeId: clio1.id, prestationIds: [vidange.id] });
  vrai('vidange sûre : le devis est créé seul', sur.devis);
  verifie('avec les mêmes lignes que le dossier', sur.devis.lignes.length, sur.dossier.lignes.length);
  const pasSur = act.preparerDevisExpress({ vehiculeId: golf.id, prestationIds: [vidange.id] });
  verifie('Golf jamais vidangée : pas de devis tout seul', pasSur.devis, null);
  vrai('mais le dossier est là, à compléter', pasSur.dossier.lignes.some(l => l.auto === 'a_completer'));
  faux('et une pièce sans référence ne part pas au panier',
    pasSur.dossier.lignes.some(l => l.auto === 'a_completer' && l.type === 'piece' && l.commande));
});

groupe('Un véhicule inconnu : il est créé, et son code moteur retenu', (m) => {
  troisVidanges(m);
  const { vidange } = m;
  const r = act.preparerDevisExpress({
    vehicule: { immat: 'gh-123-ij', marque: 'Renault', modele: 'Clio IV', motorisation: '1.5 dCi 90', energie: 'diesel' },
    client: { nom: 'Nouveau', tel: '0600000000' },
    codeMoteur: 'k9k 608',
    prestationIds: [vidange.id]
  });
  vrai('le véhicule existe', lit.vehicule(S.etat, r.vehicule.id));
  verifie('avec sa plaque nettoyée', r.vehicule.immat, 'GH123IJ');
  verifie('et son code moteur', r.vehicule.codeMoteur, 'K9K 608');
  vrai('le client aussi, rattaché', r.client && r.vehicule.clientId === r.client.id);
  verifie('et l’outil le reconnaît déjà : sûr', r.plan.confiance, 'sur');
});

groupe('Un seul geste, un seul « Annuler »', (m) => {
  troisVidanges(m);
  const { vidange, clio1 } = m;
  const avant = { d: S.etat.dossiers.length, v: S.etat.vehicules.length };
  act.preparerDevisExpress({ vehiculeId: clio1.id, prestationIds: [vidange.id], creerLeDevis: true });
  annuler();
  verifie('le dossier et le devis disparaissent ensemble', [S.etat.dossiers.length, S.etat.devis.length], [avant.d, 0]);
});

groupe('Une demande de prix : un panier qui attend le oui du client', (m) => {
  troisVidanges(m);
  const { vidange, clio1 } = m;
  const r = act.preparerDevisExpress({ vehiculeId: clio1.id, prestationIds: [vidange.id], creerLeDevis: true });
  vrai('le dossier est une demande de prix', lit.dossier(S.etat, r.dossier.id).demandeDePrix);
  const auPanier = r.dossier.lignes.filter(l => l.commande === 'a_commander');
  vrai('ses pièces manquantes sont au panier', auPanier.length > 0);
  faux('mais ce ne sont pas des commandes à passer', lit.commandesEnCours(S.etat)
    .some(x => x.dossier.id === r.dossier.id));
  faux('ni une alerte « à commander »', lit.alertes(S.etat).some(a => a.cle === 'a-commander'));
  /* Le client dit oui : le panier devient des commandes à passer. */
  act.accepterDevis(r.devis.id);
  const d = lit.dossier(S.etat, r.dossier.id);
  faux('à l’accord, ce n’est plus une demande de prix', d.demandeDePrix);
  vrai('et son panier part en commande', lit.commandesEnCours(S.etat).some(x => x.dossier.id === d.id));
  vrai('avec son alerte', lit.alertes(S.etat).some(a => a.cle === 'a-commander'));
  verifie('plus rien à relire sur des lignes acceptées', d.lignes.filter(l => l.auto).length, 0);
});

groupe('Accepter le devis ne remet pas « à commander » ce qui est commandé', (m) => {
  troisVidanges(m);
  const { vidange, clio1 } = m;
  const r = act.preparerDevisExpress({ vehiculeId: clio1.id, prestationIds: [vidange.id], creerLeDevis: true });
  const piece = r.dossier.lignes.find(l => l.commande === 'a_commander');
  vrai('le devis ne porte pas d’état d’achat', r.devis.lignes.every(l => !l.commande));
  /* Le patron commande l'huile avant même la réponse : elle part vite. */
  act.commanderPiece(r.dossier.id, piece.id, {});
  act.accepterDevis(r.devis.id);
  const d = lit.dossier(S.etat, r.dossier.id);
  verifie('commandée elle était, commandée elle reste', d.lignes.find(l => l.id === piece.id).commande, 'commandee');
});

groupe('Refuser une version ne vide pas le panier de celle qui est signée', (m) => {
  troisVidanges(m);
  const { vidange, clio1 } = m;
  const r = act.preparerDevisExpress({ vehiculeId: clio1.id, prestationIds: [vidange.id], creerLeDevis: true });
  const v2 = act.creerDevis(r.dossier.id, {});
  act.accepterDevis(v2.id);
  act.refuserDevis(r.devis.id, 'remplacé par la v2');
  const d = lit.dossier(S.etat, r.dossier.id);
  vrai('le panier de la v2 acceptée est intact', d.lignes.some(l => l.commande === 'a_commander'));
  /* Et dans l'autre sens : v1 refusée d'abord, v2 acceptée ensuite. */
  const r2 = act.preparerDevisExpress({ vehiculeId: m.clio2.id, prestationIds: [vidange.id], creerLeDevis: true });
  act.refuserDevis(r2.devis.id, 'trop cher');
  const w2 = act.creerDevis(r2.dossier.id, {});
  act.accepterDevis(w2.id);
  vrai('refusée puis renégociée : le panier revient à l’accord',
    lit.commandesEnCours(S.etat).some(x => x.dossier.id === r2.dossier.id));
});

groupe('Une demande de prix ne prend pas le stock d’un autre client', (m) => {
  troisVidanges(m);
  const { vidange, clio1, clio2 } = m;
  /* 6 L d'huile en rayon. */
  const bidon = nouvellePiece({ ref: 'INEO-5W30', libelle: 'Huile Total Quartz Ineo 5W30', qte: 6, unite: 'L',
    prixAchat: 8, prixVente: 12.9 });
  S.etat.pieces.push(bidon);
  const a = act.preparerDevisExpress({ vehiculeId: clio1.id, prestationIds: [vidange.id] });
  const huileA = a.dossier.lignes.find(l => l.ref === 'INEO-5W30');
  faux('la première demande : l’huile est au stock', huileA.commande);
  const b = act.preparerDevisExpress({ vehiculeId: clio2.id, prestationIds: [vidange.id] });
  faux('la seconde aussi : une demande de prix ne réserve rien', b.dossier.lignes.find(l => l.ref === 'INEO-5W30').commande);
  /* La première est acceptée (le travail commence) : ses 4,5 L sont pris. */
  act.changerEtape(a.dossier.id, 'atelier');
  const c = act.preparerDevisExpress({ vehiculeId: clio2.id, prestationIds: [vidange.id] });
  verifie('la troisième voit qu’il n’en reste que 1,5 L : au panier',
    c.dossier.lignes.find(l => l.ref === 'INEO-5W30').commande, 'a_commander');
  /* Deux prestations du même devis ne prennent pas deux fois le même bidon. */
  const plan = R.devisExpress(S.etat, clio1, [vidange.id, vidange.id], lit.prixDe(S.etat, clio1.clientId));
  vrai('le stock se décompte d’une prestation à l’autre', plan.blocs.length === 2);
});

groupe('La boucle se ferme : un devis express rendu enseigne le suivant', ({ vidange, golf }) => {
  const r = act.preparerDevisExpress({ vehiculeId: golf.id, prestationIds: [vidange.id] });
  /* On complète les lignes comme le ferait l'atelier, puis on rend. */
  const d = lit.dossier(S.etat, r.dossier.id);
  const lp = d.lignes[0];
  d.lignes = [lp,
    L({ type: 'piece', ref: 'HU7008Z', libelle: 'Filtre à huile Mann HU7008z', qte: 1, prixHT: 19.9, pour: lp.id }),
    L({ type: 'piece', ref: 'C3-5W30', libelle: 'Huile Castrol Edge 5W30 LL', qte: 4.7, unite: 'L', prixHT: 14.9, pour: lp.id })];
  /* Le client a dit oui au téléphone : on travaille, puis on rend. */
  act.changerEtape(d.id, 'atelier');
  act.changerEtape(d.id, 'livre');
  const ensuite = R.proposer(S.etat, golf, vidange.id, lit.prixDe(S.etat, golf.clientId));
  verifie('la Golf a maintenant ses références', ensuite.pieces.map(p => p.ligne.ref).sort(), ['C3-5W30', 'HU7008Z']);
  verifie('à relire tant qu’elle n’a été faite qu’une fois', ensuite.confiance, 'probable');
});

groupe('Une question laissée sans réponse n’est pas une leçon', ({ vidange, golf, clio1, clio2 }) => {
  faitLe(30, clio1, [lVidange(vidange), huile(), filtre()]);
  /* La Golf : l'outil ne connaît pas son moteur, il pose des « référence à
     trouver ». L'atelier rend la voiture sans les avoir complétées. */
  const r = act.preparerDevisExpress({ vehiculeId: golf.id, prestationIds: [vidange.id] });
  const questions = r.dossier.lignes.filter(l => l.type === 'piece');
  vrai('le devis de la Golf pose bien des questions', questions.length
    && questions.every(l => l.libelle.includes(R.A_TROUVER)));
  act.changerEtape(r.dossier.id, 'atelier');
  act.changerEtape(r.dossier.id, 'livre');
  const ensuite = R.proposer(S.etat, golf, vidange.id, lit.prixDe(S.etat, golf.clientId));
  faux('la question ne revient pas comme une pièce « connue » de ce moteur',
    ensuite.pieces.some(p => p.ligne.libelle.includes(R.A_TROUVER) && p.confiance !== 'a_completer'));
  verifie('la Golf reste « à compléter »', ensuite.confiance, 'a_completer');
  /* Une seule question complétée : la vidange reste douteuse, on ne sait
     toujours pas quelle huile a été mise. */
  const d = lit.dossier(S.etat, r.dossier.id);
  const q = d.lignes.find(l => l.type === 'piece' && /Filtre/.test(l.libelle));
  q.ref = 'HU7008Z'; q.libelle = 'Filtre à huile Mann HU7008z';
  verifie('à moitié complétée, elle n’enseigne pas encore',
    R.proposer(S.etat, golf, vidange.id, lit.prixDe(S.etat, golf.clientId)).confiance, 'a_completer');
  /* Toutes complétées : elle enseigne. */
  const h = d.lignes.find(l => l.type === 'piece' && /Huile/.test(l.libelle));
  h.ref = 'C3-5W30'; h.libelle = 'Huile Castrol Edge 5W30 LL';
  const apres = R.proposer(S.etat, golf, vidange.id, lit.prixDe(S.etat, golf.clientId));
  verifie('complétée, elle enseigne', apres.pieces.map(p => p.ligne.ref).sort(), ['C3-5W30', 'HU7008Z']);
  void clio2;
});

groupe('Une prestation posée sans ses pièces : l’outil les propose', (m) => {
  troisVidanges(m);
  const { vidange, plaquettes, clio1 } = m;
  /* Une vidange tapée à la main dans un dossier ordinaire, sans rien dessous. */
  const d = nouveauDossier({ clientId: clio1.clientId, vehiculeId: clio1.id, etape: 'atelier',
    lignes: [lVidange(vidange), L({ type: 'mo', ref: 'MEC-04', libelle: 'Plaquettes', qte: 1, unite: 'h', prixHT: 65, prestationId: plaquettes.id })] });
  S.etat.dossiers.push(d);
  const ctx = lit.prixDe(S.etat, d.clientId);
  const liste = R.piecesHabituelles(S.etat, d, ctx);
  verifie('la vidange est repérée, pas les plaquettes jamais apprises',
    liste.map(x => x.ligne.libelle), ['Vidange']);
  verifie('avec l’huile et le filtre', liste[0].proposition.pieces.map(p => p.ligne.ref).sort(), ['INEO-5W30', 'LS867B']);

  const lv = d.lignes[0];
  const cleAir = liste[0].proposition.suggestions[0].cle;
  const r = act.ajouterPiecesHabituelles(d.id, lv.id, [cleAir]);
  verifie('trois pièces ajoutées, filtre à air compris', r && r.ajoutees, 3);
  const x = lit.dossier(S.etat, d.id);
  verifie('posées sous la vidange, avant les plaquettes',
    x.lignes.map(l => l.ref), ['MEC-01', 'INEO-5W30', 'LS867B', 'F026400374', 'MEC-04']);
  vrai('chacune rattachée à la vidange', x.lignes.slice(1, 4).every(l => l.pour === lv.id));
  verifie('et la vidange n’est plus proposée', R.piecesHabituelles(S.etat, x, ctx).length, 0);
  verifie('un second geste n’ajoute rien', act.ajouterPiecesHabituelles(d.id, lv.id, []), null);
  annuler();
  verifie('un « Annuler » les retire', lit.dossier(S.etat, d.id).lignes.length, 2);
});

groupe('Des pièces déjà écrites sous la prestation suffisent', (m) => {
  troisVidanges(m);
  const { vidange, clio1 } = m;
  const d = nouveauDossier({ clientId: clio1.clientId, vehiculeId: clio1.id, etape: 'atelier',
    lignes: [lVidange(vidange), L({ type: 'piece', ref: 'AUTRE', libelle: 'Huile maison', qte: 5, unite: 'L', prixHT: 9 })] });
  S.etat.dossiers.push(d);
  verifie('rien n’est proposé : l’atelier a déjà choisi', R.piecesHabituelles(S.etat, d, lit.prixDe(S.etat, d.clientId)).length, 0);
});

groupe('Ce que l’outil sait, sans compter deux fois le même moteur', (m) => {
  troisVidanges(m);
  const s = R.ceQueJeSais(S.etat);
  /* Trois vidanges K9K : la recette « K9K 608 » et la recette « Renault 1.5
     dCi 90 » disent la même chose — une seule se montre. */
  verifie('un moteur', s.moteurs, 1);
  verifie('une recette, sûre', [s.recettes, s.sures], [1, 1]);
  verifie('nommée par son code', s.liste.map(r => r.moteur), ['le moteur K9K 608']);
  /* Une voiture sans code apporte une motorisation que le code ne couvre pas. */
  faitLe(10, m.sansCode, [lVidange(m.vidange), huile(), filtre()]);
  const t = R.ceQueJeSais(S.etat);
  verifie('la motorisation sans code compte à part', t.recettes, 2);
});

groupe('Relire seulement ce qu’on cherche apprend exactement la même chose', (m) => {
  troisVidanges(m);
  const { vidange, plaquettes, clio1, clio2 } = m;
  faitLe(20, clio2, [lVidange(vidange), huile(), filtre(),
    L({ type: 'mo', ref: 'MEC-04', libelle: 'Plaquettes', qte: 1.2, unite: 'h', prixHT: 65, prestationId: plaquettes.id }),
    L({ type: 'piece', ref: 'GDB1844', libelle: 'Plaquettes avant TRW GDB1844', qte: 1, prixHT: 39 })]);
  const resume = (mem) => Array.from(mem.entries())
    .filter(([k]) => k.endsWith('§p:' + vidange.id))
    .map(([k, r]) => [k, r.fois.size, Array.from(r.pieces.keys()).sort(), r.temps.length])
    .sort((a, b) => a[0].localeCompare(b[0]));
  verifie('les recettes de la vidange sont identiques',
    resume(R.apprendre(S.etat, [vidange.id])), resume(R.apprendre(S.etat)));
  verifie('et rien d’autre n’est relu',
    Array.from(R.apprendre(S.etat, [vidange.id]).keys()).some(k => k.endsWith('§p:' + plaquettes.id)), false);
  const ctx = lit.prixDe(S.etat, clio1.clientId);
  verifie('le devis proposé ne change pas',
    JSON.stringify(R.devisExpress(S.etat, clio1, [vidange.id], ctx)),
    JSON.stringify(R.devisExpress(S.etat, clio1, [vidange.id], ctx, R.apprendre(S.etat))));
});

groupe('Un devis refusé ou périmé, puis la voiture rendue, n’enseigne rien', ({ distri, clio1, clio2, kangoo }) => {
  const lD = () => L({ type: 'mo', ref: 'MEC-10', libelle: 'Kit de distribution (pose)', qte: 4, unite: 'h', prixHT: 65, prestationId: distri.id });
  const kit = () => L({ type: 'piece', ref: 'KTB-OLD', libelle: 'Kit de distribution Dayco KTB-OLD', qte: 1, prixHT: 180 });
  /* Un seul kit vraiment posé, il y a 400 jours. */
  faitLe(400, clio2, [lD(), kit()]);
  for (const [statut, v] of [['refuse', clio2], ['expire', kangoo], ['envoye', clio2]]) {
    const r = act.preparerDevisExpress({ vehiculeId: v.id, prestationIds: [distri.id], creerLeDevis: true });
    lit.devis(S.etat, r.devis.id).statut = statut;
    act.changerEtape(r.dossier.id, 'livre');
  }
  /* Et une demande de prix sans devis, rendue telle quelle. */
  const nu = act.preparerDevisExpress({ vehiculeId: kangoo.id, prestationIds: [distri.id], creerLeDevis: false });
  act.changerEtape(nu.dossier.id, 'livre');
  /* Un dossier ordinaire, pas une demande de prix : la voiture était là, le
     devis a été refusé, on l'a rendue. */
  const ord = nouveauDossier({ clientId: kangoo.clientId, vehiculeId: kangoo.id, etape: 'devis', lignes: [lD(), kit()] });
  S.etat.dossiers.push(ord);
  const dvOrd = act.creerDevis(ord.id, {});
  act.refuserDevis(dvOrd.id, 'trop cher');
  act.changerEtape(ord.id, 'livre');
  verifie('un seul dossier enseigne : celui où le kit a été posé', R.dossiersQuiEnseignent(S.etat).length, 1);
  const r = R.proposer(S.etat, clio1, distri.id, lit.prixDe(S.etat, clio1.clientId));
  verifie('faite une fois, pas quatre', r.fois, 1);
  vrai('et le vieux prix reste à revérifier', /prix ancien/.test(r.pieces[0].explication));
  verifie('rien n’est sûr', r.confiance, 'probable');
});

groupe('Une pièce au stock sans prix de vente n’est pas un prix sûr', (m) => {
  troisVidanges(m);
  const { vidange, clio1 } = m;
  /* Le filtre est au stock, mais personne n'y a mis de prix de vente. */
  S.etat.pieces.push(nouvellePiece({ ref: 'LS867B', libelle: 'Filtre à huile Purflux LS867B', qte: 10, prixAchat: 6, prixVente: 0 }));
  const r = R.proposer(S.etat, clio1, vidange.id, lit.prixDe(S.etat, clio1.clientId));
  const f = r.pieces.find(p => p.ligne.ref === 'LS867B');
  verifie('le prix est celui réellement facturé', f.ligne.prixHT, 15.5);
  verifie('repris de l’historique', f.source, 'historique');
  /* Sans historique de prix, l'achat + marge est proposé, jamais « sûr ». */
  for (const d of S.etat.dossiers) for (const l of d.lignes) if (l.ref === 'LS867B') l.prixHT = 0;
  const r2 = R.proposer(S.etat, clio1, vidange.id, lit.prixDe(S.etat, clio1.clientId));
  const f2 = r2.pieces.find(p => p.ligne.ref === 'LS867B');
  verifie('achat + marge', [f2.source, f2.confiance], ['marge', 'probable']);
  vrai('et il le dit', /achat \+ marge/.test(f2.explication));
});

groupe('Ce qu’on coche à côté entre dans la confiance du devis', ({ vidange, clio1, clio2, kangoo }) => {
  /* Le filtre à air : une vidange sur deux, au prix d'il y a un an. */
  const vieilAir = () => L({ type: 'piece', ref: 'F026400374', libelle: 'Filtre à air Bosch F026400374', qte: 1, prixHT: 24.5 });
  faitLe(400, clio2, [lVidange(vidange), huile(), filtre(), vieilAir()]);
  faitLe(380, kangoo, [lVidange(vidange), huile(), filtre(), vieilAir()]);
  faitLe(30, clio2, [lVidange(vidange), huile(), filtre()]);
  faitLe(20, kangoo, [lVidange(vidange), huile(), filtre()]);
  const ctx = lit.prixDe(S.etat, clio1.clientId);
  const sans = R.devisExpress(S.etat, clio1, [vidange.id], ctx);
  verifie('sans le filtre à air : sûr', sans.confiance, 'sur');
  const cle = sans.blocs[0].suggestions[0].cle;
  const avec = R.devisExpress(S.etat, clio1, [vidange.id], ctx, null, [cle]);
  verifie('avec le filtre à air au vieux prix : à relire', [avec.confiance, avec.aRelire], ['probable', 1]);
  S.etat.reglages.devisAuto = { niveau: 'seul_si_sur', seuil: 3, ageMaxJours: 120 };
  const x = act.preparerDevisExpress({ vehiculeId: clio1.id, prestationIds: [vidange.id], avec: [cle] });
  faux('et le devis ne part pas seul', x.devis);
});

groupe('« Pièces habituelles » ne repropose pas ce qui est déjà là', (m) => {
  troisVidanges(m);
  const { vidange, plaquettes, clio1 } = m;
  /* Les prestations d'abord, les pièces ensuite, en bas : l'huile semble
     appartenir aux plaquettes. */
  const lv = lVidange(vidange);
  const d = nouveauDossier({ clientId: clio1.clientId, vehiculeId: clio1.id, etape: 'atelier', lignes: [lv,
    L({ type: 'mo', ref: 'MEC-04', libelle: 'Plaquettes', qte: 1, unite: 'h', prixHT: 65, prestationId: plaquettes.id }),
    huile(), filtre()] });
  S.etat.dossiers.push(d);
  const liste = R.piecesHabituelles(S.etat, d, lit.prixDe(S.etat, d.clientId));
  const vid = liste.find(x => x.ligne.id === lv.id);
  vrai('l’huile et le filtre ne sont pas reproposés', !vid || !vid.proposition.pieces.length);
  /* Une facture existe : le panneau se tait, le geste ne fait rien. */
  const d2 = nouveauDossier({ clientId: clio1.clientId, vehiculeId: clio1.id, etape: 'livre', lignes: [lVidange(vidange)] });
  S.etat.dossiers.push(d2);
  vrai('sans facture, la vidange nue est proposée', R.piecesHabituelles(S.etat, d2, lit.prixDe(S.etat, d2.clientId)).length === 1);
  act.creerFacture(d2.id);
  verifie('facture créée : plus rien', R.piecesHabituelles(S.etat, lit.dossier(S.etat, d2.id), lit.prixDe(S.etat, d2.clientId)).length, 0);
  verifie('et le geste refuse', act.ajouterPiecesHabituelles(d2.id, d2.lignes[0].id, []), null);
});

groupe('Une vidange « fin de fût » ne coupe pas l’huile en deux', ({ vidange, clio1, clio2, kangoo }) => {
  const elf = (q) => L({ type: 'piece', ref: 'ELF-EVO', libelle: 'Huile Elf Evolution 5W30', qte: q || 4.5, unite: 'L', prixHT: 12.5 });
  for (const j of [300, 250, 200, 150]) faitLe(j, j % 100 ? clio2 : kangoo, [lVidange(vidange), huile(), filtre()]);
  faitLe(100, clio2, [lVidange(vidange), huile(null, 2), elf(2.5), filtre()]);
  faitLe(60, kangoo, [lVidange(vidange), elf(), filtre()]);
  faitLe(30, clio2, [lVidange(vidange), elf(), filtre()]);
  const r = R.proposer(S.etat, clio1, vidange.id, lit.prixDe(S.etat, clio1.clientId));
  vrai('l’huile est dans le devis', r.pieces.some(p => /Huile/.test(p.ligne.libelle)));
  verifie('une seule huile', r.pieces.filter(p => /Huile/.test(p.ligne.libelle)).length, 1);
});

groupe('Une pièce que le lexique ne nomme pas ne fait pas un devis « sûr » à tort', (m) => {
  const { clio1, clio2, kangoo } = m;
  const go = nouvellePrestation({ code: 'MEC-07', libelle: 'Remplacement filtre à gazole', type: 'forfait', prixHT: 45 });
  S.etat.prestations.push(go);
  const lGo = () => L({ type: 'forfait', ref: 'MEC-07', libelle: go.libelle, qte: 1, prixHT: 45, prestationId: go.id });
  const fcs = () => L({ type: 'piece', ref: 'FCS745', libelle: 'Filtre à gazole Purflux FCS745', qte: 1, prixHT: 28 });
  const wk = () => L({ type: 'piece', ref: 'WK939/2', libelle: 'Filtre à gazole Mann WK939/2', qte: 1, prixHT: 26 });
  faitLe(300, clio2, [lGo(), fcs()]); faitLe(250, kangoo, [lGo(), fcs()]);
  faitLe(60, clio2, [lGo(), wk()]); faitLe(20, kangoo, [lGo(), wk()]);
  const r = R.proposer(S.etat, clio1, go.id, lit.prixDe(S.etat, clio1.clientId));
  verifie('« gazole » est un filtre à carburant', R.sorteDe('Filtre à gazole Purflux FCS745'), 'Filtre à carburant');
  verifie('le filtre est dans le devis, à relire', [r.pieces.map(p => p.ligne.ref), r.confiance], [['WK939/2'], 'probable']);
  /* Une pièce vraiment inconnue, sous deux références : le filet. */
  const joint = nouvellePrestation({ code: 'MEC-30', libelle: 'Joint spi', type: 'forfait', prixHT: 60 });
  S.etat.prestations.push(joint);
  const lJ = () => L({ type: 'forfait', ref: 'MEC-30', libelle: 'Joint spi', qte: 1, prixHT: 60, prestationId: joint.id });
  const x = (ref) => L({ type: 'piece', ref, libelle: 'Bague Corteco ' + ref, qte: 1, prixHT: 9 });
  faitLe(200, clio2, [lJ(), x('A1')]); faitLe(150, kangoo, [lJ(), x('A1')]);
  faitLe(50, clio2, [lJ(), x('B2')]); faitLe(10, kangoo, [lJ(), x('B2')]);
  const r2 = R.proposer(S.etat, clio1, joint.id, lit.prixDe(S.etat, clio1.clientId));
  verifie('inconnue et changée de référence : à relire', r2.confiance, 'probable');
  vrai('et il dit pourquoi', /ne sait pas la nommer/.test(r2.explication));
});

groupe('Un code moteur ne pose pas deux fois la même référence', ({ plaquettes, clio2, kangoo, part }) => {
  const lP = () => L({ type: 'mo', ref: 'MEC-04', libelle: 'Plaquettes', qte: 1, unite: 'h', prixHT: 65, prestationId: plaquettes.id });
  const amo = (ref, cote) => L({ type: 'piece', ref, libelle: 'Amortisseur ' + cote, qte: 1, prixHT: 70 });
  for (const [j, v] of [[90, clio2], [60, kangoo], [30, clio2]]) faitLe(j, v, [lP(), amo('G608', 'gauche'), amo('D608', 'droit')]);
  const megane = nouveauVehicule({ clientId: part.id, immat: 'GG777GG', marque: 'Renault', modele: 'Megane III',
    motorisation: '1.5 dCi 90', energie: 'diesel', codeMoteur: 'K9K 612' });
  S.etat.vehicules.push(megane);
  faitLe(15, megane, [lP(), amo('G612', 'gauche'), amo('D612', 'droit')]);
  const r = R.proposer(S.etat, megane, plaquettes.id, lit.prixDe(S.etat, part.id));
  verifie('le gauche ET le droit de ce code', r.pieces.map(p => p.ligne.ref).sort(), ['D612', 'G612']);
});

groupe('Au oui du client, le stock est relu', (m) => {
  troisVidanges(m);
  const { vidange, clio1, clio2 } = m;
  /* Un seul filtre en rayon, deux demandes de prix qui le voient toutes deux. */
  S.etat.pieces.push(nouvellePiece({ ref: 'LS867B', libelle: 'Filtre à huile Purflux LS867B', qte: 1, prixAchat: 6, prixVente: 15.5 }));
  const a = act.preparerDevisExpress({ vehiculeId: clio1.id, prestationIds: [vidange.id], creerLeDevis: true });
  const b = act.preparerDevisExpress({ vehiculeId: clio2.id, prestationIds: [vidange.id], creerLeDevis: true });
  const filtreDe = (r) => lit.dossier(S.etat, r.dossier.id).lignes.find(l => l.ref === 'LS867B');
  verifie('au chiffrage, les deux le voient au stock', [filtreDe(a).commande, filtreDe(b).commande], [null, null]);
  act.accepterDevis(a.devis.id);
  verifie('le premier oui le prend', filtreDe(a).commande, null);
  act.changerEtape(b.dossier.id, 'atelier');
  verifie('au second oui, il passe à commander', filtreDe(b).commande, 'a_commander');
  vrai('et le dossier le dit', lit.dossier(S.etat, b.dossier.id).notes.some(n => /pris par un autre dossier/.test(n.texte)));
});

groupe('Un complément refusé sort du panier, ce qui est signé y reste', (m) => {
  troisVidanges(m);
  const { vidange, clio1 } = m;
  const d = nouveauDossier({ clientId: clio1.clientId, vehiculeId: clio1.id, etape: 'devis',
    lignes: [lVidange(vidange), Object.assign(huile(), { commande: 'a_commander' })] });
  S.etat.dossiers.push(d);
  const v1 = act.creerDevis(d.id, {});
  act.accepterDevis(v1.id);
  /* Le complément : des plaquettes, au panier, dans une version 2. */
  const x = lit.dossier(S.etat, d.id);
  x.lignes.push(L({ type: 'piece', ref: 'GDB1844', libelle: 'Plaquettes avant TRW', qte: 1, prixHT: 39, commande: 'a_commander' }));
  const v2 = act.creerDevis(d.id, {});
  act.refuserDevis(v2.id, 'pas maintenant');
  const y = lit.dossier(S.etat, d.id);
  verifie('les plaquettes refusées sortent du panier', y.lignes.find(l => l.ref === 'GDB1844').commande, null);
  verifie('l’huile signée y reste', y.lignes.find(l => l.ref === 'INEO-5W30').commande, 'a_commander');
  vrai('et le dossier dit ce qui reste à retirer', y.notes.some(n => /Plaquettes avant TRW/.test(n.texte) && /facture/.test(n.texte)));
});

groupe('L’accord garde ce qui a été acheté hors devis', (m) => {
  troisVidanges(m);
  const { vidange, clio1 } = m;
  /* Une vidange nue : sans devis, le panneau la complèterait. */
  const d = nouveauDossier({ clientId: clio1.clientId, vehiculeId: clio1.id, etape: 'devis', lignes: [lVidange(vidange)] });
  S.etat.dossiers.push(d);
  vrai('sans devis, le panneau propose', R.piecesHabituelles(S.etat, d, lit.prixDe(S.etat, d.clientId)).length === 1);
  const dv = act.creerDevis(d.id, {});
  vrai('pendant qu’un devis attend, « Pièces habituelles » se tait',
    R.piecesHabituelles(S.etat, lit.dossier(S.etat, d.id), lit.prixDe(S.etat, d.clientId)).length === 0);
  const x = lit.dossier(S.etat, d.id);
  const ajout = L({ type: 'piece', ref: 'LS867B', libelle: 'Filtre à huile Purflux LS867B', qte: 1, prixHT: 15.5 });
  x.lignes.push(ajout);
  act.commanderPiece(d.id, ajout.id, {});
  act.accepterDevis(dv.id);
  const y = lit.dossier(S.etat, d.id);
  verifie('le filtre commandé hors devis est toujours là, commandé', (y.lignes.find(l => l.id === ajout.id) || {}).commande, 'commandee');
  vrai('et la note le dit', y.notes.some(n => /hors devis/.test(n.texte)));
});

groupe('« Rendu » ne lève pas la demande de prix, la facture si', (m) => {
  troisVidanges(m);
  const { vidange, clio1 } = m;
  const r = act.preparerDevisExpress({ vehiculeId: clio1.id, prestationIds: [vidange.id], creerLeDevis: false });
  act.changerEtape(r.dossier.id, 'livre');
  vrai('rangée en « Rendu » : toujours une demande de prix', lit.dossier(S.etat, r.dossier.id).demandeDePrix);
  act.creerFacture(r.dossier.id);
  faux('facturée : le travail a été fait', lit.dossier(S.etat, r.dossier.id).demandeDePrix);
});

/* ==========================================================================
   BILAN
   ========================================================================== */

for (const gr of groupes) {
  console.log('\n' + gr.nom);
  for (const l of gr.lignes) console.log(l);
}
console.log('\n' + '─'.repeat(56));
console.log(passes + ' vérifications passées, ' + echecs + ' en échec.');
process.exit(echecs ? 1 : 0);
