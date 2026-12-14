/* ==========================================================================
   YATECH — la mémoire des prestations
   --------------------------------------------------------------------------
   Ce que l'outil apprend en regardant travailler le garage, pour finir par
   faire les devis tout seul.

   L'IDÉE, DITE SIMPLEMENT.

   Une vidange sur un Clio 1.5 dCi, c'est 4,5 litres de 5W30, un filtre à
   huile Purflux LS867B et, une fois sur deux, un filtre à air. Le garage le
   sait par cœur — et le retape à chaque fois. L'outil, lui, peut le relire
   dans les dossiers déjà rendus : il voit quelles pièces sont parties avec
   quelle prestation, sur quel moteur, en quelle quantité et à quel prix. Au
   bout de quelques vidanges sur ce moteur, il n'a plus besoin qu'on le lui
   dise.

   D'OÙ IL APPREND.

   Uniquement de ce qui a été vraiment fait : un dossier RENDU, ou un dossier
   dont la facture est partie. Un devis refusé n'apprend rien ; un brouillon
   non plus. Et quand une facture existe, ce sont SES lignes qui comptent :
   c'est ce qui a été facturé, donc ce qui a été fait.

   Rien n'est stocké à part. La mémoire est RECALCULÉE à partir de
   l'historique à chaque fois qu'on la consulte : pas de seconde vérité qui
   dériverait de la première, pas de migration, et un dossier corrigé après
   coup corrige aussitôt ce que l'outil en a retenu. Trois mille dossiers se
   relisent en quelques millisecondes.

   PAR QUOI IL RECONNAÎT UN MOTEUR, du plus sûr au plus vague :

     code      le code moteur (K9K, CAGA, DV6FC) — c'est lui qui décide des
               pièces, et deux marques différentes peuvent le partager ;
     moteur    la marque, la motorisation et l'énergie ;
     modele    la marque, le modèle et l'énergie ;
     tous      n'importe quel véhicule : on sait alors QUELLES SORTES de
               pièces il faut (de l'huile, un filtre à huile), pas lesquelles.

   COMMENT IL RATTACHE UNE PIÈCE À UNE PRESTATION.

   Une ligne de pièce qui dit `pour` (la ligne de prestation qu'elle sert)
   est rattachée à celle-là. Sinon, à la prestation écrite juste au-dessus
   d'elle — c'est ainsi qu'on rédige : la vidange, puis son huile et son
   filtre. Et comme une pièce n'est retenue que si elle revient dans la
   moitié au moins des fois où la prestation a été faite, un rattachement
   de travers une fois ne fait pas une habitude.

   CE QU'IL DIT DE LUI-MÊME, sur chaque ligne :

     sûr          fait au moins `seuil` fois sur ce moteur, avec cette pièce,
                  et un prix récent ;
     à relire     déjà vu, mais pas assez, ou sur un moteur voisin, ou à un
                  prix qui a vieilli ;
     à compléter  on sait quelle SORTE de pièce il faut, pas laquelle pour ce
                  moteur. La ligne part sans référence et le dit.

   CE QU'IL NE FAIT PAS, et le dit : il ne va pas chercher de prix sur
   internet, et il ne remplit pas le panier d'un fournisseur. Un outil qui
   vit dans le navigateur, sans serveur, ne peut ni l'un ni l'autre. Ses prix
   viennent du stock — y compris des références qu'on y a importées depuis le
   tarif d'un distributeur — et de ce que le garage a déjà facturé.
   ========================================================================== */

import { nombre, nu, cts, JOUR } from '../core/util.js';
import { CONFIANCES, codeMoteurNet } from './schema.js';
import { contexte, prixPrestation, prixPiece } from './calculs.js';
import { reservations } from './selecteurs.js';

/* ==========================================================================
   RECONNAÎTRE UN MOTEUR
   ========================================================================== */

export const NIVEAUX = {
  code:   { nom: 'ce code moteur',  rang: 0 },
  moteur: { nom: 'cette motorisation', rang: 1 },
  modele: { nom: 'ce modèle',       rang: 2 },
  tous:   { nom: 'tous les véhicules', rang: 3 }
};

const net = (s) => nu(s).replace(/[^a-z0-9.]+/g, ' ').trim();

/**
 * Les signatures d'un véhicule, de la plus précise à la plus vague.
 * Une signature absente (pas de code moteur) n'est simplement pas rendue.
 * @returns {object[]} [{ niveau, cle, nom }]
 */
export function signaturesDe(v) {
  if (!v) return [{ niveau: 'tous', cle: 'tous', nom: 'tous les véhicules' }];
  const sigs = [];
  const code = codeMoteurNet(v.codeMoteur);
  if (code) sigs.push({ niveau: 'code', cle: 'code:' + net(code), nom: 'le moteur ' + code });

  const marque = net(v.marque);
  const energie = net(v.energie);
  const motorisation = net(v.motorisation);
  if (marque && motorisation) {
    sigs.push({ niveau: 'moteur', cle: 'moteur:' + [marque, motorisation, energie].join('|'),
      nom: [v.marque, v.motorisation].filter(Boolean).join(' ') });
  }
  const modele = net(v.modele);
  if (marque && modele) {
    sigs.push({ niveau: 'modele', cle: 'modele:' + [marque, modele, energie].join('|'),
      nom: [v.marque, v.modele].filter(Boolean).join(' ') });
  }
  sigs.push({ niveau: 'tous', cle: 'tous', nom: 'tous les véhicules' });
  return sigs;
}

/* ==========================================================================
   LA SORTE D'UNE PIÈCE
   Pour savoir, d'un moteur à l'autre, qu'un « Filtre à huile Purflux LS867B »
   et un « Filtre huile Mann W712/95 » sont la même SORTE de pièce. Une liste
   de mots du métier, la plus longue d'abord : « filtre à huile » avant
   « huile », sinon tout filtre à huile deviendrait de l'huile.
   ========================================================================== */

