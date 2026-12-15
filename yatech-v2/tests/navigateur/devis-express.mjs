/* ==========================================================================
   YATECH — essai : le devis express, au téléphone
   --------------------------------------------------------------------------
   Le client appelle pour une vidange. On tape la plaque, on touche la
   prestation, et le devis doit être là : les bonnes pièces pour CE moteur,
   leurs prix, et ce qui manque au stock déjà au panier. Puis les cas où
   l'outil ne sait pas — et doit le dire au lieu d'inventer.

   Tout se passe à la taille d'un téléphone : c'est là qu'on s'en sert.
   ========================================================================== */

import { ouvrir, semer, aller, pret, bilan } from './base.mjs';

const b = bilan('Devis express');
const banc = await ouvrir({ ecran: { width: 390, height: 844 } });
const { page } = banc;

const texte = async () => (await page.locator('#app').innerText()).replace(/\s+/g, ' ');

/** Ce que l'état dit d'un devis ou d'un dossier créé par l'écran. */
const lireCree = () => page.evaluate(async () => {
  const { S } = await import('/js/core/store.js');
  const id = location.hash.split('/').pop();
  const dv = (S.etat.devis || []).find(x => x.id === id) || null;
  const d = dv ? S.etat.dossiers.find(x => x.id === dv.dossierId)
    : (S.etat.dossiers || []).find(x => x.id === id) || null;
  const v = d ? S.etat.vehicules.find(x => x.id === d.vehiculeId) : null;
  const c = d ? S.etat.clients.find(x => x.id === d.clientId) : null;
  return {
    route: location.hash,
    devis: dv ? { id: dv.id, numero: dv.numero, lignes: dv.lignes.length } : null,
    dossier: d ? {
      id: d.id, etape: d.etape, placeId: d.placeId || null,
      lignes: d.lignes.map(l => ({ ref: l.ref, libelle: l.libelle, pour: l.pour, auto: l.auto,
        commande: l.commande, type: l.type, id: l.id }))
    } : null,
    vehicule: v ? { immat: v.immat, codeMoteur: v.codeMoteur, clientId: v.clientId } : null,
    client: c ? { nom: c.nom, tel: c.tel, type: c.type } : null,
    nbDevis: (S.etat.devis || []).length,
    nbDossiers: (S.etat.dossiers || []).length
  };
});

const compter = () => page.evaluate(async () => {
  const { S } = await import('/js/core/store.js');
  return { devis: S.etat.devis.length, dossiers: S.etat.dossiers.length,
    vehicules: S.etat.vehicules.length, clients: S.etat.clients.length };
});

/** Tape une plaque comme un pouce : lettre par lettre. */
async function taperPlaque(immat) {
  const champ = page.locator('#app input.saisie--plaque').first();
  await champ.fill('');
  await champ.pressSequentially(immat, { delay: 15 });
  await page.waitForTimeout(450);
}

async function toucherPrestation(nom) {
  const puce = page.locator('#app .dx-catalogue button.filtre', { hasText: nom }).first();
  if (!await puce.count()) return false;
  await puce.click();
  await page.waitForTimeout(250);
  return true;
}

const debordement = () => page.evaluate(() =>
  document.documentElement.scrollWidth - document.documentElement.clientWidth);

const ttc = () => page.evaluate(() => {
  const l = document.querySelector('#app .totaux__ttc b');
  return l ? Number(l.textContent.replace(/[^\d,]/g, '').replace(',', '.')) : null;
});

