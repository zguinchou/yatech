/* ==========================================================================
   YATECH — documents imprimables
   --------------------------------------------------------------------------
   Un devis part en PDF par le navigateur : Imprimer → « Enregistrer en PDF ».
   Pas de bibliothèque, pas de service : le navigateur sait déjà le faire, et
   le résultat est un vrai PDF, sélectionnable, léger, qui s'imprime bien.

   Ce module remplit le bloc `#impression`, invisible à l'écran, seul visible
   au moment d'imprimer (voir css/impression.css).

   Les mentions légales ne sont pas décoratives : la validité du devis, le
   droit du client de récupérer ses pièces, les pénalités de retard, la TVA.
   Elles se règlent dans les paramètres, et elles s'écrivent ici.
   ========================================================================== */

import { h, poser } from '../core/dom.js';
import * as fmt from '../core/fmt.js';
import { nombre, plaqueJolie } from '../core/util.js';
import { totaux, contexte, contexteDe, ligneChiffree } from '../domain/calculs.js';
import * as lit from '../domain/selecteurs.js';
import { TYPES_LIGNE, OPERATIONS_ELECTRO, PROTOCOLES, OUTILS_ELECTRO,
  MODIFICATIONS_ELECTRO, CONTROLES_ELECTRO, ETATS_INTERVENTION } from '../domain/schema.js';

/**
 * Prépare le document puis lance l'impression.
 * @param {object} e     l'état
 * @param {object} doc   le devis ou la facture
 * @param {string} type  'devis' | 'facture'
 */
export function imprimer(e, doc, type) {
  const zone = document.getElementById('impression');
  if (!zone) return;
  poser(zone, documentImprimable(e, doc, type));
  /* On laisse un souffle au navigateur pour poser la mise en page avant
     d'ouvrir la fenêtre d'impression : sans ça, Safari imprime une page
     à moitié construite. */
  setTimeout(() => {
    window.print();
    /* On vide après coup : le bloc reste dans la page tant qu'on ne l'efface
       pas, et il ressortirait sur la prochaine impression d'un autre écran. */
    setTimeout(() => poser(zone, []), 800);
  }, 120);
}

/** Les lignes du document qui ne sont pas homologuées pour la route. */
function lignesHorsRoute(doc) {
  return ((doc && doc.lignes) || []).filter(l => l && l.horsRoute && l.type !== 'titre');
}

/** Le document complet, en nœuds. Exporté pour l'aperçu à l'écran.
 *  Surtout pas nommé `document` : il masquerait le document de la page. */
