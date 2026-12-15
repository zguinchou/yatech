/* ==========================================================================
   YATECH — stockage
   --------------------------------------------------------------------------
   Tout tient dans l'appareil. Pas de serveur, pas d'abonnement, rien à
   maintenir : l'outil s'ouvre et fonctionne, y compris sans réseau.

   Trois tiroirs :
     • « etat »    — un seul document JSON : tout le garage. Une écriture, une
                     seule, donc jamais un dossier enregistré sans son client.
     • « fichiers »— les photos et les pièces jointes, en binaire. Séparées,
                     parce qu'un état de 40 Mo serait relu à chaque sauvegarde.
     • « bulletin »— l'entrepôt de secours quand IndexedDB est refusé.

   Ce que ça n'est pas : un partage entre postes. Deux téléphones, deux bases.
   La passerelle de synchronisation (js/core/sync.js) s'occupe de ça, quand
   elle est configurée ; sans elle, on échange par fichier de sauvegarde.
   ========================================================================== */

const NOM_BASE = 'yatech';
const VERSION_BASE = 1;
const TIROIR_ETAT = 'etat';
const TIROIR_FICHIERS = 'fichiers';
const CLE_ETAT = 'document';
const CLE_SECOURS = 'yatech.etat';

/*
 * QUAND CHAQUE TIROIR A ÉTÉ ÉCRIT POUR LA DERNIÈRE FOIS.
 *
 * Il y a deux tiroirs : la base du navigateur, et localStorage quand elle
 * refuse. On peut donc se retrouver avec DEUX documents, dont un seul est à
 * jour — et sans date, rien ne permet de savoir lequel.
 *
 * C'est arrivé : la base se ferme à 14 h sur la tablette de l'atelier, tout
 * l'après-midi s'écrit dans localStorage, et le lendemain matin la relecture
 * préfère la base — le document de 14 h. L'après-midi avait disparu, la copie
 * fraîche était toujours là, et personne ne l'aurait su.
 *
 * L'horodatage vit À CÔTÉ du document, pas dedans : un champ ajouté dans
 * l'état passerait par normaliser() et pourrait s'y faire retirer, et la
 * forme enregistrée dans les bases existantes ne doit pas changer. Absent, il
 * vaut zéro — une base d'avant perd donc la comparaison, ce qui est le bon
 * défaut : le tiroir daté est forcément plus récent qu'un tiroir qui ne
 * datait rien.
 */
const CLE_QUAND = 'enregistre';
const CLE_SECOURS_QUAND = 'yatech.etat.quand';

let base = null;          // la connexion IndexedDB, une fois ouverte
let modeSecours = false;  // vrai si on écrit dans localStorage
let baseConnue = false;   // la base s'est ouverte au moins une fois

/* --------------------------------------------------------------------------
   Ouverture
   -------------------------------------------------------------------------- */

function ouvrirBase() {
  return new Promise((ok, non) => {
    if (typeof indexedDB === 'undefined') return non(new Error('IndexedDB absent'));

    let demande;
    try { demande = indexedDB.open(NOM_BASE, VERSION_BASE); }
    catch (e) { return non(e); }

    demande.onupgradeneeded = () => {
      const b = demande.result;
      if (!b.objectStoreNames.contains(TIROIR_ETAT)) b.createObjectStore(TIROIR_ETAT);
      if (!b.objectStoreNames.contains(TIROIR_FICHIERS)) b.createObjectStore(TIROIR_FICHIERS);
    };
    demande.onsuccess = () => {
      const b = demande.result;
      /* Un autre onglet demande une montée de version : on lâche la connexion,
         sinon il reste bloqué indéfiniment. */
      b.onversionchange = () => { try { b.close(); } catch (e) {} base = null; };
      ok(b);
    };
    demande.onerror = () => non(demande.error || new Error('ouverture refusée'));
    demande.onblocked = () => non(new Error('base bloquée par un autre onglet'));
  });
}

