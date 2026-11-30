import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseReconciliationReferenceView, sharedReconciliationReferenceView,
  reconciliationSyntaxCacheStats, reconciliationParseStats } from './reconciliation-markdown-ast.mjs';
import { scopedAuthoredView, scopedAuthoredSections, sharedScopedAuthoredSections,
  rememberScopedSelection, scopedSelectionUnknownAuthored, withScopedDocumentSyntax } from './scoped-work-authored.mjs';
import { scopedGraphApiRowContext } from './scoped-work-graph.mjs';
import { createScopedReferenceResolver, scopedSectionLookupStats } from './scoped-work-refs.mjs';
import { buildReconciliationTargetIndex, sectionExactRowKeyCount } from './reconciliation-target-index.mjs';
import { createScopedSourceResolver } from './scoped-work-sources.mjs';
import { loadInputArtifact } from './input-artifact.mjs';
import { REQUIRED_ITEM_COLS } from './reconciliation-items.mjs';
import { REQUIRED_REGISTER_COLS } from './reconciliation-register.mjs';

const table = (headers, rows) => [`| ${headers.join(' | ')} |`, `|${headers.map(() => '---').join('|')}|`,
  ...rows.map((cells) => `| ${cells.join(' | ')} |`)].join('\n');
const unknownTable = table(['ID', 'Question'], [['U-ONE', 'Original question?']]);
const selected = (body, row) => rememberScopedSelection({ type: 'row' }, body, [row]);
const rowsOf = (view) => view.tree.children.filter((node) => node.type === 'table').map((node) => node.children[1]);
const evictParser = (label) => {
  for (let index = 0; index < reconciliationSyntaxCacheStats().max_entries; index += 1) {
    parseReconciliationReferenceView(`Temporary ${label} ${index}.\n`);
  }
};

for (const count of [128, 256]) test(`#363 ${count} identical empty cloned homes avoid repeated linear candidate scans`, () => {
  const body = '## Notes\n'.repeat(count), raw = parseReconciliationReferenceView(body);
  const expected = scopedAuthoredView(body, raw), copied = structuredClone(raw);
  const filter = Array.prototype.filter, includes = Array.prototype.includes;
  let filteredElements = 0, membershipElements = 0, actual;
  // Count the allocation and scan sizes of ordinary array operations across
  // the public lookup, without relying on a private helper or elapsed time.
  Array.prototype.filter = function (...args) {
    const result = Reflect.apply(filter, this, args);
    filteredElements += result.length;
    return result;
  };
  Array.prototype.includes = function (...args) {
    membershipElements += this.length;
    return Reflect.apply(includes, this, args);
  };
  try { actual = scopedAuthoredView(body, copied); }
  finally { Array.prototype.filter = filter; Array.prototype.includes = includes; }
  assert.deepEqual(actual, expected, 'the complete clone preserves every source, ordered home and index');
  assert.ok(filteredElements <= 16 * (count + 1), `repeated candidate array allocation: ${filteredElements}`);
  assert.ok(membershipElements <= 128 * (count + 1), `repeated linear candidate membership: ${membershipElements}`);
});

test('#340 canonical API candidates reuse one physical section and row index while public views remain mutable', () => {
  const headers = ['Endpoint', 'Description'];
  const entries = Array.from({ length: 500 }, (_, index) => [`endpoint-${index}`, `See artifact:REF-${index}#rules`]);
  const body = `## API Candidates\n\n${table(headers, entries)}\n`;
  const firstRaw = parseReconciliationReferenceView(body), secondRaw = parseReconciliationReferenceView(body);
  assert.equal(firstRaw.tree, secondRaw.tree);
  assert.notEqual(firstRaw.sections, secondRaw.sections);
  const firstPublic = scopedAuthoredView(body, firstRaw), secondPublic = scopedAuthoredView(body, secondRaw);
  assert.notEqual(firstPublic, secondPublic, 'explicit mutable raw containers keep their separate interpretation');
  firstPublic.byName.get('api candidates')[0].tables[0].headers[0] = 'Caller edit';
  assert.equal(secondPublic.byName.get('api candidates')[0].tables[0].headers[0], 'Endpoint');
  const raw = sharedReconciliationReferenceView(body);
  const homes = sharedScopedAuthoredSections(body, 'api candidates', raw);
  assert.equal(homes, sharedScopedAuthoredSections(body, 'api candidates', raw));
  assert.ok(Object.isFrozen(homes) && Object.isFrozen(homes[0]) && Object.isFrozen(homes[0].tables));
  const before = scopedSectionLookupStats().examined, parsed = reconciliationParseStats().parsed;
  for (const [index, cells] of entries.entries()) {
    assert.deepEqual(scopedGraphApiRowContext(body, { headers, cells }).refs, [`artifact:REF-${index}#rules`]);
  }
  assert.equal(scopedSectionLookupStats().examined - before, entries.length,
    '500 candidate lookups build the 500-row native index once, not 500 times');
  assert.equal(reconciliationParseStats().parsed - parsed, 0);
  const candidate = { headers, cells: entries[0] }, result = scopedGraphApiRowContext(body, candidate);
  result.refs.push('artifact:CALLER#edit'); result.ordinaryRefs.length = 0;
  assert.deepEqual(scopedGraphApiRowContext(body, candidate).refs, ['artifact:REF-0#rules']);
});

test('#340 canonical API rows preserve GENERATED exclusion, Tracking and cache generations', () => {
  const headers = ['Method', 'Path', 'Confidence', 'Gate', 'Tracking', 'Slice Paths', 'Description'];
  const cells = ['GET', '/example', 'candidate', 'deferred', 'unknown:U-LATER', 'src/api/**', 'See artifact:RULES#rules'];
  const rows = table(headers, [cells]);
  const body = `## API Candidates\n\n<!-- GENERATED:START summary -->\n\n${rows}\n\n<!-- GENERATED:END summary -->\n\n${rows}\n`;
  const candidate = { headers, cells, tracking: { ref: 'unknown:U-LATER@SCREEN' } };
  const expected = { refs: ['artifact:RULES#rules', 'unknown:U-LATER@SCREEN'],
    ordinaryRefs: ['artifact:RULES#rules'], trackingRefs: ['unknown:U-LATER@SCREEN'] };
  const publicView = scopedAuthoredView(body), publicHome = publicView.byName.get('api candidates')[0];
  publicHome.tableNodes.length = 0;
  const first = sharedReconciliationReferenceView(body), canonical = sharedScopedAuthoredSections(body, 'api candidates', first);
  assert.equal(canonical[0].tableNodes.length, 1, 'public edits cannot replace canonical physical table membership');
  assert.deepEqual(scopedGraphApiRowContext(body, candidate), expected);
  evictParser('api generation');
  const next = sharedReconciliationReferenceView(body), current = sharedScopedAuthoredSections(body, 'api candidates', next);
  assert.notEqual(first.tree, next.tree); assert.notEqual(canonical, current);
  assert.deepEqual(scopedGraphApiRowContext(body, candidate), expected);
  assert.equal(scopedAuthoredView(body), publicView, 'private canonical misses preserve the mutable public prewarm');
  assert.equal(publicHome.tableNodes.length, 0);
});

