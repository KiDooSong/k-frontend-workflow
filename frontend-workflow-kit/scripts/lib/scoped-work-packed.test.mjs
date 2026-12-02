// Kit-dev harness only. Assert test exclusion first, then place unchanged test
// drivers beside the actual packed runtime. Never copy source runtime modules
// over the payload or recursively invoke this pack test / D1's pack test.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { KIT_ROOT } from './util.mjs';
import { PAYLOAD_MANIFEST_NAME, sha256OfFile } from './kit-manifest.mjs';

const suites = ['scoped-work-refs.test.mjs', 'scoped-work-sources.test.mjs', 'scoped-work-input-metadata.test.mjs',
  'scoped-work-mapping.test.mjs', 'scoped-work-api.test.mjs', 'scoped-work-normalize.test.mjs', 'scoped-work-graph.test.mjs',
  'scoped-work-projection.test.mjs', 'scoped-work-decisions.test.mjs', 'scoped-work-boundaries.test.mjs', 'scoped-work-uncertainty.test.mjs',
  'scoped-work-applicability.test.mjs', 'scoped-work-basis.test.mjs', 'scoped-work-bindings.test.mjs', 'scoped-work-transitions.test.mjs',
  'scoped-work-git-transitions.test.mjs', 'scoped-work-coverage.test.mjs', 'scoped-work-receipts.test.mjs', 'scoped-work-source-relations.test.mjs', 'scoped-work-input-coverage.test.mjs', 'scoped-work-profiles.test.mjs', 'scoped-work-paths.test.mjs', 'scoped-work-decision-scopes.test.mjs', 'scoped-work-owner.test.mjs'];
const runtime = ['util.mjs', 'frontmatter-syntax.mjs', 'scoped-work-request.mjs', 'scoped-work-declarations.mjs', 'scoped-work-authored.mjs', 'spec.mjs', 'reconciliation-items.mjs', 'reconciliation-markdown-ast.mjs', 'scoped-work-binding-status.mjs', 'scoped-work-source-state.mjs',
  'workflow-progress.mjs', 'syntax-cache.mjs', 'syntax-traversal.mjs', 'visual-refresh-git-objects.mjs', 'scoped-work-source-inputs.mjs', 'scoped-work-unit-seeds.mjs',
  ...suites.map((name) => name.replace('.test.mjs', '.mjs'))];
// These regressions exercise several real modules, rather than matching .mjs files.
// Run each new oversized-source/node file in its own bounded child process,
// serially, so their independent full parser allocations do not overlap and
// no single timeout covers several expensive native parser generations.
const syntaxLifetimeSuites = ['scoped-work-api-context-batch.test.mjs', 'scoped-work-dependency-syntax.test.mjs',
  'scoped-work-input-syntax.test.mjs', 'scoped-work-selected-unknown.test.mjs',
  'scoped-work-span-iterator.test.mjs', 'scoped-work-syntax-reuse.test.mjs',
  'scoped-work-evaluation-lifetime.test.mjs'];
const resolverSuites = [...suites, 'scoped-work-generated.test.mjs', 'scoped-work-subsections.test.mjs',
  'scoped-work-retired-targets.test.mjs', 'scoped-work-refs-shared.test.mjs', 'scoped-work-memory.test.mjs',
  'scoped-work-graph-cache.test.mjs', 'scoped-work-active-syntax.test.mjs', 'scoped-work-syntax-scope.test.mjs',
  'scoped-work-blocking-relations.test.mjs', 'scoped-work-unknown-reuse.test.mjs', 'scoped-work-source-preparation.test.mjs',
  'scoped-work-graph-read-view.test.mjs', 'scoped-work-authored-isolation.test.mjs', 'scoped-work-raw-contracts.test.mjs',
  'scoped-work-public-row-costs.test.mjs', 'scoped-work-canonical-provenance.test.mjs', 'scoped-work-guard-protocol.test.mjs',
  'scoped-work-multinode-spans.test.mjs',
  'scoped-work-selection-costs.test.mjs', ...syntaxLifetimeSuites];
const cliSuite = 'scoped-work-binding-status.test.mjs';
const bindingProgressSuite = 'scoped-work-binding-progress.test.mjs';
const sourceCliSuite = 'scoped-work-cli.test.mjs';

