/** Toasts et fenêtres modales. */
import { $, html } from './dom.js';
import { icon } from './icons.js';

export function toast(message, type = 'success', duration = 2600) {
  const root = $('#toast-root');
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.textContent = message;
  root.appendChild(el);
  requestAnimationFrame(() => el.classList.add('is-visible'));
  setTimeout(() => {
    el.classList.remove('is-visible');
    setTimeout(() => el.remove(), 300);
  }, duration);
}

/**
 * Ouvre une modale.
 * @param {{ title: string, subtitle?: string, body: any, footer?: any, onMount?: (el: HTMLElement, close: () => void) => void, width?: number }} opts
 * @returns {() => void} fonction de fermeture
 */
export function openModal({ title, subtitle = '', body, footer = '', actions = '', onMount, width = 560 }) {
  const root = $('#modal-root');
  const wrapper = document.createElement('div');
  wrapper.className = 'modal-backdrop';
  wrapper.innerHTML = String(html`
    <div class="modal" role="dialog" aria-modal="true" style="max-width:${width}px">
      <header class="modal-head">
        <div>
          <h2 class="modal-title">${title}</h2>
          ${subtitle ? html`<p class="modal-sub">${subtitle}</p>` : ''}
        </div>
        <div class="modal-actions">${actions}<button class="icon-btn" data-modal-close aria-label="Fermer">${icon('close')}</button></div>
      </header>
      <div class="modal-body">${body}</div>
      ${footer ? html`<footer class="modal-foot">${footer}</footer>` : ''}
    </div>
  `);
  root.appendChild(wrapper);
  requestAnimationFrame(() => wrapper.classList.add('is-open'));

  const onKey = (e) => {
    if (e.key === 'Escape') close();
  };
  function close() {
    document.removeEventListener('keydown', onKey);
    wrapper.classList.remove('is-open');
    setTimeout(() => wrapper.remove(), 180);
  }
  document.addEventListener('keydown', onKey);
  wrapper.addEventListener('mousedown', (e) => {
    if (e.target === wrapper) close();
  });
  wrapper.querySelectorAll('[data-modal-close]').forEach((b) => b.addEventListener('click', close));
  onMount?.(wrapper.querySelector('.modal'), close);
  return close;
}

/** Petite confirmation (remplace window.confirm, plus joli et non bloquant). */
export function confirmDialog({ title, message, confirmLabel = 'Confirmer', danger = false }) {
  return new Promise((resolve) => {
    let answered = false;
    openModal({
      title,
      width: 420,
      body: html`<p class="muted">${message}</p>`,
      footer: html`
        <button class="btn btn-ghost" data-modal-close>Annuler</button>
        <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-confirm>${confirmLabel}</button>
      `,
      onMount(el, close) {
        el.querySelector('[data-confirm]').addEventListener('click', () => {
          answered = true;
          resolve(true);
          close();
        });
        el.querySelectorAll('[data-modal-close]').forEach((b) =>
          b.addEventListener('click', () => !answered && resolve(false)),
        );
      },
    });
  });
}
