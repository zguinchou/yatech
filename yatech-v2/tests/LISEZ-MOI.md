# Les essais de Yatech

Deux familles, deux rôles.

## Les essais de calcul — rapides, sans navigateur

```
node tests/verifs.mjs        # le contrat de données, les codecs, les sélecteurs
node tests/metier.mjs        # les règles du métier : TVA, remises, créneaux, stock
node tests/apprentissage.mjs # la mémoire des prestations : quelles pièces, sur quel moteur, à quel prix
```

Ils tournent en deux secondes et ne demandent rien d'installé. Ce sont eux
qu'on relance après chaque modification.

## Les essais d'écran — un vrai navigateur

```
node tests/navigateur/tous.mjs              # toutes les suites
node tests/navigateur/tous.mjs confrere     # une seule
```

| Suite | Ce qu'elle garde |
|---|---|
| `ecrans` | les 25 écrans s'ouvrent, ne débordent pas, n'affichent ni « undefined » ni bouton muet |
| `telephone` | 390 × 844 en tactile : rien ne déborde, les cibles atteignent leur plancher, deux voisines ne se touchent pas |
| `confrere` | l'aller-retour complet avec un garage partenaire, et ce qu'un code forgé ne doit pas pouvoir faire |
| `argent` | une prestation a le même prix depuis le dossier, depuis le devis et dans la grille du confrère ; un acompte demandé ne se déduit jamais tout seul |
| `electro-facture` | ce qui a été écrit dans le boîtier se retrouve sur les lignes du dossier (une tentative ratée, non) ; et le taux de TVA d'une facture émise ne bouge plus quand on change le réglage |
| `devis-express` | au téléphone : une plaque et « Vidange » donnent un devis sûr avec l'huile et le filtre de CE moteur, ce qui manque au stock part au panier, un moteur inconnu est dit « à compléter » au lieu d'être deviné, et une prestation tapée à la main dans un dossier se voit proposer ses pièces |
| `donnees` | les quatre façons dont l'outil a perdu du travail : la copie périmée préférée à la fraîche, le champ sous le curseur jamais enregistré, « Annuler » qui mangeait le texte, l'autre onglet qui volait la phrase en cours |
| `solidite` | une adresse abîmée ne tue pas le démarrage, la pile d’annulation a un budget, le CSV ne transforme pas un montant négatif en texte |
| `echelle` | 2 000 clients, 3 000 véhicules, 2 000 factures, 3 000 pièces : aucun écran ne pose plus de 12 000 nœuds, et la recherche mord quand même sur tout le garage |
| `paquet` | le fichier unique démarre sur le garage, accents compris |

Ils ont besoin de Playwright et d'un Chromium, posés sur la machine et non
dans le dépôt : le socle les trouve tout seul (`tests/navigateur/base.mjs`).
Le projet reste sans aucune dépendance — il n'y a ni `package.json` ni
`node_modules`.

Chaque suite ouvre son propre serveur sur un port choisi par le système, sème
le jeu de démonstration dans une base neuve, et coupe tout accès vers
l'extérieur : les résultats sont les mêmes hors ligne, et aucune erreur réseau
ne vient se mêler aux vraies.

## Pourquoi ils sont dans le dépôt

Ils y ont été remis après avoir été perdus : ils vivaient dans un dossier de
travail temporaire, qu'un redémarrage a effacé. Deux cent cinquante
vérifications d'écran disparues d'un coup. Un essai qui n'est pas versionné
avec le code qu'il garde n'est pas un essai, c'est un souvenir.
