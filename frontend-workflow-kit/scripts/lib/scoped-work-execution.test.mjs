import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { splitFrontmatter, DEFAULTS, KIT_ROOT } from './util.mjs';
import { buildState } from '../workflow-state.mjs';
import { loadLayoutProfile } from './layout-profile.mjs';
import { REQUIRED_REGISTER_COLS } from './reconciliation-register.mjs';
import { REQUIRED_ITEM_COLS } from './reconciliation-items.mjs';
import { COMPONENT_MAPPING_COLUMNS, MAPPING_PROVENANCE_COLUMNS } from './mapping-provenance.mjs';
import { buildReconciliationTargetIndex } from './reconciliation-target-index.mjs';
import { resolveScopedBindingBasis } from './scoped-work-basis.mjs';
import { resolveScopedUncertaintyBindingBasis } from './scoped-work-uncertainty-scopes.mjs';
import { inspectScopedSnapshotWorkRequests } from './scoped-work-composition.mjs';
import { collectInputArtifacts } from './input-artifact.mjs';
import { prepareScopedWork, baselineArtifactIndex, cleanupScopedWork, publicScopedEnvelope, isScopedWorkDocument, evaluateScopedGit,
  scopedPacketEnvelope, renderScopedPacketMarkdown, assertScopedPacketMatches } from './scoped-work-execution.mjs';

const SURFACE = 'surface:RESULT-PANEL', MEMBERS = ['RESULT-001', 'RESULT-002'];
const DOCS = 'docs/frontend-workflow', PREFIX = 'src/features/result', SHARED = `${PREFIX}/components/panel`;
const PANEL = `${SHARED}/Panel.tsx`, ENTRY = (id) => `${PREFIX}/screens/${id}.tsx`;
const md = (fm, body) => `---\n${JSON.stringify(fm)}\n---\n\n${body}`;
const table = (headers, rows) => [`| ${headers.join(' | ')} |`, `|${headers.map(() => '---').join('|')}|`,
  ...rows.map((row) => `| ${row.join(' | ')} |`)].join('\n');
const SURFACE_BODY = ['# Shared result panel', '## Purpose\nUniform result panel.',
  `## Host Contract\n${table(['Direction', 'Name', 'Meaning', 'Required'], [['output', 'onRetry', 'Retry intent', 'yes']])}`,
  `## State Matrix\n${table(['State', 'Condition', 'UI'], ['loading', 'empty', 'error', 'success', 'disabled', 'refreshing'].map((state) => [state, state, state]))}`,
  `## Interaction Matrix\n${table(['User Action', 'Trigger', 'Result', 'Result Type', 'Target', 'Params', 'Analytics Event'], [['Retry', 'press', 'retry', 'state', 'result', '-', '-']])}`,
  '## Mutation Matrix\n없음', '## Data Requirements\n- none', '## API Candidates\n없음',
  `## Copy Keys\n${table(['Key', '문구', 'Status'], [['panel.retry', 'Retry', 'draft']])}`,
  '## Accessibility\n- labelled retry', '## Acceptance Criteria\n- [ ] same retry intent',
  `## Unknowns\n${table(['ID', 'Question', 'Status'], [])}`].join('\n\n');
const git = (root, ...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });

// `prefix` places the project below the Git top level (monorepo root/apps/web).
function repository(t, { prefix = '' } = {}) {
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'scoped-exec-')));
  const root = prefix ? path.join(repo, ...prefix.split('/')) : repo;
  fs.mkdirSync(root, { recursive: true });
  const outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'scoped-exec-request-')));
  t.after(() => { fs.rmSync(repo, { recursive: true, force: true }); fs.rmSync(outside, { recursive: true, force: true }); });
  const docs = new Map();
  function put(name, value) {
    const file = path.join(root, name); fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, value); return file;
  }
  function write(name, relative, fm, body) { const file = put(`${DOCS}/${relative}`, md(fm, body)); docs.set(name, file); return file; }
  function edit(name, update) {
    const file = docs.get(name), before = splitFrontmatter(fs.readFileSync(file, 'utf8'));
    const next = { fm: before.data, body: before.body }; update(next); fs.writeFileSync(file, md(next.fm, next.body));
  }
  const work = { version: 1, owners: [SURFACE, ...MEMBERS.map((id) => `screen:${id}`)], profiles: ['visual', 'api-contract', 'behavior'],
    role_limits: { visual: ['screen', 'domain_component', 'hook', 'test'], 'api-contract': ['api_client', 'test'],
      behavior: ['screen', 'domain_component', 'hook', 'api_client', 'test'] }, deny_paths: [] };
  put('.kit/policy.yaml', fs.readFileSync(DEFAULTS.policy, 'utf8'));
  put('.kit/adoption.yaml', `work_execution: ${JSON.stringify(work)}\n`);
  put('frontend-workflow.config.yaml', 'version: 1\npolicy_overlay: .kit/adoption.yaml\n');
  const layoutFile = put('.kit/layout.yaml', JSON.stringify({ roles: { route_entry: 'src/app/**',
    screen: 'src/features/{domain}/screens/**', domain_component: 'src/features/{domain}/components/**',
    hook: 'src/features/{domain}/hooks/**', api_client: 'src/api/**', test: 'src/features/{domain}/tests/**' } }));
  put('.kit/manifest.yaml', JSON.stringify({ version: 1, artifacts: {} }));
  put(`${DOCS}/app/navigation-map.md`, '---\nstatus: draft\n---\n\n# Navigation Map\n');
  put(`${DOCS}/design/component-catalog.md`, '# Component Catalog\n');
  for (const number of [0, 1, 2]) write(`rules-${number}.md`, `domains/result/rules/rules-${number}.md`, { artifact_id: `RULES-${number}`,
    artifact_type: 'domain-rules', domain: 'result', status: 'confirmed', approved_by: 'synthetic-test-owner', approved_at: '2026-09-23',
    decision_id: `fixture-rules-${number}` }, `## Rules\nKnown local behavior ${number}, without network calls.`);
  MEMBERS.forEach((id, index) => write(`screen-${index + 1}.md`, `domains/result/screens/${id.toLowerCase()}/screen-spec.md`, {
    artifact_id: `HOST-${index + 1}`, artifact_type: 'screen-spec', screen_id: id, domain: 'result', route: `/${id.toLowerCase()}`,
    status: 'draft', api_required: false, screen_entry: ENTRY(id),
    work_execution: { version: 1, units: [{ id: 'known', kind: 'behavior', contracts: [`artifact:RULES-${index + 1}#rules`], sources: [] }] },
  }, '## Notes\nExisting host.'));
  write('surface.md', 'domains/result/surfaces/result-panel/surface-spec.md', { artifact_id: 'SURFACE', artifact_type: 'shared-surface-spec',
    surface_id: 'RESULT-PANEL', domain: 'result', status: 'draft', api_required: false, member_screens: [...MEMBERS],
    implementation_paths: [`${SHARED}/**`],
    work_execution: { version: 1, units: [{ id: 'panel', kind: 'behavior', contracts: ['artifact:RULES-0#rules'], sources: [],
      host_units: Object.fromEntries(MEMBERS.map((id) => [id, 'known'])) }] },
  }, SURFACE_BODY);
  for (const file of [PANEL, ...MEMBERS.map(ENTRY)]) put(file, 'export default null;\n');
  function writeState(update = (state) => state) {
    const layout = loadLayoutProfile({ kitRoot: root, flags: { layout: layoutFile } });
    const state = buildState({ docsDir: path.join(root, DOCS), srcDir: path.join(root, 'src'), date: '2026-09-23', layout, projectRoot: root }).state;
    put(`${DOCS}/_meta/workflow-state.yaml`, JSON.stringify(update(state)));
  }
  function commit(message = 'baseline', updateState) {
    writeState(updateState);
    git(repo, 'add', '-A'); git(repo, 'commit', '-qm', message);
  }
  git(repo, 'init', '-q'); git(repo, 'config', 'maintenance.auto', 'false'); git(repo, 'config', 'gc.auto', '0'); git(repo, 'config', 'user.email', 'test@example.com'); git(repo, 'config', 'user.name', 'test');
  commit();
  function request(requests = [surfaceRequest()], origins = [], where = outside) {
    const file = path.join(where, 'request.json');
    fs.writeFileSync(file, JSON.stringify({ version: 1, origin_inputs: origins, requests })); return file;
  }
  const flags = (work) => ({ work, root, docs: DOCS, src: 'src', policy: '.kit/policy.yaml', manifest: '.kit/manifest.yaml', layout: '.kit/layout.yaml' });
  function prepare(t2, work = request()) {
    const preflight = prepareScopedWork(flags(work));
    t2.after(() => cleanupScopedWork(preflight));
    return preflight;
  }
  // Host-owned Figma mappings, their canonical inputs and a v2 register; the surface
  // visual unit selects M-001 of each host. `extra` adds register rows for other inputs.
  function visual({ extra = [] } = {}) {
    const summaries = [], effects = [], selectors = {};
    MEMBERS.forEach((id, index) => {
      const number = index + 1, input = `IN-20260923-figma-00${number}`, mapping = `MAP-${number}`;
      const anchor = `input:${input}#extracted-facts/01`;
      edit(`screen-${number}.md`, ({ fm }) => { fm.work_execution.units[0] = { id: 'known', kind: 'visual', contracts: [`artifact:${mapping}#component-mapping`], sources: [] }; });
      write(`mapping-${number}.md`, `domains/result/mappings/mapping-${number}.md`, { artifact_id: mapping, artifact_type: 'figma-component-mapping',
        screen_id: id, domain: 'result', status: 'draft', provenance_contract: 1 },
      `## Component Mapping\n${table(COMPONENT_MAPPING_COLUMNS, [['`M-001` · shared panel', 'Panel', `${SHARED}/Panel${number}.tsx`, 'Shared']])}\n\n` +
      `## Mapping Provenance\n${table(MAPPING_PROVENANCE_COLUMNS, [['M-001', 'inherit', 'node', 'inherit', anchor]])}`);
      put(`${DOCS}/inputs/input-${number}.md`, md({ input_id: input, input_type: 'figma', source_type: 'figma',
        source_ref: `figma://file/exec-fixture-${number}/node/${number}:1`, captured_at: '2026-09-23T00:00:00Z', captured_by: 'test',
        status: 'captured', affected_domains: ['result'], affected_screens: [id] }, '## Extracted Facts\n- Shared panel from this host.'));
      summaries.push([input, 'figma', 'simple-update', 'reconciled', 'accepted', `artifact:${mapping}`, '-', '-']);
      effects.push([input, '01', 'visual-evidence', 'simple-update', 'update', `artifact:${mapping}#component-mapping/M-001`, anchor, 'inherit', 'node', 'inherit']);
      selectors[id] = { mapping_ref: `artifact:${mapping}#component-mapping`, m_keys: ['M-001'] };
      put(`${SHARED}/Panel${number}.tsx`, `export const Panel${number} = () => null;\n`);
    });
    for (const row of extra) { summaries.push(row.summary); if (row.input) put(`${DOCS}/inputs/${row.file}`, row.input); }
    edit('surface.md', ({ fm }) => { fm.work_execution.units[0].kind = 'visual'; fm.work_execution.units[0].host_visual_evidence = selectors; });
    put(`${DOCS}/_meta/reconciliation-register.md`, md({ reconciliation_contract: 2, review_profile: 'reconcile-stage04-v1', structured_since: '2026-09-01T00:00:00Z' },
      `${table(REQUIRED_REGISTER_COLS, summaries)}\n\n## Reconciliation Items\n${table(REQUIRED_ITEM_COLS, effects)}`));
  }
  // An api-contract unit `api` on RESULT-001 selecting GET /results. The manifest
  // Source lists `source`; contracts/api/reply.ts carries the ts-type evidence.
  function api(source) {
    edit('screen-1.md', (doc) => {
      doc.fm.api_required = true;
      doc.fm.work_execution.units.push({ id: 'api', kind: 'api-contract', contracts: ['artifact:RULES-1#rules'], sources: [],
        api_candidates: [{ method: 'GET', path: '/results' }] });
      doc.body += `\n\n## API Candidates\n${table(['Method', 'Path', 'Confidence', 'Gate', 'Tracking', 'Slice Paths'],
        [['GET', '/results', 'confirmed', 'active', '', 'src/api/results/**']])}`;
    });
    write('api.md', 'api/api-manifest.md', { artifact_id: 'API', artifact_type: 'api-manifest', status: 'draft' },
      `## Endpoints\n${table(['Method', 'Path', 'Confidence', 'Linked Contract', 'Contract Kind', 'Source'],
        [['GET', '/results', 'confirmed', 'ResultsResponse', 'ts-type', source]])}`);
    put('contracts/api/reply.ts', 'export interface ResultsResponse { ok: boolean }\n');
  }
  return { repo, root, outside, docs, put, write, edit, commit, request, flags, prepare, visual, api };
}
const surfaceRequest = (targets = [PANEL]) => ({ owner: SURFACE, authority: 'scoped', unit: 'panel',
  targets: targets.map((file) => ({ path: file, change: 'M' })) });

