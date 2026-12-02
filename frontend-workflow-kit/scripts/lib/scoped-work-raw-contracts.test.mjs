import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseReconciliationReferenceView, sharedReconciliationReferenceView } from './reconciliation-markdown-ast.mjs';
import { scopedAuthoredView, scopedAuthoredSections, sharedScopedAuthoredSections,
  rememberScopedSelection, scopedSelectionUnknownAuthored, withScopedDocumentSyntax } from './scoped-work-authored.mjs';
import { scopedUnknownHomes } from './scoped-work-uncertainty.mjs';
import { scopedGraphSelectionRefs, scopedGraphSelectionSpans, createScopedGraphApiRowContextResolver } from './scoped-work-graph.mjs';
import { createScopedReferenceResolver, createCanonicalScopedReferenceResolver } from './scoped-work-refs.mjs';
import { createScopedSourceResolver } from './scoped-work-sources.mjs';
import { loadInputArtifact } from './input-artifact.mjs';
import { buildReconciliationTargetIndex } from './reconciliation-target-index.mjs';

const ID = 'RAW-CONTRACT-SCREEN', UNKNOWN = `unknown:U-LATER@${ID}`;
const unknownTable = '| ID | Question | Status |\n|---|---|---|\n| U-LATER | Later API? | open |\n';
const apiTable = '| ID | Method | Path | Confidence | Gate | Tracking | Slice Paths |\n' +
  '|---|---|---|---|---|---|---|\n| chosen | GET | /later | candidate | deferred | unknown:U-LATER | src/api/** |\n';
const generated = '<!-- GENERATED:START summary -->\n\n## Generated Summary\n\nGenerated text.\n\n' +
  '<!-- GENERATED:END summary -->\n\n';

function fixture(t, body, section = 'api-candidates') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'scoped-raw-contracts-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, 'screen.md');
  const fm = { artifact_id: ID, artifact_type: 'screen-spec', screen_id: 'RAW-368', domain: 'raw', status: 'draft' };
  fs.writeFileSync(file, `---\n${JSON.stringify(fm)}\n---\n${body}`);
  const refs = createScopedReferenceResolver({ projectRoot: root,
    targetIndex: buildReconciliationTargetIndex({ docs: [{ file, fm }] }), inputArtifacts: [] });
  return { fm, selection: refs.contract(`artifact:${ID}#${section}/chosen`).selection };
}

for (const family of ['unknown', 'api']) for (const side of ['owner', 'continuation']) {
  for (const copied of [false, true]) {
    test(`#368 ${family} ${side} ${copied ? 'copied' : 'native'} nodes cannot borrow a moved declaration from another entry`, (t) => {
      const title = family === 'unknown' ? 'Unknowns' : 'API Candidates';
      const content = family === 'unknown' ? unknownTable : apiTable;
      const body = `## ${title}\n\nIntro.\n\n${side === 'owner' ? content + '\n' : ''}${generated}` +
        `${side === 'continuation' ? content + '\n' : ''}` +
        (family === 'api' ? `## Unknowns\n\n${unknownTable}` : '## Notes\n\nEnd.\n') +
        `\n<!-- ${family} ${side} ${copied} -->\n`;
      const f = family === 'api' ? fixture(t, body, side === 'owner' ? 'api-candidates' : 'generated-summary') : null;
      const raw = parseReconciliationReferenceView(body), canonical = sharedReconciliationReferenceView(body);
      const name = family === 'unknown' ? 'unknowns' : 'api candidates';
      const owner = raw.sections.find((entry) => entry.slug === (family === 'unknown' ? 'unknowns' : 'api-candidates'));
      const continuation = raw.sections.find((entry) => entry.slug === 'generated-summary');
      const current = side === 'owner' ? owner : continuation, other = side === 'owner' ? continuation : owner;
      const declared = current.tableNodes[0], dto = current.tables[0];
      const selected = rememberScopedSelection({ type: 'row' }, body, [declared.children[1]]);
      const canonicalHomes = sharedScopedAuthoredSections(body, name, canonical);
      if (copied) current.nodes = structuredClone(current.nodes);
      const initial = scopedAuthoredSections(body, name, raw);
      assert.deepEqual(initial[0].tableNodes, [declared], 'same-entry copies and ordinary GENERATED continuation remain authored');
      assert.equal(initial[0].tables[0], dto);
      if (family === 'api') assert.deepEqual(scopedGraphSelectionRefs(body, f.fm, f.selection, raw), [UNKNOWN]);
      else assert.equal(scopedSelectionUnknownAuthored(body, selected, raw), true);

      other.tableNodes.push(...current.tableNodes); other.tables.push(...current.tables);
      current.tableNodes = []; current.tables = [];
      assert.deepEqual(scopedAuthoredSections(body, name, raw)[0].tables, [],
        'a shared authored owner does not merge declarations from different current raw entries');
      if (family === 'api') {
        assert.throws(() => scopedGraphSelectionRefs(body, f.fm, f.selection, raw),
          /unsupported or malformed typed reference: unknown:U-LATER/);
        assert.deepEqual(scopedGraphSelectionRefs(body, f.fm, f.selection, canonical), [UNKNOWN]);
      } else {
        assert.equal(scopedSelectionUnknownAuthored(body, selected, raw), false);
        assert.ok(scopedUnknownHomes(body, raw).every((home) => !home.authored));
        assert.equal(scopedSelectionUnknownAuthored(body, selected, canonical), true);
      }
      assert.equal(sharedScopedAuthoredSections(body, name, canonical), canonicalHomes);
      assert.equal(canonicalHomes[0].tables.length, 1);
    });
  }
}

