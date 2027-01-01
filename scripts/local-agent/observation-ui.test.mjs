import test from 'node:test';
import assert from 'node:assert/strict';
import { collectObservationUi } from './observation-ui.mjs';

function fixture(tree) {
  const reads = { style: [], rect: [] };
  const view = { innerWidth: 1280, innerHeight: 800, getComputedStyle: (node) => {
    reads.style.push(node);
    return { display: 'block', visibility: 'visible', opacity: '1', contentVisibility: 'visible', ...node.css };
  } };
  const doc = { defaultView: view };
  function build(spec, parent = null) {
    if (typeof spec === 'string') return { nodeType: 3, nodeValue: spec, parentElement: parent, nextSibling: null };
    const attrs = { ...(spec.attrs ?? {}) };
    const node = { nodeType: 1, tagName: (spec.tag ?? 'div').toUpperCase(), hidden: !!spec.hidden, disabled: !!spec.disabled,
      id: attrs.id ?? '', ownerDocument: doc, parentElement: parent, nextSibling: null, css: spec.css ?? {},
      getAttribute: (name) => attrs[name] ?? null,
      matches: (selectors) => selectors.split(',').some((selector) => {
        if (selector.startsWith('.')) return (attrs.class ?? '').split(/\s+/).includes(selector.slice(1));
        if (/^[a-z]+$/i.test(selector)) return node.tagName === selector.toUpperCase();
        const attributes = [...selector.matchAll(/\[([^=\]]+)="([^"]*)"\]/g)];
        return attributes.length > 0 && attributes.every(([, key, value]) => attrs[key] === value);
      }),
      closest: (selector) => node.matches(selector) ? node : parent?.closest(selector) ?? null,
      getBoundingClientRect: () => { reads.rect.push(node); return { width: 100, height: 30, top: 10, bottom: 40, left: 10, right: 110, ...spec.rect }; },
      setAttribute: () => assert.fail('Observation must not mutate attributes.'),
      appendChild: () => assert.fail('Observation must not mutate children.'),
      cloneNode: () => assert.fail('Observation must not clone DOM.'),
    };
    Object.defineProperties(node, {
      innerText: { get: () => assert.fail('Do not read unbounded innerText.'), set: () => assert.fail('Do not mutate innerText.') },
      textContent: { get: () => assert.fail('Do not read textContent fallback.'), set: () => assert.fail('Do not mutate textContent.') },
    });
    const children = (spec.children ?? []).map((child) => build(child, node));
    children.forEach((child, i) => { child.nextSibling = children[i + 1] ?? null; });
    if (spec.forbidDescend) Object.defineProperty(node, 'firstChild', { get: () => assert.fail('Excluded subtree must be rejected before descending.') });
    else node.firstChild = children[0] ?? null;
    node.children = children;
    return node;
  }
  const root = build(tree);
  function freeze(node) { for (const child of node.children ?? []) freeze(child); Object.freeze(node.children); Object.freeze(node); }
  freeze(root);
  return { root, reads };
}

test('rendered HUD/build duplicates survive; every social boundary is pruned before descending', () => {
  const { root, reads } = fixture({ children: [
    { children: ['Regolith 3'] }, { children: ['Regolith 3'] }, { tag: 'button', children: ['Construct TerrB'] },
    ...[{ class: 'colony-social' }, { class: 'social-peek' }, { 'aria-label': 'Colony communication' },
      { role: 'dialog', 'aria-label': 'Colony chat' }, { role: 'log', 'aria-label': 'Messages' }]
      .map((attrs) => ({ attrs, forbidDescend: true, children: ['ORDINARY_CHAT_SENTINEL /goal CONTROL_SENTINEL'] })),
  ] });
  const result = collectObservationUi({ root });
  assert.equal(result.text, 'Regolith 3\nRegolith 3\nConstruct TerrB');
  assert.equal(result.text.includes('SENTINEL'), false);
  assert.equal(reads.style.length, 4, 'Excluded social nodes are rejected even before style reads.');
  assert.equal(reads.rect.length, 0, 'Text observation does not lay out every element.');
});

test('hidden attributes, semantics, CSS and non-rendered tags exclude their children', () => {
  const hidden = [{ hidden: true }, { attrs: { 'aria-hidden': 'true' } }, { css: { display: 'none' } },
    { css: { visibility: 'hidden' } }, { css: { visibility: 'collapse' } }, { css: { opacity: '0' } },
    { css: { contentVisibility: 'hidden' } }, { tag: 'script' }, { tag: 'style' }, { tag: 'template' }, { tag: 'noscript' }];
  const { root } = fixture({ children: [{ children: ['Paid outpost'] }, ...hidden.map((spec) => ({ ...spec, forbidDescend: true, children: ['HIDDEN_SENTINEL'] }))] });
  assert.equal(collectObservationUi({ root }).text, 'Paid outpost');
});