test('D preflight: a scoped surface request is evaluated only on the immutable HEAD baseline', (t) => {
  const r = repository(t), preflight = r.prepare(t), env = publicScopedEnvelope(preflight);
  assert.equal(env.ready, true, JSON.stringify(env.denials)); assert.equal(env.work_contract, 1); assert.equal(env.authority, 'scoped');
  assert.equal(env.snapshot.commit, git(r.root, 'rev-parse', 'HEAD').trim());
  assert.equal(env.snapshot.tree, git(r.root, 'rev-parse', 'HEAD^{tree}').trim());
  assert.match(env.request_digest, /^sha256:[0-9a-f]{64}$/); assert.equal(env.snapshot.work_request.path, null);
  const [selected] = env.requests;
  assert.deepEqual([selected.owner, selected.unit, selected.kind, selected.ready], [SURFACE, 'panel', 'behavior', true]);
  assert.deepEqual(selected.path_authorizations, [{ path: PANEL, change: 'M', reasons: [], allowed: true }]);
  assert.deepEqual(selected.evidence.hosts.map((host) => [host.owner, host.host_satisfied]),
    MEMBERS.map((id) => [`screen:${id}`, true]));
  assert.deepEqual(selected.evidence.contracts, ['artifact:RULES-0#rules']);
  // Every file the scoped hosts read is pinned for the backstop, not only C's resources.
  const pinned = new Set(env.snapshot.authority_read_set.map((entry) => entry.path));
  for (const file of ['.kit/policy.yaml', '.kit/layout.yaml', '.kit/manifest.yaml',
    `${DOCS}/domains/result/rules/rules-1.md`, `${DOCS}/domains/result/rules/rules-2.md`,
    `${DOCS}/domains/result/surfaces/result-panel/surface-spec.md`]) assert.ok(pinned.has(file), file);
  // #250: the workflow state is computed from the baseline documents; the generated file is not pinned.
  assert.equal(pinned.has(`${DOCS}/_meta/workflow-state.yaml`), false);
  assert.ok(env.snapshot.authority_read_set.some((entry) => entry.source === 'artifact-index'));
  // Legacy readiness is preserved; its phase blockers are informational only.
  assert.ok(env.legacy_readiness[SURFACE]); assert.equal(Object.hasOwn(env, '_context'), false);
  assert.equal(env.approval_verified, false);
});

test('D preflight: uncommitted worktree edits cannot change baseline authority in either direction', (t) => {
  const r = repository(t);
  r.edit('rules-2.md', ({ fm }) => { fm.status = 'draft'; });
  assert.equal(r.prepare(t).ready, true, 'the committed confirmed contract is the baseline');
  r.commit('draft host contract');
  const blocked = r.prepare(t);
  assert.equal(blocked.ready, false);
  assert.ok(blocked.denials.some((entry) => entry.code === 'confirmed-behavior-contract-required' && entry.host === 'screen:RESULT-002'));
  r.edit('rules-2.md', ({ fm }) => { fm.status = 'confirmed'; });
  assert.equal(r.prepare(t).ready, false, 'a worktree repair is not baseline authority');
});

