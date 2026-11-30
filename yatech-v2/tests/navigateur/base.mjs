/* ==========================================================================
   YATECH — socle des essais navigateur
   --------------------------------------------------------------------------
   Les essais unitaires (tests/verifs.mjs, tests/metier.mjs) vérifient les
   calculs. Ceux-ci vérifient l'écran : ce qui s'affiche, ce qui se clique, ce
   qui déborde. Il faut donc un vrai navigateur et un vrai serveur, parce que
   l'outil est fait de modules ES — ouvert en `file://`, il ne démarre pas.

   Trois partis pris :

   - Le serveur choisit son port tout seul (port 0). Deux essais lancés en
     même temps ne se marchent plus sur les pieds.
   - Rien ne sort vers l'extérieur. Les polices Google sont répondues vides :
     l'essai est le même hors ligne, et aucune erreur réseau ne vient polluer
     le relevé des vraies erreurs.
   - On sème les données AVANT de charger l'outil, sur une page vide servie
     par le même serveur. Semer après le démarrage laisserait l'outil peindre
     un garage neuf, puis sauter sur un garage plein.
   ========================================================================== */

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

/* Playwright n'est pas une dépendance du projet — il est posé sur la machine,
   hors du dépôt. `createRequire` le trouve là où le navigateur a été installé,
   sans chemin codé en dur et sans l'inscrire au projet. */
const exiger = createRequire(import.meta.url);
const { chromium } = exiger('playwright');

export const RACINE = resolve(fileURLToPath(new URL('.', import.meta.url)), '..', '..');

/* ==========================================================================
   LE SERVEUR
   ========================================================================== */

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8'
};

/* Une page vide, sur la même origine que l'outil : c'est de là qu'on sème la
   base avant que l'outil ne s'ouvre. */
const PAGE_VIDE = '<!doctype html><html lang="fr"><head><meta charset="utf-8">'
  + '<title>vide</title></head><body></body></html>';

export function servir(dossier = RACINE) {
  return new Promise((bon, mauvais) => {
    const serveur = createServer(async (demande, reponse) => {
      const chemin = decodeURIComponent((demande.url || '/').split('?')[0]);
      if (chemin === '/__vide') {
        reponse.writeHead(200, { 'Content-Type': TYPES['.html'] });
        reponse.end(PAGE_VIDE);
        return;
      }
      /* Pas de sortie du dossier servi : « /../../etc/passwd » n'est pas une
         adresse, c'est une tentative. */
      const vise = resolve(join(dossier, chemin === '/' ? '/index.html' : chemin));
      if (vise !== dossier && !vise.startsWith(dossier + sep)) {
        reponse.writeHead(403); reponse.end(); return;
      }
      try {
        const corps = await readFile(vise);
        reponse.writeHead(200, {
          'Content-Type': TYPES[extname(vise).toLowerCase()] || 'application/octet-stream',
          'Cache-Control': 'no-store'
        });
        reponse.end(corps);
      } catch (e) {
        reponse.writeHead(404, { 'Content-Type': TYPES['.txt'] });
        reponse.end('introuvable : ' + chemin);
      }
    });
    serveur.on('error', mauvais);
    serveur.listen(0, '127.0.0.1', () => {
      const port = serveur.address().port;
      bon({
        port,
        adresse: 'http://127.0.0.1:' + port + '/',
        fermer: () => new Promise(r => serveur.close(r))
      });
    });
  });
}

/* ==========================================================================
   LE NAVIGATEUR
   ========================================================================== */

/* Ce qu'on ne compte pas comme une faute de l'outil : le service worker qui
   n'a rien à servir, et le favicon que le navigateur réclame tout seul. */
const PARDONNABLES = [
  /favicon/i,
  /ServiceWorker|service worker/i,
  /Download the React DevTools/i
];