const SORTES = [
  ['filtre a huile de boite', 'Filtre de boîte'], ['filtre de boite', 'Filtre de boîte'],
  ['filtre a huile', 'Filtre à huile'], ['filtre huile', 'Filtre à huile'],
  ['filtre a air', 'Filtre à air'], ['filtre air', 'Filtre à air'],
  ['filtre habitacle', 'Filtre d’habitacle'], ['filtre pollen', 'Filtre d’habitacle'],
  ['filtre a carburant', 'Filtre à carburant'], ['filtre a gasoil', 'Filtre à carburant'],
  ['filtre gasoil', 'Filtre à carburant'], ['filtre carburant', 'Filtre à carburant'],
  ['filtre a gazole', 'Filtre à carburant'], ['filtre gazole', 'Filtre à carburant'],
  ['filtre go', 'Filtre à carburant'],
  ['filtre a essence', 'Filtre à carburant'],
  ['kit distribution', 'Kit de distribution'], ['kit de distribution', 'Kit de distribution'],
  ['courroie accessoire', 'Courroie d’accessoires'], ['courroie d accessoires', 'Courroie d’accessoires'],
  ['pompe a eau', 'Pompe à eau'],
  ['kit embrayage', 'Kit d’embrayage'], ['kit d embrayage', 'Kit d’embrayage'],
  /* L'avant et l'arrière sont deux pièces : les confondre, c'était garder
     une seule paire de plaquettes sur un freinage complet. */
  ['plaquettes avant', 'Plaquettes avant'], ['plaquettes arriere', 'Plaquettes arrière'],
  ['disques avant', 'Disques avant'], ['disques arriere', 'Disques arrière'],
  ['amortisseurs avant', 'Amortisseurs avant'], ['amortisseurs arriere', 'Amortisseurs arrière'],
  ['balais avant', 'Balais avant'], ['balais arriere', 'Balais arrière'],
  ['plaquettes', 'Plaquettes'], ['disques', 'Disques'],
  ['liquide de frein', 'Liquide de frein'], ['liquide de refroidissement', 'Liquide de refroidissement'],
  ['bougies de prechauffage', 'Bougies de préchauffage'],
  ['bougies d allumage', 'Bougies d’allumage'], ['bougies', 'Bougies'],
  ['joint de vidange', 'Joint de vidange'], ['bouchon de vidange', 'Bouchon de vidange'],
  ['balais', 'Balais d’essuie-glace'], ['batterie', 'Batterie'],
  ['amortisseurs', 'Amortisseurs'],
  /* L'huile de boîte ou de pont n'est pas de l'huile moteur : avant
     « huile », sinon une vidange de boîte prenait la place de l'huile. */
  ['huile de boite', 'Huile de boîte'], ['huile boite', 'Huile de boîte'], ['huile bva', 'Huile de boîte'],
  ['huile de pont', 'Huile de pont'], ['huile pont', 'Huile de pont'],
  ['huile moteur', 'Huile moteur'], ['huile', 'Huile moteur'], ['additif', 'Additif']
];

/* Ce que l'atelier écrit et que le lexique ne doit pas avoir à prévoir mot à
   mot : les abréviations (« AV », « AR », « arr. »), le singulier, et « de
   frein » entre la pièce et son côté. */
const ECRITURES = [
  [/\bav\b/g, 'avant'], [/\b(ar|arr)\b/g, 'arriere'],
  [/\bplaquette\b/g, 'plaquettes'], [/\bdisque\b/g, 'disques'],
  [/\bamortisseur\b/g, 'amortisseurs'], [/\bbalai\b/g, 'balais'], [/\bbougie\b/g, 'bougies'],
  [/\b(plaquettes|disques) de frein\b/g, '$1'], [/\bbalais (d )?essuie glaces?\b/g, 'balais'],
  [/\bboite de vitesses?\b/g, 'boite'], [/\bboite auto(matique)?\b/g, 'boite']
];

/** La sorte d'une pièce d'après son libellé, ou null si on ne la reconnaît pas. */
export function sorteDe(libelle) {
  let n = nu(libelle).replace(/[^a-z0-9]+/g, ' ').trim();
  for (const [motif, par] of ECRITURES) n = n.replace(motif, par);
  const t = ' ' + n + ' ';
  for (const [motif, nom] of SORTES) {
    if (t.includes(' ' + motif + ' ')) return nom;
  }
  return null;
}

/* ==========================================================================
   APPRENDRE
   ========================================================================== */

const estPrestation = (l) => l && (l.type === 'mo' || l.type === 'forfait' || l.type === 'electro');

/* Ce que l'outil écrit quand il sait QUELLE pièce il faut mais pas LAQUELLE
   pour ce moteur. Une telle ligne, laissée telle quelle jusqu'à la livraison,
   n'apprend rien : la retenir, ce serait apprendre à l'outil sa propre
   question, et la lui reposer comme une réponse au dossier suivant. */
export const A_TROUVER = ' — référence à trouver pour ce moteur';
const estUneQuestion = (l) => !net(l.ref) && String(l.libelle || '').includes(A_TROUVER);

const estPiece = (l) => l && l.type === 'piece' && !estUneQuestion(l);

/**
 * La clé d'une prestation sur une ligne.
 *
 * Son identifiant de catalogue quand elle l'a ; sinon son CODE, ramené à la
 * prestation qui le porte. Une ligne tapée à la main, reprise d'un vieil
 * export ou recopiée d'un devis porte souvent le code « MEC-01 » sans
 * l'identifiant : l'ignorer, ce serait ne rien apprendre de la moitié de
 * l'historique.
 */
function clePrestationDe(parCode) {
  return (l) => {
    if (l.prestationId) return 'p:' + l.prestationId;
    const id = parCode.get(net(l.ref));
    return id ? 'p:' + id : null;
  };
}

/** La clé d'une pièce : sa référence si elle en a une, sinon son libellé. */
function clePiece(l) {
  const ref = net(l.ref);
  if (ref) return 'r:' + ref;
  const lib = net(l.libelle);
  return lib ? 'l:' + lib : null;
}

