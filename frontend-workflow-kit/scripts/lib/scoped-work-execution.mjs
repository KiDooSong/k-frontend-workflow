// D30: scoped work preflight on the immutable baseline. Every scoped request is
// composed (owner, hosts, shared targets) against the materialized HEAD tree only;
// worktree bytes, caller packets and serialized verdicts are never authority.
// Current requests stay with C. This is eligibility, not the Git backstop or approval.
import fs from 'node:fs';
import path from 'node:path';
import { TextDecoder } from 'node:util';
import { splitFrontmatter, walkFiles } from './util.mjs';
import { canonicalRepositoryPath, ArtifactPathError } from './artifact-path.mjs';
import { computeReadiness } from '../readiness-legacy.mjs';
import { loadLayoutProfile } from './layout-profile.mjs';
import { collectInputArtifacts, validateInputArtifacts } from './input-artifact.mjs';
import { buildInputArtifactIndex, resolveInputArtifact, resolveInputEvidence } from './provenance.mjs';
import { parseReconciliationRegister } from './reconciliation-register.mjs';
import { buildReconciliationTargetIndex } from './reconciliation-target-index.mjs';
import { validateCurrentReconciliation } from './current-work-reconciliation.mjs';
import { digest, hashBytes, byteCompare, ownerParts, readCurrentBytes, readJson } from './current-work-request.mjs';
import { materializeRawGitTree } from './visual-refresh-git-objects.mjs';
import { currentAuthorityReadSet, captureCurrentWorktree, verifyCurrentAuthority } from './current-work-integrity.mjs';
import { captureCurrentIndex, snapshotRecords } from './current-work-snapshot.mjs';
import { recordKey, projectRecord, isExecutionInput } from './current-work-execution-backstop.mjs';
import {
  CurrentWorkExecutionError, REGULAR_MODES, AUTHORITY_BASENAMES, outside, projectRelative, resolveProjectRoot, gitIdentity, yamlFile,
  invalidBlocker, selectedInputErrors, artifactProjectPath, inputHash, stable,
} from './current-work-execution-core.mjs';
import { readWorkRequestFile, resolveWorkResources, workResourceRecords, baselineWorkflowState, baselineWorkPolicy } from './current-work-execution-preflight.mjs';
import { normalizeScopedWorkRequestSyntax } from './scoped-work-request.mjs';
import { inspectScopedSnapshotWorkRequests } from './scoped-work-composition.mjs';
import { prepareScopedSourceInputs } from './scoped-work-source-inputs.mjs';
import { workflowProgress } from './workflow-progress.mjs';

const fail = (message) => { throw new CurrentWorkExecutionError(message, 'SW-INPUT'); };

// A request document is scoped only when every request selects scoped authority.
// Mixed current/scoped documents are not split implicitly; submit them separately.
export function isScopedWorkDocument(value) {
  const requests = Array.isArray(value?.requests) ? value.requests : [];
  const scoped = requests.filter((entry) => entry?.authority === 'scoped').length;
  if (scoped && scoped !== requests.length) fail('mixed current/scoped work documents are not supported; submit separate work requests');
  return scoped > 0;
}

// The same Markdown domain as C/validate: every docs Markdown file except _meta,
// strictly UTF-8 decoded. Non-artifact files are pinned too: their frontmatter
// decides index membership.
export function baselineArtifactIndex(docsRoot) {
  const files = walkFiles(docsRoot, ['.md']).filter((file) => !path.relative(docsRoot, file).split(path.sep).includes('_meta')).sort(byteCompare);
  const docs = [];
  for (const file of files) {
    let text;
    try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readCurrentBytes(file, 'scoped canonical Markdown')); }
    catch (error) { fail(`non-UTF-8 or unreadable canonical Markdown: ${error.message}`); }
    const { data, hasFrontmatter, parseError } = splitFrontmatter(text);
    if (parseError) fail(`artifact frontmatter: ${parseError}`);
    if (hasFrontmatter && data?.artifact_type) docs.push({ file, fm: data });
  }
  return { files, targetIndex: buildReconciliationTargetIndex({ docs }) };
}

