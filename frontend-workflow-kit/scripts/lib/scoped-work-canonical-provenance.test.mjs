import test from 'node:test';
import assert from 'node:assert/strict';
import { parseReconciliationReferenceView, sharedReconciliationReferenceView,
  isSharedReconciliationReferenceView } from './reconciliation-markdown-ast.mjs';
import { scopedAuthoredView, sharedScopedAuthoredSections, rememberScopedSelection,
  scopedSelectionUnknownAuthored, withScopedDocumentSyntax,
  withCanonicalScopedDocumentSyntax } from './scoped-work-authored.mjs';
import { scopedUnknownHomes } from './scoped-work-uncertainty.mjs';

const table = '| ID | Question |\n| --- | --- |\n| U-LATER | Later question? |\n';
function fixture(label) {
  const body = `## Unknowns\n\n${table}\n<!-- canonical provenance ${label} -->\n`;
  // Warm only the native AST. The shared raw and authored caches stay cold.
  const publicRaw = parseReconciliationReferenceView(body);
  const row = publicRaw.sections[1].tableNodes[0].children[1];
  const selection = rememberScopedSelection({ type: 'row', section: 'unknowns', key: 'U-LATER',
    headers: ['ID', 'Question'], cells: ['U-LATER', 'Later question?'] }, body, [row]);
  return { body, publicRaw, selection };
}

// Each produced array owns its forEach. Restoring the global species does not
// remove that behavior from already produced, frozen raw table-node arrays.
function withRestoringSpecies(run) {
  const saved = Object.getOwnPropertyDescriptor(Array, Symbol.species), nativeForEach = Array.prototype.forEach;
  const state = { skippedTables: 0, restored: false };
  const restore = () => Object.defineProperty(Array, Symbol.species, saved);
  class Produced extends Array {
    constructor(...args) {
      super(...args);
      Object.defineProperty(this, 'forEach', { configurable: true, value(callback, thisArg) {
        if (this[0]?.type === 'table') {
          state.skippedTables += this.length;
          restore(); state.restored = true;
          return;
        }
        return Reflect.apply(nativeForEach, this, [callback, thisArg]);
      } });
    }
  }
  Object.defineProperty(Array, Symbol.species, { configurable: true, get: () => Produced });
  try { return run(state); }
  finally { restore(); }
}

function observe({ body, publicRaw, selection }) {
  const raw = sharedReconciliationReferenceView(body), homes = sharedScopedAuthoredSections(body, 'unknowns', raw);
  return {
    sameNativeTree: raw.tree === publicRaw.tree,
    certifiedRaw: isSharedReconciliationReferenceView(body, raw),
    rawTables: raw.sections[1].tables.length,
    authoredTables: homes.map((home) => home.tables.length),
    selected: scopedSelectionUnknownAuthored(body, selection),
    selectedShared: scopedSelectionUnknownAuthored(body, selection, raw),
    homes: scopedUnknownHomes(body, raw).map(({ authored, location }) => ({ authored, tables: location.tables.length })),
    defaultHomes: scopedUnknownHomes(body).map(({ authored, location }) => ({ authored, tables: location.tables.length })),
  };
}

const expected = { sameNativeTree: true, certifiedRaw: true, rawTables: 1, authoredTables: [1],
  selected: true, selectedShared: true,
  homes: [{ authored: true, tables: 1 }], defaultHomes: [{ authored: true, tables: 1 }] };

function contaminatedPublicScope(f) {
  let firstRaw, callbackSawRestore;
  withRestoringSpecies((state) => withScopedDocumentSyntax(f.body, (raw) => {
    firstRaw = raw;
    callbackSawRestore = state.restored;
  }));
  assert.equal(callbackSawRestore, true, 'restore during the public authored build, before the scope callback');
  assert.equal(firstRaw.tree, f.publicRaw.tree, 'the native AST was ordinary and already warm');
  assert.equal(Object.hasOwn(firstRaw.sections[1].tableNodes, 'forEach'), true);
  assert.equal(isSharedReconciliationReferenceView(f.body, firstRaw), false,
    'restored globals cannot certify an earlier raw build');
  return firstRaw;
}

