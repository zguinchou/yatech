/* ==========================================================================
   YATECH — vérifications du métier
   --------------------------------------------------------------------------
   À lancer avec :   node tests/metier.mjs

   Les règles qui coûtent de l'argent quand elles cèdent : le stock qu'on sort
   deux fois, les crédits débités en double, la place de parc occupée par deux
   voitures, le devis accepté qui écrase le travail en cours.

   Ces règles vivent dans domain/actions.js. Elles ne demandent pas de
   navigateur : c'est du raisonnement sur l'état, et ça se vérifie ici.
   ========================================================================== */

import { S } from '../js/core/store.js';
import * as act from '../js/domain/actions.js';
import * as lit from '../js/domain/selecteurs.js';
import { totaux, contexte, contexteDe } from '../js/domain/calculs.js';
import { ficheCalculateur, calculateursConnus, conseilAcces, cleCalculateur,
  controlesManquants, ecritDansLeBoitier, programmesFrequents,
  programmesNonFactures, programmesDuDossier } from '../js/domain/calculateurs.js';
import { neuf, normaliser, nouveauClient, nouveauVehicule, nouvellePiece,
  nouvellePrestation, nouvelleLigne } from '../js/domain/schema.js';

let passes = 0, echecs = 0;
const groupes = [];
let g = null;

function groupe(nom, fn) {
  g = { nom, lignes: [] };
  groupes.push(g);
  /* Chaque groupe repart d'un garage neuf : un test ne doit jamais dépendre
     de ce que le précédent a laissé derrière lui. */
  S.etat = normaliser(neuf());
  S.moi = { id: 'usr_essai', nom: 'Essai', prenom: 'Jean' };
  fn(monter());
}

function verifie(quoi, obtenu, attendu) {
  const ok = JSON.stringify(obtenu) === JSON.stringify(attendu);
  if (ok) { passes++; g.lignes.push('  ✓ ' + quoi); }
  else {
    echecs++;
    g.lignes.push('  ✗ ' + quoi + '\n      attendu : ' + JSON.stringify(attendu)
      + '\n      obtenu  : ' + JSON.stringify(obtenu));
  }
}
const vrai = (quoi, v) => verifie(quoi, !!v, true);
const faux = (quoi, v) => verifie(quoi, !!v, false);

/** Un garage minimal mais complet : un client, un véhicule, une pièce. */
function monter() {
  const client = nouveauClient({ nom: 'Dupuis', prenom: 'Jean', grille: 'part' });
  const vehicule = nouveauVehicule({ clientId: client.id, immat: 'EJ456QT', marque: 'Peugeot', modele: '308' });
  const piece = nouvellePiece({ ref: 'FIL-1', libelle: 'Filtre à huile', qte: 5, qteMin: 2,
    prixAchat: 4, prixVente: 12, emplacement: 'R1-A-01' });
  S.etat.clients.push(client);
  S.etat.vehicules.push(vehicule);
  S.etat.pieces.push(piece);
  S.etat.utilisateurs.push({ id: 'usr_essai', nom: 'Essai', prenom: 'Jean', role: 'patron', actif: true, preferences: {} });
  return { client, vehicule, piece };
}

/* ==========================================================================
   LE STOCK
   ========================================================================== */

groupe('Sortir les pièces d’un dossier', ({ client, vehicule, piece }) => {
  const d = act.ouvrirDossier({ clientId: client.id, vehiculeId: vehicule.id, titre: 'Révision' });
  act.ajouterPieceAuDossier(d.id, piece.id, 2);

  const r1 = act.servirDossier(d.id);
  verifie('deux pièces sorties', r1.sorties.length, 1);
  verifie('le stock a baissé', lit.piece(S.etat, piece.id).qte, 3);
  verifie('un mouvement est écrit', S.etat.mouvements.length, 1);
  verifie('le mouvement dit d’où à où', [S.etat.mouvements[0].avant, S.etat.mouvements[0].apres], [5, 3]);

  /* Le geste le plus dangereux : appuyer deux fois sur « sortir les pièces ». */
  const r2 = act.servirDossier(d.id);
  verifie('rien ne sort la deuxième fois', r2.sorties.length, 0);
  verifie('le stock n’a pas rebaissé', lit.piece(S.etat, piece.id).qte, 3);

  /* Rendre au stock ce qui n'a pas été monté. */
  const ligne = lit.dossier(S.etat, d.id).lignes[0];
  act.rendreAuStock(d.id, ligne.id);
  verifie('la pièce revient', lit.piece(S.etat, piece.id).qte, 5);
  faux('la ligne n’est plus marquée servie', lit.dossier(S.etat, d.id).lignes[0].sortieFaite);

  /* Et on peut la ressortir. */
  act.servirDossier(d.id);
  verifie('on peut resservir après un retour', lit.piece(S.etat, piece.id).qte, 3);
});

groupe('Le stock ne descend pas sous zéro', ({ piece }) => {
  const m = act.mouvementStock({ pieceId: piece.id, sens: 'sortie', qte: 99 });
  verifie('une sortie plus grande que le stock est refusée', m, null);
  verifie('le stock n’a pas bougé', lit.piece(S.etat, piece.id).qte, 5);

  act.mouvementStock({ pieceId: piece.id, sens: 'sortie', qte: 5 });
  verifie('on peut vider exactement', lit.piece(S.etat, piece.id).qte, 0);

  const inv = act.mouvementStock({ pieceId: piece.id, sens: 'inventaire', qte: 3 });
  verifie('l’inventaire pose la vérité', lit.piece(S.etat, piece.id).qte, 3);
  verifie('l’écart est enregistré', inv.qte, 3);
});