test('D preflight: a stale or missing generated state is not read; legacy structural errors are errors, not future requirements', (t) => {
  const r = repository(t);
  const selected = () => r.request([{ owner: 'screen:RESULT-001', authority: 'scoped', unit: 'known',
    targets: [{ path: ENTRY('RESULT-001'), change: 'M' }] }]);
  // #250: legacy readiness comes from the state computed from the committed documents.
  r.commit('drop a screen from the generated state', (state) => { delete state.screens['RESULT-001']; return state; });
  const stale = r.prepare(t, selected());
  assert.deepEqual(stale.errors, []); assert.ok(stale.legacy_readiness['screen:RESULT-001']);
  fs.rmSync(path.join(r.root, DOCS, '_meta/workflow-state.yaml'));
  git(r.repo, 'add', '-A'); git(r.repo, 'commit', '-qm', 'no generated state');
  const missing = r.prepare(t, selected());
  assert.deepEqual(missing.errors, []); assert.deepEqual(missing.legacy_readiness, stale.legacy_readiness);
  const s = repository(t); s.edit('surface.md', (doc) => { doc.body = doc.body.replace('| retry | state |', '| retry | route |'); }); s.commit('route edge');
  const invalid = s.prepare(t);
  assert.equal(invalid.ready, false); assert.ok(invalid.errors.some((entry) => entry.code === 'SW-AUTHORITY-INVALID' && entry.owner === SURFACE));
});

test('#250: scoped legacy readiness never follows a committed symbolic link out of the tree', { skip: process.platform === 'win32' }, (t) => {
  const r = repository(t);
  const external = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'scoped-exec-external-')));
  t.after(() => fs.rmSync(external, { recursive: true, force: true }));
  const hooks = path.join(r.root, `${PREFIX}/hooks`);
  fs.rmSync(hooks, { recursive: true, force: true }); fs.symlinkSync(external, hooks, 'dir');
  r.commit('linked hook root');
  const selected = () => r.request([{ owner: 'screen:RESULT-001', authority: 'scoped', unit: 'known',
    targets: [{ path: ENTRY('RESULT-001'), change: 'M' }] }]);
  const empty = r.prepare(t, selected());
  fs.writeFileSync(path.join(external, 'useResult.ts'), 'export const useResult = () => null;\n');
  const filled = r.prepare(t, selected());
  assert.deepEqual(filled.legacy_readiness, empty.legacy_readiness);
  assert.deepEqual(filled.requests, empty.requests);
});

test('D preflight: mixed documents, non A/M/D changes, unresolved origins and symlinked requests are input errors', (t) => {
  const r = repository(t);
  const current = { owner: 'screen:RESULT-001', authority: 'current', requested_mode: 'rough-fixture-ui', targets: [{ path: ENTRY('RESULT-001'), change: 'M' }] };
  assert.throws(() => r.prepare(t, r.request([current, surfaceRequest()])), /mixed current\/scoped/);
  assert.equal(isScopedWorkDocument({ requests: [current] }), false);
  assert.throws(() => r.prepare(t, r.request([{ ...surfaceRequest(), targets: [{ path: PANEL, change: 'R' }] }])), /A\/M\/D only/);
  assert.throws(() => r.prepare(t, r.request([surfaceRequest()], [{ input_id: 'IN-20260923-figma-009', source_refs: [] }])), /origin IN-20260923-figma-009/);
  const link = path.join(r.outside, 'link.json'); fs.symlinkSync(r.request(), link);
  assert.throws(() => r.prepare(t, link), /regular file required/);
  assert.throws(() => r.prepare(t, r.request([{ ...surfaceRequest(), unit: 'unknown-unit' }])), /unit/);
});

test('D preflight: a request inside the project is identified by its path and exact bytes', (t) => {
  const r = repository(t), file = r.request([surfaceRequest()], [], r.root);
  const env = publicScopedEnvelope(r.prepare(t, file));
  assert.equal(env.snapshot.work_request.path, 'request.json');
  assert.equal(env.snapshot.work_request.hash, `sha256:${createHash('sha256').update(fs.readFileSync(file)).digest('hex')}`);
});

test('D preflight: the materialized baseline is removed on cleanup', (t) => {
  const r = repository(t), preflight = prepareScopedWork(r.flags(r.request()));
  const baseline = preflight._context.baselineRoot;
  assert.ok(fs.existsSync(baseline)); cleanupScopedWork(preflight); assert.equal(fs.existsSync(baseline), false);
});

const NEW = `${SHARED}/New.tsx`;
const codes = (result) => result.violations.map((entry) => entry.code);
const withNew = () => [{ ...surfaceRequest(), targets: [{ path: NEW, change: 'A' }, { path: PANEL, change: 'M' }] }];

test('D backstop: only allowed requested regular-file A/M targets may change', (t) => {
  const r = repository(t), preflight = r.prepare(t, r.request(withNew()));
  assert.equal(preflight.ready, true, JSON.stringify(preflight.denials));
  const idle = evaluateScopedGit(preflight);
  assert.deepEqual(idle.implementation_records, []);
  assert.deepEqual(codes(idle).sort(), ['SW-GIT-MISSING-REQUESTED', 'SW-GIT-MISSING-REQUESTED']);
  r.put(PANEL, 'export default function Panel() { return null; }\n'); r.put(NEW, 'export const New = 1;\n');
  const done = evaluateScopedGit(preflight);
  assert.equal(done.ok, true, JSON.stringify(done.violations));
  assert.deepEqual(done.implementation_records.map((record) => `${record.status}:${record.projectPath}`).sort(), [`A:${NEW}`, `M:${PANEL}`]);
  assert.equal(done.snapshot.diff_kind, 'HEAD..worktree');
});

test('D backstop: an implementation diff cannot self-grant through authority, documents or requests', (t) => {
  const r = repository(t), preflight = r.prepare(t);
  r.put(PANEL, 'export const changed = 1;\n'); r.edit('rules-1.md', ({ fm }) => { fm.status = 'draft'; });
  const authority = evaluateScopedGit(preflight);
  assert.equal(authority.ok, false);
  assert.ok(authority.violations.some((entry) => entry.code === 'SW-GIT-AUTHORITY-CHANGED' && entry.path === `${DOCS}/domains/result/rules/rules-1.md`));
  const s = repository(t), second = s.prepare(t);
  s.put(PANEL, 'export const changed = 1;\n');
  s.put(`${DOCS}/domains/result/rules/late.md`, md({ artifact_id: 'LATE', artifact_type: 'domain-rules', domain: 'result', status: 'draft' }, '## Rules\nLate.'));
  const inventory = evaluateScopedGit(second);
  assert.ok(inventory.violations.some((entry) => entry.code === 'SW-GIT-AUTHORITY-CHANGED' && entry.source === 'artifact-index'), JSON.stringify(inventory.violations));
  const third = s.prepare(t, s.request()); fs.appendFileSync(path.join(s.outside, 'request.json'), '\n');
  assert.throws(() => evaluateScopedGit(third), /work request changed after preflight/);
});

test('D backstop: unrequested paths and delete/mode/type changes are violations', (t) => {
  const r = repository(t), preflight = r.prepare(t);
  r.put(PANEL, 'export const changed = 1;\n'); r.put('src/features/result/components/other/Other.tsx', 'export const other = 1;\n');
  assert.deepEqual(codes(evaluateScopedGit(preflight)), ['SW-GIT-UNREQUESTED']);
  // #276: a delete is a supported kind, so deleting a target requested as M is a kind mismatch.
  const d = repository(t), deleted = d.prepare(t); fs.rmSync(path.join(d.root, PANEL));
  assert.deepEqual(codes(evaluateScopedGit(deleted)).sort(), ['SW-GIT-MISSING-REQUESTED', 'SW-GIT-UNREQUESTED']);
  const m = repository(t), mode = m.prepare(t); m.put(PANEL, 'export const changed = 1;\n'); fs.chmodSync(path.join(m.root, PANEL), 0o755);
  assert.deepEqual(codes(evaluateScopedGit(mode)), ['SW-GIT-MODE']);
  const y = repository(t), type = y.prepare(t); fs.rmSync(path.join(y.root, PANEL)); fs.symlinkSync('Other.tsx', path.join(y.root, PANEL));
  const typed = codes(evaluateScopedGit(type));
  assert.ok(typed.includes('SW-GIT-UNSUPPORTED-CHANGE') || typed.includes('SW-GIT-TYPE'), JSON.stringify(typed));
});

const deleteRequest = () => [{ ...surfaceRequest(), targets: [{ path: PANEL, change: 'D' }] }];

test('#276 backstop: a ready unit deletes exactly the requested regular file', (t) => {
  const r = repository(t), preflight = r.prepare(t, r.request(deleteRequest()));
  assert.equal(preflight.ready, true, JSON.stringify(preflight.denials));
  assert.deepEqual(codes(evaluateScopedGit(preflight)), ['SW-GIT-MISSING-REQUESTED'], 'the requested delete has not happened yet');
  fs.rmSync(path.join(r.root, PANEL));
  const done = evaluateScopedGit(preflight);
  assert.equal(done.ok, true, JSON.stringify(done.violations));
  assert.deepEqual(done.implementation_records.map((record) => `${record.status}:${record.projectPath}`), [`D:${PANEL}`]);
  git(r.root, 'add', '-A');
  assert.equal(evaluateScopedGit(preflight, { staged: true }).ok, true, 'the staged index carries the same delete');
});