test('#369 a public scope cannot publish an uncertified raw view after species restores during construction', () => {
  const control = fixture('ordinary control');
  withScopedDocumentSyntax(control.body, () => {});
  assert.deepEqual(observe(control), expected);
  const f = fixture('public scope'), firstRaw = contaminatedPublicScope(f);
  assert.deepEqual(observe(f), observe(control));
  const raw = sharedReconciliationReferenceView(f.body), homes = sharedScopedAuthoredSections(f.body, 'unknowns', raw);
  assert.notEqual(raw, firstRaw, 'the first raw interpretation never entered the canonical cache');
  assert.equal(sharedReconciliationReferenceView(f.body), raw);
  assert.equal(sharedScopedAuthoredSections(f.body, 'unknowns'), homes);
  assert.deepEqual(observe(f), expected, 'later stable hits keep the corrected canonical facts');
});

test('#369 a self-restoring raw build preserves a stable edited public authored prewarm', () => {
  const f = fixture('public prewarm'), view = scopedAuthoredView(f.body, f.publicRaw);
  const home = view.byName.get('unknowns')[0];
  home.title = 'Caller title'; home.tables[0].rows[0].Question = 'Caller question';
  contaminatedPublicScope(f);
  assert.deepEqual(observe(f), expected);
  assert.equal(scopedAuthoredView(f.body), view);
  assert.equal(scopedAuthoredView(f.body, f.publicRaw), view);
  assert.equal(home.title, 'Caller title');
  assert.equal(home.tables[0].rows[0].Question, 'Caller question');
});

test('#369 a canonical prewarm remains a stable hit while species is custom', () => {
  const f = fixture('canonical prewarm'), raw = sharedReconciliationReferenceView(f.body);
  const homes = sharedScopedAuthoredSections(f.body, 'unknowns', raw);
  withRestoringSpecies((state) => withScopedDocumentSyntax(f.body, (current) => {
    assert.equal(current, raw);
    assert.equal(sharedScopedAuthoredSections(f.body, 'unknowns', current), homes);
    assert.equal(scopedSelectionUnknownAuthored(f.body, f.selection, current), true);
    assert.equal(state.skippedTables, 0, 'stable raw hits never expose produced table-node arrays');
  }));
  assert.equal(sharedScopedAuthoredSections(f.body, 'unknowns'), homes);
  assert.deepEqual(observe(f), expected);
});

for (const [label, build] of [
  ['canonical scope', (body) => withCanonicalScopedDocumentSyntax(body, () => {})],
  ['default canonical homes', (body) => sharedScopedAuthoredSections(body, 'unknowns')],
  ['default public view', (body) => scopedAuthoredView(body)],
]) test(`#369 ${label} cannot publish its own first self-restoring build`, () => {
  const f = fixture(label);
  withRestoringSpecies((state) => {
    build(f.body);
    assert.equal(state.restored, true);
    assert.ok(state.skippedTables > 0);
  });
  assert.deepEqual(observe(f), expected);
  assert.equal(scopedAuthoredView(f.body).byName.get('unknowns')[0].tables.length, 1);
});

test('#369 explicit uncertified raw keeps its custom interpretation without replacing canonical facts', () => {
  const f = fixture('retained explicit raw');
  const raw = withRestoringSpecies(() => sharedReconciliationReferenceView(f.body));
  assert.equal(isSharedReconciliationReferenceView(f.body, raw), false);
  assert.equal(sharedScopedAuthoredSections(f.body, 'unknowns', raw)[0].tables.length, 0);
  assert.equal(scopedSelectionUnknownAuthored(f.body, f.selection, raw), false);
  assert.deepEqual(observe(f), expected);
  assert.equal(sharedScopedAuthoredSections(f.body, 'unknowns', raw)[0].tables.length, 0);
  assert.deepEqual(observe(f), expected);
});