const emptyBody = '## Unknowns\n\n## **Unknowns**\n\n## Notes\n\nText.\n';
for (const missing of ['omitted', 'undefined', 'null']) {
  test(`#368 detached empty formatted source with ${missing} text cannot invent a literal home`, () => {
    const body = `${emptyBody}\n<!-- missing ${missing} -->\n`;
    const raw = parseReconciliationReferenceView(body), canonical = sharedReconciliationReferenceView(body);
    const before = sharedScopedAuthoredSections(body, 'unknowns', canonical);
    const copy = structuredClone(raw.sections[2]); copy.nodes = [];
    if (missing === 'omitted') delete copy.text;
    else copy.text = missing === 'undefined' ? undefined : null;
    raw.sections[2] = copy;
    assert.throws(() => scopedAuthoredSections(body, 'unknowns', raw), /SW-REF-SNAPSHOT:.*unambiguous/);
    assert.equal(sharedScopedAuthoredSections(body, 'unknowns', canonical), before);
    assert.deepEqual(before.map(({ name }) => name), ['unknowns', '**unknowns**']);
  });
}

test('#368 exact raw text and original provenance keep empty formatted homes distinct', () => {
  const body = `${emptyBody}\n<!-- retained empty evidence -->\n`;
  const original = parseReconciliationReferenceView(body);
  const expected = scopedAuthoredSections(body, 'unknowns', original).map(({ name, start }) => ({ name, start }));
  const copied = parseReconciliationReferenceView(body);
  copied.sections[2] = structuredClone(copied.sections[2]); copied.sections[2].nodes = [];
  assert.deepEqual(scopedAuthoredSections(body, 'unknowns', copied).map(({ name, start }) => ({ name, start })), expected);
  original.sections[2].nodes = []; delete original.sections[2].text;
  assert.deepEqual(scopedAuthoredSections(body, 'unknowns', original).map(({ name, start }) => ({ name, start })), expected,
    'an original parser section can prove its source without a text field');
});

test('#368 a new empty label still permits absent or empty text without borrowing a physical source', () => {
  for (const text of [undefined, '']) {
    const body = `${emptyBody}\n<!-- new empty ${text === '' ? 'text' : 'absent'} -->\n`;
    const raw = parseReconciliationReferenceView(body);
    const added = { title: 'Extra', slug: 'extra', nodes: [], tableNodes: [], tables: [] };
    if (text !== undefined) added.text = text;
    raw.sections.push(added);
    const [home] = scopedAuthoredSections(body, 'extra', raw);
    assert.deepEqual({ name: home.name, start: home.start, nodes: home.nodes, tables: home.tables },
      { name: 'extra', start: body.length, nodes: [], tables: [] });
    assert.deepEqual(scopedAuthoredSections(body, 'unknowns', raw).map(({ name }) => name), ['unknowns', '**unknowns**']);
  }
});