/**
 * Les dossiers dont on a le droit d'apprendre, avec les lignes qui comptent.
 *
 * Un dossier enseigne quand le travail a été FAIT : facturé, ou rendu après
 * un accord. Un devis refusé ou périmé, puis la voiture rendue, n'enseigne
 * rien — sinon chaque refus rangé comptait comme une distribution de plus, au
 * prix d'il y a un an recopié dans le devis, et ce vieux prix devenait
 * « sûr ». Une demande de prix restée sans accord n'enseigne rien non plus.
 */
export function dossiersQuiEnseignent(etat) {
  const factures = new Map((etat.factures || []).map(f => [f.id, f]));
  const devisPar = new Map();
  for (const dv of etat.devis || []) {
    if (!devisPar.has(dv.dossierId)) devisPar.set(dv.dossierId, []);
    devisPar.get(dv.dossierId).push(dv);
  }
  const vus = [];
  for (const d of etat.dossiers || []) {
    const f = d.factureId ? factures.get(d.factureId) : null;
    const facturee = !!f && f.statut !== 'attente';
    if (!facturee) {
      if (d.etape !== 'livre' || d.demandeDePrix) continue;
      const devis = devisPar.get(d.id) || [];
      if (devis.length && !devis.some(x => x.statut === 'accepte')) continue;
    }
    const lignes = Array.isArray(facturee && f.lignes) ? f.lignes
      : (Array.isArray(d.lignes) ? d.lignes : []);
    if (!lignes.length) continue;
    vus.push({ dossier: d, lignes, quand: (facturee && f.emiseLe) || d.sortie || d.maj || d.cree || 0 });
  }
  return vus;
}

/**
 * Relit l'historique et rend ce que l'outil en sait.
 *
 * @param {object} etat
 * @param {Iterable} [seulement]  les prestations (identifiants) qui intéressent :
 *                                le reste de l'historique n'est pas relu
 * @returns {Map} cle de recette → {
 *   niveau, signature, prestationCle, fois:Set(dossierIds),
 *   temps:[{ qte, quand }]                 heures facturées, pour la main-d'œuvre au temps
 *   pieces: Map(clePiece → {
 *     ref, libelle, sorte, unite, pieceId,
 *     fois:Set(dossierIds), qtes:[], prix:[{ prixHT, grille, quand }],
 *     achats:[], fournisseurs:Map(id → n)
 *   })
 * }
 */
export function apprendre(etat, seulement) {
  const vehicules = new Map((etat.vehicules || []).map(v => [v.id, v]));
  const clients = new Map((etat.clients || []).map(c => [c.id, c]));
  const r = etat.reglages || {};
  const index = new Map();
  const parCode = new Map((etat.prestations || []).filter(p => p.code)
    .map(p => [net(p.code), p.id]));
  const clePrestation = clePrestationDe(parCode);

  /* Cinq ans de garage, c'est quatre mille dossiers : relus en entier à
     chaque ouverture de fiche, ils figeaient l'écran du téléphone deux
     secondes. Deux économies, sans rien changer à ce qui est appris :
       - on ne relit que les prestations qu'on cherche, quand on le dit ;
       - ce qui ne dépend que de la ligne (sa clé, sa sorte) se calcule une
         fois par ligne, et pas une fois par niveau de moteur. Les libellés et
         les véhicules se répètent : leur lecture est retenue. */
  const filtre = seulement
    ? new Set(Array.from(seulement, x => (String(x).startsWith('p:') ? String(x) : 'p:' + x)))
    : null;
  const sortes = new Map();
  const sorteVite = (libelle) => {
    const k = String(libelle || '');
    if (!sortes.has(k)) sortes.set(k, sorteDe(k));
    return sortes.get(k);
  };
  const signatures = new Map();
  const signaturesVite = (vehiculeId) => {
    if (!signatures.has(vehiculeId)) signatures.set(vehiculeId, signaturesDe(vehicules.get(vehiculeId) || null));
    return signatures.get(vehiculeId);
  };

  for (const { dossier, lignes, quand } of dossiersQuiEnseignent(etat)) {
    /* Les lignes de prestation, dans l'ordre où elles sont écrites, avec leur
       clé lue une seule fois. */
    const cles = new Map();
    for (const l of lignes) if (estPrestation(l)) { const k = clePrestation(l); if (k) cles.set(l, k); }
    if (!cles.size) continue;
    if (filtre && !Array.from(cles.values()).some(k => filtre.has(k))) continue;
    const prestations = Array.from(cles.keys());

    /* Chaque pièce est rattachée à une prestation : par `pour` si la ligne le
       dit, sinon à la prestation écrite juste au-dessus, sinon à la première. */
    const rattachees = new Map(prestations.map(p => [p.id, []]));
    /* Une prestation rendue avec une question restée sans réponse (« huile
       moteur — référence à trouver ») ne dit pas ce qui a été monté : on n'en
       retient rien. Sinon l'outil apprendrait « une vidange sur ce moteur, ça
       se fait sans huile », et le devis suivant partirait sans elle. */
    const douteuses = new Set();
    let courante = null;
    for (const l of lignes) {
      if (cles.has(l)) { courante = l; continue; }
      if (!l || l.type !== 'piece') continue;
      const cible = (l.pour && rattachees.has(l.pour)) ? l.pour
        : (courante ? courante.id : prestations[0].id);
      if (estUneQuestion(l)) { douteuses.add(cible); continue; }
      const cle = clePiece(l);
      if (!cle) continue;
      const sorte = sorteVite(l.libelle);
      rattachees.get(cible).push({
        l, cle, sorte, cleSorte: sorte ? 's:' + nu(sorte) : null,
        qte: nombre(l.qte, 1), prixHT: nombre(l.prixHT, 0), prixAchat: nombre(l.prixAchat, 0)
      });
    }

    const sigs = signaturesVite(dossier.vehiculeId);
    const grille = contexte(r, clients.get(dossier.clientId) || null).grille;

    for (const p of prestations) {
      if (douteuses.has(p.id)) continue;
      const cleP = cles.get(p);
      if (filtre && !filtre.has(cleP)) continue;
      const pieces = rattachees.get(p.id);
      for (const sig of sigs) {
        const cle = sig.cle + '§' + cleP;
        let rec = index.get(cle);
        if (!rec) {
          rec = { niveau: sig.niveau, signature: sig.cle, nom: sig.nom, prestationCle: cleP,
            prestationId: cleP.slice(2), fois: new Set(), temps: [], pieces: new Map() };
          index.set(cle, rec);
        }
        if (rec.fois.has(dossier.id)) continue;   // une prestation écrite deux fois : une seule leçon
        rec.fois.add(dossier.id);
        if (p.type === 'mo' && p.unite === 'h') rec.temps.push({ qte: nombre(p.qte, 0), quand });

        const generique = sig.niveau === 'tous';
        for (const x of pieces) {
          const l = x.l;
          /* Au niveau « tous », on retient la SORTE, pas la référence : un
             filtre de Clio ne dit rien du filtre d'une 308. */
          const cleL = generique ? x.cleSorte : x.cle;
          if (!cleL) continue;
          let o = rec.pieces.get(cleL);
          if (!o) {
            o = { cle: cleL, ref: generique ? '' : (l.ref || ''),
              libelle: generique ? x.sorte : l.libelle, sorte: x.sorte,
              unite: l.unite || 'u', pieceId: generique ? null : (l.pieceId || null),
              fois: new Set(), quands: new Map(), qtes: [], prix: [], achats: [], fournisseurs: new Map() };
            rec.pieces.set(cleL, o);
          }
          if (o.fois.has(dossier.id)) continue;
          o.fois.add(dossier.id);
          o.quands.set(dossier.id, quand);
          o.qtes.push(x.qte);
          if (x.prixHT > 0) o.prix.push({ prixHT: x.prixHT, grille, quand });
          if (x.prixAchat > 0) o.achats.push({ prix: x.prixAchat, quand });
          if (l.fournisseurId) o.fournisseurs.set(l.fournisseurId, (o.fournisseurs.get(l.fournisseurId) || 0) + 1);
          if (!o.pieceId && l.pieceId && !generique) o.pieceId = l.pieceId;
          /* Le libellé le plus récent l'emporte : c'est celui qu'on écrit
             aujourd'hui. */
          if (!generique && quand >= (o.dernier || 0)) { o.libelle = l.libelle; o.dernier = quand; }
        }
      }
    }
  }
  return index;
}