// #262: an Unknown/Conflict row whose home declares a binding for the owner, like a Decision row.
const uncertaintyScopes = (profile) => profile?.uncertainty_scopes?.length ? { uncertainty_scopes: profile.uncertainty_scopes.map((check) =>
  ({ uncertainty: check.uncertainty, status: check.status, scope_source: check.scope_source, blocking_units: check.blocking_units })) } : {};

const sourceTargetDiagnostics = (profile) => profile?.coverage?.source_target_diagnostics?.length
  ? { source_target_diagnostics: profile.coverage.source_target_diagnostics } : {};

function evidenceSummary(result) {
  const profile = result.owner_result.profile, decisions = result.owner_result.decision_scopes;
  return stable({
    contracts: profile.confirmed_contracts,
    visual_evidence: (profile.visual_evidence || []).map((record) => record.ref).sort(byteCompare),
    coverage: (profile.coverage?.sources || []).map((source) => ({ input_id: source.selection.input_id,
      accepted_for_source: source.accepted_for_source, receipt_state: source.receipt_state })),
    ...(profile.coverage?.legacy_connections?.length ? { legacy_sources: profile.coverage.legacy_connections } : {}),
    decisions: decisions.checks.map((check) => ({ decision: check.decision, status: check.status,
      scope_source: check.scope_source, blocking_units: check.blocking_units })),
    ...uncertaintyScopes(profile),
    ...sourceTargetDiagnostics(profile),
    hosts: (result.host_result?.hosts || []).map((host) => ({ owner: host.owner, unit: host.unit, adopted: host.adopted,
      host_satisfied: host.host_satisfied, consent: host.consent,
      ...(host.profile?.coverage?.legacy_connections?.length ? { legacy_sources: host.profile.coverage.legacy_connections } : {}),
      ...uncertaintyScopes(host.profile),
      ...sourceTargetDiagnostics(host.profile) })),
  });
}

// Only the private composition arguments created here identify an active
// materialized baseline. Neither a prepared input list nor an artifact index
// supplied to a public inspector implies ownership of that caller's objects.
const ownedBaselines = new WeakSet();
export function isScopedExecutionBaseline(options) {
  return ownedBaselines.has(options);
}