/** Prépare le stockage. Rend le mode retenu : 'base' ou 'secours'. */
export async function demarrer() {
  try {
    base = await ouvrirBase();
    modeSecours = false;
    baseConnue = true;
    return 'base';
  } catch (e) {
    /* Navigation privée, cookies bloqués, page embarquée : IndexedDB peut être
       refusé. On continue en localStorage — moins de place, mais l'outil
       s'ouvre, et c'est tout ce qui compte à cet instant. */
    modeSecours = true;
    return 'secours';
  }
}

export const enSecours = () => modeSecours;

/* --------------------------------------------------------------------------
   Lecture / écriture d'un tiroir
   -------------------------------------------------------------------------- */

function transaction(tiroir, mode) {
  return new Promise((ok, non) => {
    if (!base) return non(new Error('base fermée'));
    let t;
    try { t = base.transaction(tiroir, mode); }
    catch (e) { return non(e); }
    const magasin = t.objectStore(tiroir);
    ok({ t, magasin });
  });
}

/*
 * UNE BASE QUI A LÂCHÉ UNE FOIS N'EST PAS PERDUE POUR LA JOURNÉE.
 *
 * Avant, le premier échec faisait passer l'onglet en secours jusqu'au
 * rechargement : il n'écrivait plus que dans localStorage et ne relisait plus
 * que lui. Pendant ce temps, l'onglet voisin, resté sur la base, continuait
 * d'y écrire. Les deux ne se voyaient plus, et la règle « le plus frais
 * gagne » faisait le reste : la première écriture de l'onglet en secours
 * effaçait le travail de l'autre, à l'écran puis au redémarrage. Et sur une
 * tablette pleine, la place revenue ne servait à rien : on ne retentait
 * jamais la base, et un document trop gros pour localStorage était perdu.
 *
 * Safari ferme la connexion pour de bon : la réutiliser lève à chaque fois.
 * Il faut donc en ROUVRIR une, et retenter une fois. Une seule réouverture à
 * la fois, et pas plus de quelques secondes : une ouverture qui ne répond
 * jamais (Safari encore) bloquerait toutes les écritures derrière elle.
 */
const OUVERTURE_MAX_MS = 4000;
let reouverture = null;

function rouvrir() {
  if (reouverture) return reouverture;
  const ancienne = base;
  reouverture = new Promise((ok, non) => {
    let fini = false;
    const minuteur = setTimeout(() => { fini = true; non(new Error('ouverture trop lente')); }, OUVERTURE_MAX_MS);
    ouvrirBase().then((b) => {
      clearTimeout(minuteur);
      if (fini) { try { b.close(); } catch (e) {} return; }   // arrivée trop tard
      fini = true;
      if (ancienne && ancienne !== b) { try { ancienne.close(); } catch (e) {} }
      base = b;
      ok(b);
    }, (e) => { clearTimeout(minuteur); if (!fini) { fini = true; non(e); } });
  }).finally(() => { reouverture = null; });
  return reouverture;
}

/** Fait un travail sur la base ; s'il échoue, rouvre la connexion et retente
 *  une fois. Lève si la base ne répond toujours pas.
 *  `enAttendant` est appelé AVANT d'attendre la réouverture, qui peut durer
 *  jusqu'à OUVERTURE_MAX_MS : ce qui ne peut pas attendre (mettre le travail
 *  à l'abri) se fait là, pas après. */
async function avecLaBase(travail, enAttendant) {
  try { return await travail(); }
  catch (e) {
    if (enAttendant) enAttendant();
    await rouvrir();
    return travail();
  }
}

function attendre(requete) {
  return new Promise((ok, non) => {
    requete.onsuccess = () => ok(requete.result);
    requete.onerror = () => non(requete.error);
  });
}

/* --------------------------------------------------------------------------
   L'état du garage
   -------------------------------------------------------------------------- */