export function documentImprimable(e, doc, type) {
  const r = e.reglages;
  const c = lit.client(e, doc.clientId);
  const v = lit.vehicule(e, doc.vehiculeId);
  const dossier = doc.dossierId ? lit.dossier(e, doc.dossierId) : null;
  /* Le contexte DU DOCUMENT : un document émis porte son taux de TVA, et le
     papier doit dire ce que ce document dit — pas ce que les réglages disent
     aujourd'hui. C'est le même lever que les totaux à l'écran. */
  const ctx = contexteDe(doc, contexte(r, c));
  const t = totaux(doc, ctx);
  const estFacture = type === 'facture';
  const quand = estFacture ? (doc.emiseLe || doc.cree) : (doc.emisLe || doc.cree);

  return h('div.doc', [
    /* --- en-tête ---------------------------------------------------------- */
    h('div.doc__tete', [
      h('div.doc__emetteur', [
        h('strong', r.raisonSociale || r.nomOutil || 'Garage'),
        r.adresse ? h('div', r.adresse) : null,
        (r.cp || r.ville) ? h('div', [r.cp, r.ville].filter(Boolean).join(' ')) : null,
        r.tel ? h('div', 'Tél. ' + r.tel) : null,
        r.email ? h('div', r.email) : null,
        r.siret ? h('div', 'SIRET ' + r.siret) : null,
        r.tvaIntra ? h('div', 'TVA ' + r.tvaIntra) : null
      ]),
      h('div.doc__type', [
        h('b', estFacture ? 'Facture' : 'Devis'),
        h('span', doc.numero || ''),
        h('span', { style: { display: 'block' } }, 'du ' + fmt.date(quand, 'normal')),
        estFacture && doc.echeanceLe
          ? h('span', { style: { display: 'block' } }, 'Échéance : ' + fmt.date(doc.echeanceLe, 'normal'))
          : null,
        !estFacture && doc.valableJusquau
          ? h('span', { style: { display: 'block' } }, 'Valable jusqu’au ' + fmt.date(doc.valableJusquau, 'normal'))
          : null
      ])
    ]),

    /* --- client et véhicule ------------------------------------------------ */
    h('div.doc__parties', [
      h('div.doc__bloc', [
        h('h4', estFacture ? 'Facturé à' : 'Devis établi pour'),
        h('div', { style: { fontWeight: '700' } }, lit.nomClient(c)),
        c && c.adresse ? h('div', c.adresse) : null,
        c && (c.cp || c.ville) ? h('div', [c.cp, c.ville].filter(Boolean).join(' ')) : null,
        c && c.tel ? h('div', 'Tél. ' + c.tel) : null,
        c && c.siret ? h('div', 'SIRET ' + c.siret) : null,
        c && c.tvaIntra ? h('div', 'TVA ' + c.tvaIntra) : null
      ]),
      h('div.doc__bloc', [
        h('h4', 'Véhicule'),
        v ? h('div', { style: { fontWeight: '700' } }, lit.nomVehiculeLong(v)) : h('div', '—'),
        v && v.immat ? h('div', 'Immatriculation : ' + plaqueJolie(v.immat)) : null,
        v && v.vin ? h('div', 'VIN : ' + v.vin) : null,
        v && v.dateMec ? h('div', '1re mise en circulation : ' + fmt.date(v.dateMec, 'normal')) : null,
        dossier && (dossier.kmSortie || dossier.kmEntree)
          ? h('div', 'Kilométrage : ' + fmt.km(dossier.kmSortie || dossier.kmEntree))
          : (v && v.km ? h('div', 'Kilométrage : ' + fmt.km(v.km)) : null),
        dossier && dossier.numero ? h('div', 'Dossier ' + dossier.numero) : null
      ])
    ]),

    doc.objet ? h('p', { style: { fontWeight: '700', marginBottom: '4mm' } }, doc.objet) : null,

    /* --- le tableau -------------------------------------------------------- */
    tableau(doc, ctx),

    /* --- les totaux -------------------------------------------------------- */
    h('div.doc__totaux', [
      t.remiseTotale > 0 ? h('div', [h('span', 'Total brut HT'), h('span', fmt.euros(t.brut))]) : null,
      t.remiseLignes > 0 ? h('div', [h('span', 'Remises'), h('span', '−' + fmt.euros(t.remiseLignes))]) : null,
      t.remiseGlobale > 0
        ? h('div', [h('span', 'Remise globale ' + nombre(doc.remiseGlobale) + ' %'),
                    h('span', '−' + fmt.euros(t.remiseGlobale))])
        : null,
      h('div', [h('span', 'Total HT'), h('span', fmt.euros(t.ht))]),
      ...t.detailTva.map(d => h('div', [
        h('span', 'TVA ' + fmt.nb(d.taux, 1) + ' % sur ' + fmt.euros(d.base)),
        h('span', fmt.euros(d.tva))
      ])),
      h('div.ttc', [h('span', 'TOTAL TTC'), h('span', fmt.euros(t.ttc))]),
      t.acompte > 0 ? h('div', [h('span', 'Acompte versé'), h('span', '−' + fmt.euros(t.acompte))]) : null,
      t.regle > 0 ? h('div', [h('span', 'Déjà réglé'), h('span', '−' + fmt.euros(t.regle))]) : null,
      (t.acompte > 0 || t.regle > 0)
        ? h('div', { style: { fontWeight: '700' } }, [h('span', 'Reste à payer'), h('span', fmt.euros(t.reste))])
        : null
    ]),

    /* --- règlement --------------------------------------------------------- */
    estFacture && (r.iban || r.delaiPaiement) ? h('div', {
      style: { marginTop: '6mm', fontSize: '9pt', border: '.5pt solid #000', padding: '3mm' }
    }, [
      h('div', { style: { fontWeight: '700', marginBottom: '1mm' } }, 'Règlement'),
      r.delaiPaiement ? h('div', 'À ' + r.delaiPaiement + ' jours à compter de la date de facture.') : null,
      r.iban ? h('div', 'IBAN : ' + r.iban + (r.bic ? '   BIC : ' + r.bic : '')) : null
    ]) : null,

    /* --- mentions ---------------------------------------------------------- */
    h('div.doc__mentions', [
      h('div', mentions(r, estFacture)),
      contientElectronique(doc) && r.mentionElectronique
        ? h('div', { style: { marginTop: '2mm' } }, r.mentionElectronique) : null,
      /* La mention de franchise suit LE DOCUMENT. Prise dans les réglages,
         elle produisait la pire des contradictions sur un papier : un total
         avec 20 % de TVA et, dessous, « TVA non applicable, art. 293 B ».
         Une facture émise avant le passage en franchise n'a pas à porter la
         mention ; une facture émise après, oui. */
      ctx.tvaApplicable === false
        ? h('div', { style: { marginTop: '2mm', fontWeight: '700' } }, r.mentionFranchiseTva) : null,

      /* « Pas homologué pour la voie publique ».
         Deux commentaires du projet promettaient que la mention suit la
         prestation « sur la grille du confrère comme sur le document du
         client ». La première moitié était vraie, la seconde non : elle ne
         s'imprimait nulle part. Un commentaire qui promet une mention légale
         que le code n'imprime pas est pire que pas de commentaire — et c'est
         le client qui repart avec la voiture. */
      lignesHorsRoute(doc).length
        ? h('div', { style: { marginTop: '2mm', fontWeight: '700' } },
          'Prestation' + (lignesHorsRoute(doc).length > 1 ? 's' : '')
          + ' non homologuée' + (lignesHorsRoute(doc).length > 1 ? 's' : '')
          + ' pour un usage sur la voie publique : '
          + lignesHorsRoute(doc).map(l => l.libelle).join(', ')
          + '. Réservée' + (lignesHorsRoute(doc).length > 1 ? 's' : '')
          + ' à un usage sur circuit fermé ou en compétition.') : null
    ]),

    /* --- signature --------------------------------------------------------- */
    !estFacture ? h('div.doc__signature', [
      h('div', [
        h('div', { style: { fontSize: '8.5pt' } },
          'Le client reconnaît avoir pris connaissance du présent devis et des conditions ci-dessus.'),
        doc.signature && doc.signature.nom ? h('div', {
          style: { marginTop: '3mm', fontSize: '9pt' }
        }, 'Accepté par ' + doc.signature.nom + ' le ' + fmt.date(doc.signature.quand, 'normal')) : null
      ]),
      h('div.doc__cadre-signature', [
        h('div', 'Bon pour accord'),
        h('div', { style: { fontSize: '7.5pt', color: '#555' } }, 'Date et signature')
      ])
    ]) : null,

    /* --- pied de page ------------------------------------------------------- */
    h('div.doc__pied', [
      [r.raisonSociale, r.formeJuridique, r.capital ? 'Capital ' + r.capital : '',
       r.siret ? 'SIRET ' + r.siret : '', r.rcs ? 'RCS ' + r.rcs : '',
       r.ape ? 'APE ' + r.ape : ''].filter(Boolean).join(' — ')
    ])
  ]);
}