test('#341 canonical Unknown classification survives public header edits and AST eviction', () => {
  const body = `## Unknowns\n\n${unknownTable}\n\n<!-- header isolation -->\n`;
  const raw = sharedReconciliationReferenceView(body), [first] = rowsOf(raw), original = selected(body, first);
  assert.equal(scopedSelectionUnknownAuthored(body, original), true);
  const publicView = scopedAuthoredView(body);
  publicView.byName.get('unknowns')[0].tables[0].headers[1] = 'Edited';
  assert.equal(scopedAuthoredView(body), publicView);
  evictParser('unknown header');
  const reparsed = sharedReconciliationReferenceView(body), [second] = rowsOf(reparsed);
  assert.notEqual(first, second); assert.deepEqual(first.position, second.position);
  assert.equal(scopedSelectionUnknownAuthored(body, original), true);
  assert.equal(scopedSelectionUnknownAuthored(body, selected(body, second)), true);
  assert.equal(scopedAuthoredView(body), publicView);
  assert.equal(publicView.byName.get('unknowns')[0].tables[0].headers[1], 'Edited');
});

test('#341 canonical facts keep authored and GENERATED equal-cell rows distinct across generations', () => {
  const body = `## Unknowns\n\n<!-- GENERATED:START summary -->\n\n${unknownTable}\n\n<!-- GENERATED:END summary -->\n\n${unknownTable}\n`;
  let prior;
  for (let generation = 0; generation < 2; generation += 1) {
    const raw = sharedReconciliationReferenceView(body), rows = rowsOf(raw);
    if (prior) {
      assert.notEqual(prior.tree, raw.tree);
      rows.forEach((row, index) => assert.deepEqual(row.position, rowsOf(prior)[index].position));
    }
    const selections = rows.map((row) => selected(body, row));
    assert.deepEqual(selections.map((selection) => scopedSelectionUnknownAuthored(body, selection)), [false, true]);
    if (!generation) {
      scopedAuthoredView(body).byName.get('unknowns')[0].tables[0].headers[1] = 'Display';
      prior = raw; evictParser('physical rows');
    }
  }
});

test('#341 explicit custom raw headers stay mutable without poisoning canonical facts or active scopes', () => {
  const body = `## Unknowns\n\n${unknownTable}\n\n<!-- explicit raw isolation -->\n`;
  const raw = parseReconciliationReferenceView(body), [row] = rowsOf(raw), selection = selected(body, row);
  const home = raw.sections.find((section) => section.slug === 'unknowns');
  home.tables[0].headers[1] = 'Display';
  const publicView = scopedAuthoredView(body, raw);
  assert.equal(scopedSelectionUnknownAuthored(body, selection, raw), false);
  assert.equal(sharedScopedAuthoredSections(body, 'unknowns', raw), scopedAuthoredSections(body, 'unknowns', raw),
    'a supplied noncanonical raw view keeps its explicit interpretation');
  const check = () => {
    assert.equal(scopedSelectionUnknownAuthored(body, selection), true);
    assert.equal(scopedAuthoredView(body), publicView);
    assert.equal(scopedSelectionUnknownAuthored(body, selection, raw), false);
  };
  check(); withScopedDocumentSyntax(body, check); check();
  home.tables[0].headers[1] = 'Question';
  assert.equal(scopedSelectionUnknownAuthored(body, selection, raw), true);
  assert.equal(scopedSelectionUnknownAuthored(body, selection), true);
});

function targetPreflightFixture(t, family) {
  const projectRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'scoped-target-preflight-350-')));
  t.after(() => fs.rmSync(projectRoot, { recursive: true, force: true }));
  const inputId = 'IN-20261120-meeting-350', evidence = `input:${inputId}#extracted-facts/01`;
  const name = family === 'unknown' ? 'unknowns' : 'api candidates';
  const section = name.replaceAll(' ', '-'), key = family === 'unknown' ? 'U-ORIGINAL' : 'GET';
  const editedKey = family === 'unknown' ? 'U-EDITED' : 'POST';
  const headers = family === 'unknown' ? ['ID', 'Question', 'Status']
    : ['Method', 'Path', 'Confidence', 'Gate', 'Tracking', 'Slice Paths'];
  const cells = family === 'unknown' ? [key, 'Original question?', 'open']
    : [key, '/example', 'confirmed', 'active', '-', 'src/api/example.ts'];
  const body = `## ${family === 'unknown' ? 'Unknowns' : 'API Candidates'}\n\n${table(headers, [cells])}\n` +
    `\n<!-- target preflight ${family} -->\n`;
  const md = (fm, content) => `---\n${JSON.stringify(fm)}\n---\n${content}`;
  const file = path.join(projectRoot, 'screen.md');
  const fm = { artifact_id: 'DOC', artifact_type: 'screen-spec', screen_id: 'EXAMPLE-001', domain: 'example', status: 'draft' };
  fs.writeFileSync(file, md(fm, body));
  const inputFile = path.join(projectRoot, `${inputId}.md`);
  fs.writeFileSync(inputFile, md({ input_id: inputId, input_type: 'meeting', source_type: 'meeting',
    source_ref: 'meeting:target-preflight', captured_at: '2026-11-20T00:00:00Z', captured_by: 'test',
    status: 'captured', affected_domains: ['example'], affected_screens: ['EXAMPLE-001'] },
  '## Extracted Facts\n\n- Original fact.\n'));
  const registerFile = path.join(projectRoot, 'register.md'), target = `artifact:DOC#${section}/${key}`;
  fs.writeFileSync(registerFile, md({ reconciliation_contract: 2, review_profile: 'reconcile-stage04-v1',
    structured_since: '2026-11-01T00:00:00Z' },
  `${table(REQUIRED_REGISTER_COLS, [[inputId, 'meeting', 'simple-update', 'partially-reconciled', 'pending',
    'artifact:DOC', '-', '-']])}\n\n## Reconciliation Items\n\n` +
  table(REQUIRED_ITEM_COLS, [[inputId, '01', 'compatible-fact', 'simple-update', 'update', target,
    evidence, 'inherit', 'statement', 'inherit']])));
  const options = () => ({ projectRoot, registerFile, inputArtifacts: [loadInputArtifact(inputFile)],
    targetIndex: buildReconciliationTargetIndex({ docs: [{ file, fm }] }) });
  const selection = { input_id: inputId, items: ['01'], source_refs: [evidence] };
  const prewarm = () => {
    const raw = parseReconciliationReferenceView(body), publicView = scopedAuthoredView(body, raw);
    const publicTable = publicView.byName.get(name)[0].tables[0];
    publicTable.sourceText = publicTable.sourceText.replace(`| ${key} |`, `| ${editedKey} |`);
    publicTable.rows[0][headers[0]] = editedKey;
    return { raw, publicView, publicTable };
  };
  return { body, name, section, key, editedKey, headers, cells, options, selection, prewarm };
}

test('#350 exact target preflight preserves public edits and custom contracts while counting original source rows', (t) => {
  for (const family of ['unknown', 'api']) {
    const f = targetPreflightFixture(t, family), { raw, publicView, publicTable } = f.prewarm();
    const options = f.options(), record = options.targetIndex.artifacts.get('DOC');
    const custom = () => createScopedReferenceResolver(options).authoredContract(`unknown:${f.editedKey}@DOC`);
    if (family === 'unknown') assert.equal(custom().selection.cells[0], f.editedKey);
    assert.equal(sectionExactRowKeyCount(record, f.section, f.key), 1);
    assert.equal(sectionExactRowKeyCount(record, f.section, f.editedKey), 0);
    assert.equal(sectionExactRowKeyCount(record, f.section, f.key.toLowerCase()), 0);
    assert.equal(scopedAuthoredView(f.body), publicView);
    assert.equal(scopedAuthoredView(f.body, raw), publicView);
    assert.equal(publicTable.rows[0][f.headers[0]], f.editedKey);
    assert.match(publicTable.sourceText, new RegExp(f.editedKey));
    assert.equal(sharedScopedAuthoredSections(f.body, f.name, raw)[0].tables[0], publicTable,
      'an explicit custom raw interpretation retains its edited table');
    if (family === 'unknown') {
      assert.equal(custom().selection.cells[0], f.editedKey, 'canonical counting cannot erase legacy public custom contracts');
      assert.throws(() => createScopedReferenceResolver(options).authoredContract(`unknown:${f.key}@DOC`), /SW-REF-MISSING/);
    }
  }
});