for (const copied of [false, true]) {
  test(`#368 conflicting DTO declarations for one ${copied ? 'copied selector' : 'native selector'} table fail explicitly`, () => {
    const body = `## Unknowns\n\n${unknownTable}\n<!-- duplicate DTO ${copied} -->\n`;
    const raw = parseReconciliationReferenceView(body), home = raw.sections[1];
    const canonical = sharedReconciliationReferenceView(body), before = sharedScopedAuthoredSections(body, 'unknowns', canonical);
    const conflicting = structuredClone(home.tables[0]); conflicting.headers[1] = 'Different question header';
    home.tableNodes.push(home.tableNodes[0]); home.tables.push(conflicting);
    if (copied) home.nodes = structuredClone(home.nodes);
    assert.throws(() => scopedUnknownHomes(body, raw), /SW-REF-SNAPSHOT:.*(?:ambiguous|duplicate|conflict)/i,
      'the last declaration cannot silently decide whether this Unknown is authored');
    assert.equal(sharedScopedAuthoredSections(body, 'unknowns', canonical), before);
    assert.equal(scopedUnknownHomes(body, canonical)[0].authored, true);
  });
}

test('#368 repeated identical table declarations deduplicate without replacing caller DTO identity', () => {
  const body = `## Unknowns\n\n${unknownTable}\n<!-- harmless duplicate declaration -->\n`;
  const raw = parseReconciliationReferenceView(body), home = raw.sections[1], node = home.tableNodes[0], dto = home.tables[0];
  home.tableNodes.push(node); home.tables.push(dto); home.nodes = structuredClone(home.nodes);
  const current = scopedAuthoredSections(body, 'unknowns', raw)[0];
  assert.deepEqual(current.tableNodes, [node]); assert.deepEqual(current.tables, [dto]);
  assert.equal(current.tables[0], dto);
  assert.deepEqual(scopedUnknownHomes(body, raw).map(({ authored, location }) => [authored, location.tables.length]), [[true, 1]]);
});

for (const hidden of ['rows', 'all']) {
  test(`#368 global species hiding ${hidden} cannot cache its traversal or replace a stable public prewarm`, (t) => {
    const body = `## API Candidates\n\n${apiTable}\n## Unknowns\n\n${unknownTable}\n<!-- species ${hidden} -->\n`;
    const f = fixture(t, body), raw = parseReconciliationReferenceView(body);
    const canonical = sharedReconciliationReferenceView(body);
    const canonicalHomes = sharedScopedAuthoredSections(body, 'api candidates', canonical);
    sharedScopedAuthoredSections(body, 'unknowns', canonical);
    const stable = scopedAuthoredView(body, parseReconciliationReferenceView(body));
    stable.byName.get('unknowns')[0].title = 'Edited stable public home';
    const row = raw.sections[1].tableNodes[0].children[1];
    const species = Object.getOwnPropertyDescriptor(Array, Symbol.species);
    let reads = 0, first, afterFirst, readsAfterBuild, readsAfterLookup;
    class Produced extends Array {
      [Symbol.iterator]() {
        return hidden === 'all' || this[0]?.type === 'tableRow'
          ? [][Symbol.iterator]() : super[Symbol.iterator]();
      }
    }
    Object.defineProperty(Array, Symbol.species, { configurable: true, get() { reads += 1; return Produced; } });
    try {
      first = scopedAuthoredView(body, raw);
      readsAfterBuild = reads;
      afterFirst = scopedAuthoredView(body);
      readsAfterLookup = reads;
    } finally { Object.defineProperty(Array, Symbol.species, species); }
    assert.ok(readsAfterBuild > 0, 'the actual build consumes custom species rather than replacing its semantics');
    assert.equal(readsAfterLookup, readsAfterBuild, 'a body-only cached lookup does not consume custom species');
    if (hidden === 'rows') assert.equal(first.tableSections.has(row), false);
    else assert.equal(first.byName.size, 0);
    assert.equal(afterFirst, stable, 'an unstable build cannot replace the earlier public prewarm');
    assert.equal(stable.byName.get('unknowns')[0].title, 'Edited stable public home');
    const current = scopedAuthoredView(body, raw);
    assert.notEqual(current, first);
    assert.equal(current.tableSections.has(row), true);
    assert.deepEqual(scopedGraphSelectionRefs(body, f.fm, f.selection, raw), [UNKNOWN]);
    assert.deepEqual(scopedUnknownHomes(body, raw).map(({ authored, location }) => [authored, location.tables.length]), [[true, 1]]);
    current.byName.get('unknowns')[0].title = 'Edited after restoring species';
    assert.equal(scopedAuthoredView(body, raw), current, 'ordinary traversal admits a stable view again');
    assert.equal(current.byName.get('unknowns')[0].title, 'Edited after restoring species');
    assert.equal(sharedScopedAuthoredSections(body, 'api candidates', canonical), canonicalHomes);
    assert.deepEqual(scopedGraphSelectionRefs(body, f.fm, f.selection, canonical), [UNKNOWN]);
  });
}