test('#276 backstop: only requested deletes pass; a modify or directory in place of a delete is a violation', (t) => {
  const other = `${SHARED}/Other.tsx`;
  const u = repository(t); u.put(other, 'export const other = 1;\n'); u.commit('second panel file');
  const unrequested = u.prepare(t, u.request(deleteRequest()));
  fs.rmSync(path.join(u.root, PANEL)); fs.rmSync(path.join(u.root, other));
  assert.deepEqual(codes(evaluateScopedGit(unrequested)), ['SW-GIT-UNREQUESTED']);
  const m = repository(t), modified = m.prepare(t, m.request(deleteRequest()));
  m.put(PANEL, 'export const kept = 1;\n');
  assert.deepEqual(codes(evaluateScopedGit(modified)).sort(), ['SW-GIT-MISSING-REQUESTED', 'SW-GIT-UNREQUESTED']);
  // A directory in place of the deleted file is new content under the old path: Git reports
  // the requested D plus an unrequested A, so the replacement cannot ride on the delete.
  const y = repository(t), replaced = y.prepare(t, y.request(deleteRequest()));
  fs.rmSync(path.join(y.root, PANEL)); y.put(`${PANEL}/inner.ts`, 'export const inner = 1;\n');
  const out = evaluateScopedGit(replaced);
  assert.deepEqual(out.violations.map((entry) => `${entry.code}:${entry.path}`).sort(),
    [`SW-GIT-TYPE:${PANEL}`, `SW-GIT-UNREQUESTED:${PANEL}/inner.ts`]);
  // A delete removes regular files only: deleting a baseline symlink is also a type violation.
  const s = repository(t), link = `${SHARED}/Link.tsx`;
  fs.symlinkSync('Panel.tsx', path.join(s.root, link)); s.commit('panel link');
  const symlinked = s.prepare(t, s.request(deleteRequest()));
  // unlinkSync: Node 24's rmSync silently keeps a dangling symlink.
  fs.rmSync(path.join(s.root, PANEL)); fs.unlinkSync(path.join(s.root, link));
  assert.deepEqual(evaluateScopedGit(symlinked).violations.map((entry) => `${entry.code}:${entry.path}`).sort(),
    [`SW-GIT-TYPE:${link}`, `SW-GIT-UNREQUESTED:${link}`]);
});

test('#276 backstop: a worktree delete leaves nothing at the path, not even an empty or ignored-only directory', (t) => {
  // Neither directory produces a Git record of its own, so only the target's presence shows it.
  const e = repository(t), empty = e.prepare(t, e.request(deleteRequest()));
  fs.rmSync(path.join(e.root, PANEL)); fs.mkdirSync(path.join(e.root, PANEL));
  assert.deepEqual(evaluateScopedGit(empty).violations.map((entry) => `${entry.code}:${entry.path}`), [`SW-GIT-TYPE:${PANEL}`]);
  // The index carries only the delete, and --staged evaluates the index.
  git(e.root, 'add', '-A');
  assert.equal(evaluateScopedGit(empty, { staged: true }).ok, true);
  const i = repository(t), ignored = i.prepare(t, i.request(deleteRequest()));
  fs.appendFileSync(path.join(i.root, '.git', 'info', 'exclude'), '*.log\n');
  fs.rmSync(path.join(i.root, PANEL)); i.put(`${PANEL}/trace.log`, 'ignored\n');
  assert.deepEqual(evaluateScopedGit(ignored).violations.map((entry) => `${entry.code}:${entry.path}`), [`SW-GIT-TYPE:${PANEL}`]);
});

test('#276 backstop: a requested delete and add that Git pairs as a rename stay a rename violation', (t) => {
  const pair = () => [{ ...surfaceRequest(), targets: [{ path: PANEL, change: 'D' }, { path: NEW, change: 'A' }] }];
  // Unrelated content: Git keeps the delete and the add as separate records, and both pass.
  const r = repository(t), separate = r.prepare(t, r.request(pair()));
  assert.equal(separate.ready, true, JSON.stringify(separate.denials));
  fs.rmSync(path.join(r.root, PANEL)); r.put(NEW, 'export const fresh = 2;\nexport const more = 3;\n');
  const kept = evaluateScopedGit(separate);
  assert.equal(kept.ok, true, JSON.stringify(kept.violations));
  // The same bytes under the new path are a move: Git reports R, which scoped work still rejects.
  const m = repository(t), moved = m.prepare(t, m.request(pair()));
  const bytes = fs.readFileSync(path.join(m.root, PANEL)); fs.rmSync(path.join(m.root, PANEL)); m.put(NEW, bytes);
  assert.deepEqual(codes(evaluateScopedGit(moved)).sort(),
    ['SW-GIT-MISSING-REQUESTED', 'SW-GIT-MISSING-REQUESTED', 'SW-GIT-UNSUPPORTED-CHANGE']);
});

test('#276 backstop: a delete of a target denied at the baseline stays denied', (t) => {
  const r = repository(t); r.edit('rules-2.md', ({ fm }) => { fm.status = 'draft'; }); r.commit('draft host contract');
  const preflight = r.prepare(t, r.request(deleteRequest())); assert.equal(preflight.ready, false);
  fs.rmSync(path.join(r.root, PANEL));
  const result = evaluateScopedGit(preflight);
  assert.equal(result.ok, false); assert.deepEqual(codes(result), ['SW-GIT-DENIED-TARGET']);
});

test('D backstop: a target denied at the baseline stays denied after implementation', (t) => {
  const r = repository(t); r.edit('rules-2.md', ({ fm }) => { fm.status = 'draft'; }); r.commit('draft host contract');
  const preflight = r.prepare(t); assert.equal(preflight.ready, false);
  r.put(PANEL, 'export const changed = 1;\n');
  const result = evaluateScopedGit(preflight);
  assert.equal(result.ok, false); assert.deepEqual(codes(result), ['SW-GIT-DENIED-TARGET']);
});

test('D backstop: --staged evaluates the index, not unstaged worktree bytes', (t) => {
  const r = repository(t), preflight = r.prepare(t);
  r.put(PANEL, 'export const staged = 1;\n'); git(r.root, 'add', PANEL);
  r.put('src/features/result/components/other/Unstaged.tsx', 'export const unstaged = 1;\n');
  const staged = evaluateScopedGit(preflight, { staged: true });
  assert.equal(staged.ok, true, JSON.stringify(staged.violations)); assert.equal(staged.snapshot.diff_kind, 'HEAD..index');
  assert.deepEqual(codes(evaluateScopedGit(preflight)), ['SW-GIT-UNREQUESTED']);
});

test('#255: only a baseline GENERATED header denies a codegen output glob; removing it in the index does not help', (t) => {
  const r = repository(t), hook = `${PREFIX}/hooks/result-1/useResult.ts`;
  r.edit('screen-1.md', ({ fm }) => { fm.work_execution.private_paths = { hook: [`${PREFIX}/hooks/result-1/**`] }; });
  r.put('.kit/manifest.yaml', JSON.stringify({ version: 1, artifacts: { codegen: { kind: 'generated', generated: true,
    do_not_edit: true, outputs: [{ path: 'src/features/{domain}/hooks/**', role: 'hook' }] } } }));
  r.put(hook, 'export const useResult = () => null;\n'); r.commit('hand-written hook');
  const selected = () => r.request([{ owner: 'screen:RESULT-001', authority: 'scoped', unit: 'known', targets: [{ path: hook, change: 'M' }] }]);
  const written = r.prepare(t, selected());
  assert.equal(written.ready, true, JSON.stringify(written.denials));
  r.put(hook, 'export const useResult = () => 1;\n'); git(r.root, 'add', hook);
  assert.equal(evaluateScopedGit(written, { staged: true }).ok, true);

  r.put(hook, '// GENERATED FILE - DO NOT EDIT\nexport const useResult = () => null;\n'); r.commit('generated hook');
  r.put(hook, 'export const useResult = () => 1;\n'); git(r.root, 'add', hook);
  const generated = r.prepare(t, selected());
  assert.equal(generated.ready, false);
  assert.ok(generated.requests[0].path_authorizations[0].reasons.some((entry) => entry.code === 'generated-path'),
    JSON.stringify(generated.requests[0].path_authorizations));
  assert.deepEqual(codes(evaluateScopedGit(generated, { staged: true })), ['SW-GIT-DENIED-TARGET']);
});

