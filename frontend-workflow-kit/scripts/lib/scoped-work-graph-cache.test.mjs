import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildReconciliationTargetIndex } from './reconciliation-target-index.mjs';
import { createScopedReferenceResolver } from './scoped-work-refs.mjs';
import { parseReconciliationReferenceView, sharedReconciliationReferenceView,
  reconciliationSyntaxCacheStats } from './reconciliation-markdown-ast.mjs';
import { copyScopedSelectionContext, scopedAuthoredView, scopedAuthoredSections, sharedScopedAuthoredSections } from './scoped-work-authored.mjs';
import { resolveScopedContractGraph, resolveScopedCandidateGraph, scopedGraphSelectionRefs,
  scopedGraphSelectionSpans } from './scoped-work-graph.mjs';
import { scopedUnknownHomes } from './scoped-work-uncertainty.mjs';

const ID = 'CACHE-SCREEN', API = `artifact:${ID}#api-candidates`, UNKNOWN = `unknown:U-LATER@${ID}`;
const columns = ['ID', 'Method', 'Path', 'Confidence', 'Gate', 'Tracking', 'Slice Paths', 'Notes'];
const cells = ['chosen', 'GET', '/later', 'candidate', 'deferred', 'unknown:U-LATER', 'src/api/later/**', ''];
const table = (headers, rows) => [`| ${headers.join(' | ')} |`, `|${headers.map(() => '---').join('|')}|`,
  ...rows.map((row) => `| ${row.join(' | ')} |`)].join('\n');
const generated = (body) => `<!-- GENERATED:START summary -->\n\n${body}\n\n<!-- GENERATED:END summary -->`;
const bodyFor = ({ notes = '', apiAfter = '', status = 'open', unknownBefore = '' } = {}) =>
  `## API Candidates\n\n${table(columns, [[...cells.slice(0, -1), notes]])}\n\n${apiAfter}\n\n## Unknowns\n\n${unknownBefore}\n\n` +
  table(['ID', 'Question', 'Status'], [['U-LATER', 'Later API?', status]]);

function fixture(t, body) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'scoped-graph-cache-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, 'screen.md');
  const fm = { artifact_id: ID, artifact_type: 'screen-spec', screen_id: 'CACHE-001', domain: 'cache', status: 'draft' };
  fs.writeFileSync(file, `---\n${JSON.stringify(fm)}\n---\n${body}`);
  const options = { projectRoot: root, targetIndex: buildReconciliationTargetIndex({ docs: [{ file, fm }] }), inputArtifacts: [] };
  return { body, fm, options, refs: createScopedReferenceResolver(options) };
}

const modes = {
  strict: (options, refs) => resolveScopedContractGraph({ ...options, contracts: refs }),
  candidate: (options, refs) => resolveScopedCandidateGraph({ ...options, roots: refs.map((ref) => ({ ref, mode: 'ordinary' })) }),
};
function referenceEdges(graph) {
  const refs = new Map(graph.nodes.map((node) => [node.key ?? node.ref, node.ref]));
  return graph.edges.map((edge) => ({ from: refs.get(edge.from), to: refs.get(edge.to) }));
}

test('#331 graph cache: remembered API rows and sections keep Tracking across native parser generations', async (t) => {
  const { parseReconciliationReferenceView: reparse } = await import('./reconciliation-markdown-ast.mjs?graph-cache-generation');
  for (const eol of ['\n', '\r\n']) {
    const body = bodyFor().replace(/\n/g, eol), f = fixture(t, body);
    const original = parseReconciliationReferenceView(body), fresh = reparse(body);
    assert.notEqual(original.tree, fresh.tree);
    for (const token of [API, `${API}/chosen`]) {
      const selected = f.refs.contract(token).selection;
      const copy = copyScopedSelectionContext(selected, structuredClone(selected));
      const spans = scopedGraphSelectionSpans(body, original, selected);
      for (const selection of [selected, copy]) {
        assert.deepEqual(scopedGraphSelectionRefs(body, f.fm, selection, fresh), [UNKNOWN]);
        assert.deepEqual(scopedGraphSelectionSpans(body, fresh, selection), spans);
        assert.throws(() => scopedGraphSelectionRefs(`${body}\nChanged.`, f.fm, selection, fresh),
          /selection body changed/, 'a different body cannot borrow the old cell coordinates');
      }
    }
  }
});