// Each packed subprocess runs a full suite with real Git/CLI observations.
// Allow whole-suite CI contention while keeping every subprocess bounded.
const PACKED_SUBPROCESS_TIMEOUT_MS = 5 * 60_000;

function checkedNode(args, cwd, env = process.env) {
  const run = spawnSync(process.execPath, args, { cwd, env, encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024, timeout: PACKED_SUBPROCESS_TIMEOUT_MS });
  assert.equal(run.error, undefined, String(run.error));
  assert.equal(run.signal, null, `terminated: ${run.signal}`);
  assert.equal(run.status, 0, `${run.stderr}\n${run.stdout}`);
  return run;
}

test('D packed: real reference, source, mapping, API, normalization, graph traversal, unit projection, decision applicability, ownership boundaries, uncertainty relations, combined applicability, scope-basis digests and conservative binding/transition, canonical Decision scope application and original Git snapshot inspection plus coverage receipt integrity, selected review-file transport, canonical source relations, reviewed input coverage and profile/concrete path and single-owner prerequisites run from the shipped runtime', (t) => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'scoped-packed-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const packed = path.join(temp, 'payload');
  const lib = path.join(packed, 'scripts/lib');
  checkedNode([path.join(KIT_ROOT, 'scripts/pack-frontend-workflow-kit.mjs'), '--out', packed], KIT_ROOT);
  assert.equal(fs.existsSync(path.join(packed, 'examples')), false);
  assert.equal(fs.existsSync(path.join(packed, 'scripts/pack-frontend-workflow-kit.mjs')), false);
  assert.ok(fs.existsSync(path.join(packed, 'scripts/binding-status.mjs')), 'the #275 binding status CLI ships');
  assert.deepEqual(fs.readdirSync(lib).filter((name) => /^scoped-work-.*\.test\.mjs$/.test(name)), [],
    'scoped kit-dev tests must not be delivered to consumers');
  const bytes = new Map(runtime.map((name) => [name, fs.readFileSync(path.join(lib, name))]));
  const payload = JSON.parse(fs.readFileSync(path.join(packed, PAYLOAD_MANIFEST_NAME), 'utf8'));
  const checkPayload = () => {
    for (const entry of payload.payload.files) {
      assert.equal(sha256OfFile(path.join(packed, entry.path)), entry.sha256, `manifest: ${entry.path}`);
    }
  };
  checkPayload();
  for (const [name, value] of bytes) {
    assert.deepEqual(value, fs.readFileSync(path.join(KIT_ROOT, 'scripts/lib', name)), name);
  }
  // The installed lockfile dependencies are shared, not a different runtime or
  // hand-written stand-in. Relative imports below resolve only within payload.
  fs.symlinkSync(path.join(KIT_ROOT, 'node_modules'), path.join(packed, 'node_modules'), 'dir');
  for (const name of [...resolverSuites, cliSuite, bindingProgressSuite, sourceCliSuite]) {
    fs.copyFileSync(path.join(KIT_ROOT, 'scripts/lib', name), path.join(lib, name), fs.constants.COPYFILE_EXCL);
  }
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT; // Start a separate explicit test-runner process.
  const run = checkedNode(['--test', '--test-reporter=tap',
    ...resolverSuites.filter((name) => !syntaxLifetimeSuites.includes(name)).map((name) => path.join(lib, name))], packed, env);
  const count = /^# tests (\d+)\r?$/m.exec(run.stdout);
  assert.ok(count && Number(count[1]) >= 211, run.stdout);
  for (const metric of ['fail', 'cancelled', 'skipped', 'todo']) {
    assert.match(run.stdout, new RegExp(`^# ${metric} 0\\r?$`, 'm'), run.stdout);
  }
  for (const [name, value] of bytes) assert.deepEqual(fs.readFileSync(path.join(lib, name)), value, name);
  t.diagnostic(`packed resolver subprocess: ${count[1]} tests, no failures/cancellations/skips/todos`);
  let lifetimeCount = 0;
  for (const name of syntaxLifetimeSuites) {
    const lifetimes = checkedNode(['--test', '--test-reporter=tap', path.join(lib, name)], packed, env);
    const fileCount = /^# tests (\d+)\r?$/m.exec(lifetimes.stdout);
    assert.ok(fileCount, lifetimes.stdout);
    lifetimeCount += Number(fileCount[1]);
    for (const metric of ['fail', 'cancelled', 'skipped', 'todo']) {
      assert.match(lifetimes.stdout, new RegExp(`^# ${metric} 0\\r?$`, 'm'), lifetimes.stdout);
    }
  }
  assert.equal(lifetimeCount, 62);
  for (const [name, value] of bytes) assert.deepEqual(fs.readFileSync(path.join(lib, name)), value, name);
  t.diagnostic('packed syntax lifetime subprocess: all 62 oversized parsing, native selection, Unknown, iterator and evaluation boundary regressions passed');
  // These shared-helper tests already ship. Run the body/metadata boundary and
  // observed-read regressions from their payload files, without copying over them.
  const syntax = checkedNode(['--test', '--test-reporter=tap',
    '--test-name-pattern=^#300 (?:body-only frontmatter|full frontmatter|file-backed evidence|evidence read)',
    path.join(lib, 'util.test.mjs'), path.join(lib, 'provenance.test.mjs')], packed, env);
  assert.match(syntax.stdout, /^# pass 8\r?$/m, syntax.stdout);
  for (const metric of ['fail', 'cancelled', 'todo']) {
    assert.match(syntax.stdout, new RegExp(`^# ${metric} 0\\r?$`, 'm'), syntax.stdout);
  }
  t.diagnostic('packed input syntax subprocess: all 8 body extraction/metadata validation and observed-read regressions passed');
  const compact = checkedNode(['--test', '--test-reporter=tap', '--test-name-pattern=^#321 compact Evidence',
    path.join(lib, 'provenance.test.mjs')], packed, env);
  assert.match(compact.stdout, /^# pass 12\r?$/m, compact.stdout);
  for (const metric of ['fail', 'cancelled', 'todo']) {
    assert.match(compact.stdout, new RegExp(`^# ${metric} 0\\r?$`, 'm'), compact.stdout);
  }
  t.diagnostic('packed compact Evidence subprocess: all 12 bitmap, full-syntax fallback, repeated-sweep, fresh-read and bounded-cache regressions passed');
  const advisory = checkedNode(['--test', '--test-reporter=tap', '--test-name-pattern=^#321 ',
    path.join(lib, 'reconciliation-warnings.test.mjs')], packed, env);
  assert.match(advisory.stdout, /^# pass 5\r?$/m, advisory.stdout);
  for (const metric of ['fail', 'cancelled', 'todo']) {
    assert.match(advisory.stdout, new RegExp(`^# ${metric} 0\\r?$`, 'm'), advisory.stdout);
  }
  t.diagnostic('packed Evidence advisory subprocess: all 5 first-read, same-file alias and mixed-register regressions passed');
  const metadata = checkedNode(['--test', '--test-reporter=tap', '--test-name-pattern=^#300 frontmatter',
    path.join(lib, 'frontmatter-syntax.test.mjs'), path.join(lib, 'util.test.mjs')], packed, env);
  assert.match(metadata.stdout, /^# pass 21\r?$/m, metadata.stdout);
  for (const metric of ['fail', 'cancelled', 'todo']) {
    assert.match(metadata.stdout, new RegExp(`^# ${metric} 0\\r?$`, 'm'), metadata.stdout);
  }
  t.diagnostic('packed frontmatter subprocess: all 21 syntax reuse, fallback diagnostics, bounded retention and fresh-value regressions passed');
  const tables = checkedNode(['--test', '--test-reporter=tap',
    '--test-name-pattern=^#300 (?:parseTable|header-selected tables)',
    path.join(lib, 'spec.test.mjs'), path.join(lib, 'reconciliation-markdown-ast.test.mjs')], packed, env);
  assert.match(tables.stdout, /^# pass 13\r?$/m, tables.stdout);
  for (const metric of ['fail', 'cancelled', 'todo']) {
    assert.match(tables.stdout, new RegExp(`^# ${metric} 0\\r?$`, 'm'), tables.stdout);
  }
  t.diagnostic('packed table selection subprocess: all 13 raw-table and strict-header regressions passed');
  const referenceViews = checkedNode(['--test', '--test-reporter=tap',
    '--test-name-pattern=^#323 shared reference view',
    path.join(lib, 'reconciliation-markdown-ast.test.mjs')], packed, env);
  assert.match(referenceViews.stdout, /^# pass 3\r?$/m, referenceViews.stdout);
  for (const metric of ['fail', 'cancelled', 'todo']) {
    assert.match(referenceViews.stdout, new RegExp(`^# ${metric} 0\\r?$`, 'm'), referenceViews.stdout);
  }
  t.diagnostic('packed shared reference view subprocess: all 3 immutable-view, raw-boundary and section-definition regressions passed');
  // The fixture data remains outside the payload. KIT_ROOT in this copied
  // driver resolves to packed, so both public CLIs execute shipped code only.
  const cli = checkedNode(['--test', '--test-reporter=tap', '--test-name-pattern=^(?:(#282|#284) CLI:|#(?:300|323) binding-status:)', path.join(lib, cliSuite)], packed,
    { ...env, SCOPED_WORK_TEST_FIXTURE_ROOT: KIT_ROOT });
  assert.match(cli.stdout, /^# pass 13\r?$/m, cli.stdout);
  for (const metric of ['fail', 'cancelled', 'todo']) {
    assert.match(cli.stdout, new RegExp(`^# ${metric} 0\\r?$`, 'm'), cli.stdout);
  }
  // A filtered-out #275 test can be reported as skipped on older Node versions;
  // all thirteen #282/#284/#300/#323 regressions must execute and pass on every supported Node.
  checkPayload();
  assert.equal(fs.existsSync(path.join(packed, 'examples')), false);
  t.diagnostic('packed readiness/binding-status subprocess: all 13 #282/#284/#300/#323 generated-boundary, binding-read and metadata-copy CLI cases passed');
  const progress = checkedNode(['--test', '--test-reporter=tap', path.join(lib, bindingProgressSuite)], packed,
    { ...env, SCOPED_WORK_TEST_FIXTURE_ROOT: KIT_ROOT });
  assert.match(progress.stdout, /^# pass 10\r?$/m, progress.stdout);
  for (const metric of ['fail', 'cancelled', 'skipped', 'todo']) {
    assert.match(progress.stdout, new RegExp(`^# ${metric} 0\\r?$`, 'm'), progress.stdout);
  }
  checkPayload();
  t.diagnostic('packed binding progress subprocess: all 10 stdout, synchronous phase, cleanup and closed-stderr regressions passed');
  const sourceCli = checkedNode(['--test', '--test-reporter=tap', '--test-name-pattern=^source admission CLI:',
    path.join(lib, sourceCliSuite)], packed, env);
  assert.match(sourceCli.stdout, /^# pass 4\r?$/m, sourceCli.stdout);
  for (const metric of ['fail', 'cancelled', 'todo']) {
    assert.match(sourceCli.stdout, new RegExp(`^# ${metric} 0\\r?$`, 'm'), sourceCli.stdout);
  }
  checkPayload();
  t.diagnostic('packed source admission CLI: both new Results, missing/current/stale receipts, no-effect routing and retained gates passed');
});

test('D resolver suites stay wired to both package commands and existing focused/macOS CI', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(KIT_ROOT, 'package.json'), 'utf8'));
  for (const name of ['test', 'test:spec']) assert.ok(pkg.scripts[name].includes('scripts/lib/scoped-work-*.test.mjs'), name);
  const workflow = fs.readFileSync(path.join(KIT_ROOT, '../.github/workflows/frontend-workflow-kit.yml'), 'utf8');
  assert.match(workflow, /run: node --test scripts\/lib\/scoped-work-\*\.test\.mjs/);
  const macos = workflow.slice(workflow.indexOf('  macos-smoke:'));
  assert.ok(macos.includes('scripts/lib/scoped-work-*.test.mjs'));
  for (const name of ['test', 'test:spec']) assert.ok(pkg.scripts[name].includes('scripts/lib/frontmatter-syntax.test.mjs'));
  assert.ok(macos.includes('scripts/lib/frontmatter-syntax.test.mjs'));
  assert.ok(macos.includes('scripts/lib/current-work-snapshot.test.mjs'), 'retain existing C regression');
});