/* ==========================================================================
   PROPOSER
   ========================================================================== */

const mediane = (l) => {
  const t = (l || []).filter(x => Number.isFinite(x)).slice().sort((a, b) => a - b);
  if (!t.length) return 0;
  const m = Math.floor(t.length / 2);
  return t.length % 2 ? t[m] : (t[m - 1] + t[m]) / 2;
};

const RANG_CONFIANCE = { sur: 0, probable: 1, a_completer: 2 };
const pire = (a, b) => (RANG_CONFIANCE[a] >= RANG_CONFIANCE[b] ? a : b);

/** Le réglage des devis automatiques, toujours sous une forme sûre. */
export function reglageAuto(etat) {
  const da = (etat.reglages && etat.reglages.devisAuto) || {};
  return {
    niveau: da.niveau === 'seul_si_sur' ? 'seul_si_sur' : 'je_valide',
    seuil: Math.max(1, Math.round(nombre(da.seuil, 3)) || 3),
    ageMaxJours: Math.max(7, Math.round(nombre(da.ageMaxJours, 120)) || 120)
  };
}

/** La pièce du stock qui correspond à une référence, si elle y est. */
function pieceDuStock(etat, o) {
  const pieces = etat.pieces || [];
  if (o.pieceId) {
    const p = pieces.find(x => x.id === o.pieceId && !x.archive);
    if (p) return p;
  }
  const ref = net(o.ref);
  if (!ref) return null;
  return pieces.find(x => !x.archive && (net(x.ref) === ref || net(x.refFabricant) === ref)) || null;
}

/**
 * Le prix d'une pièce pour CE client, et d'où il vient.
 *
 * Le stock d'abord, mais seulement quand il porte un VRAI prix de vente pour
 * cette grille : sans lui, le stock ne sait proposer que « prix d'achat +
 * marge », ce qui n'est pas un prix qu'on a jamais demandé à personne. Il
 * passe alors après ce que le garage a réellement facturé — sur la même
 * grille d'abord, sur l'autre ensuite — et n'est jamais « sûr ».
 */
function prixDe(etat, o, piece, ctx, ageMaxJours) {
  if (piece) {
    const vente = ctx.pro ? (nombre(piece.prixVentePro) || nombre(piece.prixVente)) : nombre(piece.prixVente);
    if (vente > 0) return { prix: prixPiece(piece, ctx), source: 'stock', aRevoir: false, quand: Date.now() };
  }
  const memeGrille = o.prix.filter(x => x.grille === ctx.grille);
  const liste = (memeGrille.length ? memeGrille : o.prix).slice().sort((a, b) => b.quand - a.quand);
  if (!liste.length) {
    const marge = piece ? prixPiece(piece, ctx) : 0;
    return marge > 0
      ? { prix: marge, source: 'marge', aRevoir: true, quand: 0 }
      : { prix: 0, source: 'aucun', aRevoir: true, quand: 0 };
  }
  const dernier = liste[0];
  const vieux = Date.now() - dernier.quand > ageMaxJours * JOUR;
  return {
    prix: dernier.prixHT,
    source: memeGrille.length ? 'historique' : 'autre_grille',
    aRevoir: vieux || !memeGrille.length,
    quand: dernier.quand
  };
}

/**
 * Ce qui reste VRAIMENT au stock : la quantité en rayon, moins ce que les
 * dossiers ouverts y ont déjà pris sans l'avoir encore sorti. Sans cette
 * soustraction, le même bidon d'huile était promis à trois clients, et
 * aucun des trois devis ne le mettait au panier.
 */
export function stockDisponible(etat) {
  const pris = reservations(etat);
  const m = new Map();
  for (const p of etat.pieces || []) {
    if (p.archive) continue;
    m.set(p.id, nombre(p.qte, 0) - nombre(pris.get(p.id), 0));
  }
  return m;
}