groupe('Servir un dossier quand le stock ne suffit pas', ({ client, vehicule, piece }) => {
  const d = act.ouvrirDossier({ clientId: client.id, vehiculeId: vehicule.id });
  act.ajouterPieceAuDossier(d.id, piece.id, 99);
  const r = act.servirDossier(d.id);
  verifie('rien n’est sorti', r.sorties.length, 0);
  verifie('le manque est signalé', r.manques.length, 1);
  verifie('avec le compte exact', [r.manques[0].demande, r.manques[0].dispo], [99, 5]);
  verifie('le stock est intact', lit.piece(S.etat, piece.id).qte, 5);
});

groupe('Ce qui est réservé mais pas encore sorti', ({ client, vehicule, piece }) => {
  const d = act.ouvrirDossier({ clientId: client.id, vehiculeId: vehicule.id });
  act.ajouterPieceAuDossier(d.id, piece.id, 2);
  verifie('deux pièces réservées', lit.reservations(S.etat).get(piece.id), 2);
  act.servirDossier(d.id);
  verifie('plus rien de réservé une fois sorti', lit.reservations(S.etat).get(piece.id), undefined);

  /* Un dossier rendu ne réserve plus rien, même si la sortie n'a pas été faite. */
  const d2 = act.ouvrirDossier({ clientId: client.id, vehiculeId: vehicule.id });
  act.ajouterPieceAuDossier(d2.id, piece.id, 1);
  verifie('un dossier ouvert réserve', lit.reservations(S.etat).get(piece.id), 1);
  act.changerEtape(d2.id, 'livre');
  verifie('un dossier rendu ne réserve plus', lit.reservations(S.etat).get(piece.id), undefined);
});

/* ==========================================================================
   LE PARC
   ========================================================================== */

groupe('Deux voitures ne tiennent pas sur une place', ({ client, vehicule }) => {
  const a = act.ouvrirDossier({ clientId: client.id, vehiculeId: vehicule.id, titre: 'A' });
  const b = act.ouvrirDossier({ clientId: client.id, vehiculeId: vehicule.id, titre: 'B' });

  vrai('la première se gare', act.garer(a.id, 'A1'));
  faux('la seconde est refusée', act.garer(b.id, 'A1'));
  verifie('elle n’a pas de place', lit.dossier(S.etat, b.id).place, null);
  verifie('le plan reste cohérent', lit.conflitsParc(S.etat).length, 0);

  /* Une fois la première partie, la place se libère. */
  act.changerEtape(a.id, 'livre');
  verifie('un véhicule rendu libère sa place', lit.dossier(S.etat, a.id).place, null);
  vrai('la seconde peut s’y garer', act.garer(b.id, 'A1'));
});

groupe('Le motif de parc suit l’étape', ({ client, vehicule }) => {
  const d = act.ouvrirDossier({ clientId: client.id, vehiculeId: vehicule.id });
  act.garer(d.id, 'B2');
  act.changerEtape(d.id, 'piece');
  verifie('attente de pièce', lit.dossier(S.etat, d.id).motifParc, 'piece');
  act.changerEtape(d.id, 'atelier');
  verifie('travaux en cours', lit.dossier(S.etat, d.id).motifParc, 'travaux');
  act.changerEtape(d.id, 'pret');
  verifie('prêt à rendre', lit.dossier(S.etat, d.id).motifParc, 'pret');
});

/* ==========================================================================
   LES DEVIS
   ========================================================================== */

groupe('Le cycle d’un devis', ({ client, vehicule }) => {
  const d = act.ouvrirDossier({ clientId: client.id, vehiculeId: vehicule.id, titre: 'Freins' });
  act.ajouterLigne(d.id, { type: 'mo', libelle: 'Plaquettes avant', qte: 1, prixHT: 65 });

  const dv = act.creerDevis(d.id);
  verifie('le devis part en brouillon', dv.statut, 'brouillon');
  verifie('il porte une copie des lignes', dv.lignes.length, 1);
  verifie('c’est la version 1', dv.version, 1);

  /* La copie doit être franche : modifier le dossier ne doit pas réécrire un
     devis déjà établi. */
  act.ajouterLigne(d.id, { type: 'piece', libelle: 'Plaquettes', qte: 1, prixHT: 62 });
  verifie('le devis ne suit pas le dossier', lit.devis(S.etat, dv.id).lignes.length, 1);
  verifie('le dossier a bien deux lignes', lit.dossier(S.etat, d.id).lignes.length, 2);

  act.envoyerDevis(dv.id);
  verifie('envoyé', lit.devis(S.etat, dv.id).statut, 'envoye');
  verifie('le dossier passe en attente d’accord', lit.dossier(S.etat, d.id).etape, 'accord');

  act.accepterDevis(dv.id, { nom: 'Jean Dupuis' });
  verifie('accepté', lit.devis(S.etat, dv.id).statut, 'accepte');
  verifie('la signature est gardée', lit.devis(S.etat, dv.id).signature.nom, 'Jean Dupuis');
  verifie('le dossier reprend les lignes acceptées', lit.dossier(S.etat, d.id).lignes.length, 1);
  verifie('et passe en atelier', lit.dossier(S.etat, d.id).etape, 'atelier');
});

