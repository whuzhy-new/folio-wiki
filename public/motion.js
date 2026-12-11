/* =====================================================================
   Folio Motion Engine — Non-linear, interruptible, hardware-accelerated
   ===================================================================== */

export const EASE = {
  outExpo: 'cubic-bezier(0.16, 1, 0.3, 1)',
  outQuint: 'cubic-bezier(0.22, 1, 0.36, 1)',
  inOutCubic: 'cubic-bezier(0.65, 0, 0.35, 1)',
  exitSoft: 'cubic-bezier(0.32, 0, 0.67, 0)',
  spring: 'cubic-bezier(0.22, 1.28, 0.36, 1)',
};

const reducedMq = window.matchMedia('(prefers-reduced-motion: reduce)');
export const prefersReducedMotion = () => reducedMq.matches;

const activeAnims = new WeakMap();

function cancelAnim(el) {
  const prev = activeAnims.get(el);
  if (prev) {
    activeAnims.delete(el);
    try {
      prev.cancel();
    } catch {
      /* ignore */
    }
  }
}

/**
 * Interruptible overlay enter / exit animation.
 * Keeps `.hidden` contract intact when closed so accessibility & hit-testing stay clean.
 */
export function openOverlay(el, { from = { opacity: 0, transform: 'translateY(-8px) scale(0.96)' }, to = { opacity: 1, transform: 'translateY(0) scale(1)' }, duration = 250, easing = EASE.outExpo } = {}) {
  if (!el) return;
  const wasVisible = !el.classList.contains('hidden') && el.dataset.animState === 'open';
  cancelAnim(el);
  el.classList.remove('hidden');
  el.dataset.animState = 'open';

  if (wasVisible || prefersReducedMotion() || typeof el.animate !== 'function') return;

  const anim = el.animate([from, to], { duration, easing, fill: 'none' });
  activeAnims.set(el, anim);
  anim.onfinish = () => {
    if (activeAnims.get(el) === anim) activeAnims.delete(el);
  };
}

export function closeOverlay(el, { immediate = false, from = { opacity: 1, transform: 'translateY(0) scale(1)' }, to = { opacity: 0, transform: 'translateY(-6px) scale(0.97)' }, duration = 170, easing = EASE.exitSoft, onClosed = null } = {}) {
  if (!el || el.classList.contains('hidden')) return;
  cancelAnim(el);

  if (immediate || prefersReducedMotion() || typeof el.animate !== 'function') {
    el.dataset.animState = 'closed';
    el.classList.add('hidden');
    onClosed?.();
    return;
  }

  el.dataset.animState = 'closing';
  const anim = el.animate([from, to], { duration, easing, fill: 'forwards' });
  activeAnims.set(el, anim);
  const finish = () => {
    if (activeAnims.get(el) !== anim) return;
    activeAnims.delete(el);
    if (el.dataset.animState === 'closing') {
      el.classList.add('hidden');
      el.dataset.animState = 'closed';
      try {
        anim.cancel();
      } catch {
        /* clear fill:forwards */
      }
      onClosed?.();
    }
  };
  anim.onfinish = finish;
  anim.oncancel = () => {
    if (activeAnims.get(el) === anim) activeAnims.delete(el);
  };
}

/**
 * Smoothly collapse & remove an in-flow element (e.g. resume-reading banner).
 */
export function collapseAndRemove(el, duration = 240) {
  if (!el || !el.isConnected) return;
  if (prefersReducedMotion() || typeof el.animate !== 'function') {
    el.remove();
    return;
  }
  const h = el.offsetHeight;
  const cs = getComputedStyle(el);
  const mb = parseFloat(cs.marginBottom) || 0;
  el.style.overflow = 'hidden';
  const anim = el.animate(
    [
      { height: `${h}px`, marginBottom: `${mb}px`, opacity: 1, transform: 'translateY(0) scale(1)' },
      { height: '0px', marginBottom: '0px', paddingTop: '0px', paddingBottom: '0px', opacity: 0, transform: 'translateY(-6px) scale(0.98)' },
    ],
    { duration, easing: EASE.outQuint, fill: 'forwards' }
  );
  anim.onfinish = () => el.remove();
}

/**
 * Wrap non-<summary> children of a <details> once so height & content opacity can animate cleanly.
 */
function ensureDetailsBody(details) {
  let body = details.querySelector(':scope > .details-anim-body');
  if (body) return body;
  const summary = details.querySelector(':scope > summary');
  const rest = Array.from(details.children).filter((c) => c !== summary);
  if (rest.length === 1 && rest[0].tagName === 'UL' && details.id === 'tocDetails') {
    return rest[0];
  }
  body = document.createElement('div');
  body.className = 'details-anim-body';
  rest.forEach((node) => body.appendChild(node));
  details.appendChild(body);
  return body;
}

/**
 * Programmatically open or close a <details> element with silky non-linear animation.
 * Supports both in-flow accordions and the mobile absolute-positioned `#tocDetails` drawer.
 */