test('#331 graph cache: other columns and separate GENERATED rows cannot borrow canonical Tracking spans', async (t) => {
  const { parseReconciliationReferenceView: reparse } = await import('./reconciliation-markdown-ast.mjs?graph-cache-ordinary');
  const generatedCells = ['display', ...cells.slice(1)];
  const body = bodyFor({ apiAfter: generated(table(columns, [generatedCells])) });
  const f = fixture(t, body), fresh = reparse(body);
  const chosen = f.refs.contract(`${API}/chosen`).selection, display = f.refs.contract(`${API}/display`).selection;
  assert.deepEqual(scopedGraphSelectionRefs(body, f.fm, chosen, fresh), [UNKNOWN]);
  assert.throws(() => scopedGraphSelectionRefs(body, f.fm, display, fresh),
    /unsupported or malformed typed reference: unknown:U-LATER/,
    'identical Tracking text in a different physical table remains ordinary evidence');
  const other = fixture(t, bodyFor({ notes: 'unknown:U-LATER' }));
  const selection = other.refs.contract(`${API}/chosen`).selection;
  assert.throws(() => scopedGraphSelectionRefs(other.body, other.fm, selection, reparse(other.body)),
    /unsupported or malformed typed reference: unknown:U-LATER/,
    'a different column does not inherit the Tracking shorthand exception');
  for (const run of Object.values(modes)) {
    assert.throws(() => run(f.options, [`${API}/display`]), /unsupported or malformed typed reference/);
    assert.throws(() => run(other.options, [`${API}/chosen`]), /unsupported or malformed typed reference/);
  }
});

test('#331 graph cache: canonical Tracking still requires an open authored Unknown and preserves physical alternatives', (t) => {
  const resolved = fixture(t, bodyFor({ status: 'resolved' }));
  for (const run of Object.values(modes)) {
    assert.throws(() => run(resolved.options, [API]), /deferred Tracking requires a canonical open Unknown/);
  }
  const proxy = table(['ID', 'Question', 'Status'], [['U-LATER', 'Later API?', 'open']]);
  const body = bodyFor({ unknownBefore: generated(`${proxy}\n\n## Generated Summary\n\nOutput.`) });
  const f = fixture(t, body);
  for (const refs of [[API, UNKNOWN], [UNKNOWN, API]]) {
    assert.throws(() => modes.strict(f.options, refs), /ambiguous raw\/authored selection/);
    const candidate = modes.candidate(f.options, refs);
    const alternatives = candidate.nodes.filter((node) => node.ref === UNKNOWN);
    assert.equal(alternatives.length, 2, 'candidate discovery keeps both physical Unknown rows');
    assert.deepEqual(alternatives.map((node) => node.modes[0]).sort(), ['ordinary', 'tracking']);
    const view = parseReconciliationReferenceView(body);
    assert.notDeepEqual(...alternatives.map((node) => scopedGraphSelectionSpans(body, view, node.record.selection)));
  }
});

test('#331 graph cache: an oversized uncached body keeps strict and candidate deferred Tracking graphs equivalent', (t) => {
  const budget = reconciliationSyntaxCacheStats().max_source_chars;
  const body = `${bodyFor()}\n\n## Appendix\n\n<!-- ${'x'.repeat(budget)} -->\n`;
  assert.ok(body.length > budget);
  const f = fixture(t, body), before = reconciliationSyntaxCacheStats();
  const strict = modes.strict(f.options, [API]), candidate = modes.candidate(f.options, [API]);
  assert.deepEqual(strict.nodes.map((node) => node.ref).sort(), [API, UNKNOWN].sort());
  assert.deepEqual(candidate.nodes.map((node) => node.ref).sort(), [API, UNKNOWN].sort());
  assert.deepEqual(referenceEdges(strict), [{ from: API, to: UNKNOWN }]);
  assert.deepEqual(referenceEdges(candidate), referenceEdges(strict));
  assert.deepEqual(candidate.read_set, strict.read_set, 'both graphs verify the same actual file bytes');
  assert.equal(candidate.nodes.find((node) => node.ref === UNKNOWN).record.selection.cells[2], 'open');
  assert.ok(reconciliationSyntaxCacheStats().oversized > before.oversized,
    'the real configured cache bypass, not a mocked parse, caused repeated native generations');
});

