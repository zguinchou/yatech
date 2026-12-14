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
  ['filtre a huile', 'Filtre à huile'], ['filtre huile', 'Filtre à huile'],
  ['filtre a air', 'Filtre à air'], ['filtre air', 'Filtre à air'],
  ['filtre habitacle', 'Filtre d’habitacle'], ['filtre pollen', 'Filtre d’habitacle'],
  ['filtre a carburant', 'Filtre à carburant'], ['filtre a gasoil', 'Filtre à carburant'],
  ['filtre gasoil', 'Filtre à carburant'], ['filtre carburant', 'Filtre à carburant'],
  ['filtre a essence', 'Filtre à carburant'],
  ['kit distribution', 'Kit de distribution'], ['kit de distribution', 'Kit de distribution'],
  ['courroie accessoire', 'Courroie d’accessoires'], ['courroie d accessoires', 'Courroie d’accessoires'],
  ['pompe a eau', 'Pompe à eau'],
  ['kit embrayage', 'Kit d’embrayage'], ['kit d embrayage', 'Kit d’embrayage'],
  ['plaquettes avant', 'Plaquettes avant'], ['plaquettes arriere', 'Plaquettes arrière'],
  ['disques avant', 'Disques avant'], ['disques arriere', 'Disques arrière'],
  ['plaquettes', 'Plaquettes'], ['disques', 'Disques'],
  ['liquide de frein', 'Liquide de frein'], ['liquide de refroidissement', 'Liquide de refroidissement'],
  ['bougies de prechauffage', 'Bougies de préchauffage'], ['bougie de prechauffage', 'Bougies de préchauffage'],
  ['bougies d allumage', 'Bougies d’allumage'], ['bougies', 'Bougies'], ['bougie', 'Bougies'],
  ['joint de vidange', 'Joint de vidange'], ['bouchon de vidange', 'Bouchon de vidange'],
  ['balais', 'Balais d’essuie-glace'], ['batterie', 'Batterie'],
  ['amortisseurs', 'Amortisseurs'], ['amortisseur', 'Amortisseurs'],
  ['huile moteur', 'Huile moteur'], ['huile', 'Huile moteur'], ['additif', 'Additif']
];

