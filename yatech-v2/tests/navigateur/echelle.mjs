/* ==========================================================================
   YATECH — essai : le garage dans cinq ans
   --------------------------------------------------------------------------
   Deux mille clients, trois mille véhicules, deux mille factures, trois mille
   pièces. C'est ce que devient un garage de trois personnes au bout de cinq
   ans, et c'est la taille à laquelle un outil d'atelier se juge : celui qui
   n'est agréable que sur le jeu de démonstration ne sert à rien.

   On ne mesure pas des millisecondes — elles dépendent de la machine et
   rendraient l'essai capricieux. On mesure ce qui les cause : le NOMBRE DE
   NŒUDS posés dans la page. C'est lui qui fait la peinture lente, le
   défilement saccadé et les six cents millisecondes par lettre tapée.
   ========================================================================== */

import { ouvrir, semer, aller, pret, bilan } from './base.mjs';

const b = bilan('Échelle');

/* Au-delà de ce nombre de nœuds, un écran devient poussif sur la tablette de
   l'atelier. Les mesures d'avant, pour mémoire : 37 402 sur les clients,
   51 396 sur les véhicules, 54 348 sur les factures, 88 364 sur le stock. */
const NOEUDS_MAX = 12000;

const banc = await ouvrir();
const { page } = banc;

try {
  await semer(banc);
  await page.goto(banc.adresse + 'index.html#/');
  await pret(page);

  b.groupe('On remplit le garage comme en cinq ans');
  const rempli = await page.evaluate(async () => {
    const { maj, ecrireMaintenant, S } = await import('/js/core/store.js');
    const sch = await import('/js/domain/schema.js');
    maj('Essai : cinq ans de garage', (e) => {
      for (let i = 0; i < 2000; i++) {
        e.clients.push(sch.nouveauClient({
          nom: 'Client' + i, prenom: 'P' + i, tel: '060000' + i,
          email: 'c' + i + '@essai.fr', ville: 'Villeurbanne'
        }));
      }
      for (let i = 0; i < 3000; i++) {
        e.vehicules.push(sch.nouveauVehicule({
          immat: 'AA' + String(i).padStart(3, '0') + 'BB',
          marque: 'Renault', modele: 'Clio ' + (i % 5),
          clientId: e.clients[i % 2000].id
        }));
      }
      for (let i = 0; i < 2000; i++) {
        e.factures.push(sch.nouvelleFacture({
          numero: 'F' + i, clientId: e.clients[i % 2000].id,
          vehiculeId: e.vehicules[i % 3000].id, statut: 'emise',
          emiseLe: Date.now() - i * 86400000,
          echeanceLe: Date.now() - i * 86400000 + 30 * 86400000,
          lignes: [{ id: 'l' + i, type: 'mo', libelle: 'Main-d’œuvre', qte: 2, prixHT: 60, remise: 0 }]
        }));
      }
      const familles = ['Filtration', 'Freinage', 'Moteur', 'Électricité', 'Carrosserie'];
      for (let i = 0; i < 3000; i++) {
        e.pieces.push(sch.nouvellePiece({
          ref: 'REF-' + i, libelle: 'Pièce d’essai numéro ' + i,
          famille: familles[i % 5], emplacement: 'R' + (i % 40) + '-' + (i % 12),
          qte: i % 7, prixAchat: 10 + (i % 90), prixVente: 20 + (i % 150)
        }));
      }
    });
    await ecrireMaintenant();
    return {
      clients: S.etat.clients.length, vehicules: S.etat.vehicules.length,
      factures: S.etat.factures.length, pieces: S.etat.pieces.length
    };
  });
  b.dit(rempli.clients >= 2000 && rempli.vehicules >= 3000
    && rempli.factures >= 2000 && rempli.pieces >= 3000,
    rempli.clients + ' clients, ' + rempli.vehicules + ' véhicules, '
    + rempli.factures + ' factures, ' + rempli.pieces + ' pièces');

  b.groupe('Aucun écran ne pose plus de ' + NOEUDS_MAX + ' nœuds');
  for (const [route, nom] of [['/clients', 'Clients'], ['/vehicules', 'Véhicules'],
    ['/factures', 'Factures'], ['/stock', 'Stock'], ['/devis', 'Devis'],
    ['/', 'Aujourd’hui'], ['/atelier', 'Atelier'], ['/planning', 'Planning']]) {
    await aller(banc, route);
    const vu = await page.evaluate(() => ({
      noeuds: document.getElementById('app').querySelectorAll('*').length,
      lignes: document.querySelectorAll('#app tbody tr, #app .liste__ligne').length,
      vide: document.getElementById('app').innerText.trim().length < 40
    }));
    b.dit(vu.noeuds <= NOEUDS_MAX && !vu.vide,
      nom + ' — ' + vu.noeuds + ' nœuds, ' + vu.lignes + ' lignes',
      vu.vide ? 'écran vide' : (vu.noeuds > NOEUDS_MAX ? 'trop de nœuds' : ''));
  }

  b.groupe('Mais tout reste atteignable');
  await aller(banc, '/clients');
  const pied = page.locator('#app button', { hasText: /Tout afficher/ }).first();
  b.dit(await pied.count() === 1, 'le pied de liste propose de tout afficher');
  if (await pied.count()) {
    await pied.click();
    await page.waitForTimeout(900);
    const tout = await page.evaluate(() =>
      document.querySelectorAll('#app tbody tr').length);
    b.dit(tout >= 2000, 'et il affiche vraiment tout le monde', tout + ' lignes');
  }

  /* La recherche doit mordre sur TOUT le garage, pas seulement sur ce qui est
     peint : un plafond d'affichage qui limiterait la recherche serait un
     mensonge bien pire que la lenteur. */
  b.groupe('La recherche cherche dans tout le garage');
  await aller(banc, '/clients');
  const champ = page.locator('#app input').first();
  await champ.fill('Client1999');
  await page.waitForTimeout(700);
  const trouve = (await page.locator('#app').innerText()).replace(/\s+/g, ' ');
  b.dit(/Client1999/.test(trouve),
    'le 1999e client est trouvé, même s’il n’était pas affiché',
    trouve.slice(0, 80));

  await aller(banc, '/stock');
  const champ2 = page.locator('#app input').first();
  await champ2.fill('REF-2999');
  await page.waitForTimeout(700);
  const trouve2 = (await page.locator('#app').innerText()).replace(/\s+/g, ' ');
  b.dit(/2999/.test(trouve2), 'la 3000e pièce aussi', trouve2.slice(0, 80));

  b.groupe('Rien ne s’est cassé');
  b.fautes(banc, 'sur un garage de cinq ans');

} finally {
  await banc.fin();
}

process.exit(b.fin() ? 0 : 1);
