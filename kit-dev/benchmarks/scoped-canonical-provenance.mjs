// Public #369 canonical-provenance probe. No production source is instrumented.
// Usage: node scoped-canonical-provenance.mjs KIT_ROOT [--check] [--result FRESH_FILE]
// The first call may honor custom traversal. Once ordinary traversal returns,
// its uncertified raw containers must not decide later canonical results.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [kitArgument, ...extra] = process.argv.slice(2);
let check = false, resultFile;
for (let index = 0; index < extra.length; index += 1) {
  if (extra[index] === '--check') check = true;
  else if (extra[index] === '--result' && extra[index + 1]) resultFile = path.resolve(extra[++index]);
  else throw new Error(`Unknown or incomplete argument: ${extra[index]}`);
}
if (!kitArgument) throw new Error('Usage: node scoped-canonical-provenance.mjs KIT_ROOT [--check] [--result FRESH_FILE]');
if (resultFile) assert.equal(fs.existsSync(resultFile), false, 'use a fresh result path');
const kit = fs.realpathSync(kitArgument);
const load = (name) => import(pathToFileURL(path.join(kit, 'scripts/lib', `${name}.mjs`)));
const { parseReconciliationReferenceView, sharedReconciliationReferenceView,
  isSharedReconciliationReferenceView } = await load('reconciliation-markdown-ast');
const { scopedAuthoredView, sharedScopedAuthoredSections, rememberScopedSelection,
  scopedSelectionUnknownAuthored, withScopedDocumentSyntax,
  withCanonicalScopedDocumentSyntax } = await load('scoped-work-authored');
const { scopedUnknownHomes } = await load('scoped-work-uncertainty');

const table = '| ID | Question |\n| --- | --- |\n| U-LATER | Later question? |\n';
function fixture(label) {
  const body = `## Unknowns\n\n${table}\n<!-- canonical provenance ${label} -->\n`;
  const publicRaw = parseReconciliationReferenceView(body), row = publicRaw.sections[1].tableNodes[0].children[1];
  const selection = rememberScopedSelection({ type: 'row', section: 'unknowns', key: 'U-LATER',
    headers: ['ID', 'Question'], cells: ['U-LATER', 'Later question?'] }, body, [row]);
  return { body, publicRaw, selection };
}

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
  try { return { value: run(state), ...state }; }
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

function publicScope(f) {
  let firstRaw;
  const during = withRestoringSpecies((state) => withScopedDocumentSyntax(f.body, (raw) => {
    firstRaw = raw;
    return { sameNativeTree: raw.tree === f.publicRaw.tree,
      certifiedRaw: isSharedReconciliationReferenceView(f.body, raw), rawTables: raw.sections[1].tables.length,
      ownForEach: Object.hasOwn(raw.sections[1].tableNodes, 'forEach'), restoredBeforeCallback: state.restored };
  }));
  const after = observe(f), raw = sharedReconciliationReferenceView(f.body);
  const homes = sharedScopedAuthoredSections(f.body, 'unknowns', raw);
  return { during, after, repeated: observe(f), rawReplaced: raw !== firstRaw,
    stableRaw: sharedReconciliationReferenceView(f.body) === raw,
    stableAuthored: sharedScopedAuthoredSections(f.body, 'unknowns') === homes };
}

const control = fixture('ordinary control');
withScopedDocumentSyntax(control.body, () => {});
const cases = { control: observe(control), coldPublicScope: publicScope(fixture('public scope')) };

{
  const f = fixture('public prewarm'), view = scopedAuthoredView(f.body, f.publicRaw);
  const home = view.byName.get('unknowns')[0];
  home.title = 'Caller title'; home.tables[0].rows[0].Question = 'Caller question';
  cases.publicPrewarm = { ...publicScope(f), publicPreserved: {
    bodyOnly: scopedAuthoredView(f.body) === view, explicit: scopedAuthoredView(f.body, f.publicRaw) === view,
    title: home.title, question: home.tables[0].rows[0].Question,
  } };
}