groupe('Une deuxième version de devis', ({ client, vehicule }) => {
  const d = act.ouvrirDossier({ clientId: client.id, vehiculeId: vehicule.id });
  act.ajouterLigne(d.id, { type: 'mo', libelle: 'Diagnostic', qte: 1, prixHT: 75 });
  const v1 = act.creerDevis(d.id);
  act.envoyerDevis(v1.id);
  act.refuserDevis(v1.id, 'Trop cher');
  verifie('refusé', lit.devis(S.etat, v1.id).statut, 'refuse');

  act.ajouterLigne(d.id, { type: 'mo', libelle: 'Remise commerciale', qte: 1, prixHT: -15 });
  const v2 = act.creerDevis(d.id);
  verifie('la version s’incrémente', v2.version, 2);
  verifie('les deux devis coexistent', lit.devisDuDossier(S.etat, d.id).length, 2);
  verifie('les numéros diffèrent', v1.numero !== v2.numero, true);
});

/* ==========================================================================
   LES FACTURES
   ========================================================================== */

groupe('Une facture ne se crée qu’une fois', ({ client, vehicule }) => {
  const d = act.ouvrirDossier({ clientId: client.id, vehiculeId: vehicule.id });
  act.ajouterLigne(d.id, { type: 'forfait', libelle: 'Révision', qte: 1, prixHT: 100 });

  const f1 = act.creerFacture(d.id);
  const f2 = act.creerFacture(d.id);
  verifie('la deuxième demande rend la même facture', f1.id, f2.id);
  verifie('une seule facture existe', S.etat.factures.length, 1);

  /* La facture est figée elle aussi. */
  act.ajouterLigne(d.id, { type: 'piece', libelle: 'Filtre', qte: 1, prixHT: 12 });
  verifie('la facture ne suit pas le dossier', lit.facture(S.etat, f1.id).lignes.length, 1);
});

groupe('Encaisser', ({ client, vehicule }) => {
  const d = act.ouvrirDossier({ clientId: client.id, vehiculeId: vehicule.id });
  act.ajouterLigne(d.id, { type: 'forfait', libelle: 'Révision', qte: 1, prixHT: 100 });
  const f = act.creerFacture(d.id);
  act.emettreFacture(f.id);
  const t0 = totaux(lit.facture(S.etat, f.id), lit.prixDe(S.etat, client.id));
  verifie('120 € TTC', t0.ttc, 120);

  act.encaisser(f.id, 50, 'cb');
  verifie('acompte', lit.facture(S.etat, f.id).statut, 'partiel');
  verifie('reste 70 €', totaux(lit.facture(S.etat, f.id), lit.prixDe(S.etat, client.id)).reste, 70);

  act.encaisser(f.id, 70, 'especes');
  verifie('soldée', lit.facture(S.etat, f.id).statut, 'reglee');
  verifie('reste 0', totaux(lit.facture(S.etat, f.id), lit.prixDe(S.etat, client.id)).reste, 0);

  /* Un remboursement : un règlement négatif rouvre la facture. */
  act.encaisser(f.id, -20, 'especes', 'Geste commercial');
  verifie('un avoir rouvre la facture', lit.facture(S.etat, f.id).statut, 'partiel');
  verifie('reste 20 €', totaux(lit.facture(S.etat, f.id), lit.prixDe(S.etat, client.id)).reste, 20);

  verifie('un règlement à zéro est ignoré', act.encaisser(f.id, 0, 'cb'), null);
});

groupe('Ce qu’un client doit', ({ client, vehicule }) => {
  const d = act.ouvrirDossier({ clientId: client.id, vehiculeId: vehicule.id });
  act.ajouterLigne(d.id, { type: 'forfait', libelle: 'Révision', qte: 1, prixHT: 100 });
  const f = act.creerFacture(d.id);
  verifie('une facture non émise ne compte pas comme due',
    lit.duPar(S.etat, client.id).total, 0);
  act.emettreFacture(f.id);
  verifie('une fois émise, elle compte', lit.duPar(S.etat, client.id).total, 120);
  act.encaisser(f.id, 120, 'cb');
  verifie('soldée, elle ne compte plus', lit.duPar(S.etat, client.id).total, 0);
});

/* ==========================================================================
   LES CRÉDITS AUTOTUNER
   ========================================================================== */

groupe('Les crédits ne se débitent qu’une fois', ({ client, vehicule }) => {
  act.rechargerCredits(25, 750, 'Recharge');
  verifie('solde après recharge', lit.soldeCredits(S.etat), 25);
  verifie('le prix du crédit se déduit', S.etat.reglages.prixCredit, 30);

  const i = act.enregistrerIntervention({
    vehiculeId: vehicule.id, clientId: client.id,
    operation: 'ecriture', protocole: 'bench', credits: 2, etat: 'prevu'
  });
  verifie('une intervention prévue ne débite rien', lit.soldeCredits(S.etat), 25);

  act.terminerIntervention(i.id, 'ok');
  verifie('réussie, elle débite', lit.soldeCredits(S.etat), 23);

  /* Rouvrir puis refermer ne doit pas manger deux fois les crédits. */
  act.terminerIntervention(i.id, 'encours');
  act.terminerIntervention(i.id, 'ok');
  verifie('rouvrir puis refermer ne redébite pas', lit.soldeCredits(S.etat), 23);

  /* Une intervention enregistrée directement en « réussie » débite tout de suite. */
  act.enregistrerIntervention({ vehiculeId: vehicule.id, credits: 1, etat: 'ok' });
  verifie('une réussite immédiate débite', lit.soldeCredits(S.etat), 22);

  /* Corriger le nombre de crédits d'une intervention déjà réussie doit
     ajuster le solde de la différence, pas ne rien faire. */
  act.modifierIntervention(i.id, { credits: 3 });
  verifie('un crédit de plus est retiré', lit.soldeCredits(S.etat), 21);
  act.modifierIntervention(i.id, { credits: 1 });
  verifie('un crédit de moins est rendu', lit.soldeCredits(S.etat), 23);

  /* Une intervention qu'on requalifie en échec rend ses crédits : c'est
     l'enregistrement qui était faux. L'appareil, lui, garde le dernier mot
     par « Corriger le solde ». */
  act.terminerIntervention(i.id, 'echec');
  verifie('requalifiée en échec, elle rend ses crédits', lit.soldeCredits(S.etat), 24);
  act.terminerIntervention(i.id, 'ok');
  verifie('et les reprend si on la remet en réussite', lit.soldeCredits(S.etat), 23);

  act.ajusterCredits(19, 'Relevé sur l’appareil');
  verifie('la correction fait foi', lit.soldeCredits(S.etat), 19);
  verifie('et laisse une trace', S.etat.credits.historique.slice(-1)[0].sens, 'ajustement');
});

