/* ==========================================================================
   YATECH — essai : l'outil dans la main, debout dans l'atelier
   --------------------------------------------------------------------------
   « J'utiliserai beaucoup sur téléphone, faut y penser. » Cet essai est la
   version mesurable de cette phrase. Trois choses, les seules qui rendent un
   outil inutilisable sur un téléphone :

   - il faut faire glisser l'écran de côté pour lire ;
   - les cibles sont trop petites ou trop serrées pour un doigt ganté ;
   - l'information qui presse n'est pas la première chose qu'on voit.

   On mesure sur un écran de 390 × 844 (un iPhone courant) et en pointeur
   grossier, pour que les règles @media (pointer: coarse) s'appliquent
   vraiment — sur une souris, elles ne s'appliquent pas et l'essai mentirait.
   ========================================================================== */

import { ouvrir, semer, aller, pret, bilan, etat } from './base.mjs';

const b = bilan('Téléphone');

/* Trois planchers, parce que l'outil a trois sortes de cibles — et c'est un
   choix, pas un oubli :
   - pleine taille : on la vise au doigt dans l'urgence, 44 px (plancher
     d'Apple, celui qu'il faut avec des gants) ;
   - puce de filtre : 40 px, mais large de cent pixels et touchée sans hâte ;
   - petite (.bt--s) : elle vit dans une ligne de liste haute de 56 px, c'est
     la ligne qui rattrape le geste — la gonfler ferait tenir deux fois moins
     de dossiers à l'écran.

   Et une mesure qui vaut plus que les trois : l'ÉCART entre deux cibles
   voisines. Avec des gants, ce n'est pas la hauteur qui fait rater, c'est le
   voisin qu'on attrape à la place. */
const CIBLE_PLEINE = 44;
const CIBLE_FILTRE = 40;
const CIBLE_PETITE = 38;
const ECART_MINI = 6;

const banc = await ouvrir({ ecran: { width: 390, height: 844 } });
/* Le pointeur grossier ne s'obtient pas en rétrécissant la fenêtre : il faut
   le dire au navigateur, sinon les règles tactiles restent endormies. */
await banc.contexte.close();
const tactile = await banc.nav.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 1,
  hasTouch: true,
  isMobile: true,
  locale: 'fr-FR',
  timezoneId: 'Europe/Paris'
});
await tactile.route('**/*', (route) => {
  const url = route.request().url();
  if (url.startsWith(banc.adresse) || url.startsWith('data:') || url.startsWith('blob:')) {
    return route.continue();
  }
  return route.fulfill({ status: 200, contentType: 'text/plain', body: '' });
});
const page = await tactile.newPage();
const fautes = [];
page.on('pageerror', (e) => fautes.push(String(e && e.message ? e.message : e)));
const sousLaMain = { page, adresse: banc.adresse, fautes: () => fautes.slice(), oublierFautes: () => { fautes.length = 0; } };