for (const family of ['unknown', 'api']) test(`#350 ${family} target validation preserves public prewarm and complete source output`, (t) => {
  const f = targetPreflightFixture(t, family);
  const expected = createScopedSourceResolver(f.options()).source(f.selection);
  const { raw, publicView, publicTable } = f.prewarm();
  // A new target-index record forces actual v2 raw-row preflight rather than a
  // prior record's cached count. The source resolver performs real register,
  // input, metadata and exact target resolution around that validation.
  const actual = createScopedSourceResolver(f.options()).source(f.selection);
  assert.deepEqual(actual, expected);
  assert.equal(actual.groups[0].effects[0].target.selection.cells[0], f.key);
  assert.equal(scopedAuthoredView(f.body), publicView);
  assert.equal(scopedAuthoredView(f.body, raw), publicView);
  assert.equal(publicTable.rows[0][f.headers[0]], f.editedKey);
  assert.match(publicTable.sourceText, new RegExp(f.editedKey));
});

for (const change of ['remove section', 'move section', 'splice replacement', 'deep copied replacement', 'add section']) {
  test(`#360 mutable raw ${change} keeps each current section with its own metadata and tables`, () => {
    const body = `## API Candidates\n\n${table(['Method', 'Path'], [['GET', '/items']])}\n\n` +
      `## Unknowns\n\n${unknownTable}\n\n## Notes\n\nUnrelated notes.\n\n<!-- ${change} -->`;
    const raw = parseReconciliationReferenceView(body), [preamble, api, unknown, notes] = raw.sections;
    const canonical = sharedScopedAuthoredSections(body, 'unknowns');
    scopedAuthoredView(body, raw);
    if (change === 'remove section') raw.sections.splice(1, 1);
    if (change === 'move section') raw.sections.push(...raw.sections.splice(1, 1));
    if (change === 'splice replacement') raw.sections.splice(1, 1, { ...unknown, title: 'Replacement Unknowns', slug: 'replacement-unknowns' });
    if (change === 'deep copied replacement') raw.sections.splice(1, 1,
      { ...structuredClone(unknown), title: 'Copied Unknowns', slug: 'copied-unknowns' });
    if (change === 'add section') raw.sections.splice(2, 0, { ...notes, title: 'Additional Notes', slug: 'additional-notes' });
    const current = scopedAuthoredView(body, raw);
    assert.deepEqual(current.sections.slice(1).map(({ title, slug }) => ({ title, slug })),
      raw.sections.filter((section) => section !== preamble).map(({ title, slug }) => ({ title, slug })),
      'the current raw section order and metadata are authoritative');
    for (const [name, source] of [['unknowns', unknown], ['notes', notes]]) {
      const home = scopedAuthoredSections(body, name, raw).find((section) => section.slug === source.slug);
      assert.equal(home.title, source.title);
      assert.deepEqual(home.tableNodes, source.tableNodes);
      assert.deepEqual(home.tables, source.tables);
    }
    const apiHomes = scopedAuthoredSections(body, 'api candidates', raw);
    if (['remove section', 'splice replacement', 'deep copied replacement'].includes(change)) assert.deepEqual(apiHomes, []);
    else assert.equal(apiHomes[0].tables[0], api.tables[0]);
    if (['splice replacement', 'deep copied replacement'].includes(change)) {
      const homes = scopedAuthoredSections(body, 'unknowns', raw);
      assert.equal(homes.length, 2);
      assert.deepEqual(homes[0].tables, raw.sections[1].tables);
      assert.deepEqual(homes[0].tableNodes, raw.sections[1].tableNodes);
    }
    if (change === 'add section') assert.equal(scopedAuthoredSections(body, 'notes', raw).length, 2);
    current.sections.find((section) => section.slug === 'notes').title = 'Public edit';
    assert.equal(scopedAuthoredView(body, raw), current, 'an unchanged raw list preserves direct authored edits');
    assert.equal(scopedAuthoredSections(body, 'notes', raw).find((section) => section.slug === 'notes').title, 'Public edit');
    assert.equal(sharedScopedAuthoredSections(body, 'unknowns'), canonical);
    assert.equal(canonical[0].tables[0].headers[1], 'Question');
  });
}

test('#360 empty custom sections and unused revoked table containers do not fail cache eligibility', () => {
  const body = '## Notes\n\nUnrelated notes.\n\n## Empty\n';
  const raw = parseReconciliationReferenceView(body), notes = raw.sections.find((section) => section.slug === 'notes');
  const revoked = Proxy.revocable([], {}); revoked.revoke();
  notes.tables = revoked.proxy;
  const before = scopedAuthoredSections(body, 'notes', raw);
  assert.equal(before[0].title, 'Notes'); assert.deepEqual(before[0].tables, []);
  raw.sections.splice(1, 1);
  assert.deepEqual(scopedAuthoredSections(body, 'notes', raw), []);
  assert.equal(scopedAuthoredSections(body, 'empty', raw)[0].title, 'Empty');
  for (const fields of [{}, { text: '' }]) {
    raw.sections.push({ title: 'Added Empty', slug: 'added-empty', nodes: [], tableNodes: [], tables: [], ...fields });
    const added = scopedAuthoredSections(body, 'added empty', raw);
    assert.equal(added.length, 1); assert.equal(added[0].title, 'Added Empty');
    assert.deepEqual(added[0].tables, []);
    raw.sections.pop();
  }
  raw.sections.length = 0;
  assert.deepEqual(scopedAuthoredView(body, raw).sections.slice(1), []);
  assert.equal(sharedScopedAuthoredSections(body, 'notes')[0].title, 'Notes');
});

test('#360 an unused raw tables getter is never called by build or cache eligibility', () => {
  const body = '## Notes\n\nNo table consumes the custom container.\n';
  const raw = parseReconciliationReferenceView(body);
  let calls = 0;
  Object.defineProperty(raw.sections[1], 'tables', { get() { calls += 1; throw new Error('unused tables getter'); } });
  for (let index = 0; index < 2; index += 1) assert.deepEqual(scopedAuthoredSections(body, 'notes', raw)[0].tables, []);
  assert.equal(calls, 0);
});