groupe('Un atelier qui ne compte pas ses crédits', ({ client, vehicule }) => {
  act.rechargerCredits(10, 300, 'Recharge');
  S.etat.reglages.suiviCredits = false;

  const i = act.enregistrerIntervention({
    vehiculeId: vehicule.id, clientId: client.id,
    operation: 'ecriture', protocole: 'bench', credits: 2, etat: 'ok'
  });
  verifie('le solde ne bouge plus', lit.soldeCredits(S.etat), 10);
  verifie('mais le nombre reste noté sur l’intervention', i.credits, 2);
  verifie('et l’alerte de solde bas se tait',
    lit.alertes(S.etat).filter(a => a.cle === 'credits').length, 0);

  /* Rallumé, le compteur reprend la main sans avoir rien perdu. */
  S.etat.reglages.suiviCredits = true;
  act.modifierIntervention(i.id, { credits: 2 });
  verifie('rallumé, il rattrape le retard', lit.soldeCredits(S.etat), 8);
});

/* ==========================================================================
   LES PIÈCES QU'ON COMMANDE
   ========================================================================== */

groupe('Commander une pièce, l’attendre, la recevoir', ({ client, vehicule }) => {
  const f = { id: 'four1', nom: 'Doyen Auto' };
  S.etat.fournisseurs.push(f);

  const d = act.ouvrirDossier({ clientId: client.id, vehiculeId: vehicule.id, etape: 'piece' });
  act.ajouterLigne(d.id, { type: 'piece', libelle: 'Démarreur', qte: 1, prixHT: 265 });
  act.ajouterLigne(d.id, { type: 'mo', libelle: 'Pose', qte: 1.5, prixHT: 68 });
  const frais = lit.dossier(S.etat, d.id);
  const piece = frais.lignes.find(l => l.type === 'piece');
  const mo = frais.lignes.find(l => l.type === 'mo');

  /* Rien n'est suivi tant qu'on ne l'a pas demandé : une pièce du rayon n'a
     pas à figurer dans une commande. */
  verifie('rien en commande au départ', lit.etatCommandes(frais).total, 0);
  verifie('aucune commande en cours dans l’atelier', lit.commandesEnCours(S.etat).length, 0);

  act.suivreCommande(d.id, piece.id, true);
  verifie('la pièce passe à commander',
    lit.dossier(S.etat, d.id).lignes.find(l => l.id === piece.id).commande, 'a_commander');
  verifie('et remonte dans l’atelier', lit.commandesEnCours(S.etat).length, 1);

  /* La main-d'œuvre ne se commande pas : le schéma le refuse. */
  act.suivreCommande(d.id, mo.id, true);
  const propre = normaliser(JSON.parse(JSON.stringify(S.etat)));
  verifie('une ligne de main-d’œuvre ne se commande pas',
    propre.dossiers.find(x => x.id === d.id).lignes.find(l => l.id === mo.id).commande, null);

  /* On passe commande. */
  const hier = Date.now() - 86400000;
  act.commanderPiece(d.id, piece.id, { fournisseurId: f.id, attendueLe: hier });
  let l = lit.dossier(S.etat, d.id).lignes.find(x => x.id === piece.id);
  verifie('elle est commandée', l.commande, 'commandee');
  verifie('chez le bon fournisseur', l.fournisseurId, 'four1');
  vrai('la date de commande est notée', l.commandeLe > 0);

  /* Annoncée pour hier, toujours pas là : c'est un retard. */
  vrai('annoncée pour hier, elle est en retard', lit.commandeEnRetard(l));
  verifie('l’atelier le voit', lit.commandesEnCours(S.etat).filter(x => x.retard).length, 1);
  verifie('et l’alerte le dit',
    lit.alertes(S.etat).filter(a => a.cle === 'commandes-retard').length, 1);

  /* Elle arrive. */
  act.recevoirPiece(d.id, piece.id);
  l = lit.dossier(S.etat, d.id).lignes.find(x => x.id === piece.id);
  verifie('elle est reçue', l.commande, 'recue');
  vrai('la date de réception est notée', l.recueLe > 0);
  verifie('elle sort des commandes en cours', lit.commandesEnCours(S.etat).length, 0);
  verifie('plus d’alerte de retard',
    lit.alertes(S.etat).filter(a => a.cle === 'commandes-retard').length, 0);
  verifie('le dossier se sait servi', lit.etatCommandes(lit.dossier(S.etat, d.id)).recues, 1);

  /* On s'est trompé : ce n'était pas la bonne. */
  act.annulerReception(d.id, piece.id);
  verifie('annuler la réception la remet en commande',
    lit.dossier(S.etat, d.id).lignes.find(x => x.id === piece.id).commande, 'commandee');

  /* Retirer du suivi efface tout ce qui va avec. */
  act.suivreCommande(d.id, piece.id, false);
  l = lit.dossier(S.etat, d.id).lignes.find(x => x.id === piece.id);
  verifie('retirée du suivi', l.commande, null);
  verifie('et son fournisseur avec', l.fournisseurId, null);
});

