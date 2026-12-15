/* ==========================================================================
   YATECH — la demande d'un confrère, qui fait l'aller-retour
   --------------------------------------------------------------------------
   LE PROBLÈME, encore une fois dit franchement.

   Les données vivent dans le navigateur du garage. Un confrère qui remplit un
   formulaire sur SON téléphone ne peut rien écrire dans notre base : il n'y a
   pas de serveur entre les deux. Un bouton « Envoyer » qui n'envoie nulle part
   serait un mensonge.

   LA RÉPONSE : le message fait le trajet.

   La page du confrère fabrique un message lisible — véhicule, plaque, jour
   souhaité, prestations choisies avec leur prix — et y accroche un CODE. Le
   confrère l'envoie par WhatsApp, SMS ou e-mail, d'un geste. Au garage, on
   colle le code et la demande entre dans le planning sans rien retaper.

   Le message reste lisible même sans le code : si quelqu'un préfère lire et
   saisir à la main, il le peut. Le code n'est qu'un raccourci.
   ========================================================================== */

import { emballer, deballer } from '../core/codec.js';
import { nombre, plaqueNue, borne } from '../core/util.js';

export const VERSION_DEMANDE = 1;

/* Ce qui annonce un code de demande dans un message. Court, reconnaissable,
   et sans espace : les messageries coupent les lignes n'importe où. */
export const MARQUE = 'YATECH-RDV:';

/**
 * Range une demande avant de l'emballer.
 * @param {object} d { clientId, confrere, vehicule, immat, jour, heure,
 *                     prestations:[{code,libelle,prix}], texte, tel }
 */
export function preparerDemande(d) {
  const o = d || {};
  return {
    v: VERSION_DEMANDE,
    q: Date.now(),
    ci: String(o.clientId || ''),
    cn: String(o.confrere || '').slice(0, 80),
    ve: String(o.vehicule || '').slice(0, 80),
    im: plaqueNue(String(o.immat || '').slice(0, 20)).slice(0, 12),
    j: nombre(o.jour, 0) || 0,
    h: nombre(o.heure, 0) || 0,
    t: String(o.texte || '').slice(0, 600),
    te: String(o.tel || '').slice(0, 25),
    /* Les prestations en clair : le garage doit pouvoir lire la demande même
       si son catalogue a changé de codes depuis l'envoi du lien. */
    p: (o.prestations || []).slice(0, 20).map(x => [
      String(x.code || '').slice(0, 12),
      String(x.libelle || '').slice(0, 70),
      nombre(x.prix, 0)
    ])
  };
}

/*
 * LA FRONTIÈRE DE CONFIANCE est ici, pas dans `preparerDemande`.
 *
 * `preparerDemande` borne tout — mais elle tourne sur le téléphone du
 * CONFRÈRE. Le code n'est pas chiffré, c'est écrit noir sur blanc dans
 * codec.js : n'importe qui peut fabriquer son propre contenu et le préfixer
 * de la marque. Ce qui entre doit donc repasser par les mêmes bornes, sinon
 * une prestation qui n'est pas une liste fait échouer l'aperçu du collage en
 * silence, et vingt mille prestations fabriquent un créneau de huit cents
 * jours qui s'affiche sur chaque jour du planning pendant deux ans.
 *
 * Deux ans et trois mois, exactement — c'est `Math.max(30, 20000 * 60)`
 * minutes dans actions.js. Mieux vaut border ici.
 */
const ANNEE = 365 * 86400000;

function borner(d) {
  const o = d && typeof d === 'object' ? d : {};
  const jour = nombre(o.j, 0);
  /* Une date hors de [il y a un an, dans deux ans] n'est pas une date : on la
     jette, et la réception retombe sur « demain » comme pour une demande sans
     jour souhaité. */
  const maintenant = Date.now();
  const jourTenable = jour > maintenant - ANNEE && jour < maintenant + 2 * ANNEE;

  return {
    v: nombre(o.v, 1),
    q: nombre(o.q, 0),
    ci: String(o.ci || '').slice(0, 40),
    cn: String(o.cn || '').slice(0, 80),
    ve: String(o.ve || '').slice(0, 80),
    /* La plaque aussi. Elle part dans le titre ET dans la note du créneau :
       non coupée, deux lettres répétées et gzippées tiennent dans un SMS et
       posaient neuf cent mille caractères dans le planning, recopiés à chaque
       sauvegarde. On coupe avant `plaqueNue` (pas de regex sur un mégaoctet)
       et après (ß devient SS en majuscules). Douze tiennent le SIV et le FNI. */
    im: plaqueNue(String(o.im || '').slice(0, 20)).slice(0, 12),
    j: jourTenable ? jour : 0,
    h: borne(nombre(o.h, 0), 0, 1439),
    t: String(o.t || '').slice(0, 600),
    te: String(o.te || '').slice(0, 25),
    p: (Array.isArray(o.p) ? o.p : []).slice(0, 20).map((x) => {
      const l = Array.isArray(x) ? x : [];
      return [
        String(l[0] || '').slice(0, 12),
        String(l[1] || '').slice(0, 70),
        nombre(l[2], 0)
      ];
    })
  };
}

/** Le code à coller dans le message. */
export async function emballerDemande(d) {
  return MARQUE + await emballer(preparerDemande(d));
}

/**
 * Retrouve une demande dans un texte collé — le code seul, ou le message
 * entier avec le code dedans. On ratisse large : personne ne va sélectionner
 * proprement soixante caractères sur un téléphone.
 */
export async function deballerDemande(texte) {
  const t = String(texte || '');
  const i = t.indexOf(MARQUE);
  if (i < 0) return null;
  /* Le code s'arrête au premier caractère qui ne peut pas en faire partie :
     un espace, un retour à la ligne, un guillemet de messagerie. */
  const reste = t.slice(i + MARQUE.length);
  const m = /^[A-Za-z0-9_-]+/.exec(reste);
  if (!m) return null;
  /* Une demande se colle dans un SMS : vingt prestations au plus, quelques
     centaines de caractères. Au-delà de seize mille, ce n'en est pas une, et
     la borne évite de dérouler du gzip étranger pour rien. Elle vivait dans
     le codec, où elle refusait aussi les grilles, qui voyagent dans une
     adresse et non dans un message. */
  if (m[0].length > 16000) return null;
  const d = await deballer(m[0]);
  if (!d || typeof d !== 'object' || Array.isArray(d)) return null;
  if (nombre(d.v, 0) > VERSION_DEMANDE) return null;
  return borner(d);
}

/** Le message lisible, celui que le confrère envoie vraiment. */
export function messageDemande(d, code) {
  const o = d || {};
  const lignes = ['Demande de rendez-vous'];
  if (o.confrere) lignes.push('De : ' + o.confrere);
  if (o.vehicule || o.immat) {
    lignes.push('Véhicule : ' + [o.vehicule, o.immat].filter(Boolean).join(' — '));
  }
  if (o.jourTexte) lignes.push('Souhaité : ' + o.jourTexte);
  if ((o.prestations || []).length) {
    lignes.push('Prestations :');
    for (const p of o.prestations) {
      lignes.push('  • ' + p.libelle + (p.prix ? ' — ' + p.prix : ''));
    }
    if (o.total) lignes.push('  Total indicatif : ' + o.total);
  }
  if (o.texte) lignes.push('', o.texte);
  if (o.tel) lignes.push('', 'Me joindre : ' + o.tel);
  if (code) {
    lignes.push('', '— code à coller dans Yatech —', code);
  }
  return lignes.join('\n');
}
