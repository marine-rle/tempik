/**
 * Vue "Paramètres". Chaque champ porte data-setting="clé" et est enregistré dès qu'il change.
 */
import { DAY_NAMES, addDays, formatShortDate, parseTimeInput, formatDuration, formatLongDate, formatSeniority, parseSignedDuration, seniority, todayISO } from '../../../shared/dates.js';
import {
  A11Y_CHOICES, DEFAULT_SETTINGS, ROUNDING_OPTIONS, distributeWeeklyHours, scheduleFromTargets,
} from '../../../shared/settings.js';
import { api } from '../api.js';
import { html, patch } from '../ui/dom.js';
import { confirmDialog, toast } from '../ui/feedback.js';
import { icon } from '../ui/icons.js';
import { attachTimeMask } from '../ui/time-mask.js';
import { openStartDialog, startSummary } from '../ui/start-dialog.js';

const CP_MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
let appInfo = null;
let tab = 'travail';
const TABS = [
  ['travail', 'Temps de travail', 'clock'],
  ['absences', 'Congés & absences', 'sun'],
  ['app', 'Application', 'settings'],
  ['affichage', 'Affichage & accessibilité', 'eye'],
  ['donnees', 'Données', 'folder'],
];
/** Choix sous forme de cartes (aperçu dans la carte). */
const pick = (key, value, options) => html`<div class="a11y-picks" role="radiogroup">${options.map(([v, label, preview, { cls = '', style = '' } = {}]) => html`<button type="button" role="radio" aria-checked="${value === v}" class="a11y-pick ${value === v ? 'is-selected' : ''}" data-a11y="${key}" data-value="${v}"><span class="a11y-preview ${cls}" style="${style}">${preview}</span><span class="a11y-label">${label}</span></button>`)}</div>`;
// Les enregistrements passent l'un après l'autre : chacun part de l'état à jour (pas d'écrasement).
let saveQueue = Promise.resolve();

const toggle = (key, value, { disabled = false } = {}) => html`
  <label class="switch ${disabled ? 'is-disabled' : ''}">
    <input type="checkbox" data-setting="${key}" data-focus-key="${key}" ${value ? 'checked' : ''} ${disabled ? 'disabled' : ''} />
    <span class="switch-track"><span class="switch-thumb"></span></span>
  </label>
`;

/** Groupe de boutons à choix unique (data-seg="nom" data-value="…"). */
const seg = (name, value, options) => html`<div class="segmented segmented-sm">${options.map(([v, l, disabled]) => html`<button type="button" class="${value === v ? 'is-selected' : ''}" data-seg="${name}" data-value="${v}" ${disabled ? 'disabled' : ''}>${l}</button>`)}</div>`;
/** Champ décimal (virgule acceptée). */
const dec = (key, value, unit) => html`<span class="inline-controls"><input type="text" inputmode="decimal" class="input input-num" value="${value === null || value === undefined ? '' : String(value).replace('.', ',')}" placeholder="0" data-setting="${key}" data-focus-key="${key}" /><span class="muted">${unit}</span></span>`;

const row = (title, description, control) => html`
  <div class="setting-row">
    <div class="setting-text">
      <div class="setting-title">${title}</div>
      ${description ? html`<div class="setting-desc">${description}</div>` : ''}
    </div>
    <div class="setting-control">${control}</div>
  </div>
`;