function withEmptySpecies(run, empty = () => true) {
  const saved = Object.getOwnPropertyDescriptor(Array, Symbol.species);
  class Produced extends Array { [Symbol.iterator]() { return empty(this) ? [][Symbol.iterator]() : super[Symbol.iterator](); } }
  Object.defineProperty(Array, Symbol.species, { configurable: true, get() { return Produced; } });
  const restore = () => Object.defineProperty(Array, Symbol.species, saved);
  try { return run(restore); }
  finally { restore(); }
}

test('#368 an unstable cold shared build publishes neither canonical homes nor native Unknown row facts', () => {
  const body = `## Unknowns\n\n${unknownTable}\n<!-- cold shared species -->\n`;
  const raw = sharedReconciliationReferenceView(body), row = raw.sections[1].tableNodes[0].children[1];
  const selection = rememberScopedSelection({ type: 'row' }, body, [row]);
  const first = withEmptySpecies(() => sharedScopedAuthoredSections(body, 'unknowns', raw));
  assert.deepEqual(first, [], 'the first actual custom traversal is preserved');
  const current = sharedScopedAuthoredSections(body, 'unknowns', raw);
  assert.equal(current.length, 1); assert.equal(current[0].tables.length, 1);
  assert.equal(sharedScopedAuthoredSections(body, 'unknowns', raw), current);
  assert.equal(scopedSelectionUnknownAuthored(body, selection, raw), true,
    'a cold unstable builder cannot leave a false native row fact after a normal canonical build');
  assert.deepEqual(scopedUnknownHomes(body).map(({ authored }) => authored), [true]);
});

test('#368 an unstable cold body-only build is replaced after ordinary species returns', () => {
  const body = `## Unknowns\n\n${unknownTable}\n<!-- cold public species -->\n`;
  sharedReconciliationReferenceView(body);
  const first = withEmptySpecies(() => scopedAuthoredView(body));
  assert.equal(first.byName.size, 0, 'the first actual custom traversal is preserved');
  const current = scopedAuthoredView(body);
  assert.notEqual(current, first);
  assert.equal(current.byName.get('unknowns')[0].tables.length, 1);
  current.byName.get('unknowns')[0].title = 'Edited stable cold public home';
  assert.equal(scopedAuthoredView(body), current);
  assert.equal(current.byName.get('unknowns')[0].title, 'Edited stable cold public home');
  assert.deepEqual(scopedUnknownHomes(body).map(({ authored }) => authored), [true]);
});

test('#368 a selected Unknown from an unstable first canonical build cannot retain its false sidecar', () => {
  const body = `## Unknowns\n\n${unknownTable}\n<!-- cold selected species -->\n`;
  const raw = sharedReconciliationReferenceView(body), row = raw.sections[1].tableNodes[0].children[1];
  const selection = rememberScopedSelection({ type: 'row' }, body, [row]);
  const first = withEmptySpecies(() => scopedSelectionUnknownAuthored(body, selection, raw));
  assert.equal(first, false, 'the unstable lookup still reflects its actual custom traversal');
  assert.equal(scopedSelectionUnknownAuthored(body, selection, raw), true,
    'restoring ordinary traversal must recompute before storing the selected-row answer');
  assert.equal(scopedSelectionUnknownAuthored(body, selection), true);
  assert.equal(sharedScopedAuthoredSections(body, 'unknowns', raw)[0].tables.length, 1);
});

