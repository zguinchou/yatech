/* ==========================================================================
   YATECH — essai : ce qui ne doit JAMAIS se perdre
   --------------------------------------------------------------------------
   Les quatre façons dont cet outil a perdu du travail, chacune tenue fermée
   par une vérification. Ce sont les plus difficiles à essayer — il faut
   simuler une base qui se ferme, un onglet qu'on balaie, un deuxième onglet
   qui écrit — et ce sont donc exactement celles qui se réinstalleraient sans
   un essai pour les retenir.
   ========================================================================== */

import { ouvrir, semer, aller, pret, bilan, etat } from './base.mjs';

const b = bilan('Données');
const banc = await ouvrir();
const { page } = banc;

try {
  await semer(banc);
  await page.goto(banc.adresse + 'index.html#/');
  await pret(page);

  /* --- 1. deux tiroirs, c'est le plus frais qui gagne ------------------- */
  b.groupe('La copie la plus fraîche gagne, pas la plus facile à lire');
  /* Le scénario vécu : la base du navigateur se ferme à 14 h, tout
     l'après-midi part dans localStorage, et le lendemain la relecture
     préférait la base — le document de 14 h. */
  const fraicheur = await page.evaluate(async () => {
    const base = await import('/js/core/db.js');
    await base.demarrer();

    /* Le matin, dans la base. */
    await base.ecrireEtat({ version: 3, marque: 'le matin', reglages: {} });
    const dateDuMatin = Number(localStorage.getItem('yatech.etat.quand')) || 0;

    /* L'après-midi, dans le tiroir de secours, une heure plus tard. */
    localStorage.setItem('yatech.etat',
      JSON.stringify({ version: 3, marque: 'l’après-midi', reglages: {} }));
    localStorage.setItem('yatech.etat.quand', String(Date.now() + 3600000));

    const relu = await base.lireEtat();

    /* Et l'inverse : un secours PLUS VIEUX ne doit pas gagner. */
    localStorage.setItem('yatech.etat.quand', String(Date.now() - 7200000));
    const reluInverse = await base.lireEtat();

    localStorage.removeItem('yatech.etat');
    localStorage.removeItem('yatech.etat.quand');
    return { dateDuMatin, gagnant: relu && relu.marque, inverse: reluInverse && reluInverse.marque };
  });

  b.dit(fraicheur.gagnant === 'l’après-midi',
    'le tiroir de secours plus frais est relu, pas la base périmée',
    'relu : ' + fraicheur.gagnant);
  b.dit(fraicheur.inverse === 'le matin',
    'et un secours plus vieux ne vole pas la place de la base',
    'relu : ' + fraicheur.inverse);

  /* --- 2. le champ sous le curseur part avec l'enregistrement ----------- */
  b.groupe('Ce qui est sous le curseur est enregistré aussi');
  /* Un champ ne remonte sa valeur qu'en perdant le focus. Balayer l'appli hors
     de l'écran enregistrait donc une version sans le texte qu'on venait
     d'écrire. */
  await page.evaluate(async () => {
    const { S, maj, ecrireMaintenant } = await import('/js/core/store.js');
    maj('Essai : un garage propre', (e) => { e.reglages.nomOutil = 'Avant'; });
    await ecrireMaintenant();
  });

  /* Un champ branché comme le sont ceux de l'outil : il écrit au « change ». */
  await page.evaluate(() => {
    const champ = document.createElement('input');
    champ.id = 'essai-champ';
    champ.addEventListener('change', async () => {
      const { maj } = await import('/js/core/store.js');
      maj(null, (e) => { e.reglages.nomOutil = champ.value; });
    });
    document.getElementById('app').appendChild(champ);
    champ.focus();
  });
  await page.locator('#essai-champ').fill('Tapé mais pas encore validé');

  const avantBalayage = await page.evaluate(async () => {
    const { S } = await import('/js/core/store.js');
    return S.etat.reglages.nomOutil;
  });
  b.dit(avantBalayage === 'Avant',
    'avant de quitter le champ, l’état ne contient pas encore la frappe',
    String(avantBalayage));

  /* On balaie l'appli hors de l'écran : c'est « pagehide ». */
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await page.waitForTimeout(400);
  const apresBalayage = await page.evaluate(async () => {
    const base = await import('/js/core/db.js');
    const doc = await base.lireEtat();
    return doc && doc.reglages ? doc.reglages.nomOutil : null;
  });
  b.dit(apresBalayage === 'Tapé mais pas encore validé',
    'après le balayage, la frappe est bien sur le disque',
    'enregistré : ' + apresBalayage);

  /* --- 3. « Annuler » dit la vérité, et rien n'est irrécupérable ------ */
  b.groupe('« Annuler » dit ce qu’il annule, et on peut revenir');
  /* AVANT : une saisie libre n’était pas photographiée. La pile gardait
     l’instantané d’avant le dernier geste NOMMÉ, le menu promettait
     « Annuler : Dossier déplacé » — et le constat tapé après partait avec,
     sans qu’aucun chemin ne permette de le récupérer.

     APRÈS : une rafale de frappe est photographiée elle aussi. Annuler
     recule d’un cran — la frappe — et le menu le dit. Refaire la rend. */
  const annulation = await page.evaluate(async () => {
    const { S, maj, annuler, refaire, dernierGeste } = await import('/js/core/store.js');

    maj('Dossier déplacé', (e) => { e.reglages.essaiEtape = 'reparation'; });
    await new Promise(r => setTimeout(r, 2100));   // une pause, comme on en fait
    maj(null, (e) => { e.reglages.essaiConstat = 'Turbo HS, trois photos jointes'; });

    const nomme = dernierGeste();
    const premier = annuler();
    const apresUn = {
      constat: S.etat.reglages.essaiConstat,
      etape: S.etat.reglages.essaiEtape
    };
    refaire();
    const rendu = S.etat.reglages.essaiConstat;
    annuler();                       // on défait la frappe à nouveau
    const second = annuler();        // et là, le déplacement
    return {
      nomme, premier, apresUn, rendu, second,
      etapeFinale: S.etat.reglages.essaiEtape
    };
  });

  b.dit(annulation.nomme === 'Saisie',
    'le menu annonce la frappe, pas le geste nommé d’avant',
    'il annonce : ' + annulation.nomme);
  b.dit(annulation.apresUn.etape === 'reparation',
    'une annulation défait la frappe et laisse le déplacement en place',
    'étape : ' + annulation.apresUn.etape);
  b.dit(annulation.rendu === 'Turbo HS, trois photos jointes',
    'et « Refaire » rend le texte : plus rien n’est irrécupérable',
    'rendu : ' + JSON.stringify(annulation.rendu));
  b.dit(annulation.second === 'Dossier déplacé',
    'un cran de plus en arrière, et c’est le déplacement qui se défait',
    'annulé : ' + annulation.second);
  b.dit(annulation.etapeFinale !== 'reparation',
    'le déplacement est bien revenu en arrière',
    'étape : ' + annulation.etapeFinale);

  /* --- 4. l'autre onglet ne vole pas la phrase en cours ---------------- */
  b.groupe('Un autre onglet ne vole pas la phrase en cours');
  await aller(banc, '/');
  const autre = await banc.contexte.newPage();
  await autre.goto(banc.adresse + 'index.html#/');
  await pret(autre);

  /* On tape dans le premier onglet, curseur dedans. */
  await page.evaluate(() => {
    const champ = document.createElement('textarea');
    champ.id = 'essai-constat';
    document.getElementById('app').appendChild(champ);
    champ.focus();
    champ.value = 'Trois lignes de constat en cours d’écriture';
  });

  /* Le second onglet enregistre : le premier reçoit l'annonce par le canal. */
  await autre.evaluate(async () => {
    const { maj, ecrireMaintenant } = await import('/js/core/store.js');
    maj('Créneau posé depuis l’autre onglet', (e) => { e.reglages.essaiAilleurs = 'oui'; });
    await ecrireMaintenant();
  });
  await page.waitForTimeout(900);

  const survit = await page.evaluate(() => {
    const champ = document.getElementById('essai-constat');
    return {
      present: !!champ,
      texte: champ ? champ.value : null,
      focus: document.activeElement === champ
    };
  });
  b.dit(survit.present && survit.texte === 'Trois lignes de constat en cours d’écriture',
    'le texte en cours d’écriture est toujours là',
    survit.present ? JSON.stringify(survit.texte) : 'le champ a été démonté');
  b.dit(survit.focus, 'et le clavier n’a pas été coupé');
  await autre.close();

  /* --- 5. une feuille où l'on a écrit ne se ferme pas par mégarde ------- */
  b.groupe('Une feuille où l’on a écrit ne se ferme pas par mégarde');
  /* Sur un téléphone tenu d'une main, un pouce qui effleure le bord pendant
     qu'on fait défiler la feuille tombe sur le voile. Avant, la feuille se
     fermait et tout ce qui avait été saisi partait, sans un mot. */
  await aller(banc, '/');
  const ouvrirFeuille = () => page.evaluate(async () => {
    const { modale } = await import('/js/core/ui.js');
    const { h } = await import('/js/core/dom.js');
    modale({
      titre: 'Essai',
      corps: h('div', h('textarea.saisie', { id: 'essai-note', rows: 3 })),
      actions: [{ texte: 'Fermer', valeur: null }]
    });
  });

  await ouvrirFeuille();
  await page.waitForTimeout(400);
  b.dit(await page.locator('.modale').count() === 1, 'la feuille est ouverte');

  /* Rien de tapé : le toucher à côté ferme, comme avant. */
  await page.locator('.masque').first().click({ position: { x: 5, y: 5 } });
  await page.waitForTimeout(400);
  b.dit(await page.locator('.modale').count() === 0,
    'rien de tapé : toucher à côté ferme, comme avant');

  /* Quelque chose de tapé : le geste est ignoré, et on dit pourquoi. */
  await ouvrirFeuille();
  await page.waitForTimeout(400);
  await page.locator('#essai-note').fill('Turbo HS, à revoir avec le client');
  await page.locator('.masque').first().click({ position: { x: 5, y: 5 } });
  await page.waitForTimeout(500);
  b.dit(await page.locator('.modale').count() === 1,
    'quelque chose de tapé : la feuille reste ouverte');
  b.dit(await page.locator('#essai-note').inputValue() === 'Turbo HS, à revoir avec le client',
    'et la saisie est intacte');
  const explique = (await page.locator('body').innerText()).replace(/\s+/g, ' ');
  b.dit(/commencé à saisir/.test(explique), 'l’outil explique quoi faire',
    explique.slice(0, 90));

  /* Échap non plus ne doit pas jeter la saisie. */
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  b.dit(await page.locator('.modale').count() === 1, 'Échap non plus ne la jette pas');

  /* Le bouton, lui, ferme : fermer sans enregistrer reste possible, mais il
     faut le vouloir. */
  await page.locator('.modale button').last().click();
  await page.waitForTimeout(400);
  b.dit(await page.locator('.modale').count() === 0,
    'le bouton ferme : il faut le vouloir, pas l’effleurer');

  /* --- 6. les champs posés après coup sont gardés aussi ------------------ */
  b.groupe('« Nouveau dossier » garde la demande tapée après le choix du client');
  /* La garde relevait une photo des champs à l'ouverture. Dans « Nouveau
     dossier », la demande du client n'apparaît qu'une fois le client choisi :
     elle n'était jamais surveillée, et ce qu'on y tapait partait sur Échap ou
     un toucher du voile, sans un mot. C'est la fenêtre la plus ouverte de la
     journée : on l'essaie par le vrai chemin, pas par une fenêtre d'essai. */
  const modales = () => page.locator('.modale').count();
  const ouvrirNouveauDossier = async () => {
    await aller(banc, '/');
    await page.locator('button:visible', { hasText: 'Nouveau dossier' }).first().click();
    await page.waitForSelector('.modale input[type=search]');
    await page.waitForTimeout(300);
  };
  const choisirDupuis = async () => {
    await page.locator('.modale input[type=search]').fill('Dupuis');
    await page.waitForTimeout(400);
    await page.locator('.modale .pile-s button.carte.rang').first().click();
    await page.waitForSelector('.modale textarea');
    await page.waitForTimeout(300);
  };
  const DEMANDE = 'ça broute à froid, voyant orange depuis mardi';
  const nbDossiers = (await etat(page)).dossiers.length;

  const ecrireLaDemande = async () => {
    await ouvrirNouveauDossier();
    await choisirDupuis();
    await page.locator('.modale textarea').first().fill(DEMANDE);
  };
  await ecrireLaDemande();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  b.dit(await modales() === 1, 'demande tapée après le client : Échap ne la jette pas');
  /* Si Échap l'a jetée, on la réécrit : le voile mérite son propre verdict. */
  if (!await modales()) await ecrireLaDemande();
  await page.locator('.masque').first().click({ position: { x: 5, y: 5 } });
  await page.waitForTimeout(400);
  b.dit(await modales() === 1, 'ni un toucher du voile');
  if (!await modales()) await ecrireLaDemande();
  b.dit(await page.locator('.modale textarea').first().inputValue() === DEMANDE,
    'et la demande est intacte');
  await page.locator('.modale button', { hasText: 'Annuler' }).last().click();
  await page.waitForTimeout(400);

  /* La recherche a servi à trouver le client, puis elle a disparu : elle ne
     retient pas la fenêtre. Le kilométrage que l'écran pose en choisissant le
     véhicule non plus — ce n'est pas une main qui l'a écrit. */
  await ouvrirNouveauDossier();
  await choisirDupuis();
  await page.locator('.modale .champ button.carte.rang').first().click();
  await page.waitForTimeout(300);
  b.dit(await page.locator('.modale input.saisie--num').evaluateAll(
    (l) => l.some((c) => c.value !== '')), 'le kilométrage du véhicule est posé par l’écran');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  b.dit(await modales() === 0, 'client trouvé par la recherche, rien tapé d’autre : Échap ferme');

  /* Tapé puis tout effacé : il n'y a plus rien à garder. */
  await ouvrirNouveauDossier();
  await choisirDupuis();
  await page.locator('.modale textarea').first().fill('x');
  await page.locator('.modale textarea').first().fill('');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  b.dit(await modales() === 0, 'tapé puis effacé : Échap ferme');

  /* Un nom tapé que personne ne porte, lui, se garde : il pré-remplit le
     nouveau client. */
  await ouvrirNouveauDossier();
  await page.locator('.modale input[type=search]').fill('Zébulon Personne');
  await page.waitForTimeout(400);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  b.dit(await modales() === 1, 'un nom tapé sans client trouvé : Échap ne le jette pas');
  await page.locator('.modale button', { hasText: 'Annuler' }).last().click();
  await page.waitForTimeout(400);
  b.dit((await etat(page)).dossiers.length === nbDossiers, 'aucun dossier créé en chemin');

  /* --- 7. une recherche n'est pas une saisie -------------------------- */
  b.groupe('Une recherche dans le stock ou le catalogue ne retient pas la fenêtre');
  /* « Stock » et « Catalogue » ne servent qu'à choisir : leur recherche
     comptait comme une saisie, et Échap était refusé dès qu'on avait tapé un
     mot — « votre saisie reste là », alors qu'il n'y avait rien à garder. */
  const devis = (await etat(page)).devis.find((d) => d.statut === 'brouillon');
  await aller(banc, '/devis/' + devis.id);
  await page.waitForTimeout(400);
  for (const [bouton, nom, geste] of [['Du stock', 'Stock', 'Échap'], ['Du catalogue', 'Catalogue', 'voile']]) {
    await page.locator('button', { hasText: bouton }).first().click();
    await page.waitForSelector('.modale input[type=search]');
    await page.waitForTimeout(300);
    await page.locator('.modale input[type=search]').fill('0986');
    await page.waitForTimeout(400);
    if (geste === 'Échap') await page.keyboard.press('Escape');
    else await page.locator('.masque').last().click({ position: { x: 5, y: 5 } });
    await page.waitForTimeout(400);
    const reste = await modales();
    b.dit(reste === 0, '« ' + nom + ' » : « 0986 » cherché, ' + (geste === 'Échap' ? 'Échap' : 'le voile') + ' ferme');
    if (reste) { await page.locator('.modale button', { hasText: 'Fermer' }).last().click(); await page.waitForTimeout(300); }
  }

  b.groupe('Rien ne s’est cassé');
  b.fautes(banc, 'sur l’ensemble');

} finally {
  await banc.fin();
}

process.exit(b.fin() ? 0 : 1);
