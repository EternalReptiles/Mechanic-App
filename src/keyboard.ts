// iPhone keyboard fixes.
// While typing, the bottom tabs are hidden (iOS otherwise floats them over the page), and when the
// keyboard closes the page is nudged so iOS puts fixed bars (the bottom tabs) back where they belong.
// Number fields also get autocomplete off, so iOS doesn't show its "AutoFill Contact" bar, which
// appears and disappears as you type and makes the page jump.

const TEXT_TYPES = /^(text|search|email|tel|url|number|password|date|datetime-local|time|month|week)$/;

function isTyping(el: Element | null): el is HTMLElement {
  if (!el) return false;
  if (el instanceof HTMLTextAreaElement) return !el.readOnly;
  if (el instanceof HTMLInputElement) return TEXT_TYPES.test(el.type) && !el.readOnly;
  return (el as HTMLElement).isContentEditable === true;
}

export function keyboardFixes() {
  if (typeof window === 'undefined' || !window.matchMedia('(pointer: coarse)').matches) return;
  const body = document.body;
  let closeTimer = 0;

  /** iOS leaves fixed bars stranded mid-page after the keyboard closes until the page is scrolled. */
  const settle = () => window.scrollTo(window.scrollX, window.scrollY);

  document.addEventListener('focusin', (e) => {
    const el = e.target as Element;
    if (!isTyping(el)) return;
    window.clearTimeout(closeTimer);
    body.classList.add('kb-open');
    if (el instanceof HTMLInputElement && /^(numeric|decimal|tel)$/.test(el.inputMode) && !el.hasAttribute('autocomplete')) {
      el.setAttribute('autocomplete', 'off');
    }
  });

  document.addEventListener('focusout', () => {
    window.clearTimeout(closeTimer);
    // Moving from one field to the next keeps the keyboard up – only act once nothing is being typed in.
    closeTimer = window.setTimeout(() => {
      if (isTyping(document.activeElement)) return;
      body.classList.remove('kb-open');
      settle();
      window.setTimeout(settle, 300);
    }, 80);
  });

  // Keyboard closed by swiping it away or tapping Done.
  const vv = window.visualViewport;
  if (vv) {
    let lastH = vv.height;
    vv.addEventListener('resize', () => {
      if (vv.height > lastH + 100 && !isTyping(document.activeElement)) {
        body.classList.remove('kb-open');
        settle();
      }
      lastH = vv.height;
    });
  }
}