test('D backstop: API evidence directory membership is compared against the baseline listing', (t) => {
  const r = repository(t); r.put('contracts/api/one.yaml', 'openapi: 3.0.0\n'); r.commit('api evidence');
  const preflight = r.prepare(t);
  // The profile records listings for directory evidence sources; inject one here to
  // exercise the backstop comparison without an API-candidate fixture.
  preflight.snapshot.scoped_directory_read_set = [{ file: 'contracts/api', entries: [['one.yaml', 'file']] }];
  r.put(PANEL, 'export const changed = 1;\n');
  assert.equal(evaluateScopedGit(preflight).ok, true);
  r.put('contracts/api/two.yaml', 'openapi: 3.0.0\n');
  assert.ok(codes(evaluateScopedGit(preflight)).includes('SW-GIT-EVIDENCE-DIRECTORY-CHANGED'));
});

const CLIENT = 'src/api/results/client.ts';
const apiRequest = () => [{ owner: 'screen:RESULT-001', authority: 'scoped', unit: 'api', targets: [{ path: CLIENT, change: 'A' }] }];

test('D backstop: a missing API evidence source created as a requested file is an evidence change in the worktree and index', (t) => {
  const r = repository(t); r.api(`contracts/api/reply.ts, ${CLIENT}`); r.commit('two API evidence sources');
  const preflight = r.prepare(t, r.request(apiRequest()));
  assert.equal(preflight.ready, true, JSON.stringify([preflight.denials, preflight.errors]));
  assert.ok(preflight.snapshot.scoped_directory_read_set.some((entry) => entry.file === CLIENT && entry.entries === null));
  // The allowed, requested A target is also the evidence source that was missing.
  r.put(CLIENT, 'export interface ResultsResponse { ok: string }\n');
  assert.deepEqual(codes(evaluateScopedGit(preflight)), ['SW-GIT-EVIDENCE-DIRECTORY-CHANGED']);
  git(r.repo, 'add', CLIENT);
  assert.deepEqual(codes(evaluateScopedGit(preflight, { staged: true })), ['SW-GIT-EVIDENCE-DIRECTORY-CHANGED']);
});

test('D backstop: a Git-ignored new entry in a consumed API evidence directory is observed in the worktree only', (t) => {
  const r = repository(t); r.api('contracts/api'); r.put('.gitignore', 'contracts/api/local.ts\n'); r.commit('API evidence directory');
  const preflight = r.prepare(t, r.request(apiRequest()));
  assert.equal(preflight.ready, true, JSON.stringify([preflight.denials, preflight.errors]));
  assert.ok(preflight.snapshot.scoped_directory_read_set.some((entry) => entry.file === 'contracts/api' && JSON.stringify(entry.entries) === '[["reply.ts","file"]]'));
  r.put(CLIENT, 'export const client = 1;\n');
  assert.deepEqual(codes(evaluateScopedGit(preflight)), []);
  r.put('contracts/api/local.ts', 'export interface ResultsResponse { ok: string }\n');
  assert.deepEqual(codes(evaluateScopedGit(preflight)), ['SW-GIT-EVIDENCE-DIRECTORY-CHANGED']);
  // --staged evaluates the index, which cannot hold the ignored file.
  git(r.repo, 'add', CLIENT);
  assert.deepEqual(codes(evaluateScopedGit(preflight, { staged: true })), []);
});

test('D run: an evidence change before any implementation is kept by the public runner, not reported as ready for work', (t) => {
  const r = repository(t); r.api('contracts/api'); r.put('.gitignore', 'contracts/api/local.ts\n'); r.commit('API evidence directory');
  const work = r.request(apiRequest());
  const packet = path.join(r.outside, 'prework.md');
  fs.writeFileSync(packet, renderScopedPacketMarkdown(r.prepare(t, work)));
  const run = (extra = []) => {
    const result = spawnSync(process.execPath, [path.join(KIT_ROOT, 'scripts', 'workflow-run.mjs'), '--work', work, '--root', r.root, '--docs', DOCS,
      '--src', 'src', '--policy', '.kit/policy.yaml', '--manifest', '.kit/manifest.yaml', '--layout', '.kit/layout.yaml', ...extra, '--json'],
    { cwd: r.root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, timeout: 120000 });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    return JSON.parse(result.stdout);
  };
  // Before work only the requested change is missing: that is the ordinary ready state.
  const ready = run();
  assert.equal(ready.state, 'HALT_READY_FOR_WORK'); assert.equal(Object.hasOwn(ready, 'backstop'), false);
  // An ignored sibling joins the consumed evidence directory; the requested file does not exist yet.
  r.put('contracts/api/local.ts', 'export interface ResultsResponse { ok: string }\n');
  const held = run();
  assert.equal(held.state, 'HALT_AMBIGUITY');
  assert.deepEqual(held.backstop.implementation_records, []);
  assert.deepEqual(held.backstop.violations.map((entry) => entry.code).sort(), ['SW-GIT-EVIDENCE-DIRECTORY-CHANGED', 'SW-GIT-MISSING-REQUESTED']);
  const checked = run(['--packet', packet, '--out', path.join(r.outside, 'after')]);
  assert.equal(checked.state, 'HALT_AMBIGUITY');
  assert.deepEqual(checked.backstop, held.backstop);
  assert.equal(checked.checkpoint.matched, true);
  assert.ok(fs.existsSync(path.join(r.outside, 'after/run-report.md')));
});

const ORIGIN = 'IN-20260923-figma-001';
const visualRequest = () => [{ owner: SURFACE, authority: 'scoped', unit: 'panel', targets: [{ path: `${SHARED}/Panel1.tsx`, change: 'M' }] }];
const hostRequest = () => [{ owner: 'screen:RESULT-001', authority: 'scoped', unit: 'known', targets: [{ path: ENTRY('RESULT-001'), change: 'M' }] }];

const COPY_INPUT = 'IN-20261118-meeting-001';
function metadataExecutionFixture(t, extra = 'extra: { nested: { note: ordinary metadata } }') {
  const r = repository(t), input = `${DOCS}/inputs/metadata-copy.md`;
  r.put(input, `---
input_id: ${COPY_INPUT}
input_type: meeting
source_type: meeting
source_ref: meeting:execution-metadata-regression
captured_at: '2026-11-18T00:00:00Z'
captured_by: test
status: captured
affected_domains: [other]
affected_screens: [OTHER-001]
${extra}
---
## Extracted Facts
- Unselected metadata still participates in every fresh source index.
`);
  r.commit('unselected execution input');
  const work = r.request(hostRequest()), temporary = path.join(r.outside, 'snapshots');
  fs.mkdirSync(temporary);
  const countsFile = path.join(r.outside, 'copies.json'), preload = path.join(r.outside, 'copies.cjs');
  // Count native copies in the actual public run. This observes the existing
  // input collection boundary without adding a caller-selected reuse option.
  fs.writeFileSync(preload, `
const fs = require('node:fs'), { types } = require('node:util');
const clone = globalThis.structuredClone;
let copies = 0;
globalThis.structuredClone = function(value, ...args) {
  if (value && typeof value === 'object' && !types.isProxy(value) &&
      Object.getOwnPropertyDescriptor(value, 'input_id')?.value === ${JSON.stringify(COPY_INPUT)}) copies++;
  return clone.call(this, value, ...args);
};
process.on('exit', () => fs.writeFileSync(${JSON.stringify(countsFile)}, JSON.stringify({ copies })));
`);
  const run = (count = false) => {
    const head = git(r.repo, 'rev-parse', 'HEAD'), tree = git(r.repo, 'rev-parse', 'HEAD^{tree}');
    const index = fs.readFileSync(path.join(r.repo, '.git/index'));
    const result = spawnSync(process.execPath, [...(count ? ['--require', preload] : []),
      path.join(KIT_ROOT, 'scripts/workflow-run.mjs'), '--work', work, '--root', r.root, '--docs', DOCS,
      '--src', 'src', '--policy', '.kit/policy.yaml', '--manifest', '.kit/manifest.yaml', '--layout', '.kit/layout.yaml', '--json'],
    { cwd: r.root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, timeout: 120000,
      env: { ...process.env, TMPDIR: temporary, TMP: temporary, TEMP: temporary } });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.equal(result.stderr, '');
    assert.deepEqual(fs.readdirSync(temporary), [], 'the public run cleans its owned snapshot');
    assert.equal(git(r.repo, 'status', '--porcelain'), '');
    assert.equal(git(r.repo, 'rev-parse', 'HEAD'), head);
    assert.equal(git(r.repo, 'rev-parse', 'HEAD^{tree}'), tree);
    assert.deepEqual(fs.readFileSync(path.join(r.repo, '.git/index')), index);
    return { stdout: result.stdout, report: JSON.parse(result.stdout),
      copies: count ? JSON.parse(fs.readFileSync(countsFile, 'utf8')).copies : null };
  };
  return { r, input, work, run };
}