test('#368 an active scope does not pin an unstable view after species is restored inside its callback', () => {
  const body = `## Unknowns\n\n${unknownTable}\n<!-- active cold species -->\n`;
  sharedReconciliationReferenceView(body);
  let first, bodyOnly, explicit, homes;
  withEmptySpecies((restore) => withScopedDocumentSyntax(body, (raw) => {
    first = scopedAuthoredView(body);
    restore();
    bodyOnly = scopedAuthoredView(body);
    explicit = scopedAuthoredView(body, raw);
    homes = scopedUnknownHomes(body, raw);
  }));
  assert.equal(first.byName.size, 0);
  assert.notEqual(bodyOnly, first, 'the active slot must not make an ineligible build permanent');
  assert.equal(explicit, bodyOnly);
  assert.equal(bodyOnly.byName.get('unknowns')[0].tables.length, 1);
  assert.deepEqual(homes.map(({ authored }) => authored), [true]);
  assert.equal(scopedAuthoredView(body), bodyOnly);
});

for (const hidden of ['rows', 'all']) {
  test(`#368 a failed cold Tracking read under ${hidden} species cannot publish a stale canonical index`, () => {
    const body = `## API Candidates\n\n${apiTable}\n## Unknowns\n\n${unknownTable}\n<!-- cold Tracking species ${hidden} -->\n`;
    const raw = sharedReconciliationReferenceView(body), row = raw.sections[1].tableNodes[0].children[1];
    const selection = rememberScopedSelection({ type: 'row' }, body, [row]);
    const fm = { artifact_id: ID, artifact_type: 'screen-spec' };
    const saved = Object.getOwnPropertyDescriptor(Array, Symbol.species);
    class Produced extends Array {
      [Symbol.iterator]() {
        return hidden === 'all' || this[0]?.type === 'tableRow'
          ? [][Symbol.iterator]() : super[Symbol.iterator]();
      }
    }
    let firstError;
    Object.defineProperty(Array, Symbol.species, { configurable: true, get() { return Produced; } });
    try { scopedGraphSelectionRefs(body, fm, selection, raw); }
    catch (error) { firstError = error; }
    finally { Object.defineProperty(Array, Symbol.species, saved); }
    assert.ok(firstError instanceof Error, 'the first custom traversal cannot provide a valid local Tracking interpretation');
    for (let attempt = 0; attempt < 2; attempt += 1) {
      assert.deepEqual(scopedGraphSelectionRefs(body, fm, selection, raw), [UNKNOWN],
        'the same shared raw must rebuild a correct Tracking index after ordinary traversal returns');
    }
    assert.deepEqual(scopedGraphSelectionRefs(body, fm, selection, parseReconciliationReferenceView(body)), [UNKNOWN]);
    const homes = sharedScopedAuthoredSections(body, 'api candidates', raw);
    assert.equal(homes.length, 1); assert.equal(homes[0].tables.length, 1);
    assert.equal(sharedScopedAuthoredSections(body, 'api candidates', raw), homes);
  });
}

test('#368 fully cold parser and shared raw builds cannot retain an unstable syntax tree', () => {
  for (const mode of ['parser', 'shared raw']) {
    const body = `## Unknowns\n\n${unknownTable}\n<!-- fully cold ${mode} -->\n`;
    const read = () => mode === 'parser' ? parseReconciliationReferenceView(body) : sharedReconciliationReferenceView(body);
    const first = withEmptySpecies(read);
    assert.equal(first.tree.children.length, 0, 'no clean parser or raw prewarm precedes the custom traversal');
    const current = read(), again = read();
    assert.notEqual(current.tree, first.tree);
    assert.equal(current.tree.children.some((node) => node.type === 'table'), true);
    assert.equal(current.tree.position.end.offset, body.length);
    assert.equal(again.tree, current.tree, 'the later ordinary tree remains reusable');
    if (mode === 'shared raw') assert.equal(again, current);
    assert.deepEqual(scopedUnknownHomes(body).map(({ authored }) => authored), [true]);
  }
});