export function prepareScopedWork({ work, root, docs, src, policy, manifest, layout, ci } = {}) {
  const ctx = resolveProjectRoot(root);
  const { workPath, physicalWorkPath, parsed } = readWorkRequestFile(ctx, work);
  if (!isScopedWorkDocument(parsed.value)) fail('scoped preflight requires scoped requests');
  let request;
  try { request = normalizeScopedWorkRequestSyntax(parsed.value); }
  catch (error) { fail(error.message); }
  const requestDigest = digest(request);
  const identity = gitIdentity(ctx.repositoryRoot);
  workflowProgress('snapshot:start');
  const snapshot = materializeRawGitTree({ repositoryRoot: ctx.repositoryRoot, projectPrefix: ctx.projectPrefix, tree: identity.tree });
  try {
    workflowProgress('snapshot:done');
    workflowProgress('baseline-inputs:start');
    const projectRoot = ctx.projectRoot, baselineRoot = snapshot.root;
    const { resources, baselineKitRoot, config } = resolveWorkResources(ctx, baselineRoot, { docs, src, policy, manifest, layout, ci });
    const resourceRecords = workResourceRecords(resources, snapshot);
    const docsRoot = resources.docs.baseline;
    const registerFile = path.join(docsRoot, '_meta', 'reconciliation-register.md');
    const policyData = baselineWorkPolicy(resources, config);
    const manifestData = yamlFile(resources.manifest.baseline, 'manifest');
    const ciData = resources.ci ? yamlFile(resources.ci.baseline, 'CI') : {};
    const layoutData = loadLayoutProfile({ kitRoot: baselineKitRoot, flags: { layout: resources.layout.baseline } });
    const state = baselineWorkflowState({ resources, layout: layoutData, baselineRoot });
    const inputArtifacts = collectInputArtifacts(path.join(docsRoot, 'inputs'));
    const inputValidation = validateInputArtifacts(inputArtifacts);
    const inputIndex = buildInputArtifactIndex(inputArtifacts);
    const register = parseReconciliationRegister(registerFile);
    // Canonical register validation stays a hard input gate, as in C.
    const reconciliation = validateCurrentReconciliation({ register, registerFile, inputArtifacts, docsRoot, baselineRoot });
    const index = baselineArtifactIndex(docsRoot);

    // Legacy readiness is preserved as-is and informs; the scoped predicate replaces
    // only the cumulative phase. Invalid/structural legacy markers remain errors.
    const errors = [], future = [], legacyReadiness = {};
    let absorbed = 0;
    for (const selected of request.requests) {
      const parts = ownerParts(selected.owner);
      const entry = computeReadiness({ state, policy: policyData, ci: ciData, manifest: manifestData, layout: layoutData, exposeCaps: true,
        ...(parts.kind === 'screen' ? { screenOnlyId: parts.id } : { surfaceOnlyId: parts.id }) })?.[parts.id] || null;
      legacyReadiness[selected.owner] = entry;
      if (!entry) { errors.push({ code: 'SW-LEGACY-STATE-001', owner: selected.owner, message: 'owner is missing from the baseline workflow state computed from the committed documents' }); continue; }
      if (entry.readiness_applicable === false || entry.screen_lifecycle === 'absorbed') absorbed += 1;
      for (const blocker of entry.blocking || []) {
        if (invalidBlocker(blocker)) errors.push({ code: 'SW-AUTHORITY-INVALID', owner: selected.owner, blocker });
        else future.push({ owner: selected.owner, blocker });
      }
    }

    const originInputs = request.origin_inputs.map((origin) => {
      const resolution = resolveInputArtifact(inputIndex, origin.input_id);
      if (resolution.status !== 'ok') fail(`origin ${origin.input_id}: ${resolution.status} canonical input`);
      const validationErrors = selectedInputErrors(inputValidation, resolution);
      if (validationErrors.length) fail(`origin ${origin.input_id}: invalid canonical input (${validationErrors[0].message})`);
      const rows = (register.rows || []).filter((row) => row.inputId === origin.input_id);
      if (rows.length > 1) fail(`origin ${origin.input_id}: duplicate reconciliation rows`);
      const sourceEvidence = origin.source_refs.map((ref) => {
        const evidence = resolveInputEvidence(inputIndex, ref);
        if (evidence.status !== 'ok') fail(`origin ${origin.input_id}: unresolved source ref ${ref} (${evidence.status})`);
        return { ref, evidence_text: evidence.evidenceText || null };
      });
      // Relation, partial coverage and routing receipts are judged per unit by D.
      return { input_id: origin.input_id, source_refs: origin.source_refs, source_evidence: sourceEvidence,
        path: artifactProjectPath(baselineRoot, resolution.artifact), raw_hash: inputHash(resolution.artifact),
        reconcile_status: rows[0]?.reconcileStatus || null, reconcile_result: rows[0]?.result || null };
    });

    // The execution adapter owns this raw Git snapshot and its input collection.
    // Share immutable inventory preparation with its fresh source resolvers;
    // loaded bodies, Evidence observations and source/register checks stay private.
    const preparedInputs = prepareScopedSourceInputs(inputArtifacts);
    workflowProgress('baseline-inputs:done');
    const inspection = {
      request: parsed.value, projectRoot: baselineRoot, docsDir: docsRoot, kitRoot: baselineKitRoot,
      policyFile: resources.policy.baseline, layoutFile: resources.layout.baseline, manifestFile: resources.manifest.baseline,
      ...(resources.policy_overlay ? { policyOverlayFile: resources.policy_overlay.baseline } : {}),
      registerFile, ...(resources.ci ? { ciFile: resources.ci.baseline } : {}),
      targetIndex: index.targetIndex, inputArtifacts: preparedInputs, srcDir: resources.src.baseline,
    };
    let composition;
    ownedBaselines.add(inspection);
    try { composition = inspectScopedSnapshotWorkRequests(inspection); }
    finally { ownedBaselines.delete(inspection); }

    // The authority read set joins C's resources/inventories with every file the
    // scoped evaluation actually read. The backstop requires them unchanged.
    workflowProgress('authority:start');
    const authority = currentAuthorityReadSet({ resources, inputArtifacts, artifactFiles: index.files, baselineRoot,
      baselineKitRoot, layoutData, snapshot });
    const known = new Map(authority.filter((entry) => entry.source === 'project').map((entry) => [entry.path, entry]));
    for (const entry of composition.read_set) {
      const git = snapshot.entry(entry.file);
      if (!git || git.type !== 'blob' || !REGULAR_MODES.has(git.mode)) fail(`scoped authority must be a regular baseline blob: ${entry.file}`);
      if (known.has(entry.file)) {
        if (known.get(entry.file).hash !== entry.sha256) fail(`scoped authority differs from its baseline bytes: ${entry.file}`);
        continue;
      }
      const record = { source: 'project', path: entry.file, kind: 'file', git_mode: git.mode, hash: entry.sha256 };
      known.set(entry.file, record); authority.push(record);
    }
    authority.sort((a, b) => byteCompare(`${a.source}:${a.path}`, `${b.source}:${b.path}`));
    workflowProgress('authority:done');

    const requests = composition.requests.map((result) => ({
      owner: result.owner, authority: 'scoped', unit: result.unit, kind: result.kind,
      coverage_reports: result.coverage_reports, targets: result.targets, path_authorizations: result.path_authorizations,
      prerequisite_denials: result.prerequisite_denials, owner_satisfied: result.owner_satisfied,
      hosts_satisfied: result.hosts_satisfied, ready: result.ready && !errors.some((error) => error.owner === result.owner),
      evidence: evidenceSummary(result), readiness_mode: legacyReadiness[result.owner]?.readiness_mode ?? null,
    }));
    const baseline = {
      commit: identity.commit, tree: identity.tree, project_prefix: ctx.projectPrefix || '',
      resources: resourceRecords, authority_read_set: authority,
      scoped_directory_read_set: composition.directory_read_set, target_read_set: composition.target_read_set,
      work_request: { hash: hashBytes(parsed.raw),
        path: outside(projectRoot, physicalWorkPath) ? null : projectRelative(projectRoot, physicalWorkPath, 'work request') },
    };
    const ready = requests.length > 0 && composition.ready && requests.every((entry) => entry.ready) && errors.length === 0;
    return {
      work_contract: 1, authority: 'scoped', snapshot: baseline, request_digest: requestDigest,
      origin_inputs: originInputs, requests, shared_targets: composition.shared_targets, ready, errors,
      denials: composition.denials, future_requirements: future, reconciliation_warnings: reconciliation.warnings,
      required_reviews: composition.required_reviews, legacy_readiness: legacyReadiness,
      all_absorbed: absorbed === requests.length && requests.length > 0,
      approval_verified: false, semantic_coverage_verified: false,
      _context: { ...ctx, workPath, baselineRoot, request, snapshot, composition, resources },
    };
  } catch (error) {
    workflowProgress('cleanup:start');
    snapshot.cleanup();
    workflowProgress('cleanup:done');
    throw error;
  }
}