/** Le fournisseur le plus souvent utilisé pour cette pièce. */
function fournisseurDe(o, piece) {
  if (piece && piece.fournisseurId) return piece.fournisseurId;
  let meilleur = null, n = 0;
  for (const [id, k] of o.fournisseurs) if (k > n) { meilleur = id; n = k; }
  return meilleur;
}

/**
 * Ce que l'outil propose pour UNE prestation sur UN véhicule.
 *
 * @param {object} etat
 * @param {object} vehicule
 * @param {string} prestationId
 * @param {object} ctx       le contexte de prix du client
 * @param {Map}   [index]    la mémoire déjà relue, pour ne pas la relire à
 *                           chaque prestation d'un même devis
 * @param {Map}   [stock]    ce qui reste au stock (voir stockDisponible) ; ce
 *                           que cette prestation y prend en est déduit, pour
 *                           que la suivante du même devis ne le reprenne pas
 * @returns {object} {
 *   prestation, ligne,                    la ligne de prestation à poser
 *   pieces: [{ ligne, confiance, source, explication, enStock, fournisseurId }],
 *   confiance, niveau, fois, explication
 * }
 */
export function proposer(etat, vehicule, prestationId, ctx, index, stock) {
  const presta = (etat.prestations || []).find(p => p.id === prestationId) || null;
  if (!presta) return null;
  const c = ctx || contexte(etat.reglages || {});
  const regl = reglageAuto(etat);
  const memoire = index || apprendre(etat, [prestationId]);
  const dispo = stock || stockDisponible(etat);
  const cleP = 'p:' + presta.id;
  const sigs = signaturesDe(vehicule);

  /* Quelle recette suivre ? La plus précise qui ait été vue ASSEZ souvent ;
     à défaut, la plus précise qui ait été vue une fois. Un code moteur
     rencontré une seule fois ne doit pas masquer la même motorisation faite
     cinq fois : les cinq disent mieux ce qu'il faut que la seule. */
  const trouvees = sigs.map(sig => memoire.get(sig.cle + '§' + cleP)).filter(x => x && x.fois.size);
  const rec = trouvees.find(x => (x.niveau === 'code' || x.niveau === 'moteur')
    && x.fois.size >= regl.seuil) || trouvees[0] || null;

  /* Mais la motorisation ne dit pas tout : sous « 1.5 dCi 90 » vivent le K9K
     608 et le K9K 612, qui ne prennent pas le même filtre. Quand la voiture
     porte un code moteur et qu'on suit la recette de la motorisation, rien
     n'est « sûr » — et ce que CE code a déjà reçu passe avant, sorte par
     sorte. */
  const aUnCode = !!codeMoteurNet(vehicule && vehicule.codeMoteur);
  const exact = !!rec && (rec.niveau === 'code' || (rec.niveau === 'moteur' && !aUnCode));
  const recCode = rec && rec.niveau === 'moteur' && aUnCode
    ? trouvees.find(x => x.niveau === 'code') || null : null;

  /* --- la ligne de prestation elle-même ---------------------------------- */
  const auTemps = presta.type === 'mo' && nombre(presta.prixHT) === 0 && nombre(presta.temps) > 0;
  const ligne = {
    type: presta.type === 'piece' ? 'piece' : (presta.type === 'electro' ? 'electro'
      : (presta.type === 'forfait' ? 'forfait' : 'mo')),
    ref: presta.code || '', libelle: presta.libelle, detail: presta.detail || '',
    qte: 1, unite: presta.type === 'mo' ? 'h' : 'u',
    prixHT: prixPrestation(presta, c), remise: nombre(c.remiseClient, 0),
    horsRoute: !!presta.horsRoute, prestationId: presta.id
  };
  let explicationTemps = '';
  if (auTemps) {
    ligne.qte = nombre(presta.temps, 1);
    ligne.prixHT = c.taux;
    /* Le temps réellement facturé sur ce moteur, quand on l'a vu assez
       souvent : un kit de distribution sur un 2.0 TDI ne prend pas le temps
       du catalogue. */
    if (rec && rec.niveau !== 'tous' && rec.niveau !== 'modele' && rec.temps.length >= regl.seuil) {
      const t = mediane(rec.temps.map(x => x.qte));
      if (t > 0) {
        ligne.qte = t;
        explicationTemps = 'temps habituel sur ' + rec.nom + ' : ' + String(t).replace('.', ',') + ' h';
      }
    }
  }

  if (!rec) {
    return {
      prestation: presta, ligne, pieces: [], suggestions: [], confiance: 'a_completer', niveau: null, fois: 0,
      explication: 'Jamais faite dans ce garage : seule la prestation est posée.',
      explicationTemps
    };
  }

  /* --- les pièces ---------------------------------------------------------
     Deux cercles, parce qu'une vidange n'est pas un tout-ou-rien :

       - ce qui est fait PRESQUE TOUJOURS (trois fois sur quatre au moins)
         entre dans le devis : l'huile, le filtre à huile ;
       - ce qui est fait SOUVENT (une fois sur deux au moins) est proposé à
         côté, à un geste : le filtre à air qu'on change une vidange sur deux.

     Mettre le second cercle dans le devis empêcherait celui-ci d'être jamais
     « sûr » ; l'oublier, ce serait perdre la vente.

     Et on compte par SORTE de pièce, pas par référence : un garage qui passe
     de Purflux à Mann a changé le filtre à huile quatre fois sur quatre, même
     si chaque marque n'en totalise que deux. Compter par référence, c'était
     sortir le filtre du devis et le laisser « sûr » quand même. Deux
     références de la même sorte ne sont des choix que si elles ne sont JAMAIS
     montées ensemble : des plaquettes avant et arrière posées dans le même
     dossier sont deux pièces, pas deux marques. */
  const fois = rec.fois.size;
  const generique = rec.niveau === 'tous';
  const groupes = [];
  const parSorte = new Map();
  for (const o of rec.pieces.values()) {
    if (!o.sorte) { groupes.push([o]); continue; }
    if (!parSorte.has(o.sorte)) parSorte.set(o.sorte, []);
    parSorte.get(o.sorte).push(o);
  }
  /* « Montées ensemble », c'est la plupart du temps, pas une fois : le jour
     où le fût de Total se vide en pleine vidange et qu'on finit à l'Elf, les
     deux huiles sont dans le même dossier — ce n'est pas une vidange à deux
     huiles. Une seule fois suffisait à couper la sorte en deux, et l'huile
     sortait du devis. */
  const ensemble = (a, b) => {
    let communs = 0;
    for (const id of a.fois) if (b.fois.has(id)) communs++;
    return communs * 2 > Math.min(a.fois.size, b.fois.size);
  };
  for (const refs of parSorte.values()) {
    const sousGroupes = [];
    for (const o of refs.slice().sort((a, b) => b.fois.size - a.fois.size)) {
      const avec = sousGroupes.find(g => g.every(x => !ensemble(o, x)));
      if (avec) avec.push(o); else sousGroupes.push([o]);
    }
    groupes.push(...sousGroupes);
  }

  /* La référence d'une sorte : la plus montée sur les derniers passages (un
     changement de fournisseur se suit), à égalité la plus récente — mais une
     huile essayée une fois ne remplace pas cinq ans d'habitude. */
  const elire = (refs) => {
    const passages = [];
    for (const o of refs) for (const id of o.fois) passages.push([id, o.quands.get(id) || 0]);
    passages.sort((a, b) => b[1] - a[1]);
    const recents = new Set(passages.slice(0, regl.seuil).map(x => x[0]));
    const score = (o) => Array.from(o.fois).filter(id => recents.has(id)).length;
    return refs.slice().sort((a, b) => (score(b) - score(a)) || ((b.dernier || 0) - (a.dernier || 0)))[0];
  };

  /* Une référence que le code a reçue ne remplace qu'UNE pièce : l'amortisseur
     gauche et le droit sont deux groupes de la même sorte, ils ne prennent
     pas tous deux la référence du gauche. */
  const dejaPrises = new Set();
  const choisis = groupes.map(refs => {
    const presence = new Set(refs.flatMap(o => Array.from(o.fois))).size;
    let elue = elire(refs);
    let surCeCode = false;
    if (recCode && elue.sorte) {
      const dejaVue = Array.from(recCode.pieces.values())
        .filter(x => x.sorte === elue.sorte && !dejaPrises.has(x.cle))
        .sort((a, b) => (b.dernier || 0) - (a.dernier || 0))[0];
      if (dejaVue) { elue = dejaVue; surCeCode = true; dejaPrises.add(dejaVue.cle); }
    }
    return { elue, presence, surCeCode };
  }).filter(x => x.presence * 2 >= fois)
    .sort((a, b) => (b.presence - a.presence) || ((b.elue.dernier || 0) - (a.elue.dernier || 0)));

  const traduire = ({ elue: o, presence, surCeCode }) => {
    const piece = generique ? null : pieceDuStock(etat, o);
    const qte = mediane(o.qtes) || 1;
    const px = generique
      ? { prix: cts(mediane(o.prix.map(x => x.prixHT))), source: 'moyenne', aRevoir: true, quand: 0 }
      : prixDe(etat, o, piece, c, regl.ageMaxJours);
    const reste = piece ? (dispo.has(piece.id) ? dispo.get(piece.id) : nombre(piece.qte, 0)) : 0;

    let confiance;
    if (generique) confiance = 'a_completer';
    else if (exact && o.fois.size >= regl.seuil && !px.aRevoir && px.prix > 0) confiance = 'sur';
    else confiance = 'probable';

    const explication = generique
      ? 'présente ' + presence + ' fois sur ' + fois + ' dans cette prestation, tous véhicules '
        + 'confondus : la référence pour ce moteur reste à trouver'
      : (piece && reste >= qte ? 'au stock · ' : '')
        + 'changée ' + presence + ' fois sur ' + fois + ' sur ' + rec.nom
        + (o.fois.size < presence && !surCeCode ? ' (celle-ci : ' + o.fois.size + ' fois)' : '')
        + (surCeCode ? ' · celle que le moteur ' + codeMoteurNet(vehicule.codeMoteur) + ' a déjà reçue' : '')
        + (piece && reste > 0 && reste < qte ? ' · ' + String(cts(reste)).replace('.', ',') + ' au stock seulement' : '')
        + (px.source === 'historique' && px.aRevoir ? ' · prix ancien, à revérifier' : '')
        + (px.source === 'autre_grille' ? ' · prix vu sur une autre grille' : '')
        + (px.source === 'marge' ? ' · prix d’achat + marge, à vérifier' : '')
        + (px.source === 'aucun' ? ' · aucun prix connu' : '');

    return {
      ligne: {
        type: 'piece',
        ref: generique ? '' : (piece ? (piece.ref || piece.refFabricant || o.ref) : o.ref),
        libelle: generique ? o.libelle + A_TROUVER
          : (piece ? piece.libelle : o.libelle),
        qte, unite: piece ? (piece.unite || o.unite) : o.unite,
        prixHT: px.prix,
        prixAchat: piece && nombre(piece.prixAchat) > 0 ? nombre(piece.prixAchat) : null,
        remise: 0,
        pieceId: piece ? piece.id : null
      },
      confiance, source: px.source, explication,
      enStock: !!piece && reste >= qte,
      fournisseurId: generique ? null : fournisseurDe(o, piece),
      frequence: presence + ' fois sur ' + fois,
      /* De quoi désigner cette pièce-là sans ambiguïté — l'écran dit « je
         prends aussi celle-ci », l'action la retrouve. */
      cle: presta.id + '§' + o.cle
    };
  };
  const presqueToujours = (x) => x.presence * 4 >= fois * 3;
  const pieces = choisis.filter(presqueToujours).map(traduire);
  const suggestions = choisis.filter(x => !presqueToujours(x)).map(traduire);

  /* Ce que les pièces du devis prennent au stock n'est plus disponible pour
     la prestation suivante du même devis. */
  for (const p of pieces) {
    if (p.enStock && p.ligne.pieceId) dispo.set(p.ligne.pieceId, (dispo.get(p.ligne.pieceId) || 0) - p.ligne.qte);
  }

  /* --- ce que l'outil dit de l'ensemble ---------------------------------- */
  let confiance = exact && fois >= regl.seuil ? 'sur' : (generique ? 'a_completer' : 'probable');
  for (const p of pieces) confiance = pire(confiance, p.confiance);

  /* Le filet des pièces que le lexique ne sait pas nommer : chacune est
     comptée seule, si bien qu'un changement de marque la fait passer sous
     les trois quarts sans que rien ne le dise. Quand plusieurs références
     inconnues jamais montées ensemble couvrent, à elles toutes, presque toutes
     les fois, c'est probablement la même pièce sous deux noms : l'outil ne
     s'engage pas. */
  let doute = '';
  if (!generique) {
    const inconnues = Array.from(rec.pieces.values()).filter(o => !o.sorte && o.fois.size * 4 < fois * 3);
    const union = new Set(inconnues.flatMap(o => Array.from(o.fois)));
    if (inconnues.length > 1 && union.size * 4 >= fois * 3
      && inconnues.some((a, i) => inconnues.some((b, j) => j > i && !ensemble(a, b)))) {
      confiance = pire(confiance, 'probable');
      doute = ' Une pièce a changé de référence et l’outil ne sait pas la nommer : à relire.';
    }
  }
  if (!pieces.length && rec.niveau === 'tous') confiance = 'a_completer';

  return {
    prestation: presta, ligne, pieces, suggestions, confiance, niveau: rec.niveau, fois,
    explication: (generique
      ? 'Jamais faite sur ce moteur : l’outil sait quelles pièces il faut, pas lesquelles.'
      : 'Faite ' + fois + ' fois sur ' + rec.nom + '.'
        + (rec.niveau === 'moteur' && aUnCode ? ' Ce code moteur-ci n’y suffit pas encore : à relire.' : '')
        + doute),
    explicationTemps
  };
}

