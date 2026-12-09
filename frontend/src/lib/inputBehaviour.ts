/**
 * App-wide behaviour for number and time fields:
 * - The mouse wheel never changes a value: scrolling over a focused number / time field
 *   takes focus away from it, so the page scrolls instead (browsers would otherwise step
 *   the value up or down).
 * - Clicking or tabbing into a number field selects its contents, so typing "2" over a
 *   shown 0 gives 2, not 20 or 02.
 */
const isNumeric = (el: EventTarget | null): el is HTMLInputElement =>
  el instanceof HTMLInputElement &&
  (el.type === 'number' || el.type === 'time' || el.classList.contains('mantine-NumberInput-input') || el.inputMode === 'numeric' || el.inputMode === 'decimal');

export function installInputBehaviour() {
  // wheel: let the page scroll, never the value
  document.addEventListener(
    'wheel',
    (e) => {
      const el = document.activeElement;
      if (isNumeric(el) && (e.target === el || el.contains(e.target as Node))) el.blur();
    },
    { capture: true, passive: true },
  );

  // select the whole value on focus (keep the selection when the click's mouseup follows)
  let keepSelection: HTMLInputElement | null = null;
  document.addEventListener('focusin', (e) => {
    const el = e.target;
    if (!(el instanceof HTMLInputElement) || !el.classList.contains('mantine-NumberInput-input') || el.readOnly || el.disabled) return;
    keepSelection = el;
    // after the number formatter has placed its cursor (it does so just after focus)
    setTimeout(() => {
      if (document.activeElement === el) el.select();
    }, 30);
  });
  document.addEventListener(
    'mouseup',
    (e) => {
      if (keepSelection && e.target === keepSelection) {
        e.preventDefault();
        keepSelection.select();
      }
      keepSelection = null;
    },
    { capture: true },
  );
}
