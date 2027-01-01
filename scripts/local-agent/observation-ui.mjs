// Browser-safe and self-contained: inject this function before initial navigation.
// Reads rendered UI only. Social transport remains a separate untrusted channel.
export function collectObservationUi(options = {}) {
  const root = options.root ?? document.body;
  const limit = (value, fallback, maximum) => Number.isInteger(value) && value >= 0 ? Math.min(value, maximum) : fallback;
  const maxChars = limit(options.maxChars, 4500, 12000);
  const maxNodes = limit(options.maxNodes, 3000, 10000);
  const maxControls = limit(options.maxControls, 0, 70);
  const focus = typeof options.focus === 'string' ? options.focus.slice(0, 160).toLowerCase() : '';
  const result = { text: '', controls: [], visited: 0, truncated: false };
  if (!root || (!maxChars && !maxControls) || !maxNodes) return result;
  const social = '.colony-social,.social-peek,[aria-label="Colony communication"],[role="dialog"][aria-label="Colony chat"],[role="log"][aria-label="Messages"]';
  if (root.closest?.(social)) return result;
  const view = root.ownerDocument?.defaultView ?? globalThis;
  const parts = [];
  let chars = 0;
  const full = () => result.visited >= maxNodes || (!maxControls && chars >= maxChars) || (!maxChars && result.controls.length >= maxControls);
  const normalize = (value, count) => (value ?? '').slice(0, count).replace(/\s+/g, ' ').trim();
  function visit(node, depth, control) {
    if (full()) { result.truncated = true; return; }
    result.visited++;
    if (depth > 128) { result.truncated = true; return; }
    if (node.nodeType === 3) {
      const raw = node.nodeValue ?? '';
      const budget = Math.max(maxChars - chars, control ? 160 - control.text.length : 0);
      if (!budget) return;
      const value = normalize(raw, budget);
      if (raw.length > budget) result.truncated = true;
      if (!value) return;
      if (control && control.text.length < 160) control.text = (control.text + (control.text ? ' ' : '') + value).slice(0, 160);
      if (chars < maxChars) {
        const separator = chars ? '\n' : '';
        const piece = (separator + value).slice(0, maxChars - chars);
        parts.push(piece); chars += piece.length;
      }
      return;
    }
    if (node.nodeType !== 1) return;
    // Test the exclusion before reading style, children, text, or controls.
    if (node.matches(social) || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|HEAD)$/.test(node.tagName) ||
        node.hidden || node.getAttribute('aria-hidden') === 'true') return;
    const css = view.getComputedStyle(node);
    if (css.display === 'none' || css.visibility === 'hidden' || css.visibility === 'collapse' ||
        css.contentVisibility === 'hidden' || css.opacity === '0') return;
    let candidate = null;
    if (maxControls && result.controls.length < maxControls && node.matches('button,input,select,[role="button"],[role="tab"]')) {
      const r = node.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && r.bottom >= 0 && r.top <= view.innerHeight && r.right >= 0 && r.left <= view.innerWidth) {
        candidate = { element: node, text: '', label: normalize(node.getAttribute('aria-label'), 160),
          fallback: node.getAttribute('title') || node.getAttribute('placeholder') || node.id || node.tagName,
          disabled: !!node.disabled || node.getAttribute('aria-disabled') === 'true', kind: node.tagName.toLowerCase() };
      }
    }
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (full()) { result.truncated = true; break; }
      visit(child, depth + 1, candidate ?? control);
    }
    if (candidate && result.controls.length < maxControls) {
      const name = candidate.label || candidate.text || normalize(candidate.fallback, 160);
      if (!focus || name.toLowerCase().includes(focus)) result.controls.push({ element: candidate.element, name,
        disabled: candidate.disabled, kind: candidate.kind });
    }
  }
  visit(root, 0, null);
  result.text = parts.join('');
  return result;
}
