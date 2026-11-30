/* ==========================================================================
   YATECH — essai : ce qui casse quand la réalité ne coopère pas
   --------------------------------------------------------------------------
   Un outil d'atelier ne tombe pas en panne dans des conditions de laboratoire.
   Il tombe en panne parce qu'un lien a été tronqué par une messagerie, parce
   qu'une tablette n'a plus de place, parce que quelqu'un a cliqué deux fois.

   Cette suite garde les cas de ce genre — ceux qu'on a déjà payés une fois.
   ========================================================================== */

import { ouvrir, semer, aller, pret, bilan } from './base.mjs';

const b = bilan('Solidité');
const banc = await ouvrir();
const { page } = banc;

try {
  await semer(banc);

  /* --- une adresse abîmée ------------------------------------------------ */
  b.groupe('Une adresse abîmée ne tue pas l’outil');
  /* « %E0%A4%A » est une séquence d'échappement incomplète : c'est ce que
     devient « %E0%A4%A1 » quand une messagerie coupe la ligne un caractère
     trop tôt. `decodeURI` lève dessus. Avant, l'écran d'attente restait pour
     toujours — et recharger n'y changeait rien, puisque l'adresse était
     toujours là. Sur un téléphone, l'outil était mort. */
  const ABIMEES = [
    '#/dossier/%E0%A4%A',
    '#/grille/%',
    '#/client/%zz',
    '#/pro/%C3'
  ];
  for (const mauvaise of ABIMEES) {
    const page2 = await banc.contexte.newPage();
    const fautes = [];
    page2.on('pageerror', (e) => fautes.push(String(e && e.message ? e.message : e)));
    await page2.goto(banc.adresse + 'index.html' + mauvaise);
    const parti = await page2.waitForFunction(() => !document.getElementById('amorce'),
      null, { timeout: 12000 }).then(() => true).catch(() => false);
    const texte = await page2.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').trim());
    b.dit(parti && texte.length > 30, mauvaise + ' — l’outil démarre quand même',
      parti ? texte.slice(0, 60) : 'resté sur l’écran d’attente');
    await page2.close();
  }

  /* Et depuis une adresse abîmée, on doit pouvoir revenir à l’accueil. */
  await page.goto(banc.adresse + 'index.html#/dossier/%E0%A4%A');
  await pret(page);
  await aller(banc, '/');
  const rentre = await page.evaluate(() => document.getElementById('app').innerText);
  b.dit(/Aujourd/i.test(rentre), 'et on peut rentrer à l’accueil depuis là',
    rentre.slice(0, 60));

  /* --- la pile d'annulation ne doit pas grossir sans fin ---------------- */
  b.groupe('La pile d’annulation a un budget, pas seulement un compte');
  await aller(banc, '/');
  const pile = await page.evaluate(async () => {
    const { S, maj, annuler, peutAnnuler } = await import('/js/core/store.js');

    /* On gonfle l'état comme le fait une matinée de photos de dégâts : la
       base64 d'une photo de téléphone pèse quelques centaines de kilo-octets,
       et elles sont rangées DANS l'état. */
    maj('Essai : des photos', (e) => {
      e.reglages.essaiPoids = 'x'.repeat(2 * 1024 * 1024);
    });
    const taille = JSON.stringify(S.etat).length;

    /* Trente gestes nommés, comme une matinée de travail. */
    for (let i = 0; i < 30; i++) maj('Essai ' + i, (e) => { e.reglages.nomOutil = 'Y' + i; });

    const annulable = peutAnnuler();
    /* On recule jusqu'au bout : le NOMBRE de pas retenus est la mesure qui
       discrimine. Un budget de 8 Mo sur un état de 2 Mo en garde une poignée ;
       sans budget, les trente y seraient tous, soit soixante mégaoctets de
       copies entières retenus en mémoire. */
    let pas = 0;
    while (annuler() && pas < 60) pas++;
    return { taille, annulable, pas };
  });

  b.dit(pile.taille > 2 * 1024 * 1024, 'l’état d’essai pèse bien plus de 2 Mo',
    Math.round(pile.taille / 1024 / 1024 * 10) / 10 + ' Mo');
  b.dit(pile.annulable, 'on peut toujours annuler');
  /* Le plancher : trois pas restent possibles quoi qu'il arrive. Trois
     annulations sur un gros document valent mieux que trente sur rien. */
  b.dit(pile.pas >= 3, 'au moins trois pas en arrière restent possibles',
    pile.pas + ' pas');
  /* Le plafond : avec un état de 2 Mo et un budget de 8 Mo, la pile ne peut
     pas retenir les trente gestes. Si elle les retient, le budget ne
     s’applique pas — c’est exactement le défaut qu’on garde fermé ici. */
  const copies = Math.round(pile.pas * pile.taille / 1024 / 1024);
  b.dit(pile.pas < 12, 'et la pile ne retient pas les trente (' + copies + ' Mo de copies)',
    pile.pas + ' pas retenus sur 30 gestes');

  /* --- le CSV du comptable ---------------------------------------------- */
  b.groupe('Le CSV part chez le comptable sans se faire abîmer');
  const csv = await page.evaluate(async () => {
    const { versCsv } = await import('/js/core/fichiers.js');
    return versCsv([
      ['Libellé', 'Montant'],
      ['Avoir sur remise', -500],
      ['Sortie de stock', '-3'],
      ['=DUPONT', '12,50'],
      ['Téléphone', '+33612345678']
    ]);
  });
  b.dit(/;-500/.test(csv) && !/'-500/.test(csv),
    'un montant négatif reste un nombre, il s’additionne');
  b.dit(/;-3/.test(csv) && !/'-3/.test(csv), 'une sortie de stock aussi');
  b.dit(/'=DUPONT/.test(csv), 'mais une formule est toujours neutralisée');
  b.dit(/'\+33612345678/.test(csv), 'et un numéro de téléphone aussi');

  /* --- deux clics coup sur coup ---------------------------------------- */
  b.groupe('Deux navigations coup sur coup');
  await aller(banc, '/');
  await page.evaluate(() => { location.hash = '#/planning'; location.hash = '#/stock'; });
  await page.waitForTimeout(1400);
  const double = await page.evaluate(() => ({
    titre: (document.querySelector('.barre__titre, .tete-ecran h1') || {}).innerText || '',
    squelette: !!document.querySelector('.squelette'),
    texte: document.getElementById('app').innerText.replace(/\s+/g, ' ').slice(0, 80)
  }));
  b.dit(!double.squelette, 'l’écran ne reste pas sur son squelette', double.texte);
  b.dit(/Stock|stock/i.test(double.texte), 'et c’est bien le dernier écran demandé',
    double.texte);

  b.groupe('Rien ne s’est cassé');
  b.fautes(banc, 'sur l’ensemble');

} finally {
  await banc.fin();
}

process.exit(b.fin() ? 0 : 1);
