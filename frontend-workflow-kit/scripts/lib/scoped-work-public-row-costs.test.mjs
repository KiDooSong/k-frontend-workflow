import test from 'node:test';
import assert from 'node:assert/strict';
import { parseReconciliationReferenceView, sharedReconciliationReferenceView } from './reconciliation-markdown-ast.mjs';
import { scopedSectionLookupStats } from './scoped-work-refs.mjs';
import * as graph from './scoped-work-graph.mjs';

const metadata = { artifact_id: 'PUBLIC-ROW-COSTS', artifact_type: 'domain-rules' };
const headers = ['ID', 'Rule'];
const missingRow = /SW-GRAPH: selected raw row is missing or ambiguous in its native AST/;
const table = (head, rows) => `| ${head.join(' | ')} |\n|${head.map(() => '---').join('|')}|\n` +
  rows.map((row) => `| ${row.join(' | ')} |`).join('\n') + '\n';
const selection = (cells, head = headers) => ({ type: 'row', section: 'rules', headers: [...head], cells: [...cells] });
const select = (body, raw, cells, head) => graph.scopedGraphSelectionRefs(body, metadata, selection(cells, head), raw);
const stats = () => graph.scopedGraphRowLookupStats?.() ?? null;
const difference = (after, before) => after && Object.fromEntries(Object.keys(after).map((key) => [key, after[key] - before[key]]));

for (const rows of [1000, 2000]) test(`#369 public raw rows: ${rows} fresh selections keep cold and repeated work linear`, (t) => {
  const cells = Array.from({ length: rows }, (_, index) => [`R-${index}`, `artifact:TARGET-${index}#rules`]);
  const expected = cells.map((row) => [row[1]]), results = {};
  for (const kind of ['public', 'canonical']) {
    // Keep each first lookup cold even though the parser shares exact-body trees.
    const body = `## Rules\n\n${table(headers, cells)}\n<!-- cost ${kind} ${rows} -->\n`;
    const raw = kind === 'public' ? parseReconciliationReferenceView(body) : sharedReconciliationReferenceView(body);
    for (const pass of ['cold', 'repeated']) {
      const examinedBefore = scopedSectionLookupStats().examined, before = stats();
      // A new DTO (including new headers/cells) defeats remembered-selection
      // identity reuse. The counter begins before the very first lookup.
      const actual = cells.map((row) => select(body, raw, row));
      const work = difference(stats(), before), examined = scopedSectionLookupStats().examined - examinedBefore;
      t.diagnostic(`${kind} ${pass}: ${rows} selections, ${examined} section entries, ${JSON.stringify(work)}`);
      assert.deepEqual(actual, expected, 'each public result contains only the selected row dependency');
      assert.ok(examined <= rows + 2, `${examined} index entries for ${rows} selections`);
      assert.ok(work, 'actual native row work has a read-only diagnostic');
      assert.equal(work.indexedRows, pass === 'cold' ? rows : 0, 'count the real first table-row walk and reuse it later');
      assert.equal(work.probedTables, kind === 'public' ? rows : 0, 'one current native table probe per ordinary public selection');
      assert.equal(work.flattenedRows, kind === 'canonical' && pass === 'cold' ? rows : 0,
        'public lookup must not enumerate every native row again; the canonical section is built once');
      assert.ok(work.indexedRows + work.flattenedRows <= (kind === 'public' ? rows : 2 * rows),
        'removing section index accounting alone cannot hide a repeated whole-table walk');
      results[`${kind}:${pass}`] = actual;
    }
  }
  assert.deepEqual(results['public:cold'], results['canonical:cold']);
  assert.deepEqual(results['public:repeated'], results['canonical:repeated']);
});

