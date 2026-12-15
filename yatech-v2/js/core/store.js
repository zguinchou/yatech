/* ==========================================================================
   YATECH — le magasin
   --------------------------------------------------------------------------
   Un seul objet contient l'état du garage. Personne ne le modifie directement :
   tout passe par `maj()`, qui note ce qui a changé, enregistre, prévient les
   écrans et garde de quoi revenir en arrière.

   Ce passage obligé achète trois choses :
     • l'annulation — un geste de trop se rattrape ;
     • le journal   — « qui a supprimé ce dossier ? » a une réponse ;
     • la cohérence — deux onglets ouverts ne se marchent pas dessus.
   ========================================================================== */

import * as base from './db.js';
import { copie, id, attend } from './util.js';

export const S = {
  etat: null,        // le document complet
  moi: null,         // la personne connectée (objet utilisateur)
  pret: false,       // vrai une fois l'état chargé
  mode: 'base',      // 'base' ou 'secours'
  sale: false,       // des changements attendent d'être écrits
  derniereEcriture: 0
};

const auditeurs = new Set();
const pile = [];               // pour annuler
const pileRefaire = [];
const PILE_MAX = 30;

/*
 * Chaque pas d'annulation est une COPIE ENTIÈRE du document. Trente pas, dans
 * un garage qui range ses photos de dégâts dans l'état, c'est trente fois
 * plusieurs mégaoctets retenus en mémoire pour toujours — sur la tablette de
 * l'atelier, l'onglet finit par être tué par le système, et l'écriture en
 * attente part avec lui.
 *
 * Compter les gestes est donc le mauvais compte : c'est le poids qui pèse. On
 * garde autant de pas que le budget le permet, et toujours au moins trois —
 * trois annulations sur un gros document valent mieux que trente sur rien.
 * Un petit garage garde ses trente ; un garage chargé en photos en garde
 * quelques-unes, ce qui est exactement le bon arbitrage.
 */
const PILE_OCTETS_MAX = 8 * 1024 * 1024;
const PILE_MINI = 3;

/* Une rafale de frappe ne mérite qu'une photo : deux secondes, c'est la pause
   qu'on fait en cherchant son mot. */
const SAISIE_PHOTO_MS = 2000;
let dernierePhoto = 0;

/*
 * QUEL PAS SACRIFIER QUAND LA PILE DÉBORDE.
 *
 * Toujours le plus vieux, c'était laisser la frappe chasser les gestes : sur
 * un garage chargé en photos, la pile tombe à trois pas, et six secondes de
 * frappe dans une désignation (trois photos « Saisie ») suffisaient à
 * expulser « Dossier supprimé ». Le menu ne proposait plus que « Saisie,
 * Saisie, Saisie », et la suppression qu'on voulait rattraper était perdue.
 *
 * On retire donc d'abord une photo de frappe qui en suit une autre : ça ne
 * fait que fusionner deux rafales voisines en un seul cran, rien n'est
 * perdu. À défaut, une photo de frappe quelconque ; en dernier recours
 * seulement, le plus vieux geste. Jamais le sommet : c'est le cran
 * qu'« Annuler » va défaire.
 */
function retirerUnPas() {
  for (let i = 1; i < pile.length - 1; i++) {
    if (pile[i].quoi === 'Saisie' && pile[i - 1].quoi === 'Saisie') return pile.splice(i, 1)[0];
  }
  for (let i = 0; i < pile.length - 1; i++) {
    if (pile[i].quoi === 'Saisie') return pile.splice(i, 1)[0];
  }
  return pile.shift();
}

function degraisserLaPile() {
  if (pile.length > PILE_MAX) retirerUnPas();
  let poids = 0;
  for (const pas of pile) poids += pas.doc.length;
  while (pile.length > PILE_MINI && poids > PILE_OCTETS_MAX) {
    poids -= retirerUnPas().doc.length;
  }
}

/* Chaque onglet a son nom : c'est ce qui permet d'ignorer ses propres échos. */
const MOI_ONGLET = id('tab');
let canal = null;