test('#360 empty literal and formatted homes keep physical identity through removal, reinsertion and node-array replacement', () => {
  const body = '## Unknowns\n\n## **Unknowns**\n\n## Notes\n\nUnrelated prose.\n';
  const raw = parseReconciliationReferenceView(body), literal = raw.sections[1], formatted = raw.sections[2];
  const literalNodes = literal.nodes;
  assert.deepEqual(literal.nodes, formatted.nodes, 'both empty homes have the same public node values');
  assert.equal(scopedAuthoredSections(body, 'unknowns', raw).length, 2);
  raw.sections.splice(1, 1);
  assert.deepEqual(scopedAuthoredSections(body, 'unknowns', raw), [], 'the formatted heading cannot create a literal authoring home');
  assert.equal(scopedAuthoredSections(body, '**unknowns**', raw).length, 1);
  raw.sections.push(literal);
  assert.equal(scopedAuthoredSections(body, 'unknowns', raw).length, 2, 'reinsertion restores duplicate-slug ambiguity');
  literal.nodes = formatted.nodes;
  assert.deepEqual(scopedAuthoredSections(body, 'unknowns', raw), [], 'equal empty values cannot hide a changed source array');
  literal.nodes = literalNodes;
  assert.equal(scopedAuthoredSections(body, 'unknowns', raw).length, 2);
  assert.equal(sharedScopedAuthoredSections(body, 'unknowns').length, 2);
});

test('#360 current raw sections preserve GENERATED heading continuation without resurrecting a removed home', () => {
  const second = table(['ID', 'Question'], [['U-TWO', 'Second question?']]);
  const body = `## API Candidates\n\n${table(['Method', 'Path'], [['GET', '/items']])}\n\n` +
    `## Unknowns\n\n${unknownTable}\n\n<!-- GENERATED:START summary -->\n\n## Summary\n\n${unknownTable}\n\n` +
    `<!-- GENERATED:END summary -->\n\n${second}\n\n## Notes\n\nRetained notes.\n`;
  const raw = parseReconciliationReferenceView(body), expected = sharedScopedAuthoredSections(body, 'unknowns');
  assert.equal(expected[0].tables.length, 2);
  assert.deepEqual(scopedAuthoredSections(body, 'unknowns', raw), expected);
  raw.sections.splice(raw.sections.findIndex((section) => section.slug === 'api-candidates'), 1);
  assert.deepEqual(scopedAuthoredSections(body, 'unknowns', raw), expected);
  assert.deepEqual(scopedAuthoredSections(body, 'summary', raw), []);
  raw.sections.splice(raw.sections.findIndex((section) => section.slug === 'unknowns'), 1);
  assert.deepEqual(scopedAuthoredSections(body, 'unknowns', raw), [], 'a retained generated chunk is not a new authoring home');
  assert.equal(scopedAuthoredSections(body, 'notes', raw)[0].title, 'Notes');
  assert.equal(sharedScopedAuthoredSections(body, 'unknowns'), expected);
});

test('#360 editing a raw node array keeps its physical heading filter; replacing that array selects the new source', () => {
  const body = `## API Candidates\n\n${table(['Method', 'Path'], [['GET', '/items']])}\n\n## Unknowns\n\n${unknownTable}\n`;
  const raw = parseReconciliationReferenceView(body), [, api, unknown] = raw.sections;
  scopedAuthoredView(body, raw);
  api.nodes.splice(0, api.nodes.length, ...unknown.nodes);
  api.tableNodes.splice(0, api.tableNodes.length, ...unknown.tableNodes);
  api.tables.splice(0, api.tables.length, ...unknown.tables);
  assert.deepEqual(scopedAuthoredSections(body, 'api candidates', raw)[0].tables, [],
    'an Unknown table is not authored under the original API heading');
  api.nodes = unknown.nodes; api.title = 'Copied Unknowns'; api.slug = 'copied-unknowns';
  assert.deepEqual(scopedAuthoredSections(body, 'api candidates', raw), []);
  const homes = scopedAuthoredSections(body, 'unknowns', raw);
  assert.equal(homes.length, 2, 'two current entries remain two homes even when they share one physical table');
  assert.deepEqual(homes.map((home) => [home.title, home.slug, home.tables.length]),
    [['Copied Unknowns', 'copied-unknowns', 1], ['Unknowns', 'unknowns', 1]]);
});

test('#360 full raw deep copies preserve empty formatted and literal source homes', () => {
  for (const body of ['## **Unknowns**\n', '## Unknowns\n\n## **Unknowns**\n',
    '## Unknowns\n\n## **Unknowns**\n\n## Notes\nRetained notes.\n']) {
    const raw = parseReconciliationReferenceView(body);
    const expected = scopedAuthoredView(body, raw).sections.map(({ name, title, slug }) => ({ name, title, slug }));
    const expectedHomes = scopedAuthoredSections(body, 'unknowns', raw).length;
    const copy = structuredClone(raw);
    assert.deepEqual(scopedAuthoredView(body, copy).sections.map(({ name, title, slug }) => ({ name, title, slug })), expected);
    assert.equal(scopedAuthoredSections(body, 'unknowns', copy).length, expectedHomes,
      'a formatted heading cannot become a literal authoring home after copying');
  }
});

test('#360 raw deep copies can delete nonempty homes without losing remaining source identity', () => {
  const body = `## API Candidates\n\n${table(['Method', 'Path'], [['GET', '/items']])}\n\n` +
    `## Unknowns\n\n${unknownTable}\n\n## Notes\nRetained notes.\n`;
  const raw = structuredClone(parseReconciliationReferenceView(body));
  scopedAuthoredView(body, raw);
  raw.sections.splice(1, 1);
  assert.deepEqual(scopedAuthoredSections(body, 'api candidates', raw), []);
  assert.equal(scopedAuthoredSections(body, 'unknowns', raw)[0].tables[0].headers[1], 'Question');
  assert.equal(scopedAuthoredSections(body, 'notes', raw)[0].title, 'Notes');
  raw.sections.push(...raw.sections.splice(1, 1));
  assert.deepEqual(scopedAuthoredView(body, raw).sections.slice(1).map((home) => home.slug), ['notes', 'unknowns']);
});

test('#360 ambiguous empty sources in partial or reordered raw deep copies fail explicitly', () => {
  const body = '## Unknowns\n\n## **Unknowns**\n\n## Notes\nRetained notes.\n';
  for (const change of [(sections) => sections.splice(1, 1),
    (sections) => sections.splice(1, 0, ...sections.splice(3, 1))]) {
    const original = parseReconciliationReferenceView(body), copy = structuredClone(original);
    assert.equal(scopedAuthoredSections(body, 'unknowns', copy).length, 2);
    change(copy.sections);
    assert.throws(() => scopedAuthoredView(body, copy), /empty custom section requires unambiguous native source context/);
    change(original.sections);
    assert.equal(scopedAuthoredSections(body, 'notes', original)[0].title, 'Notes',
      'source-preserving mutable views do not inherit the context-loss restriction');
  }
});

test('#360 empty source recovery tracks raw text changes without eligibility getter calls', () => {
  const body = '## **Unknowns**\n', raw = structuredClone(parseReconciliationReferenceView(body));
  assert.deepEqual(scopedAuthoredSections(body, 'unknowns', raw), []);
  raw.sections[1].text = 'No matching native empty extent.';
  assert.throws(() => scopedAuthoredView(body, raw), /empty custom section requires unambiguous native source context/);
  let reads = 0;
  Object.defineProperty(raw.sections[1], 'text', { get() { reads += 1; return ''; } });
  for (let call = 1; call <= 2; call += 1) {
    assert.deepEqual(scopedAuthoredSections(body, 'unknowns', raw), []);
    assert.equal(reads, call, 'only the actual source recovery reads its text once');
  }
});