export async function ouvrir(options = {}) {
  /* `dossier` sert à essayer autre chose que le dépôt — le fichier unique,
     par exemple, qui vit dans un dossier temporaire. Un seul serveur dans
     tous les cas : deux serveurs et un filtre réseau qui n'en connaît qu'un,
     c'est une page blanche qu'on met dix minutes à comprendre. */
  const serveur = await servir(options.dossier || RACINE);
  const nav = await chromium.launch();
  const contexte = await nav.newContext({
    viewport: options.ecran || { width: 1366, height: 900 },
    deviceScaleFactor: 1,
    locale: 'fr-FR',
    timezoneId: 'Europe/Paris',
    permissions: options.permissions || []
  });

  /* Hermétique : tout ce qui n'est pas servi par nous est répondu vide, sans
     erreur. Une police absente ne doit pas faire échouer un essai de mise en
     page, et le relevé d'erreurs doit rester celui de l'outil. */
  await contexte.route('**/*', (route) => {
    const url = route.request().url();
    if (url.startsWith(serveur.adresse) || url.startsWith('data:') || url.startsWith('blob:')) {
      return route.continue();
    }
    const type = route.request().resourceType();
    return route.fulfill({
      status: 200,
      contentType: type === 'stylesheet' ? 'text/css' : 'text/plain',
      body: ''
    });
  });

  const page = await contexte.newPage();
  const fautes = [];
  page.on('pageerror', (e) => fautes.push('erreur : ' + String(e && e.message ? e.message : e)));
  page.on('console', (m) => {
    if (m.type() !== 'error' && m.type() !== 'warning') return;
    const texte = m.text();
    if (PARDONNABLES.some(r => r.test(texte))) return;
    if (m.type() === 'error') fautes.push('console : ' + texte);
  });

  return {
    serveur, nav, contexte, page,
    adresse: serveur.adresse,
    fautes: () => fautes.slice(),
    oublierFautes: () => { fautes.length = 0; },
    async fin() {
      await contexte.close().catch(() => {});
      await nav.close().catch(() => {});
      await serveur.fermer().catch(() => {});
    }
  };
}

/* ==========================================================================
   SEMER, OUVRIR, ATTENDRE
   ========================================================================== */

/** Écrit le jeu de démonstration dans la base, avant tout démarrage. */
export async function semer(banc, fabrique = 'jeuDemo') {
  await banc.page.goto(banc.adresse + '__vide');
  const souci = await banc.page.evaluate(async (quoi) => {
    try {
      const demo = await import('/js/domain/demo.js');
      const { normaliser } = await import('/js/domain/schema.js');
      const base = await import('/js/core/db.js');
      await base.demarrer();
      await base.ecrireEtat(normaliser(demo[quoi]()));
      return null;
    } catch (e) { return String(e && e.message ? e.message : e); }
  }, fabrique);
  if (souci) throw new Error('semence impossible : ' + souci);
  banc.oublierFautes();
}

/** Attend que l'outil soit vraiment là : l'écran d'attente est retiré. */
export async function pret(page, delai = 15000) {
  await page.waitForFunction(() => !document.getElementById('amorce'), null, { timeout: delai });
  await page.waitForTimeout(220);   // le temps que l'écran finisse de se poser
}

/** Va à une adresse interne (« /planning ») et attend la peinture. */
export async function aller(banc, route, delai = 15000) {
  const cible = banc.adresse + 'index.html#' + route;
  if (banc.page.url().split('#')[0] === banc.adresse + 'index.html') {
    await banc.page.evaluate((r) => { location.hash = r; }, route);
  } else {
    await banc.page.goto(cible);
    await pret(banc.page, delai);
  }
  await banc.page.waitForTimeout(260);
}

/** L'état tel que l'outil l'a enregistré — pour piocher de vrais identifiants. */
export function etat(page) {
  return page.evaluate(async () => {
    const base = await import('/js/core/db.js');
    await base.demarrer();
    return base.lireEtat();
  });
}

/* ==========================================================================
   LE RELEVÉ
   ========================================================================== */

export function bilan(nom) {
  let ok = 0, ko = 0;
  const ratees = [];
  return {
    groupe(titre) { console.log('\n' + titre); },
    dit(vrai, texte, detail) {
      if (vrai) { ok++; console.log('  ✓ ' + texte); }
      else { ko++; ratees.push(texte); console.log('  ✗ ' + texte + (detail ? '  → ' + detail : '')); }
      return !!vrai;
    },
    fautes(banc, ou) {
      const f = banc.fautes();
      const dit = this.dit(f.length === 0, 'aucune erreur ' + (ou ? '(' + ou + ')' : ''),
        f.slice(0, 3).join(' | '));
      banc.oublierFautes();
      return dit;
    },
    fin() {
      console.log('\n' + '─'.repeat(60));
      console.log(nom + ' : ' + ok + ' vérifications passées, ' + ko + ' en échec.');
      if (ko) { console.log('Échecs :'); ratees.forEach(r => console.log('  · ' + r)); }
      return ko === 0;
    },
    get compte() { return { ok, ko }; }
  };
}