groupe('Tout commander d’un coup', ({ client, vehicule }) => {
  const d = act.ouvrirDossier({ clientId: client.id, vehiculeId: vehicule.id, etape: 'piece' });
  for (const nom of ['Plaquettes', 'Disques', 'Capteur ABS']) {
    act.ajouterLigne(d.id, { type: 'piece', libelle: nom, qte: 1, prixHT: 50 });
  }
  for (const l of lit.dossier(S.etat, d.id).lignes) act.suivreCommande(d.id, l.id, true);
  verifie('trois pièces à commander', lit.etatCommandes(lit.dossier(S.etat, d.id)).aCommander, 3);

  /* Une seule est déjà partie : elle ne doit pas être recommandée. */
  const une = lit.dossier(S.etat, d.id).lignes[0];
  act.commanderPiece(d.id, une.id, {});
  const n = act.commanderToutLeDossier(d.id, { attendueLe: Date.now() + 86400000 });
  verifie('les deux restantes partent ensemble', n, 2);
  const bilan = lit.etatCommandes(lit.dossier(S.etat, d.id));
  verifie('plus rien à commander', bilan.aCommander, 0);
  verifie('trois en attente', bilan.commandees, 3);
  verifie('aucune en retard', bilan.retard, 0);
});

/* ==========================================================================
   LA MÉMOIRE DES CALCULATEURS
   ========================================================================== */

groupe('Par où passe ce calculateur', ({ client, vehicule }) => {
  const poser = (o) => act.enregistrerIntervention(Object.assign({
    vehiculeId: vehicule.id, clientId: client.id,
    ecu: { marque: 'Bosch', type: 'EDC17C64', hw: '', sw: '' }
  }, o));

  /* Le vécu de l'atelier : la lecture passe par la prise, l'écriture non. */
  poser({ operation: 'lecture',  protocole: 'obd',   etat: 'ok',    dureeMin: 20 });
  poser({ operation: 'lecture',  protocole: 'obd',   etat: 'ok',    dureeMin: 30 });
  poser({ operation: 'ecriture', protocole: 'obd',   etat: 'echec' });
  poser({ operation: 'ecriture', protocole: 'obd',   etat: 'echec' });
  poser({ operation: 'ecriture', protocole: 'bench', etat: 'ok',    dureeMin: 45, credits: 2,
    notes: 'Alim 12 V stable, sinon il décroche' });
  /* Une intervention seulement prévue n'apprend rien : elle n'a pas eu lieu. */
  poser({ operation: 'ecriture', protocole: 'boot',  etat: 'prevu' });

  const f = ficheCalculateur(S.etat, 'edc17-c64');
  vrai('l’orthographe n’empêche pas de retrouver le boîtier', !!f);
  verifie('les tentatives comptent, pas les intentions', f.nb, 5);
  verifie('la marque est retenue', f.marque, 'Bosch');

  const lecture = conseilAcces(f, 'lecture');
  verifie('la lecture passe par l’OBD', lecture.sure.protocole, 'obd');
  verifie('deux fois sur deux', lecture.sure.ok, 2);
  verifie('en 25 min environ', lecture.sure.minutesTypiques, 25);
  verifie('rien à éviter en lecture', lecture.echouees.length, 0);

  const ecriture = conseilAcces(f, 'ecriture');
  verifie('l’écriture passe par le bench', ecriture.sure.protocole, 'bench');
  verifie('pour deux crédits', ecriture.sure.creditsTypiques, 2);
  verifie('avec l’astuce de la dernière fois', ecriture.sure.astuce,
    'Alim 12 V stable, sinon il décroche');
  verifie('et l’OBD est à éviter', ecriture.echouees.map(v => v.protocole), ['obd']);
  verifie('il a coûté deux essais', ecriture.echouees[0].ko, 2);
  /* Le boot n'a jamais été tenté : on ne le déconseille pas, on se tait. */
  verifie('le boot jamais tenté n’apparaît pas', ecriture.voies.length, 2);

  verifie('rien à dire d’une opération jamais faite', conseilAcces(f, 'cle'), null);
  verifie('ni d’un boîtier jamais ouvert', ficheCalculateur(S.etat, 'MED17'), null);
  verifie('ni d’un type vide', ficheCalculateur(S.etat, '  '), null);

  /* Une intervention ouverte en modification ne doit pas se compter elle-même :
     sinon elle cite son propre accès comme s'il avait fait ses preuves. */
  const laBench = S.etat.interventions.find(x => x.protocole === 'bench' && x.etat === 'ok');
  const sansElle = ficheCalculateur(S.etat, 'EDC17C64', laBench.id);
  verifie('exclue, elle ne compte plus', sansElle.nb, f.nb - 1);
  verifie('et son accès n’est plus une preuve',
    (conseilAcces(sansElle, 'ecriture').sure || {}).protocole, undefined);
  verifie('les autres opérations ne bougent pas',
    conseilAcces(sansElle, 'lecture').sure.ok, 2);

  const connus = calculateursConnus(S.etat);
  verifie('un seul boîtier connu', connus.length, 1);
  verifie('les deux orthographes ne font qu’un', cleCalculateur('EDC17 C64'), 'EDC17C64');
});

