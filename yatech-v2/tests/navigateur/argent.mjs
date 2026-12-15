/* ==========================================================================
   YATECH — essai : l'argent, là où une erreur se voit chez le client
   --------------------------------------------------------------------------
   Deux promesses que l'outil fait, et qu'il doit tenir au centime :

   1. Le prix d'une prestation est le MÊME par quel que soit l'écran qui
      l'ajoute — le dossier, l'éditeur de lignes d'un devis, ou la grille
      envoyée à un confrère. Deux documents pour une seule voiture qui ne
      disent pas le même montant, c'est une discussion au comptoir qu'on perd
      d'avance.

   2. Un acompte DEMANDÉ n'est pas un acompte REÇU. On le rappelle, on ne le
      déduit jamais tout seul : déduire ce qui n'a pas été versé, c'est
      facturer moins que son dû.
   ========================================================================== */

import { ouvrir, semer, aller, pret, bilan } from './base.mjs';

const b = bilan('Argent');
const banc = await ouvrir();
const { page } = banc;

try {
  await semer(banc);
  await page.goto(banc.adresse + 'index.html#/');
  await pret(page);

  /* --- 1. un prix, trois chemins --------------------------------------- */
  b.groupe('Le même prix, par quel que soit l’écran');
  const prix = await page.evaluate(async () => {
    const { S, maj, ecrireMaintenant } = await import('/js/core/store.js');
    const act = await import('/js/domain/actions.js');
    const lit = await import('/js/domain/selecteurs.js');
    const { contexte, prixPrestation, totaux } = await import('/js/domain/calculs.js');
    const { preparerGrille } = await import('/js/domain/grille.js');
    const { nouvelleLigne } = await import('/js/domain/schema.js');

    const e = S.etat;
    const pro = (e.clients || []).find(c => c.type === 'pro' || c.grille === 'pro');
    if (!pro) return { souci: 'aucun confrère dans le garage de démonstration' };

    /* Une remise de fiche bien visible : 10 %, pour que l'écart saute aux yeux
       si un chemin l'oublie. */
    maj('Essai : remise confrère à 10 %', (etat) => {
      lit.client(etat, pro.id).remise = 10;
    });
    await ecrireMaintenant();

    const client = lit.client(e, pro.id);
    const ctx = contexte(e.reglages, client);
    /* N'importe quelle prestation à prix fixé : qu'il vienne du prix public
       ou d'un prix confrère négocié, la remise de la fiche s'applique par
       dessus — et elle doit s'appliquer PAREIL sur les trois chemins. C'est
       l'accord entre eux qu'on mesure, pas la règle de prix elle-même. */
    const p = (e.prestations || []).find(x => x.actif
      && (Number(x.prixPro) > 0 || Number(x.prixHT) > 0));
    if (!p) return { souci: 'aucune prestation à prix fixé dans le catalogue' };

    /* (a) le prix que la grille envoie au confrère */
    const g = preparerGrille(e, client);
    const dansLaGrille = (g.f || []).flatMap(([, l]) => l).find(l => l[0] === p.code);

    /* (b) la ligne telle que le dossier la pose */
    const d = (e.dossiers || []).find(x => x.clientId === pro.id)
      || (e.dossiers || [])[0];
    maj('Essai : client du dossier', (etat) => { lit.dossier(etat, d.id).clientId = pro.id; });
    const ligneDossier = act.ajouterPrestation(d.id, p.id, 1);

    /* (c) la ligne telle que l'éditeur de lignes la pose */
    const ligneEditeur = nouvelleLigne({
      type: p.type === 'piece' ? 'piece' : 'mo',
      ref: p.code, libelle: p.libelle, prestationId: p.id,
      qte: 1, prixHT: prixPrestation(p, ctx),
      remise: Number(ctx.remiseClient) || 0
    });

    const totalDe = (l) => totaux({ lignes: [l], remiseGlobale: 0 }, ctx).ht;

    return {
      brut: prixPrestation(p, ctx),
      grille: dansLaGrille ? dansLaGrille[2] : null,
      dossier: totalDe(ligneDossier),
      editeur: totalDe(ligneEditeur),
      remise: ctx.remiseClient,
      prestation: p.libelle
    };
  });

  b.dit(!prix.souci, 'le garage de démonstration a de quoi comparer', prix.souci || '');
  if (!prix.souci) {
    b.dit(prix.remise === 10, 'la fiche confrère porte bien 10 % de remise', String(prix.remise));
    b.dit(Math.abs(prix.grille - prix.dossier) < 0.01,
      'le prix annoncé au confrère est celui que le dossier facture',
      'grille ' + prix.grille + ' / dossier ' + prix.dossier);
    b.dit(Math.abs(prix.editeur - prix.dossier) < 0.01,
      'et l’éditeur de lignes ne dit pas autre chose que le dossier',
      'éditeur ' + prix.editeur + ' / dossier ' + prix.dossier);
    b.dit(prix.grille < prix.brut - 0.01,
      'la remise est bien retirée, pas seulement annoncée',
      'brut ' + prix.brut + ' → ' + prix.grille);
  }

  /* --- 2. l'acompte demandé -------------------------------------------- */
  b.groupe('Un acompte demandé se rappelle, il ne se déduit pas');
  const acompte = await page.evaluate(async () => {
    const { S, maj, ecrireMaintenant } = await import('/js/core/store.js');
    const act = await import('/js/domain/actions.js');
    const lit = await import('/js/domain/selecteurs.js');
    const { contexte, totaux } = await import('/js/domain/calculs.js');

    const e = S.etat;
    const d = (e.dossiers || []).find(x => (x.lignes || []).length && !x.factureId);
    if (!d) return { souci: 'aucun dossier facturable' };

    const dv = act.creerDevis(d.id, {});
    maj('Essai : devis accepté avec acompte', (etat) => {
      const x = lit.devis(etat, dv.id);
      x.statut = 'accepte'; x.repondeLe = Date.now(); x.acompte = 290;
    });
    const f = act.creerFacture(d.id);
    await ecrireMaintenant();

    const t = totaux(f, contexte(e.reglages, lit.client(e, f.clientId)));
    return {
      demande: f.acompteDemande, deduit: t.acompte,
      ttc: t.ttc, reste: t.reste, factureId: f.id
    };
  });

  b.dit(!acompte.souci, 'le garage a un dossier à facturer', acompte.souci || '');
  if (!acompte.souci) {
    b.dit(acompte.demande === 290, 'la facture se souvient des 290 € demandés au devis',
      String(acompte.demande));
    b.dit(acompte.deduit === 0, 'rien n’est déduit du total', 'déduit : ' + acompte.deduit);
    b.dit(Math.abs(acompte.reste - acompte.ttc) < 0.01,
      'le reste dû est le total entier tant que rien n’est encaissé',
      'reste ' + acompte.reste + ' sur ' + acompte.ttc);

    await aller(banc, '/facture/' + acompte.factureId);
    const vu = (await page.locator('#app').innerText()).replace(/\s+/g, ' ');
    b.dit(/Acompte de 290,00/.test(vu), 'et la fiche le rappelle en clair', vu.slice(0, 100));
    b.dit(/ne se déduit pas tout seul|le moment de le demander/.test(vu),
      'en disant ce qu’il y a à faire');
  }

  /* --- 3. l'acompte de la v1 survit à un avenant ------------------------- */
  /* Le client laisse 500 € à la signature de la v1 ; au démontage, il faut
     un avenant. La v2 repart avec un acompte à zéro, par les DEUX boutons qui
     la créent : la facture ne doit pas oublier les 500 € pour autant. */
  b.groupe('Un acompte demandé en v1 survit à l’avenant');
  const chemins = [
    { nom: '« Nouvelle version » du devis accepté', depuis: (v1) => '/devis/' + v1.id,
      bouton: () => page.locator('.bandeau button', { hasText: 'Nouvelle version' }) },
    { nom: '« Créer un devis » du dossier', depuis: (v1) => '/dossier/' + v1.dossierId + '?onglet=facturation',
      bouton: () => page.locator('button', { hasText: 'Créer un devis' }) }
  ];
  for (const chemin of chemins) {
    const v1 = await page.evaluate(async () => {
      const { S, ecrireMaintenant } = await import('/js/core/store.js');
      const act = await import('/js/domain/actions.js');
      const e = S.etat;
      const d = (e.dossiers || []).find(x => (x.lignes || []).length && !x.factureId
        && !(e.devis || []).some(v => v.dossierId === x.id));
      if (!d) return { souci: 'aucun dossier sans devis' };
      const dv = act.creerDevis(d.id, { acompte: 500 });
      act.envoyerDevis(dv.id);
      act.accepterDevis(dv.id);
      await ecrireMaintenant();
      return { id: dv.id, dossierId: d.id };
    });
    b.dit(!v1.souci, 'un dossier pour ' + chemin.nom, v1.souci || '');
    if (v1.souci) continue;

    await aller(banc, '/accueil');
    await aller(banc, chemin.depuis(v1));
    await chemin.bouton().first().click();
    await page.waitForTimeout(400);
    const v2id = decodeURIComponent(page.url().split('#/devis/')[1] || '');
    const v2 = await page.evaluate(async ([id, v1id]) => {
      const { S, ecrireMaintenant } = await import('/js/core/store.js');
      const act = await import('/js/domain/actions.js');
      const dv = S.etat.devis.find(x => x.id === id);
      if (!dv || dv.id === v1id) return { souci: 'pas de v2 ouverte' };
      act.envoyerDevis(id);
      act.accepterDevis(id);
      await ecrireMaintenant();
      return { version: dv.version, acompte: dv.acompte };
    }, [v2id, v1.id]);
    b.dit(!v2.souci && v2.version === 2, chemin.nom + ' ouvre une v2',
      v2.souci || 'version ' + v2.version);
    if (v2.souci) continue;

    await aller(banc, '/accueil');
    await aller(banc, '/devis/' + v2id);
    await page.locator('button', { hasText: 'Préparer la facture' }).first().click();
    await page.waitForTimeout(500);
    const f = await page.evaluate(async (dossierId) => {
      const { S } = await import('/js/core/store.js');
      const lit = await import('/js/domain/selecteurs.js');
      const d = lit.dossier(S.etat, dossierId);
      const fa = d && d.factureId ? lit.facture(S.etat, d.factureId) : null;
      return fa ? { demande: fa.acompteDemande, devisId: fa.devisId } : { souci: 'pas de facture' };
    }, v1.dossierId);
    b.dit(f.demande === 500, 'après ' + chemin.nom + ', la facture se souvient des 500 € de la v1',
      f.souci || 'acompte demandé : ' + f.demande);
    b.dit(f.devisId === v2id, 'et reste rattachée au dernier devis signé', String(f.devisId));
    const vu = (await page.locator('#app').innerText()).replace(/\s+/g, ' ');
    b.dit(/Acompte de 500,00/.test(vu), 'et la fiche le rappelle', vu.slice(0, 100));
  }

  /* --- 4. une facture soldée sous l'acompte ne réclame plus rien -------- */
  /* Devis avec un acompte, puis la facture finit plus bas (une pièce
     d'origine réutilisée) : payée en entier, elle est soldée. Le rappel
     restait pourtant, et invitait à réclamer la différence. */
  b.groupe('Une facture soldée sous l’acompte ne réclame plus rien');
  const sous = await page.evaluate(async () => {
    const { S, ecrireMaintenant } = await import('/js/core/store.js');
    const act = await import('/js/domain/actions.js');
    const lit = await import('/js/domain/selecteurs.js');
    const { totaux } = await import('/js/domain/calculs.js');
    const e = S.etat;
    const d = (e.dossiers || []).find(x => (x.lignes || []).length && !x.factureId
      && !(e.devis || []).some(v => v.dossierId === x.id));
    if (!d) return { souci: 'aucun dossier sans devis' };
    const ttc = totaux(d, lit.prixDe(e, d.clientId)).ttc;
    const acompte = Math.round((ttc + 120) * 100) / 100;
    const dv = act.creerDevis(d.id, { acompte });
    act.envoyerDevis(dv.id);
    act.accepterDevis(dv.id);
    const f = act.creerFacture(d.id);
    act.emettreFacture(f.id);
    await ecrireMaintenant();
    return { id: f.id, acompte, demande: lit.facture(S.etat, f.id).acompteDemande };
  });
  b.dit(!sous.souci, 'le garage a un dossier pour l’essai', sous.souci || '');
  if (!sous.souci) {
    const panneau = () => page.locator('.panneau', { hasText: 'Règlements' }).first();
    await aller(banc, '/facture/' + sous.id);
    let vu = (await panneau().innerText()).replace(/\s+/g, ' ');
    b.dit(/Acompte de/.test(vu), 'tant que rien n’est encaissé, l’acompte se rappelle', vu.slice(0, 120));

    const t = await page.evaluate(async (id) => {
      const { S, ecrireMaintenant } = await import('/js/core/store.js');
      const act = await import('/js/domain/actions.js');
      const lit = await import('/js/domain/selecteurs.js');
      const { totaux } = await import('/js/domain/calculs.js');
      const fa = lit.facture(S.etat, id);
      act.encaisser(id, totaux(fa, lit.prixDe(S.etat, fa.clientId)).ttc, 'cb', 'tout payé');
      await ecrireMaintenant();
      const ff = lit.facture(S.etat, id);
      return { statut: ff.statut, ttc: totaux(ff, lit.prixDe(S.etat, ff.clientId)).ttc };
    }, sous.id);
    b.dit(t.statut === 'reglee' && t.ttc < sous.demande,
      'la facture payée en entier est réglée, sous l’acompte demandé',
      t.statut + ' · ' + t.ttc + ' < ' + sous.demande);

    await aller(banc, '/accueil');
    await aller(banc, '/facture/' + sous.id);
    vu = (await panneau().innerText()).replace(/\s+/g, ' ');
    b.dit(/soldée/.test(vu), 'elle se dit soldée', vu.slice(0, 120));
    b.dit(!/Acompte de/.test(vu), 'et ne rappelle plus d’acompte à réclamer', vu.slice(0, 200));
  }

  b.groupe('Rien ne s’est cassé');
  b.fautes(banc, 'sur l’ensemble');

} finally {
  await banc.fin();
}

process.exit(b.fin() ? 0 : 1);
