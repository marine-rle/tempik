/**
 * Mini moteur de templates : html`...` échappe automatiquement les valeurs interpolées.
 * Pour injecter du HTML de confiance (icônes, sous-templates), passer par raw() ou html``.
 */
class SafeHTML {
  constructor(value) {
    this.value = value;
  }
  toString() {
    return this.value;
  }
}

export const raw = (value) => new SafeHTML(String(value));

export function escapeHTML(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function stringify(value) {
  if (value instanceof SafeHTML) return value.value;
  if (Array.isArray(value)) return value.map(stringify).join('');
  if (value === null || value === undefined || value === false) return '';
  return escapeHTML(value);
}

export function html(strings, ...values) {
  let out = '';
  strings.forEach((s, i) => {
    out += s;
    if (i < values.length) out += stringify(values[i]);
  });
  return new SafeHTML(out);
}

/** Remplace le contenu d'un conteneur en conservant le focus si possible. */
export function mount(container, template) {
  const active = document.activeElement;
  const key = active && container.contains(active) ? active.getAttribute('data-focus-key') : null;
  container.innerHTML = stringify(template);
  if (key) {
    const el = container.querySelector(`[data-focus-key="${CSS.escape(key)}"]`);
    el?.focus();
  }
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

/** Met à jour le texte de tous les éléments [data-live="key"] sous `root`. */
export function setLive(root, key, text) {
  for (const el of root.querySelectorAll(`[data-live="${key}"]`)) {
    if (el.textContent !== text) el.textContent = text;
  }
}

/** Classe CSS selon le signe d'un écart. */
export function deltaClass(minutes) {
  const r = Math.round(minutes);
  return r > 0 ? 'is-positive' : r < 0 ? 'is-negative' : 'is-neutral';
}

/**
 * Comme mount(), mais si l'utilisateur est en train de saisir dans un champ de `container`,
 * on ne reconstruit pas le DOM (ça effacerait sa saisie en cours) : on met seulement à jour
 * les valeurs des autres champs [data-focus-key] et le contenu des éléments [data-soft].
 */
export function patch(container, template) {
  const active = document.activeElement;
  const editing = active && container.contains(active)
    && active.matches('input:not([type=checkbox]):not([type=radio]), textarea, select');
  if (!editing) return mount(container, template);
  const next = document.createElement('div');
  next.innerHTML = stringify(template);
  const keys = (root) => [...root.querySelectorAll('[data-focus-key]')].map((e) => e.getAttribute('data-focus-key')).join('|');
  const soft = container.querySelectorAll('[data-soft]');
  const nextSoft = next.querySelectorAll('[data-soft]');
  if (keys(next) !== keys(container) || soft.length !== nextSoft.length) return mount(container, template);
  for (const el of next.querySelectorAll('[data-focus-key]')) {
    const cur = container.querySelector(`[data-focus-key="${CSS.escape(el.getAttribute('data-focus-key'))}"]`);
    if (!cur || cur === active) continue;
    if (cur.type === 'checkbox' || cur.type === 'radio') cur.checked = el.hasAttribute('checked');
    else if (cur.tagName === 'SELECT') {
      const opt = el.querySelector('option[selected]');
      if (opt) cur.value = opt.value;
    } else if ('value' in cur) cur.value = el.getAttribute('value') ?? '';
  }
  soft.forEach((el, i) => {
    el.className = nextSoft[i].className;
    el.innerHTML = nextSoft[i].innerHTML;
  });
}