test('scoped execution: owned input metadata is copied once and unselected input bytes remain authority', (t) => {
  const { r, input, work, run } = metadataExecutionFixture(t);
  const counted = run(true), plain = run();
  assert.equal(counted.copies, 1, 'prepare the unselected input once across all fresh source resolvers');
  assert.equal(counted.report.state, 'HALT_READY_FOR_WORK');
  assert.equal(counted.stdout, plain.stdout, 'metadata copy instrumentation cannot change the full public result');
  const preflight = r.prepare(t, work);
  const entry = preflight.snapshot.authority_read_set.find((record) => record.source === 'project' && record.path === input);
  assert.equal(entry?.hash, `sha256:${createHash('sha256').update(fs.readFileSync(path.join(r.root, input))).digest('hex')}`);
  fs.appendFileSync(path.join(r.root, input), '\nA later input byte change.\n');
  assert.ok(codes(evaluateScopedGit(preflight)).includes('SW-GIT-AUTHORITY-CHANGED'),
    'prepared metadata cannot exempt an unselected canonical input from the fresh Git backstop');
});

test('scoped execution: cyclic metadata keeps the existing per-resolver copy path', (t) => {
  const { run } = metadataExecutionFixture(t, 'extra: &cycle\n  self: *cycle');
  const counted = run(true), plain = run();
  assert.ok(counted.copies > 1, 'non-plain metadata still reaches each ordinary native clone');
  assert.equal(counted.report.state, 'HALT_READY_FOR_WORK');
  assert.equal(counted.stdout, plain.stdout, 'fallback preserves the complete public run result');
});

test('W35: a connected origin is preserved from the scoped preflight into packet transport', (t) => {
  const r = repository(t); r.visual(); r.commit('visual evidence');
  const preflight = r.prepare(t, r.request(hostRequest(), [{ input_id: ORIGIN, source_refs: [] }]));
  const env = publicScopedEnvelope(preflight);
  assert.equal(env.ready, true, JSON.stringify(env.denials));
  assert.deepEqual(env.origin_inputs.map((origin) => [origin.input_id, origin.path, origin.reconcile_status, origin.reconcile_result]),
    [[ORIGIN, `${DOCS}/inputs/input-1.md`, 'reconciled', 'accepted']]);
  assert.match(env.origin_inputs[0].raw_hash, /^sha256:[0-9a-f]{64}$/);
  assert.ok(env.requests[0].evidence.coverage.some((entry) => entry.input_id === ORIGIN && entry.accepted_for_source));
  const packet = scopedPacketEnvelope(preflight);
  assert.doesNotThrow(() => assertScopedPacketMatches(preflight, packet));
  assert.throws(() => assertScopedPacketMatches(preflight, { ...packet, origin_inputs: [] }), /origin identity\/hash changed/);
  assert.throws(() => assertScopedPacketMatches(preflight, { ...packet, request_digest: `sha256:${'0'.repeat(64)}` }), /request digest changed/);
});

test('W33/W35: a surface keeps the origin for every host subrequest; an unexplained host relation stays non-ready', (t) => {
  const r = repository(t); r.visual(); r.commit('visual evidence');
  const preflight = r.prepare(t, r.request(visualRequest(), [{ input_id: ORIGIN, source_refs: [] }]));
  assert.equal(preflight.ready, false);
  // Host 1 and the surface explain the origin through the selected mapping evidence;
  // host 2 needs its own reviewed routing (no-effect-on-unit), never a borrowed pass.
  assert.deepEqual(preflight.denials.map((entry) => [entry.code, entry.host ?? null, entry.input_id]),
    [['origin-input-unreconciled', 'screen:RESULT-002', ORIGIN]]);
  assert.equal(publicScopedEnvelope(preflight).origin_inputs[0].input_id, ORIGIN);
});

test('W05: an unrelated partial input stays a warning and does not deny the selected scoped unit', (t) => {
  const r = repository(t);
  const other = 'IN-20260923-figma-009';
  // Captured before structured_since: a legacy row without Items, still partially reconciled.
  r.visual({ extra: [{ summary: [other, 'figma', 'simple-update', 'partially-reconciled', 'pending', '-', '-', '-'], file: 'input-9.md',
    input: md({ input_id: other, input_type: 'figma', source_type: 'figma', source_ref: 'figma://file/unrelated/node/9:1',
      captured_at: '2026-08-15T00:00:00Z', captured_by: 'test', status: 'captured', affected_domains: ['result'], affected_screens: ['RESULT-001'] },
    '## Extracted Facts\n- Unrelated partial detail.') }] });
  r.commit('unrelated partial input');
  const preflight = r.prepare(t, r.request(hostRequest()));
  assert.equal(preflight.ready, true, JSON.stringify([preflight.denials, preflight.errors]));
  assert.ok(preflight.reconciliation_warnings.some((entry) => /RR-LIFECYCLE-101/.test(entry.message)), JSON.stringify(preflight.reconciliation_warnings));
});

test('W06: selected coverage report files are read from the committed baseline, never assumed', (t) => {
  const r = repository(t); r.visual(); r.commit('visual evidence');
  const review = `${DOCS}/_meta/reviews/result-review.md`;
  const requests = [{ ...hostRequest()[0], coverage_reports: [review] }];
  assert.throws(() => r.prepare(t, r.request(requests)), /result-review\.md/);
  r.put(review, '# Review\n\nNo structured coverage attachment.\n');
  assert.throws(() => r.prepare(t, r.request(requests)), /result-review\.md/, 'an uncommitted report is not baseline evidence');
  r.commit('review file without a receipt fence');
  assert.throws(() => r.prepare(t, r.request(requests)), /no root work-coverage fence: .*result-review\.md/);
});

test('W23: a project below the Git top level keeps repository paths and reports outside-root changes', (t) => {
  const r = repository(t, { prefix: 'apps/web' }), preflight = r.prepare(t);
  const env = publicScopedEnvelope(preflight);
  assert.equal(env.ready, true, JSON.stringify(env.denials)); assert.equal(env.snapshot.project_prefix, 'apps/web');
  assert.ok(env.snapshot.authority_read_set.some((entry) => entry.path === '.kit/policy.yaml'), 'authority paths stay project-relative');
  r.put(PANEL, 'export const changed = 1;\n');
  const inside = evaluateScopedGit(preflight);
  assert.equal(inside.ok, true, JSON.stringify(inside.violations));
  assert.deepEqual(inside.implementation_records.map((record) => [record.path, record.projectPath]), [[`apps/web/${PANEL}`, PANEL]]);
  fs.writeFileSync(path.join(r.repo, 'README.md'), '# outside the project\n');
  assert.deepEqual(evaluateScopedGit(preflight).violations.map((entry) => entry.code), ['SW-GIT-OUTSIDE-ROOT']);
});