try {
  await semer(banc);
  await page.goto(banc.adresse + 'index.html#/');
  await pret(page);

  /* ======================================================================
     ON LE TROUVE
     ====================================================================== */
  b.groupe('On le trouve sans chercher');
  const accueil = await texte();
  b.dit(/Devis express/.test(accueil), 'un raccourci « Devis express » sur l’accueil');
  await aller(banc, '/devis');
  b.dit(await page.locator('#app a[href="#/devis-express"]').count() > 0,
    'et un bouton dans la liste des devis');

  await aller(banc, '/devis-express');
  const vu0 = await texte();
  b.dit(/Devis express/i.test(vu0) && /Le véhicule/i.test(vu0), 'l’écran s’ouvre');
  b.dit(/d’après ce que le garage a déjà fait/.test(vu0), 'et dit d’où il tient ce qu’il sait', vu0.slice(0, 160));
  b.dit(await debordement() <= 1, 'rien ne déborde à 390 px');

  /* ======================================================================
     LA VOITURE CONNUE, LE MOTEUR CONNU : SÛR
     ====================================================================== */
  b.groupe('Une Clio K9K déjà vidangée trois fois : le devis est sûr');
  await taperPlaque('ft789ab');
  const vu1 = await texte();
  b.dit(/Clio/.test(vu1), 'la plaque retrouve la Clio');
  const code = await page.locator('#app input.saisie').evaluateAll(els =>
    els.map(x => x.value).find(v => /K9K/.test(v)) || null);
  b.dit(code === 'K9K 608', 'et son code moteur est déjà rempli', String(code));

  b.dit(await toucherPrestation('Vidange'), 'la vidange est proposée d’un doigt');
  const vu2 = await texte();
  b.dit(await page.locator('#app .bandeau--ok').count() > 0, 'le bandeau dit « sûr »', vu2.slice(0, 200));
  b.dit(/TQ-INEO-5W30/.test(vu2), 'l’huile habituelle de ce moteur est dans le devis');
  b.dit(/LS867B/.test(vu2), 'et son filtre à huile');
  b.dit(/Souvent ajouté/i.test(vu2) && /FIL-A-001|filtre à air/i.test(vu2),
    'le filtre à air est proposé à côté, pas imposé');
  const avant = await ttc();
  b.dit(avant > 30, 'un total TTC est affiché', String(avant));

  const ajouter = page.locator('#app .dx-ligne--choix button').first();
  await ajouter.click();
  await page.waitForTimeout(300);
  const apres = await ttc();
  b.dit(apres > avant, 'prendre le filtre à air fait monter le total', avant + ' → ' + apres);
  /* Le filtre à air n'a été changé que deux fois sur ce moteur : le prendre
     rend le devis « à relire », et sa pastille le dit. */
  b.dit(await page.locator('#app .bandeau--alerte').count() > 0 && await page.locator('#app .bandeau--ok').count() === 0,
    'la pièce prise à côté entre dans la confiance : le bandeau passe à « à relire »');
  b.dit(await page.locator('#app .dx-ligne--choix .pastille').count() > 0, 'et elle porte sa pastille');
  b.dit(await debordement() <= 1, 'toujours rien qui déborde, devis affiché');

  const boutonsSur = await page.locator('#app .dx-actions button').allInnerTexts();
  b.dit(boutonsSur.some(t => /Créer le devis/.test(t)) && boutonsSur.some(t => /Relire/.test(t)),
    'réglage « je valide » : créer le devis OU relire, au choix', boutonsSur.join(' | '));

  const n0 = await compter();
  await page.locator('#app .dx-actions button', { hasText: 'Créer le devis' }).first().click();
  await page.waitForTimeout(700);
  const cree = await lireCree();
  b.dit(/^#\/devis\//.test(cree.route), 'on arrive sur le devis, prêt à envoyer', cree.route);
  b.dit(!!cree.devis && cree.devis.lignes >= 4, 'le devis porte la prestation et ses pièces',
    JSON.stringify(cree.devis));
  const lignes = cree.dossier ? cree.dossier.lignes : [];
  const presta = lignes.find(l => !l.pour);
  b.dit(!!presta && lignes.filter(l => l.pour === presta.id).length >= 3,
    'chaque pièce sait pour quelle prestation elle est là');
  b.dit(lignes.every(l => l.auto), 'chaque ligne garde la confiance qu’on lui donnait');
  b.dit(cree.dossier && cree.dossier.etape === 'devis' && !cree.dossier.placeId,
    'le dossier attend le client, sans prendre de place au parc');
  const huile = lignes.find(l => l.ref === 'TQ-INEO-5W30');
  b.dit(huile && huile.commande === 'a_commander', 'l’huile, absente du stock, est au panier',
    huile ? String(huile.commande) : 'pas d’huile');
  const n1 = await compter();
  b.dit(n1.devis === n0.devis + 1 && n1.dossiers === n0.dossiers + 1,
    'un devis et un dossier de plus, pas davantage');

  await page.evaluate(async () => { const s = await import('/js/core/store.js'); s.annuler(); });
  await page.waitForTimeout(300);
  const n2 = await compter();
  b.dit(n2.devis === n0.devis && n2.dossiers === n0.dossiers, 'un seul « Annuler » défait tout');

  /* ======================================================================
     UNE VOITURE JAMAIS VUE, MAIS UN MOTEUR CONNU
     ====================================================================== */
  b.groupe('Une voiture jamais venue, avec un moteur que l’outil connaît');
  await aller(banc, '/');
  await aller(banc, '/devis-express');
  await taperPlaque('GH123JK');
  b.dit(/Jamais venue/.test(await texte()), 'l’outil dit qu’il ne connaît pas la voiture');
  await page.getByLabel('Code moteur').fill('k9k  608');
  await page.getByLabel('Marque').fill('Renault');
  await page.getByLabel('Modèle').fill('Clio IV');
  await page.waitForTimeout(300);
  await toucherPrestation('Vidange');
  const sansClient = await compter();
  await page.locator('#app .dx-actions button', { hasText: 'Créer le devis' }).first().click();
  await page.waitForTimeout(400);
  const toujours = await compter();
  b.dit(toujours.devis === sansClient.devis && toujours.vehicules === sansClient.vehicules
    && /devis-express/.test(page.url()), 'sans client, rien n’est créé : un devis doit partir chez quelqu’un');
  await page.locator('#app .segments button', { hasText: 'Nouveau client' }).click();
  await page.getByLabel('Nom du client').fill('Durand');
  await page.getByLabel('Téléphone').fill('0611223344');
  await page.waitForTimeout(350);
  b.dit(await page.locator('#app .bandeau--ok').count() > 0,
    'le code moteur suffit : la vidange est sûre sur une voiture inconnue');
  const v0 = await compter();
  await page.locator('#app .dx-actions button', { hasText: 'Créer le devis' }).first().click();
  await page.waitForTimeout(700);
  const neuf = await lireCree();
  const v1 = await compter();
  b.dit(v1.vehicules === v0.vehicules + 1 && v1.clients === v0.clients + 1,
    'le véhicule et le client sont créés dans le même geste');
  b.dit(neuf.vehicule && neuf.vehicule.codeMoteur === 'K9K 608',
    'le code moteur est retenu, proprement écrit', neuf.vehicule ? neuf.vehicule.codeMoteur : '');
  b.dit(neuf.client && neuf.client.nom === 'Durand' && /0611223344|06 11 22 33 44/.test(neuf.client.tel),
    'le client est bien Durand, avec son téléphone', JSON.stringify(neuf.client));

  /* ======================================================================
     QUAND L'OUTIL NE SAIT PAS
     ====================================================================== */
  b.groupe('Quand l’outil ne sait pas, il le dit');
  await aller(banc, '/devis-express');
  await taperPlaque('AB123CD');
  await toucherPrestation('Vidange');
  const vu3 = await texte();
  b.dit(await page.locator('#app .bandeau--danger').count() > 0, 'la Golf : « à compléter »', vu3.slice(0, 200));
  b.dit(/référence à trouver/.test(vu3), 'les pièces sont nommées, la référence est demandée');
  const boutonsGolf = await page.locator('#app .dx-actions button').allInnerTexts();
  b.dit(!boutonsGolf.some(t => /Créer le devis/.test(t)),
    'pas de devis possible avec des lignes à zéro', boutonsGolf.join(' | '));
  b.dit(boutonsGolf.some(t => /compléter/.test(t)), 'on ouvre le dossier pour compléter');

  await aller(banc, '/');
  await aller(banc, '/devis-express');
  await taperPlaque('EJ456QT');
  await toucherPrestation('Vidange');
  b.dit(await page.locator('#app .bandeau--alerte').count() > 0, 'la 308 vue deux fois : « à relire »');
  const d0 = await compter();
  await page.locator('#app .dx-actions button', { hasText: 'Relire' }).first().click();
  await page.waitForTimeout(700);
  const relu = await lireCree();
  const d1 = await compter();
  b.dit(/^#\/dossier\//.test(relu.route) && d1.devis === d0.devis,
    'relire ouvre le dossier, sans créer de devis', relu.route);
  await page.waitForTimeout(300);
  const aRelire = await page.locator('#app .ligne__auto').count();
  b.dit(aRelire > 0, 'dans le dossier, les lignes à relire portent leur pastille', String(aRelire));
  const qteRelue = page.locator('#app .ligne:has(.ligne__auto) input[aria-label="Quantité"]').first();
  await qteRelue.fill('5');
  await page.waitForTimeout(250);
  b.dit(await page.locator('#app .ligne__auto').count() === aRelire - 1,
    'toucher la ligne la tient pour relue : sa pastille s’en va');
  if (aRelire > 1) {
    await page.locator('#app button.ligne__auto').first().click();
    await page.waitForTimeout(400);
    const restantes = await page.evaluate(async (id) => {
      const { S } = await import('/js/core/store.js');
      return S.etat.dossiers.find(x => x.id === id).lignes.filter(l => l.auto && l.auto !== 'sur').length;
    }, relu.dossier.id);
    b.dit(restantes === aRelire - 2, 'une ligne juste se marque relue d’un toucher sur sa pastille, et c’est enregistré',
      String(restantes));
  }
  const tete = await texte();
  b.dit(/demande de prix/i.test(tete) && /demandé aujourd’hui/.test(tete),
    'le dossier dit que c’est une demande de prix, pas une voiture au garage');

  /* ======================================================================
     LA FICHE DOSSIER, MÊME SANS PASSER PAR LE DEVIS EXPRESS
     ====================================================================== */
  b.groupe('Une vidange tapée dans un dossier ordinaire : l’outil propose ses pièces');
  const idNu = await page.evaluate(async () => {
    const { S, maj } = await import('/js/core/store.js');
    const sch = await import('/js/domain/schema.js');
    const v = S.etat.vehicules.find(x => x.immat.replace(/\W/g, '') === 'FT789AB');
    const p = S.etat.prestations.find(x => /^Vidange/.test(x.libelle));
    return maj('Essai : dossier nu', (etat) => {
      const d = sch.nouveauDossier({ clientId: v.clientId, vehiculeId: v.id, etape: 'atelier',
        titre: 'Vidange', lignes: [sch.nouvelleLigne({ type: p.type, ref: p.code, libelle: p.libelle,
          qte: 1, prixHT: p.prixHT, prestationId: p.id })] });
      etat.dossiers.push(d);
      return d.id;
    });
  });
  await aller(banc, '/dossier/' + idNu);
  const vu5 = await texte();
  b.dit(/Pièces habituelles/i.test(vu5), 'le panneau « Pièces habituelles » apparaît', vu5.slice(0, 120));
  b.dit(/LS867B/.test(vu5), 'avec le filtre de ce moteur');
  await page.locator('#app .dossier-habituelles input[type="checkbox"]').first().check();
  const bouton = page.locator('#app .dossier-habituelles button', { hasText: 'Ajouter' }).first();
  b.dit(/3 pièces/.test(await bouton.innerText()), 'cocher le filtre à air passe le bouton à 3 pièces',
    await bouton.innerText());
  await bouton.click();
  await page.waitForTimeout(500);
  const lignesNu = await page.evaluate(async (id) => {
    const { S } = await import('/js/core/store.js');
    return S.etat.dossiers.find(x => x.id === id).lignes.map(l => l.ref);
  }, idNu);
  b.dit(lignesNu.length === 4 && lignesNu.includes('LS867B'), 'les trois pièces sont dans le dossier',
    lignesNu.join(', '));
  /* La désignation vit dans un champ : on lit les valeurs, pas le texte. */
  const designations = await page.locator('#app .ligne__design input.saisie').evaluateAll(els => els.map(x => x.value));
  b.dit(designations.some(v => /Purflux/.test(v)), 'et dans le tableau, sans changer d’onglet',
    designations.join(' | '));
  b.dit(await page.locator('#app .dossier-habituelles').count() === 0, 'le panneau se retire');
  b.dit(await debordement() <= 1, 'le dossier tient à 390 px');

  /* ======================================================================
     LUI LAISSER LA MAIN
     ====================================================================== */
  b.groupe('Lui laisser la main, réglage par réglage');
  await aller(banc, '/reglages/devisauto');
  const vu4 = await texte();
  b.dit(/Devis automatiques/i.test(vu4) && /Ce que l’outil sait déjà/i.test(vu4), 'la section des réglages existe');
  b.dit(/K9K 608/.test(vu4) && /Sûre/.test(vu4), 'elle montre la recette sûre sur K9K 608');
  b.dit(/\b6\b.*dossiers lus/i.test(vu4) && /\b3\b.*moteurs/i.test(vu4), 'et ses chiffres : 6 dossiers lus, 3 moteurs',
    (vu4.match(/\d+ ?dossiers lus.{0,60}/i) || [''])[0]);
  b.dit(/Encore/.test(vu4), 'et ce qu’il manque aux autres pour le devenir');
  await page.locator('#app .segments button', { hasText: 'Seul quand c’est sûr' }).click();
  await page.waitForTimeout(400);
  const niveau = await page.evaluate(async () => {
    const { S } = await import('/js/core/store.js');
    return S.etat.reglages.devisAuto.niveau;
  });
  b.dit(niveau === 'seul_si_sur', 'le réglage est enregistré', niveau);
  b.dit(await debordement() <= 1, 'la section tient à 390 px');

  await aller(banc, '/devis-express');
  await taperPlaque('FT789AB');
  await toucherPrestation('Vidange');
  const boutonsSeul = await page.locator('#app .dx-actions button').allInnerTexts();
  b.dit(boutonsSeul.length === 1 && /Créer le devis/.test(boutonsSeul[0]),
    'quand c’est sûr, un seul geste : créer le devis', boutonsSeul.join(' | '));

  /* ======================================================================
     LE CODE MOTEUR SUR LA FICHE
     ====================================================================== */
  b.groupe('Le code moteur se voit sur la fiche du véhicule');
  const idClio = await page.evaluate(async () => {
    const { S } = await import('/js/core/store.js');
    return S.etat.vehicules.find(v => v.immat.replace(/\W/g, '') === 'FT789AB').id;
  });
  await aller(banc, '/vehicule/' + idClio);
  b.dit(/Code moteur K9K 608/i.test(await texte()), 'la carte d’identité le montre');

  b.groupe('Rien ne s’est cassé');
  b.fautes(banc, 'sur l’ensemble');

} finally {
  await banc.fin();
}

process.exit(b.fin() ? 0 : 1);