test('#350 graph cache: custom Tracking interpretations cannot populate or borrow the canonical tree cache', (t) => {
  const body = `${bodyFor()}\n\n<!-- custom Tracking cache provenance -->\n`, f = fixture(t, body);
  const selection = f.refs.contract(`${API}/chosen`).selection;
  const custom = parseReconciliationReferenceView(body), canonical = sharedReconciliationReferenceView(body);
  assert.equal(custom.tree, canonical.tree, 'both interpretations deliberately share the same native tree');
  const home = scopedAuthoredView(body, custom).byName.get('api candidates')[0], tableNode = home.tableNodes[0];
  home.tableNodes.length = 0;
  const read = (view) => scopedGraphSelectionRefs(body, f.fm, selection, view);
  assert.throws(() => read(custom), /unsupported or malformed typed reference: unknown:U-LATER/);
  assert.deepEqual(read(canonical), [UNKNOWN], 'a custom-first miss cannot poison canonical Tracking');
  home.tableNodes.push(tableNode);
  assert.deepEqual(read(custom), [UNKNOWN], 'a later explicit custom edit must be observed');
  home.tableNodes.length = 0;
  assert.throws(() => read(custom), /unsupported or malformed typed reference: unknown:U-LATER/,
    'a custom view cannot inherit a previously cached canonical Tracking exception');
  assert.deepEqual(read(canonical), [UNKNOWN]);
  assert.equal(home.tableNodes.length, 0, 'internal canonical processing preserves the public custom edit');
});

for (const change of ['remove', 'replace', 'add', 'replace section', 'remove section']) {
  test(`#357 graph cache: ${change} in the same mutable raw view refreshes current Tracking membership`, (t) => {
    const body = `${bodyFor()}\n\n<!-- mutable raw ${change} -->\n`, f = fixture(t, body);
    const selection = f.refs.contract(`${API}/chosen`).selection;
    const custom = parseReconciliationReferenceView(body), canonical = sharedReconciliationReferenceView(body);
    const apiIndex = custom.sections.findIndex((home) => home.slug === 'api-candidates');
    const rawHome = custom.sections[apiIndex], node = rawHome.tableNodes[0], encoded = rawHome.tables[0];
    const original = sharedScopedAuthoredSections(body, 'api candidates', canonical);
    const read = (view) => scopedGraphSelectionRefs(body, f.fm, selection, view);
    const missing = () => assert.throws(() => read(custom), /unsupported or malformed typed reference: unknown:U-LATER/);
    assert.deepEqual(read(canonical), [UNKNOWN]);
    if (change === 'add') {
      rawHome.tableNodes.length = 0; rawHome.tables.length = 0;
      missing();
      rawHome.tableNodes.push(node); rawHome.tables.push(encoded);
      assert.deepEqual(read(custom), [UNKNOWN], 'new raw membership replaces the cached empty derived list');
    } else {
      assert.deepEqual(read(custom), [UNKNOWN]);
      if (change === 'remove') {
        rawHome.tableNodes.length = 0; rawHome.tables.length = 0;
      } else if (change === 'replace') {
        const other = custom.sections.find((home) => home.slug === 'unknowns');
        rawHome.tableNodes[0] = other.tableNodes[0]; rawHome.tables[0] = other.tables[0];
      } else if (change === 'remove section') custom.sections.splice(apiIndex, 1);
      else custom.sections[apiIndex] = { ...rawHome, tableNodes: [], tables: [] };
      missing();
    }
    assert.deepEqual(read(canonical), [UNKNOWN], 'mutable raw edits cannot replace the canonical tree index');
    assert.equal(sharedScopedAuthoredSections(body, 'api candidates', canonical), original,
      'the original immutable canonical home is still reused');
  });
}

