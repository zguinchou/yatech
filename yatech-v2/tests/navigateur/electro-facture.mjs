/* ==========================================================================
   YATECH — essai : ce qui est programmé finit sur la facture, et la TVA
                    d'une facture émise ne bouge plus
   --------------------------------------------------------------------------
   Deux promesses d'argent, les deux les plus discrètes de l'outil.

   1. Ce qu'on écrit dans le boîtier doit se retrouver sur les lignes du
      dossier. Un Stage 1, un retrait FAP et un retrait AdBlue programmés le
      même matin se facturaient « une reprogrammation » : huit cent dix euros
      au catalogue du garage, trois cent soixante-dix facturés, et rien à
      l'écran pour le dire.

   2. Un document parti chez le client est un engagement. Son taux de TVA ne
      doit plus dépendre d'un réglage qu'on changera dans six mois.
   ========================================================================== */

import { ouvrir, semer, aller, pret, bilan } from './base.mjs';

const b = bilan('Électronique & TVA');
const banc = await ouvrir();
const { page } = banc;

try {
  await semer(banc);
  await page.goto(banc.adresse + 'index.html#/');
  await pret(page);

  /* ======================================================================
     1. CE QUI A ÉTÉ PROGRAMMÉ
     ====================================================================== */
  b.groupe('Le dossier sait ce qui a été écrit dans le boîtier');

  const trouve = await page.evaluate(async () => {
    const { S } = await import('/js/core/store.js');
    const lit = await import('/js/domain/selecteurs.js');
    const calc = await import('/js/domain/calculateurs.js');
    const e = S.etat;
    const vus = [];
    for (const d of e.dossiers || []) {
      const ints = lit.interventionsDuDossier(e, d.id);
      if (!ints.length) continue;
      const ctx = lit.prixDe(e, d.clientId);
      const r = calc.programmesNonFactures(e, d, ctx);
      vus.push({
        id: d.id, numero: d.numero || d.id,
        interventions: ints.length,
        manquants: r.manquants.map(x => x.nom),
        total: r.total
      });
    }
    return vus;
  });

  b.dit(trouve.length > 0, 'des dossiers portent des interventions électroniques',
    trouve.length + ' dossiers');
  const gros = trouve.slice().sort((a, b2) => b2.total - a.total)[0];
  b.dit(!!gros && gros.total > 400,
    'le trou du jeu de démonstration est bien vu : ' + (gros ? gros.total + ' € HT' : '—'),
    gros ? gros.manquants.join(', ') : '');

  /* --- et l'écran le dit ------------------------------------------------ */
  await aller(banc, '/dossier/' + gros.id);
  const vu = (await page.locator('#app').innerText()).replace(/\s+/g, ' ');
  /* Le titre est mis en majuscules par le CSS, et innerText les restitue :
     on compare sans la casse, sinon l'essai mentirait. */
  b.dit(/électronique/i.test(vu), 'le panneau Électronique est sur la fiche du dossier',
    vu.slice(0, 80));
  b.dit(/absent des lignes/.test(vu), 'et il annonce ce qui manque', vu.slice(0, 120));
  for (const nom of gros.manquants) {
    b.dit(vu.includes(nom), 'il nomme « ' + nom + ' »');
  }
  b.dit(new RegExp(String(Math.round(gros.total))).test(vu.replace(/\s/g, '')),
    'et chiffre le manque en euros', String(gros.total));

  /* --- le geste qui rapporte ------------------------------------------- */
  b.groupe('Un bouton pose les lignes manquantes');
  const avant = await page.evaluate(async (id) => {
    const { S } = await import('/js/core/store.js');
    const lit = await import('/js/domain/selecteurs.js');
    const d = lit.dossier(S.etat, id);
    return { lignes: (d.lignes || []).length, ht: lit.totauxDossier(S.etat, d).ht };
  }, gros.id);

  await page.locator('#app button', { hasText: 'Ajouter au dossier' }).first().click();
  await page.waitForTimeout(900);

  const apres = await page.evaluate(async (id) => {
    const { S } = await import('/js/core/store.js');
    const lit = await import('/js/domain/selecteurs.js');
    const calc = await import('/js/domain/calculateurs.js');
    const d = lit.dossier(S.etat, id);
    const ctx = lit.prixDe(S.etat, d.clientId);
    return {
      lignes: (d.lignes || []).length,
      ht: lit.totauxDossier(S.etat, d).ht,
      reste: calc.programmesNonFactures(S.etat, d, ctx).manquants.length
    };
  }, gros.id);

  b.dit(apres.lignes === avant.lignes + gros.manquants.length,
    gros.manquants.length + ' lignes ont été posées',
    avant.lignes + ' → ' + apres.lignes);
  b.dit(apres.ht > avant.ht + 300,
    'le dossier vaut ' + Math.round(apres.ht - avant.ht) + ' € HT de plus',
    avant.ht + ' → ' + apres.ht);
  b.dit(apres.reste === 0, 'et plus rien n’est signalé comme non facturé',
    apres.reste + ' restants');

  /* --- on ne facture pas deux fois ------------------------------------- */
  const encore = await page.locator('#app button', { hasText: 'Ajouter au dossier' }).count();
  b.dit(encore === 0, 'le bouton disparaît : on ne facture pas deux fois');

  /* --- un échec ne se facture pas -------------------------------------- */
  b.groupe('Un programme raté ne se facture pas');
  const echec = await page.evaluate(async () => {
    const { S, maj } = await import('/js/core/store.js');
    const lit = await import('/js/domain/selecteurs.js');
    const calc = await import('/js/domain/calculateurs.js');
    const sch = await import('/js/domain/schema.js');
    const e = S.etat;
    const d = (e.dossiers || []).find(x => !lit.interventionsDuDossier(e, x.id).length);
    if (!d) return { souci: 'aucun dossier libre' };
    maj('Essai : une tentative ratée', (etat) => {
      etat.interventions.push(sch.nouvelleIntervention({
        dossierId: d.id, vehiculeId: d.vehiculeId, clientId: d.clientId,
        operation: 'ecriture', etat: 'echec', modifications: ['fap', 'egr']
      }));
    });
    const ctx = lit.prixDe(e, d.clientId);
    const avecEchec = calc.programmesNonFactures(e, lit.dossier(e, d.id), ctx).manquants.length;
    /* La même intervention, réussie cette fois. */
    maj('Essai : la tentative réussit', (etat) => {
      const i = (etat.interventions || []).filter(x => x.dossierId === d.id).pop();
      i.etat = 'ok';
    });
    const avecSucces = calc.programmesNonFactures(e, lit.dossier(e, d.id), ctx).manquants.length;
    return { avecEchec, avecSucces };
  });
  b.dit(!echec.souci, 'un dossier sans électronique a été trouvé', echec.souci || '');
  if (!echec.souci) {
    b.dit(echec.avecEchec === 0, 'une tentative en échec ne réclame rien',
      echec.avecEchec + ' réclamés');
    b.dit(echec.avecSucces === 2, 'la même, réussie, réclame ses deux programmes',
      echec.avecSucces + ' réclamés');
  }

  /* ======================================================================
     2. LA TVA FIGÉE
     ====================================================================== */
  b.groupe('Le taux de TVA d’une facture émise ne bouge plus');
  const tva = await page.evaluate(async () => {
    const { S, maj } = await import('/js/core/store.js');
    const lit = await import('/js/domain/selecteurs.js');
    const act = await import('/js/domain/actions.js');
    const { totaux } = await import('/js/domain/calculs.js');
    const e = S.etat;

    const d = (e.dossiers || []).find(x => (x.lignes || []).length && !x.factureId);
    if (!d) return { souci: 'aucun dossier facturable' };

    const f = act.creerFacture(d.id);
    const prepareeAvant = totaux(f, lit.prixDe(e, f.clientId)).ttc;
    act.emettreFacture(f.id);
    const emise = lit.facture(e, f.id);
    const figeA = emise.tauxTva;
    const emiseAvant = totaux(emise, lit.prixDe(e, emise.clientId)).ttc;

    /* Le patron décoche « TVA applicable » dans les réglages. */
    maj('Essai : plus de TVA', (etat) => { etat.reglages.tvaApplicable = false; });
    const emiseApres = totaux(lit.facture(e, f.id), lit.prixDe(e, f.clientId)).ttc;

    /* Et une facture encore PRÉPARÉE doit suivre le réglage : elle n'a rien
       promis à personne. */
    const d2 = (e.dossiers || []).find(x => (x.lignes || []).length && !x.factureId);
    const prep = d2 ? act.creerFacture(d2.id) : null;
    const prepApres = prep ? totaux(prep, lit.prixDe(e, prep.clientId)).ttc : null;
    const prepHt = prep ? totaux(prep, lit.prixDe(e, prep.clientId)).ht : null;

    maj('Essai : la TVA revient', (etat) => { etat.reglages.tvaApplicable = true; });
    return { prepareeAvant, figeA, emiseAvant, emiseApres, prepApres, prepHt };
  });

  b.dit(!tva.souci, 'une facture a pu être préparée et émise', tva.souci || '');
  if (!tva.souci) {
    b.dit(tva.figeA === 20, 'l’émission a figé le taux à 20 %', 'figé : ' + tva.figeA);
    b.dit(Math.abs(tva.emiseApres - tva.emiseAvant) < 0.01,
      'décocher « TVA applicable » ne touche plus la facture émise',
      tva.emiseAvant + ' € → ' + tva.emiseApres + ' €');
    b.dit(tva.prepApres !== null && Math.abs(tva.prepApres - tva.prepHt) < 0.01,
      'mais une facture encore préparée suit bien le réglage',
      'TTC ' + tva.prepApres + ' = HT ' + tva.prepHt);
  }

  b.groupe('Rien ne s’est cassé');
  b.fautes(banc, 'sur l’ensemble');

} finally {
  await banc.fin();
}

process.exit(b.fin() ? 0 : 1);