for (const kind of ['accessor', 'proxy']) test(`#360 active authored scope does not reuse a ${kind} raw wrapper`, () => {
  const body = `## Unknowns\n\n${unknownTable}\n\n<!-- active ${kind} -->`;
  withScopedDocumentSyntax(body, (raw) => {
    const active = scopedAuthoredView(body, raw);
    active.byName.get('unknowns')[0].title = 'Edited active view';
    let reads = 0;
    const custom = kind === 'accessor' ? {
      get tree() { reads += 1; return raw.tree; },
      get sections() { reads += 1; return raw.sections; },
    } : new Proxy(raw, { get(target, key, receiver) {
      if (key === 'tree' || key === 'sections') reads += 1;
      return Reflect.get(target, key, receiver);
    } });
    for (let call = 1; call <= 2; call += 1) {
      const built = scopedAuthoredView(body, custom);
      assert.notEqual(built, active, 'fixed getter values cannot certify the active cache');
      assert.equal(built.byName.get('unknowns')[0].title, 'Unknowns');
      assert.equal(reads, call * 2, 'only the actual build reads tree and sections once each');
      assert.equal(scopedAuthoredView(body), active);
    }
  });
});

function nestedRawList(label) {
  const body = `## Notes\n\n- One (${label})\n- Two\n`;
  const raw = parseReconciliationReferenceView(body), notes = raw.sections[1];
  return { body, raw, notes, original: notes.nodes[0] };
}

for (const kind of ['children getter', 'node proxy', 'child index accessor', 'child array proxy', 'child iterator']) {
  test(`#364 current nested ${kind} is consumed only by the actual authored build`, () => {
    const { body, raw, notes, original } = nestedRawList(kind);
    const canonical = sharedScopedAuthoredSections(body, 'notes');
    let count = 1, reads = 0, probes = 0;
    const forbiddenProbe = () => { probes += 1; throw new Error('eligibility executed a proxy trap'); };
    const children = () => { reads += 1; return original.children.slice(0, count); };
    if (kind === 'children getter') notes.nodes[0] = { ...original, get children() { return children(); } };
    if (kind === 'node proxy') notes.nodes[0] = new Proxy({ ...original }, {
      get(target, key, receiver) { return key === 'children' ? children() : Reflect.get(target, key, receiver); },
      getOwnPropertyDescriptor: forbiddenProbe, getPrototypeOf: forbiddenProbe, ownKeys: forbiddenProbe,
    });
    if (kind === 'child index accessor') {
      const items = [];
      Object.defineProperty(items, 0, { get() { reads += 1; return original.children[count - 1]; } });
      notes.nodes[0] = { ...original, children: items };
    }
    if (kind === 'child array proxy') notes.nodes[0] = { ...original,
      children: new Proxy([...original.children], {
        get(target, key, receiver) {
          if (key === Symbol.iterator) return function* () { yield* children(); };
          return Reflect.get(target, key, receiver);
        },
        getOwnPropertyDescriptor: forbiddenProbe, getPrototypeOf: forbiddenProbe, ownKeys: forbiddenProbe,
      }),
    };
    if (kind === 'child iterator') {
      const items = [...original.children];
      items[Symbol.iterator] = function* () { yield* children(); };
      notes.nodes[0] = { ...original, children: items };
    }
    let previous;
    for (count = 1; count <= 2; count += 1) {
      const view = scopedAuthoredView(body, raw), home = view.byName.get('notes')[0];
      const expected = kind === 'child index accessor' ? [original.children[count - 1]] : original.children.slice(0, count);
      assert.deepEqual(home.bulletNodes, expected);
      if (previous) assert.notEqual(view, previous);
      assert.equal(reads, count, 'one actual list traversal per build; eligibility must not execute it');
      assert.equal(probes, 0);
      previous = view;
    }
    assert.equal(sharedScopedAuthoredSections(body, 'notes'), canonical);
    assert.equal(canonical[0].bulletNodes.length, 2);
  });
}

test('#364 a current raw tree children getter can remove an API table without replacing its wrapper', () => {
  const body = `## API Candidates\n\n${table(['Method', 'Path'], [['GET', '/nested-tree']])}\n`;
  const raw = parseReconciliationReferenceView(body), nativeTree = raw.tree, api = raw.sections[1];
  const canonical = sharedScopedAuthoredSections(body, 'api candidates');
  let includeTable = true, reads = 0;
  raw.tree = { ...nativeTree, get children() {
    reads += 1;
    return nativeTree.children.filter((node) => includeTable || node !== api.tableNodes[0]);
  } };
  assert.equal(scopedAuthoredSections(body, 'api candidates', raw)[0].tables.length, 1);
  assert.equal(reads, 1, 'the actual authored traversal reads once; an ineligible build needs no cache-size accounting');
  includeTable = false;
  assert.equal(scopedAuthoredSections(body, 'api candidates', raw)[0].tables.length, 0);
  assert.equal(reads, 2, 'the subsequent actual build reads once; eligibility contributes no access');
  assert.equal(sharedScopedAuthoredSections(body, 'api candidates'), canonical);
  assert.equal(canonical[0].tables.length, 1);
});

for (const kind of ['data', 'accessor', 'proxy']) test(`#364 nested position ${kind} changes invalidate physical table membership`, () => {
  const body = `## API Candidates\n\n${table(['Method', 'Path'], [['GET', `/nested-position-${kind}`]])}\n`;
  const raw = parseReconciliationReferenceView(body), api = raw.sections[1], native = api.nodes[0];
  const canonical = sharedScopedAuthoredSections(body, 'api candidates');
  let offset = native.position.start.offset, reads = 0, probes = 0;
  let start = { ...native.position.start };
  if (kind === 'accessor') Object.defineProperty(start, 'offset', { get() { reads += 1; return offset; } });
  if (kind === 'proxy') start = new Proxy(start, {
    get(target, key, receiver) {
      if (key === 'offset') { reads += 1; return offset; }
      return Reflect.get(target, key, receiver);
    },
    getOwnPropertyDescriptor() { probes += 1; throw new Error('eligibility inspected a proxy position'); },
    getPrototypeOf() { probes += 1; throw new Error('eligibility inspected a proxy position'); },
  });
  const current = { ...native, position: { ...native.position, start } };
  api.nodes[0] = current; api.tableNodes[0] = current;
  assert.equal(scopedAuthoredSections(body, 'api candidates', raw)[0].tables.length, 1);
  if (kind !== 'data') assert.equal(reads, 4, 'the actual build checks its source key and retained range');
  offset += 1;
  if (kind === 'data') start.offset = offset;
  assert.equal(scopedAuthoredSections(body, 'api candidates', raw)[0].tables.length, 0);
  if (kind !== 'data') assert.equal(reads, 6,
    'a mismatched physical key needs two reads and skips retained-range checks; eligibility adds no calls');
  assert.equal(probes, 0);
  assert.equal(sharedScopedAuthoredSections(body, 'api candidates'), canonical);
  assert.equal(canonical[0].tables.length, 1);
});

test('#364 a frozen custom node still observes its mutable child array membership', () => {
  const { body, raw, notes, original } = nestedRawList('frozen wrapper');
  const children = original.children.slice(0, 1);
  notes.nodes[0] = Object.freeze({ ...original, children });
  const first = scopedAuthoredView(body, raw);
  first.byName.get('notes')[0].title = 'Edited public home';
  assert.equal(scopedAuthoredView(body, raw), first, 'unchanged ordinary custom syntax preserves public edits');
  children.push(original.children[1]);
  const second = scopedAuthoredView(body, raw);
  assert.notEqual(second, first);
  assert.deepEqual(second.byName.get('notes')[0].bulletNodes, original.children);
  children.splice(0, 1);
  const third = scopedAuthoredView(body, raw);
  assert.notEqual(third, second);
  assert.deepEqual(third.byName.get('notes')[0].bulletNodes, [original.children[1]]);
});