export function render(container, ctx) {
  const s = ctx.state.settings;
  const cpMode = (() => {
    const st = ctx.state.settings;
    if (st.paidLeaveBalance === null) return 'off';
    if (st.hireDate && st.paidLeaveDate === addDays(st.hireDate, -1) && !st.paidLeaveBalance && !st.paidLeaveN) return 'arrivee';
    return 'bulletin';
  })();
  const weeklyTotal = s.dailyTargets.reduce((a, b) => a + b, 0);
  const autoStartOk = appInfo?.autoStartSupported ?? true;

  if (!appInfo) {
    api.appInfo().then((info) => {
      appInfo = info;
      if (ctx.route === 'settings') render(container, ctx);
    });
  }

  patch(
    container,
    html`
      <header class="page-head">
        <div>
          <p class="eyebrow">Configuration</p>
          <h1 class="page-title">Paramètres</h1>
        </div>
      </header>

      <nav class="tabbar" role="tablist" aria-label="Rubriques des paramètres">
        ${TABS.map(([k, l, ic]) => html`<button type="button" role="tab" class="tab ${tab === k ? 'is-selected' : ''}" data-stab-btn="${k}" aria-selected="${tab === k}">${icon(ic, { size: 15 })}<span>${l}</span></button>`)}
      </nav>

      <section class="card settings-card" data-stab="travail" ${tab === 'travail' ? '' : 'hidden'}>
        <h2 class="card-title">${icon('target', { size: 18 })} Temps de travail</h2>
        ${row(
          'Contrat hebdomadaire',
          'Nombre d’heures prévues par semaine. « Répartir » divise ce total sur les jours cochés.',
          html`<div class="inline-controls">
            <input type="number" class="input input-num" min="1" max="80" step="0.5" value="${s.weeklyHours}" data-setting="weeklyHours" data-focus-key="weeklyHours" />
            <span class="muted">h</span>
            <button class="btn btn-soft btn-sm" data-action="distribute">Répartir</button>
          </div>`,
        )}
        ${row(
          'Heures supp payées',
          'Si ton employeur te paie des heures supp, active-le : tu pourras déclarer les heures payées (page Congés & récup), elles sortiront de tes heures supp.',
          toggle('overtimePayable', s.overtimePayable),
        )}
        <div class="days-table">
          ${DAY_NAMES.map(
            (name, i) => html`
              <div class="days-row ${s.dailyTargets[i] > 0 ? '' : 'is-off'}">
                <label class="check">
                  <input type="checkbox" data-workday="${i}" data-focus-key="wd${i}" ${s.dailyTargets[i] > 0 ? 'checked' : ''} />
                  <span>${name}</span>
                </label>
                <input type="text" class="input input-num" value="${s.dailyTargets[i] > 0 ? formatDuration(s.dailyTargets[i]) : '—'}" data-target-day="${i}" data-focus-key="td${i}" title="Durée, ex : 7h48 ou 8" ${s.dailyTargets[i] > 0 ? '' : 'disabled'} />
              </div>
            `,
          )}
          <div data-soft class="days-total ${Math.round(weeklyTotal) === Math.round(s.weeklyHours * 60) ? '' : 'is-warn'}">
            Total : <strong>${formatDuration(weeklyTotal)}</strong> / semaine
            ${Math.round(weeklyTotal) !== Math.round(s.weeklyHours * 60) ? html` · différent du contrat (${formatDuration(s.weeklyHours * 60)})` : ''}
          </div>
        </div>
      </section>

      <section class="card settings-card" data-stab="travail" ${tab === 'travail' ? '' : 'hidden'}>
        <h2 class="card-title">${icon('briefcase', { size: 18 })} Entreprise</h2>
        ${row(
          'Date d’arrivée dans l’entreprise',
          s.hireDate && s.hireDate <= todayISO()
            ? `Ancienneté : ${formatSeniority(seniority(s.hireDate, todayISO()))} (depuis le ${formatLongDate(s.hireDate)}). Aucun objectif d’heures n’est compté avant cette date.`
            : 'Sert à afficher ton ancienneté ; aucun objectif d’heures n’est compté avant cette date.',
          html`<input type="date" class="input" value="${s.hireDate ?? ''}" data-setting="hireDate" data-focus-key="hireDate" />`,
        )}
      </section>

      <section class="card settings-card" data-stab="travail" ${tab === 'travail' ? '' : 'hidden'}>
        <h2 class="card-title">${icon('calendarDays', { size: 18 })} Point de départ</h2>
        ${row('Tempik compte à partir de…', startSummary(s), html`<button type="button" class="btn btn-soft btn-sm" data-start-open>Modifier</button>`)}
      </section>

      <section class="card settings-card" data-stab="absences" ${tab === 'absences' ? '' : 'hidden'}>
        <h2 class="card-title">${icon('calendarDays', { size: 18 })} Point de départ</h2>
        ${row('Tempik compte à partir de…', startSummary(s), html`<button type="button" class="btn btn-soft btn-sm" data-start-open>Modifier</button>`)}
      </section>

      <section class="card settings-card" data-stab="absences" ${tab === 'absences' ? '' : 'hidden'}>
        <h2 class="card-title">${icon('sun', { size: 18 })} Congés payés</h2>
        ${row(
          'Suivre mes congés payés',
          cpMode === 'arrivee'
            ? `Calcul depuis ton arrivée (${formatLongDate(s.hireDate)}) : 0 au départ, acquisition chaque mois (1er mois au prorata), congés payés notés déduits.`
            : cpMode === 'bulletin'
              ? 'À partir de ton dernier bulletin de paie : idéal si tu installes l’appli après des années dans l’entreprise.'
              : 'Compte tes jours de congés payés comme sur ta fiche de paie (N-1 / N).',
          seg('cp-mode', cpMode, [['off', 'Non'], ['arrivee', 'Depuis mon arrivée', !s.hireDate], ['bulletin', 'Depuis un bulletin']]),
        )}
        ${cpMode === 'arrivee' && !s.hireDate ? html`<p class="hint">Renseigne d’abord ta date d’arrivée (section Entreprise).</p>` : ''}
        ${cpMode === 'bulletin' ? html`
          ${row('Date du bulletin', 'Fin de la période de paie de ce bulletin (ex. 30/11/2026). Les congés posés après sont déduits.',
            html`<input type="date" class="input" value="${s.paidLeaveDate ?? ''}" data-setting="paidLeaveDate" data-focus-key="paidLeaveDate" />`)}
          ${row('Congés N-1 : solde', 'Ligne « Solde », colonne « Congés N-1 » de ce bulletin.', dec('paidLeaveBalance', s.paidLeaveBalance, 'jours'))}
          ${row('Congés N : solde', 'Ligne « Solde » (ou « Acquis » s’il n’y a rien de pris), colonne « Congés N ».', dec('paidLeaveN', s.paidLeaveN, 'jours'))}
        ` : ''}
        ${cpMode !== 'off' ? html`
          ${row('Décompte', s.paidLeaveUnit === 'ouvrables'
              ? 'Jours ouvrables (lundi → samedi, 30 j/an) : le samedi qui suit un vendredi posé compte aussi.'
              : 'Jours ouvrés (lundi → vendredi, 25 j/an). Regarde ton bulletin : 2,08 par mois = ouvrés, 2,5 = ouvrables.',
            seg('cp-unit', s.paidLeaveUnit, [['ouvres', 'Ouvrés'], ['ouvrables', 'Ouvrables']]))}
          ${row('Début de la période', `Mois où tes congés N deviennent N-1 sur ton bulletin (souvent juin : du 1er juin au 31 mai). Période actuelle : depuis le 1er ${CP_MONTHS[s.paidLeaveStartMonth ?? 5]}.`,
            html`<select class="input" data-setting="paidLeaveStartMonth" data-focus-key="paidLeaveStartMonth" aria-label="Mois de début de la période de congés">${CP_MONTHS.map((m, i) => html`<option value="${i}" ${(s.paidLeaveStartMonth ?? 5) === i ? 'selected' : ''}>${m[0].toUpperCase() + m.slice(1)}</option>`)}</select>`)}
          ${row('Acquis chaque mois', `Ajouté à chaque fin de mois. Au 1er ${CP_MONTHS[s.paidLeaveStartMonth ?? 5]}, le total de la période est arrondi au jour supérieur. Jours d’ancienneté, de fractionnement… : ajoute un ajustement dans Congés & récup.`,
            html`<div class="inline-controls"><input type="number" class="input input-num" min="0" max="5" step="0.01" value="${s.paidLeaveMonthly}" data-setting="paidLeaveMonthly" data-focus-key="paidLeaveMonthly" /><span class="muted">j / mois</span></div>`)}
        ` : ''}
      </section>

      <section class="card settings-card" data-stab="absences" ${tab === 'absences' ? '' : 'hidden'}>
        <h2 class="card-title">${icon('sparkles', { size: 18 })} RTT</h2>
        ${row(
          'J’ai des RTT',
          s.rttMode === 'contrat'
            ? (s.weeklyHours > s.rttThreshold
              ? `Ton contrat (${formatDuration(s.weeklyHours * 60)}) dépasse ${formatDuration(s.rttThreshold * 60)} : ${formatDuration((s.weeklyHours - s.rttThreshold) * 60)} par semaine travaillée deviennent des RTT, acquis à chaque fin de mois.`
              : `Ton contrat (${formatDuration(s.weeklyHours * 60)}) ne dépasse pas ${formatDuration(s.rttThreshold * 60)} : aucun RTT acquis.`)
            : s.rttMode === 'forfait'
              ? 'Un nombre fixe de RTT par an (ex. forfait jours, accord d’entreprise), acquis par douzième chaque mois, remis à zéro par année civile sur le bulletin.'
              : 'Si ton contrat dépasse 35 h ou si ton entreprise donne des RTT. Sinon laisse « Non » : rien ne s’affichera.',
          seg('rtt-mode', s.rttMode, [['none', 'Non'], ['contrat', 'Contrat > 35 h'], ['forfait', 'Jours par an']]),
        )}
        ${s.rttMode === 'contrat' ? row('Seuil', 'Heures hebdo au-delà desquelles tu acquiers des RTT (souvent 35).',
          html`<div class="inline-controls"><span class="muted">au-delà de</span><input type="number" class="input input-num" min="0" max="80" step="0.5" value="${s.rttThreshold}" data-setting="rttThreshold" data-focus-key="rttThreshold" /><span class="muted">h / sem.</span></div>`) : ''}
        ${s.rttMode === 'forfait' ? row('RTT par an', 'Nombre de jours de RTT sur une année complète.',
          html`<div class="inline-controls"><input type="number" class="input input-num" min="0" max="60" step="0.5" value="${s.rttPerYear}" data-setting="rttPerYear" data-focus-key="rttPerYear" /><span class="muted">jours</span></div>`) : ''}
        ${s.rttMode !== 'none' ? html`
          ${row('Solde de départ', s.rttDate
              ? `Solde RTT au ${formatLongDate(s.rttDate)} (lu sur ton bulletin). Vide la date pour repartir de ton arrivée.`
              : `Depuis ${s.hireDate ? `ton arrivée (${formatLongDate(s.hireDate)})` : 'le début du suivi'}, à 0. Si tu installes l’appli en cours de route, mets la date et le solde RTT de ton dernier bulletin.`,
            html`<div class="inline-controls"><input type="date" class="input" value="${s.rttDate ?? ''}" data-setting="rttDate" data-focus-key="rttDate" />${s.rttDate ? dec('rttBalance', s.rttBalance, 'j') : ''}</div>`)}
        ` : ''}
      </section>

      <section class="card settings-card" data-stab="absences" ${tab === 'absences' ? '' : 'hidden'}>
        <h2 class="card-title">${icon('piggy', { size: 18 })} Heures supp</h2>
        ${row(
          'Début du suivi',
          'Le crédit est calculé à partir de cette date. Les jours précédents sont ignorés.',
          html`<input type="date" class="input" value="${s.trackingStart ?? ''}" data-setting="trackingStart" data-focus-key="trackingStart" />`,
        )}
        ${row(
          'Heures supp de départ',
          'Heures supp (ou heures à rattraper) que tu avais déjà avant le début du suivi — en heures, pas en jours de congé. Ex : +3h30, -1:15, 2.5',
          html`<input type="text" class="input input-num" value="${formatDuration(s.initialBalance, { signed: true })}" data-setting="initialBalance" data-focus-key="initialBalance" />`,
        )}
      </section>

      <section class="card settings-card" data-stab="absences" ${tab === 'absences' ? '' : 'hidden'}>
        <h2 class="card-title">${icon('briefcase', { size: 18 })} Alternance</h2>
        ${row('Je suis en alternance', 'Ajoute le type « École » quand tu poses une absence (une journée ou une période, répétable une semaine sur 2, 3 ou 4). Un jour d’école remplit l’objectif du jour. Si tu désactives, les jours d’école déjà notés restent comptés.', toggle('apprentice', s.apprentice))}
      </section>

      <section class="card settings-card" data-stab="absences" ${tab === 'absences' ? '' : 'hidden'}>
        <h2 class="card-title">${icon('calendar', { size: 18 })} Jours fériés</h2>
        ${row('Jours fériés automatiques', 'Les 11 jours fériés français sont notés d’office : pas d’objectif ces jours-là, les heures faites partent en crédit. Les congés posés sur une période les sautent.', toggle('autoHolidays', s.autoHolidays))}
      </section>

      <section class="card settings-card" data-stab="app" ${tab === 'app' ? '' : 'hidden'}>
        <h2 class="card-title">${icon('home', { size: 18 })} Démarrage & fenêtre</h2>
        ${row('Mises à jour', 'Une fois par jour, Tempik demande seulement le numéro de la dernière version (aucune de tes données n’est envoyée).', html`<span class="inline-controls"><button class="btn btn-ghost btn-sm" data-action="check-update">Vérifier maintenant</button>${toggle('checkUpdates', s.checkUpdates)}</span>`)}
        ${row('Raccourci clavier pour pointer', 'Pointe ou dépointe depuis n’importe quelle appli, même fenêtre fermée. Une notification confirme.', seg('globalShortcut', s.globalShortcut, [['Control+Alt+P', 'Ctrl+Alt+P'], ['Control+Shift+P', 'Ctrl+Maj+P'], ['Control+Alt+Space', 'Ctrl+Alt+Espace'], ['', 'Désactivé']]))}
        ${row(
          'Lancer au démarrage de Windows',
          autoStartOk ? 'Tempik s’ouvre automatiquement à l’ouverture de ta session.' : 'Non disponible sur ce système.',
          toggle('launchAtStartup', s.launchAtStartup, { disabled: !autoStartOk }),
        )}
        ${row('Démarrer réduit', 'Au lancement automatique, rester discrètement dans la zone de notification (près de l’horloge).', toggle('startMinimized', s.startMinimized))}
        ${row('Fermer = réduire', 'La croix garde l’application active dans la zone de notification (clic droit sur l’icône pour quitter).', toggle('closeToTray', s.closeToTray))}
      </section>

      <section class="card settings-card" data-stab="travail" ${tab === 'travail' ? '' : 'hidden'}>
        <h2 class="card-title">${icon('clock', { size: 18 })} Pointage</h2>
        ${row(
          'Arrondi des pointages',
          'Arrondit l’heure de début et de fin au multiple le plus proche.',
          html`<select class="input" data-setting="roundingMinutes" data-focus-key="roundingMinutes">
            ${ROUNDING_OPTIONS.map((v) => html`<option value="${v}" ${s.roundingMinutes === v ? 'selected' : ''}>${v === 0 ? 'Aucun (à la minute)' : `${v} minutes`}</option>`)}
          </select>`,
        )}
        ${row('Raccourci clavier', 'Quand la fenêtre est active, Ctrl + Espace démarre ou arrête le pointage.', html`<kbd>Ctrl</kbd> + <kbd>Espace</kbd>`)}
      </section>

      <section class="card settings-card" data-stab="app" ${tab === 'app' ? '' : 'hidden'}>
        <h2 class="card-title">${icon('sparkles', { size: 18 })} Notifications</h2>
        ${row('Objectif du jour atteint', 'Te prévient quand tu as fait tes heures de la journée.', toggle('notifyTargetReached', s.notifyTargetReached))}
        ${row(
          'Oubli de dépointer',
          'Rappel si un pointage dure plus de N heures d’affilée (0 = désactivé).',
          html`<div class="inline-controls"><input type="number" class="input input-num" min="0" max="24" step="1" value="${s.forgotReminderHours}" data-setting="forgotReminderHours" data-focus-key="forgotReminderHours" /><span class="muted">h</span></div>`,
        )}
        ${row(
          'Rappel de pointage',
          'Si tu n’as pas pointé à cette heure un jour travaillé, une notification te le rappelle. Vide = désactivé.',
          html`<input type="text" inputmode="numeric" autocomplete="off" maxlength="5" placeholder="__:__" class="input input-time input-clock" value="${s.startReminderTime}" data-setting="startReminderTime" data-focus-key="startReminderTime" />`,
        )}
      </section>

      <section class="card settings-card" data-stab="affichage" ${tab === 'affichage' ? '' : 'hidden'}>
        <h2 class="card-title">${icon('sun', { size: 18 })} Apparence</h2>
        ${row(
          'Thème',
          '',
          html`<div class="segmented">
            ${[['system', 'Système'], ['light', 'Clair'], ['dark', 'Sombre']].map(
              ([v, l]) => html`<button class="${s.theme === v ? 'is-selected' : ''}" data-set-theme="${v}">${l}</button>`,
            )}
          </div>`,
        )}
      </section>

      <section class="card settings-card" data-stab="affichage" ${tab === 'affichage' ? '' : 'hidden'}>
        <h2 class="card-title">${icon('eye', { size: 18 })} Lecture & dyslexie</h2>
        ${row('Police', 'Change la forme des lettres dans toute l’appli.', '')}
        ${pick('a11yFont', s.a11yFont, [
          ['standard', 'Standard', 'Aa 6h50', { style: "font-family:'Segoe UI'" }],
          ['lisible', 'Très lisible', 'Aa 6h50', { style: 'font-family:Verdana' }],
          ['opendys', 'OpenDyslexic', 'Aa 6h50', { style: "font-family:'OpenDyslexic';font-size:17px" }],
          ['dys', 'Comic (dys)', 'Aa 6h50', { style: "font-family:'Comic Sans MS'" }],
          ['simple', 'Simple', 'Aa 6h50', { style: 'font-family:Arial' }],
        ])}
        ${row('Taille du texte', 'Agrandit tout : textes, boutons et graphiques.', '')}
        ${pick('a11yScale', s.a11yScale, A11Y_CHOICES.a11yScale.map((v) => [v, `${v} %`, 'A', { style: `font-size:${Math.round(v * 0.16)}px` }]))}
        ${row('Espacement du texte', 'Plus d’espace entre les lettres, les mots et les lignes : recommandé pour la dyslexie.', seg('a11ySpacing', s.a11ySpacing, [['normal', 'Normal'], ['large', 'Aéré']]))}
        ${row('Texte en gras', 'Épaissit les textes pour mieux les distinguer.', toggle('a11yBold', s.a11yBold))}
        ${row('Souligner les liens', 'Les liens et boutons texte sont soulignés, pas seulement colorés.', toggle('a11yUnderline', s.a11yUnderline))}
      </section>

      <section class="card settings-card" data-stab="affichage" ${tab === 'affichage' ? '' : 'hidden'}>
        <h2 class="card-title">${icon('sparkles', { size: 18 })} Couleurs & vision</h2>
        ${row('Contraste renforcé', 'Textes plus foncés, bordures plus visibles.', toggle('a11yContrast', s.a11yContrast))}
        ${row('Couleurs des absences', 'La palette daltonien reste distincte avec toutes les formes de daltonisme.', '')}
        ${pick('a11yPalette', s.a11yPalette, [
          ['standard', 'Standard', html`${['#059669', '#b8860b', '#0284c7', '#db2777', '#7c3aed', '#9a3412'].map((c) => html`<i style="background:${c}"></i>`)}`, { cls: 'a11y-swatches' }],
          ['daltonien', 'Daltonien', html`${['#009e73', '#e69f00', '#0072b2', '#cc79a7', '#56b4e9', '#d55e00'].map((c) => html`<i style="background:${c}"></i>`)}`, { cls: 'a11y-swatches' }],
        ])}
        ${row('Couleur principale', 'Couleur des boutons, de la navigation et des barres de travail.', '')}
        ${pick('a11yAccent', s.a11yAccent, [
          ['indigo', 'Indigo', '', { cls: 'a11y-dot', style: 'background:#6366f1' }],
          ['bleu', 'Bleu', '', { cls: 'a11y-dot', style: 'background:#2563eb' }],
          ['sarcelle', 'Sarcelle', '', { cls: 'a11y-dot', style: 'background:#0f766e' }],
          ['graphite', 'Graphite', '', { cls: 'a11y-dot', style: 'background:#475569' }],
        ])}
      </section>

      <section class="card settings-card" data-stab="affichage" ${tab === 'affichage' ? '' : 'hidden'}>
        <h2 class="card-title">${icon('monitor', { size: 18 })} Mouvement & clavier</h2>
        ${row('Animations', '« Comme Windows » suit le réglage « Effets d’animation » de Windows.', seg('a11yMotion', s.a11yMotion, [['system', 'Comme Windows'], ['reduce', 'Aucune']]))}
        ${row('Contour de sélection renforcé', 'Un cadre épais montre où tu es quand tu navigues avec la touche Tab.', toggle('a11yFocus', s.a11yFocus))}
        <div class="btn-row"><button class="btn btn-ghost btn-sm" data-action="a11y-reset">Rétablir l’affichage par défaut</button></div>
      </section>

      <section class="card settings-card" data-stab="donnees" ${tab === 'donnees' ? '' : 'hidden'}>
        <h2 class="card-title">${icon('folder', { size: 18 })} Données</h2>
        <p class="setting-desc">Tout est stocké localement sur ce PC, tes heures ne sont jamais envoyées sur Internet.</p>
        <div class="data-path" title="${appInfo?.dataFile ?? ''}">${appInfo?.dataFile ?? '…'}</div>
        <div class="btn-row">
          <button class="btn btn-soft" data-action="export">${icon('download', { size: 16 })} Exporter une sauvegarde</button>
          <button class="btn btn-soft" data-action="import">${icon('upload', { size: 16 })} Importer…</button>
          <button class="btn btn-ghost" data-action="folder">${icon('folder', { size: 16 })} Ouvrir le dossier</button>
        </div>
        <div class="btn-row">
          <button class="btn btn-ghost btn-sm" data-action="reset">Rétablir les paramètres par défaut</button>
        </div>
      </section>

      <p class="hint center">Tempik v${appInfo?.version ?? ''} · hors ligne</p>
    `,
  );

  /** patchOrFn : objet, ou fonction (settings à jour) => objet | null (null = rien à faire). */
  const save = (patchOrFn, message = 'Paramètre enregistré') => {
    saveQueue = saveQueue.then(async () => {
      try {
        const p = typeof patchOrFn === 'function' ? patchOrFn(ctx.state.settings) : patchOrFn;
        if (!p) return;
        ctx.refreshState(await api.updateSettings(p));
        toast(message, 'success', 1500);
      } catch (err) {
        toast(err.message, 'error');
      }
    });
    return saveQueue;
  };

  attachTimeMask(container);

  container.onchange = (e) => {
    const el = e.target;
    const s = ctx.state.settings;

    // Heures prévues par jour. La plage horaire interne (frise, « Ma plage habituelle ») suit :
    // on garde l'heure d'arrivée et la pause, l'heure de départ est recalculée.
    if (el.dataset.workday !== undefined) {
      const i = Number(el.dataset.workday);
      const on = el.checked;
      return save((st) => {
        const targets = [...st.dailyTargets];
        targets[i] = on ? Math.round((st.weeklyHours * 60) / Math.max(1, targets.filter((t) => t > 0).length + 1)) : 0;
        return { schedule: scheduleFromTargets(targets, st.schedule) };
      });
    }
    if (el.dataset.targetDay !== undefined) {
      const mins = parseSignedDuration(el.value);
      if (mins === null || mins <= 0 || mins > 24 * 60) return toast('Durée invalide. Exemples : 7h48, 8, 7:30', 'error', 3500);
      const i = Number(el.dataset.targetDay);
      return save((st) => {
        if (st.dailyTargets[i] === mins) return null;
        const targets = [...st.dailyTargets];
        targets[i] = mins;
        return { schedule: scheduleFromTargets(targets, st.schedule) };
      });
    }

    const key = el.dataset.setting;
    if (!key) return;
    let value;
    if (el.type === 'checkbox') value = el.checked;
    else if (key === 'initialBalance') {
      value = parseSignedDuration(el.value);
      if (value === null) return toast('Format non reconnu. Exemples : +3h30, -1:15, 2.5', 'error', 3500);
    } else if (['trackingStart', 'hireDate', 'paidLeaveDate', 'rttDate'].includes(key)) value = el.value || null;
    else if (['paidLeaveBalance', 'paidLeaveN', 'rttBalance'].includes(key)) {
      value = el.value.trim() === '' ? 0 : Number(el.value.replace(',', '.'));
      if (!Number.isFinite(value)) return toast('Nombre de jours invalide.', 'error');
    }
    else if (key === 'startReminderTime') {
      value = el.value.trim() ? parseTimeInput(el.value) : '';
      if (value === null) return toast('Heure non reconnue. Exemples : 9, 930, 9h30', 'error', 3500);
      el.value = value;
    }
    else if (el.type === 'number' || key === 'roundingMinutes' || key === 'paidLeaveStartMonth') value = Number(el.value);
    else value = el.value;
    save({ [key]: value });
  };

  container.onclick = async (e) => {
    // ⚠️ Toujours chercher DANS la vue : <html> porte lui-même data-theme.
    if (e.target.closest('[data-start-open]')) return openStartDialog(ctx);
    const segBtn = e.target.closest('[data-seg]');
    if (segBtn && !segBtn.disabled) {
      const v = segBtn.dataset.value;
      const st = ctx.state.settings;
      const patches = {
        'cp-mode': () => v === 'off' ? { paidLeaveBalance: null }
          : v === 'arrivee' ? { paidLeaveBalance: 0, paidLeaveN: 0, paidLeaveDate: addDays(st.hireDate, -1) }
          : { paidLeaveBalance: st.paidLeaveBalance ?? 0, paidLeaveDate: cpMode === 'bulletin' ? st.paidLeaveDate : toISOEndOfLastMonth() },
        'cp-unit': () => ({ paidLeaveUnit: v, ...(v === 'ouvrables' && st.paidLeaveMonthly === 2.08 ? { paidLeaveMonthly: 2.5 } : v === 'ouvres' && st.paidLeaveMonthly === 2.5 ? { paidLeaveMonthly: 2.08 } : {}) }),
        'rtt-mode': () => ({ rttMode: v, ...(v === 'contrat' && !st.rttThreshold ? { rttThreshold: 35 } : {}) }),
      };
      if (segBtn.dataset.seg.startsWith('a11y') || segBtn.dataset.seg === 'globalShortcut') return save({ [segBtn.dataset.seg]: v }, 'Enregistré');
      return save(patches[segBtn.dataset.seg](), 'Enregistré');
    }
    const tabBtn = e.target.closest('[data-stab-btn]');
    if (tabBtn) {
      tab = tabBtn.dataset.stabBtn;
      container.querySelectorAll('[data-stab]').forEach((el) => { el.hidden = el.dataset.stab !== tab; });
      container.querySelectorAll('[data-stab-btn]').forEach((b) => { const on = b === tabBtn; b.classList.toggle('is-selected', on); b.setAttribute('aria-selected', on); });
      return;
    }
    const a11y = e.target.closest('[data-a11y]');
    if (a11y) {
      const key = a11y.dataset.a11y;
      return save({ [key]: key === 'a11yScale' ? Number(a11y.dataset.value) : a11y.dataset.value }, 'Enregistré');
    }
    const theme = e.target.closest('[data-set-theme]')?.dataset.setTheme;
    if (theme) return ctx.setTheme ? ctx.setTheme(theme) : save({ theme }, 'Thème appliqué');

    const actionEl = e.target.closest('[data-action]');
    if (!actionEl || !container.contains(actionEl)) return;
    const action = actionEl.dataset.action;
    try {
      if (action === 'distribute') {
        await save((st) => ({ schedule: scheduleFromTargets(distributeWeeklyHours(st.weeklyHours, st.schedule.map(Boolean)), st.schedule) }), 'Heures réparties sur les jours travaillés');
      } else if (action === 'export') {
        const file = await api.exportData();
        if (file) toast('Sauvegarde exportée');
      } else if (action === 'import') {
        const ok = await confirmDialog({
          title: 'Importer une sauvegarde ?',
          message: 'Toutes les données actuelles seront remplacées (une copie de sécurité est faite automatiquement).',
          confirmLabel: 'Choisir un fichier',
        });
        if (!ok) return;
        const state = await api.importData();
        if (state) {
          ctx.refreshState(state);
          toast('Sauvegarde importée');
        }
      } else if (action === 'folder') {
        await api.openDataFolder();
      } else if (action === 'check-update') {
        const info = await api.checkUpdate();
        if (!info.enabled) toast('Les mises à jour ne sont pas encore configurées.', 'error', 3000);
        else if (info.available) { toast(`Tempik ${info.latest} est disponible : ouverture de la page…`, 'success', 3500); api.openUrl(info.url); }
        else toast(`Tu as la dernière version (${info.current}).`);
      } else if (action === 'a11y-reset') {
        await save(Object.fromEntries(Object.keys(DEFAULT_SETTINGS).filter((k) => k.startsWith('a11y')).map((k) => [k, DEFAULT_SETTINGS[k]])), 'Affichage rétabli');
      } else if (action === 'reset') {
        const ok = await confirmDialog({
          title: 'Rétablir les paramètres ?',
          message: 'Les paramètres reviennent aux valeurs par défaut (39h, lundi → vendredi). Tes heures et absences sont conservées.',
          confirmLabel: 'Rétablir',
        });
        if (ok) {
          const { trackingStart, initialBalance, hireDate } = ctx.state.settings;
          await save({ ...DEFAULT_SETTINGS, trackingStart, initialBalance, hireDate }, 'Paramètres rétablis');
        }
      }
    } catch (err) {
      toast(err.message, 'error');
    }
  };
}

/** Dernier jour du mois précédent (date d'un bulletin par défaut). */
function toISOEndOfLastMonth() {
  const d = new Date();
  const e = new Date(d.getFullYear(), d.getMonth(), 0, 12);
  return `${e.getFullYear()}-${String(e.getMonth() + 1).padStart(2, '0')}-${String(e.getDate()).padStart(2, '0')}`;
}