/* --------------------------------------------------------------------------
   Démarrage
   -------------------------------------------------------------------------- */

/**
 * Charge l'état, ou en fabrique un neuf.
 * @param {object} recettes { neuf(), normaliser(etat) } — fournies par le
 *        domaine, pour que le magasin ne sache rien du métier.
 */
export async function charger(recettes) {
  S.mode = await base.demarrer();

  let doc = null;
  try { doc = await base.lireEtat(); }
  catch (e) { doc = null; }

  if (!doc || typeof doc !== 'object') doc = recettes.neuf();
  S.etat = recettes.normaliser(doc);
  S.pret = true;

  brancherCanal(recettes);
  brancherFermeture();
  return S.etat;
}

/* --------------------------------------------------------------------------
   Modifier
   -------------------------------------------------------------------------- */

/**
 * Applique un changement.
 * @param {string}   quoi     ce qui s'est passé, en français, pour le journal
 * @param {function} faire    reçoit l'état, le modifie sur place
 * @param {object}   [opts]   { annulable, journal, cible, silencieux }
 */
export function maj(quoi, faire, opts) {
  if (!S.etat) return null;
  const o = opts || {};

  /* Une modification sans libellé est un geste de saisie : une lettre tapée
     dans une désignation, un prix corrigé au clavier. Prendre une photo
     complète de l'état à chaque frappe ferait ramer l'outil sur téléphone dès
     que le garage a quelques centaines de dossiers — et le champ de saisie
     sait déjà annuler tout seul. On ne photographie que les gestes nommés,
     sauf si l'appelant demande explicitement le contraire. */
  /* Un geste nommé est toujours photographié. Un geste de saisie l'est aussi,
     mais au plus une fois par rafale : sans aucune photo, la pile gardait un
     instantané d'AVANT la saisie, et « Annuler » y revenait en bloc — le
     constat de l'atelier et les deux photos du turbo partaient avec l'étape
     qu'on voulait corriger. Mieux vaut reculer d'une rafale de frappe que
     l'effacer. */
  const rafale = !quoi && Date.now() - dernierePhoto > SAISIE_PHOTO_MS;
  const photographier = o.annulable === undefined ? (!!quoi || rafale) : o.annulable !== false;
  const avant = photographier ? JSON.stringify(S.etat) : null;
  if (avant) dernierePhoto = Date.now();

  let retour;
  try {
    retour = faire(S.etat);
  } catch (e) {
    /* Une modification qui casse en plein milieu laisse l'état à moitié écrit.
       On le remet exactement comme il était : mieux vaut ne rien faire que
       laisser un dossier sans client. */
    if (avant) { try { S.etat = JSON.parse(avant); } catch (e2) {} }
    console.error('[yatech] changement abandonné :', quoi, e);
    throw e;
  }

  if (avant) {
    pile.push({ quoi: quoi || 'Saisie', doc: avant });
    degraisserLaPile();
    pileRefaire.length = 0;    // on repart d'une nouvelle branche d'histoire
  }

  if (o.journal !== false && quoi) noter(quoi, o.cible);

  S.sale = true;
  planifierEcriture();
  if (!o.silencieux) prevenir({ quoi, cible: o.cible });
  return retour;
}

/** Une modification qui ne se journalise pas et ne s'annule pas : un filtre
 *  déplié, une colonne triée. Ça change l'état, pas le travail. */
export function majLegere(faire) {
  return maj(null, faire, { annulable: false, journal: false });
}

/** Une modification annulable dont on ne veut pas la trace au journal. */
export function majAnnulable(quoi, faire, opts) {
  return maj(quoi, faire, Object.assign({ annulable: true, journal: false }, opts));
}

/** Revenir en arrière d'un cran. */
export function annuler() {
  const pas = pile.pop();
  if (!pas) return null;
  pileRefaire.push({ quoi: pas.quoi, doc: JSON.stringify(S.etat) });
  try { S.etat = JSON.parse(pas.doc); }
  catch (e) { return null; }
  S.sale = true;
  planifierEcriture();
  prevenir({ quoi: 'annulation' });
  return pas.quoi;
}

