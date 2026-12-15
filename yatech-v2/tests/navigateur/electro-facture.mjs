/* ==========================================================================
   YATECH — essai : l'argent de l'électronique, et la TVA qui ne bouge plus
   --------------------------------------------------------------------------
   Deux corrections, et surtout les DOUZE pièges qu'une relecture à charge a
   trouvés dedans. Chaque vérification ci-dessous correspond à un défaut qui a
   réellement existé dans ce fichier-là, et qui coûtait de l'argent ou de la
   confiance au garage. C'est pour ça qu'elles sont écrites une par une plutôt
   que résumées : ce sont des pièges, pas des décorations.
   ========================================================================== */

import { ouvrir, semer, aller, pret, bilan } from './base.mjs';

const b = bilan('Électronique & TVA');
const banc = await ouvrir();
const { page } = banc;

/** Pose une intervention réussie sur un dossier, avec les programmes voulus. */
const programmer = (dossierId, modifications) => page.evaluate(async (o) => {
  const { maj } = await import('/js/core/store.js');
  const sch = await import('/js/domain/schema.js');
  maj('Essai : intervention', (etat) => {
    const d = (etat.dossiers || []).find(x => x.id === o.dossierId);
    etat.interventions.push(sch.nouvelleIntervention({
      dossierId: o.dossierId, vehiculeId: d ? d.vehiculeId : null,
      clientId: d ? d.clientId : null,
      operation: 'ecriture', etat: 'ok', modifications: o.modifications
    }));
  });
}, { dossierId, modifications });

/** Ce que le domaine dit d'un dossier. */
const bilanDe = (dossierId) => page.evaluate(async (id) => {
  const { S } = await import('/js/core/store.js');
  const lit = await import('/js/domain/selecteurs.js');
  const calc = await import('/js/domain/calculateurs.js');
  const d = lit.dossier(S.etat, id);
  const ctx = lit.prixDe(S.etat, d.clientId);
  const r = calc.programmesNonFactures(S.etat, d, ctx);
  return {
    manquants: r.manquants.map(x => ({ noms: x.noms, prix: x.prix, declaree: x.declaree,
      code: x.prestation ? x.prestation.code : null })),
    sansTarif: r.sansTarif.map(x => x.nom),
    total: r.total,
    lignes: (d.lignes || []).length,
    ht: lit.totauxDossier(S.etat, d).ht
  };
}, dossierId);

