/**
 * Boxes that tidy what is typed (digits only, capitals, "1234 5678 9012" spacing, a length limit)
 * keep the cursor where the person is typing (04 Dec 2026). Without this the browser puts the
 * cursor at the end whenever the tidied value differs from what was typed – e.g. after one digit
 * typed at the start of a full box.
 *
 * A box that is already full refuses a character typed in the middle (rather than pushing its own
 * last digit out); a longer value pasted at the end is still cut to the limit.
 */

/** letters and digits count; spaces, dashes and "+" are only formatting */
const counts = (c: string) => /[0-9A-Za-z]/.test(c);
const sig = (s: string) => [...s].filter(counts).join('').toUpperCase();

/** Index in `s` just after its n-th letter / digit. */
function indexAfter(s: string, n: number): number {
  if (n <= 0) return 0;
  let seen = 0;
  for (let i = 0; i < s.length; i++) {
    if (counts(s[i]) && ++seen === n) return i + 1;
  }
  return s.length;
}

/**
 * Pure part (tested): what the box should hold and where the cursor goes.
 * `raw` / `caret`: the box as the browser has it after the keystroke; `previous`: the value before.
 */
export function tidyAt(raw: string, caret: number, previous: string, tidy: (s: string) => string): { value: string; caret: number } {
  const next = tidy(raw);
  const before = sig(raw.slice(0, caret)).length;
  const rawSig = sig(raw);
  const nextSig = sig(next);
  // characters lost to the length limit that were after the cursor = the box's own characters pushed out
  const pushedOut = nextSig.length < rawSig.length && rawSig.startsWith(nextSig) && before < rawSig.length;
  if (pushedOut && previous) {
    const typed = Math.max(0, raw.length - previous.length);
    return { value: previous, caret: Math.max(0, Math.min(previous.length, caret - typed)) };
  }
  return { value: next, caret: indexAfter(next, Math.min(before, nextSig.length)) };
}

/**
 * For an onChange: returns the value to store and, once React has written it to the box, puts the
 * cursor back. `previous` is the value the box holds now (before this keystroke).
 */
export function tidyKeepingCaret(el: HTMLInputElement | HTMLTextAreaElement, previous: string, tidy: (s: string) => string): string {
  const raw = el.value;
  const r = tidyAt(raw, el.selectionStart ?? raw.length, previous, tidy);
  if (r.value !== raw) {
    requestAnimationFrame(() => {
      if (document.activeElement === el) el.setSelectionRange(r.caret, r.caret);
    });
  }
  return r.value;
}
