// Public #368 synthetic observations. No production source is instrumented.
// Usage: node scoped-raw-entry-contracts.mjs KIT_ROOT [--check] [--result FRESH_FILE]
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [kitArgument, ...extra] = process.argv.slice(2);
let check = false, resultFile;
for (let index = 0; index < extra.length; index += 1) {
  if (extra[index] === '--check') check = true;
  else if (extra[index] === '--result' && extra[index + 1]) resultFile = path.resolve(extra[++index]);
  else throw new Error(`Unknown or incomplete argument: ${extra[index]}`);
}
if (!kitArgument) throw new Error('Usage: node scoped-raw-entry-contracts.mjs KIT_ROOT [--check] [--result FRESH_FILE]');
if (resultFile) assert.equal(fs.existsSync(resultFile), false, 'use a fresh result path');
const kit = fs.realpathSync(kitArgument);
const load = (name) => import(pathToFileURL(path.join(kit, 'scripts/lib', `${name}.mjs`)));
const { parseReconciliationReferenceView, sharedReconciliationReferenceView } = await load('reconciliation-markdown-ast');
const { scopedAuthoredView, scopedAuthoredSections, sharedScopedAuthoredSections, rememberScopedSelection,
  scopedSelectionUnknownAuthored, withScopedDocumentSyntax } = await load('scoped-work-authored');
const { scopedUnknownHomes } = await load('scoped-work-uncertainty');
const { scopedGraphSelectionRefs, scopedGraphSelectionSpans, createScopedGraphApiRowContextResolver } = await load('scoped-work-graph');
const { createScopedReferenceResolver, createCanonicalScopedReferenceResolver } = await load('scoped-work-refs');
const { createScopedSourceResolver } = await load('scoped-work-sources');
const { loadInputArtifact } = await load('input-artifact');
const { buildReconciliationTargetIndex } = await load('reconciliation-target-index');

const ID = 'RAW-ENTRY-SCREEN', UNKNOWN = `unknown:U-LATER@${ID}`;
const unknown = '| ID | Question | Status |\n|---|---|---|\n| U-LATER | Later API? | open |\n';
const api = '| ID | Method | Path | Confidence | Gate | Tracking | Slice Paths |\n' +
  '|---|---|---|---|---|---|---|\n| chosen | GET | /later | candidate | deferred | unknown:U-LATER | src/api/** |\n';
const generated = '<!-- GENERATED:START summary -->\n\n## Generated Summary\n\nGenerated text.\n\n<!-- GENERATED:END summary -->\n\n';
const bodyFor = (label) => `## API Candidates\n\n${api}\n## Unknowns\n\n${unknown}\n<!-- ${label} -->\n`;
const observe = (read) => { try { return { value: read() }; } catch (error) { return { error: error.message }; } };
const homes = (body, raw) => scopedUnknownHomes(body, raw).map(({ authored, location }) => ({ authored, tables: location.tables.length }));
const selectedRow = (body, raw, slug) => rememberScopedSelection({ type: 'row' }, body,
  [raw.sections.find((entry) => entry.slug === slug).tableNodes[0].children[1]]);
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'scoped-raw-entry-contracts-'));
let sequence = 0;
function fixture(body, section = 'api-candidates') {
  const directory = path.join(root, String(++sequence)); fs.mkdirSync(directory);
  const file = path.join(directory, 'screen.md');
  const fm = { artifact_id: ID, artifact_type: 'screen-spec', screen_id: 'RAW-368', domain: 'raw', status: 'draft' };
  fs.writeFileSync(file, `---\n${JSON.stringify(fm)}\n---\n${body}`);
  const options = { projectRoot: directory, targetIndex: buildReconciliationTargetIndex({ docs: [{ file, fm }] }), inputArtifacts: [] };
  const make = (mode) => mode === 'canonical' ? createCanonicalScopedReferenceResolver(options) : createScopedReferenceResolver(options);
  return { fm, selection: section === null ? null : make('public').contract(`artifact:${ID}#${section}/chosen`).selection, make };
}
function withSpecies(hidden, run) {
  const saved = Object.getOwnPropertyDescriptor(Array, Symbol.species);
  let reads = 0;
  class Produced extends Array {
    [Symbol.iterator]() {
      const empty = hidden === 'all' || (hidden === 'pairs'
        ? Array.isArray(this[0]) && this[0].length === 2 : hidden === 'nodes' ? Boolean(this[0]?.type) : this[0]?.type === 'tableRow');
      return empty ? [][Symbol.iterator]() : super[Symbol.iterator]();
    }
  }
  const restore = () => Object.defineProperty(Array, Symbol.species, saved);
  Object.defineProperty(Array, Symbol.species, { configurable: true, get() { reads += 1; return Produced; } });
  try { return { value: run(restore), reads }; }
  finally { restore(); }
}