function tableau(doc, ctx) {
  const corps = [];
  for (const l of doc.lignes || []) {
    if (!l) continue;
    if (l.type === 'titre') {
      corps.push(h('tr.sous-titre', h('td', { colspan: 6 }, l.libelle || '')));
      continue;
    }
    const x = ligneChiffree(l, ctx);
    corps.push(h('tr', [
      h('td', l.ref || ''),
      h('td', [
        h('div', l.libelle || ''),
        l.detail ? h('div', { style: { fontSize: '8pt', color: '#444' } }, l.detail) : null
      ]),
      h('td.num', fmt.nb(l.qte, 2) + (l.unite ? ' ' + l.unite : '')),
      h('td.num', fmt.montant(l.prixHT)),
      h('td.num', nombre(l.remise) ? nombre(l.remise) + ' %' : ''),
      h('td.num', fmt.montant(x.ht))
    ]));
  }
  if (!corps.length) corps.push(h('tr', h('td', { colspan: 6 }, 'Aucune ligne.')));

  /* Les largeurs se posent sur l'EN-TÊTE, pas sur les cellules : en mise en
     page fixe (table-layout: fixed), seule la première rangée est consultée.
     Posées sur les td, elles seraient ignorées et les six colonnes
     partageraient la largeur à parts égales — la désignation se retrouverait
     à l'étroit pendant que « Réf. » prendrait toute la place. */
  return h('table', [
    h('thead', h('tr', [
      h('th', { style: { width: '18mm' } }, 'Réf.'),
      h('th', 'Désignation'),
      h('th.num', { style: { width: '17mm' } }, 'Qté'),
      h('th.num', { style: { width: '21mm' } }, 'P.U. HT'),
      h('th.num', { style: { width: '14mm' } }, 'Rem.'),
      h('th.num', { style: { width: '23mm' } }, 'Total HT')
    ])),
    h('tbody', corps)
  ]);
}