/** Refaire ce qu'on vient d'annuler. */
export function refaire() {
  const pas = pileRefaire.pop();
  if (!pas) return null;
  pile.push({ quoi: pas.quoi, doc: JSON.stringify(S.etat) });
  try { S.etat = JSON.parse(pas.doc); }
  catch (e) { return null; }
  S.sale = true;
  planifierEcriture();
  prevenir({ quoi: 'répétition' });
  return pas.quoi;
}

export const peutAnnuler = () => pile.length > 0;
export const peutRefaire = () => pileRefaire.length > 0;
export const dernierGeste = () => (pile.length ? pile[pile.length - 1].quoi : null);

/** Remplace tout l'état : restauration d'une sauvegarde, import. */
export function remplacer(doc, recettes) {
  pile.length = 0;
  pileRefaire.length = 0;
  S.etat = recettes.normaliser(doc);
  S.sale = true;
  planifierEcriture();
  prevenir({ quoi: 'restauration' });
}

/* --------------------------------------------------------------------------
   Le journal — qui a fait quoi, et quand
   -------------------------------------------------------------------------- */

const JOURNAL_MAX = 3000;

export function noter(quoi, cible) {
  if (!S.etat) return;
  if (!Array.isArray(S.etat.journal)) S.etat.journal = [];
  S.etat.journal.push({
    id: id('j'),
    quand: Date.now(),
    qui: S.moi ? S.moi.id : null,
    quoi: String(quoi),
    cible: cible || null
  });
  /* Le journal ne doit pas grossir sans fin : au-delà, les plus vieilles
     lignes n'apprennent plus rien à personne. */
  if (S.etat.journal.length > JOURNAL_MAX) {
    S.etat.journal.splice(0, S.etat.journal.length - JOURNAL_MAX);
  }
}

/* --------------------------------------------------------------------------
   Écouter
   -------------------------------------------------------------------------- */

/** S'abonne aux changements. Rend la fonction qui désabonne. */
export function ecoute(fn) {
  auditeurs.add(fn);
  return () => auditeurs.delete(fn);
}

function prevenir(detail) {
  for (const fn of Array.from(auditeurs)) {
    try { fn(detail || {}); }
    catch (e) { console.error('[yatech] un écran a mal réagi au changement', e); }
  }
}

/* --------------------------------------------------------------------------
   Écriture
   On n'écrit pas à chaque frappe : on attend le calme. Mais on n'attend jamais
   quand l'onglet se ferme ou passe en arrière-plan — c'est là qu'on perd tout.
   -------------------------------------------------------------------------- */

let ecritureEnCours = null;
let echecSignale = false;
let relance = null;                       // la prochaine tentative après un échec
const RELANCE_APRES_ECHEC_MS = 15000;

/*
 * LE TEXTE QUI N'EST PAS ENCORE DANS L'ÉTAT.
 *
 * Un champ ne remonte sa valeur qu'au « change », c'est-à-dire quand il perd
 * le focus (voir ui/widgets.js). Tant que le curseur clignote dedans, ce qui
 * est tapé n'existe QUE dans le DOM : ni dans l'état, ni sur le disque. Un
 * repeint le reconstruit depuis l'état, donc vide, et sans un mot.
 *
 * Deux chemins tombaient dans ce trou :
 *
 *   - l'onglet qu'on balaie hors de l'écran sur un téléphone : « pagehide »
 *     enregistrait consciencieusement un état qui ne contenait pas les trois
 *     lignes de constat qu'on venait d'écrire ;
 *   - un autre onglet qui enregistre : on relisait sa version et on
 *     repeignait, et le textarea se reconstruisait vide.
 *
 * Vider le champ actif force le « change » — blur() le déclenche de façon
 * synchrone, donc le maj() part avant la suite. Savoir qu'une saisie est en
 * cours sert là où voler le focus serait pire que la staleté : couper le
 * clavier de quelqu'un en pleine phrase, c'est une autre façon de lui faire
 * perdre son texte.
 */