/**
 * Le devis entier pour un véhicule et une liste de prestations.
 * @param {Map}      [index] la mémoire déjà relue (voir apprendre)
 * @param {Iterable} [avec]  les clés des pièces « souvent ajoutées » qu'on prend
 *                           aussi : elles entrent dans la confiance du devis,
 *                           sinon un filtre au prix périmé, coché à côté,
 *                           partait sous un bandeau « tout est sûr »
 * @returns {object} { blocs:[proposer(...)], confiance, aCompleter, aRelire, prises }
 */
export function devisExpress(etat, vehicule, prestationIds, ctx, index, avec) {
  /* L'écran relit la mémoire quand on change de prestations, et la repasse à
     chaque frappe : la reconstruire à chaque lettre du code moteur relirait
     l'historique pour rien. */
  const memoire = index || apprendre(etat, prestationIds || []);
  const stock = stockDisponible(etat);
  const blocs = (prestationIds || [])
    .map(id => proposer(etat, vehicule, id, ctx, memoire, stock))
    .filter(Boolean);
  const choisies = new Set(avec || []);
  const prises = blocs.flatMap(b => b.pieces.concat(b.suggestions.filter(x => choisies.has(x.cle))));
  let confiance = blocs.length ? 'sur' : 'a_completer';
  for (const b of blocs) confiance = pire(confiance, b.confiance);
  for (const p of prises) confiance = pire(confiance, p.confiance);
  return {
    blocs,
    confiance,
    prises,
    aCompleter: prises.filter(p => p.confiance === 'a_completer').length
      + blocs.filter(b => !b.niveau).length,
    /* Une prestation « à relire » sans pièce compte pour une ligne : sinon le
       bandeau dirait « 0 ligne à relire » sous une pastille orange. */
    aRelire: prises.filter(p => p.confiance === 'probable').length
      + blocs.filter(b => b.confiance === 'probable' && !b.pieces.some(p => p.confiance === 'probable')).length
  };
}

