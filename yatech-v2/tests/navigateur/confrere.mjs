/* ==========================================================================
   YATECH — essai : l'aller-retour avec un garage confrère
   --------------------------------------------------------------------------
   C'est le seul chemin de l'outil qui sort du garage et y revient. Il mérite
   d'être essayé en entier, dans l'ordre réel :

     1. le patron règle ce que le confrère a le droit de voir ;
     2. l'aperçu montre sa page — et ce qui est caché l'est vraiment ;
     3. le lien est fabriqué et emporte exactement ces réglages ;
     4. le confrère ouvre le lien sur SON téléphone, sans rien installer, et
        compose sa demande ;
     5. le garage colle le message reçu, et la demande revient remplie.

   Un essai qui s'arrêterait à l'écran des réglages ne dirait rien de ce qui
   compte : ce que le confrère reçoit pour de vrai. Et comme ce lien est la
   seule porte ouverte vers l'extérieur, on essaie aussi d'y entrer de force.
   ========================================================================== */

import { ouvrir, semer, aller, pret, bilan, etat } from './base.mjs';

const b = bilan('Confrères');
const banc = await ouvrir();
const { page } = banc;

/** Le lien tel que la section Confrères le fabrique, réglages du jour compris. */
const lienDuConfrere = () => page.evaluate(async () => {
  const { emballer, preparerGrille } = await import('/js/domain/grille.js');
  const base = await import('/js/core/db.js');
  await base.demarrer();
  const e = await base.lireEtat();
  const c = (e.clients || []).find(x => x.type === 'pro' || x.grille === 'pro');
  if (!c) return null;
  return { charge: await emballer(preparerGrille(e, c)), nom: c.nom || c.raison || '' };
});

/** Ce que le lien contient réellement, une fois dépaqueté. */
const contenuDuLien = (charge) => page.evaluate(async (c) => {
  const { deballer } = await import('/js/core/codec.js');
  return deballer(c);
}, charge);

/** Les familles que le lien porte, dans l'ordre. */
const famillesDuLien = async (charge) => {
  const p = await contenuDuLien(charge);
  return (p && Array.isArray(p.f) ? p.f : []).map(x => x[0]);
};

/** Pose un réglage de l'espace confrère et l'enregistre, sans passer par l'écran. */
const reglerPro = (champs) => page.evaluate(async (c) => {
  const { maj, ecrireMaintenant } = await import('/js/core/store.js');
  maj('Essai : réglage confrère', (etat) => {
    etat.reglages.espacePro = Object.assign({}, etat.reglages.espacePro, c);
  });
  await ecrireMaintenant();
}, champs);