export function cleanupScopedWork(preflight) { preflight?._context?.snapshot?.cleanup?.(); }
export function publicScopedEnvelope(preflight) {
  const { _context, ...publicValue } = preflight;
  return stable(publicValue);
}

// A consumed API evidence path in the profile's terms: missing, a file, or a
// directory with its sorted [name, kind] members. The baseline records only the
// missing and directory cases; evidence files are pinned by hash instead.
const baselineEvidence = (entry) => entry.entries === null ? { kind: 'missing' } : { kind: 'directory', entries: entry.entries };
// --staged: only indexed paths exist in the destination.
function indexedEvidence(entries, name) {
  const prefix = `${name}/`, children = new Map();
  for (const [key, value] of entries) {
    if (!key.startsWith(prefix)) continue;
    const [child, ...deeper] = key.slice(prefix.length).split('/');
    const kind = deeper.length ? 'directory' : REGULAR_MODES.has(value.mode) ? 'file' : 'unsupported';
    children.set(child, children.has(child) && children.get(child) !== kind ? 'unsupported' : kind);
  }
  const self = entries.get(name);
  if (self) return { kind: !children.size && REGULAR_MODES.has(self.mode) ? 'file' : 'unsupported' };
  return children.size ? { kind: 'directory', entries: [...children].sort(([a], [b]) => byteCompare(a, b)) } : { kind: 'missing' };
}
// Worktree: list the path on disk the way the profile listed the baseline tree,
// so Git-ignored and untracked members count too.
function worktreeEvidence(repositoryRoot, name) {
  let selected;
  try { selected = canonicalRepositoryPath(repositoryRoot, name, { label: 'scoped API evidence' }); }
  catch (error) { if (error instanceof ArtifactPathError) return { kind: 'unsupported' }; throw error; }
  if (!selected.exists) return { kind: 'missing' };
  const stat = fs.lstatSync(selected.absolute);
  if (!stat.isDirectory()) return { kind: stat.isFile() ? 'file' : 'unsupported' };
  return { kind: 'directory', entries: fs.readdirSync(selected.absolute, { withFileTypes: true }).map((entry) =>
    [entry.name, entry.isDirectory() ? 'directory' : entry.isFile() ? 'file' : 'unsupported']).sort(([a], [b]) => byteCompare(a, b)) };
}