groupe('Le déroulé qu’on ne saute pas', () => {
  verifie('une écriture écrit', ecritDansLeBoitier('ecriture'), true);
  verifie('un codage aussi', ecritDansLeBoitier('codage'), true);
  verifie('une lecture, non', ecritDansLeBoitier('lecture'), false);
  verifie('un diagnostic non plus', ecritDansLeBoitier('diagnostic'), false);

  /* Relever des défauts ne brique rien : on ne demande rien. */
  verifie('rien à cocher pour une lecture',
    controlesManquants({ operation: 'lecture', etat: 'ok', controles: {} }).length, 0);

  /* Une écriture réussie sans original sauvegardé : c'est LA chose à
     rattraper avant que la voiture reparte. */
  const nus = controlesManquants({ operation: 'ecriture', etat: 'ok', controles: {} });
  verifie('deux points clés manquent', nus.map(c => c.cle), ['origine', 'charge']);

  verifie('cochés, plus rien ne manque',
    controlesManquants({ operation: 'ecriture', etat: 'ok',
      controles: { origine: true, charge: true } }).length, 0);

  /* Un échec, on ne le sermonne pas : justement, ça n'a pas marché. */
  verifie('un échec ne réclame rien',
    controlesManquants({ operation: 'ecriture', etat: 'echec', controles: {} }).length, 0);

  /* Les cases secondaires ne bloquent pas : elles renseignent. */
  verifie('le checksum ne bloque pas',
    controlesManquants({ operation: 'ecriture', etat: 'ok',
      controles: { origine: true, charge: true } }).map(c => c.cle), []);
});

groupe('Ce que l’atelier programme', ({ client, vehicule }) => {
  const poser = (o) => act.enregistrerIntervention(Object.assign({
    vehiculeId: vehicule.id, clientId: client.id,
    ecu: { marque: 'Bosch', type: 'EDC17C64' }, operation: 'ecriture', protocole: 'bench'
  }, o));

  poser({ etat: 'ok', dureeMin: 50, modifications: ['stage1', 'egr'] });
  poser({ etat: 'ok', dureeMin: 60, modifications: ['stage1', 'fap'] });
  poser({ etat: 'ok', dureeMin: 40, modifications: ['stage1'] });
  /* Une tentative ratée ne compte pas comme un programme vendu. */
  poser({ etat: 'echec', dureeMin: 30, modifications: ['stage1', 'adblue'] });

  const top = programmesFrequents(S.etat);
  verifie('le Stage 1 arrive en tête', top[0].cle, 'stage1');
  verifie('trois fois, pas quatre', top[0].nb, 3);
  verifie('en cinquante minutes', top[0].minutesTypiques, 50);
  verifie('l’AdBlue raté n’est pas compté',
    top.filter(m => m.cle === 'adblue').length, 0);
  verifie('le retrait de FAP est marqué hors route',
    top.find(m => m.cle === 'fap').route, false);
  verifie('le Stage 1, non', top.find(m => m.cle === 'stage1').route, undefined);

  /* La fiche du boîtier retient aussi ce qu'on y a programmé. */
  const f = ficheCalculateur(S.etat, 'EDC17C64');
  verifie('le boîtier sait ce qu’on lui fait', f.modifications[0].cle, 'stage1');
  verifie('trois fois là aussi', f.modifications[0].nb, 3);

  /* Une clé inconnue ne doit pas polluer : le schéma la jette. */
  const sale = act.enregistrerIntervention({
    vehiculeId: vehicule.id, operation: 'ecriture', etat: 'ok',
    modifications: ['stage1', 'nawak', 'stage1']
  });
  const propre = normaliser(JSON.parse(JSON.stringify(S.etat)))
    .interventions.find(x => x.id === sale.id);
  verifie('les clés inventées sautent, les doublons aussi',
    propre.modifications, ['stage1']);
});

/* ==========================================================================
   LE MÉNAGE
   ========================================================================== */

groupe('Le ménage n’emporte pas le travail en cours', ({ client, vehicule }) => {
  const JOUR = 86400000;
  const enCours = act.ouvrirDossier({ clientId: client.id, vehiculeId: vehicule.id, titre: 'En cours' });
  const vieux = act.ouvrirDossier({ clientId: client.id, vehiculeId: vehicule.id, titre: 'Vieux' });
  act.changerEtape(vieux.id, 'livre');
  /* On le vieillit de six mois. */
  vieux.sortie = Date.now() - 180 * JOUR;
  vieux.maj = vieux.sortie;

  act.poserCreneau({ userId: 'usr_essai', titre: 'Ancien', debut: Date.now() - 200 * JOUR,
    fin: Date.now() - 200 * JOUR + 3600000 });
  act.poserCreneau({ userId: 'usr_essai', titre: 'Demain', debut: Date.now() + JOUR,
    fin: Date.now() + JOUR + 3600000 });

  const bilan = act.menage({ jours: 90, dossiers: true });
  verifie('le créneau ancien est effacé', bilan.creneaux, 1);
  verifie('le créneau à venir reste', S.etat.creneaux.length, 1);
  verifie('le vieux dossier rendu est archivé', bilan.dossiers, 1);
  faux('le dossier en cours n’est pas archivé', lit.dossier(S.etat, enCours.id).archive);
  vrai('le vieux, si', lit.dossier(S.etat, vieux.id).archive);
});

/* ==========================================================================
   L'ÉLECTRONIQUE ET LA TVA FIGÉE
   ========================================================================== */

