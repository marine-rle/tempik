/**
 * Point d'entrée de l'interface : état global, navigation, rafraîchissement.
 *
 * Chaque vue (js/views/*.js) exporte :
 *   - render(container, ctx)  : construit la vue (appelé à chaque changement d'état / navigation)
 *   - tick?(container, ctx)   : mise à jour légère chaque seconde (chronos), sans reconstruire le DOM
 *
 * ctx = { state, now, params, navigate(route, params), refreshState(state), togglePunch(), setTheme(theme) }
 */
import { formatDuration, formatTimer, minutesBetween, todayISO } from '../../shared/dates.js';
import { daySummary, getRunningSession } from '../../shared/timesheet.js';
import { api } from './api.js';
import { $, html, mount } from './ui/dom.js';
import { toast } from './ui/feedback.js';
import { icon } from './ui/icons.js';
import * as absencesView from './views/absences.js';
import * as calendarView from './views/calendar.js';
import * as bilanView from './views/bilan.js';
import * as settingsView from './views/settings.js';
import * as todayView from './views/today.js';
import * as weekView from './views/week.js';

const ROUTES = {
  today: { label: "Aujourd'hui", icon: 'home', view: todayView },
  week: { label: 'Semaines', icon: 'calendar', view: weekView },
  calendar: { label: 'Calendrier', icon: 'calendarDays', view: calendarView },
  absences: { label: 'Congés & récup', icon: 'sun', view: absencesView },
  bilan: { label: 'Bilan', icon: 'chart', view: bilanView },
  settings: { label: 'Paramètres', icon: 'settings', view: settingsView },
};

const ctx = {
  state: null,
  now: new Date(),
  route: 'today',
  params: {},
  navigate,
  refreshState,
  togglePunch,
  setTheme,
};

let lastDate = todayISO();

/** Menu en tiroir (petites fenêtres). */
function setMenuOpen(open) {
  document.body.classList.toggle('nav-open', open);
  $('#menu-btn').setAttribute('aria-expanded', String(open));
}

function navigate(route, params = {}) {
  setMenuOpen(false);
  ctx.route = ROUTES[route] ? route : 'today';
  ctx.params = params;
  render();
  $('#view').scrollTo({ top: 0 });
}

function refreshState(state) {
  ctx.state = state;
  render();
}

async function togglePunch() {
  try {
    const wasRunning = Boolean(getRunningSession(ctx.state.sessions));
    refreshState(await api.togglePunch());
    toast(wasRunning ? 'Pointage arrêté — bonne pause !' : 'Pointage démarré — bon courage !');
  } catch (err) {
    toast(err.message, 'error');
  }
}

function renderNav() {
  mount(
    $('#nav'),
    Object.entries(ROUTES).map(
      ([key, r]) => html`
        <button class="nav-item ${ctx.route === key ? 'is-active' : ''}" data-route="${key}" title="${r.label}">
          ${icon(r.icon)}<span>${r.label}</span>
        </button>
      `,
    ),
  );
}

const THEME_OPTIONS = [
  ['system', 'monitor', 'Système', 'Suit le thème de Windows'],
  ['light', 'sun', 'Clair', 'Thème clair'],
  ['dark', 'moon', 'Sombre', 'Thème sombre'],
];

/** Applique le thème tout de suite côté interface (le main suit via nativeTheme pour la barre de titre). */
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
}

/** Réglages d'accessibilité : attributs sur <html>, tout le rendu est en CSS. */
function applyA11y(s) {
  const root = document.documentElement;
  root.dataset.font = s.a11yFont;
  root.dataset.spacing = s.a11ySpacing;
  root.dataset.palette = s.a11yPalette;
  root.dataset.accent = s.a11yAccent;
  root.dataset.motion = s.a11yMotion;
  root.toggleAttribute('data-bold', s.a11yBold);
  root.toggleAttribute('data-contrast', s.a11yContrast);
  root.toggleAttribute('data-focus-strong', s.a11yFocus);
  root.toggleAttribute('data-underline', s.a11yUnderline);
  root.style.zoom = s.a11yScale === 100 ? '' : String(s.a11yScale / 100);
}