// D31: the actual Git backstop for a scoped preflight. The same baseline authority
// is required byte-for-byte in the destination (no self-grant), so the preflight's
// path decisions still hold for it; the actual diff must then be exactly the
// allowed, requested regular-file A/M/D targets. Everything else is a violation.
export function evaluateScopedGit(preflight, { staged = false } = {}) {
  const context = preflight._context;
  try {
    const current = readJson(context.workPath, 'work request');
    if (!isScopedWorkDocument(current.value) || digest(normalizeScopedWorkRequestSyntax(current.value)) !== preflight.request_digest ||
        hashBytes(current.raw) !== preflight.snapshot.work_request.hash) {
      throw new CurrentWorkExecutionError('work request changed after preflight; retry from a stable request');
    }
  } catch (error) {
    if (error instanceof CurrentWorkExecutionError) throw error;
    throw new CurrentWorkExecutionError(`work request recheck failed: ${error.message}`);
  }
  const repositoryPath = (name) => context.projectPrefix ? `${context.projectPrefix}/${name}` : name;
  const docs = preflight.snapshot.resources.find((entry) => entry.kind === 'docs').path;
  const authorityRecords = preflight.snapshot.authority_read_set;
  const evidencePaths = preflight.snapshot.scoped_directory_read_set.map((entry) => repositoryPath(entry.file));
  const onDisk = () => evidencePaths.map((name) => worktreeEvidence(context.repositoryRoot, name));
  const diskBefore = staged ? null : onDisk();
  const destination = staged ? captureCurrentIndex(context.repositoryRoot) : captureCurrentWorktree(context.repositoryRoot, preflight.snapshot.tree, {
    extraFiles: authorityRecords.filter((entry) => entry.source === 'project').map((entry) => repositoryPath(entry.path)),
    inputRoots: [repositoryPath(`${docs}/inputs`)],
    artifactRoots: authorityRecords.filter((entry) => entry.source === 'artifact-index').map((entry) => repositoryPath(entry.path)),
  });
  const evidenceAfter = staged ? evidencePaths.map((name) => indexedEvidence(destination.entries, name)) : onDisk();
  if (!staged && JSON.stringify(evidenceAfter) !== JSON.stringify(diskBefore)) {
    throw new Error('current worktree changed during capture: scoped API evidence paths');
  }
  const evidenceFor = (relative) => destination.evidence(repositoryPath(relative));
  const authorityChecks = verifyCurrentAuthority(preflight, destination);
  const violations = authorityChecks.filter((check) => !check.ok).map((check) => ({
    code: 'SW-GIT-AUTHORITY-CHANGED', path: check.path, source: check.source,
    message: 'consumed authority bytes/mode or input/document inventory changed in destination; start a new authoring checkpoint',
  }));
  // API evidence paths are authority too: a missing source that becomes a file, or
  // a new sibling (Git-ignored ones included), changes what an evidence source selects.
  preflight.snapshot.scoped_directory_read_set.forEach((entry, index) => {
    const before = baselineEvidence(entry), after = evidenceAfter[index];
    if (JSON.stringify(after) !== JSON.stringify(before)) {
      violations.push({ code: 'SW-GIT-EVIDENCE-DIRECTORY-CHANGED', path: entry.file, before: before.kind, after: after.kind,
        message: 'API evidence path or directory membership changed after the baseline; start a new authoring checkpoint' });
    }
  });
  const records = snapshotRecords(context.repositoryRoot, preflight.snapshot.tree, destination.tree, { copyPaths: [] })
    .map((record) => projectRecord(record, context.projectPrefix));
  const authority = new Set(authorityRecords.filter((entry) => entry.source === 'project').map((entry) => entry.path));
  for (const origin of preflight.origin_inputs) authority.add(origin.path);
  if (preflight.snapshot.work_request.path) authority.add(preflight.snapshot.work_request.path);
  const expected = new Map();
  for (const request of preflight.requests) for (const target of request.targets) {
    const decision = request.path_authorizations.find((entry) => entry.path === target.path);
    if (!expected.has(target.path)) expected.set(target.path, []);
    expected.get(target.path).push({ owner: request.owner, unit: request.unit, change: target.change,
      allowed: request.ready && decision?.allowed === true });
  }
  const observed = [];
  for (const record of records) {
    const renamed = record.status === 'R' || record.status === 'C';
    const writePath = renamed ? record.newProjectPath : record.projectPath;
    const oldPath = renamed ? record.oldProjectPath : null;
    const captured = { ...record, ...(writePath ? { evidence: evidenceFor(writePath) } : {}) };
    if (isExecutionInput(record, preflight, captured.evidence)) { observed.push({ ...captured, classification: 'execution-input' }); continue; }
    observed.push(captured);
    if (writePath === null && oldPath === null) {
      violations.push({ code: 'SW-GIT-OUTSIDE-ROOT', record: recordKey(record), message: 'changed path is outside the selected project root' });
      continue;
    }
    for (const changed of [writePath, oldPath].filter(Boolean)) {
      if (authority.has(changed) || AUTHORITY_BASENAMES.has(path.posix.basename(changed))) {
        violations.push({ code: 'SW-GIT-AUTHORITY-CHANGED', path: changed, message: 'authority/request/origin resource changed after baseline; it cannot self-grant this run' });
      }
    }
    // B §8.3 + #276: scoped work supports regular-file A, M and D.
    if (!['A', 'M', 'D'].includes(record.status)) {
      violations.push({ code: 'SW-GIT-UNSUPPORTED-CHANGE', record: recordKey(record), actual_change: record.status,
        message: 'scoped work supports regular-file add/modify/delete only; rename/copy/type changes need separate work' });
      continue;
    }
    const list = expected.get(writePath) || [];
    if (!list.length) violations.push({ code: 'SW-GIT-UNREQUESTED', path: writePath, actual_change: record.status, message: 'changed path was not requested' });
    for (const item of list) {
      if (item.change !== record.status) {
        violations.push({ code: 'SW-GIT-UNREQUESTED', path: writePath, owner: item.owner, unit: item.unit,
          actual_change: record.status, expected_change: item.change, message: 'actual change kind differs from request' });
      }
      if (!item.allowed) {
        violations.push({ code: 'SW-GIT-DENIED-TARGET', path: writePath, owner: item.owner, unit: item.unit,
          message: 'changed target was not allowed by the scoped baseline preflight' });
      }
    }
    const evidence = captured.evidence;
    if (record.status === 'D') {
      // A delete leaves no destination entry; it may remove only a baseline regular file.
      const baselineEntry = context.snapshot.entry(writePath);
      if (baselineEntry?.type !== 'blob' || !REGULAR_MODES.has(baselineEntry.mode)) {
        violations.push({ code: 'SW-GIT-TYPE', path: writePath, kind: baselineEntry?.type ?? null, mode: baselineEntry?.mode ?? null,
          message: 'scoped deletes remove regular files only' });
      }
      // Git records no empty or ignored-only directory, so in the worktree the deleted
      // target itself must be gone. --staged evaluates the index only.
      const onDisk = staged ? null : worktreeEvidence(context.repositoryRoot, repositoryPath(writePath));
      if (onDisk && onDisk.kind !== 'missing') {
        violations.push({ code: 'SW-GIT-TYPE', path: writePath, kind: onDisk.kind, message: 'a deleted target must be absent from the worktree' });
      }
    } else if (evidence?.kind !== 'file') {
      violations.push({ code: 'SW-GIT-TYPE', path: writePath, kind: evidence?.kind ?? null, message: 'scoped targets must remain regular files' });
    } else if (record.status === 'M') {
      const baselineEntry = context.snapshot.entry(writePath);
      if (baselineEntry?.type === 'blob' && REGULAR_MODES.has(baselineEntry.mode) && evidence.git_mode !== baselineEntry.mode) {
        violations.push({ code: 'SW-GIT-MODE', path: writePath, before_mode: baselineEntry.mode, after_mode: evidence.git_mode,
          message: 'file mode changes are not supported by scoped work' });
      }
    }
  }
  for (const [target, list] of expected) for (const item of list) {
    const found = records.some((record) => record.status === item.change && record.projectPath === target);
    if (!found) violations.push({ code: 'SW-GIT-MISSING-REQUESTED', path: target, owner: item.owner, unit: item.unit,
      expected_change: item.change, message: 'requested change is not present in the actual Git diff' });
  }
  return {
    snapshot: { source_commit: preflight.snapshot.commit, source_tree: preflight.snapshot.tree,
      destination: staged ? 'index' : 'worktree', destination_tree: destination.tree,
      authority_checks: authorityChecks, diff_kind: staged ? 'HEAD..index' : 'HEAD..worktree' },
    changed_records: observed,
    execution_input_records: observed.filter((record) => record.classification === 'execution-input'),
    implementation_records: observed.filter((record) => record.classification !== 'execution-input'),
    violations,
    ok: violations.length === 0 && preflight.ready,
  };
}

