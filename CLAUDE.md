# CLAUDE.md — Pointeuse

Application de bureau **Windows, hors ligne**, pour pointer ses heures de travail d'un clic et suivre
son **crédit d'heures** par rapport à un contrat hebdomadaire (39h par défaut, lundi → vendredi).
L'utilisateur est francophone : **interface, messages, commentaires et commits en français**.

## Commandes

```bash
npm install          # dépendances (Electron + electron-builder)
npm start            # lance l'app
npm run dev          # lance l'app + DevTools détachées
npm test             # tests unitaires du cœur métier (node:test, sans Electron)
npm run dist         # installeur Windows (NSIS) dans dist/
npm run pack         # version non installée (dist/win-unpacked) pour tester vite
```

Toujours lancer `npm test` après une modification de `src/shared/`.

## Stack et principes

- **Electron** (ESM, `"type": "module"`), **JavaScript vanilla**, **aucune étape de build** :
  le renderer charge directement ses modules ES (`<script type="module">`). Pas de framework, pas de bundler.
  Ne pas en introduire sans que l'utilisateur le demande.
- **Zéro dépendance runtime**. Les seules dépendances sont des devDependencies (electron, electron-builder).
  Éviter les modules natifs (ex. better-sqlite3) : ils compliquent le packaging Windows.
- **Hors ligne** : aucun appel réseau. La CSP de `index.html` l'interdit (`connect-src 'none'`).
- **Sécurité Electron** : `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`.
  L'interface ne parle au système QUE via `window.pointeuse` (preload).

## Architecture

```
src/
├── shared/                  # Cœur métier PUR (aucune dépendance Electron/DOM), importé par main ET renderer
│   ├── dates.js             # dates 'YYYY-MM-DD', durées en minutes, formatage FR, parsing de saisies
│   ├── settings.js          # DEFAULT_SETTINGS, normalizeSettings(), distributeWeeklyHours()
│   └── timesheet.js         # calculs : heures/jour, objectifs, semaine, crédit, récups, chevauchements
├── main/                    # Process principal Electron
│   ├── main.js              # assemblage : fenêtre, cycle de vie, thème, instance unique
│   ├── store.js             # persistance JSON atomique + migrations (DATA_VERSION)
│   ├── timesheet-service.js # SEUL point de mutation de l'état (valide, sauvegarde, émet 'change')
│   ├── ipc.js               # canaux IPC → service ; réponses { ok, data } | { ok:false, error }
│   ├── tray.js              # icône zone de notification (menu, infobulle, icône verte si en cours)
│   ├── reminders.js         # notifications Windows (objectif atteint, oubli de dépointer, rappel)
│   └── autostart.js         # lancement au démarrage de Windows (setLoginItemSettings, flag --autostart)
├── preload/preload.cjs      # contextBridge → window.pointeuse (CommonJS obligatoire en sandbox)
└── renderer/
    ├── index.html           # coquille : sidebar + <main id="view"> + racines modale/toast
    ├── styles/main.css      # TOUT le style ; variables CSS ; thème via prefers-color-scheme
    └── js/
        ├── app.js           # état global ctx, navigation, tick 1s, raccourci Ctrl+Espace
        ├── api.js           # wrapper de window.pointeuse (lève une Error si ok=false)
        ├── ui/              # dom.js (html`` échappé, mount), icons.js, feedback.js (toast, modales), day-editor.js
        └── views/           # today.js, week.js, absences.js, settings.js
test/timesheet.test.js       # tests du cœur métier
assets/                      # icon.png / icon.ico (app), tray-*.png (+ @2x)
```

### Flux de données
`UI → api.js → preload → ipc.js → TimesheetService (valide + store.save + emit 'change')`
puis `main.js` renvoie l'état complet au renderer via `state:changed` ; la tray et les rappels écoutent aussi `'change'`.
L'état est petit : on renvoie **toujours l'état complet**, pas de diff.

### Vues (renderer)
Chaque vue exporte `render(container, ctx)` (reconstruit le DOM avec `mount()`) et optionnellement
`tick(container, ctx)` (appelé chaque seconde : mettre à jour uniquement les éléments `[data-live]`).
Événements par délégation : `container.onclick = …` avec des attributs `data-action`, `data-day`, etc.
`mount()` restaure le focus via l'attribut `data-focus-key` → le mettre sur tout champ de saisie.
Utiliser **toujours** le tag `html\`…\`` (échappement automatique) ; `raw()` seulement pour du HTML de confiance.

## Modèle de données (`%APPDATA%\Pointeuse\data.json`)

```js
{
  version: 2,
  sessions: [{ id, start: ISO, end: ISO | null, note? }],   // end = null ⇒ pointage en cours (un seul max)
  dayOffs:  [{ id, date: 'YYYY-MM-DD', type, portion: 'full'|'half', note? }],
  settings: { ...voir src/shared/settings.js }
}
```
- Durées **toujours en minutes**. Jours de semaine indexés **0 = lundi … 6 = dimanche**.
- Une date métier est une **chaîne locale 'YYYY-MM-DD'**, jamais un objet Date (pièges de fuseau).
- Une session qui passe minuit est répartie sur les deux jours (`buildWorkedIndex`).
- Le pointage en cours survit à la fermeture de l'app (end reste null) : le temps continue de compter.
- Fichiers annexes : `data.backup.json` (copie au démarrage), `data.corrupted-*.json`, `data.before-import-*.json`.

