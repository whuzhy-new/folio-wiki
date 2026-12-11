/* In-page find for the article prose (no external deps, DOM mark-based). */
import { openOverlay, closeOverlay, EASE, prefersReducedMotion } from './motion.js';

const MAX_HITS = 500;

export function createFinder({ bar, input, countEl, prevBtn, nextBtn, closeBtn, getRoot, tr }) {
  let marks = [];
  let current = -1;
  let timer = null;

  function clearMarks() {
    marks.forEach((m) => {
      const parent = m.parentNode;
      if (!parent) return;
      parent.replaceChild(document.createTextNode(m.textContent), m);
      parent.normalize();
    });
    marks = [];
    current = -1;
  }

  function collectTextNodes(root) {
    const out = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
        const p = node.parentElement;
        if (!p || p.closest('script, style, mark.find-hit, audio, video, .wiki-math, .mwe-math-element')) {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    let n;
    while ((n = walker.nextNode())) out.push(n);
    return out;
  }

  function updateCount() {
    if (!input.value.trim()) {
      countEl.textContent = '';
    } else if (marks.length === 0) {
      countEl.textContent = tr('findNone');
    } else {
      countEl.textContent = tr('findCount', { i: current + 1, n: marks.length >= MAX_HITS ? `${MAX_HITS}+` : marks.length });
    }
  }

  function run() {
    const root = getRoot();
    clearMarks();
    const q = input.value.trim();
    if (!root || !q) {
      updateCount();
      return;
    }
    const needle = q.toLowerCase();
    const nodes = collectTextNodes(root);
    outer: for (const node of nodes) {
      const text = node.nodeValue;
      const lower = text.toLowerCase();
      const hits = [];
      let from = 0;
      while (true) {
        const idx = lower.indexOf(needle, from);
        if (idx < 0) break;
        hits.push(idx);
        from = idx + needle.length;
        if (marks.length + hits.length >= MAX_HITS) break;
      }
      // wrap from the end so earlier offsets stay valid
      const created = [];
      for (let i = hits.length - 1; i >= 0; i--) {
        const range = document.createRange();
        range.setStart(node, hits[i]);
        range.setEnd(node, hits[i] + needle.length);
        const mark = document.createElement('mark');
        mark.className = 'find-hit';
        try {
          range.surroundContents(mark);
          created.unshift(mark);
        } catch {
          /* ignore ranges that cross element boundaries */
        }
      }
      marks.push(...created);
      if (marks.length >= MAX_HITS) break outer;
    }
    if (marks.length) goTo(0);
    else updateCount();
  }

  function goTo(i) {
    if (!marks.length) return;
    marks[current]?.classList.remove('current');
    current = (i + marks.length) % marks.length;
    const m = marks[current];
    m.classList.add('current');
    // expand collapsed <details> ancestors so the hit becomes visible
    let d = m.closest('details');
    while (d) {
      d.open = true;
      d = d.parentElement?.closest('details');
    }
    m.scrollIntoView({ block: 'center', behavior: 'smooth' });
    updateCount();
  }

  function open() {
    openOverlay(bar, {
      from: { opacity: 0, transform: 'translateY(-10px) scale(0.97)' },
      to: { opacity: 1, transform: 'translateY(0) scale(1)' },
      duration: 250,
    });
    document.documentElement.classList.add('find-open');
    input.focus();
    input.select();
    if (input.value.trim()) run();
  }

  function close() {
    clearTimeout(timer);
    clearMarks();
    updateCount();
    document.documentElement.classList.remove('find-open');
    closeOverlay(bar, {
      to: { opacity: 0, transform: 'translateY(-8px) scale(0.98)' },
      duration: 175,
    });
  }

  function reset() {
    // called on route change: drop marks silently but keep bar state tidy
    clearTimeout(timer);
    marks = [];
    current = -1;
    input.value = '';
    countEl.textContent = '';
    document.documentElement.classList.remove('find-open');
    closeOverlay(bar, { immediate: true });
  }

  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(run, 150);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (!marks.length) run();
      else goTo(current + (e.shiftKey ? -1 : 1));
    } else if (e.key === 'Escape') {
      e.preventDefault();
      close();
    }
  });
  nextBtn.addEventListener('click', () => goTo(current + 1));
  prevBtn.addEventListener('click', () => goTo(current - 1));
  closeBtn.addEventListener('click', close);

  return {
    open,
    close,
    reset,
    isOpen: () => !bar.classList.contains('hidden') && bar.dataset.animState !== 'closing',
  };
}