// D34: scoped packet/report transport. A packet records baseline eligibility for
// review; it is never a stored allow decision. Report/backstop re-evaluate the same
// request against the same immutable baseline and require the recorded context.
export function scopedPacketEnvelope(preflight) {
  const value = publicScopedEnvelope(preflight);
  return { ...value, packet_type: 'scoped-work',
    packet_status: preflight.all_absorbed ? 'not-applicable' : preflight.ready ? 'ready-for-work' : 'ambiguity' };
}
export function renderScopedPacketMarkdown(preflight) {
  const env = scopedPacketEnvelope(preflight);
  return [
    '---', 'kind: scoped-work-packet', 'work_contract: 1',
    `request_digest: ${JSON.stringify(env.request_digest)}`,
    `baseline_commit: ${JSON.stringify(env.snapshot.commit)}`,
    `baseline_tree: ${JSON.stringify(env.snapshot.tree)}`,
    '---', '', '# Scoped Work Packet', '',
    '- authority: `scoped`', `- ready: \`${env.ready}\``, `- packet_status: \`${env.packet_status}\``,
    `- requests: ${env.requests.length} · origins: ${env.origin_inputs.length} · denials: ${env.denials.length} · errors: ${env.errors.length}`,
    '', '## Machine Envelope', '```json', JSON.stringify(env, null, 2), '```', '',
    '> This packet records baseline eligibility. It is not a stored allow decision, human approval or semantic isolation proof; report/backstop re-evaluate the same request against the immutable baseline.', '',
  ].join('\n');
}
export function parseScopedPacket(file) {
  const raw = readCurrentBytes(file, 'packet').toString('utf8');
  const match = /## Machine Envelope\s*\n```json\s*\n([\s\S]*?)\n```/.exec(raw);
  if (!match) throw new CurrentWorkExecutionError('packet: scoped Machine Envelope not found');
  let value;
  try { value = JSON.parse(match[1]); }
  catch (error) { throw new CurrentWorkExecutionError(`packet: invalid scoped Machine Envelope JSON (${error.message})`); }
  if (value?.work_contract !== 1 || value.packet_type !== 'scoped-work' || value.authority !== 'scoped') {
    throw new CurrentWorkExecutionError('packet: unsupported scoped work contract');
  }
  return value;
}
const packetContext = (snapshot) => JSON.stringify(stable({ project_prefix: snapshot?.project_prefix, resources: snapshot?.resources,
  authority_read_set: snapshot?.authority_read_set, scoped_directory_read_set: snapshot?.scoped_directory_read_set,
  target_read_set: snapshot?.target_read_set, work_request_path: snapshot?.work_request?.path }));
