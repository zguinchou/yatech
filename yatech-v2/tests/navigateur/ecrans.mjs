/* ==========================================================================
   YATECH — essai : les 25 écrans s'ouvrent et tiennent dans la page
   --------------------------------------------------------------------------
   C'est le filet le plus large du projet. Il ne juge pas le détail d'un
   écran : il vérifie qu'aucun ne s'ouvre en panne, qu'aucun ne déborde de la
   largeur, et qu'aucun n'affiche à la place d'une valeur ce que le code dit
   quand il ne sait pas — « undefined », « NaN », « [object Object] ».

   Ces trois fautes-là sont celles qui se voient de loin et qui, une fois
   dans l'outil, passent pour normales au bout d'une semaine.
   ========================================================================== */

import { ouvrir, semer, aller, pret, etat, bilan } from './base.mjs';

const b = bilan('Écrans');
const banc = await ouvrir();

try {
  await semer(banc);
  await banc.page.goto(banc.adresse + 'index.html#/');
  await pret(banc.page);

  const e = await etat(banc.page);
  const premier = (liste, defaut) => (Array.isArray(e[liste]) && e[liste][0] ? e[liste][0].id : defaut);

  /* On compose la liste à partir de vraies données : un écran de détail
     ouvert sur un identifiant inventé ne prouve rien. */
  const ADRESSES = [
    ['/', 'Aujourd’hui'],
    ['/atelier', 'Atelier'],
    ['/planning', 'Planning'],
    ['/parc', 'Parc'],
    ['/clients', 'Clients'],
    ['/vehicules', 'Véhicules'],
    ['/devis', 'Devis'],
    ['/devis-express', 'Devis express'],
    ['/factures', 'Factures'],
    ['/tarifs', 'Tarifs'],
    ['/stock', 'Stock'],
    ['/electronique', 'Électronique'],
    ['/ebp', 'EBP'],
    ['/reglages', 'Réglages'],
    ['/reglages/alertes', 'Réglages → Alertes'],
    ['/reglages/confreres', 'Réglages → Confrères'],
    ['/reglages/devisauto', 'Réglages → Devis automatiques'],
    ['/dossier/' + premier('dossiers'), 'Dossier'],
    ['/client/' + premier('clients'), 'Client'],
    ['/vehicule/' + premier('vehicules'), 'Véhicule'],
    ['/devis/' + premier('devis'), 'Fiche devis'],
    ['/facture/' + premier('factures'), 'Fiche facture'],
    ['/stock/' + premier('pieces'), 'Fiche pièce'],
    ['/nimporte-quoi', 'Adresse inventée']
  ].filter(([a]) => !a.endsWith('/undefined'));

  const BAVURES = /\bundefined\b|\bNaN\b|\[object Object\]|\bnull\b/;

  b.groupe('Chaque écran s’ouvre proprement (' + ADRESSES.length + ' adresses)');
  for (const [adresse, nom] of ADRESSES) {
    await aller(banc, adresse);
    const vu = await banc.page.evaluate(() => {
      const racine = document.getElementById('app');
      const horizontal = document.documentElement.scrollWidth - document.documentElement.clientWidth;
      return {
        texte: (racine ? racine.innerText : '').trim(),
        enPanne: /n’a pas pu s’ouvrir|n'a pas pu s'ouvrir/.test(racine ? racine.innerText : ''),
        horizontal,
        boutons: document.querySelectorAll('button, a.bt').length,
        /* Un bouton sans nom accessible est un bouton muet pour qui agrandit
           l'écran ou navigue au clavier. */
        muets: Array.from(document.querySelectorAll('button')).filter((bt) =>
          !(bt.innerText || '').trim() && !bt.getAttribute('aria-label')
          && !bt.getAttribute('title')).length
      };
    });

    const fautes = banc.fautes();
    banc.oublierFautes();

    const propre = !vu.enPanne && vu.texte.length > 40 && !fautes.length
      && vu.horizontal <= 1 && !BAVURES.test(vu.texte) && vu.muets === 0;

    b.dit(propre, nom + ' — ' + vu.boutons + ' boutons', !propre ? [
      vu.enPanne ? 'écran en panne' : null,
      vu.texte.length <= 40 ? 'presque vide (' + vu.texte.length + ' car.)' : null,
      vu.horizontal > 1 ? 'déborde de ' + vu.horizontal + 'px' : null,
      BAVURES.test(vu.texte) ? 'affiche « ' + (vu.texte.match(BAVURES) || [''])[0] + ' »' : null,
      vu.muets ? vu.muets + ' bouton(s) sans nom' : null,
      fautes.length ? fautes.slice(0, 2).join(' | ') : null
    ].filter(Boolean).join(' ; ') : '');
  }

  /* --- l'adresse inventée doit retomber, pas casser --------------------- */
  b.groupe('Les cas limites');
  await aller(banc, '/dossier/pas-un-identifiant');
  const introuvable = await banc.page.evaluate(() =>
    document.getElementById('app').innerText);
  b.dit(!/n’a pas pu s’ouvrir/.test(introuvable) && introuvable.trim().length > 20,
    'un dossier introuvable affiche une explication, pas une panne',
    introuvable.slice(0, 80));
  banc.oublierFautes();

  /* --- aller et revenir ne doit pas empiler les écrans ------------------ */
  await aller(banc, '/atelier');
  await aller(banc, '/');
  await aller(banc, '/atelier');
  await aller(banc, '/');
  const entetes = await banc.page.locator('.tete-ecran, .entete-ecran').count();
  b.dit(entetes <= 1, 'la navigation aller-retour ne laisse pas deux en-têtes', String(entetes));
  b.fautes(banc, 'après quatre navigations');

} finally {
  await banc.fin();
}

process.exit(b.fin() ? 0 : 1);