function champActif() {
  if (typeof document === 'undefined') return null;
  const a = document.activeElement;
  if (!a) return null;
  /* Seuls les champs où l'on TAPE gardent du texte hors de l'état. Une case
     à cocher, un bouton radio ou une liste remontent leur valeur tout de
     suite : les compter comme une saisie retenait le repeint de l'autre
     onglet sans rien protéger. */
  const estUnChamp = a.tagName === 'TEXTAREA' || a.isContentEditable
    || (a.tagName === 'INPUT' && !/^(checkbox|radio|button|submit|reset|file|range|color|image)$/i.test(a.type || ''));
  return estUnChamp ? a : null;
}

function viderLeChampActif() {
  const a = champActif();
  if (a && typeof a.blur === 'function') { try { a.blur(); } catch (e) { /* tant pis */ } }
}

const uneSaisieEstEnCours = () => !!champActif();

const planifierEcriture = attend(() => { ecrire(); }, 400);

export async function ecrire() {
  if (!S.etat || !S.sale) return true;
  if (ecritureEnCours) return ecritureEnCours;

  const doc = S.etat;
  S.sale = false;
  ecritureEnCours = base.ecrireEtat(doc)
    .then((ok) => {
      if (ok) {
        S.derniereEcriture = Date.now();
        echecSignale = false;
        /* La base a pu se fermer en cours de journée — Safari le fait quand
           l'onglet passe en arrière-plan, et un quota dépassé le fait aussi.
           L'écriture continue alors dans le tiroir de secours, en silence :
           le bandeau des réglages affirmait encore « tout est dans la base du
           navigateur » pendant que plus rien n'y allait. On le dit, une fois,
           au moment où ça arrive — c'est le moment où une sauvegarde compte. */
        if (base.enSecours() && S.mode !== 'secours') {
          S.mode = 'secours';
          prevenir({ quoi: 'passage en secours', grave: true });
        } else if (!base.enSecours() && S.mode === 'secours') {
          /* Et la base a répondu de nouveau : le bandeau des réglages ne doit
             pas continuer d'annoncer un secours qui n'en est plus un. */
          S.mode = 'base';
          prevenir({ quoi: 'retour en base' });
        }
        diffuser();
      } else {
        /* Rien n'est sur le disque : le travail est TOUJOURS en attente.
           ecrireEtat() ne lève pas quand la place manque, il rend false — et
           S.sale, remis à faux avant d'écrire, restait faux : plus aucune
           tentative, la fermeture de l'appli n'écrivait rien, et l'annonce
           d'un autre onglet relisait le disque par-dessus ce travail. */
        S.sale = true;
        if (!echecSignale) {
          echecSignale = true;
          /* Plus de place : il faut le dire, et fort. Continuer en silence,
             c'est laisser quelqu'un travailler une journée pour rien. */
          prevenir({ quoi: 'écriture impossible', grave: true });
        }
      }
      return ok;
    })
    .catch(() => { S.sale = true; return false; })
    .finally(() => {
      ecritureEnCours = null;
      /* Une modification arrivée PENDANT cette écriture a consommé le minuteur
         anti-rebond pour rien : ecrire() lui avait rendu la promesse en cours
         et personne ne la replanifiait. Elle restait en mémoire jusqu'au geste
         suivant — et si la tablette était verrouillée puis l'onglet tué avant,
         elle était perdue. On reprend donc la main ici. Après un échec, on
         espace : un disque plein ne se libère pas en 400 ms, et retenter sans
         cesse ferait ramer l'outil pour rien. Un seul minuteur à la fois. */
      clearTimeout(relance);
      if (S.sale) {
        if (echecSignale) relance = setTimeout(planifierEcriture, RELANCE_APRES_ECHEC_MS);
        else planifierEcriture();
      }
    });

  return ecritureEnCours;
}