export function assertScopedPacketMatches(preflight, packet) {
  if (packet.request_digest !== preflight.request_digest) throw new CurrentWorkExecutionError('packet: request digest changed since packet creation');
  if (packet.snapshot?.commit !== preflight.snapshot.commit || packet.snapshot?.tree !== preflight.snapshot.tree) {
    throw new CurrentWorkExecutionError('packet: Git baseline changed since packet creation');
  }
  if (packetContext(packet.snapshot) !== packetContext(preflight.snapshot)) {
    throw new CurrentWorkExecutionError('packet: project/resource/authority context changed; create a new preflight/checkpoint');
  }
  if (packet.snapshot?.work_request?.hash !== preflight.snapshot.work_request.hash) {
    throw new CurrentWorkExecutionError('packet: work request bytes changed since packet creation');
  }
  if (JSON.stringify(stable(packet.origin_inputs || [])) !== JSON.stringify(publicScopedEnvelope(preflight).origin_inputs)) {
    throw new CurrentWorkExecutionError('packet: origin identity/hash changed since packet creation');
  }
}
export function scopedReportEnvelope(preflight, gitResult) {
  const value = publicScopedEnvelope(preflight);
  return stable({ work_contract: 1, report_type: 'scoped-work', authority: 'scoped', request_digest: value.request_digest,
    snapshot: value.snapshot, origin_inputs: value.origin_inputs, requests: value.requests, ready: value.ready,
    backstop: gitResult, required_reviews: value.required_reviews, approval_verified: false, semantic_coverage_verified: false });
}
export function renderScopedReportMarkdown(preflight, gitResult) {
  const env = scopedReportEnvelope(preflight, gitResult);
  return [
    '---', 'kind: scoped-work-run-report', 'work_contract: 1', `request_digest: ${JSON.stringify(env.request_digest)}`, '---', '',
    '# Scoped Work Run Report', '', `- baseline ready: \`${env.ready}\``, `- backstop ok: \`${gitResult.ok}\``,
    `- changed records: ${gitResult.changed_records.length} · violations: ${gitResult.violations.length}`,
    '', '## Machine Envelope', '```json', JSON.stringify(env, null, 2), '```', '',
    '> Report/backstop evidence is review input. It does not verify human approval, semantic isolation or product/merge approval.', '',
  ].join('\n');
}
