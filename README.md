# Tempik

Garde une trace fiable de tes heures de travail. Application Windows **gratuite et hors ligne**.

**👉 Télécharger : https://marine-rle.github.io/tempik/**

- Pointer en un clic (ou Ctrl+Alt+P depuis n'importe quelle appli)
- Heures supp, récup, congés payés, RTT, jours fériés, alternance
- Relevé PDF horodaté à s'envoyer par mail, historique des modifications
- Bilan mois par mois
- Accessibilité : OpenDyslexic, grand texte, contraste renforcé, palette daltonien

Tes heures restent sur ton ordinateur (`%APPDATA%\Tempik\data.json`) et ne sont jamais envoyées sur Internet.
Seule une vérification quotidienne du numéro de la dernière version contacte GitHub (désactivable).

## Développement

Prérequis : Node.js LTS.

```
npm install
npm start        # lancer en développement
npm test         # tests
npm run dist     # créer l'installateur dist/Tempik-Setup.exe
```

## Publier une nouvelle version

1. Monter `version` dans `package.json`.
2. `npm run dist`
3. `gh release create vX.Y.Z dist/Tempik-Setup.exe --title "Tempik X.Y.Z" --notes "…"`

Le bouton de la page de téléchargement pointe toujours vers la dernière version, et l'appli prévient
d'elle-même qu'une mise à jour est disponible.

## Licences

Police OpenDyslexic : SIL Open Font License 1.1 (voir `src/renderer/fonts/`).