function mutableFixture(label) {
  const first = ['R-FIRST', 'artifact:FIRST#rules'], second = ['R-SECOND', 'artifact:SECOND#rules'];
  const changedHeaders = ['Key', 'Dependency'];
  const body = `## Rules\n\n${table(headers, [first])}\n## Other\n\n${table(headers, [second])}` +
    `\n## Different Header\n\n${table(changedHeaders, [['X-ONE', 'artifact:HEADER#rules']])}\n<!-- ${label} -->\n`;
  const raw = parseReconciliationReferenceView(body), home = raw.sections.find((section) => section.slug === 'rules');
  const donor = raw.sections.find((section) => section.slug === 'other').tableNodes[0];
  const headerDonor = raw.sections.find((section) => section.slug === 'different-header').tableNodes[0];
  return { body, raw, home, first, second, donor, changedHeaders, headerDonor };
}

test('#369 public raw rows: a mutable table keeps current header membership after a warm lookup', () => {
  const f = mutableFixture('mutable header'), mutable = structuredClone(f.home.tableNodes[0]);
  f.home.tableNodes[0] = mutable;
  assert.deepEqual(select(f.body, f.raw, f.first), ['artifact:FIRST#rules']);
  mutable.children[0] = f.headerDonor.children[0];
  assert.throws(() => select(f.body, f.raw, f.first), missingRow);
  assert.deepEqual(select(f.body, f.raw, f.first, f.changedHeaders), ['artifact:FIRST#rules']);
  mutable.children[0] = f.donor.children[0];
  assert.deepEqual(select(f.body, f.raw, f.first), ['artifact:FIRST#rules']);
});

test('#369 public raw rows: a mutable table keeps current row membership after a warm lookup', () => {
  const f = mutableFixture('mutable row'), mutable = structuredClone(f.home.tableNodes[0]);
  f.home.tableNodes[0] = mutable;
  assert.deepEqual(select(f.body, f.raw, f.first), ['artifact:FIRST#rules']);
  mutable.children.splice(1, 1, f.donor.children[1]);
  assert.throws(() => select(f.body, f.raw, f.first), missingRow);
  assert.deepEqual(select(f.body, f.raw, f.second), ['artifact:SECOND#rules']);
});

test('#369 public raw rows: in-place table add, remove and replacement stay observable', () => {
  const f = mutableFixture('native membership'), original = f.home.tableNodes[0];
  assert.deepEqual(select(f.body, f.raw, f.first), ['artifact:FIRST#rules']);
  f.home.tableNodes.push(f.donor);
  assert.deepEqual(select(f.body, f.raw, f.second), ['artifact:SECOND#rules']);
  f.home.tableNodes.splice(0, 1);
  assert.throws(() => select(f.body, f.raw, f.first), missingRow);
  assert.deepEqual(select(f.body, f.raw, f.second), ['artifact:SECOND#rules']);
  f.home.tableNodes[0] = original;
  assert.throws(() => select(f.body, f.raw, f.second), missingRow);
  assert.deepEqual(select(f.body, f.raw, f.first), ['artifact:FIRST#rules']);
  f.home.tableNodes = [];
  assert.throws(() => select(f.body, f.raw, f.first), missingRow);
});

test('#369 public raw rows: duplicate membership of the same native table remains ambiguous', () => {
  const f = mutableFixture('same table twice');
  assert.deepEqual(select(f.body, f.raw, f.first), ['artifact:FIRST#rules']);
  f.home.tableNodes.push(f.home.tableNodes[0]);
  assert.throws(() => select(f.body, f.raw, f.first), missingRow, 'identity reuse must not deduplicate physical membership');
  f.home.tableNodes.pop();
  assert.deepEqual(select(f.body, f.raw, f.first), ['artifact:FIRST#rules']);
});

test('#369 public raw rows: identical rows in different tables remain ambiguous', () => {
  const cells = ['R-SAME', 'artifact:SAME#rules'];
  const body = `## Rules\n\n${table(headers, [cells])}\nSeparate table.\n\n${table(headers, [cells])}`;
  const raw = parseReconciliationReferenceView(body), home = raw.sections.find((section) => section.slug === 'rules');
  assert.equal(home.tableNodes.length, 2);
  const second = home.tableNodes.pop();
  assert.deepEqual(select(body, raw, cells), ['artifact:SAME#rules']);
  home.tableNodes.push(second);
  assert.throws(() => select(body, raw, cells), missingRow);
});