test('#368 fully cold public consumers recover after custom species without a syntax prewarm', () => {
  for (const mode of ['shared authored', 'body only', 'unknown homes']) {
    const body = `## Unknowns\n\n${unknownTable}\n<!-- fully cold consumer ${mode} -->\n`;
    const read = () => mode === 'shared authored' ? sharedScopedAuthoredSections(body, 'unknowns').length
      : mode === 'body only' ? scopedAuthoredView(body).byName.size : scopedUnknownHomes(body).length;
    assert.equal(withEmptySpecies(read), 0);
    assert.equal(read(), 1, 'the next call reparses the original source under ordinary traversal');
    assert.equal(read(), 1);
    assert.deepEqual(scopedUnknownHomes(body).map(({ authored, location }) => [authored, location.tables.length]), [[true, 1]]);
  }
});

test('#368 a fully cold active syntax scope drops its unstable tree after species returns', () => {
  const body = `## Unknowns\n\n${unknownTable}\n<!-- fully cold active syntax -->\n`;
  let first, current, firstTree, currentTree, classified;
  withEmptySpecies((restore) => withScopedDocumentSyntax(body, (raw) => {
    firstTree = raw.tree; first = scopedAuthoredView(body);
    restore();
    current = scopedAuthoredView(body);
    currentTree = sharedReconciliationReferenceView(body).tree;
    classified = scopedUnknownHomes(body).map(({ authored }) => authored);
  }));
  assert.equal(firstTree.children.length, 0); assert.equal(first.byName.size, 0);
  assert.notEqual(currentTree, firstTree); assert.notEqual(current, first);
  assert.equal(currentTree.children.some((node) => node.type === 'table'), true);
  assert.equal(current.byName.get('unknowns')[0].tables.length, 1);
  assert.deepEqual(classified, [true]);
  assert.equal(sharedReconciliationReferenceView(body).tree, currentTree);
  assert.equal(scopedAuthoredView(body), current);
});

test('#368 existing stable syntax and authored cache hits survive a temporary species override', () => {
  const body = `## Unknowns\n\n${unknownTable}\n<!-- stable syntax species hit -->\n`;
  const raw = sharedReconciliationReferenceView(body), canonical = sharedScopedAuthoredSections(body, 'unknowns', raw);
  const publicView = scopedAuthoredView(body); publicView.byName.get('unknowns')[0].title = 'Edited stable cache';
  const during = withEmptySpecies(() => ({ raw: sharedReconciliationReferenceView(body),
    canonical: sharedScopedAuthoredSections(body, 'unknowns', raw), publicView: scopedAuthoredView(body) }));
  assert.equal(during.raw, raw); assert.equal(during.canonical, canonical); assert.equal(during.publicView, publicView);
  assert.equal(publicView.byName.get('unknowns')[0].title, 'Edited stable cache');
  assert.deepEqual(scopedUnknownHomes(body).map(({ authored }) => authored), [true]);
});

test('#368 a changed mutable table header cannot borrow the old graph Tracking header cache', () => {
  const body = `## API Candidates\n\n${apiTable}\n## Unknowns\n\n${unknownTable}\n` +
    '## Notes\n\n| ID | Question |\n|---|---|\n| N-ONE | Non API? |\n';
  const raw = parseReconciliationReferenceView(body), apiHome = raw.sections[1], notes = raw.sections[3];
  const table = structuredClone(apiHome.tableNodes[0]); apiHome.tableNodes = [table];
  apiHome.nodes = apiHome.nodes.map((node) => node.type === 'table' ? table : node);
  const selection = rememberScopedSelection({ type: 'row' }, body, [table.children[1]]);
  const fm = { artifact_id: ID, artifact_type: 'screen-spec' };
  const read = (view) => scopedGraphSelectionRefs(body, fm, selection, view);
  assert.deepEqual(read(raw), [UNKNOWN]);
  const before = scopedAuthoredView(body, raw);
  table.children[0] = notes.tableNodes[0].children[0];
  assert.notEqual(scopedAuthoredView(body, raw), before, 'authored invalidation already observes the changed header node');
  for (const view of [raw, structuredClone(raw)]) {
    assert.throws(() => read(view), /unsupported or malformed typed reference: unknown:U-LATER/,
      'warm and fresh custom graph reads must both use the current table header');
  }
});