test('W27: six arrival orders of three reconciled inputs keep the same scoped permit, and origin order is irrelevant', (t) => {
  const r = repository(t), planning = 'IN-20260923-planning-003';
  // A third, non-Figma input reconciled before structured_since (a legacy row without Items).
  r.visual({ extra: [{ summary: [planning, 'planning', 'simple-update', 'reconciled', 'accepted', '-', '-', '-'], file: 'input-3.md',
    input: md({ input_id: planning, input_type: 'planning', source_type: 'planning-doc', source_ref: 'docs://planning/result-panel',
      captured_at: '2026-08-20T00:00:00Z', captured_by: 'test', status: 'captured', affected_domains: ['result'], affected_screens: ['RESULT-001'] },
    '## Extracted Facts\n- Retry copy stays unchanged.') }] });
  r.commit('three reconciled inputs');
  const ids = [ORIGIN, 'IN-20260923-figma-002', planning];
  const decide = (preflight) => {
    const env = publicScopedEnvelope(preflight);
    return JSON.stringify({ ready: env.ready, denials: env.denials, origins: env.origin_inputs.map((origin) => [origin.input_id, origin.raw_hash]),
      requests: env.requests.map(({ owner, unit, ready, path_authorizations, prerequisite_denials, evidence }) =>
        ({ owner, unit, ready, path_authorizations, prerequisite_denials, evidence })) });
  };
  // Rewrite the register and Items rows as if the three inputs had been reconciled in `order`.
  const register = path.join(r.root, DOCS, '_meta/reconciliation-register.md'), original = fs.readFileSync(register, 'utf8');
  const arrange = (order) => {
    const lines = original.split('\n');
    for (let index = 0; index < lines.length;) {
      if (!lines[index].startsWith('| IN-')) { index += 1; continue; }
      let end = index; while (end < lines.length && lines[end].startsWith('| IN-')) end += 1;
      const rows = lines.slice(index, end), arranged = order.flatMap((i) => rows.filter((row) => row.split('|')[1].trim() === ids[i]));
      assert.equal(arranged.length, rows.length);
      lines.splice(index, end - index, ...arranged); index = end;
    }
    return lines.join('\n');
  };
  const orders = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]], hosts = new Set(), surfaces = new Set();
  for (const order of orders) {
    const text = arrange(order);
    if (text !== fs.readFileSync(register, 'utf8')) { fs.writeFileSync(register, text); r.commit(`arrival ${order.join('')}`); }
    const host = r.prepare(t, r.request(hostRequest(), [{ input_id: ORIGIN, source_refs: [] }]));
    assert.equal(host.ready, true, JSON.stringify([order, host.denials, host.errors]));
    hosts.add(decide(host));
    // The surface aggregates both hosts' Items; checked at the first and the fully reversed arrival.
    if (order === orders[0] || order === orders.at(-1)) {
      const surface = r.prepare(t, r.request(visualRequest()));
      assert.equal(surface.ready, true, JSON.stringify([order, surface.denials, surface.errors]));
      surfaces.add(decide(surface));
    }
  }
  assert.deepEqual([hosts.size, surfaces.size], [1, 1]);
  // The caller's origin listing order is not an arrival order either.
  const origins = ids.slice(0, 2).map((input_id) => ({ input_id, source_refs: [] }));
  assert.equal(decide(r.prepare(t, r.request(hostRequest(), [...origins].reverse()))), decide(r.prepare(t, r.request(hostRequest(), origins))));
});

test('W13: missing, foreign or stale Decision scopes deny scoped work; no scope state changes the legacy cap', (t) => {
  const r = repository(t), owner = 'screen:RESULT-001', decisionRef = 'decision:D-ONE@open-decision-register';
  const home = (scopes = {}) => r.write('decisions.md', 'global/open-decisions.md', { artifact_id: 'open-decision-register',
    artifact_type: 'open-decision-register', status: 'draft', ...scopes },
  `## Open Decisions\n${table(['ID', 'Decision Needed', 'Options', 'Blocking Mode', 'Owner', 'Status'], [['D-ONE', 'Choose the retry behavior.', 'A / B', 'rough-fixture-ui', 'PM', 'open']])}`);
  const scope = (fields = {}) => ({ decision_work_scopes: { version: 1, bindings: [{ decision_id: 'D-ONE', owner, known_units: ['known'], blocks: [],
    basis_digest: `sha256:${'0'.repeat(64)}`, approval_ref: 'review:synthetic-only', ...fields }] } });
  const outcome = (scopes, message) => {
    home(scopes); r.commit(message);
    const preflight = r.prepare(t, r.request(hostRequest()));
    compareIndependent(preflight);
    const env = publicScopedEnvelope(preflight);
    return { ready: env.ready, codes: env.denials.map((entry) => entry.code), legacy: env.legacy_readiness[owner] };
  };
  r.edit('screen-1.md', ({ fm }) => { fm.decision_refs = ['D-ONE']; });
  const blocked = [outcome(undefined, 'no scope'), outcome(scope({ owner: 'screen:RESULT-002' }), 'another owner scope'), outcome(scope(), 'stale scope')];
  for (const entry of blocked) assert.deepEqual([entry.ready, entry.codes], [false, ['unit-decision-blocked']]);
  // A person reviews the scope and records the current basis digest.
  const docsDir = path.join(r.root, DOCS);
  const { basis_digest: digest } = resolveScopedBindingBasis({ owner, unit: 'known', decisionRef, projectRoot: r.root, docsDir, kitRoot: path.join(r.root, '.kit'),
    policyFile: path.join(r.root, '.kit/policy.yaml'), policyOverlayFile: path.join(r.root, '.kit/adoption.yaml'),
    layoutFile: path.join(r.root, '.kit/layout.yaml'), manifestFile: path.join(r.root, '.kit/manifest.yaml'),
    registerFile: path.join(docsDir, '_meta/reconciliation-register.md'), inputArtifacts: [],
    targetIndex: buildReconciliationTargetIndex({ docs: [...r.docs.values()].map((file) => ({ file, fm: splitFrontmatter(fs.readFileSync(file, 'utf8')).data })) }) });
  const current = outcome(scope({ basis_digest: digest }), 'current scope');
  assert.deepEqual([current.ready, current.codes], [true, []]);
  assert.equal(blocked[0].legacy.__decision_cap, 'screen-skeleton');
  for (const entry of [...blocked, current]) assert.deepEqual(entry.legacy, blocked[0].legacy);
});

test('#269: a legacy source connected for an adopted surface host is listed in that host evidence', (t) => {
  const r = repository(t), input = 'IN-20260801-meeting-001';
  r.edit('rules-1.md', ({ fm }) => { fm.sources = [{ type: 'meeting', ref: input }]; });
  r.put(`${DOCS}/inputs/input-legacy.md`, md({ input_id: input, input_type: 'meeting', source_type: 'meeting', source_ref: 'meeting:legacy-host',
    captured_at: '2026-08-01T00:00:00Z', captured_by: 'test', status: 'captured', affected_domains: ['result'], affected_screens: ['RESULT-001'] },
  '## Extracted Facts\n- Legacy host fact.'));
  r.put(`${DOCS}/_meta/reconciliation-register.md`, md({ reconciliation_contract: 2, review_profile: 'reconcile-stage04-v1', structured_since: '2026-09-01T00:00:00Z' },
    `${table(REQUIRED_REGISTER_COLS, [[input, 'meeting', 'simple-update', 'reconciled', 'accepted', 'artifact:RULES-1', '-', '-']])}\n\n` +
    `## Reconciliation Items\n${table(REQUIRED_ITEM_COLS, [])}`));
  r.commit('legacy host source');
  const env = publicScopedEnvelope(r.prepare(t)), [selected] = env.requests;
  assert.equal(env.ready, true, JSON.stringify(env.denials));
  assert.equal(Object.hasOwn(selected.evidence, 'legacy_sources'), false); // the surface unit itself does not cite it
  assert.deepEqual(selected.evidence.hosts.map((host) => [host.owner, (host.legacy_sources ?? []).map((entry) => [entry.input_id, entry.summary.result])]),
    [['screen:RESULT-001', [[input, 'accepted']]], ['screen:RESULT-002', []]]);
  assert.ok(env.required_reviews.some((entry) => entry.startsWith(`Legacy summary-only source ${input} (reconciled + accepted)`)));
});

test('#262: a Conflict naming only a legacy-current host still denies the surface; that host checks no Conflicts (r2)', (t) => {
  const r = repository(t), overlay = path.join(r.root, '.kit/adoption.yaml');
  // RESULT-002 stays on legacy readiness and hosts the panel as legacy-current.
  fs.writeFileSync(overlay, fs.readFileSync(overlay, 'utf8').replace(',"screen:RESULT-002"', ''));
  r.edit('screen-2.md', ({ fm }) => { delete fm.work_execution; });
  r.edit('surface.md', ({ fm }) => { fm.work_execution.units[0].host_units['RESULT-002'] = 'legacy-current'; });
  r.commit('legacy host');
  assert.equal(publicScopedEnvelope(r.prepare(t)).ready, true, 'the legacy host consents without the Conflict');
  r.write('conflicts.md', 'global/conflicts.md', { artifact_id: 'conflicts', artifact_type: 'conflicts', status: 'draft' },
    `# Conflicts\n\n${table(['ID', '충돌 지점', 'A (출처/값)', 'B (출처/값)', '영향 화면', 'Status'],
      [['C-ONE', 'Retry copy', 'Planning: Retry', 'Figma: Try again', 'RESULT-002', 'open']])}`);
  r.commit('conflict naming the legacy host');
  const out = publicScopedEnvelope(r.prepare(t));
  assert.equal(out.ready, false);
  assert.deepEqual(out.denials.map((entry) => [entry.code, entry.owner, entry.host ?? null, entry.application?.uncertainty]),
    [['unit-uncertainty-unresolved', SURFACE, null, 'conflict:C-ONE@conflicts']], 'the surface keeps the row its legacy host cannot check');
});

