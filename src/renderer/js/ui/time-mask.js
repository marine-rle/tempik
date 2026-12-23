/**
 * Masque de saisie des heures pour les champs `.input-clock` :
 * taper 1 3 5 5 affiche « 1_:__ » → « 13:__ » → « 13:5_ » → « 13:55 ».
 * Un premier chiffre de 3 à 9 devient l'heure « 0x » (9 → « 09:__ »).
 * Retour arrière efface le dernier chiffre. À la sortie du champ, un événement `change`
 * est envoyé : le composant lit la valeur avec parseTimeInput (« 13:__ » → 13:00).
 */
const MASK = '__:__';

function format(digits) {
  if (!digits) return '';
  const d = digits.padEnd(4, '_');
  return `${d.slice(0, 2)}:${d.slice(2)}`;
}

/** Ajoute un chiffre s'il est plausible à cette position. */
function push(digits, c) {
  if (digits.length >= 4) return digits;
  const n = Number(c);
  if (digits.length === 0) return n > 2 ? `0${c}` : c;
  if (digits.length === 1) return Number(digits + c) > 23 ? digits : digits + c;
  if (digits.length === 2) return n > 5 ? digits : digits + c;
  return digits + c;
}

const digitsOf = (value) => String(value).replace(/\D/g, '').slice(0, 4);

function set(el, digits) {
  el.value = format(digits);
  const caret = el.value.indexOf('_');
  const pos = caret === -1 ? el.value.length : caret;
  el.setSelectionRange(pos, pos);
}

/** Branche le masque sur tous les `.input-clock` (présents et futurs) sous `root`. */
export function attachTimeMask(root) {
  if (root.__timeMask) return;
  root.__timeMask = true;

  root.addEventListener('focusin', (e) => {
    const el = e.target;
    if (!el.matches?.('.input-clock')) return;
    el.dataset.initial = el.value;
    el.select(); // on retape par-dessus
  });

  root.addEventListener('keydown', (e) => {
    const el = e.target;
    if (!el.matches?.('.input-clock') || e.ctrlKey || e.altKey || e.metaKey) return;
    const selectedAll = el.selectionStart === 0 && el.selectionEnd === el.value.length && el.value !== '';
    // Heure déjà complète (ex. 12:30) : taper un chiffre repart de zéro.
    const all = selectedAll || (/^\d$/.test(e.key) && digitsOf(el.value).length === 4);
    if (/^\d$/.test(e.key)) {
      e.preventDefault();
      set(el, push(all ? '' : digitsOf(el.value), e.key));
    } else if (e.key === 'Backspace') {
      e.preventDefault();
      set(el, all ? '' : digitsOf(el.value).slice(0, -1));
    } else if (e.key === 'Delete') {
      e.preventDefault();
      set(el, '');
    } else if (e.key.length === 1) {
      e.preventDefault(); // lettres, « : », « h »… : le masque s'en charge
    }
  });

  // Collage / clavier tactile : on remet au format.
  root.addEventListener('input', (e) => {
    const el = e.target;
    if (el.matches?.('.input-clock')) set(el, digitsOf(el.value).split('').reduce(push, ''));
  });

  root.addEventListener('focusout', (e) => {
    const el = e.target;
    if (!el.matches?.('.input-clock') || el.value === el.dataset.initial) return;
    if (el.value.replace(/[_:]/g, '') === '' && el.value) el.value = '';
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

export { MASK };