try {
  await semer(banc);
  await page.goto(banc.adresse + 'index.html#/reglages/confreres');
  await pret(page);
  await page.waitForTimeout(500);

  /* --- 1. l'écran des réglages ------------------------------------------ */
  b.groupe('Le patron voit ce qu’il règle');
  const titres = await page.locator('#app .panneau__tete h2').allInnerTexts();
  b.dit(titres.some(t => /ACC(È|E)S/i.test(t)), 'la liste de leurs accès est là', titres.join(' / '));
  b.dit(titres.some(t => /CE QU(’|')ILS VOIENT/i.test(t)), 'les réglages aussi');
  b.dit(await page.locator('.apercu-pro').count() === 1, 'et l’aperçu de leur page');
  const apercu = await page.locator('.apercu-pro').innerText();
  b.dit(/Vos tarifs/i.test(apercu), 'l’aperçu montre bien la page du confrère', apercu.slice(0, 60));
  b.dit(/rendez-vous/i.test(apercu), 'avec l’onglet de prise de rendez-vous');

  /* --- 2. ce qu'on cache est caché, et ne part pas dans le lien --------- */
  b.groupe('Cacher une famille la retire aussi du lien');
  const depart = await lienDuConfrere();
  b.dit(!!depart && depart.charge.length > 50, 'un lien est fabriqué pour le confrère',
    depart ? depart.charge.length + ' caractères' : 'aucun confrère dans le garage');

  const famillesAvant = await famillesDuLien(depart.charge);
  b.dit(famillesAvant.length > 3, 'le lien porte plusieurs familles',
    famillesAvant.join(', ').slice(0, 70));

  /* Les puces RETIRENT : aucune cochée veut dire « toutes montrées », donc
     cliquer sur une famille, c'est la cacher. */
  const cachee = famillesAvant.find(f => /Climatisation|Entretien/i.test(f)) || famillesAvant[0];
  const gardee = famillesAvant.find(f => f !== cachee);
  const motifCachee = new RegExp('^' + cachee.replace(/[.*+?^()|[\]\\]/g, '\\$&') + '$', 'i');
  const puce = page.locator('#app button.etiq').filter({ hasText: motifCachee }).first();

  if (await puce.count()) {
    await puce.click();
    await page.waitForTimeout(650);
    const famillesApres = await famillesDuLien((await lienDuConfrere()).charge);
    b.dit(!famillesApres.includes(cachee), cachee + ' ne part plus dans le lien',
      famillesApres.join(', ').slice(0, 70));
    b.dit(famillesApres.includes(gardee), gardee + ' y est toujours');
    const vu = (await page.locator('.apercu-pro').innerText()).replace(/\s+/g, ' ');
    b.dit(!new RegExp('\\b' + cachee + '\\b', 'i').test(vu), 'et l’aperçu ne la montre plus');

    /* On remet tout : la suite de l'essai a besoin du catalogue entier. */
    await puce.click();
    await page.waitForTimeout(650);
    const remis = await famillesDuLien((await lienDuConfrere()).charge);
    b.dit(remis.length === famillesAvant.length, 'tout recocher rend le catalogue entier',
      remis.length + ' sur ' + famillesAvant.length);
  } else {
    b.dit(false, 'les familles sont proposées en puces', 'puce ' + cachee + ' introuvable');
  }

  /* --- 3. éteindre la prise de rendez-vous ------------------------------ */
  b.groupe('Éteindre la prise de rendez-vous ferme bien l’onglet');
  await reglerPro({ rdv: false });
  const sansRdv = await contenuDuLien((await lienDuConfrere()).charge);
  b.dit(sansRdv && (sansRdv.rd === 0 || sansRdv.rd === false),
    'le lien dit que le rendez-vous est fermé', JSON.stringify(sansRdv && sansRdv.rd));
  await reglerPro({ rdv: true });

  /* --- 4. le temps de main-d'œuvre ------------------------------------- */
  b.groupe('Masquer le temps de main-d’œuvre le masque partout');
  await reglerPro({ temps: false });
  const dedans = await contenuDuLien((await lienDuConfrere()).charge);
  /* Chaque ligne de prestation est [code, nom, prix, temps]. Un temps non nul
     qui voyage encore, c'est une promesse de discrétion non tenue : le lien
     est lisible par qui le tient, le réglage ne peut pas être un simple
     cache d'écran. */
  const tempsQuiVoyagent = (dedans && Array.isArray(dedans.f) ? dedans.f : [])
    .flatMap(([, lignes]) => (Array.isArray(lignes) ? lignes : []).map(l => l && l[3]))
    .filter(t => Number(t) > 0);
  b.dit(tempsQuiVoyagent.length === 0,
    'aucun temps ne part dans le lien quand le réglage est éteint',
    tempsQuiVoyagent.length + ' temps encore présents');
  /* Mais une prestation au temps vaut temps × taux, et le taux est sur sa
     page : la durée se déduit d'une division. Le réglage ne doit pas
     promettre plus qu'il ne tient — l'aide le dit, et compte celles-là. */
  const aideTemps = (await page.locator('#app .reglage, #app .ligne, #app div')
    .filter({ hasText: 'Afficher le temps de main-d’œuvre' }).last().innerText()).replace(/\s+/g, ' ');
  b.dit(/s’en déduit/.test(aideTemps) && /prix confrère/.test(aideTemps),
    'l’aide dit que la durée reste déductible du prix', aideTemps.slice(0, 260));
  b.dit(/\d+ prestations montrées sont dans ce cas/.test(aideTemps),
    'et combien de prestations le sont', (aideTemps.match(/\d+ prestations? montrées? \S+ dans ce cas/) || ['aucun décompte'])[0]);
  await reglerPro({ temps: true });

  /* --- 5. le délai et le mot d'accueil atteignent sa page -------------- */
  b.groupe('Le délai et le mot d’accueil arrivent chez lui');
  const MOT = 'Boîtiers acceptés déposés ou sur véhicule.';
  const DELAI = 'Environ 3 jours en ce moment';
  await reglerPro({ accueil: MOT, delai: DELAI });

  const avecMot = await lienDuConfrere();
  const paquet = await contenuDuLien(avecMot.charge);
  b.dit(String(paquet.ac || '').includes('Boîtiers acceptés'), 'le mot d’accueil est dans le lien');
  b.dit(String(paquet.de || '').includes('3 jours'), 'le délai aussi');

  /* --- 6. le confrère ouvre le lien, sans rien installer --------------- */
  b.groupe('Le confrère ouvre son lien');
  const sien = await banc.contexte.newPage();
  const fautesSien = [];
  sien.on('pageerror', (e) => fautesSien.push(String(e && e.message ? e.message : e)));
  await sien.goto(banc.adresse + 'index.html#/grille/' + avecMot.charge);
  await sien.waitForFunction(() => !document.getElementById('amorce'), null, { timeout: 15000 });
  await sien.waitForTimeout(700);

  const saPage = (await sien.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ');
  b.dit(/Vos tarifs/i.test(saPage), 'sa page s’ouvre sur ses tarifs', saPage.slice(0, 70));
  b.dit(saPage.includes('Boîtiers acceptés'), 'il lit le mot d’accueil du garage');
  b.dit(/3 jours/.test(saPage), 'et le délai annoncé');
  b.dit(!/Mon compte|Réglages|Chiffre d/i.test(saPage),
    'rien de l’intérieur du garage ne fuite sur sa page');
  b.dit(fautesSien.length === 0, 'aucune erreur sur sa page', fautesSien.slice(0, 2).join(' | '));

  /* --- 7. il compose une demande, le garage la colle ------------------- */
  b.groupe('Sa demande revient toute remplie');
  const demande = await sien.evaluate(async () => {
    const { emballerDemande, messageDemande } = await import('/js/domain/demandePro.js');
    /* La même description sert aux deux : emballerDemande la range pour le
       code, messageDemande l'écrit en clair pour l'humain qui lira le SMS. */
    const voulu = {
      confrere: 'Garage du Pont', tel: '0478000000',
      vehicule: 'Golf VII 2.0 TDI', immat: 'AB-123-CD',
      prestations: [{ code: 'REP-01', libelle: 'Reprogrammation Stage 1', prix: '290,00 €' }],
      total: '290,00 €',
      texte: 'Boîtier déposé, lecture d’origine jointe.'
    };
    const code = await emballerDemande(voulu);
    return { code, message: messageDemande(voulu, code) };
  });
  b.dit(demande.message.includes('YATECH-RDV:'), 'le message porte le code de la demande');
  b.dit(demande.message.includes('Garage du Pont'), 'et se lit en clair par un humain');
  b.dit(demande.message.includes('Reprogrammation Stage 1'), 'avec la prestation nommée');

  await aller(banc, '/planning');
  const relue = await page.evaluate(async (texte) => {
    const { deballerDemande } = await import('/js/domain/demandePro.js');
    const d = await deballerDemande(texte);
    return d ? { confrere: d.cn, vehicule: d.ve, immat: d.im, prestations: (d.p || []).length } : null;
  }, demande.message);
  b.dit(!!relue, 'le garage retrouve la demande dans le message collé');
  b.dit(relue && relue.confrere === 'Garage du Pont', 'avec le nom du confrère',
    relue ? relue.confrere : '');
  b.dit(relue && relue.immat === 'AB123CD', 'la plaque', relue ? relue.immat : '');
  b.dit(relue && relue.prestations === 1, 'et la prestation demandée');

  /* Le code noyé dans un message cité, comme une messagerie le rend. */
  const noye = await page.evaluate(async (code) => {
    const { deballerDemande } = await import('/js/domain/demandePro.js');
    const message = '> Le 12/03, Garage du Pont a écrit :\n> Demande de rendez-vous\n'
      + '> Code : ' + code + '\n> Merci d’avance.';
    const d = await deballerDemande(message);
    return !!d && d.cn === 'Garage du Pont';
  }, demande.code);
  b.dit(noye, 'un code cité dans une réponse de messagerie est retrouvé');

  /* --- 8. un message forgé ne doit pas casser le garage ---------------- */
  b.groupe('Un code forgé ne casse rien');
  const forges = await page.evaluate(async () => {
    const { deballerDemande, MARQUE } = await import('/js/domain/demandePro.js');
    const { emballer } = await import('/js/core/codec.js');
    const cas = [
      ['prestation qui n’est pas une liste', { v: 1, p: [0] }],
      ['vingt mille prestations', { v: 1, p: Array.from({ length: 20000 }, () => ['X', 'Y', 1]) }],
      ['date en l’an 33000', { v: 1, j: 1e15, p: [] }],
      ['texte d’un mégaoctet', { v: 1, t: 'a'.repeat(1048576), p: [] }],
      ['heure absurde', { v: 1, h: 999999, p: [] }],
      ['nom de confrère démesuré', { v: 1, cn: 'b'.repeat(5000), p: [] }],
      /* La plaque part dans le titre et la note du créneau : un code de mille
         trois cents caractères y posait neuf cent mille caractères. */
      ['plaque démesurée', { v: 1, im: 'AB'.repeat(450000), p: [] }]
    ];
    const vus = [];
    for (const [nom, charge] of cas) {
      let verdict = 'rejeté';
      try {
        const d = await deballerDemande(MARQUE + await emballer(charge));
        if (d) {
          /* Accepté : alors tout doit être borné, sinon c'est le planning qui
             encaissera — un créneau de huit cents jours, une note de vingt
             mille lignes recopiée à chaque photo d'annulation. */
          const p = Array.isArray(d.p) ? d.p : null;
          const lignesBonnes = p && p.every(x => Array.isArray(x));
          const dateBonne = !d.j || Math.abs(d.j - Date.now()) < 3 * 365 * 86400000;
          verdict = (p && p.length <= 20 && lignesBonnes && dateBonne
            && String(d.t || '').length <= 600
            && String(d.cn || '').length <= 80
            && String(d.im || '').length <= 12
            && Number(d.h || 0) <= 1439) ? 'borné' : 'PASSE SANS BORNE';
        }
      } catch (e) { verdict = 'LÈVE : ' + String(e.message).slice(0, 40); }
      vus.push([nom, verdict]);
    }
    return vus;
  });
  for (const [nom, verdict] of forges) {
    b.dit(verdict === 'rejeté' || verdict === 'borné', nom + ' → ' + verdict);
  }

  /* Une bombe de compression : deux kilo-octets qui en font des centaines de
     méga-octets une fois décompressés. C'est le seul endroit de l'outil où du
     gzip étranger est déplié.

     Ses cinquante-quatre mille caractères passaient autrefois sous la borne
     « SMS » du codec, qui la refusait avant même de la déplier : l'essai ne
     prouvait rien de la lecture par morceaux. Le codec borne désormais comme
     une adresse ; c'est donc bien PLAFOND_DEPLIE qui l'arrête, et on vérifie
     qu'elle est sous la borne de longueur. */
  b.groupe('Une bombe de compression ne gèle pas l’outil');
  const bombe = await page.evaluate(async () => {
    const { emballer, deballer, PLAFOND_CHARGE } = await import('/js/core/codec.js');
    /* On fabrique la bombe avec les outils de l'outil : un texte très
       répétitif se comprime au millième. */
    const charge = await emballer({ v: 1, t: 'A'.repeat(40 * 1024 * 1024), p: [] });
    const debut = performance.now();
    let verdict;
    try {
      const d = await deballer(charge);
      verdict = d === null ? 'rejeté' : 'DÉPLIÉ EN ENTIER';
    } catch (e) { verdict = 'LÈVE'; }
    return { verdict, taille: charge.length, ms: Math.round(performance.now() - debut),
      sousLaBorne: charge.length <= PLAFOND_CHARGE };
  });
  b.dit(bombe.sousLaBorne, 'la bombe passe la borne de longueur : c’est le dépliage qui l’arrête',
    bombe.taille + ' caractères');
  b.dit(bombe.verdict === 'rejeté',
    'une charge de ' + bombe.taille + ' caractères qui déplie 40 Mo est refusée',
    bombe.verdict + ' en ' + bombe.ms + ' ms');

  /* --- 9. un gros catalogue ------------------------------------------- */
  /* Une grille voyage dans une adresse. Le codec la bornait comme un SMS :
     sans compression (un vieux navigateur), deux cents prestations faisaient
     un lien intact que la page du confrère disait « coupé en chemin ». Et
     au-delà de ce qu'une adresse peut porter, le garage doit l'apprendre
     AVANT d'envoyer, pas de la bouche du confrère. */
  b.groupe('Un gros catalogue : le lien s’ouvre, ou le garage est prévenu');
  const grossir = (n) => page.evaluate(async (n) => {
    /* Le vieil iPad du garage : pas de compression. */
    delete window.CompressionStream;
    const { S, maj, ecrireMaintenant } = await import('/js/core/store.js');
    maj('Essai : gros catalogue', (etat) => {
      const modeles = etat.prestations.filter(p => p.actif && !/^G\d/.test(p.code || ''));
      const deja = etat.prestations.filter(p => /^G\d/.test(p.code || '')).length;
      for (let i = deja; i < n; i++) {
        const p = modeles[i % modeles.length];
        etat.prestations.push(Object.assign(JSON.parse(JSON.stringify(p)), {
          id: 'gros' + i, code: 'G' + i,
          libelle: p.libelle + ' — modèle ' + Math.floor(i / modeles.length)
        }));
      }
    });
    await ecrireMaintenant();
    const { lienGrille } = await import('/js/domain/grille.js');
    const c = S.etat.clients.find(x => x.type === 'pro' || x.grille === 'pro');
    const lien = await lienGrille(S.etat, c);
    return { lien, id: c.id };
  }, n);

  const moyen = await grossir(220);
  const chargeMoyenne = moyen.lien ? moyen.lien.split('#/grille/')[1] : '';
  b.dit(chargeMoyenne[0] === 'p' && chargeMoyenne.length > 16000,
    'deux cent vingt prestations sans compression font un long lien', chargeMoyenne.length + ' caractères');
  const sienGros = await banc.contexte.newPage();
  await sienGros.goto(banc.adresse + 'index.html#/grille/' + chargeMoyenne);
  await sienGros.waitForFunction(() => !document.getElementById('amorce'), null, { timeout: 15000 });
  await sienGros.waitForTimeout(700);
  const pageGros = (await sienGros.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ');
  b.dit(/Vos tarifs/i.test(pageGros) && !/ne peut pas être lu/i.test(pageGros),
    'le confrère l’ouvre', pageGros.slice(0, 70));
  await sienGros.close();

  /* Trop gros pour une adresse : ni lien, ni envoi noté, et on dit pourquoi. */
  const enorme = await grossir(2600);
  b.dit(enorme.lien === null, 'au-delà de ce qu’une adresse porte, aucun lien n’est fabriqué');

  await aller(banc, '/reglages/confreres');
  await page.waitForTimeout(600);
  const apercuGros = (await page.locator('.apercu-pro').innerText()).replace(/\s+/g, ' ');
  b.dit(/Trop de prestations/i.test(apercuGros) && !/coupé en chemin/i.test(apercuGros),
    'l’aperçu dit « trop de prestations », pas « coupé en chemin »', apercuGros.slice(0, 70));

  const envoyeAvant = (await etat(page)).clients.find(x => x.id === enorme.id).espacePro;
  await page.locator('#app .liste__ligne').first().getByRole('button', { name: 'Copier' }).click();
  await page.waitForTimeout(900);
  const dits = await page.locator('.message').allInnerTexts();
  b.dit(dits.some(t => /Trop de prestations/i.test(t)), 'copier le lien prévient le garage',
    dits.join(' | ').slice(0, 80));
  const envoyeApres = (await etat(page)).clients.find(x => x.id === enorme.id).espacePro;
  b.dit(JSON.stringify(envoyeApres || {}) === JSON.stringify(envoyeAvant || {}),
    'et ne note pas un envoi qui n’a pas eu lieu');

  await aller(banc, '/client/' + enorme.id);
  await page.waitForTimeout(500);
  const pagesAvant = banc.contexte.pages().length;
  await page.getByRole('button', { name: 'Voir ce qu’il verra' }).click();
  await page.waitForTimeout(900);
  const ditsFiche = await page.locator('.message').allInnerTexts();
  b.dit(ditsFiche.some(t => /Trop de prestations/i.test(t)),
    'sur sa fiche aussi, le garage est prévenu', ditsFiche.join(' | ').slice(0, 80));
  b.dit(banc.contexte.pages().length === pagesAvant, 'et aucune page morte ne s’ouvre');

  b.groupe('Rien ne s’est cassé au garage');
  b.fautes(banc, 'côté garage');

} finally {
  await banc.fin();
}

process.exit(b.fin() ? 0 : 1);