/** Force l'écriture immédiate et attend qu'elle soit finie. */
export async function ecrireMaintenant() {
  planifierEcriture.annule();
  /* Ce qui est encore sous le curseur fait partie de ce qu'on enregistre. */
  viderLeChampActif();
  /* Et il faut attendre l'écriture en vol : sinon ecrire() rend la promesse de
     l'état PRÉCÉDENT, et l'appelant — une restauration de sauvegarde, par
     exemple — croit avoir enregistré ce qu'il vient de poser. */
  if (ecritureEnCours) { try { await ecritureEnCours; } catch (e) { /* on réessaie */ } }
  S.sale = true;
  return ecrire();
}

function brancherFermeture() {
  /* `pagehide` et `visibilitychange` sont les seuls signaux fiables sur
     téléphone : `beforeunload` ne se déclenche pas quand on balaie l'appli
     hors de l'écran. */
  const vite = () => {
    /* D'abord faire entrer dans l'état ce qui n'est encore que dans le champ :
       sinon on enregistre une version sans le texte qu'on vient d'écrire. */
    viderLeChampActif();
    if (!S.sale) return;
    planifierEcriture.annule();
    /* Une écriture déjà en vol fait attendre celle-ci : ecrire() rend sa
       promesse, et le document courant ne part qu'à la fin. Or elle peut
       durer plusieurs secondes — la base fermée, sa réouverture qui ne
       répond plus — et la page est gelée bien avant : le dernier geste
       n'était nulle part. On le met donc tout de suite dans le tiroir de
       secours. Sa date est plus récente que celle de l'écriture en vol (db.js
       date à l'entrée) : au redémarrage, c'est lui qui gagne, à moins que la
       base n'ait reçu mieux depuis. */
    if (ecritureEnCours) base.ecrireSecours(S.etat);
    ecrire();
  };
  window.addEventListener('pagehide', vite);
  window.addEventListener('beforeunload', vite);
  document.addEventListener('visibilitychange', () => { if (document.hidden) vite(); });
}

/* --------------------------------------------------------------------------
   Plusieurs onglets ouverts
   La secrétaire garde le planning d'un côté et une fiche client de l'autre. Un
   changement d'un côté doit se voir de l'autre, sans recharger la page.
   -------------------------------------------------------------------------- */

function brancherCanal(recettes) {
  if (typeof BroadcastChannel === 'undefined') return;
  try { canal = new BroadcastChannel('yatech'); }
  catch (e) { return; }

  canal.onmessage = async (e) => {
    const m = e.data;
    if (!m || m.onglet === MOI_ONGLET) return;
    if (m.type !== 'ecrit') return;
    /* Un autre onglet a enregistré : on relit plutôt que de deviner. On ne
       recharge pas si on a soi-même des changements en attente — ce serait les
       écraser ; ils partiront d'abord, et l'autre onglet relira à son tour. */
    if (S.sale || ecritureEnCours) return;
    /* On relit TOUJOURS l'état, même quand quelqu'un écrit dans un champ.
       Ne pas relire du tout, c'était garder un document périmé que le geste
       suivant réécrivait en entier par-dessus celui de l'autre onglet : son
       travail disparaissait du disque, puis de son propre écran. Un curseur
       resté dans une recherche suffisait. Le texte du champ, lui, n'est pas
       dans l'état : son « change », au blur, s'appliquera au document frais
       (les gestes retrouvent leur cible par identifiant).
       Limite connue : un éditeur qui garde une référence à l'ancien état
       (l'éditeur de lignes d'un dossier ou d'un devis) réécrit son tableau
       entier au blur ; une modification des MÊMES lignes faite dans l'autre
       onglet serait alors écrasée. C'est un conflit sur une seule fiche, pas
       sur tout le garage. */
    try {
      const doc = await base.lireEtat();
      /* Une modification locale a pu arriver pendant la lecture : elle
         passe d'abord, l'autre onglet relira à son tour. */
      if (!doc || S.sale || ecritureEnCours) return;
      S.etat = recettes.normaliser(doc);
      pile.length = 0;          // l'histoire locale ne colle plus
      pileRefaire.length = 0;
    } catch (err) { return; /* on garde ce qu'on a */ }
    /* Seul le REPEINT attend : il reconstruirait le champ depuis l'état, donc
       vide, et couperait le clavier en pleine phrase. */
    repeintEnAttente = true;
    repeindreSiLibre();
  };

  /* Quand repeindre ? Pas au premier « focusout » : il part au mousedown, et
     un repeint glissé entre mousedown et mouseup remplace le bouton visé —
     le clic est avalé, un « Valider » ne valide rien. Et pas pendant un Tab
     vers l'élément suivant : on le reconstruirait sous le curseur, et le
     focus retomberait sur la page. On attend donc que le doigt ou la souris
     soit relevé, qu'aucun champ de saisie n'ait le focus, et que personne ne
     navigue au clavier ; tant que ce n'est pas le cas, on reste en attente.
     L'état, lui, est déjà frais : seul l'affichage patiente. */
  const plusTard = () => { if (repeintEnAttente) setTimeout(repeindreSiLibre, 0); };
  document.addEventListener('pointerdown', () => { pointeurEnfonce = true; }, true);
  document.addEventListener('pointerup', () => { pointeurEnfonce = false; plusTard(); }, true);
  document.addEventListener('pointercancel', () => { pointeurEnfonce = false; plusTard(); }, true);
  document.addEventListener('focusout', plusTard, true);
}

