/* ==========================================================================
   YATECH — écran « Devis express »
   --------------------------------------------------------------------------
   Le client appelle : « combien pour une vidange sur ma Clio ? ». On tape la
   plaque, on touche « Vidange », et le devis est là — l'huile qu'on met
   toujours sur ce moteur, le bon filtre, au prix d'aujourd'hui, et ce qui
   manque au stock déjà mis au panier.

   L'outil ne devine pas : il se souvient. Chaque dossier livré lui apprend
   ce qu'on a monté, sur quel moteur, à quel prix (voir domain/recettes.js).
   Au début il ne sait rien et le dit ; après quelques vidanges sur le même
   moteur, il sait, et le dit aussi — chaque ligne porte sa confiance et la
   raison de cette confiance. C'est ce qui permet, plus tard, de le laisser
   faire seul : on sait exactement ce qu'il sait.
   ========================================================================== */

import { h, poser } from '../core/dom.js';
import { icone } from '../core/icones.js';
import { message } from '../core/ui.js';
import * as fmt from '../core/fmt.js';
import { plaqueNue, cts, nombre, pluriel, attend, nu } from '../core/util.js';
import * as lit from '../domain/selecteurs.js';
import * as act from '../domain/actions.js';
import { totaux, contexte } from '../domain/calculs.js';
import { nouvelleLigne, codeMoteurNet, CONFIANCES } from '../domain/schema.js';
import {
  apprendre, devisExpress, reglageAuto, prestationsFrequentes
} from '../domain/recettes.js';
import { enTete, champ, grilleChamps, plaque, choixClient, blocTotaux } from '../ui/widgets.js';

/* Les mêmes clés que la fiche véhicule : le schéma range l'énergie en clé. */
const ENERGIES = {
  diesel: 'Diesel',
  essence: 'Essence',
  hybride: 'Hybride',
  electrique: 'Électrique',
  gpl: 'GPL'
};

/* ==========================================================================
   L'ÉCRAN
   ========================================================================== */