function mentions(r, estFacture) {
  let texte = estFacture ? (r.mentionsFacture || '') : (r.mentionsDevis || '');
  return texte
    .replace('{validite}', String(r.validiteDevis || 30))
    .replace('{delai}', String(r.delaiPaiement || 30))
    .replace('{penalites}', r.penalitesRetard || '');
}

const contientElectronique = (doc) =>
  (doc.lignes || []).some(l => l && l.type === 'electro');

/* ==========================================================================
   ÉTIQUETTES DE BACS
   Une planche à imprimer, à coller sur les bacs du stock. C'est ce qui fait
   qu'on retrouve une pièce trois ans plus tard.
   ========================================================================== */

export function imprimerEtiquettes(emplacements) {
  const zone = document.getElementById('impression');
  if (!zone) return;
  poser(zone, h('div.planche', emplacements.map(em =>
    h('div.et', [
      h('b', em.code),
      h('span', em.libelle || ''),
      em.detail ? h('span', { style: { fontSize: '7pt', color: '#555' } }, em.detail) : null
    ])
  )));
  setTimeout(() => {
    window.print();
    setTimeout(() => poser(zone, []), 800);
  }, 120);
}

/* ==========================================================================
   ORDRE DE RÉPARATION — la feuille qui suit le véhicule dans l'atelier
   ========================================================================== */

export function imprimerOrdre(e, d) {
  const zone = document.getElementById('impression');
  if (!zone) return;
  const c = lit.client(e, d.clientId);
  const v = lit.vehicule(e, d.vehiculeId);
  const r = e.reglages;

  poser(zone, h('div.doc', [
    h('div.doc__tete', [
      h('div.doc__emetteur', [
        h('strong', r.raisonSociale || r.nomOutil || 'Garage'),
        h('div', [r.adresse, r.cp, r.ville].filter(Boolean).join(' — ')),
        r.tel ? h('div', 'Tél. ' + r.tel) : null
      ]),
      h('div.doc__type', [
        h('b', 'Ordre de réparation'),
        h('span', d.numero || ''),
        h('span', { style: { display: 'block' } }, 'du ' + fmt.date(d.entree || d.cree, 'normal'))
      ])
    ]),
    h('div.doc__parties', [
      h('div.doc__bloc', [
        h('h4', 'Client'),
        h('div', { style: { fontWeight: '700' } }, lit.nomClient(c)),
        c && c.tel ? h('div', 'Tél. ' + c.tel) : null
      ]),
      h('div.doc__bloc', [
        h('h4', 'Véhicule'),
        h('div', { style: { fontWeight: '700' } }, v ? lit.nomVehiculeLong(v) : '—'),
        v ? h('div', plaqueJolie(v.immat)) : null,
        d.kmEntree ? h('div', 'Km entrée : ' + fmt.km(d.kmEntree)) : null,
        d.place ? h('div', 'Place : ' + d.place) : null
      ])
    ]),
    d.demande ? h('div', { style: { marginBottom: '4mm' } }, [
      h('div', { style: { fontWeight: '700', fontSize: '9pt' } }, 'Demande du client'),
      h('div', d.demande)
    ]) : null,
    d.constat ? h('div', { style: { marginBottom: '4mm' } }, [
      h('div', { style: { fontWeight: '700', fontSize: '9pt' } }, 'Constat'),
      h('div', d.constat)
    ]) : null,
    h('div', { style: { fontWeight: '700', fontSize: '9pt', marginBottom: '2mm' } }, 'Travaux à réaliser'),
    h('table', [
      h('thead', h('tr', [h('th', 'Fait'), h('th', 'Désignation'), h('th.num', 'Qté')])),
      h('tbody', (d.lignes || []).filter(l => l && l.type !== 'titre').map(l => h('tr', [
        h('td', { style: { width: '12mm', textAlign: 'center' } }, l.fait ? '☑' : '☐'),
        h('td', l.libelle || ''),
        h('td.num', { style: { width: '18mm' } }, fmt.nb(l.qte, 2) + (l.unite ? ' ' + l.unite : ''))
      ])))
    ]),
    h('div', { style: { marginTop: '8mm' } }, [
      h('div', { style: { fontWeight: '700', fontSize: '9pt' } }, 'Observations de l’atelier'),
      h('div', { style: { border: '.5pt solid #000', height: '32mm', marginTop: '2mm' } })
    ]),
    h('div.doc__signature', [
      h('div', h('div', { style: { fontSize: '8.5pt' } },
        'Le client autorise la réalisation des travaux ci-dessus et l’essai du véhicule sur route.')),
      h('div.doc__cadre-signature', [h('div', 'Signature du client')])
    ])
  ]));
  setTimeout(() => {
    window.print();
    setTimeout(() => poser(zone, []), 800);
  }, 120);
}