/** La sorte d'une pièce d'après son libellé, ou null si on ne la reconnaît pas. */
export function sorteDe(libelle) {
  const t = ' ' + nu(libelle).replace(/[^a-z0-9]+/g, ' ').trim() + ' ';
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

/** Les dossiers dont on a le droit d'apprendre, avec les lignes qui comptent. */
export function dossiersQuiEnseignent(etat) {
  const factures = new Map((etat.factures || []).map(f => [f.id, f]));
  const vus = [];
  for (const d of etat.dossiers || []) {
    const f = d.factureId ? factures.get(d.factureId) : null;
    const facturee = !!f && f.statut !== 'attente';
    if (d.etape !== 'livre' && !facturee) continue;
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
              fois: new Set(), qtes: [], prix: [], achats: [], fournisseurs: new Map() };
            rec.pieces.set(cleL, o);
          }
          if (o.fois.has(dossier.id)) continue;
          o.fois.add(dossier.id);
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
 * Le stock d'abord : c'est le prix d'aujourd'hui. Sinon ce que le garage a
 * déjà facturé, sur la même grille si possible, le plus récent d'abord.
 */
function prixDe(etat, o, piece, ctx, ageMaxJours) {
  if (piece) {
    const p = prixPiece(piece, ctx);
    if (p > 0) return { prix: p, source: 'stock', aRevoir: false, quand: Date.now() };
  }
  const memeGrille = o.prix.filter(x => x.grille === ctx.grille);
  const liste = (memeGrille.length ? memeGrille : o.prix).slice().sort((a, b) => b.quand - a.quand);
  if (!liste.length) return { prix: 0, source: 'aucun', aRevoir: true, quand: 0 };
  const dernier = liste[0];
  const vieux = Date.now() - dernier.quand > ageMaxJours * JOUR;
  return {
    prix: dernier.prixHT,
    source: memeGrille.length ? 'historique' : 'autre_grille',
    aRevoir: vieux || !memeGrille.length,
    quand: dernier.quand
  };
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
 * @returns {object} {
 *   prestation, ligne,                    la ligne de prestation à poser
 *   pieces: [{ ligne, confiance, source, explication, enStock, fournisseurId }],
 *   confiance, niveau, fois, explication
 * }
 */
export function proposer(etat, vehicule, prestationId, ctx, index) {
  const presta = (etat.prestations || []).find(p => p.id === prestationId) || null;
  if (!presta) return null;
  const c = ctx || contexte(etat.reglages || {});
  const regl = reglageAuto(etat);
  const memoire = index || apprendre(etat);
  const cleP = 'p:' + presta.id;
  const sigs = signaturesDe(vehicule);

  /* Quelle recette suivre ? La plus précise qui ait été vue ASSEZ souvent ;
     à défaut, la plus précise qui ait été vue une fois. Un code moteur
     rencontré une seule fois ne doit pas masquer la même motorisation faite
     cinq fois : les cinq disent mieux ce qu'il faut que la seule. */
  const trouvees = sigs.map(sig => memoire.get(sig.cle + '§' + cleP)).filter(x => x && x.fois.size);
  const rec = trouvees.find(x => (x.niveau === 'code' || x.niveau === 'moteur')
    && x.fois.size >= regl.seuil) || trouvees[0] || null;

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
     « sûr » ; l'oublier, ce serait perdre la vente. Et toujours UNE seule
     pièce par sorte : deux filtres à huile vus chacun une fois sur deux ne
     font pas une vidange à deux filtres. */
  const fois = rec.fois.size;
  const candidates = Array.from(rec.pieces.values())
    .filter(o => o.fois.size * 2 >= fois)
    .sort((a, b) => (b.fois.size - a.fois.size) || ((b.dernier || 0) - (a.dernier || 0)));
  const sortesVues = new Set();
  const retenues = [];
  for (const o of candidates) {
    if (o.sorte) {
      if (sortesVues.has(o.sorte)) continue;
      sortesVues.add(o.sorte);
    }
    retenues.push(o);
  }
  const presqueToujours = (o) => o.fois.size * 4 >= fois * 3;

  const exact = rec.niveau === 'code' || rec.niveau === 'moteur';
  const traduire = (o) => {
    const generique = rec.niveau === 'tous';
    const piece = generique ? null : pieceDuStock(etat, o);
    const qte = mediane(o.qtes) || 1;
    const px = generique
      ? { prix: cts(mediane(o.prix.map(x => x.prixHT))), source: 'moyenne', aRevoir: true, quand: 0 }
      : prixDe(etat, o, piece, c, regl.ageMaxJours);

    let confiance;
    if (generique) confiance = 'a_completer';
    else if (exact && o.fois.size >= regl.seuil && !px.aRevoir && px.prix > 0) confiance = 'sur';
    else confiance = 'probable';

    const vu = o.fois.size + ' fois sur ' + fois;
    const explication = generique
      ? 'présente ' + o.fois.size + ' fois sur ' + fois + ' dans cette prestation, tous véhicules '
        + 'confondus : la référence pour ce moteur reste à trouver'
      : (px.source === 'stock' ? 'au stock · ' : '')
        + 'vu ' + vu + ' sur ' + rec.nom
        + (px.source === 'historique' && px.aRevoir ? ' · prix ancien, à revérifier' : '')
        + (px.source === 'autre_grille' ? ' · prix vu sur une autre grille' : '')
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
      enStock: !!piece && nombre(piece.qte, 0) >= qte,
      fournisseurId: generique ? null : fournisseurDe(o, piece),
      frequence: o.fois.size + ' fois sur ' + fois,
      /* De quoi désigner cette pièce-là sans ambiguïté — l'écran dit « je
         prends aussi celle-ci », l'action la retrouve. */
      cle: presta.id + '§' + o.cle
    };
  };
  const pieces = retenues.filter(presqueToujours).map(traduire);
  const suggestions = retenues.filter(o => !presqueToujours(o)).map(traduire);

  /* --- ce que l'outil dit de l'ensemble ---------------------------------- */
  let confiance = exact && fois >= regl.seuil ? 'sur' : (rec.niveau === 'tous' ? 'a_completer' : 'probable');
  for (const p of pieces) confiance = pire(confiance, p.confiance);
  if (!pieces.length && rec.niveau === 'tous') confiance = 'a_completer';

  return {
    prestation: presta, ligne, pieces, suggestions, confiance, niveau: rec.niveau, fois,
    explication: (rec.niveau === 'tous'
      ? 'Jamais faite sur ce moteur : l’outil sait quelles pièces il faut, pas lesquelles.'
      : 'Faite ' + fois + ' fois sur ' + rec.nom + '.'),
    explicationTemps
  };
}

/**
 * Le devis entier pour un véhicule et une liste de prestations.
 * @param {Map} [index] la mémoire déjà relue (voir apprendre)
 * @returns {object} { blocs:[proposer(...)], confiance, aCompleter, aRelire }
 */
export function devisExpress(etat, vehicule, prestationIds, ctx, index) {
  /* L'écran relit la mémoire quand on change de prestations, et la repasse à
     chaque frappe : la reconstruire à chaque lettre du code moteur relirait
     l'historique pour rien. */
  const memoire = index || apprendre(etat, prestationIds || []);
  const blocs = (prestationIds || [])
    .map(id => proposer(etat, vehicule, id, ctx, memoire))
    .filter(Boolean);
  let confiance = blocs.length ? 'sur' : 'a_completer';
  for (const b of blocs) confiance = pire(confiance, b.confiance);
  const lignes = blocs.flatMap(b => b.pieces);
  return {
    blocs,
    confiance,
    aCompleter: lignes.filter(p => p.confiance === 'a_completer').length
      + blocs.filter(b => !b.niveau).length,
    aRelire: lignes.filter(p => p.confiance === 'probable').length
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

  const memoire = index || apprendre(etat, vues);
  const c = ctx || contexte(etat.reglages || {});
  const sortie = [];
  for (const { l, k } of orphelines) {
    const proposition = proposer(etat, vehicule, k.slice(2), c, memoire);
    if (!proposition || !proposition.niveau) continue;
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