const cases = { entries: [], empty: [], added: [], duplicates: [], species: [], cold: [], trackingCold: [],
  fullyColdSyntax: [], fullyColdConsumers: [], resolverEncoding: [], resolverStable: [], mutableMembers: [] };
try {
  for (const family of ['unknown', 'api']) for (const side of ['owner', 'continuation']) {
    const title = family === 'unknown' ? 'Unknowns' : 'API Candidates', content = family === 'unknown' ? unknown : api;
    const body = `## ${title}\n\nIntro.\n\n${side === 'owner' ? content + '\n' : ''}${generated}` +
      `${side === 'continuation' ? content + '\n' : ''}` +
      (family === 'api' ? `## Unknowns\n\n${unknown}` : '## Notes\n\nEnd.\n');
    const f = family === 'api' ? fixture(body, side === 'owner' ? 'api-candidates' : 'generated-summary') : null;
    const name = family === 'unknown' ? 'unknowns' : 'api candidates';
    const canonical = sharedReconciliationReferenceView(body), canonicalHomes = sharedScopedAuthoredSections(body, name, canonical);
    for (const copy of [false, true]) for (const move of [false, true]) {
      const raw = parseReconciliationReferenceView(body);
      const owner = raw.sections.find((entry) => entry.slug === (family === 'unknown' ? 'unknowns' : 'api-candidates'));
      const continuation = raw.sections.find((entry) => entry.slug === 'generated-summary');
      const current = side === 'owner' ? owner : continuation, other = side === 'owner' ? continuation : owner;
      if (copy) current.nodes = structuredClone(current.nodes);
      if (move) {
        other.tableNodes.push(...current.tableNodes); other.tables.push(...current.tables);
        current.tableNodes = []; current.tables = [];
      }
      cases.entries.push({ family, side, copy, move,
        tables: observe(() => scopedAuthoredSections(body, name, raw).map((home) => home.tables.length)),
        consumer: observe(() => family === 'unknown' ? homes(body, raw) : scopedGraphSelectionRefs(body, f.fm, f.selection, raw)),
        canonicalTables: canonicalHomes.map((home) => home.tables.length),
        canonicalReused: sharedScopedAuthoredSections(body, name, canonical) === canonicalHomes });
    }
  }
  const emptyBody = '## Unknowns\n\n## **Unknowns**\n\n## Notes\n\nText.\n';
  for (const text of ['kept', 'omitted', 'undefined', 'null']) {
    const raw = parseReconciliationReferenceView(emptyBody), copy = structuredClone(raw.sections[2]); copy.nodes = [];
    if (text === 'omitted') delete copy.text;
    else if (text !== 'kept') copy.text = text === 'undefined' ? undefined : null;
    raw.sections[2] = copy;
    cases.empty.push({ text, result: observe(() => scopedAuthoredSections(emptyBody, 'unknowns', raw).map(({ name, start }) => ({ name, start }))) });
  }
  for (const text of ['omitted', 'empty']) {
    const raw = parseReconciliationReferenceView(emptyBody), added = { title: 'Extra', slug: 'extra', nodes: [], tableNodes: [], tables: [] };
    if (text === 'empty') added.text = '';
    raw.sections.push(added);
    cases.added.push({ text, result: observe(() => scopedAuthoredSections(emptyBody, 'extra', raw).map(({ name, start }) => ({ name, start }))) });
  }
  for (const kind of ['same', 'different', 'reversed']) for (const copy of [false, true]) {
    const body = `## Unknowns\n\n${unknown}\n<!-- ${kind} ${copy} -->\n`, raw = parseReconciliationReferenceView(body);
    const section = raw.sections[1], node = section.tableNodes[0], dto = section.tables[0];
    const other = kind === 'same' ? dto : { ...dto, headers: ['ID', 'Display', 'Status'] };
    section.tableNodes = [node, node]; section.tables = kind === 'reversed' ? [other, dto] : [dto, other];
    if (copy) section.nodes = structuredClone(section.nodes);
    cases.duplicates.push({ kind, copy, result: observe(() => ({ homes: homes(body, raw),
      sameDto: scopedAuthoredSections(body, 'unknowns', raw)[0].tables[0] === dto })) });
  }
  for (const hidden of ['rows', 'all']) {
    const body = bodyFor(`mutable species ${hidden}`), f = fixture(body);
    const canonical = sharedReconciliationReferenceView(body), canonicalHomes = sharedScopedAuthoredSections(body, 'unknowns', canonical);
    const raw = parseReconciliationReferenceView(body), row = raw.sections[1].tableNodes[0].children[1];
    const stable = scopedAuthoredView(body, parseReconciliationReferenceView(body));
    stable.byName.get('unknowns')[0].title = 'Edited stable home';
    const initial = withSpecies(hidden, () => scopedAuthoredView(body, raw)), first = initial.value;
    const publicAfter = scopedAuthoredView(body), current = scopedAuthoredView(body, raw);
    cases.species.push({ hidden, reads: initial.reads, firstNames: [...first.byName.keys()], firstRow: first.tableSections.has(row),
      reused: current === first, currentRow: current.tableSections.has(row), currentNames: [...current.byName.keys()],
      publicPreserved: publicAfter === stable, publicTitle: publicAfter.byName.get('unknowns')?.[0]?.title ?? null,
      homes: observe(() => homes(body, raw)), tracking: observe(() => scopedGraphSelectionRefs(body, f.fm, f.selection, raw)),
      canonicalReused: sharedScopedAuthoredSections(body, 'unknowns', canonical) === canonicalHomes });
  }
  for (const mode of ['shared', 'body-only']) {
    const body = `## Unknowns\n\n${unknown}\n<!-- cold ${mode} -->\n`, raw = sharedReconciliationReferenceView(body);
    const selection = selectedRow(body, raw, 'unknowns');
    const count = () => mode === 'shared' ? sharedScopedAuthoredSections(body, 'unknowns', raw).length : scopedAuthoredView(body).byName.size;
    const first = withSpecies('all', count);
    cases.cold.push({ mode, first: first.value, reads: first.reads, current: count(),
      homes: observe(() => homes(body, raw)), selected: scopedSelectionUnknownAuthored(body, selection, raw) });
  }
  {
    const body = `## Unknowns\n\n${unknown}\n<!-- selected cold -->\n`, raw = sharedReconciliationReferenceView(body);
    const selection = selectedRow(body, raw, 'unknowns'), read = () => scopedSelectionUnknownAuthored(body, selection, raw);
    const first = withSpecies('all', read);
    cases.selected = { first: first.value, current: read(), default: scopedSelectionUnknownAuthored(body, selection) };
  }
  {
    const body = `## Unknowns\n\n${unknown}\n<!-- active cold -->\n`; sharedReconciliationReferenceView(body);
    const result = withSpecies('all', (restore) => withScopedDocumentSyntax(body, (raw) => {
      const first = scopedAuthoredView(body); restore();
      const current = scopedAuthoredView(body), explicit = scopedAuthoredView(body, raw);
      return { first: first.byName.size, current: current.byName.size, reused: current === first,
        sameExplicit: explicit === current, homes: homes(body, raw) };
    }));
    cases.active = result.value;
  }
  for (const hidden of ['rows', 'all']) {
    const body = bodyFor(`Tracking cold ${hidden}`), raw = sharedReconciliationReferenceView(body);
    const selection = selectedRow(body, raw, 'api-candidates'), fm = { artifact_type: 'screen-spec', artifact_id: ID };
    const read = (view) => scopedGraphSelectionRefs(body, fm, selection, view);
    const first = withSpecies(hidden, () => observe(() => read(raw)));
    cases.trackingCold.push({ hidden, first: first.value, current: observe(() => read(raw)), again: observe(() => read(raw)),
      fresh: observe(() => read(parseReconciliationReferenceView(body))),
      canonicalHomes: sharedScopedAuthoredSections(body, 'api candidates', raw).length });
  }
  for (const mode of ['parser', 'shared raw']) {
    const body = `## Unknowns\n\n${unknown}\n<!-- fully cold syntax ${mode} -->\n`;
    const read = () => mode === 'parser' ? parseReconciliationReferenceView(body) : sharedReconciliationReferenceView(body);
    const first = withSpecies('all', read).value, current = read(), again = read();
    cases.fullyColdSyntax.push({ mode, firstChildren: first.tree.children.length, firstEnd: first.tree.position.end.offset,
      replaced: current.tree !== first.tree, currentHasTable: current.tree.children.some((node) => node.type === 'table'),
      fullSource: current.tree.position.end.offset === body.length, ordinaryTreeReused: again.tree === current.tree,
      ordinaryRawReused: again === current, homes: observe(() => homes(body)) });
  }
  for (const mode of ['shared authored', 'body only', 'unknown homes']) {
    const body = `## Unknowns\n\n${unknown}\n<!-- fully cold consumer ${mode} -->\n`;
    const read = () => mode === 'shared authored' ? sharedScopedAuthoredSections(body, 'unknowns').length
      : mode === 'body only' ? scopedAuthoredView(body).byName.size : scopedUnknownHomes(body).length;
    const first = withSpecies('all', read).value;
    cases.fullyColdConsumers.push({ mode, first, current: read(), again: read(), homes: observe(() => homes(body)) });
  }
  {
    const body = `## Unknowns\n\n${unknown}\n<!-- fully cold active syntax -->\n`;
    let current, currentTree;
    const result = withSpecies('all', (restore) => withScopedDocumentSyntax(body, (raw) => {
      const firstTree = raw.tree, first = scopedAuthoredView(body); restore();
      current = scopedAuthoredView(body); currentTree = sharedReconciliationReferenceView(body).tree;
      return { firstChildren: firstTree.children.length, firstHomes: first.byName.size,
        treeReplaced: currentTree !== firstTree, viewReplaced: current !== first,
        currentHasTable: currentTree.children.some((node) => node.type === 'table'), currentHomes: current.byName.size,
        homes: observe(() => homes(body)) };
    }));
    cases.fullyColdActive = { ...result.value, ordinaryTreeReused: sharedReconciliationReferenceView(body).tree === currentTree,
      ordinaryViewReused: scopedAuthoredView(body) === current };
  }
  {
    const body = `## Unknowns\n\n${unknown}\n<!-- stable syntax species hit -->\n`;
    const raw = sharedReconciliationReferenceView(body), canonical = sharedScopedAuthoredSections(body, 'unknowns', raw);
    const publicView = scopedAuthoredView(body); publicView.byName.get('unknowns')[0].title = 'Edited stable cache';
    const during = withSpecies('all', () => ({ raw: sharedReconciliationReferenceView(body) === raw,
      canonical: sharedScopedAuthoredSections(body, 'unknowns', raw) === canonical, publicView: scopedAuthoredView(body) === publicView }));
    cases.stableHits = { ...during.value, title: publicView.byName.get('unknowns')[0].title, homes: observe(() => homes(body)) };
  }
  {
    const body = bodyFor('mutable table header') + '\n## Notes\n\n| ID | Question |\n|---|---|\n| N-ONE | Non API? |\n';
    const raw = parseReconciliationReferenceView(body), apiHome = raw.sections[1], notes = raw.sections[3];
    const table = structuredClone(apiHome.tableNodes[0]); apiHome.tableNodes = [table];
    apiHome.nodes = apiHome.nodes.map((node) => node.type === 'table' ? table : node);
    const selection = rememberScopedSelection({ type: 'row' }, body, [table.children[1]]);
    const fm = { artifact_id: ID, artifact_type: 'screen-spec' }, read = (view) => scopedGraphSelectionRefs(body, fm, selection, view);
    const initial = observe(() => read(raw)), before = scopedAuthoredView(body, raw);
    table.children[0] = notes.tableNodes[0].children[0];
    cases.mutableHeader = { initial, viewRebuilt: scopedAuthoredView(body, raw) !== before,
      warm: observe(() => read(raw)), fresh: observe(() => read(structuredClone(raw))) };
  }
  for (const mode of ['canonical', 'public']) for (const stable of [false, true]) {
    const body = `## Unknowns\n\n${unknown}\n<!-- resolver encoding ${mode} ${stable} -->\n`, f = fixture(body, null);
    sharedScopedAuthoredSections(body, 'unknowns', sharedReconciliationReferenceView(body)); scopedAuthoredView(body);
    const resolver = f.make(mode), read = (refs) => {
      const { ref, selection } = refs.authoredContract(UNKNOWN); return { ref, selection };
    };
    if (stable) {
      const other = f.make(mode), expected = observe(() => read(resolver)); read(other);
      const during = withSpecies('pairs', () => ({ same: observe(() => read(resolver)), other: observe(() => read(other)) }));
      cases.resolverStable.push({ mode, reads: during.reads, expected, ...during.value, after: observe(() => read(resolver)) });
    } else {
      const first = withSpecies('pairs', () => observe(() => read(resolver)));
      cases.resolverEncoding.push({ mode, reads: first.reads, first: first.value,
        sameResolver: observe(() => read(resolver)), newResolver: observe(() => read(f.make(mode))) });
    }
  }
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
    const read = (view) => scopedGraphSelectionRefs(body, {}, structuredClone(selection), view), first = observe(() => read(raw));
    if (removed === 'definition') raw.tree.children = raw.tree.children.filter((node) => node.type !== 'definition');
    else if (removed === 'section table') section.tableNodes = [];
    else if (removed === 'section') raw.sections.splice(raw.sections.indexOf(section), 1);
    else table.children.pop();
    const result = { removed, first, warm: observe(() => read(raw)), fresh: observe(() => read(structuredClone(raw))) };
    if (removed === 'section') result.notes = observe(() => scopedGraphSelectionRefs(body, {}, { type: 'section', section: 'notes' }, raw));
    cases.mutableMembers.push(result);
  }
  {
    const headers = ['ID', 'Method', 'Path', 'Confidence', 'Gate', 'Tracking', 'Slice Paths'];
    const cells = ['chosen', 'GET', '/one', 'confirmed', 'active', '-', 'src/api/**'], candidate = { headers, cells };
    const body = `## API Candidates\n\n| ${headers.join(' | ')} |\n|${headers.map(() => '---').join('|')}|\n| ${cells.join(' | ')} |\n`;
    const batch = createScopedGraphApiRowContextResolver(body), first = withSpecies('all', () => observe(() => batch(candidate)));
    cases.apiBatch = { reads: first.reads, first: first.value, same: observe(() => batch(candidate)),
      fresh: observe(() => createScopedGraphApiRowContextResolver(body)(candidate)) };
  }
  {
    const directory = path.join(root, String(++sequence)); fs.mkdirSync(directory);
    const id = 'IN-20260101-meeting-001';
    const body = '## Extracted Facts\n- First actual fact.\n- Second actual fact.\n\n## Notes\nUnrelated.\n';
    const fm = { input_id: id, input_type: 'meeting', source_type: 'meeting', source_ref: 'meeting:raw-contract-fixture',
      captured_at: '2026-01-01T00:00:00Z', captured_by: 'test', status: 'captured',
      affected_domains: ['raw'], affected_screens: ['RAW-368'] };
    const file = path.join(directory, `${id}.md`); fs.writeFileSync(file, `---\n${JSON.stringify(fm)}\n---\n\n${body}`);
    const options = { projectRoot: directory, targetIndex: buildReconciliationTargetIndex({ docs: [] }), inputArtifacts: [loadInputArtifact(file)] };
    const resolver = createScopedSourceResolver(options), read = (current) => {
      const { anchor } = current.evidence(`input:${id}#extracted-facts`);
      return { content: anchor.content, spans: scopedGraphSelectionSpans(`\n${body}`, null, anchor) };
    };
    const first = withSpecies('nodes', () => observe(() => read(resolver)));
    cases.sourceFactory = { reads: first.reads, first: first.value, same: observe(() => read(resolver)),
      fresh: observe(() => read(createScopedSourceResolver(options))) };
  }
} finally { fs.rmSync(root, { recursive: true, force: true }); }

