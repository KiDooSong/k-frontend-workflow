// D source/effect resolution on one immutable snapshot, not coverage or authority.
// Keep raw-input hashing separate from the future human-owned R1 scope digest.
import path from 'node:path';
import { types } from 'node:util';
import { ordinaryArrayTraversal, reuseStableSyntax } from './syntax-traversal.mjs';
import { splitFrontmatter } from './util.mjs';
import { resolveInputArtifact, resolveInputEvidence, parseInputEvidenceRef } from './provenance.mjs';
import { parseReconciliationMarkdown, sharedReconciliationReferenceView, withReconciliationSyntax,
  describeHeaderMismatch, isSharedReconciliationReferenceView } from './reconciliation-markdown-ast.mjs';
import { parseReconciliationRegister, REQUIRED_REGISTER_COLS, RECONCILE_STATUS_VALUES } from './reconciliation-register.mjs';
import { parseRegisterContract, parseReconciliationItems, validateReconciliationV2,
  REQUIRED_ITEM_COLS, isReconciliationItemId, parseTargetRef } from './reconciliation-items.mjs';
import { readCurrentBytes, canonicalJson, hashBytes, normalizeWorkOrigins } from './current-work-request.mjs';
import { decodeGitUtf8 } from './visual-refresh-git-objects.mjs';
import { ScopedWorkContractError, workObject, workSet, workPath, workText } from './scoped-work-request.mjs';
import { createCanonicalScopedReferenceResolver as createScopedReferenceResolver, scopedRawTable } from './scoped-work-refs.mjs';
import { rememberScopedSelection } from './scoped-work-authored.mjs';
import { createScopedSourceInputs } from './scoped-work-source-inputs.mjs';

const fail = (code, message) => { throw new ScopedWorkContractError(`${code}: ${message}`); };
const lf = (text) => text.replace(/\r\n|\r/g, '\n');
const itemFields = ['inputId', 'item', 'basis', 'classification', 'effect', 'target', 'evidence', 'sourceRef', 'sourceUnit', 'capturedAt'];
const summaryFields = ['inputId', 'source', 'classification', 'reconcileStatus', 'result', 'touched', 'created', 'supersedes'];
const rowObjects = (table, fields) => table.cells.map((cells) => Object.fromEntries(fields.map((field, i) => [field, cells[i]])));

// #370: these two private projections normally produce dense ordered arrays
// of fixed-schema string records. Compare those cells directly, without sorting
// and serializing both full tables per pass. A custom traversal can restore
// itself but leave a proxy, accessor or own map behind. Do not consume hooks
// during the fast-path check; defer unusual representations to canonicalJson.
const plainRows = (rows) => !types.isProxy(rows) && Array.isArray(rows) &&
  Object.getPrototypeOf(rows) === Array.prototype && !Object.hasOwn(rows, 'map') && !Object.hasOwn(rows, 'constructor');
const plainRow = (row, fields) => row && typeof row === 'object' && !types.isProxy(row) &&
  Object.getPrototypeOf(row) === Object.prototype && Object.keys(row).length === fields.length;
function sameRegisterRows(raw, parsed, fields) {
  const fallback = () => canonicalJson(raw) === canonicalJson(parsed);
  if (!ordinaryArrayTraversal() || !plainRows(raw) || !plainRows(parsed) || raw.length !== parsed.length) return fallback();
  for (let i = 0; i < raw.length; i++) {
    const a = Object.getOwnPropertyDescriptor(raw, i)?.value;
    const b = Object.getOwnPropertyDescriptor(parsed, i)?.value;
    if (!plainRow(a, fields) || !plainRow(b, fields)) return fallback();
    for (const key of fields) {
      const left = Object.getOwnPropertyDescriptor(a, key), right = Object.getOwnPropertyDescriptor(b, key);
      if (!left?.enumerable || !right?.enumerable || typeof left.value !== 'string' || left.value !== right.value) return fallback();
    }
  }
  return true;
}

// A graph can borrow only the immutable raw syntax its own source resolver has
// already selected. Exact-body lookup supplies no file observation or metadata
// verdict and retains nothing beyond that resolver's existing input lifetime.
const resolverViews = new WeakMap();
export function scopedSourceResolverView(resolver, inputId, body) {
  const cached = resolverViews.get(resolver)?.get(inputId);
  return cached && cached.artifact.body === body ? cached.markdown : null;
}

export function scopedHistoricalTargetWarning(target, row, file) {
  if (!target.historical_target) return null;
  const { original_ref, effective_ref, reason } = target.historical_target;
  return { code: 'SW-SOURCE-TARGET-FALLBACK', file, input_id: row.inputId, item_id: row.item,
    original_ref, effective_ref, reason,
    message: `Historical Item ${row.inputId}/${row.item}: ${original_ref} -> ${effective_ref} (${reason}); original effect retained.` };
}