for (const change of ['sections iterator', 'tableNodes forEach', 'tableNodes accessor', 'tableNodes proxy', 'inherited iterator next']) {
  test(`#357 graph cache: ${change} keeps custom traversal outside mutable raw cache reuse`, (t) => {
    const body = `${bodyFor()}\n\n<!-- custom raw traversal ${change} -->\n`, f = fixture(t, body);
    const selection = f.refs.contract(`${API}/chosen`).selection;
    const custom = parseReconciliationReferenceView(body), canonical = sharedReconciliationReferenceView(body);
    const rawHome = custom.sections.find((home) => home.slug === 'api-candidates');
    const read = (view) => scopedGraphSelectionRefs(body, f.fm, selection, view);
    assert.deepEqual(read(canonical), [UNKNOWN]);
    assert.deepEqual(read(custom), [UNKNOWN]);
    let traversals = 0, restore = () => {};
    if (change === 'sections iterator') {
      custom.sections[Symbol.iterator] = function* () {
        traversals += 1;
        for (const section of Array.prototype.values.call(this)) if (section !== rawHome) yield section;
      };
    } else if (change === 'tableNodes forEach') {
      rawHome.tableNodes.forEach = () => { traversals += 1; };
    } else if (change === 'tableNodes accessor') {
      Object.defineProperty(rawHome, 'tableNodes', { get() { traversals += 1; return []; } });
    } else if (change === 'tableNodes proxy') {
      rawHome.tableNodes = new Proxy(rawHome.tableNodes, { get(target, key, receiver) {
        if (key === 'forEach') return () => { traversals += 1; };
        return Reflect.get(target, key, receiver);
      } });
    } else {
      const iterator = Object.getPrototypeOf([][Symbol.iterator]()), parent = Object.getPrototypeOf(iterator);
      const own = Object.getOwnPropertyDescriptor(iterator, 'next'), inherited = Object.getOwnPropertyDescriptor(parent, 'next');
      Object.defineProperty(parent, 'next', { configurable: true, value: function (...args) {
        let item = Reflect.apply(own.value, this, args);
        if (item.value === rawHome) { traversals += 1; item = Reflect.apply(own.value, this, args); }
        return item;
      } });
      delete iterator.next;
      restore = () => {
        Object.defineProperty(iterator, 'next', own);
        if (inherited) Object.defineProperty(parent, 'next', inherited); else delete parent.next;
      };
    }
    try {
      for (let repeat = 0; repeat < 2; repeat += 1) {
        assert.throws(() => read(custom), /unsupported or malformed typed reference: unknown:U-LATER/);
      }
    } finally { restore(); }
    assert.equal(traversals, 2, 'only the actual authored build executes custom traversal');
    assert.deepEqual(read(canonical), [UNKNOWN], 'custom traversal cannot change the immutable Tracking index');
  });
}

test('#360 duplicate current raw homes do not collapse shared physical tables into valid Tracking', (t) => {
  const body = `${bodyFor()}\n\n<!-- duplicated current raw home -->`, f = fixture(t, body);
  const selection = f.refs.contract(`${API}/chosen`).selection;
  const custom = parseReconciliationReferenceView(body), canonical = sharedReconciliationReferenceView(body);
  const rawHome = custom.sections.find((home) => home.slug === 'api-candidates');
  const original = sharedScopedAuthoredSections(body, 'api candidates', canonical);
  assert.deepEqual(scopedGraphSelectionRefs(body, f.fm, selection, custom), [UNKNOWN]);
  custom.sections.push({ ...rawHome, title: 'Second API home', slug: 'second-api-home',
    tables: [{ ...rawHome.tables[0], headers: ['Edited', ...rawHome.tables[0].headers.slice(1)] }] });
  const homes = scopedAuthoredSections(body, 'api candidates', custom);
  assert.deepEqual(homes.map((home) => [home.title, home.slug, home.tables[0].headers[0]]),
    [['API Candidates', 'api-candidates', 'ID'], ['Second API home', 'second-api-home', 'Edited']]);
  assert.equal(homes[0].tableNodes[0], homes[1].tableNodes[0]);
  assert.throws(() => scopedGraphSelectionRefs(body, f.fm, selection, custom), /unsupported or malformed typed reference/);
  assert.deepEqual(scopedGraphSelectionRefs(body, f.fm, selection, canonical), [UNKNOWN]);
  assert.equal(sharedScopedAuthoredSections(body, 'api candidates', canonical), original);
});

