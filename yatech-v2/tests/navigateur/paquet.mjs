/* ==========================================================================
   YATECH — essai : le fichier unique s'ouvre vraiment
   --------------------------------------------------------------------------
   `outils/empaqueter.mjs` replie les cinquante modules et les sept feuilles
   de style en UN fichier HTML. C'est ce fichier-là qu'on envoie en pièce
   jointe, qu'on pose sur une clé, ou qu'on publie pour montrer l'outil.

   Un paquet qui ne démarre pas est pire qu'un paquet absent : il a l'air
   d'être là. On vérifie donc qu'il s'ouvre SUR LE GARAGE — pas sur l'écran
   d'attente, pas sur l'écran de secours, pas sur une page blanche — et qu'une
   base d'avant la version 3 s'y rouvre sans réclamer de code.
   ========================================================================== */

import { mkdtempSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { ouvrir, bilan, RACINE } from './base.mjs';

const b = bilan('Fichier unique');

/* --- on empaquette dans un dossier à part -------------------------------- */
const atelier = mkdtempSync(join(tmpdir(), 'yatech-paquet-'));
const paquet = join(atelier, 'index.html');

let sortieBundler = '';
try {
  sortieBundler = execFileSync('node', [join(RACINE, 'outils/empaqueter.mjs'), paquet],
    { encoding: 'utf8', timeout: 120000 });
} catch (e) {
  console.log('  ✗ l’empaqueteur a échoué :\n' + String(e.stdout || '') + String(e.stderr || e.message));
  process.exit(1);
}

b.groupe('L’empaqueteur rend un fichier');
b.dit(existsSync(paquet), 'le fichier est écrit');
const poids = existsSync(paquet) ? statSync(paquet).size : 0;
b.dit(poids > 300000 && poids < 16 * 1024 * 1024,
  'son poids est plausible (' + Math.round(poids / 1024) + ' Ko)',
  'les artefacts publiés sont plafonnés à 16 Mo');
b.dit(/modules/.test(sortieBundler), 'il dit ce qu’il a replié',
  sortieBundler.trim().split('\n').pop());

/* --- et ce fichier s'ouvre sur le garage --------------------------------- */
/* Le socle sert le dossier du paquet, et rien d'autre : le paquet doit se
   débrouiller seul, sans un module ni une feuille de style du dépôt pour le
   rattraper. C'est tout l'intérêt de l'essai. */
const banc = await ouvrir({ dossier: atelier });
const { page } = banc;

try {
  b.groupe('Il s’ouvre sur le garage');
  await page.goto(banc.adresse + 'index.html');
  await page.waitForFunction(() => !document.getElementById('amorce'), null, { timeout: 25000 })
    .catch(() => {});
  await page.waitForTimeout(1200);

  const vu = await page.evaluate(() => ({
    texte: document.body.innerText.replace(/\s+/g, ' ').trim(),
    connexion: !!document.querySelector('.connexion'),
    secours: /n’a pas pu s’ouvrir|n'a pas pu s'ouvrir/.test(document.body.innerText),
    amorce: !!document.getElementById('amorce')
  }));

  b.dit(!vu.amorce, 'il dépasse l’écran d’attente');
  b.dit(!vu.secours, 'il ne tombe pas sur l’écran de secours', vu.texte.slice(0, 90));
  b.dit(!vu.connexion, 'il n’exige pas de code');
  b.dit(vu.texte.length > 400, 'le garage s’affiche', vu.texte.length + ' caractères');
  b.dit(/Aujourd|Atelier|Planning/i.test(vu.texte), 'on est bien dans l’outil',
    vu.texte.slice(0, 90));
  /* Les accents : le paquet n'a pas de <head> à lui — c'est l'hôte qui le
     pose. Servi en UTF-8, il doit s'afficher juste ; servi autrement, les
     accents se changent en charabia et c'est tout de suite visible. */
  b.dit(!/Ã©|Ã¨|Ã |â€™/.test(vu.texte), 'les accents sont justes',
    (vu.texte.match(/Ã.|â€./) || []).join(' '));

  b.groupe('Une base d’avant la version 3 s’y rouvre');
  const vieillie = await page.evaluate(async () => {
    /* Toute promesse qui parle à IndexedDB doit pouvoir rendre la main : une
       transaction sur un magasin absent LÈVE dans l'exécuteur, et la promesse
       reste alors en suspens pour toujours. On a perdu dix minutes à le
       découvrir — d'où le garde-fou, et le délai. */
    const doc = await new Promise((r) => {
      const fini = setTimeout(() => r(null), 5000);
      const rendre = (v) => { clearTimeout(fini); r(v); };
      try {
        const d = indexedDB.open('yatech', 1);
        d.onerror = () => rendre(null);
        d.onsuccess = () => {
          try {
            const base = d.result;
            if (!base.objectStoreNames.contains('etat')) return rendre(null);
            const g = base.transaction('etat', 'readonly').objectStore('etat').get('document');
            g.onerror = () => rendre(null);
            g.onsuccess = () => rendre({ base, doc: g.result });
          } catch (e) { rendre(null); }
        };
      } catch (e) { rendre(null); }
    });
    if (!doc || !doc.doc) return false;
    doc.doc.version = 2;
    doc.doc.reglages.demanderCode = true;
    (doc.doc.utilisateurs || []).forEach((u) => {
      u.verrou = { emp: 'perdu', sel: 'x', tours: 6000 };
    });
    await new Promise((r) => {
      const t = doc.base.transaction('etat', 'readwrite');
      t.objectStore('etat').put(doc.doc, 'document');
      t.oncomplete = r;
      t.onerror = r;
    });
    localStorage.removeItem('yatech.session');
    return true;
  });
  b.dit(vieillie, 'la base du paquet a pu être ramenée à la version 2');

  await page.reload();
  await page.waitForFunction(() => !document.getElementById('amorce'), null, { timeout: 25000 })
    .catch(() => {});
  await page.waitForTimeout(1200);

  const apres = await page.evaluate(() => ({
    texte: document.body.innerText.replace(/\s+/g, ' ').trim(),
    connexion: !!document.querySelector('.connexion')
  }));
  b.dit(!apres.connexion, 'l’ancienne base se rouvre sans code');
  b.dit(apres.texte.length > 400, 'et le garage est là', apres.texte.length + ' caractères');

  b.groupe('Rien ne s’est cassé');
  b.fautes(banc, 'au démarrage du paquet');

} finally {
  await banc.fin();
}

process.exit(b.fin() ? 0 : 1);