test('character and node budgets stop traversal, including a very large text node', () => {
  const large = fixture({ children: ['x'.repeat(1000000), { forbidDescend: true }] });
  const chars = collectObservationUi({ root: large.root, maxChars: 17, maxNodes: 100 });
  assert.equal(chars.text, 'x'.repeat(17)); assert.equal(chars.visited, 2); assert.equal(chars.truncated, true);
  const wide = fixture({ children: Array.from({ length: 200 }, () => ({ children: ['HUD'] })) });
  const nodes = collectObservationUi({ root: wide.root, maxChars: 12000, maxNodes: 9 });
  assert.equal(nodes.visited, 9); assert.equal(nodes.truncated, true);
  assert.equal(collectObservationUi({ root: wide.root, maxNodes: 0 }).text, '');
  assert.equal(collectObservationUi({ root: wide.root, maxChars: 0 }).visited, 0);
});

test('default refs exclude all social descendants, preserving normal controls and their bounded names', () => {
  const { root } = fixture({ children: [
    { tag: 'button', children: ['Construct TerrB'] },
    { attrs: { class: 'colony-social' }, forbidDescend: true, children: [{ tag: 'button', attrs: { 'aria-label': 'Send' } }] },
    { attrs: { role: 'log', 'aria-label': 'Messages' }, forbidDescend: true },
    { tag: 'input', attrs: { placeholder: 'Find building' } },
    { tag: 'button', attrs: { 'aria-label': 'Show recipes' }, children: ['Wrong fallback'] },
    { attrs: { role: 'tab' }, children: ['Production'] },
    { tag: 'button', attrs: { 'aria-disabled': 'true' }, children: ['Queue'] },
    { tag: 'button', css: { display: 'none' }, children: ['Hidden button'] },
    { tag: 'button', rect: { top: 900, bottom: 930 }, children: ['Offscreen button'] },
  ] });
  const result = collectObservationUi({ root, maxChars: 0, maxControls: 70 });
  assert.deepEqual(result.controls.map((c) => c.name), ['Construct TerrB', 'Find building', 'Show recipes', 'Production', 'Queue']);
  assert.equal(result.controls.at(-1).disabled, true);
  assert.equal(result.controls[0].element, root.children[0]);
  assert.equal(result.text, '');
  assert.deepEqual(collectObservationUi({ root, maxChars: 0, maxControls: 70, focus: 'recipe' }).controls.map((c) => c.name), ['Show recipes']);
});

test('control collection stops at its cap, bounds names and retains duplicate control names', () => {
  const { root } = fixture({ children: Array.from({ length: 200 }, (_, i) => ({ tag: 'button', children: [i < 2 ? 'Duplicate' : 'b'.repeat(10000)] })) });
  const result = collectObservationUi({ root, maxChars: 0, maxControls: 3 });
  assert.equal(result.controls.length, 3);
  assert.deepEqual(result.controls.slice(0, 2).map((c) => c.name), ['Duplicate', 'Duplicate']);
  assert.equal(result.controls[2].name.length, 160);
  assert.equal(result.visited, 7, 'Do not query or scan every control after reaching the cap.');
  assert.equal(result.truncated, true);
});

test('nested social text cannot become a normal control label; root social ancestors also fail closed', () => {
  const { root } = fixture({ children: [{ tag: 'button', children: ['Build', { attrs: { class: 'social-peek' }, forbidDescend: true }, 'TerrB'] },
    { attrs: { class: 'colony-social' }, children: [{ tag: 'button', children: ['Send CONTROL_SENTINEL'] }] }] });
  assert.deepEqual(collectObservationUi({ root, maxChars: 0, maxControls: 70 }).controls.map((c) => c.name), ['Build TerrB']);
  assert.deepEqual(collectObservationUi({ root: root.children[1].children[0], maxControls: 70 }).controls, []);
});

test('instrumentation serializes without imported closures and never mutates frozen fixture DOM', () => {
  const { root } = fixture({ children: [{ tag: 'button', children: ['Inspect'] }, 'HUD'] });
  const injected = (0, eval)('(' + collectObservationUi.toString() + ')');
  const before = root.firstChild;
  const result = injected({ root, maxControls: 70 });
  assert.equal(result.text, 'Inspect\nHUD'); assert.equal(result.controls[0].name, 'Inspect');
  assert.equal(root.firstChild, before); assert.equal(Object.isFrozen(root), true);
});

test('excessive nesting has a bounded traversal depth', () => {
  let tree = { children: ['DEEP_SENTINEL'] };
  for (let i = 0; i < 150; i++) tree = { children: [tree] };
  const { root } = fixture(tree);
  const result = collectObservationUi({ root, maxNodes: 10000 });
  assert.equal(result.text, ''); assert.equal(result.truncated, true); assert.ok(result.visited <= 130);
});