test('#369 public raw rows: duplicate row keys inside one table remain ambiguous', () => {
  const cells = ['R-SAME', 'artifact:SAME#rules'];
  const body = `## Rules\n\n${table(headers, [cells, cells])}\n<!-- same row twice -->\n`;
  assert.throws(() => select(body, parseReconciliationReferenceView(body), cells), missingRow);
});

test('#369 public raw rows: a table-list getter supplies the current membership', () => {
  const f = mutableFixture('table list getter');
  let current = f.home.tableNodes;
  Object.defineProperty(f.home, 'tableNodes', { configurable: true, get: () => current });
  assert.deepEqual(select(f.body, f.raw, f.first), ['artifact:FIRST#rules']);
  current = [f.donor];
  assert.throws(() => select(f.body, f.raw, f.first), missingRow);
  assert.deepEqual(select(f.body, f.raw, f.second), ['artifact:SECOND#rules']);
});

test('#369 public raw rows: a table-list proxy keeps later property failures observable', () => {
  const f = mutableFixture('table list proxy'), sentinel = new Error('current table-list access failed');
  let fail = false;
  f.home.tableNodes = new Proxy(f.home.tableNodes, { get(target, key, receiver) {
    if (fail) throw sentinel;
    return Reflect.get(target, key, receiver);
  } });
  assert.deepEqual(select(f.body, f.raw, f.first), ['artifact:FIRST#rules']);
  fail = true;
  assert.throws(() => select(f.body, f.raw, f.first), (error) => error === sentinel);
});

test('#369 public raw rows: a custom flatMap keeps its current table traversal', () => {
  const f = mutableFixture('custom table traversal');
  let current = [...f.home.tableNodes];
  f.home.tableNodes.flatMap = function (callback) { return current.flatMap(callback); };
  assert.deepEqual(select(f.body, f.raw, f.first), ['artifact:FIRST#rules']);
  current = [f.donor];
  assert.throws(() => select(f.body, f.raw, f.first), missingRow);
  assert.deepEqual(select(f.body, f.raw, f.second), ['artifact:SECOND#rules']);
});

test('#369 public raw rows: an own iterator does not replace native flatMap table membership', () => {
  const f = mutableFixture('custom unused iterator');
  f.home.tableNodes[Symbol.iterator] = function* () {};
  assert.deepEqual(select(f.body, f.raw, f.first), ['artifact:FIRST#rules']);
  assert.throws(() => select(f.body, f.raw, f.second), missingRow);
});

for (const field of ['headers', 'cells']) test(`#369 public raw rows: a selection ${field} getter preserves membership read order`, () => {
  const f = mutableFixture(`selection ${field} getter`), chosen = selection(f.first);
  let reads = 0;
  Object.defineProperty(chosen, field, { enumerable: true, get() {
    reads += 1;
    f.home.tableNodes = [];
    return field === 'headers' ? [...headers] : [...f.first];
  } });
  assert.deepEqual(graph.scopedGraphSelectionRefs(f.body, metadata, chosen, f.raw), ['artifact:FIRST#rules'],
    'the existing lookup snapshots native rows before reading the selection key');
  assert.equal(reads, 1);
  assert.throws(() => select(f.body, f.raw, f.first), missingRow, 'a later fresh selection sees the removed membership');
});

