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

  b.groupe('Rien ne s’est cassé');
  b.fautes(banc, 'sur l’ensemble');

} finally {
  await banc.fin();
}

process.exit(b.fin() ? 0 : 1);
