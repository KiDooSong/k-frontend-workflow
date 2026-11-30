// Public #365/#366 synthetic probe, using real files and public helpers.
// Usage: node scoped-raw-stability.mjs KIT_ROOT [--check] [--result FRESH_FILE]
// Default mode records both successful reads and contract errors so the same
// probe runs against the affected payload. --check requires the corrected
// semantics. No production source is rewritten or instrumented.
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
if (!kitArgument) {
  console.error('Usage: node scoped-raw-stability.mjs KIT_ROOT [--check] [--result FRESH_FILE]');
  process.exit(2);
}
if (resultFile) assert.equal(fs.existsSync(resultFile), false, 'use a fresh result path');
const kit = fs.realpathSync(kitArgument);
const load = (name) => import(pathToFileURL(path.join(kit, 'scripts/lib', `${name}.mjs`)));
const { parseReconciliationReferenceView, sharedReconciliationReferenceView } = await load('reconciliation-markdown-ast');
const { scopedAuthoredView, scopedAuthoredSections, sharedScopedAuthoredSections } = await load('scoped-work-authored');
const { scopedUnknownHomes } = await load('scoped-work-uncertainty');
const { scopedGraphSelectionRefs } = await load('scoped-work-graph');
const { createScopedReferenceResolver } = await load('scoped-work-refs');
const { buildReconciliationTargetIndex } = await load('reconciliation-target-index');

const ID = 'STABILITY-SCREEN', API = `artifact:${ID}#api-candidates`, UNKNOWN = `unknown:U-LATER@${ID}`;
const columns = ['ID', 'Method', 'Path', 'Confidence', 'Gate', 'Tracking', 'Slice Paths', 'Notes'];
const cells = ['chosen', 'GET', '/later', 'candidate', 'deferred', 'unknown:U-LATER', 'src/api/later/**', ''];
const table = (headers, rows) => [`| ${headers.join(' | ')} |`, `|${headers.map(() => '---').join('|')}|`,
  ...rows.map((row) => `| ${row.join(' | ')} |`)].join('\n');
const generated = (text) => `<!-- GENERATED:START summary -->\n\n${text}\n\n<!-- GENERATED:END summary -->`;
const bodyFor = (label, { apiAfter = '', unknownBefore = '', after = '' } = {}) =>
  `## API Candidates\n\n${table(columns, [cells])}\n\n${apiAfter}\n\n## Unknowns\n\n${unknownBefore}\n\n` +
  table(['ID', 'Question', 'Status'], [['U-LATER', 'Later API?', 'open']]) +
  `\n\n${after}\n\n<!-- ${label} -->\n`;
const observe = (read) => {
  try { return { value: read() }; }
  catch (error) { return { error: error.message }; }
};
const describeHomes = (body, raw) => scopedUnknownHomes(body, raw).map(({ location, authored }) =>
  ({ slug: location.slug, authored, tables: location.tables.length }));
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'scoped-raw-stability-')));
let nextFile = 0;
function fixture(body) {
  const dir = path.join(root, String(++nextFile));
  fs.mkdirSync(dir);
  const file = path.join(dir, 'screen.md');
  const fm = { artifact_id: ID, artifact_type: 'screen-spec', screen_id: 'STABILITY-001', domain: 'stability', status: 'draft' };
  fs.writeFileSync(file, `---\n${JSON.stringify(fm)}\n---\n${body}`);
  const refs = createScopedReferenceResolver({ projectRoot: dir,
    targetIndex: buildReconciliationTargetIndex({ docs: [{ file, fm }] }), inputArtifacts: [] });
  const selection = refs.contract(`${API}/chosen`).selection;
  const canonical = sharedReconciliationReferenceView(body);
  const canonicalApi = sharedScopedAuthoredSections(body, 'api candidates', canonical);
  const canonicalUnknowns = sharedScopedAuthoredSections(body, 'unknowns', canonical);
  return {
    body, selection, canonical, raw: parseReconciliationReferenceView(body),
    tracking: (raw) => observe(() => scopedGraphSelectionRefs(body, fm, selection, raw)),
    canonicalState: () => ({
      tracking: scopedGraphSelectionRefs(body, fm, selection, canonical),
      unknowns: describeHomes(body, canonical),
      sameApiHomes: sharedScopedAuthoredSections(body, 'api candidates', canonical) === canonicalApi,
      sameUnknownHomes: sharedScopedAuthoredSections(body, 'unknowns', canonical) === canonicalUnknowns,
    }),
  };
}