**Changer le format** : incrémenter `DATA_VERSION` dans `store.js` et ajouter l'étape dans `migrate()`.
Ne jamais casser la lecture d'un ancien fichier.

## Règles métier (src/shared/timesheet.js)

- Objectif du jour = `settings.dailyTargets[jour]` (0 avant `settings.trackingStart`).
- Types d'absence (`DAY_OFF_TYPES`) :
  - `recup` (**usesCredit: true**) : l'objectif est **maintenu**, on ne travaille pas ⇒ l'écart négatif
    consomme le crédit. C'est le mécanisme « poser une journée avec mon crédit d'heures ».
  - `conge`, `rtt`, `ferie`, `maladie`, `autre` : l'objectif du jour est **réduit** (×1 ou ×0,5) ⇒ crédit inchangé.
- Écart du jour = travaillé − objectif.
- Crédit (`computeBalance`) :
  - `closed` = solde initial + Σ écarts des jours **terminés** (strictement avant aujourd'hui) ;
  - `planned` = coût des récups posées aujourd'hui ou plus tard ;
  - `available` = `closed − planned` (chiffre principal affiché) ;
  - la journée en cours est affichée à part (`today.delta`), elle n'est « acquise » qu'à minuit.
- Validation (service) : pas de plage dans le futur, fin > début, pas de chevauchement, un seul pointage en cours.

## Conventions de code

- ESM partout sauf `preload.cjs`. Imports relatifs avec extension `.js`.
- Le renderer importe le cœur via `../../shared/…` (ou `../../../shared/…` depuis `views/` et `ui/`).
- Fonctions de `src/shared/` : **pures**, reçoivent `now` en paramètre (testabilité). Pas de `new Date()` caché.
- Toute nouvelle règle de calcul ⇒ un test dans `test/`.
- Textes UI : français, tutoiement, ton simple. Apostrophes typographiques (’) bienvenues dans l'UI.
- Styles : réutiliser les variables CSS (`--accent`, `--bg-elev`, `--radius`…) et les composants
  existants (`.card`, `.btn-*`, `.segmented`, `.switch`, `.chip-option`, `.delta-chip`). Vérifier clair ET sombre.

## Recettes

**Ajouter un paramètre** : valeur par défaut + normalisation dans `src/shared/settings.js` → ligne dans
`views/settings.js` (`data-setting="clé"`, enregistrement automatique au `change`) → l'utiliser où il faut.
Si le main doit réagir (comme `launchAtStartup`), le gérer dans le handler `settings:update` de `ipc.js`.

**Ajouter une action IPC** : méthode dans `TimesheetService` → `handle('x:y', …)` dans `ipc.js`
→ exposition dans `preload.cjs` → méthode dans `renderer/js/api.js`.

**Ajouter une vue** : créer `views/ma-vue.js` (`render`, `tick?`) → l'enregistrer dans `ROUTES` de `app.js`
(libellé + icône de `ui/icons.js`).

**Ajouter un type d'absence** : entrée dans `DAY_OFF_TYPES` (choisir `usesCredit`) — l'UI suit automatiquement.

## Pièges connus

- `titleBarStyle: 'hidden'` + `titleBarOverlay` : la barre de titre est dessinée par l'app ; les couleurs
  `TITLEBAR` de `main.js` doivent suivre `--bg` du CSS. Les éléments cliquables sous les 40px du haut
  doivent être en `-webkit-app-region: no-drag`.
- Le lancement au démarrage en mode dev (`npm start`) enregistre `electron.exe` + chemin du projet ;
  c'est la version installée (`npm run dist`) qui est fiable au quotidien.
- Les notifications Windows nécessitent `app.setAppUserModelId` (déjà fait) et ne s'affichent de façon
  fiable qu'avec l'app installée (raccourci du menu Démarrer créé par NSIS).
- `app.commandLine.appendSwitch('lang', 'fr-FR')` force les champs `<input type="time">` en 24h.

## Idées d'évolution (non faites)

- Export CSV/Excel mensuel des heures pour la paie.
- Vue mois / année avec graphique du crédit dans le temps.
- Pause déjeuner déduite automatiquement au-delà de N heures continues.
- Jours fériés français pré-remplis (calcul de Pâques…).
- Raccourci clavier global (globalShortcut) pour pointer sans ouvrir la fenêtre.
- Plafond de crédit / alerte de dépassement hebdomadaire (48h).

## v2 (déc. 2026)
- **Thème** : variables CSS en `light-dark()` ; `app.js` pose `<html data-theme>` (sélecteur dans la sidebar), le main suit via `nativeTheme.themeSource`.
- **Plage de travail** : `settings.schedule[jour] = { start, end, breakMinutes } | null` fait foi ; `dailyTargets` en est déduit par `normalizeSettings`
  (toujours envoyer `schedule` depuis l'UI). Frise : `ui/timeline.js` (plage prévue, pauses, maintenant, fin estimée, échelle adaptative).
- **Date d'arrivée** : `settings.hireDate` → aucun objectif avant (`baseTarget`), ancienneté affichée (`seniority()` dans `dates.js`).
- **Périodes d'absence** : `dayOffs[].groupId` relie les jours d'une période. `service.setDayOffPeriod({ from, to, type, portion, startHalf, endHalf, note, replaceIds })`,
  `removeDayOffs(ids)` ; regroupement par `groupDayOffs()` ; `periodDays()` ne garde que les jours de la semaine type.