test('#364 plain mutable descendant type changes update the derived bullet list', () => {
  const { body, raw, notes, original } = nestedRawList('mutable node type');
  const item = { ...original.children[0] };
  notes.nodes[0] = { ...original, children: [item] };
  const first = scopedAuthoredView(body, raw);
  assert.equal(first.byName.get('notes')[0].bulletNodes.length, 1);
  item.type = 'paragraph';
  const second = scopedAuthoredView(body, raw);
  assert.notEqual(second, first);
  assert.deepEqual(second.byName.get('notes')[0].bulletNodes, []);
  item.type = 'listItem';
  assert.deepEqual(scopedAuthoredSections(body, 'notes', raw)[0].bulletNodes, [item]);
});

test('#364 unchanged native and plain copied raw preserve public edits and shared table DTOs', () => {
  for (const copied of [false, true]) {
    const body = `## Unknowns\n\n${unknownTable}\n\n<!-- unchanged custom raw ${copied} -->\n`;
    const parsed = parseReconciliationReferenceView(body), raw = copied ? structuredClone(parsed) : parsed;
    const canonical = sharedScopedAuthoredSections(body, 'unknowns');
    const view = scopedAuthoredView(body, raw), home = view.byName.get('unknowns')[0];
    home.title = 'Edited public home'; raw.sections[1].tables[0].headers[1] = 'Display';
    assert.equal(scopedAuthoredView(body, raw), view);
    assert.equal(home.title, 'Edited public home');
    assert.equal(home.tables[0], raw.sections[1].tables[0]);
    assert.equal(home.tables[0].headers[1], 'Display');
    assert.equal(sharedScopedAuthoredSections(body, 'unknowns'), canonical);
    assert.equal(canonical[0].tables[0].headers[1], 'Question');
  }
});

for (const kind of ['override', 'getter']) test(`#364 heading child map ${kind} is executed only by the actual build`, () => {
  const body = `## Notes\n\nMap ${kind} fixture.\n`;
  const raw = parseReconciliationReferenceView(body), native = raw.tree.children[0];
  const children = [...native.children], heading = { ...native, children };
  raw.tree = { ...raw.tree, children: [heading, ...raw.tree.children.slice(1)] };
  const canonical = sharedScopedAuthoredSections(body, 'notes');
  let blocked = false, calls = 0, reads = 0;
  function map(callback) {
    calls += 1;
    if (blocked) throw new Error('current heading map');
    return Array.prototype.map.call(this, callback);
  }
  if (kind === 'override') children.map = map;
  else Object.defineProperty(children, 'map', { get() { reads += 1; return map; } });
  assert.equal(scopedAuthoredSections(body, 'notes', raw)[0].title, 'Notes');
  assert.equal(calls, 1);
  if (kind === 'getter') assert.equal(reads, 1);
  blocked = true;
  assert.throws(() => scopedAuthoredView(body, raw), /current heading map/);
  assert.equal(calls, 2, 'eligibility must not probe a custom map before the actual build');
  if (kind === 'getter') assert.equal(reads, 2);
  assert.equal(sharedScopedAuthoredSections(body, 'notes'), canonical);
});

for (const kind of ['data', 'getter']) test(`#364 heading image alt ${kind} changes are not hidden by empty-source reuse`, () => {
  const body = `## Notes\n\n## ![Other](image-${kind}.svg)\n\n`;
  const raw = structuredClone(parseReconciliationReferenceView(body));
  const image = raw.tree.children[1].children[0], canonical = sharedScopedAuthoredSections(body, 'notes');
  let alt = image.alt, reads = 0;
  if (kind === 'getter') Object.defineProperty(image, 'alt', { get() { reads += 1; return alt; } });
  assert.equal(scopedAuthoredSections(body, 'notes', raw).length, 1);
  if (kind === 'getter') assert.equal(reads, 1);
  alt = 'Notes';
  if (kind === 'data') image.alt = alt;
  assert.throws(() => scopedAuthoredView(body, raw), /empty custom section requires unambiguous native source context/,
    'the current heading labels make copied empty sources ambiguous');
  if (kind === 'getter') assert.equal(reads, 2, 'only source interpretation consumes the current image alt');
  assert.equal(sharedScopedAuthoredSections(body, 'notes'), canonical);
  assert.equal(canonical.length, 1);
});

test('#364 child array constructor species is consumed only by each actual row slice', () => {
  const body = `## API Candidates\n\n${table(['Method', 'Path'], [['GET', '/constructor-species']])}\n`;
  const raw = structuredClone(parseReconciliationReferenceView(body));
  const native = raw.sections[1].tableNodes[0], row = native.children[1];
  const canonical = sharedScopedAuthoredSections(body, 'api candidates');
  let includeRows = true, reads = 0;
  Object.defineProperty(native.children, 'constructor', { get() {
    reads += 1;
    return { [Symbol.species]: class extends Array {
      [Symbol.iterator]() { return includeRows ? super[Symbol.iterator]() : [][Symbol.iterator](); }
    } };
  } });
  const first = scopedAuthoredView(body, raw), before = first.tableSections.has(row);
  includeRows = false;
  const second = scopedAuthoredView(body, raw), after = second.tableSections.has(row), warmReads = reads;
  // The current custom traversal must agree with a forced fresh build without
  // requiring the caller to replace a tree or section wrapper themselves.
  raw.sections = [...raw.sections];
  const fresh = scopedAuthoredView(body, raw).tableSections.has(row);
  assert.deepEqual({ before, after, fresh, same: first === second, warmReads, reads },
    { before: true, after: false, fresh: false, same: false, warmReads: 2, reads: 3 },
    'each actual slice consumes constructor once; eligibility must neither call it nor hide its current result');
  assert.equal(sharedScopedAuthoredSections(body, 'api candidates'), canonical);
  assert.equal(canonical[0].tables.length, 1);
});

test('#365 copying only section nodes preserves its physical raw table node and DTO', () => {
  const body = `## Unknowns\n\n${unknownTable}\n\n## Notes\n\nUnrelated notes.\n`;
  const raw = parseReconciliationReferenceView(body), unknown = raw.sections[1];
  const canonical = sharedScopedAuthoredSections(body, 'unknowns');
  const originalNode = unknown.tableNodes[0], originalTable = unknown.tables[0];
  assert.equal(scopedAuthoredSections(body, 'unknowns', raw)[0].tables.length, 1);
  unknown.nodes = structuredClone(unknown.nodes);
  assert.notEqual(unknown.nodes[0], originalNode);
  assert.deepEqual(unknown.nodes[0].position, originalNode.position);
  const home = scopedAuthoredSections(body, 'unknowns', raw)[0];
  assert.deepEqual(home.tables, [originalTable]);
  assert.equal(home.tables[0], originalTable, 'a node copy does not clone or replace the current raw table DTO');
  assert.equal(home.tableNodes[0], originalNode, 'the matched raw member remains the source representative');
  assert.equal(scopedSelectionUnknownAuthored(body, selected(body, originalNode.children[1]), raw), true);
  unknown.tableNodes.length = 0; unknown.tables.length = 0;
  assert.deepEqual(scopedAuthoredSections(body, 'unknowns', raw)[0].tables, [],
    'physical matching cannot resurrect a table removed from the current raw membership');
  assert.equal(sharedScopedAuthoredSections(body, 'unknowns'), canonical);
  assert.equal(canonical[0].tables.length, 1);
});