export function peindre(ctx) {
  const e = ctx.etat;
  const q = ctx.query || {};
  const regl = reglageAuto(e);

  /* La mémoire ne se relit que pour les prestations choisies, et seulement
     quand le choix change : c'est l'historique du garage, on ne le relit pas
     à chaque lettre du code moteur. */
  let memoire = null;
  let memoirePour = '';
  const memoireDe = (ids) => {
    const cle = ids.slice().sort().join('|');
    if (!memoire || memoirePour !== cle) { memoire = apprendre(e, ids); memoirePour = cle; }
    return memoire;
  };

  /* --- ce qu'on a choisi ---------------------------------------------------- */
  let trouve = null;                  // le véhicule connu sous cette plaque
  let choisies = [];                  // les prestations, dans l'ordre du toucher
  const avec = new Set();             // les pièces « souvent ajoutées » qu'on prend
  let clientNeuf = false;             // nouveau client plutôt qu'un existant
  let enCours = false;

  const depart = q.vehicule ? lit.vehicule(e, String(q.vehicule)) : null;

  /* --- les champs ----------------------------------------------------------- */
  const immat = champ({
    etiquette: 'Immatriculation', type: 'plaque', id: 'dx-immat', autofocus: !depart,
    valeur: depart ? depart.immat : String(q.immat || ''), exemple: 'FT-789-AB'
  });
  const code = champ({
    etiquette: 'Code moteur', exemple: 'K9K 608', id: 'dx-code',
    aide: 'C’est lui qui décide des pièces. Tapé une fois, il est retenu.'
  });
  const marque = champ({ etiquette: 'Marque', exemple: 'Renault', id: 'dx-marque' });
  const modele = champ({ etiquette: 'Modèle', exemple: 'Clio IV', id: 'dx-modele' });
  const motorisation = champ({ etiquette: 'Motorisation', exemple: '1.5 dCi 90', id: 'dx-motorisation' });
  const energie = champ({
    etiquette: 'Énergie', type: 'liste', valeur: '', id: 'dx-energie',
    options: [{ valeur: '', texte: 'Non précisée' }]
      .concat(Object.keys(ENERGIES).map(k => ({ valeur: k, texte: ENERGIES[k] })))
  });
  const client = choixClient({ etat: e, etiquette: 'Le client', surChoix: () => refairePlan() });
  const nomNeuf = champ({ etiquette: 'Nom du client', exemple: 'Martin', id: 'dx-nom' });
  const telNeuf = champ({ etiquette: 'Téléphone', type: 'tel', exemple: '06 12 34 56 78', id: 'dx-tel' });
  const typeNeuf = champ({
    etiquette: 'Type', type: 'liste', valeur: 'part', id: 'dx-type',
    options: [{ valeur: 'part', texte: 'Particulier' }, { valeur: 'pro', texte: 'Professionnel' }]
  });
  const demande = champ({
    etiquette: 'Ce que le client a dit', type: 'zone', lignes: 2, id: 'dx-demande',
    exemple: 'Facultatif — « vidange avant les vacances, voyant allumé… »'
  });
  const recherche = h('input.saisie', {
    type: 'search', placeholder: 'Chercher une prestation…', autocomplete: 'off',
    'aria-label': 'Chercher une prestation'
  });

  /* --- les zones qu'on repeint ------------------------------------------- */
  const zoneVehicule = h('div.pile');
  const zoneChoisies = h('div');
  const zoneCatalogue = h('div');
  const zonePlan = h('div.pile');
  const zoneActions = h('div.dx-actions');

  /* ------------------------------------------------------------------------
     LE VÉHICULE
     ------------------------------------------------------------------------ */

  function chercherVehicule() {
    const p = plaqueNue(immat.lire());
    const avant = trouve;
    trouve = p.length >= 5
      ? (e.vehicules || []).find(v => !v.archive && plaqueNue(v.immat) === p)
        || (e.vehicules || []).find(v => plaqueNue(v.immat) === p)
        || null
      : null;
    /* Le code moteur suit la voiture trouvée ; celui qu'on a tapé pour une
       voiture inconnue reste, tant qu'on n'en trouve pas une autre. */
    if (trouve !== avant && (trouve || avant)) code.ecrire(trouve ? trouve.codeMoteur || '' : '');
    peindreVehicule();
    refairePlan();
  }

  function peindreVehicule() {
    const p = plaqueNue(immat.lire());
    if (trouve) {
      const proprio = trouve.clientId ? lit.client(e, trouve.clientId) : null;
      poser(zoneVehicule, [
        h('div.carte.carte--muette.rang', [
          plaque(trouve.immat),
          h('div.grandit.coupe', [
            h('div.gras.coupe', lit.nomVehiculeLong(trouve)),
            h('div.petit.faible.coupe', [
              trouve.motorisation, ENERGIES[trouve.energie],
              proprio ? lit.nomClient(proprio) : 'sans propriétaire'
            ].filter(Boolean).join(' · '))
          ])
        ]),
        code.noeud,
        proprio ? null : blocClient()
      ]);
      return;
    }
    if (p.length < 5) {
      poser(zoneVehicule, h('p.petit.faible',
        'Tapez la plaque : si la voiture est déjà venue, l’outil sait déjà son moteur.'));
      return;
    }
    poser(zoneVehicule, [
      h('div.bandeau', [icone('vehicule'), h('span',
        'Jamais venue au garage : dites à l’outil ce que c’est. Le code moteur suffit '
        + 'souvent ; la marque et la motorisation l’aident quand il ne le connaît pas encore.')]),
      grilleChamps([marque, modele]),
      grilleChamps([motorisation, energie]),
      code.noeud,
      blocClient()
    ]);
  }

  function blocClient() {
    return h('div.pile-s', [
      h('div.segments', [
        h('button', {
          type: 'button', texte: 'Client existant', 'aria-pressed': clientNeuf ? 'false' : 'true',
          onclick: () => { clientNeuf = false; peindreVehicule(); refairePlan(); }
        }),
        h('button', {
          type: 'button', texte: 'Nouveau client', 'aria-pressed': clientNeuf ? 'true' : 'false',
          onclick: () => { clientNeuf = true; peindreVehicule(); refairePlan(); }
        })
      ]),
      clientNeuf ? grilleChamps([nomNeuf, telNeuf, typeNeuf]) : client.noeud
    ]);
  }

  /** Le véhicule tel que l'outil doit le voir pour chercher sa recette : le
   *  connu, avec le code moteur qu'on vient peut-être de taper ; ou celui
   *  qu'on décrit. */
  function vehiculeVise() {
    const tape = codeMoteurNet(code.lire());
    if (trouve) return Object.assign({}, trouve, { codeMoteur: tape || trouve.codeMoteur || '' });
    return {
      immat: immat.lire(), marque: marque.lire(), modele: modele.lire(),
      motorisation: motorisation.lire(), energie: energie.lire(), codeMoteur: tape
    };
  }

  function clientViseId() {
    if (trouve && trouve.clientId) return trouve.clientId;
    return clientNeuf ? null : client.lire();
  }

  /** La grille du client : un garage confrère n'a pas le prix du particulier. */
  function prixDuClient() {
    const id = clientViseId();
    if (id) return lit.prixDe(e, id);
    return contexte(e.reglages, clientNeuf ? { type: typeNeuf.lire() } : null);
  }

  /* ------------------------------------------------------------------------
     LES PRESTATIONS
     ------------------------------------------------------------------------ */

  function basculer(id) {
    choisies = choisies.includes(id) ? choisies.filter(x => x !== id) : choisies.concat(id);
    peindrePrestations();
    refairePlan();
  }

  function peindrePrestations() {
    poser(zoneChoisies, choisies.length
      ? h('div.filtres.dx-choisies', choisies.map(id => {
          const p = lit.prestation(e, id);
          return p ? h('button.filtre', {
            type: 'button', 'aria-pressed': 'true',
            'aria-label': 'Retirer ' + p.libelle,
            onclick: () => basculer(id)
          }, [h('span', p.libelle), icone('croix', { taille: 13 })]) : null;
        }))
      : []);

    const texte = nu(recherche.value.trim());
    const liste = texte
      ? (e.prestations || []).filter(p => p.actif !== false && !p.archive
          && nu([p.libelle, p.code, p.famille].join(' ')).includes(texte)).slice(0, 12)
      /* Huit idées tant que rien n'est choisi ; quatre ensuite — le devis
         qui se prépare dessous compte plus que le catalogue. */
      : prestationsFrequentes(e, choisies.length ? 4 + choisies.length : 8);
    const restantes = liste.filter(p => !choisies.includes(p.id));

    poser(zoneCatalogue, restantes.length
      ? h('div.dx-catalogue', restantes.map(p => h('button.filtre', {
          type: 'button', 'aria-pressed': 'false', onclick: () => basculer(p.id)
        }, [icone('plus', { taille: 13 }), h('span', p.libelle)])))
      : h('p.petit.faible', texte ? 'Aucune prestation ne correspond.' : 'Le catalogue est vide : voir Tarifs.'));
  }
  recherche.addEventListener('input', attend(peindrePrestations, 160));

  /* ------------------------------------------------------------------------
     LE DEVIS PROPOSÉ
     ------------------------------------------------------------------------ */

  let plan = null;

  function refairePlan() {
    const v = vehiculeVise();
    const pret = choisies.length && (trouve || plaqueNue(immat.lire()).length >= 5);
    if (!pret) {
      plan = null;
      poser(zonePlan, choisies.length
        ? h('p.petit.faible', 'Il manque la plaque.')
        : h('p.petit.faible', 'Touchez une prestation : le devis se prépare ici, au fur et à mesure.'));
      peindreActions();
      return;
    }
    const prix = prixDuClient();
    /* Ce qu'on a coché à côté entre dans la confiance : un filtre au prix
       périmé ne part pas sous un bandeau « tout est sûr ». */
    plan = devisExpress(e, v, choisies, prix, memoireDe(choisies), Array.from(avec));

    const lignes = [];
    for (const b of plan.blocs) {
      lignes.push(nouvelleLigne(b.ligne));
      for (const p of b.pieces) lignes.push(nouvelleLigne(p.ligne));
      for (const p of b.suggestions) if (avec.has(p.cle)) lignes.push(nouvelleLigne(p.ligne));
    }
    const t = totaux({ lignes }, prix);

    const sansMoteur = !v.codeMoteur && !(v.marque && v.motorisation);
    poser(zonePlan, [
      bandeauConfiance(plan, sansMoteur),
      ...plan.blocs.map(b => carteBloc(b)),
      blocTotaux(t)
    ]);
    peindreActions();
  }

  function bandeauConfiance(p, sansMoteur) {
    const n = p.aCompleter;
    const r = p.aRelire;
    if (p.confiance === 'sur') {
      return h('div.bandeau.bandeau--ok', [icone('cocheRonde'), h('span',
        'Tout est sûr : déjà fait assez souvent sur ce moteur, prix à jour. Ce devis peut partir tel quel.')]);
    }
    if (p.confiance === 'probable') {
      return h('div.bandeau.bandeau--alerte', [icone('alerte'), h('span',
        r ? pluriel(r, 'ligne') + ' à relire avant d’envoyer — la raison est écrite dessous.'
          : 'À relire : l’outil a déjà vu cette prestation, mais pas assez souvent sur ce moteur.')]);
    }
    return h('div.bandeau.bandeau--danger', [icone('alerte'), h('span',
      (n ? pluriel(n, 'ligne') + ' à compléter. ' : '')
      + (sansMoteur
        ? 'Sans code moteur ni motorisation, l’outil ne peut pas savoir quelles références prendre.'
        : 'L’outil n’a encore jamais fait ça sur ce moteur : il apprendra de ce dossier.'))]);
  }

  function pastille(confiance) {
    const c = CONFIANCES[confiance];
    return c ? h('span.pastille.pastille--' + c.ton, { title: c.aide }, c.nom) : null;
  }

  function montant(l) {
    return fmt.euros(cts(nombre(l.qte, 0) * nombre(l.prixHT, 0) * (1 - nombre(l.remise, 0) / 100)));
  }

  /** La quantité, quand elle dit quelque chose : « 4,5 L », « 1,5 h » — pas
   *  le « 1 » d'une pièce qu'on monte à l'unité. */
  function qte(l) {
    const n = nombre(l.qte, 0);
    const unite = l.unite && l.unite !== 'u' ? l.unite : '';
    if (n === 1 && !unite) return '';
    return fmt.nb(n, 2).replace(/,00$/, '').replace(/(,\d)0$/, '$1') + (unite ? ' ' + unite : '');
  }

  function lignePiece(p, choix) {
    const l = p.ligne;
    const ou = p.enStock ? h('span.pastille.pastille--info', 'au stock')
      : (l.ref ? h('span.pastille', { title: 'Mise « à commander » dans le dossier, chez le fournisseur habituel' }, 'au panier') : null);
    return h('div.dx-ligne' + (choix ? '.dx-ligne--choix' : ''), [
      h('div.grandit', [
        h('div.rang-s.dx-ligne__tete', [
          h('span.gras.coupe', l.libelle),
          choix && !avec.has(p.cle) ? null : pastille(p.confiance),
          ou
        ]),
        h('div.minus.faible', [
          l.ref ? h('span.num', l.ref + ' · ') : null,
          h('span', [qte(l), p.explication].filter(Boolean).join(' · '))
        ])
      ]),
      choix
        ? h('button.bt.bt--s' + (avec.has(p.cle) ? '.bt--fort' : '.bt--contour'), {
            type: 'button', 'aria-pressed': avec.has(p.cle) ? 'true' : 'false',
            onclick: () => { if (avec.has(p.cle)) avec.delete(p.cle); else avec.add(p.cle); refairePlan(); }
          }, avec.has(p.cle) ? [icone('cocheRonde', { taille: 14 }), h('span', montant(l))] : [icone('plus', { taille: 14 }), h('span', montant(l))])
        : h('b.num.dx-ligne__prix', montant(l))
    ]);
  }

  function carteBloc(b) {
    const l = b.ligne;
    return h('div.carte.carte--muette.pile-s.dx-bloc', [
      h('div.dx-ligne', [
        h('div.grandit', [
          h('div.rang-s.dx-ligne__tete', [h('span.gras', l.libelle), pastille(b.confiance)]),
          h('div.minus.faible', [qte(l), b.explication, b.explicationTemps].filter(Boolean).join(' · '))
        ]),
        h('b.num.dx-ligne__prix', montant(l))
      ]),
      ...b.pieces.map(p => lignePiece(p, false)),
      b.suggestions.length ? h('div.majuscule.minus.faible', 'Souvent ajouté') : null,
      ...b.suggestions.map(p => lignePiece(p, true))
    ]);
  }

  /* ------------------------------------------------------------------------
     LES GESTES
     Ce que l'outil a le droit de faire seul se règle dans Réglages → Devis
     automatiques. Ici, la personne est là : le bouton dit ce qui va se passer.
     ------------------------------------------------------------------------ */

  function peindreActions() {
    if (!plan) { poser(zoneActions, []); return; }
    const sur = plan.confiance === 'sur';
    const incomplet = plan.confiance === 'a_completer';
    const seul = regl.niveau === 'seul_si_sur' && sur;

    poser(zoneActions, [
      incomplet ? null : h('button.bt' + (sur ? '.bt--fort' : '.bt--contour'), {
        type: 'button', 'data-geste': 'devis',
        onclick: (ev) => valider(true, ev.currentTarget)
      }, [icone('devis'), h('span', sur ? 'Créer le devis' : 'Créer le devis tel quel')]),
      seul ? null : h('button.bt' + (sur ? '.bt--contour' : '.bt--fort'), {
        type: 'button', 'data-geste': 'dossier',
        onclick: (ev) => valider(false, ev.currentTarget)
      }, [icone('dossier'), h('span', incomplet ? 'Ouvrir le dossier pour compléter' : 'Relire dans le dossier')])
    ]);
  }

  function valider(creerLeDevis, bouton) {
    if (enCours || !plan) return;
    const p = plaqueNue(immat.lire());
    if (!trouve && p.length < 5) { immat.erreur('Une plaque, au minimum.'); immat.focus(); return; }
    immat.erreur('');
    /* Un devis part chez quelqu'un : sans client, il n'a pas de destinataire,
       et le dossier n'a personne à rappeler. */
    if (!(trouve && trouve.clientId)) {
      if (clientNeuf && !nomNeuf.lire() && !telNeuf.lire()) {
        nomNeuf.erreur('Un nom ou un téléphone, pour pouvoir lui envoyer le devis.');
        nomNeuf.focus();
        return;
      }
      if (!clientNeuf && !client.lire()) {
        message('Choisissez le client, ou touchez « Nouveau client ».', { ton: 'alerte' });
        return;
      }
    }
    nomNeuf.erreur('');
    enCours = true;
    if (bouton) bouton.disabled = true;

    const r = act.preparerDevisExpress({
      vehiculeId: trouve ? trouve.id : null,
      vehicule: trouve ? null : {
        immat: p, marque: marque.lire(), modele: modele.lire(),
        motorisation: motorisation.lire(), energie: energie.lire()
      },
      clientId: clientViseId(),
      client: !trouve || !trouve.clientId
        ? (clientNeuf ? { nom: nomNeuf.lire(), tel: telNeuf.lire(), type: typeNeuf.lire(), grille: typeNeuf.lire() } : null)
        : null,
      codeMoteur: code.lire(),
      prestationIds: choisies,
      avec: Array.from(avec),
      demande: demande.lire(),
      creerLeDevis
    });
    enCours = false;
    if (bouton) bouton.disabled = false;
    if (!r) { message('Rien n’a été créé : il manque la plaque ou une prestation.', { ton: 'alerte' }); return; }

    const panier = r.dossier.lignes.filter(l => l.commande === 'a_commander').length;
    const fin = panier ? ' · ' + pluriel(panier, 'pièce') + ' au panier, en attente du oui du client' : '';
    if (r.devis) {
      message('Devis ' + r.devis.numero + ' prêt à envoyer' + fin, { ton: 'ok' });
      location.hash = '#/devis/' + r.devis.id;
    } else {
      message('Dossier ' + r.dossier.numero + ' préparé' + fin, { ton: 'ok' });
      location.hash = '#/dossier/' + r.dossier.id;
    }
  }

  /* --- tout ce qui change le plan le refait -------------------------------- */
  immat.entree.addEventListener('input', attend(chercherVehicule, 200));
  for (const c of [code, marque, modele, motorisation]) {
    c.entree.addEventListener('input', attend(refairePlan, 250));
  }
  energie.entree.addEventListener('change', refairePlan);
  typeNeuf.entree.addEventListener('change', refairePlan);

  /* Ce que l'outil sait en entier se lit dans Réglages → Devis automatiques :
     le compter ici relirait tout l'historique à chaque ouverture de l'écran,
     et c'est l'écran qu'on ouvre le client au téléphone. */
  const sous = 'Une plaque, une prestation : l’outil chiffre d’après ce que le garage a déjà fait.';

  const racine = h('div.pile.dx', [
    enTete({
      titre: 'Devis express',
      sous,
      actions: [
        h('a.bt.bt--contour', {
          href: '#/reglages/devisauto', title: 'Ce que l’outil a le droit de faire seul'
        }, [icone('reglages'), h('span', 'Autonomie')])
      ]
    }),
    h('section.pile-s', [h('h2.majuscule.dx-titre', '1 · Le véhicule'), immat.noeud, zoneVehicule]),
    h('section.pile-s', [
      h('h2.majuscule.dx-titre', '2 · Ce qu’il faut faire'),
      zoneChoisies, recherche, zoneCatalogue
    ]),
    h('section.pile-s', [h('h2.majuscule.dx-titre', '3 · Le devis proposé'), zonePlan, demande.noeud]),
    zoneActions
  ]);

  /* --- départ --------------------------------------------------------------- */
  if (q.prestation && lit.prestation(e, String(q.prestation))) choisies = [String(q.prestation)];
  chercherVehicule();
  peindrePrestations();
  refairePlan();

  return racine;
}