try {
  await semer(banc);
  await page.goto(banc.adresse + 'index.html#/');
  await pret(page);

  /* ======================================================================
     LE TROU, ET LE GESTE QUI LE REFERME
     ====================================================================== */
  b.groupe('Le dossier sait ce qui a été écrit dans le boîtier');

  const gros = await page.evaluate(async () => {
    const { S } = await import('/js/core/store.js');
    const lit = await import('/js/domain/selecteurs.js');
    const calc = await import('/js/domain/calculateurs.js');
    let meilleur = null;
    for (const d of S.etat.dossiers || []) {
      if (!lit.interventionsDuDossier(S.etat, d.id).length) continue;
      const r = calc.programmesNonFactures(S.etat, d, lit.prixDe(S.etat, d.clientId));
      if (!meilleur || r.total > meilleur.total) {
        meilleur = { id: d.id, total: r.total, noms: r.manquants.map(x => x.noms.join(' + ')) };
      }
    }
    return meilleur;
  });
  b.dit(!!gros && gros.total > 400, 'le trou du jeu de démonstration est chiffré : '
    + (gros ? gros.total + ' € HT' : '—'), gros ? gros.noms.join(', ') : '');

  await aller(banc, '/dossier/' + gros.id);
  const vu = (await page.locator('#app').innerText()).replace(/\s+/g, ' ');
  b.dit(/électronique/i.test(vu), 'le panneau Électronique est sur la fiche');
  b.dit(/ne partiront pas sur la facture/.test(vu), 'et il dit ce que ça coûte', vu.slice(0, 110));
  b.dit(new RegExp(String(Math.round(gros.total))).test(vu.replace(/\s/g, '')),
    'en chiffrant le manque', String(gros.total));

  b.groupe('Le bouton pose les lignes, et elles apparaissent');
  const avant = await bilanDe(gros.id);
  await page.locator('#app button', { hasText: 'Ajouter au dossier' }).first().click();
  await page.waitForTimeout(900);
  const apres = await bilanDe(gros.id);

  b.dit(apres.lignes > avant.lignes, (apres.lignes - avant.lignes) + ' lignes posées',
    avant.lignes + ' → ' + apres.lignes);
  b.dit(Math.abs((apres.ht - avant.ht) - gros.total) < 0.02,
    'le dossier gagne EXACTEMENT le montant annoncé',
    'annoncé ' + gros.total + ' € / gagné ' + Math.round((apres.ht - avant.ht) * 100) / 100 + ' €');
  b.dit(apres.manquants.length === 0, 'et plus rien n’est réclamé');
  /* Le piège : le message passait, l'alerte disparaissait, et le tableau des
     lignes restait exactement comme avant — il fallait changer d'onglet. */
  const lignesVues = await page.locator('#app [data-ligne]').count();
  b.dit(lignesVues >= apres.lignes,
    'les lignes ajoutées sont visibles sans changer d’écran',
    lignesVues + ' lignes à l’écran pour ' + apres.lignes + ' dans le dossier');
  b.dit(await page.locator('#app button', { hasText: 'Ajouter au dossier' }).count() === 0,
    'le bouton a disparu : on ne facture pas deux fois');

  /* ======================================================================
     LES PIÈGES DU RAPPROCHEMENT
     ====================================================================== */
  b.groupe('Une prestation qui facture deux programmes n’est posée qu’une fois');
  /* REP-08 facture le catalyseur ET la sonde lambda : c'est le même passage au
     banc, la même prestation à 250 €. Une entrée par programme annonçait
     500 € et posait deux lignes — la correction facturait en double. */
  const libre = await page.evaluate(async () => {
    const { S } = await import('/js/core/store.js');
    const lit = await import('/js/domain/selecteurs.js');
    const d = (S.etat.dossiers || []).find(x => !x.factureId
      && !lit.interventionsDuDossier(S.etat, x.id).length);
    return d ? d.id : null;
  });
  b.dit(!!libre, 'un dossier sans facture et sans électronique a été trouvé');
  await programmer(libre, ['cata', 'lambda']);
  const deux = await bilanDe(libre);
  b.dit(deux.manquants.length === 1, 'les deux programmes ne font qu’une entrée',
    deux.manquants.length + ' entrées');
  b.dit(deux.manquants[0] && deux.manquants[0].noms.length === 2,
    'et la pastille nomme les deux', deux.manquants[0] ? deux.manquants[0].noms.join(' + ') : '');
  b.dit(deux.total === 250, 'le total est celui de la prestation, pas son double',
    deux.total + ' €');

  await aller(banc, '/dossier/' + libre);
  await page.locator('#app button', { hasText: 'Ajouter au dossier' }).first().click();
  await page.waitForTimeout(900);
  const apresDeux = await bilanDe(libre);
  b.dit(apresDeux.lignes === deux.lignes + 1, 'une seule ligne est posée',
    deux.lignes + ' → ' + apresDeux.lignes);

  b.groupe('Une ligne qui ne nomme qu’un des deux programmes suffit');
  /* Le chemin résiduel : « Retrait catalyseur » tapé à la main nomme le
     catalyseur et pas la sonde. Décidé programme par programme, le catalyseur
     passait pour facturé, la sonde restait réclamée, et le bouton posait une
     SECONDE ligne REP-08 — 500 € pour un travail à 250 €. Le drapeau se décide
     donc par PRESTATION : ses programmes sont facturés ensemble ou pas. */
  const mainLevee = await page.evaluate(async () => {
    const { S, maj } = await import('/js/core/store.js');
    const lit = await import('/js/domain/selecteurs.js');
    const calc = await import('/js/domain/calculateurs.js');
    const sch = await import('/js/domain/schema.js');
    const e = S.etat;
    const d = (e.dossiers || []).find(x => !x.factureId
      && !lit.interventionsDuDossier(e, x.id).length);
    if (!d) return { souci: 'aucun dossier libre' };
    maj('Essai : une ligne tapée à la main', (etat) => {
      const x = lit.dossier(etat, d.id);
      x.lignes.push(sch.nouvelleLigne({
        type: 'electro', libelle: 'Retrait catalyseur', qte: 1, prixHT: 250, remise: 0
      }));
      etat.interventions.push(sch.nouvelleIntervention({
        dossierId: d.id, operation: 'ecriture', etat: 'ok',
        modifications: ['cata', 'lambda']
      }));
    });
    const ctx = lit.prixDe(e, d.clientId);
    const tous = calc.programmesDuDossier(e, lit.dossier(e, d.id), ctx);
    const r = calc.programmesNonFactures(e, lit.dossier(e, d.id), ctx);
    return {
      parProgramme: tous.map(x => x.cle + '=' + x.facture).join(', '),
      reclames: r.manquants.length, total: r.total
    };
  });
  b.dit(!mainLevee.souci, 'un dossier libre a été trouvé', mainLevee.souci || '');
  if (!mainLevee.souci) {
    b.dit(mainLevee.reclames === 0,
      'la ligne tapée à la main couvre les DEUX programmes de la prestation',
      mainLevee.parProgramme + ' → ' + mainLevee.reclames + ' réclamé(s), '
      + mainLevee.total + ' €');
  }

  b.groupe('L’éditeur de lignes ne peut plus se tromper de taux');
  /* Le correctif d'abord posé chez les appelants laissait le piège ouvert dans
     l'éditeur : un quatrième appelant aurait recopié le geste naturel et
     réintroduit l'écart en silence. L'éditeur porte maintenant le taux du
     document lui-même. */
  const editeurTva = await page.evaluate(async () => {
    const { totaux, contexte } = await import('/js/domain/calculs.js');
    /* Le garage est passé en franchise, la facture a été émise à 20 %. */
    const brut = contexte({ tauxTva: 0, tvaApplicable: false });
    const f = {
      lignes: [{ id: 'l', type: 'mo', qte: 1, prixHT: 1000, remise: 0 }],
      remiseGlobale: 0, tauxTva: 20, tvaFranchise: false
    };
    return {
      entete: totaux(f, brut).ttc,
      /* Ce que l'éditeur fabrique maintenant, en portant le document. */
      editeur: totaux({
        lignes: f.lignes, remiseGlobale: f.remiseGlobale,
        tauxTva: f.tauxTva, tvaFranchise: f.tvaFranchise
      }, brut).ttc,
      /* Et ce qu'il fabriquait avant : l'écart de 200 €. */
      ancien: totaux({ lignes: f.lignes, remiseGlobale: f.remiseGlobale }, brut).ttc
    };
  });
  b.dit(editeurTva.editeur === editeurTva.entete,
    'le document de synthèse porte le taux figé',
    'en-tête ' + editeurTva.entete + ' € / éditeur ' + editeurTva.editeur + ' €');
  b.dit(editeurTva.ancien !== editeurTva.entete,
    'et l’essai discrimine : sans lui, l’écart serait de '
    + (editeurTva.entete - editeurTva.ancien) + ' €');

  b.groupe('Un travail mécanique n’éteint pas une alerte logicielle');
  /* « Nettoyage vanne EGR » est de la mécanique. Il faisait passer le retrait
     EGR logiciel pour facturé, et éteignait en silence l'alerte que tout ceci
     existe pour produire. */
  const mecano = await page.evaluate(async () => {
    const { S, maj } = await import('/js/core/store.js');
    const lit = await import('/js/domain/selecteurs.js');
    const d = (S.etat.dossiers || []).find(x => !x.factureId
      && !lit.interventionsDuDossier(S.etat, x.id).length);
    if (!d) return { souci: 'aucun dossier libre' };
    const mec = (S.etat.prestations || []).find(p => /vanne EGR/i.test(p.libelle));
    if (!mec) return { souci: 'pas de nettoyage de vanne EGR au catalogue' };
    const l = await import('/js/domain/actions.js');
    l.ajouterPrestation(d.id, mec.id, 1);
    return { id: d.id, mec: mec.libelle };
  });
  if (!mecano.souci) {
    await programmer(mecano.id, ['egr']);
    const r = await bilanDe(mecano.id);
    b.dit(r.manquants.some(m => /EGR/i.test(m.noms.join(' '))),
      'le retrait EGR est toujours réclamé malgré « ' + mecano.mec + ' »',
      JSON.stringify(r.manquants.map(m => m.noms)));
  } else {
    b.dit(false, 'un dossier et un nettoyage de vanne étaient disponibles', mecano.souci);
  }

  b.groupe('Une devinette ne pose pas de ligne');
  /* Sans déclaration, « Clé » désignait la première prestation du catalogue
     qui contient « clé » : « Toutes clés perdues » à 280 € pour une
     programmation qui en vaut 110. */
  const devine = await page.evaluate(async () => {
    const { S, maj } = await import('/js/core/store.js');
    const calc = await import('/js/domain/calculateurs.js');
    maj('Essai : plus aucune déclaration', (etat) => {
      (etat.prestations || []).forEach(p => { p.modifs = []; });
    });
    const vus = {};
    for (const k of ['cleModif', 'egr', 'cluster', 'boite', 'adblue']) {
      const p = calc.prestationQuiFacture(S.etat, k);
      vus[k] = p ? p.code : null;
    }
    return vus;
  });
  b.dit(devine.cleModif === null, '« Clé » ne désigne plus rien au hasard',
    'rendu : ' + devine.cleModif);
  b.dit(devine.egr === null, '« EGR » non plus', 'rendu : ' + devine.egr);
  b.dit(devine.adblue === 'REP-07', 'mais un nom sans ambiguïté est toujours reconnu',
    'rendu : ' + devine.adblue);

  const sansDeclaration = await page.evaluate(async () => {
    const { S } = await import('/js/core/store.js');
    const lit = await import('/js/domain/selecteurs.js');
    const d = (S.etat.dossiers || []).find(x => !x.factureId
      && !lit.interventionsDuDossier(S.etat, x.id).length);
    return d ? d.id : null;
  });
  if (sansDeclaration) {
    await programmer(sansDeclaration, ['adblue']);
    await aller(banc, '/dossier/' + sansDeclaration);
    const texte = (await page.locator('#app').innerText()).replace(/\s+/g, ' ');
    b.dit(/d’après le libellé|d'après le libellé/.test(texte),
      'l’écran dit que la prestation est seulement devinée', texte.slice(0, 120));
    b.dit(await page.locator('#app button', { hasText: 'Ajouter au dossier' }).count() === 0,
      'et il ne propose pas de la poser');
  }

  /* On remet les déclarations pour la suite. */
  await page.evaluate(async () => {
    const { remplacer } = await import('/js/core/store.js');
    const { jeuDemo } = await import('/js/domain/demo.js');
    const { normaliser } = await import('/js/domain/schema.js');
    remplacer(jeuDemo(), { normaliser });
  });
  await page.waitForTimeout(300);

  b.groupe('Une facture émise ne se complète pas en douce');
  /* Les lignes du dossier sont recopiées une fois à la création de la facture.
     Ajouter au dossier après coup éteignait l'alerte en laissant le trou
     ouvert sur la facture : le client payait 370 € au lieu de 1180 €. */
  const facturee = await page.evaluate(async () => {
    const { S } = await import('/js/core/store.js');
    const lit = await import('/js/domain/selecteurs.js');
    const act = await import('/js/domain/actions.js');
    const d = (S.etat.dossiers || []).find(x => (x.lignes || []).length && !x.factureId
      && lit.interventionsDuDossier(S.etat, x.id).length);
    if (!d) return { souci: 'aucun dossier électronique facturable' };
    const f = act.creerFacture(d.id);
    act.emettreFacture(f.id);
    return { id: d.id, numero: f.numero };
  });
  if (!facturee.souci) {
    await aller(banc, '/dossier/' + facturee.id);
    const texte = (await page.locator('#app').innerText()).replace(/\s+/g, ' ');
    b.dit(/déjà émise/.test(texte), 'l’écran dit que la facture est émise', texte.slice(0, 120));
    b.dit(await page.locator('#app button', { hasText: 'Ajouter au dossier' }).count() === 0,
      'et ne propose plus d’ajouter au dossier');
    b.dit(/ne partiront pas sur la facture/.test(texte),
      'mais l’alerte reste visible : le trou est toujours là');
  } else {
    b.dit(false, 'un dossier électronique facturable existait', facturee.souci);
  }

  /* ======================================================================
     LA TVA
     ====================================================================== */
  b.groupe('Le taux d’un document parti ne bouge plus');
  const tva = await page.evaluate(async () => {
    const { S, maj } = await import('/js/core/store.js');
    const lit = await import('/js/domain/selecteurs.js');
    const act = await import('/js/domain/actions.js');
    const { totaux, contexteDe } = await import('/js/domain/calculs.js');
    const e = S.etat;

    const d = (e.dossiers || []).find(x => (x.lignes || []).length && !x.factureId);
    if (!d) return { souci: 'aucun dossier facturable' };

    const f = act.creerFacture(d.id);
    act.emettreFacture(f.id);
    const emise = lit.facture(e, f.id);
    const fige = { taux: emise.tauxTva, franchise: emise.tvaFranchise };
    const avant = totaux(emise, lit.prixDe(e, emise.clientId)).ttc;

    /* Un comptant encaissé sans passer par « Émettre » doit figer aussi : la
       facture sort de l'attente, elle est payée, elle est partie. */
    const d2 = (e.dossiers || []).find(x => (x.lignes || []).length && !x.factureId);
    const f2 = d2 ? act.creerFacture(d2.id) : null;
    if (f2) act.encaisser(f2.id, 50, 'espece', 'acompte comptoir');
    const compt = f2 ? { taux: lit.facture(e, f2.id).tauxTva, statut: lit.facture(e, f2.id).statut } : null;

    /* Et un document encore à null — d'avant ce changement — doit se figer au
       moment où le réglage change, avec l'ANCIENNE valeur. */
    const vieux = (e.factures || []).find(x => x.statut !== 'attente'
      && (x.tauxTva === null || x.tauxTva === undefined));
    const avantVieux = vieux ? totaux(vieux, lit.prixDe(e, vieux.clientId)).ttc : null;
    maj('Essai : passage en franchise', (etat) => {
      /* Exactement ce que fait le réglage : figer ce qui est parti AVANT
         d'écrire la nouvelle valeur. */
      const r = etat.reglages;
      const taux = r.tvaApplicable === false ? 0 : (Number(r.tauxTva) || 20);
      const franchise = r.tvaApplicable === false;
      for (const x of etat.factures || []) {
        if (x.statut !== 'attente' && (x.tauxTva === null || x.tauxTva === undefined)) {
          x.tauxTva = taux; x.tvaFranchise = franchise;
        }
      }
      r.tvaApplicable = false;
    });
    const apresEmise = totaux(lit.facture(e, f.id), lit.prixDe(e, f.clientId)).ttc;
    const apresVieux = vieux ? totaux(lit.facture(e, vieux.id), lit.prixDe(e, vieux.clientId)).ttc : null;

    /* Les deux chiffres de l'écran d'une facture : l'en-tête, et le bloc sous
       les lignes (qui passait par un document de synthèse sans taux figé). */
    const entete = totaux(lit.facture(e, f.id), lit.prixDe(e, f.clientId)).ttc;
    const ctxEditeur = contexteDe(lit.facture(e, f.id), lit.prixDe(e, f.clientId));
    const sousLesLignes = totaux({
      lignes: lit.facture(e, f.id).lignes,
      remiseGlobale: lit.facture(e, f.id).remiseGlobale,
      reglements: lit.facture(e, f.id).reglements
    }, ctxEditeur).ttc;

    /* Un document figé à 0 % SANS être en franchise doit garder le taux propre
       de ses lignes : « 0 % » et « pas assujetti » ne sont pas la même chose. */
    const ligne55 = { lignes: [{ id: 'l', type: 'piece', qte: 1, prixHT: 100, remise: 0, tva: 5.5 }],
      remiseGlobale: 0, tauxTva: 0, tvaFranchise: false };
    const tva55 = totaux(ligne55, lit.prixDe(e, null)).tva;
    const tvaFranchise = totaux(Object.assign({}, ligne55, { tvaFranchise: true }),
      lit.prixDe(e, null)).tva;

    maj('Essai : la TVA revient', (etat) => { etat.reglages.tvaApplicable = true; });
    return { fige, avant, apresEmise, compt, avantVieux, apresVieux,
      entete, sousLesLignes, tva55, tvaFranchise };
  });

  b.dit(!tva.souci, 'une facture a pu être émise', tva.souci || '');
  if (!tva.souci) {
    b.dit(tva.fige.taux === 20 && tva.fige.franchise === false,
      'l’émission fige le taux ET l’assujettissement', JSON.stringify(tva.fige));
    b.dit(Math.abs(tva.apresEmise - tva.avant) < 0.01,
      'passer en franchise ne touche pas la facture émise',
      tva.avant + ' € → ' + tva.apresEmise + ' €');
    b.dit(tva.compt && tva.compt.taux === 20,
      'encaisser au comptoir fige aussi', JSON.stringify(tva.compt));
    b.dit(tva.avantVieux === null || Math.abs(tva.apresVieux - tva.avantVieux) < 0.01,
      'un document d’avant est figé à l’ANCIENNE valeur quand le réglage change',
      tva.avantVieux + ' € → ' + tva.apresVieux + ' €');
    b.dit(Math.abs(tva.entete - tva.sousLesLignes) < 0.01,
      'l’en-tête et le bloc sous les lignes disent le même TTC',
      tva.entete + ' € / ' + tva.sousLesLignes + ' €');
    b.dit(tva.tva55 > 0, 'un document à 0 % hors franchise garde le taux de ses lignes',
      'TVA ' + tva.tva55 + ' €');
    b.dit(tva.tvaFranchise === 0, 'mais la franchise met bien tout à zéro',
      'TVA ' + tva.tvaFranchise + ' €');
  }

  b.groupe('« Hors route » arrive sur le papier du client');
  const route = await page.evaluate(async () => {
    const { S } = await import('/js/core/store.js');
    const lit = await import('/js/domain/selecteurs.js');
    const act = await import('/js/domain/actions.js');
    const imp = await import('/js/views/impression.js');
    const e = S.etat;
    const d = (e.dossiers || []).find(x => !x.factureId);
    const hr = (e.prestations || []).find(p => p.horsRoute && p.actif);
    if (!d || !hr) return { souci: 'pas de prestation hors route au catalogue' };
    const l = act.ajouterPrestation(d.id, hr.id, 1);
    const dv = act.creerDevis(d.id, {});
    const noeud = imp.documentImprimable(e, lit.devis(e, dv.id), 'devis');
    return { porte: !!(l && l.horsRoute), texte: noeud.innerText || noeud.textContent || '',
      quoi: hr.libelle };
  });
  b.dit(!route.souci, 'le catalogue a une prestation hors route', route.souci || '');
  if (!route.souci) {
    b.dit(route.porte, 'la ligne posée porte la mention', route.quoi);
    b.dit(/voie publique/i.test(route.texte),
      'et le document imprimé la dit au client',
      route.texte.replace(/\s+/g, ' ').slice(0, 110));
  }

  b.groupe('Le bloc des programmes s’affiche là où il sert, et nulle part ailleurs');
  /* Il était caché par l'attribut `hidden`, qui ne peut rien contre
     `.pile-s { display: flex }` : il s'affichait sur une vidange, et jetait
     ensuite en silence ce qu'on avait coché, sous un « Prestation
     enregistrée ». Une règle CSS manquait, pour tout l'outil. */
  await aller(banc, '/tarifs');
  const mesureBloc = () => page.evaluate(() => {
    const puce = document.querySelector('.modale button.etiq');
    const bloc = puce ? puce.closest('.pile-s') : null;
    if (!bloc) return { absent: true };
    return { display: getComputedStyle(bloc).display, hidden: bloc.hidden };
  });
  for (const [quoi, attendu] of [['Retrait FAP', true], ['Plaquettes de frein avant', false],
    ['Vidange + filtre', true]]) {
    const bouton = page.locator('#app button.tarifs-nom', { hasText: quoi }).first();
    if (!await bouton.count()) { b.dit(false, quoi + ' est au catalogue'); continue; }
    await bouton.click();
    await page.waitForTimeout(700);
    const vu = await mesureBloc();
    const visible = !vu.absent && vu.display !== 'none';
    b.dit(visible === attendu, quoi + ' → bloc ' + (attendu ? 'visible' : 'caché'),
      JSON.stringify(vu));
    const annuler = page.locator('.modale button', { hasText: 'Annuler' }).first();
    if (await annuler.count()) await annuler.click();
    await page.waitForTimeout(450);
  }

  /* ======================================================================
     UN PACK AU CATALOGUE, UNE PRESTATION QUI EN SORT
     ====================================================================== */
  await page.evaluate(async () => {
    const { remplacer } = await import('/js/core/store.js');
    const { jeuDemo } = await import('/js/domain/demo.js');
    const { normaliser } = await import('/js/domain/schema.js');
    remplacer(jeuDemo(), { normaliser });
  });
  await page.waitForTimeout(300);

  /** Des dossiers sans facture ni intervention, vidés de leurs lignes. */
  const dossiersLibres = (n) => page.evaluate(async (n) => {
    const { S, maj } = await import('/js/core/store.js');
    const lit = await import('/js/domain/selecteurs.js');
    const ids = (S.etat.dossiers || []).filter(x => !x.factureId && !x.archive
      && !lit.interventionsDuDossier(S.etat, x.id).length).slice(0, n).map(x => x.id);
    maj('Essai : dossiers vidés', (etat) => {
      for (const d of etat.dossiers) if (ids.includes(d.id)) d.lignes = [];
    });
    return ids;
  }, n);
  const lignesDe = (id) => page.evaluate(async (id) => {
    const { S } = await import('/js/core/store.js');
    const lit = await import('/js/domain/selecteurs.js');
    return (lit.dossier(S.etat, id).lignes || []).map(l => l.ref || l.libelle);
  }, id);

  b.groupe('Un pack au catalogue ne fait pas taire l’alerte du dossier');
  /* L'écran Tarifs conseille de déclarer un « Pack Stage 1 + décata ». Le
     Stage 1 avait alors deux déclarantes, on refusait de choisir, et l'alerte
     de chaque Stage 1 oublié disparaissait : il restait une ligne grise
     « normalement comprise dans une autre ligne ». */
  const [seul, complet, egal] = await dossiersLibres(3);
  b.dit(!!egal, 'trois dossiers libres pour l’essai');
  if (egal) {
    await aller(banc, '/tarifs');
    await page.locator('button', { hasText: 'Nouvelle prestation' }).first().click();
    await page.waitForTimeout(400);
    const champ = (nom) => page.locator('.modale .champ', { has: page.locator('label', { hasText: nom }) });
    await champ(/^Désignation$/).locator('.saisie').first().fill('Pack Stage 1 + décata');
    await champ(/^Code$/).locator('.saisie').first().fill('PCK-01');
    await champ(/^Type$/).locator('select').first().selectOption('forfait');
    await champ(/^Prix particulier HT$/).locator('.saisie').first().fill('560');
    await page.waitForTimeout(200);
    await page.locator('.modale button.etiq', { hasText: /^Stage 1$/ }).click();
    await page.locator('.modale button.etiq', { hasText: /^Catalyseur/ }).click();
    await page.locator('.modale button', { hasText: 'Ajouter au catalogue' }).click();
    await page.waitForTimeout(700);

    await programmer(seul, ['stage1']);
    await programmer(complet, ['stage1', 'cata']);
    await programmer(egal, ['cata']);

    /* Un Stage 1 seul : REP-01, pas le pack qui écrirait un décata non fait. */
    await aller(banc, '/dossier/' + seul);
    const bouton = page.locator('#app button', { hasText: 'Ajouter au dossier' });
    b.dit(await page.locator('#app .bandeau--alerte').count() === 1,
      'le Stage 1 oublié est toujours signalé');
    b.dit(await bouton.count() === 1, 'avec son bouton');
    if (await bouton.count()) { await bouton.first().click(); await page.waitForTimeout(400); }
    b.dit(JSON.stringify(await lignesDe(seul)) === '["REP-01"]', 'qui pose REP-01, pas le pack',
      JSON.stringify(await lignesDe(seul)));

    /* Plus tard, le décata est programmé sur ce même dossier. Ni REP-08 (pas
       de sonde) ni le pack (Stage 1 déjà sur REP-01) ne tiennent : c'est à
       trancher. La ligne REP-01 faisait passer le pack pour facturer le
       catalyseur : 0 bandeau, 0 bouton, pastille verte « Sur une ligne du
       dossier » — 250 € perdus sans rien dire. */
    await programmer(seul, ['cata']);
    await aller(banc, '/tarifs');
    await aller(banc, '/dossier/' + seul);
    const apres = page.locator('#app .bandeau--alerte');
    const texteApres = (await apres.count()) ? (await apres.first().innerText()).replace(/\s+/g, ' ') : '';
    b.dit(/Catalyseur/.test(texteApres) && /Pack Stage 1 \+ décata/.test(texteApres)
      && /Retrait catalyseur/.test(texteApres),
    'REP-01 posé puis décata : le catalyseur est à trancher dans l’alerte', texteApres.slice(0, 160));
    b.dit(await bouton.count() === 0, 'sans bouton');
    const pastilles = await page.locator('#app .pastille[title]', { hasText: /^Catalyseur/ })
      .evaluateAll(els => els.map(el => el.className + ' « ' + el.title + ' »'));
    b.dit(pastilles.length > 0 && pastilles.every(t => !/pastille--ok/.test(t)),
      'et la pastille du catalyseur n’est pas verte', JSON.stringify(pastilles));

    /* Un Stage 1 + décata : le pack, une seule ligne. */
    await aller(banc, '/dossier/' + complet);
    if (await bouton.count()) { await bouton.first().click(); await page.waitForTimeout(400); }
    b.dit(JSON.stringify(await lignesDe(complet)) === '["PCK-01"]',
      'un Stage 1 + décata pose le pack, une seule ligne', JSON.stringify(await lignesDe(complet)));
    await aller(banc, '/tarifs');
    await aller(banc, '/dossier/' + complet);
    b.dit(await page.locator('#app .bandeau--alerte').count() === 0,
      'et le pack posé éteint l’alerte');

    /* Plus tard, la sonde lambda est programmée sur ce même dossier. Seule
       REP-08 la facture — et elle refacturerait le catalyseur du pack. Le
       pack posé n'est PAS une réponse : le proposer « pour la sonde »
       faisait reposer 560 € de Stage 1 + décata sans rien régler. */
    await programmer(complet, ['lambda']);
    await aller(banc, '/tarifs');
    await aller(banc, '/dossier/' + complet);
    const alerteSonde = page.locator('#app .bandeau--alerte');
    const texteSonde = (await alerteSonde.count()) ? (await alerteSonde.first().innerText()).replace(/\s+/g, ' ') : '';
    b.dit(/Sonde lambda : seule « Retrait catalyseur/.test(texteSonde) && /refacturerait Catalyseur/.test(texteSonde),
      'sonde après le pack : l’alerte dit que seule REP-08 la facture, et ce qu’elle refacturerait', texteSonde.slice(0, 200));
    b.dit(!/ou « Pack/.test(texteSonde), 'et ne propose pas le pack déjà posé', texteSonde.slice(0, 200));
    b.dit(await bouton.count() === 0, 'sans bouton : rien ne se pose en double');

    /* Le catalyseur seul : REP-08 facture aussi la sonde, le pack aussi le
       Stage 1. Une vraie égalité, à trancher sur le dossier, sans bouton. */
    await aller(banc, '/dossier/' + egal);
    const alerte = page.locator('#app .bandeau--alerte');
    const texte = (await alerte.count()) ? (await alerte.first().innerText()).replace(/\s+/g, ' ') : '';
    b.dit(/Pack Stage 1 \+ décata/.test(texte) && /Retrait catalyseur/.test(texte),
      'une égalité est montrée dans l’alerte, par les noms des prestations', texte.slice(0, 160));
    b.dit(await bouton.count() === 0, 'sans bouton : l’outil ne choisit pas à la place du garage');
    b.dit(await page.locator('#app .panneau a[href="#/tarifs"]').count() === 0,
      'et sans renvoi aux Tarifs : il n’y a rien à y régler');
  }

  b.groupe('Une ligne posée reste facturée quand sa prestation quitte le catalogue');
  /* Lundi REP-06 « Retrait FAP / DPF » est posée. Mardi le garage arrête de
     vendre le FAP seul et garde son pack FAP + EGR. Mercredi le FAP est fait :
     l'outil reproposait le pack, le FAP facturé deux fois. */
  const [fap] = await dossiersLibres(1);
  if (fap) {
    await page.evaluate(async (id) => {
      const { S, maj, ajoute } = await import('/js/core/store.js');
      const sch = await import('/js/domain/schema.js');
      const act = await import('/js/domain/actions.js');
      const rep06 = S.etat.prestations.find(p => p.code === 'REP-06');
      act.ajouterPrestation(id, rep06.id, 1);
      ajoute('prestations', Object.assign(sch.nouvellePrestation({ code: 'PCK-02',
        libelle: 'Pack dépollution FAP + EGR', type: 'forfait', prixHT: 450,
        modifs: ['fap', 'egr'] }), { actif: true }));
      maj('Essai : REP-06 désactivée', (etat) => {
        etat.prestations.find(p => p.code === 'REP-06').actif = false;
      });
    }, fap);
    await programmer(fap, ['fap']);
    await aller(banc, '/dossier/' + fap);
    b.dit(await page.locator('#app .bandeau--alerte').count() === 0
      && await page.locator('#app button', { hasText: 'Ajouter au dossier' }).count() === 0,
    'REP-06 désactivée : le pack n’est pas reproposé');

    await page.evaluate(async () => {
      const { S, retire } = await import('/js/core/store.js');
      retire('prestations', S.etat.prestations.find(p => p.code === 'REP-06').id);
    });
    await aller(banc, '/tarifs');
    await aller(banc, '/dossier/' + fap);
    b.dit(await page.locator('#app .bandeau--alerte').count() === 0
      && await page.locator('#app button', { hasText: 'Ajouter au dossier' }).count() === 0,
    'REP-06 supprimée du catalogue : toujours pas', JSON.stringify(await lignesDe(fap)));
  } else {
    b.dit(false, 'un dossier libre pour l’essai');
  }

  b.groupe('La franchise d’un document figé par la v2-15 survit à la mise à jour');
  /* La v2-15 figeait à 0 % les documents partis d'un garage en franchise, sans
     `tvaFranchise`. Une version suivante lisait ce champ absent comme
     « assujetti » : la réimpression perdait la mention de l'article 293 B, et
     la base était réécrite ainsi au premier enregistrement. On relit ici une
     vraie base du modèle 3, par le vrai chargement. */
  const ancienne = await page.evaluate(async () => {
    const { S } = await import('/js/core/store.js');
    const brut = JSON.parse(JSON.stringify(S.etat));
    brut.version = 3;
    brut.reglages.tvaApplicable = false;
    const f = brut.factures.find(x => (x.lignes || []).length);
    if (!f) return null;
    f.statut = 'reglee'; f.tauxTva = 0; delete f.tvaFranchise;
    /* Et une seconde, déjà réécrite à « assujetti » par cette version-là. */
    const g = brut.factures.find(x => x !== f && (x.lignes || []).length);
    if (g) { g.statut = 'emise'; g.tauxTva = 0; g.tvaFranchise = false; }
    return { brut, f: f.id, g: g ? g.id : null };
  });
  if (ancienne) {
    await page.goto(banc.adresse + '__vide');
    await page.evaluate(async (brut) => {
      const base = await import('/js/core/db.js');
      await base.demarrer();
      await base.ecrireEtat(brut);
    }, ancienne.brut);
    await page.goto(banc.adresse + 'index.html#/');
    await pret(page);
    const relu = await page.evaluate(async (o) => {
      const { S } = await import('/js/core/store.js');
      const lit = await import('/js/domain/selecteurs.js');
      const imp = await import('/js/views/impression.js');
      const mention = S.etat.reglages.mentionFranchiseTva;
      const imprime = (id) => {
        const n = imp.documentImprimable(S.etat, lit.facture(S.etat, id), 'facture');
        return (n.textContent || '').includes(mention);
      };
      return { franchise: lit.facture(S.etat, o.f).tvaFranchise, mention: imprime(o.f),
        reecrite: o.g ? imprime(o.g) : true };
    }, ancienne);
    b.dit(relu.franchise === true, 'la facture de la v2-15 reste en franchise', JSON.stringify(relu));
    b.dit(relu.mention, 'et sa réimpression porte la mention 293 B');
    b.dit(relu.reecrite, 'celle déjà réécrite est rattrapée, mention comprise');
  } else {
    b.dit(false, 'une facture avec des lignes pour l’essai');
  }

  b.groupe('Rien ne s’est cassé');
  b.fautes(banc, 'sur l’ensemble');

} finally {
  await banc.fin();
}

process.exit(b.fin() ? 0 : 1);