export function createScopedSourceResolver({ inputArtifacts, registerFile, targetIndex, projectRoot } = {}) {
  const refs = createScopedReferenceResolver({ targetIndex, projectRoot, inputArtifacts });
  if (!Array.isArray(inputArtifacts)) fail('SW-SOURCE-INDEX', 'canonical input artifacts required');
  const { inputs, index, validation } = createScopedSourceInputs(inputArtifacts);
  const loaded = new Map();
  let reconciliation;

  function relativeFile(file) {
    if (typeof file !== 'string' || !path.isAbsolute(file) || path.resolve(file) !== file) {
      fail('SW-SOURCE-PATH', 'canonical absolute snapshot path required');
    }
    return workPath(path.relative(projectRoot, file).split(path.sep).join('/'), 'scoped source path');
  }
  function input(id) {
    if (loaded.has(id)) return loaded.get(id);
    const resolution = resolveInputArtifact(index, id);
    if (resolution.status !== 'ok') fail('SW-SOURCE-INPUT', `${id}: ${resolution.status}`);
    const artifact = resolution.artifact;
    const file = relativeFile(artifact.file);
    const errors = validation.errors.filter((entry) => entry.file === artifact.file);
    if (artifact.parseError || errors.length) fail('SW-SOURCE-INPUT', `${id}: ${artifact.parseError || errors.map((e) => e.message).join('; ')}`);
    const raw = readCurrentBytes(artifact.file, 'scoped input');
    const parsed = splitFrontmatter(decodeGitUtf8(raw, 'scoped input'));
    if (!parsed.hasFrontmatter || parsed.parseError || canonicalJson(parsed.data) !== canonicalJson(artifact.fm)) {
      fail('SW-SOURCE-SNAPSHOT', `${id}: input metadata differs from the indexed snapshot`);
    }
    artifact.body = parsed.body;
    const result = { artifact, markdown: null, sectionNodes: new WeakMap(),
      data: { input_id: id, file, input_sha256: hashBytes(raw), metadata: structuredClone(artifact.fm) } };
    loaded.set(id, result);
    return result;
  }
  function anchor(token, inputId) {
    const normalized = normalizeWorkOrigins([{ input_id: inputId, source_refs: [token] }])[0].source_refs[0];
    const source = input(inputId);
    if (!source.markdown) return withReconciliationSyntax(source.artifact.body, () => {
      const markdown = sharedReconciliationReferenceView(source.artifact.body);
      if (isSharedReconciliationReferenceView(source.artifact.body, markdown)) source.markdown = markdown;
      // Legacy Evidence validation and the exact raw selection need the same
      // current input tree, including when it exceeds retained-cache budgets.
      return selectAnchor(normalized, { ...source, markdown });
    });
    return selectAnchor(normalized, source);
  }
  function selectAnchor(normalized, source) {
    const resolved = resolveInputEvidence(index, normalized);
    if (resolved.status !== 'ok') fail('SW-SOURCE-ANCHOR', `${normalized}: ${resolved.status}`);
    const sections = source.markdown.sections.filter((entry) => entry.slug === resolved.ref.section);
    // The legacy helper concatenates duplicate H2s. D needs a unique selected
    // section; leave the legacy warning contract unchanged.
    if (sections.length !== 1) fail('SW-SOURCE-ANCHOR', `${normalized}: ambiguous section`);
    const bullet = resolved.ref.bulletIndex;
    // Retain the existing nonempty-prose prerequisite, but never substitute that
    // relation-only projection for the selected source (it omits inline code).
    if (bullet !== null && (typeof resolved.evidenceText !== 'string' || !resolved.evidenceText.trim())) {
      fail('SW-SOURCE-ANCHOR', `${normalized}: empty selected evidence`);
    }
    const rawContent = bullet === null ? sections[0].text : sections[0].bulletSources[bullet - 1];
    if (typeof rawContent !== 'string' || !rawContent.trim()) fail('SW-SOURCE-ANCHOR', `${normalized}: empty selected evidence`);
    const content = lf(rawContent);
    // InputArtifact anchors use raw Markdown boundaries even when a section is
    // named API Candidates or Unknowns. Keep those exact original nodes beside
    // the public anchor so later graph/span selection cannot infer authoring
    // semantics from its slug and scan beyond the content resolved above.
    const section = sections[0];
    // A custom traversal may return a temporary raw view or wrapper. Stable
    // section wrappers remain shared only inside this source resolver.
    const nodes = bullet === null ? reuseStableSyntax(source.sectionNodes, section, () => [...section.nodes])
      : [section.bulletNodes[bullet - 1]];
    return rememberScopedSelection({ ref: normalized, section: resolved.ref.section, bullet_index: bullet, content },
      source.artifact.body, nodes);
  }
  function register() {
    if (reconciliation) return reconciliation;
    const file = relativeFile(registerFile);
    const record = parseReconciliationRegister(registerFile);
    if (!record.exists || record.fmParseError || record.fmStructuralError || parseRegisterContract(record.fm).version !== 2) {
      fail('SW-SOURCE-REGISTER', 'valid Reconciliation Contract v2 required');
    }
    const result = validateReconciliationV2({ register: record, registerFile, inputArtifacts: inputs, targetIndex });
    if (result.errors.length) fail('SW-SOURCE-REGISTER', result.errors.map((entry) => entry.message).join('; '));
    const markdown = parseReconciliationMarkdown(record.body);
    const itemSections = markdown.occurrences.filter((entry) => entry.slug === 'reconciliation-items');
    if (itemSections.length !== 1 || itemSections[0].tables.length !== 1) fail('SW-SOURCE-REGISTER', 'unique Items table required');
    const itemsTable = scopedRawTable(itemSections[0].tables[0]);
    const summaries = markdown.occurrences.flatMap((entry) => entry.tables)
      .filter((table) => describeHeaderMismatch(table, REQUIRED_REGISTER_COLS) === null);
    if (describeHeaderMismatch(itemsTable, REQUIRED_ITEM_COLS) || summaries.length !== 1) {
      fail('SW-SOURCE-REGISTER', 'canonical Items/Summary headers required');
    }
    const summaryTable = scopedRawTable(summaries[0]);
    const items = rowObjects(itemsTable, itemFields);
    const rows = rowObjects(summaryTable, summaryFields);
    // Raw cells and the existing v2 projection must agree. Markdown wrappers or
    // comments cannot turn an invalid source token into a valid ID/effect/target.
    if (!sameRegisterRows(items, parseReconciliationItems(record.body).rows, itemFields) ||
        !sameRegisterRows(rows, record.rows, summaryFields)) {
      fail('SW-SOURCE-RAW', 'raw canonical rows differ from the existing parser projection');
    }
    reconciliation = { file, items, rows, warnings: result.warnings.map((entry) => ({ file: relativeFile(entry.file), message: entry.message })) };
    return reconciliation;
  }
  function source(value) {
    workObject(value, ['input_id', 'items', 'source_refs'], [], 'unit source');
    const selection = normalizeWorkOrigins([{ input_id: value.input_id, source_refs: value.source_refs }])[0];
    const itemIds = workSet(value.items, (id) => {
      if (!isReconciliationItemId(id)) fail('SW-SOURCE-ITEM', 'expected exactly two digits');
      return id;
    }, 'source.items', true);
    if (!selection.source_refs.length) fail('SW-SOURCE-ANCHOR', 'nonempty source_refs required');
    const current = input(selection.input_id);
    const anchors = selection.source_refs.map((ref) => anchor(ref, selection.input_id));
    const recon = register();
    const summaries = recon.rows.filter((row) => row.inputId === selection.input_id);
    if (summaries.length !== 1 || !RECONCILE_STATUS_VALUES.includes(summaries[0].reconcileStatus)) {
      fail('SW-SOURCE-REGISTER', 'selected input needs one valid Summary row');
    }
    const groups = itemIds.map((id) => {
      const effects = workSet(recon.items.filter((row) => row.inputId === selection.input_id && row.item === id),
        (row) => structuredClone(row), `Item ${id} effects`, true);
      return { item_id: id, effects: effects.map((row) => {
        const target = parseTargetRef(row.target);
        const resolvedTarget = ['none', 'input'].includes(target.kind)
          ? { ref: target.raw, kind: target.kind, ...(target.kind === 'input' ? { input_id: target.inputId } : {}) }
          : refs.historicalTarget(row.target);
        return { fields: row, target: resolvedTarget, evidence: anchor(row.evidence, selection.input_id) };
      }) };
    });
    return { selection: { input_id: selection.input_id, items: itemIds, source_refs: selection.source_refs },
      input: structuredClone(current.data), anchors, groups,
      reconciliation: { file: recon.file, summary: structuredClone(summaries[0]) },
      warnings: [...validation.warnings.filter((entry) => entry.file === current.artifact.file)
        .map((entry) => ({ file: current.data.file, message: entry.message })), ...recon.warnings,
        ...groups.flatMap((group) => group.effects.map((effect) =>
          scopedHistoricalTargetWarning(effect.target, effect.fields, recon.file)).filter(Boolean))] };
  }
  // These results deliberately retain in-progress/partial/result/decision facts.
  // They do not evaluate receipt freshness, owner relations, semantic completeness,
  // scope approval or profile permission. Callers must not equate resolution with ready.
  function sources(values) {
    const results = workSet(values, source, 'unit sources');
    if (new Set(results.map((entry) => entry.selection.input_id)).size !== results.length) {
      fail('SW-SOURCE-INPUT', 'duplicate input selection');
    }
    return results;
  }
  function evidence(token) {
    workText(token, 'input evidence');
    const ref = parseInputEvidenceRef(token);
    if (!ref) fail('SW-SOURCE-ANCHOR', 'typed input evidence required');
    const selected = anchor(token, ref.inputId);
    return { input: structuredClone(input(ref.inputId).data), anchor: selected };
  }
  const resolver = { source, sources, evidence };
  resolverViews.set(resolver, loaded);
  return resolver;
}
