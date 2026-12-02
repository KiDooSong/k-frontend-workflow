// Public #369 follow-up: fresh row DTOs over an ordinary raw parser view.
// Both passes include every selection; no warmup can conceal a section rebuild.
// Counts and complete results are acceptance criteria. Timings are observations.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';

const HELP = 'Usage: node scoped-public-row-lookup.mjs KIT_ROOT [--sizes 1000,2000,4000] [--view public|canonical|both] [--check] [--result FRESH_FILE]';
const [kitArgument, ...extra] = process.argv.slice(2);
if (['--help', '-h'].includes(kitArgument)) { console.log(HELP); process.exit(0); }
let sizes = [1000, 2000, 4000], viewKind = 'both', check = false, resultFile;
for (let index = 0; index < extra.length; index += 1) {
  if (extra[index] === '--sizes' && extra[index + 1]) sizes = extra[++index].split(',').map(Number);
  else if (extra[index] === '--view' && extra[index + 1]) viewKind = extra[++index];
  else if (extra[index] === '--check') check = true;
  else if (extra[index] === '--result' && extra[index + 1]) resultFile = path.resolve(extra[++index]);
  else throw new Error(HELP);
}
assert.ok(kitArgument && sizes.length && sizes.every((size) => Number.isSafeInteger(size) && size > 0), HELP);
assert.ok(['public', 'canonical', 'both'].includes(viewKind), HELP);
if (resultFile) assert.equal(fs.existsSync(resultFile), false, 'use a fresh result path');
const kit = fs.realpathSync(kitArgument);
const load = (name) => import(pathToFileURL(path.join(kit, 'scripts/lib', `${name}.mjs`)));
const { parseReconciliationReferenceView, sharedReconciliationReferenceView } = await load('reconciliation-markdown-ast');
const graph = await load('scoped-work-graph');
const { scopedSectionLookupStats } = await load('scoped-work-refs');
const hash = (value) => createHash('sha256').update(value).digest('hex');
const graphStats = () => graph.scopedGraphRowLookupStats?.() ?? null;
const delta = (after, before) => after && Object.fromEntries(Object.keys(after).map((name) => [name, after[name] - before[name]]));
const metadata = { artifact_id: 'PUBLIC-ROW-LOOKUP', artifact_type: 'domain-rules' };
const metrics = [], results = [];

for (const rows of sizes) {
  let publicResult;
  for (const view of viewKind === 'both' ? ['public', 'canonical'] : [viewKind]) {
    const cells = Array.from({ length: rows }, (_, index) => [`R-${index}`, `artifact:TARGET-${index}#rules`]);
    // Different bodies keep each mode's first row-index build cold. The selected
    // rows are identical, so their complete public JSON remains comparable.
    const body = ['## Rules', '', '| ID | Rule |', '|---|---|',
      ...cells.map((row) => `| ${row.join(' | ')} |`), '', `<!-- ${view} ${rows} -->`, ''].join('\n');
    const parsed = view === 'public' ? parseReconciliationReferenceView(body) : sharedReconciliationReferenceView(body);
    const expected = cells.map((row) => [row[1]]), passes = {};
    for (const pass of ['cold', 'repeated']) {
      const before = scopedSectionLookupStats().examined, graphBefore = graphStats(), started = performance.now();
      const value = cells.map((row) => graph.scopedGraphSelectionRefs(body, metadata,
        { type: 'row', section: 'rules', headers: ['ID', 'Rule'], cells: [...row] }, parsed));
      const elapsed = performance.now() - started, examined = scopedSectionLookupStats().examined - before;
      const rowWork = delta(graphStats(), graphBefore), json = JSON.stringify(value);
      assert.deepEqual(value, expected, `${view} ${rows} ${pass}: every row keeps its own dependency`);
      passes[pass] = value;
      metrics.push({ rows, view, pass, fresh_selections: rows, section_entries_examined: examined,
        graph_row_work: rowWork, lookup_ms: elapsed, result_bytes: Buffer.byteLength(json), result_sha256: hash(json) });
      if (check) {
        assert.ok(examined <= rows + 2, `${view} ${rows} ${pass}: ${examined} section entries examined`);
        assert.ok(rowWork, 'the changed runtime must expose actual row-work diagnostics');
        const visited = rowWork.indexedRows + rowWork.flattenedRows;
        assert.equal(rowWork.indexedRows, pass === 'cold' ? rows : 0, 'cold row-index work is included');
        assert.equal(rowWork.probedTables, view === 'public' ? rows : 0, 'each public lookup probes current table membership');
        assert.equal(rowWork.flattenedRows, view === 'canonical' && pass === 'cold' ? rows : 0);
        assert.ok(visited <= (view === 'public' ? rows : 2 * rows), `${view} ${rows} ${pass}: ${visited} rows indexed or flattened`);
      }
    }
    assert.deepEqual(passes.repeated, passes.cold, `${view}: fresh repeated selections preserve the result`);
    if (view === 'public') publicResult = passes;
    else if (publicResult) assert.deepEqual(passes, publicResult, 'public raw and shared canonical results agree');
    results.push({ rows, view, ...passes });
  }
}

const json = JSON.stringify(results);
if (resultFile) fs.writeFileSync(resultFile, json, { flag: 'wx' });
console.log(JSON.stringify({ node: process.version, platform: `${process.platform}/${process.arch}`,
  warmup_selections_excluded: 0, metrics, result_bytes: Buffer.byteLength(json), result_sha256: hash(json),
  max_rss_kib: process.resourceUsage().maxRSS }));