/** Relit le document complet. Rend null si rien n'a jamais été enregistré. */
export async function lireEtat() {
  /* On ouvre LES DEUX tiroirs et on garde le plus frais. S'arrêter au premier
     qui répond, c'était perdre un après-midi de travail sans le dire. */
  let deLaBase = null, baseQuand = 0;
  /* Même en secours, on regarde la base : un onglet voisin y écrit peut-être
     encore, et c'est son travail qu'on écraserait sans l'avoir vu. */
  if (baseConnue) {
    try {
      await avecLaBase(async () => {
        const { magasin } = await transaction(TIROIR_ETAT, 'readonly');
        deLaBase = await attendre(magasin.get(CLE_ETAT));
        baseQuand = deLaBase ? Number(await attendre(magasin.get(CLE_QUAND))) || 0 : 0;
      });
    } catch (e) {
      /* Base illisible en cours de route : on ne perd pas la main, le tiroir
         de secours a peut-être quelque chose. */
    }
  }

  let deSecours = null, secoursQuand = 0;
  try {
    const brut = localStorage.getItem(CLE_SECOURS);
    if (brut) {
      deSecours = JSON.parse(brut);
      secoursQuand = Number(localStorage.getItem(CLE_SECOURS_QUAND)) || 0;
    }
  } catch (e) { deSecours = null; }

  if (deLaBase && deSecours) return secoursQuand > baseQuand ? deSecours : deLaBase;
  return deLaBase || deSecours;
}

/**
 * Écrit le document dans le tiroir de secours (localStorage), tout de suite,
 * sans rien attendre. Rend true si le document y est.
 *
 * `quand` est l'heure où le document a été confié au stockage, pas celle où
 * il atteint le tiroir : voir ecrireEtat().
 */
export function ecrireSecours(doc, quand = Date.now()) {
  try {
    localStorage.setItem(CLE_SECOURS, JSON.stringify(doc));
    /* La date après le document : si le document n'a pas pu s'écrire, on ne
       veut pas d'une date qui prétende le contraire. */
    try { localStorage.setItem(CLE_SECOURS_QUAND, String(quand)); } catch (e2) {}
    return true;
  } catch (e) {
    return false;   // plus de place : l'appelant doit le dire
  }
}

/*
 * LE TIROIR DE SECOURS N'ATTEND PAS LA BASE.
 *
 * Quand la connexion lâche et qu'une nouvelle ouverture ne répond plus
 * (Safari), retenter la base prend jusqu'à OUVERTURE_MAX_MS. Écrire le
 * secours APRÈS, c'était faire attendre quatre secondes chaque écriture, même
 * en secours, et même celle de la fermeture : on balaie l'appli, la page est
 * gelée avant la fin du délai, et la facture qu'on venait d'émettre n'est
 * nulle part. Le secours s'écrit donc AVANT d'attendre : dès l'entrée quand
 * on y est déjà, au premier échec sinon.
 *
 * Les deux tiroirs portent la MÊME date, celle de l'entrée ici. Si la base
 * répond ensuite, elle gagne l'égalité dans lireEtat() — c'est le même
 * document. Et une écriture en vol qui n'atteint la base que plus tard ne
 * prend pas une date plus fraîche qu'un document plus récent mis à l'abri
 * entre-temps (voir la fermeture, dans store.js).
 */
/** Enregistre le document complet. Rend true si l'écriture a bien eu lieu. */
export async function ecrireEtat(doc) {
  const quand = Date.now();
  if (!baseConnue) return ecrireSecours(doc, quand);

  /* La base d'abord, même en secours : si elle répond de nouveau (connexion
     rouverte, place libérée), on y retourne et on sort du secours. Mais en
     secours, le document est à l'abri avant même de la retenter. */
  let aLAbri = modeSecours ? ecrireSecours(doc, quand) : false;
  try {
    await avecLaBase(async () => {
      const { t, magasin } = await transaction(TIROIR_ETAT, 'readwrite');
      magasin.put(doc, CLE_ETAT);
      magasin.put(quand, CLE_QUAND);
      await new Promise((ok, non) => {
        t.oncomplete = ok;
        t.onerror = () => non(t.error);
        t.onabort = () => non(t.error || new Error('écriture abandonnée'));
      });
    }, () => { if (!aLAbri) aLAbri = ecrireSecours(doc, quand); });
    modeSecours = false;
    return true;
  } catch (e) {
    /* Quota dépassé, base fermée par le navigateur : on reste en secours
       plutôt que de perdre la saisie en cours. */
    modeSecours = true;
    return aLAbri || ecrireSecours(doc, quand);
  }
}

