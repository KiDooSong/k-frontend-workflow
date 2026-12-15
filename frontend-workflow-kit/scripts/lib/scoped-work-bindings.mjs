// Single-snapshot B §5.3 inspection, NOT an execution/approval predicate.
// Matching scope bytes and an approval_ref string cannot authenticate a human
// decision or prove that a prior resolved -> open transition removed its scope.
// Until that separate review/transition contract is checked, an open decision
// blocks the units its canonical applications reach. Native owner-wide
// applications (unit: null) still block every current unit of that owner.
import path from 'node:path';
import { splitFrontmatter } from './util.mjs';
import { verifiedScopedOwnerSession } from './scoped-work-composition.mjs';
import { canonicalRepositoryPath } from './artifact-path.mjs';
import { readCurrentBytes, hashBytes } from './current-work-request.mjs';
import { decodeGitUtf8 } from './visual-refresh-git-objects.mjs';
import { parseScopedTargetRef } from './scoped-work-refs.mjs';
import { parseDecisionWorkScopes } from './scoped-work-declarations.mjs';
import { resolveScopedApplicabilityProjection, resolveScopedSnapshotApplicabilityProjection,
  createScopedSnapshotApplicabilitySession } from './scoped-work-applicability.mjs';
import { resolveScopedBindingBasis, scopedBindingBasis, SCOPE_BASIS_VERSION } from './scoped-work-basis.mjs';
import { scopedUncertaintyScopes } from './scoped-work-uncertainty-scopes.mjs';
import { ScopedWorkContractError } from './scoped-work-request.mjs';
import { scopeJson, scopeSet } from './scoped-work-normalize.mjs';
import { bindingStatusProgress } from './workflow-progress.mjs';

const fail = (message) => { throw new ScopedWorkContractError(`SW-BINDINGS: ${message}`); };
const same = (a, b) => scopeJson(a) === scopeJson(b);

// The canonical projection is supplied only by the entry points below, never
// by an options field. Mutable file-backed inspection keeps its independent
// basis passes; an inspection on an owned raw Git snapshot can reuse its projection.
function decisionInspection(options, { projection, read_set }, resolveBasis, verifyProjection) {
  const { owner, projectRoot, targetIndex } = options;
  const knownUnits = projection.known_units;
  const applications = projection.decision_relations.applications.filter((entry) => entry.owner === owner);
  const decisions = scopeSet([...new Set(applications.map((entry) => entry.decision))]);
  const files = new Map(read_set.map((entry) => [entry.file, entry]));
  const homes = new Map();
  function audit(entries) {
    for (const entry of entries) {
      if (files.has(entry.file) && files.get(entry.file).sha256 !== entry.sha256) fail('snapshot changed between binding passes');
      files.set(entry.file, entry);
    }
  }
  function read(relative) {
    if (!files.has(relative)) fail('decision home missing from the canonical read set');
    const file = canonicalRepositoryPath(projectRoot, relative, { required: true, type: 'file', label: 'scoped binding' });
    const raw = readCurrentBytes(file.absolute, 'scoped binding');
    if (hashBytes(raw) !== files.get(relative).sha256) fail('snapshot changed while inspecting bindings');
    return raw;
  }
  function bindings(record) {
    if (homes.has(record.file)) return homes.get(record.file);
    const parsed = parseScopedTargetRef(record.ref);
    if (!parsed || parsed.kind !== 'decision') fail('canonical decision record required');
    const indexed = targetIndex.artifacts.get(parsed.ownerArtifactId);
    const home = splitFrontmatter(decodeGitUtf8(read(record.file), 'scoped binding home'));
    if (!home.hasFrontmatter || home.parseError || !indexed ||
        !same(home.data, indexed.fm) || home.body !== indexed.body) fail('decision home differs from its indexed snapshot');
    const result = parseDecisionWorkScopes(home.data.decision_work_scopes)?.bindings || [];
    homes.set(record.file, result);
    return result;
  }

  const checks = [];
  let computed = 0;
  const progressEvery = Math.max(1, Math.ceil(decisions.length / 20));
  bindingStatusProgress('decision-bindings:start', `${decisions.length} rows`);
  for (const ref of decisions) {
    const record = projection.decision_relations.records.find((entry) => entry.ref === ref);
    if (!record || !['open', 'resolved'].includes(record.status)) fail('missing or malformed canonical decision');
    const binding = bindings(record).find((entry) => entry.decision_id === record.decision_id && entry.owner === owner);
    let bindingState = 'missing';
    let computedDigest = null, computedComponents = null;
    if (binding) {
      bindingState = 'stale-known-units';
      if (same(scopeSet(binding.known_units), knownUnits)) {
        const scope = { decision: ref, owner, known_units: scopeSet(binding.known_units), blocks: scopeSet(binding.blocks) };
        bindingStatusProgress('binding-digest:start', ref);
        let current;
        if (resolveBasis) {
          current = resolveBasis(ref);
          audit(current.read_set);
          // Standalone inspection still independently resolves mutable resources,
          // including absent optional resources that can appear between passes.
          if (current.basis.basis_version !== SCOPE_BASIS_VERSION || !same(current.basis, scopedBindingBasis(projection, scope).basis) ||
              !same(current.recorded_binding, { basis_digest: binding.basis_digest, approval_ref: binding.approval_ref })) {
            fail('canonical binding or projection changed between passes');
          }
        } else {
          verifyProjection?.();
          current = scopedBindingBasis(projection, scope);
        }
        bindingStatusProgress('binding-digest:done', ref);
        computed += 1;
        computedDigest = current.basis_digest; computedComponents = current.component_digests;
        bindingState = computedDigest === binding.basis_digest ? 'current-unverified' : 'stale-basis';
      }
    }
    const ownApplications = scopeSet(applications.filter((entry) => entry.decision === ref));
    const applicableUnits = scopeSet([...new Set(ownApplications.flatMap((entry) =>
      entry.unit === null ? knownUnits : [entry.unit]))]);
    checks.push({ decision: ref, status: record.status, binding_state: bindingState,
      declared_binding: binding || null, computed_basis_digest: computedDigest, computed_component_digests: computedComponents,
      // Canonical Status is the sole source of resolved/open. A resolved row
      // contributes no open-decision block, but this is not an overall permit.
      blocking_units: record.status === 'open' ? applicableUnits : [],
      scope_review_needed: record.status === 'open', approval_verified: false,
      applications: ownApplications,
    });
    if (checks.length % progressEvery === 0 || checks.length === decisions.length) {
      bindingStatusProgress('decision-bindings:progress', `${checks.length}/${decisions.length} rows; ${computed} digests`);
    }
  }
  const result = { owner, known_units: [...knownUnits], checks: scopeSet(checks),
    blocking_units: scopeSet([...new Set(checks.flatMap((entry) => entry.blocking_units))]),
    read_set: scopeSet([...files.values()]),
  };
  bindingStatusProgress('decision-bindings:done', `${checks.length} rows; ${computed} digests`);
  return { result, audit, verify: () => { for (const entry of files.values()) read(entry.file); } };
}