test('#365 clearing nonempty Notes nodes preserves its source and unrelated Unknowns', () => {
  const body = `## Unknowns\n\n${unknownTable}\n\n## Notes\n\nOriginal prose.\n\n- Original bullet.\n`;
  const raw = parseReconciliationReferenceView(body), notes = raw.sections[2];
  const canonical = sharedScopedAuthoredSections(body, 'unknowns');
  const before = scopedAuthoredSections(body, 'notes', raw)[0], originalText = notes.text;
  assert.ok(before.nodes.length > 0); assert.equal(before.bulletNodes.length, 1);
  notes.nodes = [];
  assert.equal(scopedAuthoredSections(body, 'unknowns', raw)[0].tables.length, 1);
  const after = scopedAuthoredSections(body, 'notes', raw)[0];
  assert.deepEqual({ title: after.title, slug: after.slug, name: after.name, text: after.text },
    { title: 'Notes', slug: 'notes', name: 'notes', text: originalText });
  assert.deepEqual(after.nodes, []); assert.deepEqual(after.bulletNodes, []); assert.deepEqual(after.tables, []);
  assert.equal(sharedScopedAuthoredSections(body, 'unknowns'), canonical);
});

test('#365 copied equal-cell tables retain GENERATED and authored physical boundaries', () => {
  const body = `## Unknowns\n\n<!-- GENERATED:START summary -->\n\n${unknownTable}\n\n` +
    `<!-- GENERATED:END summary -->\n\n${unknownTable}\n`;
  const raw = parseReconciliationReferenceView(body), unknown = raw.sections[1];
  const [generatedNode, authoredNode] = unknown.tableNodes;
  const canonical = sharedScopedAuthoredSections(body, 'unknowns');
  unknown.nodes = structuredClone(unknown.nodes);
  const home = scopedAuthoredSections(body, 'unknowns', raw)[0];
  assert.equal(home.tables.length, 1);
  assert.equal(home.tables[0], unknown.tables[1]);
  assert.deepEqual(home.tableNodes[0].position, authoredNode.position);
  assert.equal(scopedSelectionUnknownAuthored(body, selected(body, generatedNode.children[1]), raw), false);
  assert.equal(scopedSelectionUnknownAuthored(body, selected(body, authoredNode.children[1]), raw), true);
  unknown.tableNodes.splice(1, 1); unknown.tables.splice(1, 1);
  assert.deepEqual(scopedAuthoredSections(body, 'unknowns', raw)[0].tables, [],
    'an equal-cell generated table cannot supply the removed authored table');
  assert.equal(sharedScopedAuthoredSections(body, 'unknowns'), canonical);
  assert.equal(canonical[0].tables.length, 1);
});

test('#365 physical table matching stays within the current raw section membership', () => {
  const body = `## Unknowns\n\n${unknownTable}\n\n## Other\n\n${unknownTable}\n`;
  const raw = parseReconciliationReferenceView(body), unknown = raw.sections[1], other = raw.sections[2];
  unknown.nodes = structuredClone(unknown.nodes);
  unknown.tableNodes = other.tableNodes; unknown.tables = other.tables;
  const homes = scopedAuthoredView(body, raw).byName;
  assert.deepEqual(homes.get('unknowns')[0].tables, [],
    'equal cells at another source position do not connect to this section\'s copied nodes');
  assert.equal(homes.get('other')[0].tables.length, 1);
});

test('#365 exact table identity wins while a detached physical match must have one current source', () => {
  const body = `## Unknowns\n\n${unknownTable}\n\n<!-- duplicate physical candidates -->\n`;
  const raw = parseReconciliationReferenceView(body), unknown = raw.sections[1];
  const originalNode = unknown.tableNodes[0], originalTable = unknown.tables[0];
  const duplicateNode = structuredClone(originalNode), duplicateTable = structuredClone(originalTable);
  unknown.tableNodes.push(duplicateNode); unknown.tables.push(duplicateTable);
  const exact = scopedAuthoredSections(body, 'unknowns', raw)[0];
  assert.deepEqual(exact.tableNodes, [originalNode]);
  assert.equal(exact.tables[0], originalTable, 'an exact member is not displaced by another object at the same position');
  unknown.nodes = structuredClone(unknown.nodes);
  assert.throws(() => scopedAuthoredView(body, raw), /ambiguous/i,
    'a detached selector cannot choose between distinct current members at the same physical table');
  unknown.tableNodes.shift(); unknown.tables.shift();
  const unique = scopedAuthoredSections(body, 'unknowns', raw)[0];
  assert.equal(unique.tableNodes[0], duplicateNode); assert.equal(unique.tables[0], duplicateTable);
});

test('#365 original duplicate sections can clear nodes without losing their distinct source and current order', () => {
  const body = `## Notes\n\nIdentical prose.\n\n## Notes\n\nIdentical prose.\n\n## Unknowns\n\n${unknownTable}\n`;
  const raw = parseReconciliationReferenceView(body), [, first, second] = raw.sections;
  assert.equal(first.text, second.text);
  const before = scopedAuthoredSections(body, 'notes', raw);
  const starts = before.map(({ start }) => start);
  first.nodes = [];
  const emptied = scopedAuthoredSections(body, 'notes', raw);
  assert.deepEqual(emptied.map(({ start }) => start), starts);
  assert.deepEqual(emptied[0].nodes, []); assert.deepEqual(emptied[1].nodes, second.nodes);
  assert.equal(scopedAuthoredSections(body, 'unknowns', raw)[0].tables.length, 1);
  raw.sections.push(...raw.sections.splice(1, 1));
  const moved = scopedAuthoredSections(body, 'notes', raw);
  assert.deepEqual(moved.map(({ start }) => start), [...starts].reverse());
  assert.deepEqual(moved[0].nodes, second.nodes); assert.deepEqual(moved[1].nodes, []);
});

test('#365 a detached partial copy still rejects genuinely ambiguous cleared section sources', () => {
  const body = `## Notes\n\nIdentical prose.\n\n## Notes\n\nIdentical prose.\n\n## Unknowns\n\n${unknownTable}\n`;
  const raw = structuredClone(parseReconciliationReferenceView(body));
  raw.sections[1].nodes = []; raw.sections.splice(2, 1);
  assert.throws(() => scopedAuthoredView(body, raw), /unambiguous native source context/,
    'matching title, slug and text cannot identify which of two original homes a detached empty entry represents');
  assert.equal(sharedScopedAuthoredSections(body, 'notes').length, 2);
  assert.equal(sharedScopedAuthoredSections(body, 'unknowns')[0].tables.length, 1);
});