let repeintEnAttente = false;
let pointeurEnfonce = false;

/* Un élément atteint au clavier (Tab) : le reconstruire lui ôterait le focus. */
function focusAuClavier() {
  if (typeof document === 'undefined') return false;
  const a = document.activeElement;
  if (!a || a === document.body || a === document.documentElement) return false;
  try { return a.matches(':focus-visible'); } catch (e) { return false; }
}

function repeindreSiLibre() {
  if (!repeintEnAttente || pointeurEnfonce || uneSaisieEstEnCours() || focusAuClavier()) return;
  repeintEnAttente = false;
  prevenir({ quoi: 'ailleurs' });
}

function diffuser() {
  if (!canal) return;
  try { canal.postMessage({ type: 'ecrit', onglet: MOI_ONGLET, quand: Date.now() }); }
  catch (e) { /* canal fermé : sans importance */ }
}

/* --------------------------------------------------------------------------
   Raccourcis de lecture
   -------------------------------------------------------------------------- */

/** Une collection, toujours un tableau même si l'état est incomplet. */
export function liste(nom) {
  const v = S.etat ? S.etat[nom] : null;
  return Array.isArray(v) ? v : [];
}

/** Un élément par son identifiant. */
export function trouve(nom, identifiant) {
  if (!identifiant) return null;
  return liste(nom).find(x => x.id === identifiant) || null;
}

/** Ajoute un élément à une collection et rend l'élément posé. */
export function ajoute(nom, objet, quoi) {
  return maj(quoi || 'ajout', (e) => {
    if (!Array.isArray(e[nom])) e[nom] = [];
    e[nom].push(objet);
    return objet;
  }, { cible: { type: nom, id: objet.id } });
}

/** Modifie un élément : `change('clients', id, {tel: '06…'})`. */
export function change(nom, identifiant, champs, quoi) {
  return maj(quoi || 'modification', (e) => {
    const x = (e[nom] || []).find(o => o.id === identifiant);
    if (!x) return null;
    Object.assign(x, typeof champs === 'function' ? champs(x) : champs);
    x.maj = Date.now();
    return x;
  }, { cible: { type: nom, id: identifiant } });
}

/** Retire un élément. */
export function retire(nom, identifiant, quoi) {
  return maj(quoi || 'suppression', (e) => {
    const i = (e[nom] || []).findIndex(o => o.id === identifiant);
    if (i < 0) return false;
    e[nom].splice(i, 1);
    return true;
  }, { cible: { type: nom, id: identifiant } });
}

/** Une copie franche de l'état, pour l'exporter sans risquer de le modifier. */
export const instantane = () => copie(S.etat);