test('#369 public raw rows: a one-shot prototype flatMap cannot publish an empty canonical row index', () => {
  const cells = ['R-ONE', 'artifact:ONE#rules'];
  for (const kind of ['public', 'canonical']) {
    const body = `## Rules\n\n${table(headers, [cells])}\n<!-- one-shot flatMap ${kind} -->\n`;
    const raw = kind === 'public' ? parseReconciliationReferenceView(body) : sharedReconciliationReferenceView(body);
    const descriptor = Object.getOwnPropertyDescriptor(Array.prototype, 'flatMap');
    let reads = 0, calls = 0;
    try {
      Object.defineProperty(Array.prototype, 'flatMap', { configurable: true, get() {
        reads += 1;
        Object.defineProperty(Array.prototype, 'flatMap', descriptor);
        return function () { calls += 1; return []; };
      } });
      assert.throws(() => select(body, raw, cells), missingRow, `${kind}: the custom cold traversal is observable`);
    } finally {
      Object.defineProperty(Array.prototype, 'flatMap', descriptor);
    }
    assert.equal(reads, 1, 'cache eligibility must inspect the descriptor without executing the getter');
    assert.equal(calls, 1);
    assert.deepEqual(select(body, raw, cells), ['artifact:ONE#rules'], `${kind}: an ordinary fresh lookup recovers`);
  }
});

test('#369 public raw rows: rows in a differently headed native table retain their normalization errors', () => {
  const cells = ['R-ONE', 'artifact:ONE#rules'], malformed = String.fromCharCode(0xd800);
  for (const kind of ['public', 'canonical']) {
    const body = `## Rules\n\n${table(headers, [cells])}\nSeparate table.\n\n` +
      `${table(['Other', 'Value'], [['R-BAD', malformed]])}\n<!-- invalid other table ${kind} -->\n`;
    const raw = kind === 'public' ? parseReconciliationReferenceView(body) : sharedReconciliationReferenceView(body);
    assert.equal(raw.sections.find((section) => section.slug === 'rules').tableNodes.length, 2);
    for (const pass of ['cold', 'repeated']) assert.throws(() => select(body, raw, cells),
      /SW-NORMALIZE: unpaired Unicode surrogate/, `${kind} ${pass}: header filtering cannot bypass native row validation`);
  }
});

for (const field of ['headers', 'cells']) test(`#369 public raw rows: native table validation precedes invalid selection ${field}`, () => {
  const cells = ['R-ONE', 'artifact:ONE#rules'], malformed = String.fromCharCode(0xd800);
  const body = `## Rules\n\n${table(headers, [cells])}\nSeparate table.\n\n` +
    `${table(['Other', 'Value'], [['R-BAD', malformed]])}\n<!-- validation before ${field} -->\n`;
  const raw = parseReconciliationReferenceView(body), home = raw.sections.find((section) => section.slug === 'rules');
  const read = () => {
    const chosen = selection(cells);
    // This remains an own-data array of primitive strings, but hidden members
    // are invalid scope JSON. Its error must follow every native table's rows.
    Object.defineProperty(chosen[field], '0', { enumerable: false });
    return graph.scopedGraphSelectionRefs(body, metadata, chosen, raw);
  };
  assert.throws(read, /SW-NORMALIZE: unpaired Unicode surrogate/,
    'the malformed native row is validated before the selection key');
  home.tableNodes.splice(1, 1);
  assert.throws(read, /SW-NORMALIZE: accessors and hidden properties are not JSON data/,
    'the malformed selection still fails once the earlier native row error is removed');
});