/**
 * Dans un dossier, les prestations posées SANS leurs pièces, et ce que
 * l'outil sait y mettre. Une vidange saisie à la main, sans huile ni filtre,
 * c'est un devis à 79 € qui en vaut 150 : l'outil le voit et le propose.
 *
 * Une prestation a « ses pièces » si une ligne de pièce s'y rattache — par
 * `pour`, ou parce qu'elle est écrite sous elle, avant la prestation
 * suivante. La même règle que celle de l'apprentissage, pour que ce qui est
 * proposé ici soit exactement ce qui serait appris là.
 *
 * @returns {object[]} [{ ligne, proposition }]
 */
export function piecesHabituelles(etat, dossier, ctx, index) {
  if (!dossier || !Array.isArray(dossier.lignes)) return [];
  /* Une facture existe : ce qu'on ajouterait au dossier n'irait plus sur
     elle (elle en a recopié les lignes une fois pour toutes), et finirait
     commandé sans être jamais facturé. */
  if (dossier.factureId) return [];
  /* Un devis attend la réponse du client : ce qu'on ajouterait au dossier
     n'y est pas, et l'accord le ferait disparaître. Ce qui manque appartient
     à une nouvelle version du devis. */
  if ((etat.devis || []).some(x => x.dossierId === dossier.id && (x.statut === 'envoye' || x.statut === 'brouillon'))) return [];
  const vehicule = (etat.vehicules || []).find(v => v.id === dossier.vehiculeId) || null;
  if (!vehicule) return [];
  const actives = (etat.prestations || []);
  const parCode = new Map(actives.filter(p => p.code).map(p => [net(p.code), p.id]));
  const cle = clePrestationDe(parCode);
  const lignes = dossier.lignes;

  const premiere = lignes.find(l => estPrestation(l) && cle(l)) || null;
  const servies = new Set();
  let courante = null;
  for (const l of lignes) {
    if (estPrestation(l) && cle(l)) { courante = l; continue; }
    if (!l || l.type !== 'piece') continue;
    const cible = l.pour || (courante || premiere || {}).id;
    if (cible) servies.add(cible);
  }

  /* Les prestations sans pièces, d'abord : la plupart des dossiers n'en ont
     aucune, et alors on ne relit pas une ligne d'historique. Sinon, on ne
     relit que l'historique de celles-là. */
  const orphelines = [];
  const vues = new Set();
  for (const l of lignes) {
    if (!estPrestation(l) || servies.has(l.id)) continue;
    const k = cle(l);
    if (!k || vues.has(k)) continue;
    vues.add(k);
    orphelines.push({ l, k });
  }
  if (!orphelines.length) return [];

  /* Ce que le dossier porte déjà, où que ce soit : l'éditeur ajoute les
     pièces en bas du tableau, si bien qu'une huile tapée après les
     plaquettes semble appartenir aux plaquettes. Une référence déjà là n'est
     jamais reproposée ; une sorte déjà là non plus, sauf si sa ligne est
     explicitement rattachée à une AUTRE prestation. */
  const refsLa = new Set();
  const sortesLa = new Map();          // sorte → ids des prestations qu'elle sert, ou null si libre
  for (const l of lignes) {
    if (!l || l.type !== 'piece') continue;
    if (net(l.ref)) refsLa.add(net(l.ref));
    const sorte = sorteDe(l.libelle);
    if (!sorte) continue;
    if (!sortesLa.has(sorte)) sortesLa.set(sorte, new Set());
    sortesLa.get(sorte).add(l.pour || null);
  }
  const dejaLa = (x, prestationLigneId) => {
    if (net(x.ligne.ref) && refsLa.has(net(x.ligne.ref))) return true;
    const sorte = sorteDe(String(x.ligne.libelle || '').replace(A_TROUVER, ''));
    const pour = sorte ? sortesLa.get(sorte) : null;
    return !!pour && (pour.has(null) || pour.has(prestationLigneId));
  };

  const memoire = index || apprendre(etat, vues);
  const c = ctx || contexte(etat.reglages || {});
  const stock = stockDisponible(etat);
  const sortie = [];
  for (const { l, k } of orphelines) {
    const proposition = proposer(etat, vehicule, k.slice(2), c, memoire, stock);
    if (!proposition || !proposition.niveau) continue;
    proposition.pieces = proposition.pieces.filter(x => !dejaLa(x, l.id));
    proposition.suggestions = proposition.suggestions.filter(x => !dejaLa(x, l.id));
    if (!proposition.pieces.length && !proposition.suggestions.length) continue;
    sortie.push({ ligne: l, proposition });
  }
  return sortie;
}