{
  const f = fixture('canonical prewarm'), raw = sharedReconciliationReferenceView(f.body);
  const homes = sharedScopedAuthoredSections(f.body, 'unknowns', raw);
  const during = withRestoringSpecies(() => withScopedDocumentSyntax(f.body, (current) => ({
    sameRaw: current === raw, sameAuthored: sharedScopedAuthoredSections(f.body, 'unknowns', current) === homes,
    selected: scopedSelectionUnknownAuthored(f.body, f.selection, current),
  })));
  cases.canonicalPrewarm = { during, after: observe(f),
    stableAuthored: sharedScopedAuthoredSections(f.body, 'unknowns') === homes };
}

cases.adjacent = [];
for (const [label, build] of [
  ['canonical scope', (body) => withCanonicalScopedDocumentSyntax(body, () => {})],
  ['default canonical homes', (body) => sharedScopedAuthoredSections(body, 'unknowns')],
  ['default public view', (body) => scopedAuthoredView(body)],
]) {
  const f = fixture(label);
  const during = withRestoringSpecies(() => { build(f.body); return true; });
  cases.adjacent.push({ label, during, after: observe(f),
    ordinaryPublicTables: scopedAuthoredView(f.body).byName.get('unknowns')[0].tables.length });
}

{
  const f = fixture('retained explicit raw'), raw = withRestoringSpecies(() => sharedReconciliationReferenceView(f.body)).value;
  const explicit = () => ({ certified: isSharedReconciliationReferenceView(f.body, raw),
    authoredTables: sharedScopedAuthoredSections(f.body, 'unknowns', raw)[0].tables.length,
    selected: scopedSelectionUnknownAuthored(f.body, f.selection, raw) });
  cases.explicitRaw = { first: explicit(), after: observe(f), repeated: explicit(), canonicalAgain: observe(f) };
}

const report = { node: process.version, cases,
  semanticSha256: createHash('sha256').update(JSON.stringify(cases)).digest('hex') };
if (resultFile) fs.writeFileSync(resultFile, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
console.log(JSON.stringify(report));

if (check) {
  const expected = { sameNativeTree: true, certifiedRaw: true, rawTables: 1, authoredTables: [1],
    selected: true, selectedShared: true,
    homes: [{ authored: true, tables: 1 }], defaultHomes: [{ authored: true, tables: 1 }] };
  assert.deepEqual(cases.control, expected);
  for (const entry of [cases.coldPublicScope, cases.publicPrewarm]) {
    assert.equal(entry.during.restored, true);
    assert.ok(entry.during.skippedTables > 0);
    assert.deepEqual(entry.during.value, { sameNativeTree: true, certifiedRaw: false, rawTables: 1,
      ownForEach: true, restoredBeforeCallback: true });
    assert.deepEqual(entry.after, cases.control); assert.deepEqual(entry.repeated, cases.control);
    assert.equal(entry.rawReplaced, true); assert.equal(entry.stableRaw, true); assert.equal(entry.stableAuthored, true);
  }
  assert.deepEqual(cases.publicPrewarm.publicPreserved, {
    bodyOnly: true, explicit: true, title: 'Caller title', question: 'Caller question',
  });
  assert.deepEqual(cases.canonicalPrewarm.during, {
    value: { sameRaw: true, sameAuthored: true, selected: true }, skippedTables: 0, restored: false,
  });
  assert.deepEqual(cases.canonicalPrewarm.after, cases.control);
  assert.equal(cases.canonicalPrewarm.stableAuthored, true);
  for (const entry of cases.adjacent) {
    assert.equal(entry.during.restored, true); assert.ok(entry.during.skippedTables > 0);
    assert.deepEqual(entry.after, cases.control); assert.equal(entry.ordinaryPublicTables, 1);
  }
  const explicit = { certified: false, authoredTables: 0, selected: false };
  assert.deepEqual(cases.explicitRaw.first, explicit); assert.deepEqual(cases.explicitRaw.repeated, explicit);
  assert.deepEqual(cases.explicitRaw.after, cases.control); assert.deepEqual(cases.explicitRaw.canonicalAgain, cases.control);
}