test('#262: a Conflict named for an adopted host denies it until a current binding narrows it, listed in that host evidence', (t) => {
  const r = repository(t), owner = 'screen:RESULT-001', uncertaintyRef = 'conflict:C-ONE@conflicts';
  const register = (scopes = {}) => r.write('conflicts.md', 'global/conflicts.md', { artifact_id: 'conflicts', artifact_type: 'conflicts',
    status: 'draft', ...scopes }, `# Conflicts\n\n${table(['ID', '충돌 지점', 'A (출처/값)', 'B (출처/값)', '영향 화면', 'Status'],
    [['C-ONE', 'Retry copy', 'Planning: Retry', 'Figma: Try again', 'RESULT-001', 'open']])}`);
  const scope = (fields = {}) => ({ uncertainty_work_scopes: { version: 1, bindings: [{ conflict_id: 'C-ONE', owner, known_units: ['known'],
    blocks: [], basis_digest: `sha256:${'0'.repeat(64)}`, approval_ref: 'review:synthetic-only', ...fields }] } });
  const run = (scopes, message) => { register(scopes); r.commit(message); return publicScopedEnvelope(r.prepare(t)); };
  const hostScopes = (env) => env.requests[0].evidence.hosts.map((host) => [host.owner, host.uncertainty_scopes ?? []]);
  const narrowed = (env) => env.required_reviews.filter((entry) => entry.startsWith('Uncertainty scope '));

  const open = run(undefined, 'named conflict');
  assert.equal(open.ready, false);
  assert.deepEqual(open.denials.map((entry) => [entry.code, entry.prerequisite, entry.host, entry.application?.uncertainty]),
    [['unit-uncertainty-unresolved', 'host-profile', owner, uncertaintyRef]], 'only the named host; the surface and the other host are not named');
  assert.deepEqual(hostScopes(open), [[owner, []], ['screen:RESULT-002', []]]);
  const stale = run(scope(), 'stale binding');
  assert.equal(stale.ready, false);
  assert.deepEqual(hostScopes(stale)[0], [owner, [{ uncertainty: uncertaintyRef, status: 'open', scope_source: 'conservative-default', blocking_units: ['known'] }]]);
  assert.deepEqual(narrowed(stale), []);
  // A person reviews the scope and records the current basis digest.
  const docsDir = path.join(r.root, DOCS);
  const { basis_digest: digest } = resolveScopedUncertaintyBindingBasis({ owner, uncertaintyRef, projectRoot: r.root, docsDir, kitRoot: path.join(r.root, '.kit'),
    policyFile: path.join(r.root, '.kit/policy.yaml'), policyOverlayFile: path.join(r.root, '.kit/adoption.yaml'),
    layoutFile: path.join(r.root, '.kit/layout.yaml'), manifestFile: path.join(r.root, '.kit/manifest.yaml'),
    registerFile: path.join(docsDir, '_meta/reconciliation-register.md'), inputArtifacts: [],
    targetIndex: buildReconciliationTargetIndex({ docs: [...r.docs.values()].map((file) => ({ file, fm: splitFrontmatter(fs.readFileSync(file, 'utf8')).data })) }) });
  const current = run(scope({ basis_digest: digest }), 'current binding');
  assert.equal(current.ready, true, JSON.stringify(current.denials));
  assert.deepEqual(hostScopes(current)[0], [owner, [{ uncertainty: uncertaintyRef, status: 'open', scope_source: 'current-canonical-declaration', blocking_units: [] }]]);
  assert.deepEqual(narrowed(current).map((entry) => entry.slice(0, entry.indexOf(';'))),
    [`Uncertainty scope ${uncertaintyRef} for ${owner} is narrowed by its canonical binding to blocks [] (approval_ref: review:synthetic-only)`]);
  // The host's own request lists it in the request evidence.
  const directWork = r.prepare(t, r.request(hostRequest()));
  compareIndependent(directWork);
  const direct = publicScopedEnvelope(directWork);
  assert.equal(direct.ready, true, JSON.stringify(direct.denials));
  assert.deepEqual(direct.requests[0].evidence.uncertainty_scopes,
    [{ uncertainty: uncertaintyRef, status: 'open', scope_source: 'current-canonical-declaration', blocking_units: [] }]);
  assert.deepEqual(narrowed(direct).length, 1);
});

// A standalone invocation on the same materialized files still does every
// independent pass. Compare the entire nested result, not only ready/denied.
function compareIndependent(preflight) {
  const { baselineRoot, resources, composition, request } = preflight._context;
  const docsDir = resources.docs.baseline;
  const expected = inspectScopedSnapshotWorkRequests({
    projectRoot: baselineRoot, kitRoot: KIT_ROOT, docsDir, srcDir: resources.src.baseline,
    policyFile: resources.policy.baseline, policyOverlayFile: resources.policy_overlay.baseline,
    layoutFile: resources.layout.baseline, manifestFile: resources.manifest.baseline,
    registerFile: path.join(docsDir, '_meta/reconciliation-register.md'),
    inputArtifacts: collectInputArtifacts(path.join(docsDir, 'inputs')),
    targetIndex: baselineArtifactIndex(docsDir).targetIndex, request,
  });
  assert.deepEqual(composition, expected);
  return composition;
}

test('owned execution keeps owner/host observations separate, even on shared targets', (t) => {
  const r = repository(t);
  const request = r.request([surfaceRequest(), { ...hostRequest()[0], targets: [{ path: PANEL, change: 'M' }] }]);
  const out = compareIndependent(r.prepare(t, request));
  assert.equal(out.ready, false);
  assert.equal(out.shared_targets[0].allowed, false);
  const surface = out.requests.find((entry) => entry.owner === SURFACE);
  assert.equal(surface.hosts_satisfied, true);
  const hosts = surface.owner_result.path_policy.host_units;
  assert.equal(hosts['RESULT-001'], 'known');
  hosts['RESULT-001'] = 'caller-edit';
  assert.equal(surface.owner_result.host_units['RESULT-001'], 'caller-edit', 'retain original local result aliases');
  assert.equal(compareIndependent(r.prepare(t)).ready, true);
});

for (const present of [false, true]) test(`owned execution rechecks ${present ? 'private register evidence' : 'sibling register absence'} during path inspection`, (t) => {
  const r = repository(t);
  if (present) r.visual();
  else {
    r.put(`${DOCS}/inputs/sibling.md`, md({ input_id: COPY_INPUT, input_type: 'meeting', source_type: 'meeting',
      source_ref: 'meeting:sibling', captured_at: '2026-09-22T00:00:00Z', captured_by: 'test', status: 'captured',
      affected_domains: ['result'], affected_screens: ['RESULT-001'] }, '## Extracted Facts\n- Sibling.'));
    r.edit('screen-1.md', ({ fm }) => fm.work_execution.units.push({ id: 'later', kind: 'behavior',
      contracts: ['artifact:RULES-1#later'], sources: [] }));
    r.edit('rules-1.md', (doc) => { doc.body += `\n\n## Later\nSee input:${COPY_INPUT}#extracted-facts/01`; });
  }
  r.commit('private observation before paths');
  const work = r.request(hostRequest());
  const out = compareIndependent(r.prepare(t, work));
  const relative = `${DOCS}/${present ? 'inputs/input-2.md' : '_meta/reconciliation-register.md'}`;
  assert.equal(out.read_set.some((entry) => entry.file === relative), false);
  let changed = false;
  const open = fs.openSync, target = ENTRY('RESULT-001');
  t.mock.method(fs, 'openSync', function (file, ...args) {
    if (!changed && typeof file === 'string' && file.endsWith('/' + target) &&
        file !== path.join(r.root, target) && new Error().stack.includes('scoped-work-paths.mjs')) {
      changed = true;
      fs.appendFileSync(path.join(file.slice(0, -target.length), relative), '\nChanged after profile.');
    }
    return open.call(this, file, ...args);
  });
  assert.throws(() => r.prepare(t, work), present ? /input evidence changed/ : /register appeared/);
  assert.ok(changed);
});