function resolverEncodingFixture(t, body, mode) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'scoped-raw-encoding-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, 'screen.md');
  const fm = { artifact_id: ID, artifact_type: 'screen-spec', screen_id: 'RAW-368', domain: 'raw', status: 'draft' };
  fs.writeFileSync(file, `---\n${JSON.stringify(fm)}\n---\n${body}`);
  const options = { projectRoot: root, targetIndex: buildReconciliationTargetIndex({ docs: [{ file, fm }] }) };
  // Isolate table encoding from the separately tested cold syntax/authored builds.
  sharedScopedAuthoredSections(body, 'unknowns', sharedReconciliationReferenceView(body));
  scopedAuthoredView(body);
  return () => mode === 'canonical' ? createCanonicalScopedReferenceResolver(options) : createScopedReferenceResolver(options);
}

function withEmptyPairSpecies(run) {
  const saved = Object.getOwnPropertyDescriptor(Array, Symbol.species);
  class Produced extends Array {
    [Symbol.iterator]() {
      return Array.isArray(this[0]) && this[0].length === 2 ? [][Symbol.iterator]() : super[Symbol.iterator]();
    }
  }
  Object.defineProperty(Array, Symbol.species, { configurable: true, get() { return Produced; } });
  try { return run(); }
  finally { Object.defineProperty(Array, Symbol.species, saved); }
}

for (const mode of ['canonical', 'public']) {
  test(`#368 ${mode} resolver table encoding recovers in the same and a new resolver after custom pair iteration`, (t) => {
    const body = `## Unknowns\n\n${unknownTable}\n<!-- cold resolver encoding ${mode} -->\n`;
    const make = resolverEncodingFixture(t, body, mode), resolver = make();
    let firstError;
    withEmptyPairSpecies(() => {
      try { resolver.authoredContract(UNKNOWN); } catch (error) { firstError = error; }
    });
    assert.match(firstError?.message || '', /SW-REF-MISSING:.*exact row U-LATER/,
      'the initial custom pair traversal is reflected by the actual resolver');
    const same = resolver.authoredContract(UNKNOWN), fresh = make().authoredContract(UNKNOWN);
    assert.equal(same.ref, UNKNOWN); assert.equal(same.selection.key, 'U-LATER');
    assert.deepEqual(same.selection.headers, ['ID', 'Question', 'Status']);
    assert.deepEqual(same.selection.cells, ['U-LATER', 'Later API?', 'open']);
    assert.deepEqual(fresh, same, 'an unstable encoding must enter neither resolver-local nor shared table/index caches');
  });
}

test('#368 stable resolver encodings remain usable while pair iteration is temporarily changed', (t) => {
  for (const mode of ['canonical', 'public']) {
    const body = `## Unknowns\n\n${unknownTable}\n<!-- stable resolver encoding ${mode} -->\n`;
    const make = resolverEncodingFixture(t, body, mode), resolver = make(), other = make();
    const expected = resolver.authoredContract(UNKNOWN), otherExpected = other.authoredContract(UNKNOWN);
    const during = withEmptyPairSpecies(() => ({ same: resolver.authoredContract(UNKNOWN), other: other.authoredContract(UNKNOWN) }));
    assert.deepEqual(during.same, expected); assert.deepEqual(during.other, otherExpected);
    assert.deepEqual(resolver.authoredContract(UNKNOWN), expected);
  }
});