let cases;
try {
  const copiedUnknown = (() => {
    const f = fixture(bodyFor('nodes-only Unknown copy'));
    const home = f.raw.sections.find((section) => section.slug === 'unknowns');
    const before = observe(() => describeHomes(f.body, f.raw));
    home.nodes = structuredClone(home.nodes);
    const after = observe(() => {
      const homes = scopedUnknownHomes(f.body, f.raw);
      return { homes: describeHomes(f.body, f.raw),
        sameTableDto: homes.length === 1 && homes[0].location.tables[0] === home.tables[0] };
    });
    return { before, after, canonical: f.canonicalState() };
  })();

  const copiedApi = (() => {
    const f = fixture(bodyFor('nodes-only API copy'));
    const home = f.raw.sections.find((section) => section.slug === 'api-candidates');
    const before = f.tracking(f.raw);
    home.nodes = structuredClone(home.nodes);
    const afterCopy = f.tracking(f.raw);
    home.tableNodes.length = 0; home.tables.length = 0;
    return { before, afterCopy, afterRemoval: f.tracking(f.raw), canonical: f.canonicalState() };
  })();

  const clearedNotes = (() => {
    const f = fixture(bodyFor('unrelated Notes nodes cleared', { after: '## Notes\n\nUnrelated notes.' }));
    scopedAuthoredSections(f.body, 'unknowns', f.raw);
    f.raw.sections.find((section) => section.slug === 'notes').nodes = [];
    return {
      unknowns: observe(() => describeHomes(f.body, f.raw)),
      notes: observe(() => scopedAuthoredSections(f.body, 'notes', f.raw).map((home) =>
        ({ slug: home.slug, nodes: home.nodes.length, tables: home.tables.length }))),
      canonical: f.canonicalState(),
    };
  })();

  const selfReplacingTree = (() => {
    const f = fixture(bodyFor('self-replacing tree'));
    const publicView = scopedAuthoredView(f.body, parseReconciliationReferenceView(f.body));
    const publicTable = publicView.byName.get('api candidates')[0].tables[0];
    publicTable.headers[0] = 'Caller ID'; publicTable.rows[0].ID = 'caller-edit';
    const native = f.raw.tree, node = f.raw.sections.find((section) => section.slug === 'api-candidates').tableNodes[0];
    const tree = { ...native };
    let reads = 0;
    Object.defineProperty(tree, 'children', { configurable: true, enumerable: true, get() {
      reads += 1;
      Object.defineProperty(tree, 'children', { configurable: true, enumerable: true, writable: true,
        value: native.children.filter((child) => child !== node) });
      return native.children;
    } });
    f.raw.tree = tree;
    // The first authored lookup must consume the getter. Starting with graph
    // traversal would read definitions first and hide the stale-cache defect.
    const firstTables = observe(() => scopedAuthoredSections(f.body, 'api candidates', f.raw)[0].tables.length);
    const publicAfterFirst = scopedAuthoredView(f.body);
    const publicPreserved = { sameView: publicAfterFirst === publicView,
      header: publicAfterFirst.byName.get('api candidates')[0].tables[0]?.headers[0],
      cell: publicAfterFirst.byName.get('api candidates')[0].tables[0]?.rows[0].ID };
    const laterTracking = [f.tracking(f.raw), f.tracking(f.raw)];
    const laterTables = observe(() => scopedAuthoredSections(f.body, 'api candidates', f.raw)[0].tables.length);
    return { firstTables, currentHasTable: tree.children.includes(node), laterTracking, laterTables,
      getterReads: reads, publicPreserved, canonical: f.canonicalState() };
  })();

  const selfReplacingNodes = (() => {
    const f = fixture(bodyFor('self-replacing Unknown nodes', { unknownBefore: 'Authored introduction.' }));
    const home = f.raw.sections.find((section) => section.slug === 'unknowns'), nodes = home.nodes;
    let reads = 0;
    Object.defineProperty(home, 'nodes', { configurable: true, enumerable: true, get() {
      reads += 1;
      Object.defineProperty(home, 'nodes', { configurable: true, enumerable: true, writable: true, value: nodes });
      return nodes.filter((node) => node.type !== 'table');
    } });
    const firstTables = observe(() => scopedAuthoredSections(f.body, 'unknowns', f.raw)[0].tables.length);
    const laterHomes = [observe(() => describeHomes(f.body, f.raw)), observe(() => describeHomes(f.body, f.raw))];
    return { firstTables, laterHomes, getterReads: reads, canonical: f.canonicalState() };
  })();

  const physicalGuards = ['another-section', 'GENERATED'].map((alternative) => {
    const otherTable = table(columns, [[alternative === 'GENERATED' ? 'display' : cells[0], ...cells.slice(1)]]);
    const f = fixture(bodyFor(`copied ${alternative} membership`, alternative === 'GENERATED'
      ? { apiAfter: generated(otherTable) } : { after: `## Notes\n\n${otherTable}` }));
    const home = f.raw.sections.find((section) => section.slug === 'api-candidates');
    const other = alternative === 'GENERATED' ? home : f.raw.sections.find((section) => section.slug === 'notes');
    const index = alternative === 'GENERATED' ? 1 : 0;
    const node = other.tableNodes[index], encoded = other.tables[index];
    home.nodes = structuredClone(home.nodes);
    home.tableNodes = [node]; home.tables = [encoded];
    return { alternative, tracking: f.tracking(f.raw), canonical: f.canonicalState() };
  });

  const duplicateHomes = (() => {
    const f = fixture(bodyFor('duplicate copied API home'));
    const home = f.raw.sections.find((section) => section.slug === 'api-candidates');
    f.raw.sections.push({ ...home, title: 'Copied API home', slug: 'copied-api-home', nodes: structuredClone(home.nodes) });
    const tables = observe(() => scopedAuthoredSections(f.body, 'api candidates', f.raw).map((section) => section.tables.length));
    return { tables, tracking: f.tracking(f.raw), canonical: f.canonicalState() };
  })();
  cases = { copiedUnknown, copiedApi, clearedNotes, selfReplacingTree, selfReplacingNodes, physicalGuards, duplicateHomes };
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

const report = { node: process.version, cases,
  semanticSha256: createHash('sha256').update(JSON.stringify(cases)).digest('hex') };
if (resultFile) fs.writeFileSync(resultFile, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
console.log(JSON.stringify(report));

if (check) {
  const homes = [{ slug: 'unknowns', authored: true, tables: 1 }];
  const tracking = { value: [UNKNOWN] };
  const rejectsLocal = (result) => assert.match(result.error || '', /unsupported or malformed typed reference: unknown:U-LATER/);
  assert.deepEqual(cases.copiedUnknown.before, { value: homes });
  assert.deepEqual(cases.copiedUnknown.after, { value: { homes, sameTableDto: true } });
  assert.deepEqual(cases.copiedApi.before, tracking);
  assert.deepEqual(cases.copiedApi.afterCopy, tracking);
  rejectsLocal(cases.copiedApi.afterRemoval);
  assert.deepEqual(cases.clearedNotes.unknowns, { value: homes });
  assert.deepEqual(cases.clearedNotes.notes, { value: [{ slug: 'notes', nodes: 0, tables: 0 }] });
  assert.deepEqual(cases.selfReplacingTree.firstTables, { value: 1 });
  assert.equal(cases.selfReplacingTree.currentHasTable, false);
  cases.selfReplacingTree.laterTracking.forEach(rejectsLocal);
  assert.deepEqual(cases.selfReplacingTree.laterTables, { value: 0 });
  assert.equal(cases.selfReplacingTree.getterReads, 1);
  assert.deepEqual(cases.selfReplacingTree.publicPreserved, { sameView: true, header: 'Caller ID', cell: 'caller-edit' });
  assert.deepEqual(cases.selfReplacingNodes.firstTables, { value: 0 });
  assert.deepEqual(cases.selfReplacingNodes.laterHomes, [{ value: homes }, { value: homes }]);
  assert.equal(cases.selfReplacingNodes.getterReads, 1);
  assert.deepEqual(cases.duplicateHomes.tables, { value: [1, 1] });
  rejectsLocal(cases.duplicateHomes.tracking);
  cases.physicalGuards.forEach((entry) => rejectsLocal(entry.tracking));
  const entries = Object.values(cases).flat();
  for (const entry of entries) assert.deepEqual(entry.canonical, {
    tracking: [UNKNOWN], unknowns: homes, sameApiHomes: true, sameUnknownHomes: true,
  }, 'explicit mutable interpretation must preserve canonical results and home identities');
}