/**
 * Les prestations que ce garage fait le plus, pour les proposer d'un doigt.
 * Comptées sur tous les dossiers, même en cours : ce qu'on chiffre souvent
 * est ce qu'on rechiffrera demain. Le catalogue complète si l'historique
 * est maigre, dans son ordre à lui.
 */
export function prestationsFrequentes(etat, combien) {
  const n = Math.max(1, combien || 8);
  const actives = (etat.prestations || []).filter(p => p.actif !== false && !p.archive);
  const parCode = new Map(actives.filter(p => p.code).map(p => [net(p.code), p.id]));
  const cle = clePrestationDe(parCode);
  const compte = new Map();
  for (const d of etat.dossiers || []) {
    const vues = new Set();
    for (const l of (Array.isArray(d.lignes) ? d.lignes : [])) {
      const k = cle(l);
      if (k) vues.add(k.slice(2));
    }
    for (const id of vues) compte.set(id, (compte.get(id) || 0) + 1);
  }
  const rang = new Map(actives.map((p, i) => [p.id, i]));
  return actives.slice()
    .sort((a, b) => ((compte.get(b.id) || 0) - (compte.get(a.id) || 0)) || (rang.get(a.id) - rang.get(b.id)))
    .slice(0, n);
}

/* ==========================================================================
   CE QUE L'OUTIL SAIT DÉJÀ
   Pour qu'on voie, semaine après semaine, ce qu'il est capable de faire seul.
   ========================================================================== */

export function ceQueJeSais(etat) {
  const memoire = apprendre(etat);
  const regl = reglageAuto(etat);
  const prestations = new Map((etat.prestations || []).map(p => [p.id, p]));
  const moteurs = new Set();
  const liste = [];
  let sures = 0;
  /* Une Clio K9K vidangée trois fois enseigne deux recettes : « K9K 608 » et
     « Renault 1.5 dCi 90 ». Les montrer toutes deux, ce serait compter deux
     moteurs là où il n'y en a qu'un. La motorisation ne s'affiche que si elle
     sait quelque chose que le code ne dit pas déjà — des voitures sans code. */
  const parCode = Array.from(memoire.values()).filter(r => r.niveau === 'code');
  const redondante = (rec) => rec.niveau === 'moteur' && parCode.some(c =>
    c.prestationCle === rec.prestationCle && Array.from(rec.fois).every(id => c.fois.has(id)));
  for (const rec of memoire.values()) {
    if (rec.niveau !== 'code' && rec.niveau !== 'moteur') continue;
    if (redondante(rec)) continue;
    moteurs.add(rec.signature);
    const sure = rec.fois.size >= regl.seuil;
    if (sure) sures++;
    const p = prestations.get(rec.prestationId);
    liste.push({
      prestation: p ? p.libelle : 'Prestation retirée du catalogue',
      moteur: rec.nom, niveau: rec.niveau, fois: rec.fois.size, sure,
      manque: sure ? 0 : regl.seuil - rec.fois.size
    });
  }
  /* Les plus proches d'être sûres d'abord, puis les plus pratiquées : c'est
     ce qu'on a envie de savoir — qu'est-ce qu'il sait faire, qu'est-ce qui
     vient bientôt. */
  liste.sort((a, b) => (a.manque - b.manque) || (b.fois - a.fois)
    || a.prestation.localeCompare(b.prestation, 'fr'));
  return {
    dossiers: dossiersQuiEnseignent(etat).length,
    moteurs: moteurs.size,
    recettes: liste.length,
    sures,
    seuil: regl.seuil,
    liste
  };
}

export { CONFIANCES };