for (const hook of ['iterator', 'next']) test(`#369 public raw rows: a warmed table retains a custom Map ${hook} failure`, () => {
  const cells = ['R-ONE', 'artifact:ONE#rules'];
  const body = `## Rules\n\n${table(headers, [cells])}\n<!-- custom Map ${hook} -->\n`;
  const raw = parseReconciliationReferenceView(body), sentinel = new Error(`native row Map ${hook} failed`);
  assert.deepEqual(select(body, raw, cells), ['artifact:ONE#rules'], 'warm the native table row index first');
  const target = hook === 'iterator' ? Map.prototype : Object.getPrototypeOf(new Map()[Symbol.iterator]());
  const key = hook === 'iterator' ? Symbol.iterator : 'next', descriptor = Object.getOwnPropertyDescriptor(target, key);
  const nativeRows = (step) => !step.done && Array.isArray(step.value[1]) && step.value[1][0]?.type === 'tableRow';
  let observed, calls = 0;
  try {
    Object.defineProperty(target, key, { ...descriptor, value: hook === 'iterator' ? function () {
      const iterator = Reflect.apply(descriptor.value, this, []), first = iterator.next();
      if (nativeRows(first)) { calls += 1; throw sentinel; }
      return Reflect.apply(descriptor.value, this, []);
    } : function () {
      const step = Reflect.apply(descriptor.value, this, []);
      if (nativeRows(step)) { calls += 1; throw sentinel; }
      return step;
    } });
    try { select(body, raw, cells); }
    catch (error) { observed = error; }
  } finally {
    Object.defineProperty(target, key, descriptor);
  }
  assert.equal(observed, sentinel, 'current Map traversal must remain observable even when the native rows are cached');
  assert.equal(calls, 1);
  assert.deepEqual(select(body, raw, cells), ['artifact:ONE#rules'], 'ordinary lookup recovers after restoring traversal');
});

for (const hook of ['own get', 'value map']) test(`#369 public raw rows: a custom Map constructor cannot certify retained ${hook} behavior`, () => {
  const cells = ['R-ONE', 'artifact:ONE#rules'];
  const body = `## Rules\n\n${table(headers, [cells])}\n<!-- retained constructor ${hook} -->\n`;
  const raw = parseReconciliationReferenceView(body), NativeMap = Map, get = Map.prototype.get, set = Map.prototype.set;
  const read = () => {
    try { return { refs: select(body, raw, cells) }; }
    catch (error) { return { error }; }
  };
  let calls = 0, shouldThrow = false, retainedValue;
  function ProducedMap(...args) {
    const result = new NativeMap(...args);
    if (hook === 'own get') Object.defineProperty(result, 'get', { configurable: true, value(...keys) {
      calls += 1;
      if (shouldThrow) throw new Error('retained own Map get callback');
      return Reflect.apply(get, this, keys);
    } });
    else Object.defineProperty(result, 'set', { configurable: true, value(key, value) {
      if (Array.isArray(value)) {
        retainedValue = value;
        Object.defineProperty(value, 'map', { configurable: true, value() { calls += 1; return []; } });
      }
      delete this.set;
      return Reflect.apply(set, this, [key, value]);
    } });
    // Ordinary global methods after construction do not certify this Map or
    // arrays that its custom methods supplied during the first row-index build.
    globalThis.Map = NativeMap;
    return result;
  }
  ProducedMap.prototype = NativeMap.prototype;
  let first;
  try { globalThis.Map = ProducedMap; first = read(); }
  finally { globalThis.Map = NativeMap; }
  assert.equal(calls, 1);
  shouldThrow = true;
  const second = read();
  if (hook === 'own get') {
    assert.deepEqual(first, { refs: ['artifact:ONE#rules'] });
    assert.deepEqual(second, first, 'the established aggregate traversal does not invoke the retained own get');
    assert.equal(calls, 1, 'a later lookup must not substitute direct get for Map iteration');
  } else {
    assert.match(first.error?.message ?? '', missingRow);
    assert.match(second.error?.message ?? '', missingRow, 'the retained value-array map remains observable after set removed itself');
    assert.equal(calls, 2);
    delete retainedValue.map;
    assert.deepEqual(read(), { refs: ['artifact:ONE#rules'] }, 'removing the retained hook restores the native row result');
  }
});