groupe('La franchise d’un document figé par la v2-15 survit à la mise à jour', () => {
  /* La v2-15 figeait les documents partis d'un garage en franchise à 0 %,
     sans `tvaFranchise` : « figé à 0 » voulait dire « en franchise ». Le champ
     absent devenait `false`, la facture passait assujettie, perdait la mention
     293 B et taxait sa ligne à 5,5 % : soldée, elle redevenait due. */
  const ligne = { id: 'l1', type: 'piece', libelle: 'Filtre', qte: 1, prixHT: 100, tva: 5.5 };
  const e = normaliser({
    version: 3,
    reglages: { tvaApplicable: false },
    factures: [
      { id: 'f1', numero: 'F-0142', statut: 'reglee', tauxTva: 0, emiseLe: 1,
        lignes: [ligne], reglements: [{ id: 'r1', montant: 100 }] },
      /* La même, déjà réécrite par la version qui écrivait `false`. */
      { id: 'f2', numero: 'F-0143', statut: 'reglee', tauxTva: 0, tvaFranchise: false, emiseLe: 1,
        lignes: [ligne], reglements: [{ id: 'r2', montant: 100 }] },
      /* Une facture assujettie à 20 % ne bouge pas. */
      { id: 'f3', numero: 'F-0144', statut: 'emise', tauxTva: 20, emiseLe: 1,
        lignes: [ligne], reglements: [] }
    ],
    devis: [{ id: 'd1', numero: 'D-0042', statut: 'envoye', tauxTva: 0, lignes: [ligne] }]
  });
  const [f1, f2, f3] = e.factures;
  const ctx = contexte(e.reglages);
  verifie('la facture de la v2-15 reste en franchise', f1.tvaFranchise, true);
  verifie('donc la mention 293 B s’imprime', contexteDe(f1, ctx).tvaApplicable, false);
  verifie('et la facture soldée reste soldée', totaux(f1, ctx).reste, 0);
  verifie('celle déjà réécrite est rattrapée', f2.tvaFranchise, true);
  verifie('le devis aussi', e.devis[0].tvaFranchise, true);
  verifie('une facture à 20 % reste assujettie', f3.tvaFranchise, false);
  verifie('le modèle est enregistré', e.version, 4);

  /* Le rattrapage ne repasse pas : après le modèle 4, « 0 % assujetti » est un
     choix, et on le respecte. */
  const apres = normaliser({ version: 4, factures: [
    { id: 'f9', statut: 'emise', tauxTva: 0, tvaFranchise: false, lignes: [], reglements: [] }] });
  verifie('un 0 % assujetti d’après le modèle 4 le reste', apres.factures[0].tvaFranchise, false);
});

/** Un catalogue d'essai, pour les programmes du boîtier. */
const prestationEssai = (o) => Object.assign(nouvellePrestation(o), { actif: o.actif !== false });
const lignePosee = (p) => nouvelleLigne({ type: p.type, libelle: p.libelle, ref: p.code, qte: 1,
  prixHT: p.prixHT, prestationId: p.id });
const bilanElectro = (prestations, programmes, lignes) => {
  const etat = { prestations, factures: [], dossiers: [],
    interventions: [{ id: 'i1', dossierId: 'd1', etat: 'ok', modifications: programmes }] };
  const r = programmesNonFactures(etat, { id: 'd1', lignes }, contexte({}));
  return {
    manquants: r.manquants.map(m => m.prestation.code + ' ' + m.prix),
    aTrancher: r.aTrancher.map(x => x.nom + ' : ' + x.enConcurrence.map(p => p.code).join(' ou ')),
    recouvre: r.aTrancher.map(x => x.recouvre.map(y => y.prestation.code).join(',')),
    enTrop: r.aTrancher.map(x => x.candidats.map(c => c.enTrop.join('+')).join(' | ')),
    sansTarif: r.sansTarif.map(x => x.nom),
    /* Ce que dit la pastille de chaque programme : vert si facturé. */
    factures: programmesDuDossier(etat, { id: 'd1', lignes }, contexte({}))
      .filter(x => x.facture).map(x => x.cle)
  };
};