test('#365 nodes-only Unknown copies retain one authored physical home in the public consumer', (t) => {
  const body = `${bodyFor()}\n\n<!-- copied Unknown nodes -->`, f = fixture(t, body);
  const custom = parseReconciliationReferenceView(body), canonical = sharedReconciliationReferenceView(body);
  const rawHome = custom.sections.find((home) => home.slug === 'unknowns');
  const original = sharedScopedAuthoredSections(body, 'unknowns', canonical);
  assert.equal(scopedUnknownHomes(body, custom)[0].authored, true);
  rawHome.nodes = structuredClone(rawHome.nodes);
  const homes = scopedUnknownHomes(body, custom);
  assert.deepEqual(homes.map(({ location, authored }) => [location.slug, authored, location.tables.length]),
    [['unknowns', true, 1]], 'copied node identity must not erase authorship or add a raw duplicate');
  assert.equal(homes[0].location.tables[0], rawHome.tables[0], 'the caller still owns the exact table DTO');
  assert.deepEqual(homes[0].location.tableNodes[0].position, rawHome.tableNodes[0].position);
  const selected = f.refs.contract(UNKNOWN).selection;
  assert.equal(selected.cells[2], 'open');
  assert.equal(sharedScopedAuthoredSections(body, 'unknowns', canonical), original);
});

test('#365 copied API nodes keep Tracking only while current table membership remains', (t) => {
  const body = `${bodyFor()}\n\n<!-- copied API nodes -->`, f = fixture(t, body);
  const selection = f.refs.contract(`${API}/chosen`).selection;
  const custom = parseReconciliationReferenceView(body), canonical = sharedReconciliationReferenceView(body);
  const rawHome = custom.sections.find((home) => home.slug === 'api-candidates');
  const original = sharedScopedAuthoredSections(body, 'api candidates', canonical);
  const read = (view) => scopedGraphSelectionRefs(body, f.fm, selection, view);
  assert.deepEqual(read(custom), [UNKNOWN]);
  rawHome.nodes = structuredClone(rawHome.nodes);
  assert.deepEqual(read(custom), [UNKNOWN], 'same-home physical node copies preserve current Tracking membership');
  rawHome.tableNodes.length = 0; rawHome.tables.length = 0;
  assert.throws(() => read(custom), /unsupported or malformed typed reference: unknown:U-LATER/);
  assert.deepEqual(read(canonical), [UNKNOWN]);
  assert.equal(sharedScopedAuthoredSections(body, 'api candidates', canonical), original);
});

for (const alternative of ['another section', 'GENERATED']) {
  test(`#365 copied API nodes cannot borrow identical Tracking cells from ${alternative}`, (t) => {
    const otherTable = table(columns, [[alternative === 'GENERATED' ? 'display' : cells[0], ...cells.slice(1)]]);
    const body = alternative === 'GENERATED'
      ? `${bodyFor({ apiAfter: generated(otherTable) })}\n\n<!-- copied generated membership -->`
      : `${bodyFor()}\n\n## Notes\n\n${otherTable}\n\n<!-- copied unrelated membership -->`;
    const f = fixture(t, body), selection = f.refs.contract(`${API}/chosen`).selection;
    const custom = parseReconciliationReferenceView(body), canonical = sharedReconciliationReferenceView(body);
    const rawHome = custom.sections.find((home) => home.slug === 'api-candidates');
    const other = alternative === 'GENERATED' ? rawHome : custom.sections.find((home) => home.slug === 'notes');
    const index = alternative === 'GENERATED' ? 1 : 0;
    const node = other.tableNodes[index], encoded = other.tables[index];
    const original = sharedScopedAuthoredSections(body, 'api candidates', canonical);
    assert.notDeepEqual(node.position, rawHome.tableNodes[0].position);
    rawHome.nodes = structuredClone(rawHome.nodes);
    rawHome.tableNodes = [node]; rawHome.tables = [encoded];
    assert.throws(() => scopedGraphSelectionRefs(body, f.fm, selection, custom),
      /unsupported or malformed typed reference: unknown:U-LATER/);
    assert.deepEqual(scopedGraphSelectionRefs(body, f.fm, selection, canonical), [UNKNOWN]);
    assert.equal(sharedScopedAuthoredSections(body, 'api candidates', canonical), original);
  });
}