/* ==========================================================================
   LA FICHE D'UNE INTERVENTION ÉLECTRONIQUE
   --------------------------------------------------------------------------
   Ce qu'on garde au dossier, et ce qu'on remet au client quand il le demande :
   quel calculateur, par où on est entré, ce qu'on a changé dans le fichier,
   quels fichiers ont été sauvegardés et où. Deux ans plus tard, c'est ce
   papier-là qui règle une discussion.

   La mention hors route n'est pas une formalité : c'est le client qui roule
   avec, et il doit l'avoir lue et signée.
   ========================================================================== */

export function imprimerFicheElectro(e, i) {
  const zone = document.getElementById('impression');
  if (!zone) return;
  const r = e.reglages;
  const v = i.vehiculeId ? lit.vehicule(e, i.vehiculeId) : null;
  const c = lit.client(e, i.clientId || (v ? v.clientId : null));
  const ecu = i.ecu || {};
  const etat = ETATS_INTERVENTION[i.etat] || ETATS_INTERVENTION.prevu;
  const modifs = (i.modifications || []).filter(m => MODIFICATIONS_ELECTRO[m]);
  const horsRoute = modifs.filter(m => MODIFICATIONS_ELECTRO[m].route === false);
  const coches = i.controles || {};
  const par = i.par ? lit.utilisateur(e, i.par) : null;

  const bloc = (titre, contenu) => contenu
    ? h('div', { style: { marginBottom: '4mm' } }, [
        h('div', { style: { fontWeight: '700', fontSize: '9pt' } }, titre),
        h('div', contenu)
      ])
    : null;

  poser(zone, h('div.doc', [
    h('div.doc__tete', [
      h('div.doc__emetteur', [
        h('strong', r.raisonSociale || r.nomOutil || 'Garage'),
        h('div', [r.adresse, r.cp, r.ville].filter(Boolean).join(' — ')),
        r.tel ? h('div', 'Tél. ' + r.tel) : null
      ]),
      h('div.doc__type', [
        h('b', 'Fiche d’intervention électronique'),
        h('span', { style: { display: 'block' } }, 'du ' + fmt.date(i.quand, 'normal')),
        h('span', { style: { display: 'block' } }, etat.nom)
      ])
    ]),

    h('div.doc__parties', [
      h('div.doc__bloc', [
        h('h4', 'Client'),
        h('div', { style: { fontWeight: '700' } }, c ? lit.nomClient(c) : '—'),
        c && c.tel ? h('div', 'Tél. ' + c.tel) : null
      ]),
      h('div.doc__bloc', [
        h('h4', 'Véhicule'),
        h('div', { style: { fontWeight: '700' } }, v ? lit.nomVehiculeLong(v) : '—'),
        v ? h('div', plaqueJolie(v.immat)) : null,
        v && v.vin ? h('div', 'VIN ' + v.vin) : null
      ])
    ]),

    h('div', { style: { fontWeight: '700', fontSize: '9pt', marginBottom: '2mm' } }, 'Le calculateur'),
    h('table', { style: { marginBottom: '4mm' } }, h('tbody', [
      ['Marque et type', [ecu.marque, ecu.type].filter(Boolean).join(' ') || '—'],
      ['Références', [ecu.hw ? 'HW ' + ecu.hw : '', ecu.sw ? 'SW ' + ecu.sw : ''].filter(Boolean).join(' · ') || '—'],
      ['Opération', (OPERATIONS_ELECTRO[i.operation] || {}).nom || i.operation],
      ['Accès', (PROTOCOLES[i.protocole] || {}).nom || i.protocole],
      ['Outil', (OUTILS_ELECTRO[i.outil] || i.outil) + (i.slave ? ' — ' + i.slave : '')]
    ].map(([g, d]) => h('tr', [
      h('td', { style: { width: '38mm', fontWeight: '700' } }, g),
      h('td', d)
    ])))),

    modifs.length ? h('div', { style: { marginBottom: '4mm' } }, [
      h('div', { style: { fontWeight: '700', fontSize: '9pt', marginBottom: '2mm' } },
        'Ce qui a été programmé'),
      h('table', h('tbody', modifs.map(m => h('tr', [
        h('td', { style: { width: '8mm', textAlign: 'center' } }, '•'),
        h('td', MODIFICATIONS_ELECTRO[m].nom),
        h('td', { style: { width: '42mm' } },
          MODIFICATIONS_ELECTRO[m].route === false ? 'hors homologation route' : '')
      ]))))
    ]) : null,

    h('div', { style: { fontWeight: '700', fontSize: '9pt', marginBottom: '2mm' } }, 'Déroulé'),
    h('table', { style: { marginBottom: '4mm' } },
      h('tbody', Object.keys(CONTROLES_ELECTRO).map(k => h('tr', [
        h('td', { style: { width: '8mm', textAlign: 'center' } }, coches[k] ? '☑' : '☐'),
        h('td', CONTROLES_ELECTRO[k].nom)
      ])))),

    (i.fichiers || []).length ? h('div', { style: { marginBottom: '4mm' } }, [
      h('div', { style: { fontWeight: '700', fontSize: '9pt', marginBottom: '2mm' } },
        'Fichiers conservés à l’atelier'),
      h('table', [
        h('thead', h('tr', [h('th', 'Rôle'), h('th', 'Nom'), h('th', 'Rangé')])),
        h('tbody', i.fichiers.map(f => h('tr', [
          h('td', { style: { width: '24mm' } }, f.role || ''),
          h('td', f.nom || ''),
          h('td', { style: { width: '48mm' } }, f.ou || '')
        ])))
      ])
    ]) : null,

    bloc('Résultat', i.resultat),
    bloc('Notes d’atelier', i.notes),

    h('div', { style: { fontSize: '8.5pt', marginTop: '2mm' } },
      'Intervenant : ' + (par ? lit.nomUtilisateur(par) : '—')
      + (nombre(i.dureeMin, 0) ? ' · Durée : ' + fmt.duree(nombre(i.dureeMin, 0) * 60000) : '')),

    horsRoute.length ? h('div', {
      style: { border: '.5pt solid #000', padding: '3mm', marginTop: '4mm', fontSize: '8.5pt' }
    }, [
      h('div', { style: { fontWeight: '700' } }, 'Mention importante'),
      h('div', 'Les modifications suivantes ne sont pas homologuées pour un usage sur '
        + 'la voie publique : ' + horsRoute.map(m => MODIFICATIONS_ELECTRO[m].nom).join(', ')
        + '. Le véhicule est remis à son propriétaire, qui en assume l’usage.')
    ]) : null,

    h('div.doc__signature', [
      h('div', h('div', { style: { fontSize: '8.5pt' } },
        'Le client reconnaît avoir pris connaissance des travaux réalisés '
        + 'sur le calculateur de son véhicule.')),
      h('div.doc__cadre-signature', [h('div', 'Signature du client')])
    ])
  ]));

  setTimeout(() => {
    window.print();
    setTimeout(() => poser(zone, []), 800);
  }, 120);
}