groupe('Un pack au catalogue ne fait pas taire l’alerte', () => {
  /* L'écran Tarifs conseille de déclarer un « Pack Stage 1 + décata ». La clé
     Stage 1 avait alors deux déclarantes, on refusait de choisir, et plus
     aucun Stage 1 oublié n'était signalé. */
  const rep01 = prestationEssai({ code: 'REP-01', libelle: 'Stage 1', type: 'electro', prixHT: 390, modifs: ['stage1'] });
  const rep08 = prestationEssai({ code: 'REP-08', libelle: 'Retrait catalyseur / sonde lambda', type: 'electro', prixHT: 250, modifs: ['cata', 'lambda'] });
  const pack = prestationEssai({ code: 'PCK-01', libelle: 'Pack Stage 1 + décata', type: 'forfait', prixHT: 560, modifs: ['stage1', 'cata'] });
  const cat = [rep01, rep08, pack];

  verifie('un Stage 1 seul réclame REP-01, pas le pack',
    bilanElectro(cat, ['stage1'], []).manquants, ['REP-01 390']);
  verifie('un Stage 1 + décata réclame le pack, une seule ligne',
    bilanElectro(cat, ['stage1', 'cata'], []).manquants, ['PCK-01 560']);
  verifie('le pack posé éteint le Stage 1 seul',
    bilanElectro(cat, ['stage1'], [lignePosee(pack)]).manquants, []);
  verifie('et le Stage 1 + décata',
    bilanElectro(cat, ['stage1', 'cata'], [lignePosee(pack)]).manquants, []);
  /* REP-08 seule facture la sonde : elle sera posée, donc le pack qui
     facturerait aussi le catalyseur est écarté. */
  verifie('Stage 1 + décata + lambda : REP-01 et REP-08, pas le catalyseur deux fois',
    bilanElectro(cat, ['stage1', 'cata', 'lambda'], []).manquants, ['REP-01 390', 'REP-08 250']);
  /* Le pack posé couvre le catalyseur : REP-08 pour la sonde le facturerait
     une seconde fois : pas de bouton plutôt qu'une facture en double. */
  const lambdaEnPlus = bilanElectro(cat, ['stage1', 'cata', 'lambda'], [lignePosee(pack)]);
  verifie('pack posé, lambda en plus : pas de seconde ligne catalyseur', lambdaEnPlus.manquants, []);
  /* Mais pas muette non plus : la ligne du pack ne facture pas la sonde. La
     compter comme une ligne de REP-08 rendait la sonde verte, « sur une ligne
     du dossier », alors qu'aucune ligne ne la facture. */
  /* Et le pack déjà posé n'est pas une candidate pour la sonde : il ne la
     facture pas, le reposer facturait Stage 1 et décata deux fois. */
  verifie('la sonde est à trancher, avec REP-08 seule candidate',
    lambdaEnPlus.aTrancher, ['Sonde lambda : REP-08']);
  verifie('le pack posé est dit « recouvert », pas proposé', lambdaEnPlus.recouvre, ['PCK-01']);
  verifie('et ce que REP-08 refacturerait est nommé', lambdaEnPlus.enTrop, ['Catalyseur']);
  verifie('et sa pastille ne passe pas au vert', lambdaEnPlus.factures, ['stage1', 'cata']);

  /* Lundi, le Stage 1 est fait et le bouton pose REP-01. Plus tard, le décata
     est programmé sur le même dossier. Ni REP-08 (pas de sonde) ni le pack
     (Stage 1 déjà facturé) ne tiennent : c'est à trancher. La ligne REP-01
     prouvait le Stage 1 du pack, et le pack passait pour facturer le
     catalyseur : 250 € disparaissaient, pastille verte. */
  const decataApres = bilanElectro(cat, ['stage1', 'cata'], [lignePosee(rep01)]);
  verifie('REP-01 posé puis décata : le catalyseur est à trancher',
    decataApres.aTrancher, ['Catalyseur : REP-08 ou PCK-01']);
  verifie('et chacune dit ce qu’elle facturerait en trop',
    decataApres.enTrop, ['Sonde lambda | Stage 1']);
  verifie('et pas facturé', decataApres.factures, ['stage1']);
  const tapee = bilanElectro(cat, ['stage1', 'cata'], [nouvelleLigne({ type: 'electro',
    libelle: 'Reprogrammation Stage 1', qte: 1, prixHT: 390 })]);
  verifie('même chose avec un Stage 1 tapé à la main',
    [tapee.aTrancher, tapee.factures], [['Catalyseur : REP-08 ou PCK-01'], ['stage1']]);
  const egalite = bilanElectro(cat, ['cata'], []);
  verifie('une vraie égalité est à trancher, dans l’alerte',
    egalite.aTrancher, ['Catalyseur : REP-08 ou PCK-01']);
  verifie('et pas rangée parmi les programmes sans tarif', egalite.sansTarif, []);

  /* Deux prestations seules à déclarer leur programme, qui se recouvrent :
     les poser toutes deux facturait le catalyseur deux fois. */
  const x = prestationEssai({ code: 'X', libelle: 'X', type: 'forfait', prixHT: 500, modifs: ['stage1', 'cata'] });
  const y = prestationEssai({ code: 'Y', libelle: 'Y', type: 'forfait', prixHT: 300, modifs: ['cata', 'lambda'] });
  const xy = bilanElectro([x, y], ['stage1', 'cata', 'lambda'], []);
  verifie('deux prestations qui se recouvrent ne sont pas posées', xy.manquants, []);
  /* Mais la question posée est honnête : Y ne facture pas le Stage 1. */
  verifie('chaque programme n’a pour candidates que celles qui le facturent',
    xy.aTrancher, ['Stage 1 : X', 'Catalyseur : X ou Y', 'Sonde lambda : Y']);
  verifie('les autres sont dites « recouvrantes »', xy.recouvre, ['Y', '', 'X']);
});

groupe('Une ligne posée reste facturée quand sa prestation quitte le catalogue', () => {
  /* Lundi REP-06 « Retrait FAP / DPF » est posée ; mardi le garage arrête de
     vendre le FAP seul. La ligne ne comptait plus, et le bouton posait le
     pack FAP + EGR : le FAP facturé deux fois, un EGR jamais fait facturé. */
  for (const variante of ['désactivée', 'supprimée', 'sans déclaration']) {
    const rep06 = prestationEssai({ code: 'REP-06', libelle: 'Retrait FAP / DPF', type: 'electro', prixHT: 290,
      modifs: variante === 'sans déclaration' ? [] : ['fap'], actif: variante === 'sans déclaration' });
    const pack = prestationEssai({ code: 'PCK-02', libelle: 'Pack dépollution FAP + EGR', type: 'forfait', prixHT: 450, modifs: ['fap', 'egr'] });
    const catalogue = variante === 'supprimée' ? [pack] : [rep06, pack];
    verifie('REP-06 ' + variante + ' : le pack n’est pas reproposé',
      bilanElectro(catalogue, ['fap'], [lignePosee(rep06)]).manquants, []);
  }
});

/* ==========================================================================
   BILAN
   ========================================================================== */

for (const gr of groupes) {
  console.log('\n' + gr.nom);
  for (const l of gr.lignes) console.log(l);
}
console.log('\n' + '─'.repeat(56));
console.log(passes + ' vérifications passées, ' + echecs + ' en échec.');
process.exit(echecs ? 1 : 0);