test('#366 a self-replacing tree getter cannot retain its removed API table', () => {
  const headers = ['ID', 'Method', 'Path', 'Confidence', 'Gate', 'Tracking', 'Slice Paths'];
  const body = `## API Candidates\n\n${table(headers, [['chosen', 'GET', '/self-replacing', 'candidate',
    'deferred', 'unknown:U-LATER', 'src/api/**']])}\n`;
  const raw = parseReconciliationReferenceView(body), nativeTree = raw.tree, apiNode = raw.sections[1].tableNodes[0];
  const canonical = sharedReconciliationReferenceView(body), canonicalHomes = sharedScopedAuthoredSections(body, 'api candidates', canonical);
  const tree = { ...nativeTree }; let reads = 0;
  Object.defineProperty(tree, 'children', { configurable: true, enumerable: true, get() {
    reads += 1;
    Object.defineProperty(tree, 'children', { configurable: true, enumerable: true, writable: true,
      value: nativeTree.children.filter((node) => node !== apiNode) });
    return nativeTree.children;
  } });
  raw.tree = tree;
  const first = scopedAuthoredView(body, raw);
  assert.equal(first.byName.get('api candidates')[0].tables.length, 1);
  assert.equal(reads, 1, 'only the actual build invokes the getter before it replaces itself');
  assert.equal(tree.children.includes(apiNode), false);
  const current = scopedAuthoredView(body, raw);
  assert.notEqual(current, first); assert.equal(current.byName.get('api candidates')[0].tables.length, 0);
  current.byName.get('api candidates')[0].title = 'Edited stable public home';
  assert.equal(scopedAuthoredView(body, raw), current, 'an ordinary structure can be reused after a stable rebuild');
  assert.equal(reads, 1);
  assert.equal(sharedScopedAuthoredSections(body, 'api candidates', canonical), canonicalHomes);
});

test('#366 a self-replacing section nodes getter uses its current membership on the next lookup', () => {
  const body = `## Unknowns\n\nIntro.\n\n${unknownTable}\n`;
  const raw = parseReconciliationReferenceView(body), unknown = raw.sections[1], full = unknown.nodes;
  const tables = new Set(unknown.tableNodes), canonical = sharedScopedAuthoredSections(body, 'unknowns');
  let reads = 0;
  Object.defineProperty(unknown, 'nodes', { configurable: true, enumerable: true, get() {
    reads += 1;
    Object.defineProperty(unknown, 'nodes', { configurable: true, enumerable: true, writable: true, value: full });
    return full.filter((node) => !tables.has(node));
  } });
  const first = scopedAuthoredView(body, raw);
  assert.equal(first.byName.get('unknowns')[0].tables.length, 0, 'the first result uses the values the getter returned');
  assert.equal(reads, 1);
  const current = scopedAuthoredView(body, raw);
  assert.notEqual(current, first); assert.equal(current.byName.get('unknowns')[0].tables.length, 1);
  assert.equal(reads, 1, 'eligibility must not invoke a getter to discover its replacement');
  current.byName.get('unknowns')[0].title = 'Edited stable public home';
  assert.equal(scopedAuthoredView(body, raw), current);
  assert.equal(sharedScopedAuthoredSections(body, 'unknowns'), canonical);
});

for (const kind of ['child getter', 'node proxy', 'child iterator']) {
  test(`#366 a self-replacing ${kind} cannot certify the previous authored result`, () => {
    const { body, raw, notes, original } = nestedRawList(`self-replacing ${kind}`);
    const full = original.children, current = { ...original, children: full };
    let reads = 0, probes = 0;
    if (kind === 'child getter') {
      const node = { ...original };
      Object.defineProperty(node, 'children', { configurable: true, enumerable: true, get() {
        reads += 1;
        Object.defineProperty(node, 'children', { configurable: true, enumerable: true, writable: true, value: full });
        return full.slice(0, 1);
      } });
      notes.nodes[0] = node;
    }
    if (kind === 'node proxy') notes.nodes[0] = new Proxy({ ...original }, {
      get(target, key, receiver) {
        if (key !== 'children') return Reflect.get(target, key, receiver);
        reads += 1; notes.nodes[0] = current; return full.slice(0, 1);
      },
      getOwnPropertyDescriptor() { probes += 1; throw new Error('eligibility inspected a self-replacing proxy'); },
      getPrototypeOf() { probes += 1; throw new Error('eligibility inspected a self-replacing proxy'); },
    });
    if (kind === 'child iterator') {
      const children = [...full];
      children[Symbol.iterator] = function* () { reads += 1; delete children[Symbol.iterator]; yield full[0]; };
      notes.nodes[0] = { ...original, children };
    }
    const first = scopedAuthoredView(body, raw);
    assert.deepEqual(first.byName.get('notes')[0].bulletNodes, [full[0]]);
    assert.equal(reads, 1); assert.equal(probes, 0);
    const second = scopedAuthoredView(body, raw);
    assert.notEqual(second, first); assert.deepEqual(second.byName.get('notes')[0].bulletNodes, full);
    assert.equal(reads, 1); assert.equal(probes, 0);
    second.byName.get('notes')[0].title = 'Edited stable public home';
    assert.equal(scopedAuthoredView(body, raw), second);
  });
}

test('#366 an unstable build preserves the prior public prewarm through active and body-only lookups', () => {
  const body = `## Unknowns\n\n${unknownTable}\n\n<!-- unstable cache admission -->\n`;
  const raw = parseReconciliationReferenceView(body), stable = scopedAuthoredView(body, raw);
  stable.byName.get('unknowns')[0].title = 'Edited stable public home';
  const removedTree = { ...raw.tree, children: raw.tree.children.filter((node) => node.type !== 'table') };
  const custom = { sections: raw.sections }; let reads = 0;
  Object.defineProperty(custom, 'tree', { configurable: true, enumerable: true, get() {
    reads += 1;
    Object.defineProperty(custom, 'tree', { configurable: true, enumerable: true, writable: true, value: removedTree });
    return raw.tree;
  } });
  withScopedDocumentSyntax(body, () => {
    assert.equal(scopedAuthoredView(body), stable);
    const first = scopedAuthoredView(body, custom);
    assert.notEqual(first, stable); assert.equal(first.byName.get('unknowns')[0].tables.length, 1);
    assert.equal(first.byName.get('unknowns')[0].title, 'Unknowns');
    assert.equal(scopedAuthoredView(body), stable, 'the active public scope retains its prewarm');
  });
  assert.equal(reads, 1);
  assert.equal(scopedAuthoredView(body), stable, 'the unstable result cannot replace the body cache after the scope ends');
  assert.equal(scopedAuthoredView(body, raw), stable);
  assert.equal(stable.byName.get('unknowns')[0].title, 'Edited stable public home');
});

test('#366 ordinary before and after snapshots must agree when native array work mutates captured metadata', () => {
  const body = '## Notes\n\nOriginal prose for a mid-build metadata change.\n';
  const raw = parseReconciliationReferenceView(body), notes = raw.sections[1];
  const species = Object.getOwnPropertyDescriptor(Array, Symbol.species);
  let calls = 0, first;
  // A native map can consult the constructor after the section fields were
  // captured. The callback restores itself, leaving ordinary data on both
  // sides of the build; only comparing their values can reject stale admission.
  Object.defineProperty(Array, Symbol.species, { configurable: true, get() {
    calls += 1;
    if (calls === 2) {
      notes.title = 'Changed during build';
      Object.defineProperty(Array, Symbol.species, species);
    }
    return Array;
  } });
  try { first = scopedAuthoredView(body, raw); }
  finally { Object.defineProperty(Array, Symbol.species, species); }
  assert.equal(calls, 2);
  assert.equal(first.byName.get('notes')[0].title, 'Notes');
  assert.equal(notes.title, 'Changed during build');
  const current = scopedAuthoredView(body, raw);
  assert.notEqual(current, first);
  assert.equal(current.byName.get('notes')[0].title, 'Changed during build');
  current.byName.get('notes')[0].title = 'Edited stable public home';
  assert.equal(scopedAuthoredView(body, raw), current);
});