test('#369 public raw rows: a value array exposed by custom Map traversal stays on the general path', () => {
  const cells = ['R-ONE', 'artifact:ONE#rules'];
  const body = `## Rules\n\n${table(headers, [cells])}\n<!-- exposed row array -->\n`;
  const raw = parseReconciliationReferenceView(body);
  assert.deepEqual(select(body, raw, cells), ['artifact:ONE#rules'], 'start with an ordinary cached row index');
  const descriptor = Object.getOwnPropertyDescriptor(Map.prototype, Symbol.iterator);
  let exposed;
  try {
    Object.defineProperty(Map.prototype, Symbol.iterator, { ...descriptor, value: function () {
      const iterator = Reflect.apply(descriptor.value, this, []), first = iterator.next();
      if (!first.done && Array.isArray(first.value[1]) && first.value[1][0]?.type === 'tableRow') exposed = first.value[1];
      return Reflect.apply(descriptor.value, this, []);
    } });
    assert.deepEqual(select(body, raw, cells), ['artifact:ONE#rules'], 'the custom traversal initially preserves every row');
  } finally {
    Object.defineProperty(Map.prototype, Symbol.iterator, descriptor);
  }
  assert.ok(exposed, 'the general traversal exposed the cached row-group array');
  let calls = 0;
  Object.defineProperty(exposed, 'map', { configurable: true, value() { calls += 1; return []; } });
  try {
    assert.throws(() => select(body, raw, cells), missingRow,
      'restoring global Map methods cannot hide later changes to an exposed value array');
    assert.equal(calls, 1);
  } finally {
    delete exposed.map;
  }
  assert.deepEqual(select(body, raw, cells), ['artifact:ONE#rules']);
});

test('#369 public raw rows: self-restoring push cannot certify its retained value array', () => {
  const cells = ['R-ONE', 'artifact:ONE#rules'];
  const body = `## Rules\n\n${table(headers, [cells])}\n<!-- retained push value array -->\n`;
  const raw = parseReconciliationReferenceView(body), descriptor = Object.getOwnPropertyDescriptor(Array.prototype, 'push');
  let retained, maps = 0;
  try {
    Object.defineProperty(Array.prototype, 'push', { ...descriptor, value: function (...values) {
      if (values[0]?.type === 'tableRow') {
        retained = this;
        Object.defineProperty(this, 'map', { configurable: true, value() { maps += 1; return []; } });
        Object.defineProperty(Array.prototype, 'push', descriptor);
      }
      return Reflect.apply(descriptor.value, this, values);
    } });
    assert.throws(() => select(body, raw, cells), missingRow, 'the actual index build consumes the current push');
  } finally {
    Object.defineProperty(Array.prototype, 'push', descriptor);
  }
  assert.ok(retained, 'the row-index value array was created under the custom method');
  try {
    assert.throws(() => select(body, raw, cells), missingRow,
      'ordinary globals cannot hide the retained value-array traversal on a later call');
    assert.equal(maps, 2);
  } finally {
    delete retained.map;
  }
  assert.deepEqual(select(body, raw, cells), ['artifact:ONE#rules']);
});

test('#369 public raw rows: a warm custom push does not gain a new native-row callback', () => {
  const cells = ['R-ONE', 'artifact:ONE#rules'];
  const body = `## Rules\n\n${table(headers, [cells])}\n<!-- warm push callback -->\n`;
  const raw = parseReconciliationReferenceView(body), descriptor = Object.getOwnPropertyDescriptor(Array.prototype, 'push');
  assert.deepEqual(select(body, raw, cells), ['artifact:ONE#rules']);
  let rowCalls = 0;
  try {
    Object.defineProperty(Array.prototype, 'push', { ...descriptor, value: function (...values) {
      if (values[0]?.type === 'tableRow') { rowCalls += 1; throw new Error('new native row push callback'); }
      return Reflect.apply(descriptor.value, this, values);
    } });
    assert.deepEqual(select(body, raw, cells), ['artifact:ONE#rules'],
      'the general warm lookup copies row records with map, without a new row push');
    assert.equal(rowCalls, 0);
  } finally {
    Object.defineProperty(Array.prototype, 'push', descriptor);
  }
  assert.deepEqual(select(body, raw, cells), ['artifact:ONE#rules']);
});