function renderThemeSwitch() {
  const theme = ctx.state.settings.theme;
  applyTheme(theme);
  applyA11y(ctx.state.settings);
  const el = $('#theme-switch');
  if (el.dataset.signature === theme) return;
  el.dataset.signature = theme;
  mount(
    el,
    THEME_OPTIONS.map(
      ([value, ic, label, title]) => html`
        <button class="${theme === value ? 'is-selected' : ''}" data-theme-option="${value}" role="radio"
          aria-checked="${theme === value}" title="${title}">${icon(ic, { size: 15 })}<span>${label}</span></button>
      `,
    ),
  );
}

async function setTheme(theme) {
  if (theme === ctx.state.settings.theme) return;
  applyTheme(theme); // retour visuel immédiat
  try {
    refreshState(await api.updateSettings({ theme }));
  } catch (err) {
    applyTheme(ctx.state.settings.theme);
    toast(err.message, 'error');
  }
}

function renderSidebarStatus() {
  const running = getRunningSession(ctx.state.sessions);
  const today = daySummary(ctx.state, todayISO(ctx.now), ctx.now);
  const el = $('#sidebar-status');
  const signature = `${Boolean(running)}`;
  if (el.dataset.signature !== signature) {
    el.dataset.signature = signature;
    mount(
      el,
      html`
        <div class="mini-status ${running ? 'is-running' : ''}">
          <span class="dot"></span>
          <div class="mini-status-text">
            <strong>${running ? 'Au travail' : 'En pause'}</strong>
            <span data-live="mini-time"></span>
          </div>
          <button class="mini-toggle" data-action="toggle" title="${running ? 'Arrêter' : 'Commencer'}">
            ${icon(running ? 'stop' : 'play', { size: 14 })}
          </button>
        </div>
      `,
    );
  }
  const text = running
    ? formatTimer(minutesBetween(new Date(running.start), ctx.now))
    : `${formatDuration(today.worked)} aujourd'hui`;
  const live = el.querySelector('[data-live="mini-time"]');
  if (live && live.textContent !== text) live.textContent = text;
}

function render() {
  ctx.now = new Date();
  renderNav();
  renderThemeSwitch();
  renderSidebarStatus();
  ROUTES[ctx.route].view.render($('#view'), ctx);
}

function tick() {
  ctx.now = new Date();
  const date = todayISO(ctx.now);
  if (date !== lastDate) {
    lastDate = date; // passage de minuit : tout se recalcule
    render();
    return;
  }
  renderSidebarStatus();
  ROUTES[ctx.route].view.tick?.($('#view'), ctx);
}

async function boot() {
  ctx.state = await api.getState();
  const info = await api.appInfo();
  $("#brand-sub").textContent = `v${info.version}`;
  if (/test/i.test(info.name ?? "")) { $(".brand-name").textContent = info.name; document.title = info.name; $(".titlebar-name").textContent = info.name; }

  $('#nav').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-route]');
    if (btn) navigate(btn.dataset.route);
  });
  $('#menu-btn').addEventListener('click', () => setMenuOpen(!document.body.classList.contains('nav-open')));
  $('#sidebar-backdrop').addEventListener('click', () => setMenuOpen(false));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && document.body.classList.contains('nav-open') && !document.querySelector('.modal-backdrop')) setMenuOpen(false);
  });
  window.matchMedia('(min-width: 721px)').addEventListener('change', (e) => e.matches && setMenuOpen(false));
  $('#theme-switch').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-theme-option]');
    if (btn) setTheme(btn.dataset.themeOption);
  });
  $('#sidebar-status').addEventListener('click', (e) => {
    if (e.target.closest('[data-action="toggle"]')) togglePunch();
  });

  // Raccourci clavier : Ctrl+Espace pour pointer / dépointer
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey && e.code === 'Space') {
      e.preventDefault();
      togglePunch();
    }
  });

  api.onStateChanged((state) => {
    ctx.state = state;
    render();
  });

  render();
  setInterval(tick, 1000);
}

boot().catch((err) => {
  console.error(err);
  document.body.textContent = `Erreur au démarrage : ${err.message}`;
});