/** Efface tout. Utilisé par « repartir de zéro », jamais tout seul. */
export async function effacerTout() {
  if (base) {
    try {
      const { t, magasin } = await transaction(TIROIR_ETAT, 'readwrite');
      magasin.delete(CLE_ETAT);
      await new Promise((ok) => { t.oncomplete = ok; t.onerror = ok; t.onabort = ok; });
    } catch (e) { /* rien de plus à faire */ }
    try {
      const { t, magasin } = await transaction(TIROIR_FICHIERS, 'readwrite');
      magasin.clear();
      await new Promise((ok) => { t.oncomplete = ok; t.onerror = ok; t.onabort = ok; });
    } catch (e) { /* idem */ }
  }
  try { localStorage.removeItem(CLE_SECOURS); } catch (e) {}
}

/* --------------------------------------------------------------------------
   Les fichiers : photos de véhicules, pièces jointes
   Ils ne rentrent pas dans l'état — un dossier avec dix photos pèserait plus
   lourd que tout le reste du garage réuni.
   -------------------------------------------------------------------------- */

/** Range un fichier et rend sa clé. `donnee` : Blob, ou texte en base64. */
export async function ecrireFichier(cle, donnee) {
  if (modeSecours || !base) {
    /* Sans IndexedDB, on refuse les fichiers plutôt que de faire exploser
       localStorage : cinq mégaoctets, c'est deux photos de téléphone. */
    return null;
  }
  try {
    const { t, magasin } = await transaction(TIROIR_FICHIERS, 'readwrite');
    magasin.put(donnee, cle);
    await new Promise((ok, non) => {
      t.oncomplete = ok;
      t.onerror = () => non(t.error);
      t.onabort = () => non(t.error || new Error('abandon'));
    });
    return cle;
  } catch (e) { return null; }
}

export async function lireFichier(cle) {
  if (modeSecours || !base) return null;
  try {
    const { magasin } = await transaction(TIROIR_FICHIERS, 'readonly');
    return await attendre(magasin.get(cle));
  } catch (e) { return null; }
}

export async function effacerFichier(cle) {
  if (modeSecours || !base) return;
  try {
    const { magasin } = await transaction(TIROIR_FICHIERS, 'readwrite');
    magasin.delete(cle);
  } catch (e) { /* rien à faire */ }
}

/** Toutes les clés rangées : sert au ménage des fichiers orphelins. */
export async function clesFichiers() {
  if (modeSecours || !base) return [];
  try {
    const { magasin } = await transaction(TIROIR_FICHIERS, 'readonly');
    return await attendre(magasin.getAllKeys());
  } catch (e) { return []; }
}

/* --------------------------------------------------------------------------
   Place disponible
   Le navigateur ne promet rien, mais il sait dire combien il a déjà consommé.
   On s'en sert pour prévenir AVANT que la sauvegarde échoue.
   -------------------------------------------------------------------------- */
export async function place() {
  try {
    if (navigator.storage && navigator.storage.estimate) {
      const e = await navigator.storage.estimate();
      return { utilise: e.usage || 0, total: e.quota || 0 };
    }
  } catch (err) { /* pas d'estimation : on ne dira rien */ }
  return { utilise: 0, total: 0 };
}

/** Demande au navigateur de ne pas effacer nos données sous la pression.
 *  Sans ça, un navigateur à court de place peut vider la base sans prévenir. */
export async function rendrePersistant() {
  try {
    if (navigator.storage && navigator.storage.persist) {
      if (await navigator.storage.persisted()) return true;
      return await navigator.storage.persist();
    }
  } catch (e) { /* refusé : ce n'est pas bloquant */ }
  return false;
}
