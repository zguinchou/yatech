/* ==========================================================================
   YATECH — emballer, déballer
   --------------------------------------------------------------------------
   Mettre un objet dans une adresse, ou dans un message qu'on colle.

   Base64 « sûr pour une adresse » : ni +, ni /, ni =. Compressé quand le
   navigateur sait le faire — une grille tarifaire passe alors de deux
   kilo-octets à sept cents, ce qui la garde collable dans un SMS.

   La lettre de tête dit comment déballer : « z » compressé, « p » tel quel.
   Sans elle, un navigateur qui ne sait pas compresser produirait un lien
   qu'un autre ne saurait pas relire.

   Ce n'est PAS du chiffrement. Ce qui voyage dans un lien est lisible par qui
   tient le lien : c'est écrit sur les écrans qui s'en servent.
   ========================================================================== */

export const enB64url = (octets) => {
  let s = '';
  for (let i = 0; i < octets.length; i++) s += String.fromCharCode(octets[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

export const deB64url = (texte) => {
  const t = String(texte).replace(/-/g, '+').replace(/_/g, '/');
  const brut = atob(t + '==='.slice((t.length + 3) % 4));
  const octets = new Uint8Array(brut.length);
  for (let i = 0; i < brut.length; i++) octets[i] = brut.charCodeAt(i);
  return octets;
};

async function comprimer(octets) {
  if (typeof CompressionStream === 'undefined') return null;
  try {
    const flux = new Blob([octets]).stream().pipeThrough(new CompressionStream('gzip'));
    return new Uint8Array(await new Response(flux).arrayBuffer());
  } catch (e) { return null; }
}

/*
 * Ce qui arrive d'un confrère n'est pas forcément ce que nous avons emballé.
 *
 * Le gzip comprime un texte répétitif au millième : cinquante kilo-octets
 * collés dans « Coller une demande » peuvent en déplier quarante millions.
 * Lus d'un coup par `arrayBuffer()`, ils sont alloués d'un coup — l'onglet
 * se bloque, puis le navigateur le tue, en emportant l'écriture en attente.
 * Et comme l'aperçu du collage se relance à chaque frappe, il suffit de
 * corriger un caractère pour recommencer.
 *
 * On lit donc par morceaux, et on s'arrête net au-delà de la taille qu'une
 * vraie charge peut atteindre. Un mégaoctet, c'est déjà deux cents fois la
 * plus grosse grille tarifaire que l'outil sache produire.
 */
const PLAFOND_DEPLIE = 1024 * 1024;

async function decomprimer(octets) {
  if (typeof DecompressionStream === 'undefined') return null;
  try {
    const flux = new Blob([octets]).stream().pipeThrough(new DecompressionStream('gzip'));
    const lecteur = flux.getReader();
    const bouts = [];
    let total = 0;
    for (;;) {
      const { value, done } = await lecteur.read();
      if (done) break;
      total += value.length;
      if (total > PLAFOND_DEPLIE) {
        try { await lecteur.cancel(); } catch (e) { /* déjà fini */ }
        return null;
      }
      bouts.push(value);
    }
    const tout = new Uint8Array(total);
    let ou = 0;
    for (const bout of bouts) { tout.set(bout, ou); ou += bout.length; }
    return tout;
  } catch (e) { return null; }
}

/** Emballe un objet en une chaîne transportable. */
export async function emballer(objet) {
  const brut = new TextEncoder().encode(JSON.stringify(objet));
  const serre = await comprimer(brut);
  return serre && serre.length < brut.length
    ? 'z' + enB64url(serre)
    : 'p' + enB64url(brut);
}

/*
 * La borne du codec est celle d'une ADRESSE, pas d'un SMS.
 *
 * La grille voyage dans un lien, et un catalogue de reprogrammation décliné
 * par modèle dépasse vite seize mille caractères — surtout sans compression
 * (charge « p », un vieux navigateur) : deux cents prestations suffisaient.
 * La page du confrère répondait alors « coupé en chemin » à un lien intact.
 * La borne courte, celle du SMS, vit dans `deballerDemande`, le seul endroit
 * où elle a un sens.
 *
 * Ici, elle ne sert qu'à ne pas décoder du base64 sans fin : la bombe de
 * compression est arrêtée par PLAFOND_DEPLIE, qui devient la vraie limite
 * d'une grille compressée (environ dix mille prestations).
 */
export const PLAFOND_CHARGE = 200000;

/** Déballe ce qu'`emballer` a produit. Rend null si ce n'en est pas. */
export async function deballer(charge) {
  const t = String(charge || '').trim();
  if (t.length < 2 || t.length > PLAFOND_CHARGE) return null;
  try {
    const octets = deB64url(t.slice(1));
    const brut = t[0] === 'z' ? await decomprimer(octets) : octets;
    if (!brut) return null;
    return JSON.parse(new TextDecoder().decode(brut));
  } catch (e) { return null; }
}
