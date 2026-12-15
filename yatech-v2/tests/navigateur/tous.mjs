/* ==========================================================================
   YATECH — lance tous les essais navigateur, l'un après l'autre
   --------------------------------------------------------------------------
   Un par un, pas en parallèle : chacun ouvre un navigateur, et quatre
   navigateurs sur une machine d'atelier se gênent — les mesures de mise en
   page deviennent fausses avant que les essais ne deviennent lents.

   À lancer avec :   node tests/navigateur/tous.mjs
                     node tests/navigateur/tous.mjs confrere telephone
   ========================================================================== */

import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ICI = dirname(fileURLToPath(import.meta.url));

const SUITES = [
  ['ecrans', 'les 25 écrans s’ouvrent et tiennent dans la page'],
  ['telephone', 'l’outil dans la main, debout dans l’atelier'],
  ['confrere', 'l’aller-retour avec un garage confrère'],
  ['argent', 'un prix, trois écrans, le même montant'],
  ['electro-facture', 'ce qui est programmé finit sur la facture, et la TVA ne bouge plus'],
  ['devis-express', 'une plaque, une prestation : le devis, et ce que l’outil ne sait pas'],
  ['donnees', 'ce qui ne doit jamais se perdre'],
  ['solidite', 'ce qui casse quand la réalité ne coopère pas'],
  ['echelle', 'le garage dans cinq ans : 10 000 fiches'],
  ['paquet', 'le fichier unique s’ouvre vraiment']
];

const voulues = process.argv.slice(2);
const aFaire = voulues.length ? SUITES.filter(([n]) => voulues.includes(n)) : SUITES;

if (!aFaire.length) {
  console.log('Aucune suite de ce nom. Disponibles : ' + SUITES.map(([n]) => n).join(', '));
  process.exit(1);
}

const resultats = [];
for (const [nom, quoi] of aFaire) {
  console.log('\n' + '━'.repeat(60));
  console.log('▶ ' + nom + ' — ' + quoi);
  console.log('━'.repeat(60));
  const debut = Date.now();
  try {
    execFileSync('node', [join(ICI, nom + '.mjs')], { stdio: 'inherit', timeout: 600000 });
    resultats.push([nom, true, Date.now() - debut]);
  } catch (e) {
    resultats.push([nom, false, Date.now() - debut]);
  }
}

console.log('\n' + '═'.repeat(60));
let tout = true;
for (const [nom, bon, ms] of resultats) {
  console.log((bon ? '  ✓ ' : '  ✗ ') + nom.padEnd(12) + Math.round(ms / 1000) + ' s');
  if (!bon) tout = false;
}
console.log('═'.repeat(60));
console.log(tout ? 'Tout est vert.' : 'Au moins une suite est en échec.');
process.exit(tout ? 0 : 1);