test('#365 copied nodes in duplicate current homes do not make API Tracking unambiguous', (t) => {
  const body = `${bodyFor()}\n\n<!-- duplicate copied API home -->`, f = fixture(t, body);
  const selection = f.refs.contract(`${API}/chosen`).selection;
  const custom = parseReconciliationReferenceView(body), canonical = sharedReconciliationReferenceView(body);
  const rawHome = custom.sections.find((home) => home.slug === 'api-candidates');
  const original = sharedScopedAuthoredSections(body, 'api candidates', canonical);
  custom.sections.push({ ...rawHome, title: 'Copied API home', slug: 'copied-api-home',
    nodes: structuredClone(rawHome.nodes) });
  assert.deepEqual(scopedAuthoredSections(body, 'api candidates', custom).map((home) => home.tables.length), [1, 1]);
  assert.throws(() => scopedGraphSelectionRefs(body, f.fm, selection, custom),
    /unsupported or malformed typed reference: unknown:U-LATER/);
  assert.deepEqual(scopedGraphSelectionRefs(body, f.fm, selection, canonical), [UNKNOWN]);
  assert.equal(sharedScopedAuthoredSections(body, 'api candidates', canonical), original);
});

test('#366 a self-replacing tree cannot certify stale local Tracking or replace a stable public prewarm', (t) => {
  const body = `${bodyFor()}\n\n<!-- self-replacing tree Tracking -->`, f = fixture(t, body);
  const selection = f.refs.contract(`${API}/chosen`).selection;
  const custom = parseReconciliationReferenceView(body), canonical = sharedReconciliationReferenceView(body);
  const original = sharedScopedAuthoredSections(body, 'api candidates', canonical);
  const publicView = scopedAuthoredView(body, parseReconciliationReferenceView(body));
  const publicTable = publicView.byName.get('api candidates')[0].tables[0];
  publicTable.headers[0] = 'Caller ID'; publicTable.rows[0].ID = 'caller-edit';
  const native = custom.tree, node = custom.sections.find((home) => home.slug === 'api-candidates').tableNodes[0];
  const tree = { ...native };
  let reads = 0;
  Object.defineProperty(tree, 'children', { configurable: true, enumerable: true, get() {
    reads += 1;
    Object.defineProperty(tree, 'children', { configurable: true, enumerable: true, writable: true,
      value: native.children.filter((child) => child !== node) });
    return native.children;
  } });
  custom.tree = tree;
  assert.equal(scopedAuthoredSections(body, 'api candidates', custom)[0].tables.length, 1,
    'the first actual authored traversal reads the getter result');
  assert.equal(tree.children.includes(node), false, 'the current tree no longer includes the API table');
  assert.equal(scopedAuthoredView(body) === publicView, true, 'an unstable build must not replace a prior public view');
  assert.equal(publicTable.headers[0], 'Caller ID');
  assert.equal(publicTable.rows[0].ID, 'caller-edit');
  for (let repeat = 0; repeat < 2; repeat += 1) {
    assert.throws(() => scopedGraphSelectionRefs(body, f.fm, selection, custom),
      /unsupported or malformed typed reference: unknown:U-LATER/,
      'subsequent Tracking must use the current tree instead of the first getter result');
  }
  assert.equal(reads, 1, 'descriptor-only eligibility checks never execute the getter');
  assert.deepEqual(scopedGraphSelectionRefs(body, f.fm, selection, canonical), [UNKNOWN]);
  assert.equal(sharedScopedAuthoredSections(body, 'api candidates', canonical), original);
});

test('#366 a self-replacing nodes getter refreshes actual Unknown source classification', (t) => {
  const body = `${bodyFor({ unknownBefore: 'Authored introduction.' })}\n\n<!-- self-replacing Unknown nodes -->`;
  fixture(t, body);
  const custom = parseReconciliationReferenceView(body), canonical = sharedReconciliationReferenceView(body);
  const rawHome = custom.sections.find((home) => home.slug === 'unknowns'), nodes = rawHome.nodes;
  const original = sharedScopedAuthoredSections(body, 'unknowns', canonical);
  let reads = 0;
  Object.defineProperty(rawHome, 'nodes', { configurable: true, enumerable: true, get() {
    reads += 1;
    Object.defineProperty(rawHome, 'nodes', { configurable: true, enumerable: true, writable: true, value: nodes });
    return nodes.filter((node) => node.type !== 'table');
  } });
  assert.equal(scopedAuthoredSections(body, 'unknowns', custom)[0].tables.length, 0);
  for (let repeat = 0; repeat < 2; repeat += 1) {
    assert.deepEqual(scopedUnknownHomes(body, custom).map(({ location, authored }) => [authored, location.tables.length]),
      [[true, 1]], 'the next current raw lookup must observe the restored authored table');
  }
  assert.equal(reads, 1);
  assert.equal(sharedScopedAuthoredSections(body, 'unknowns', canonical), original);
});