const report = { node: process.version, cases, semanticSha256: createHash('sha256').update(JSON.stringify(cases)).digest('hex') };
if (resultFile) fs.writeFileSync(resultFile, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
console.log(JSON.stringify(report));
if (check) {
  const tracking = { value: [UNKNOWN] }, authored = [{ authored: true, tables: 1 }];
  const rejectsTracking = (result) => assert.match(result.error || '', /unsupported or malformed typed reference: unknown:U-LATER/);
  for (const entry of cases.entries) {
    assert.deepEqual(entry.tables, { value: [entry.move ? 0 : 1] });
    assert.deepEqual(entry.canonicalTables, [1]); assert.equal(entry.canonicalReused, true);
    if (entry.family === 'api') {
      if (entry.move) rejectsTracking(entry.consumer); else assert.deepEqual(entry.consumer, tracking);
    } else if (entry.move) assert.deepEqual(entry.consumer, { value: [{ authored: false, tables: entry.side === 'owner' ? 0 : 1 }] });
    else assert.deepEqual(entry.consumer, { value: authored });
  }
  for (const entry of cases.empty) {
    if (entry.text === 'kept') assert.deepEqual(entry.result, { value: [{ name: 'unknowns', start: 12 }, { name: '**unknowns**', start: 29 }] });
    else assert.match(entry.result.error || '', /SW-REF-SNAPSHOT:.*unambiguous/);
  }
  cases.added.forEach((entry) => assert.deepEqual(entry.result, { value: [{ name: 'extra', start: 46 }] }));
  for (const entry of cases.duplicates) {
    if (entry.kind === 'same') assert.deepEqual(entry.result, { value: { homes: authored, sameDto: true } });
    else assert.match(entry.result.error || '', /SW-REF-SNAPSHOT:.*(?:conflict|duplicate|ambiguous)/i);
  }
  for (const entry of cases.species) {
    assert.equal(entry.firstRow, false); assert.equal(entry.currentRow, true); assert.equal(entry.reused, false);
    assert.deepEqual(entry.firstNames, entry.hidden === 'all' ? [] : ['api candidates', 'unknowns']);
    assert.deepEqual(entry.currentNames, ['api candidates', 'unknowns']);
    assert.equal(entry.publicPreserved, true); assert.equal(entry.publicTitle, 'Edited stable home');
    assert.deepEqual(entry.homes, { value: authored }); assert.deepEqual(entry.tracking, tracking); assert.equal(entry.canonicalReused, true);
  }
  for (const entry of cases.cold) {
    assert.equal(entry.first, 0); assert.equal(entry.current, 1); assert.equal(entry.selected, true);
    assert.deepEqual(entry.homes, { value: authored });
  }
  assert.deepEqual(cases.selected, { first: false, current: true, default: true });
  assert.deepEqual(cases.active, { first: 0, current: 1, reused: false, sameExplicit: true, homes: authored });
  for (const entry of cases.trackingCold) {
    // A custom species can fail either row interpretation or JSON normalization.
    // Its first failure must not become the next ordinary call's cached index.
    assert.equal(typeof entry.first.error, 'string');
    assert.deepEqual(entry.current, tracking); assert.deepEqual(entry.again, tracking);
    assert.deepEqual(entry.fresh, tracking); assert.equal(entry.canonicalHomes, 1);
  }
  for (const entry of cases.fullyColdSyntax) {
    assert.equal(entry.firstChildren, 0); assert.equal(entry.firstEnd, 0); assert.equal(entry.replaced, true);
    assert.equal(entry.currentHasTable, true); assert.equal(entry.fullSource, true); assert.equal(entry.ordinaryTreeReused, true);
    assert.equal(entry.ordinaryRawReused, entry.mode === 'shared raw'); assert.deepEqual(entry.homes, { value: authored });
  }
  for (const entry of cases.fullyColdConsumers) {
    assert.equal(entry.first, 0); assert.equal(entry.current, 1); assert.equal(entry.again, 1);
    assert.deepEqual(entry.homes, { value: authored });
  }
  assert.deepEqual(cases.fullyColdActive, { firstChildren: 0, firstHomes: 0, treeReplaced: true, viewReplaced: true,
    currentHasTable: true, currentHomes: 1, homes: { value: authored }, ordinaryTreeReused: true, ordinaryViewReused: true });
  assert.deepEqual(cases.stableHits, { raw: true, canonical: true, publicView: true, title: 'Edited stable cache', homes: { value: authored } });
  assert.deepEqual(cases.mutableHeader.initial, tracking); assert.equal(cases.mutableHeader.viewRebuilt, true);
  rejectsTracking(cases.mutableHeader.warm); rejectsTracking(cases.mutableHeader.fresh);
  const selectedUnknown = { value: { ref: UNKNOWN, selection: { type: 'row', section: 'unknowns', key: 'U-LATER',
    headers: ['ID', 'Question', 'Status'], cells: ['U-LATER', 'Later API?', 'open'] } } };
  for (const entry of cases.resolverEncoding) {
    assert.match(entry.first.error || '', /SW-REF-MISSING:.*exact row U-LATER/);
    assert.deepEqual(entry.sameResolver, selectedUnknown); assert.deepEqual(entry.newResolver, selectedUnknown);
  }
  for (const entry of cases.resolverStable) {
    assert.deepEqual(entry.expected, selectedUnknown); assert.deepEqual(entry.same, selectedUnknown);
    assert.deepEqual(entry.other, selectedUnknown); assert.deepEqual(entry.after, selectedUnknown);
  }
  for (const entry of cases.mutableMembers) {
    assert.deepEqual(entry.first, { value: entry.removed === 'table row' ? [] : ['artifact:OTHER#rules'] });
    assert.deepEqual(entry.warm, entry.fresh);
    assert.match(entry.warm.error || '', entry.removed === 'definition'
      ? /referenced definition is missing/ : entry.removed === 'section'
        ? /selected section is missing or ambiguous/ : /selected raw row is missing or ambiguous/);
    if (entry.removed === 'section') assert.deepEqual(entry.notes, { value: [] });
  }
  const apiContext = { value: { refs: [], ordinaryRefs: [], trackingRefs: [] } };
  assert.match(cases.apiBatch.first.error || '', /selected section is missing or ambiguous/);
  assert.deepEqual(cases.apiBatch.same, apiContext); assert.deepEqual(cases.apiBatch.fresh, apiContext);
  const content = '- First actual fact.\n- Second actual fact.\n\n';
  assert.deepEqual(cases.sourceFactory.first, { value: { content, spans: [] } });
  const source = { value: { content, spans: [[22, 40], [43, 62]] } };
  assert.deepEqual(cases.sourceFactory.same, source); assert.deepEqual(cases.sourceFactory.fresh, source);
}