export function setDetailsOpen(details, wantOpen, { isOverlayDrawer = false } = {}) {
  if (!details) return;
  const summary = details.querySelector(':scope > summary');
  if (!summary) {
    details.open = wantOpen;
    return;
  }

  const body = ensureDetailsBody(details);
  cancelAnim(details);
  cancelAnim(body);

  if (prefersReducedMotion() || typeof details.animate !== 'function') {
    details.classList.remove('is-closing', 'is-opening');
    details.open = wantOpen;
    return;
  }

  // Case 1: Absolute-positioned mobile TOC drawer
  if (isOverlayDrawer) {
    if (wantOpen) {
      details.classList.remove('is-closing');
      details.classList.add('is-opening');
      details.open = true;
      const anim = body.animate(
        [
          { opacity: 0, transform: 'translateY(-10px)', clipPath: 'inset(0 0 100% 0)' },
          { opacity: 1, transform: 'translateY(0)', clipPath: 'inset(0 0 0% 0)' },
        ],
        { duration: 320, easing: EASE.outExpo }
      );
      activeAnims.set(body, anim);
      anim.onfinish = () => {
        details.classList.remove('is-opening');
        if (activeAnims.get(body) === anim) activeAnims.delete(body);
      };
    } else {
      if (!details.open) return;
      details.classList.remove('is-opening');
      details.classList.add('is-closing');
      const anim = body.animate(
        [
          { opacity: 1, transform: 'translateY(0)', clipPath: 'inset(0 0 0% 0)' },
          { opacity: 0, transform: 'translateY(-8px)', clipPath: 'inset(0 0 100% 0)' },
        ],
        { duration: 220, easing: EASE.exitSoft }
      );
      activeAnims.set(body, anim);
      anim.onfinish = () => {
        if (activeAnims.get(body) === anim) activeAnims.delete(body);
        details.classList.remove('is-closing');
        details.open = false;
      };
    }
    return;
  }

  // Case 2: In-flow accordion <details>
  if (wantOpen) {
    const startH = details.offsetHeight;
    details.classList.remove('is-closing');
    details.classList.add('is-opening');
    details.open = true;
    const endH = details.offsetHeight;
    const delta = Math.abs(endH - startH);
    if (delta < 2) {
      details.classList.remove('is-opening');
      return;
    }

    details.style.overflow = 'hidden';
    const duration = Math.min(440, Math.max(240, Math.round(Math.sqrt(delta) * 18)));
    const anim = details.animate(
      [{ height: `${startH}px` }, { height: `${endH}px` }],
      { duration, easing: EASE.outExpo }
    );
    const bodyAnim = body.animate(
      [
        { opacity: 0, transform: 'translateY(-6px)' },
        { opacity: 1, transform: 'translateY(0)' },
      ],
      { duration: Math.min(360, duration), easing: EASE.outQuint }
    );
    activeAnims.set(details, anim);
    activeAnims.set(body, bodyAnim);

    const cleanup = () => {
      details.style.height = '';
      details.style.overflow = '';
      details.classList.remove('is-opening');
    };
    anim.onfinish = () => {
      if (activeAnims.get(details) === anim) activeAnims.delete(details);
      cleanup();
    };
    anim.oncancel = cleanup;
  } else {
    if (!details.open) return;
    const startH = details.offsetHeight;
    const cs = getComputedStyle(details);
    const borderY = (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0);
    const padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
    const endH = summary.offsetHeight + borderY + padY;
    const delta = Math.abs(startH - endH);

    details.classList.remove('is-opening');
    details.classList.add('is-closing');
    details.style.overflow = 'hidden';

    const duration = Math.min(340, Math.max(200, Math.round(Math.sqrt(Math.max(1, delta)) * 15)));
    const anim = details.animate(
      [{ height: `${startH}px` }, { height: `${endH}px` }],
      { duration, easing: EASE.outQuint }
    );
    const bodyAnim = body.animate(
      [
        { opacity: 1, transform: 'translateY(0)' },
        { opacity: 0, transform: 'translateY(-5px)' },
      ],
      { duration: Math.max(150, duration - 40), easing: EASE.exitSoft }
    );
    activeAnims.set(details, anim);
    activeAnims.set(body, bodyAnim);

    const resetInline = () => {
      details.style.height = '';
      details.style.overflow = '';
      details.classList.remove('is-closing');
    };
    anim.onfinish = () => {
      if (activeAnims.get(details) === anim) activeAnims.delete(details);
      details.open = false;
      resetInline();
    };
    anim.oncancel = resetInline;
  }
}

/**
 * Bind smooth non-linear expand/collapse to all <details> inside `root` (except `#tocDetails`,
 * which is bound separately with viewport awareness).
 */
export function enhanceAllDetails(root) {
  if (!root) return;
  root.querySelectorAll('details').forEach((details) => {
    if (details.id === 'tocDetails' || details.dataset.motionBound === '1') return;
    details.dataset.motionBound = '1';
    const summary = details.querySelector(':scope > summary');
    if (!summary) return;
    ensureDetailsBody(details);
    summary.addEventListener('click', (e) => {
      e.preventDefault();
      const currentlyOpen = details.open && !details.classList.contains('is-closing');
      setDetailsOpen(details, !currentlyOpen);
    });
  });
}

/**
 * Run a DOM mutation inside the View Transitions API when available for silky layout morphs
 * (e.g. toggling Focus reading mode).
 */
export function withViewTransition(mutate) {
  if (prefersReducedMotion() || typeof document.startViewTransition !== 'function') {
    mutate();
    return;
  }
  try {
    document.startViewTransition(() => {
      mutate();
    });
  } catch {
    mutate();
  }
}