export function inspectScopedDecisionBindings(options = {}) {
  // No caller projection, decision subset, binding, approval callback or target
  // unit list replaces the canonical closure. Other owners need their own check.
  const resolved = resolveScopedApplicabilityProjection(options);
  const inspection = decisionInspection(options, resolved,
    (decisionRef) => resolveScopedBindingBasis({ ...options, decisionRef }));
  inspection.verify();
  return inspection.result;
}

// Internal execution-baseline entry. Only prepareScopedWork's owned raw tree
// reaches this path; mutable standalone inspectors retain independent passes.
// The owned transaction or this call resolves applicability once and rechecks
// both public files and private validation/absence observations before reuse.
export function inspectScopedSnapshotDecisionBindings(options = {}) {
  const session = verifiedScopedOwnerSession(options) ?? createScopedSnapshotApplicabilitySession(options);
  const inspection = decisionInspection(options, session.resolved, null, session.verify);
  inspection.verify();
  session.verify();
  return inspection.result;
}

// Internal binding-status report entry: the caller owns the materialized raw
// HEAD tree and its indexes. This is not a mutable-worktree/authority inspector.
// One owner and one call own this projection; nothing is cached across reports.
export function inspectScopedSnapshotBindings(options = {}) {
  const resolved = resolveScopedSnapshotApplicabilityProjection(options);
  // Inferred sources consult the optional register even when it is absent.
  // A present register is in read_set; preserve the negative observation too.
  // Do not validate an unused register path for owners without inferred sources.
  let absentRegister = null;
  if (typeof options.registerFile === 'string' &&
      resolved.projection.units.some((unit) => unit.source_dependencies?.inferred.length)) {
    const relative = path.isAbsolute(options.registerFile)
      ? path.relative(options.projectRoot, options.registerFile).split(path.sep).join('/') : options.registerFile;
    if (!resolved.read_set.some((entry) => entry.file === relative)) absentRegister = relative;
  }
  const decisions = decisionInspection(options, resolved);
  const uncertainty = scopedUncertaintyScopes(options, resolved.projection, resolved.read_set);
  decisions.audit(uncertainty.read_set);
  // Both evaluators re-read their canonical homes; audit the complete canonical
  // file set again after both have finished, before publishing any report rows.
  decisions.verify();
  if (absentRegister !== null && canonicalRepositoryPath(options.projectRoot, absentRegister,
    { required: false, type: 'file', label: 'scoped binding register' }).exists) {
    fail('register appeared while inspecting snapshot bindings');
  }
  return { decisions: decisions.result, uncertainty: { ...uncertainty, read_set: resolved.read_set,
    ...(resolved.target_fallbacks ? { target_fallbacks: resolved.target_fallbacks } : {}) } };
}