test('#368 mutable graph sections, definitions, table declarations and rows are read from current membership', () => {
  for (const removed of ['definition', 'section table', 'table row', 'section']) {
    const body = removed === 'definition' ? '## Rules\n[named][target]\n\n## Other\n[target]: artifact:OTHER#rules\n'
      : removed === 'section table' ? '## Rules\n\n| ID | Note |\n|---|---|\n| selected | artifact:OTHER#rules |\n'
        : removed === 'section' ? '## Rules\n\nartifact:OTHER#rules\n\n## Notes\n\nUnaffected text.\n'
        : '## API Candidates\n\n| ID | Method | Path | Confidence | Gate | Tracking | Slice Paths |\n' +
          '|---|---|---|---|---|---|---|\n| first | GET | /one | confirmed | active | - | src/first/** |\n' +
          '| second | GET | /two | confirmed | active | - | src/second/** |\n';
    const parsed = parseReconciliationReferenceView(body), raw = removed === 'definition' ? structuredClone(parsed) : parsed;
    const section = raw.sections[1];
    let selection = { type: 'section', section: 'rules' }, table;
    if (removed === 'section table' || removed === 'table row') {
      const headers = [...section.tables[0].headers], row = section.tables[0].rows[removed === 'table row' ? 1 : 0];
      selection = { type: 'row', section: section.slug, headers, cells: headers.map((header) => row[header]) };
    }
    if (removed === 'table row') {
      table = structuredClone(section.tableNodes[0]); section.tableNodes[0] = table;
      section.nodes = section.nodes.map((node) => node.type === 'table' ? table : node);
    }
    // A fresh selector exercises current raw lookup, rather than a previously
    // remembered selection's explicit native-node provenance.
    const read = (view) => scopedGraphSelectionRefs(body, {}, structuredClone(selection), view);
    assert.deepEqual(read(raw), removed === 'table row' ? [] : ['artifact:OTHER#rules']);
    if (removed === 'definition') raw.tree.children = raw.tree.children.filter((node) => node.type !== 'definition');
    else if (removed === 'section table') section.tableNodes = [];
    else if (removed === 'section') raw.sections.splice(raw.sections.indexOf(section), 1);
    else table.children.pop();
    const expected = removed === 'definition' ? /referenced definition is missing/ : removed === 'section'
      ? /selected section is missing or ambiguous/ : /selected raw row is missing or ambiguous/;
    for (const view of [raw, structuredClone(raw)]) assert.throws(() => read(view), expected,
      `a warm ${removed} lookup must reject the same removed member as a fresh raw copy`);
    if (removed === 'section') assert.deepEqual(scopedGraphSelectionRefs(body, {}, { type: 'section', section: 'notes' }, raw), [],
      'removing one section must preserve access to the other current section');
  }
});

test('#368 API batch and source resolver factories cannot pin an unstable first syntax build', (t) => {
  const headers = ['ID', 'Method', 'Path', 'Confidence', 'Gate', 'Tracking', 'Slice Paths'];
  const cells = ['chosen', 'GET', '/one', 'confirmed', 'active', '-', 'src/api/**'], candidate = { headers, cells };
  const body = `## API Candidates\n\n| ${headers.join(' | ')} |\n|${headers.map(() => '---').join('|')}|\n| ${cells.join(' | ')} |\n`;
  const batch = createScopedGraphApiRowContextResolver(body);
  let firstError;
  withEmptySpecies(() => { try { batch(candidate); } catch (error) { firstError = error; } });
  assert.match(firstError?.message || '', /selected section is missing or ambiguous/);
  const expectedApi = { refs: [], ordinaryRefs: [], trackingRefs: [] };
  assert.deepEqual(batch(candidate), expectedApi);
  assert.deepEqual(createScopedGraphApiRowContextResolver(body)(candidate), expectedApi);

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'scoped-raw-source-pin-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const id = 'IN-20260101-meeting-001';
  const sourceBody = '## Extracted Facts\n- First actual fact.\n- Second actual fact.\n\n## Notes\nUnrelated.\n';
  const fm = { input_id: id, input_type: 'meeting', source_type: 'meeting', source_ref: 'meeting:raw-contract-fixture',
    captured_at: '2026-01-01T00:00:00Z', captured_by: 'test', status: 'captured',
    affected_domains: ['raw'], affected_screens: ['RAW-368'] };
  const file = path.join(root, `${id}.md`);
  fs.writeFileSync(file, `---\n${JSON.stringify(fm)}\n---\n\n${sourceBody}`);
  const options = { projectRoot: root, targetIndex: buildReconciliationTargetIndex({ docs: [] }), inputArtifacts: [loadInputArtifact(file)] };
  const resolver = createScopedSourceResolver(options), ref = `input:${id}#extracted-facts`;
  const read = (current) => {
    const { anchor } = current.evidence(ref);
    return { content: anchor.content, spans: scopedGraphSelectionSpans(`\n${sourceBody}`, null, anchor) };
  };
  const first = withEmptySpecies(() => read(resolver), (array) => Boolean(array[0]?.type));
  const content = '- First actual fact.\n- Second actual fact.\n\n';
  assert.deepEqual(first, { content, spans: [] }, 'the first source anchor preserves its actual custom node traversal');
  const expectedSource = { content, spans: [[22, 40], [43, 62]] };
  assert.deepEqual(read(resolver), expectedSource, 'the same source resolver must recover its native evidence spans');
  assert.deepEqual(read(createScopedSourceResolver(options)), expectedSource);
});