try {
  await semer(sousLaMain);
  await page.goto(banc.adresse + 'index.html#/');
  await pret(page);

  const ECRANS = ['/', '/atelier', '/planning', '/parc', '/clients', '/stock',
    '/electronique', '/tarifs', '/reglages', '/reglages/confreres'];

  b.groupe('Rien ne déborde de la largeur du téléphone');
  for (const adresse of ECRANS) {
    await aller(sousLaMain, adresse);
    const mesure = await page.evaluate(() => {
      const doc = document.documentElement;
      /* Qui déborde ? On nomme le coupable, sinon la correction est une
         chasse au trésor. */
      let coupable = '';
      if (doc.scrollWidth > doc.clientWidth + 1) {
        for (const el of document.querySelectorAll('#app *')) {
          const r = el.getBoundingClientRect();
          if (r.width > 0 && r.right > doc.clientWidth + 1) {
            const style = getComputedStyle(el);
            /* Un rang qui défile exprès (overflow-x: auto) n'est pas un
               débordement : c'est un choix, et il est bon. */
            if (style.overflowX === 'auto' || style.overflowX === 'scroll') continue;
            coupable = (el.tagName.toLowerCase() + '.' + (el.className || '')).slice(0, 70);
            break;
          }
        }
      }
      return { trop: doc.scrollWidth - doc.clientWidth, coupable };
    });
    b.dit(mesure.trop <= 1, adresse, mesure.trop > 1
      ? 'déborde de ' + mesure.trop + 'px — ' + (mesure.coupable || 'coupable non trouvé') : '');
  }

  b.groupe('Les cibles se touchent au doigt');
  for (const adresse of ['/', '/atelier', '/clients', '/stock', '/electronique']) {
    await aller(sousLaMain, adresse);
    const petites = await page.evaluate((planchers) => {
      const vus = [];
      for (const el of document.querySelectorAll('#app button, #app a.bt, #app .onglet, #app input[type=checkbox]')) {
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height) continue;                 // caché : hors sujet
        if (getComputedStyle(el).display === 'none') continue;

        /* Une case à cocher est souvent petite, mais son étiquette est la
           vraie cible : on mesure l'étiquette quand il y en a une. */
        let haut = r.height, large = r.width;
        if (el.tagName === 'INPUT') {
          const etiq = el.closest('label');
          if (etiq) { const re = etiq.getBoundingClientRect(); haut = re.height; large = re.width; }
        }
        /* Et un bouton posé dans une ligne de liste haute : c'est la ligne
           qu'on touche, pas le bouton. */
        const ligne = el.closest('.liste__ligne, tr');
        const rattrape = ligne ? ligne.getBoundingClientRect().height : 0;

        /* Le X qui vide un champ de recherche vit DANS le champ : rien ne lui
           dispute le doigt, et le grossir déborderait du champ. */
        if (el.classList.contains('recherche__vider')) continue;

        const plancher = el.classList.contains('filtre') || el.classList.contains('etiq')
          ? planchers.filtre
          : (el.classList.contains('bt--s') || el.tagName === 'INPUT'
            ? planchers.petite : planchers.pleine);
        if (Math.max(haut, rattrape) < plancher - 0.5 || large < 24) {
          vus.push((el.innerText || el.getAttribute('aria-label') || el.className).trim().slice(0, 28)
            + ' (' + Math.round(large) + '×' + Math.round(haut) + ', plancher ' + plancher + ')');
        }
      }
      return vus;
    }, { pleine: CIBLE_PLEINE, filtre: CIBLE_FILTRE, petite: CIBLE_PETITE });
    b.dit(petites.length === 0, 'toutes les cibles atteignent leur plancher sur ' + adresse,
      petites.slice(0, 4).join(', '));
  }

  b.groupe('Deux cibles voisines ne se touchent pas');
  for (const adresse of ['/', '/atelier', '/stock', '/electronique']) {
    await aller(sousLaMain, adresse);
    const colles = await page.evaluate((mini) => {
      const cibles = Array.from(document.querySelectorAll('#app button, #app a.bt'))
        .map((el, i) => ({
          r: el.getBoundingClientRect(),
          nom: (el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 20),
          segments: el.closest('.segments') || null,
          rangee: el.closest('.liste__ligne, tr') || null
        }))
        .filter((c) => c.r.width > 0 && c.r.height > 0);
      const trop = [];
      for (let i = 0; i < cibles.length; i++) {
        for (let j = i + 1; j < cibles.length; j++) {
          const a = cibles[i].r, z = cibles[j].r;
          /* On ne compare que des cibles posées côte à côte, c'est-à-dire qui
             se croisent sur l'autre axe : deux boutons à deux endroits
             différents de la page ne se disputent aucun doigt. */
          const memeRang = a.top < z.bottom && z.top < a.bottom;
          const memeColonne = a.left < z.right && z.left < a.right;
          /* Deux segments d'un même interrupteur se touchent par
             construction : c'est un seul contrôle, pas deux cibles. */
          if (cibles[i].segments && cibles[i].segments === cibles[j].segments) continue;
          /* Deux boutons de DEUX lignes différentes d'une liste : leur écart
             est celui des lignes, et la hauteur de ligne est déjà vérifiée
             plus haut. Les resserrer encore voudrait dire des lignes plus
             hautes, donc deux fois moins de dossiers à l'écran — ce n'est pas
             le bon compromis. Ce qui compte ici, c'est l'écart entre deux
             actions de la MÊME ligne : là, se tromper change ce qu'on fait,
             pas seulement sur quoi on le fait. */
          if (cibles[i].rangee !== cibles[j].rangee) continue;
          if (memeRang && !memeColonne) {
            const ecart = z.left > a.right ? z.left - a.right : a.left - z.right;
            if (ecart >= 0 && ecart < mini) trop.push(cibles[i].nom + ' / ' + cibles[j].nom + ' : ' + Math.round(ecart) + 'px');
          } else if (memeColonne && !memeRang) {
            const ecart = z.top > a.bottom ? z.top - a.bottom : a.top - z.bottom;
            if (ecart >= 0 && ecart < mini) trop.push(cibles[i].nom + ' / ' + cibles[j].nom + ' : ' + Math.round(ecart) + 'px');
          }
        }
      }
      return trop;
    }, ECART_MINI);
    b.dit(colles.length === 0, 'au moins ' + ECART_MINI + 'px entre voisines sur ' + adresse,
      colles.slice(0, 4).join(' ; '));
  }

  b.groupe('L’accueil montre d’abord ce qui presse');
  await aller(sousLaMain, '/');
  const accueil = await page.evaluate(() => {
    const app = document.getElementById('app');
    const hauteur = app.scrollHeight;
    const titres = Array.from(app.querySelectorAll('h2, h3')).map(t => t.innerText.trim());
    /* Ce qui est visible sans faire défiler : le premier écran, celui qu'on
       regarde entre deux voitures. */
    const visibles = Array.from(app.querySelectorAll('.panneau, .carte, .bande-chiffres'))
      .filter(el => el.getBoundingClientRect().top < 844)
      .map(el => (el.innerText || '').trim().slice(0, 40));
    const rail = document.querySelector('.rail');
    const railLarge = rail ? rail.getBoundingClientRect().width : 0;
    return { hauteur, titres, visibles, railLarge };
  });
  b.dit(accueil.hauteur < 2600, 'la page tient en moins de trois écrans de défilement',
    accueil.hauteur + 'px');
  b.dit(accueil.visibles.length >= 2, 'au moins deux blocs sont lisibles sans défiler',
    String(accueil.visibles.length));
  b.dit(accueil.railLarge === 0, 'le menu de gauche ne mange pas la largeur',
    accueil.railLarge + 'px pris');

  b.groupe('Le clavier ne recouvre pas le champ qu’on remplit');
  await aller(sousLaMain, '/clients');
  const champRecherche = page.locator('#app input[type=search], #app input.saisie').first();
  if (await champRecherche.count()) {
    await champRecherche.tap({ timeout: 5000 }).catch(() => champRecherche.click());
    const place = await champRecherche.evaluate((el) => {
      const r = el.getBoundingClientRect();
      /* Un clavier mobile occupe à peu près 300px en bas. Un champ posé plus
         bas que ça se remplit à l'aveugle. */
      return { haut: Math.round(r.top), bas: Math.round(r.bottom), fenetre: window.innerHeight };
    });
    b.dit(place.bas < place.fenetre - 280,
      'le champ de recherche reste au-dessus du clavier',
      place.bas + 'px sur ' + place.fenetre);
  } else {
    b.dit(false, 'un champ de recherche existe sur la liste des clients');
  }

  b.groupe('Une feuille retenue au glissement revient en place');
  /* Tirer la feuille vers le bas la ferme — sauf si l'on y a écrit : le
     geste est alors refusé. Mais la feuille restait où le doigt l'avait
     laissée, à plus d'un tiers de sa hauteur : « Annuler » et « Ouvrir le
     dossier » sous le bord de l'écran, et la croix, qui jette tout, seule à
     portée. Le vrai geste, par de vrais touchers. */
  const cdp = await tactile.newCDPSession(page);
  const vehicule = (await etat(page)).vehicules[0];
  const glisser = async () => {
    const tete = await page.locator('.modale__tete').boundingBox();
    const haut = await page.evaluate(() => document.querySelector('.modale').offsetHeight);
    const x = tete.x + tete.width / 2, y0 = tete.y + 10, y1 = y0 + haut * 0.6;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: y0 }] });
    for (let i = 1; i <= 8; i++) {
      await cdp.send('Input.dispatchTouchEvent',
        { type: 'touchMove', touchPoints: [{ x, y: y0 + (y1 - y0) * i / 8 }] });
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForTimeout(400);
  };
  const ouvrirDepuisVehicule = async () => {
    await aller(sousLaMain, '/vehicule/' + vehicule.id);
    await page.getByRole('button', { name: 'Nouveau dossier' }).first().click();
    await page.waitForSelector('.modale textarea');
    await page.waitForTimeout(400);
  };

  await ouvrirDepuisVehicule();
  await page.locator('.modale textarea').first().fill('Ça broute à froid, voyant orange');
  await glisser();
  const feuille = await page.evaluate(() => {
    const m = document.querySelector('.modale');
    if (!m) return null;
    const pied = m.querySelector('.modale__pied').getBoundingClientRect();
    return { transform: m.style.transform, piedBas: Math.round(pied.bottom), ecran: innerHeight };
  });
  b.dit(!!feuille, 'quelque chose de tapé : le glissement ne ferme pas');
  b.dit(feuille && feuille.transform === '', 'la feuille revient en place',
    feuille ? feuille.transform : '');
  b.dit(feuille && feuille.piedBas <= feuille.ecran, 'les boutons du pied restent dans l’écran',
    feuille ? 'pied jusqu’à ' + feuille.piedBas + 'px sur ' + feuille.ecran : '');
  /* Un clic du DOM, pas du doigt : si la feuille est restée décalée, le
     bouton est hors de l'écran, et l'essai suivant doit pouvoir partir. */
  if (feuille) {
    await page.locator('.modale button', { hasText: 'Annuler' }).last().evaluate((bt) => bt.click());
    await page.waitForTimeout(400);
  }

  /* Rien de tapé : le glissement ferme, comme avant. */
  await ouvrirDepuisVehicule();
  await glisser();
  b.dit(await page.locator('.modale').count() === 0, 'rien de tapé : le glissement ferme');

  /* Les planchers ci-dessus sont des MINIMUMS : une règle tactile qui
     ramenait tout bouton à 44 px rapetissait les formats faits pour le gant
     (« pouce », 52) et le pied des fenêtres sur téléphone (46), sans
     qu'aucun plancher ne le voie. */
  b.groupe('Les grandes cibles ne rapetissent pas au doigt');
  const piece = ((await etat(page)).pieces || []).find(x => !x.photo && !x.archive);
  if (piece) {
    await aller(sousLaMain, '/stock/' + piece.id);
    const pouce = await page.evaluate(() => {
      const bt = Array.from(document.querySelectorAll('#app button.bt--pouce'))
        .find(x => /photo/i.test(x.textContent));
      return bt ? Math.round(bt.getBoundingClientRect().height) : 0;
    });
    b.dit(pouce >= 52, '« Prendre une photo » garde son format pouce', pouce + 'px');
  } else {
    b.dit(false, 'une pièce sans photo existe dans le jeu de démonstration');
  }
  await aller(sousLaMain, '/stock');
  await page.locator('#app button', { hasText: 'Nouvelle pièce' }).first().click();
  await page.waitForTimeout(400);
  const piedModale = await page.evaluate(() =>
    Array.from(document.querySelectorAll('.modale__pied .bt'))
      .map(x => Math.round(x.getBoundingClientRect().height)));
  b.dit(piedModale.length > 0 && piedModale.every(x => x >= 46),
    'les boutons du pied de fenêtre gardent leurs 46 px', piedModale.join(', ') + 'px');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);

  b.groupe('Rien ne s’est cassé en chemin');
  b.dit(fautes.length === 0, 'aucune erreur sur les dix écrans au téléphone',
    fautes.slice(0, 3).join(' | '));

} finally {
  await tactile.close().catch(() => {});
  await banc.nav.close().catch(() => {});
  await banc.serveur.fermer().catch(() => {});
}

process.exit(b.fin() ? 0 : 1);
