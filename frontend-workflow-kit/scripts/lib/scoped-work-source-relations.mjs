// B §7 effective source selection. Derive connections from current canonical
// contracts and every selected v2 effect; declarations cannot erase native refs.
// This is evidence/receipt-basis resolution, not semantic review or a permit.
import path from 'node:path';
import { splitFrontmatter } from './util.mjs';
import { canonicalRepositoryPath, createCanonicalRepositoryPathResolver } from './artifact-path.mjs';
import { ownerParts, readCurrentBytes, hashBytes, normalizeWorkOrigins } from './current-work-request.mjs';
import { decodeGitUtf8 } from './visual-refresh-git-objects.mjs';
import { buildInputArtifactIndex, resolveInputArtifact, parseRfc3339 } from './provenance.mjs';
import { validateInputArtifacts } from './input-artifact.mjs';
import { parseReconciliationRegister, REQUIRED_REGISTER_COLS } from './reconciliation-register.mjs';
import { parseRegisterContract, parseReconciliationItems, parseTargetRef, validateReconciliationV2,
  RESULT_BY_STATUS } from './reconciliation-items.mjs';
import { parseReconciliationMarkdown, sharedReconciliationReferenceView, locateContentTables,
  describeHeaderMismatch } from './reconciliation-markdown-ast.mjs';
import { parseTable } from './spec.mjs';
import { parseScopedOwner } from './scoped-work-declarations.mjs';
import { createCanonicalScopedReferenceResolver as createScopedReferenceResolver, scopedRawTable } from './scoped-work-refs.mjs';
import { createScopedSourceResolver, scopedHistoricalTargetWarning } from './scoped-work-sources.mjs';
import { createScopedApiResolver } from './scoped-work-api.mjs';
import { resolveScopedMappingEvidence } from './scoped-work-mapping.mjs';
import { parseMappingProvenanceContract } from './mapping-provenance.mjs';
import { resolveScopedContractGraph, scopedGraphSelectionSpans, createScopedGraphApiRowContextResolver } from './scoped-work-graph.mjs';
import { ScopedWorkContractError, workUnitId } from './scoped-work-request.mjs';
import { scopeJson, scopeSet } from './scoped-work-normalize.mjs';
import { scopedEvidenceSet } from './scoped-work-authored.mjs';
import { scopedProjectionProgress, withScopedProjectionStage } from './workflow-progress.mjs';

const fail = (message) => { throw new ScopedWorkContractError(`SW-SOURCE-RELATION: ${message}`); };
const union = (values) => scopeSet([...new Set(values)]);
const same = (a, b) => scopeJson(a) === scopeJson(b);

// Preserve actual negative reads beside a completed source closure. They are
// observations for later snapshot audits, not selected evidence/read_set fields.
const sourceAbsenceObservations = new WeakMap();
export function scopedSourceAbsentRegisters(result) {
  return [...(sourceAbsenceObservations.get(result) || [])];
}

// The register parser's Summary fields and column lookup (reconciliation-register.mjs): header case and
// spaces are ignored, and the first matching column wins.
const SUMMARY_COLUMNS = [['inputId', 'Input ID'], ['source', 'Source'], ['classification', 'Classification'],
  ['reconcileStatus', 'Reconcile Status'], ['result', 'Result'], ['touched', 'Touched Artifacts'],
  ['created', 'Created Items'], ['supersedes', 'Supersedes']];
const headerKey = (name) => name.toLowerCase().replace(/\s+/g, '');

// The register parser removes HTML comments before it splits its first table (spec.mjs parseTables), so a
// validated Summary cell never shows one. Read the same content view with each removed comment kept as an
// indexed mark instead: rows, cells and padding line up with the parser's, which shows the cells that held a
// comment. Retained source offsets supply row evidence without restoring removed code/HTML.
// A separator line drops its marks; marks before the
// leading pipe move into the first cell, since the parser trims the line. The canonical Summary is the table
// validateReconciliationV2 checks (RR-SCHEMA-019): the one strict top-level table with exactly the Summary
// columns once code and comments are removed. The parser's own table is only compared with it cell by cell
// (RR-SCHEMA-020) and may be an example placed before it.
const SEPARATOR = /^\|?[\s:|-]+\|?$/;
function summaryAsWritten(body) {
  const found = locateContentTables(body, { includeSourceLines: true })
    .filter(({ table }) => describeHeaderMismatch(table, REQUIRED_REGISTER_COLS) === null);
  if (found.length !== 1) return [];
  const { sourceLines, sourceLineEndings } = found[0];
  let code = 0xe000;
  while (body.includes(String.fromCharCode(code))) code += 1;
  const mark = String.fromCharCode(code), token = `${mark}\\d+${mark}`, comments = [];
  const marks = new RegExp(`${mark}(\\d+)${mark}`, 'g');
  const commentMark = (lineBreaks = 0) => `${mark}${comments.push(lineBreaks) - 1}${mark}`;
  const source = sourceLines.map(({ text, commentOffsets }) => {
    for (const offset of [...commentOffsets].sort((a, b) => b - a)) {
      text = text.slice(0, offset) + commentMark() + text.slice(offset);
    }
    return text;
  }).join('\n');
  // Literal comment spellings retained by the AST still follow parseTable's
  // raw-cell grammar. Track any LF it removes so evidence stays paired with the
  // same row, rather than relying on original Markdown line numbers.
  const lines = source.replace(/<!--[\s\S]*?-->/g,
    (comment) => commentMark((comment.match(/\n/g) || []).length)).split('\n');
  let sourceLine = 0;
  const evidence = lines.map((line) => {
    const first = sourceLine;
    line.replace(marks, (_, index) => { sourceLine += comments[Number(index)]; return ''; });
    const last = sourceLine++;
    return sourceLines.slice(first, sourceLine)
      .map((entry, index) => entry.sourceText + (first + index < last ? sourceLineEndings[first + index] : '')).join('');
  });
  const parsed = lines.map((line) => {
    const bare = line.replace(marks, '');
    if (SEPARATOR.test(bare.trim())) return bare;
    return line.replace(new RegExp(`\\\\((?:${token})+)\\|`, 'g'), '$1\\|') // a mark between `\` and `|` keeps the pipe escaped
      .replace(new RegExp(`^((?:\\s|${token})*)\\|`), '|$1');
  });
  const table = parseTable(parsed.join('\n'));
  if (!table) return [];
  const plain = (cell) => cell.replace(marks, '').trim();
  return table.cell_rows.map((cells, i) => {
    const row = {};
    table.headers.forEach((header, h) => { row[plain(header)] = cells[h] ?? ''; });
    return { line: evidence[i + 2],
      ...Object.fromEntries(SUMMARY_COLUMNS.map(([field, name]) => {
        const cell = row[Object.keys(row).find((key) => headerKey(key) === headerKey(name))] || '';
        return [field, { plain: plain(cell), commented: cell.includes(mark) }];
      })) };
  });
}

export function resolveScopedSourceRelations(options = {}) {
  return resolveSourceClosure(options, true);
}

// R1 records present facts even before inferred input effects have been authored.
// This separate observation entry never turns absent/legacy reconciliation into
// positive coverage. Explicit Item selectors still require valid v2 resolution.
export function resolveScopedSourceProjection(options = {}) {
  return resolveSourceClosure(options, false);
}

// A wider historical target can infer another Item of the same input and change
// the full selection key. Keep each Item's first target/evidence/contracts facts
// and each anchor's first disconnected fact across that growth. New anchors may
// join an existing witness only when the current pass observes that same effect;
// its new self-derived targets/contracts cannot replace the original witnesses.
function retainHistoricalWitnesses(source, remembered, active) {
  const { input_id, items, source_refs } = source.selection;
  if (!remembered.has(input_id)) remembered.set(input_id, { items: new Map(), anchors: new Map() });
  const first = remembered.get(input_id);
  const current = new Map(items.map((id) => [id, { connections: [], issues: [] }]));
  for (const connection of source.connections) current.get(connection.item_id).connections.push(connection);
  for (const issue of source.issues) {
    if (issue.item_id) current.get(issue.item_id).issues.push(issue);
  }
  for (const [id, facts] of current) if (!first.items.has(id)) first.items.set(id, structuredClone(facts));
  // Track every pass against the first Item witnesses, even before a fallback
  // appears in another input. The current pass may already connect a new anchor
  // through this Item's own added dependency root, which is not initial evidence.
  const witnessKey = (entry) => scopeJson([entry.item_id, entry.target, entry.evidence]);
  const observed = new Map(source.connections.map((entry) => [witnessKey(entry), entry]));
  const connections = [], issues = [], connectedRefs = new Set();
  for (const id of items) {
    const item = first.items.get(id);
    item.connections = item.connections.flatMap((witness) => {
      const added = (observed.get(witnessKey(witness))?.source_refs || []).filter((ref) => !first.anchors.has(ref));
      const refs = union([...witness.source_refs, ...added].filter((ref) => !first.anchors.get(ref)));
      return refs.length ? [{ ...witness, source_refs: refs }] : [];
    });
    if (!item.connections.length && !item.issues.length) item.issues.push({ item_id: id, reason: 'source-effect-unconnected' });
    connections.push(...item.connections); issues.push(...item.issues);
    for (const witness of item.connections) for (const ref of witness.source_refs) connectedRefs.add(ref);
  }
  for (const ref of source_refs) {
    if (!first.anchors.has(ref)) first.anchors.set(ref, connectedRefs.has(ref) ? null : { ref, reason: 'source-anchor-unconnected' });
    if (first.anchors.get(ref)) issues.push(first.anchors.get(ref));
  }
  // Preserve legacy output unless this closure selects a historical fallback.
  if (active) {
    source.connections = scopeSet(connections); source.issues = scopeSet(issues);
  }
}

// One source closure owns these pins; no caller can supply or reuse a snapshot.
// Keep byte retention bounded independently of the (small) digest read set.
// Audits need only the first digest, even after its raw bytes have been evicted.
const SOURCE_BYTE_CACHE_LIMIT = 16 * 1024 * 1024;
function createSourceSnapshot(projectRoot) {
  const canonicalPath = createCanonicalRepositoryPathResolver(projectRoot);
  const pins = new Map(), bytes = new Map(), absentRegisters = new Set();
  let byteSize = 0;
  function current(relative, verifying = false) {
    const options = { required: true, type: 'file', label: 'scoped source relation' };
    const canonical = verifying ? canonicalRepositoryPath(projectRoot, relative, options) : canonicalPath(relative, options);
    const raw = readCurrentBytes(canonical.absolute, 'scoped source relation');
    return { raw, sha256: hashBytes(raw) };
  }
  function read(file, expected, needBytes = false) {
    const relative = path.isAbsolute(file) ? path.relative(projectRoot, file).split(path.sep).join('/') : file;
    if (path.isAbsolute(file) && path.resolve(file) !== file) fail('noncanonical snapshot path');
    let pin = pins.get(relative), raw = bytes.get(relative);
    if (!pin || (needBytes && raw === undefined)) {
      const value = current(relative);
      if (pin && pin.sha256 !== value.sha256) fail(`snapshot changed: ${relative}`);
      pin = { file: relative, sha256: value.sha256 };
      pins.set(relative, pin); raw = value.raw;
      while (byteSize + raw.length > SOURCE_BYTE_CACHE_LIMIT && bytes.size) {
        const oldest = bytes.keys().next().value;
        byteSize -= bytes.get(oldest).length; bytes.delete(oldest);
      }
      if (raw.length <= SOURCE_BYTE_CACHE_LIMIT) {
        bytes.set(relative, raw); byteSize += raw.length;
      }
    } else if (needBytes) {
      bytes.delete(relative); bytes.set(relative, raw);
    }
    if (expected !== undefined && pin.sha256 !== expected) fail(`snapshot changed: ${relative}`);
    return { ...pin, ...(needBytes ? { bytes: raw } : {}) };
  }
  function verifyFile(file) {
    const pin = pins.get(file);
    if (!pin || current(file, true).sha256 !== pin.sha256) fail(`snapshot changed: ${file}`);
  }
  function verify() {
    // Never use read() here: the final audit must inspect current spelling,
    // every ancestor, and bytes, including files seen only in earlier passes.
    bytes.clear(); byteSize = 0;
    for (const pin of pins.values()) {
      verifyFile(pin.file);
      scopedProjectionProgress('audit-files');
    }
    for (const relative of absentRegisters) if (canonicalRepositoryPath(projectRoot, relative,
      { required: false, type: 'file', label: 'scoped source register' }).exists) fail('register appeared during source projection');
  }
  return { read, verify, verifyFile, absentRegister: (relative) => absentRegisters.add(relative),
    observedAbsentRegisters: () => [...absentRegisters] };
}

function resolveSourceClosure(options, requireEffects) {
  return withScopedProjectionStage('sources', () => sourceClosure(options, requireEffects));
}

function sourceClosure(options, requireEffects) {
  const snapshot = createSourceSnapshot(options.projectRoot);
  const roots = new Set(), pins = new Map(), witnesses = new Map(), fallbacks = new Map();
  const itemWitnesses = new Map();
  let historical = false;
  for (;;) {
    const result = resolveSourceRelations(options, requireEffects, [...roots], snapshot);
    historical ||= result.sources.some((entry) => entry.source.groups.some((group) =>
      group.effects.some((effect) => effect.target.historical_target)));
    for (const warning of result.target_fallbacks || []) fallbacks.set(scopeJson(warning), warning);
    for (const entry of result.read_set) {
      if (pins.has(entry.file) && pins.get(entry.file).sha256 !== entry.sha256) fail('snapshot changed between source passes');
      pins.set(entry.file, entry);
    }
    let changed = false;
    for (const source of result.sources) {
      const key = scopeJson(source.selection);
      // A source must not become connected merely by adding its own effects
      // as dependency roots in the following pass. Retain its first witnesses.
      if (!witnesses.has(key)) witnesses.set(key, { connections: source.connections, issues: source.issues });
      Object.assign(source, structuredClone(witnesses.get(key)));
      retainHistoricalWitnesses(source, itemWitnesses, historical);
      if (requireEffects && source.issues.length) continue;
      const dependencies = [...source.source.anchors.map((anchor) => anchor.ref),
        ...source.source.groups.flatMap((group) => group.effects.flatMap((effect) =>
          [effect.evidence.ref, ...(['none', 'input'].includes(effect.target.kind) ? [] : [effect.target.ref])] ))];
      for (const ref of dependencies) if (!result.contracts.nodes.some((node) => node.ref === ref) && !roots.has(ref)) {
        roots.add(ref); changed = true;
      }
    }
    scopedProjectionProgress('source-passes');
    if (!changed) {
      snapshot.verify();
      const projection = { ...result, sources: scopedEvidenceSet(result.sources), read_set: scopeSet([...pins.values()]),
        ...(fallbacks.size ? { target_fallbacks: scopeSet([...fallbacks.values()]) } : {}) };
      const absent = snapshot.observedAbsentRegisters();
      if (absent.length) sourceAbsenceObservations.set(projection, absent);
      return projection;
    }
  }
}

function resolveSourceRelations({ owner, unit, targetIndex, inputArtifacts = [],
  registerFile, projectRoot, layout } = {}, requireEffects, dependencyRoots, snapshot) {
  const parts = ownerParts(owner); workUnitId(unit);
  const args = { targetIndex, inputArtifacts, projectRoot };
  const refs = createScopedReferenceResolver(args);
  const sourceReader = createScopedSourceResolver({ ...args, registerFile });
  const reads = new Map(), documents = new Map(), spans = new WeakMap(), nativeInputs = new Map(), fallbacks = new Map();
  let absentRegister = null, presentRegister = null;
  function read(file, expected, needBytes = false) {
    const entry = snapshot.read(file, expected, needBytes);
    // Pass-local reads still define this pass's evidence and contract hashes.
    reads.set(entry.file, { file: entry.file, sha256: entry.sha256 });
    return entry;
  }
  function audit(graph) { for (const entry of graph.read_set) read(entry.file, entry.sha256); }
  function document(record) {
    if (!documents.has(record.file)) {
      const parsed = splitFrontmatter(decodeGitUtf8(read(record.file, undefined, true).bytes, 'scoped source relation'));
      if (!parsed.hasFrontmatter || parsed.parseError) fail('invalid canonical document');
      documents.set(record.file, { ...parsed, view: sharedReconciliationReferenceView(parsed.body) });
    }
    const doc = documents.get(record.file);
    if (!same(doc.data, record.metadata)) fail('canonical metadata differs from the index');
    if (record.kind !== 'input-evidence' && doc.body !== targetIndex.artifacts.get(record.artifact_id)?.body) {
      fail('canonical body differs from the index');
    }
    return doc;
  }
  function ranges(record) {
    if (!spans.has(record.selection)) {
      const doc = document(record);
      spans.set(record.selection, scopedGraphSelectionSpans(doc.body, doc.view, record.selection, record.kind === 'input-evidence'));
    }
    return spans.get(record.selection);
  }
  function overlaps(a, b) {
    if (a.file !== b.file) return false;
    if (a.ref === b.ref) {
      if (!same(ranges(a), ranges(b))) fail(`ambiguous source selection: ${a.ref}`);
      return true;
    }
    return ranges(a).some(([x, y]) => ranges(b).some(([u, v]) => x < v && u < y));
  }
  // These nodes are private to this pass. Reuse the exact anchor selection so
  // repeated effect comparisons also reuse its native spans. Share one private
  // metadata copy per file instead of retaining another copy for every anchor.
  const inputNodes = new Map(), inputMetadata = new Map();
  function inputNode(ref) {
    if (!inputNodes.has(ref)) {
      const { input, anchor } = sourceReader.evidence(ref);
      if (!inputMetadata.has(input.file)) inputMetadata.set(input.file, input.metadata);
      inputNodes.set(ref, { sha256: input.input_sha256,
        record: { ref, kind: 'input-evidence', input_id: input.input_id, file: input.file,
          metadata: inputMetadata.get(input.file), selection: anchor } });
    }
    const { record, sha256 } = inputNodes.get(ref);
    read(record.file, sha256); // Keep the expected-hash check on every use.
    return record;
  }
  function home(ownerId) {
    const p = ownerParts(ownerId), type = p.kind === 'screen' ? 'screen-spec' : 'shared-surface-spec';
    const matches = [...targetIndex.artifacts.values()].filter((entry) => entry.fm.artifact_type === type && entry.fm[`${p.kind}_id`] === p.id);
    if (matches.length !== 1) fail(`unique canonical owner required: ${ownerId}`);
    const record = refs.contract(`artifact:${matches[0].fm.artifact_id}`); document(record); return record;
  }
  const ownerRecord = home(owner);
  const declaration = parseScopedOwner(ownerRecord.metadata.work_execution, owner);
  const selectedUnit = declaration?.units.find((entry) => entry.id === unit);
  if (!selectedUnit) fail('declared owner unit required');
  const roots = new Set([...selectedUnit.contracts, ...dependencyRoots]);
  const trackingRefs = new Set(), ordinaryRefs = new Set(roots);
  if (selectedUnit.api_candidates.length) {
    const api = createScopedApiResolver({ targetIndex, projectRoot, layout }).unit(ownerRecord.artifact_id, owner, unit);
    const apiContext = createScopedGraphApiRowContextResolver(document(ownerRecord).body);
    for (const row of api.candidates) {
      const context = apiContext(row);
      for (const ref of context.refs) roots.add(ref);
      for (const ref of context.trackingRefs) trackingRefs.add(ref);
      for (const ref of context.ordinaryRefs) ordinaryRefs.add(ref);
    }
  }
  const context = () => ({ trackingRefs: [...trackingRefs], ordinaryRefs: [...ordinaryRefs] });
  function mapping(host, mappingRef, keys) {
    const result = resolveScopedMappingEvidence({ ...args, hostRef: host.ref, mappingRef, mKeys: keys });
    for (const row of result.rows) {
      roots.add(`${mappingRef}/${row.m_key}`);
      roots.add(`artifact:${result.mapping.artifact_id}#mapping-provenance/${row.m_key}`);
      roots.add(row.anchor.ref);
    }
  }
  if (parts.kind === 'surface' && selectedUnit.kind === 'visual') {
    if (!same(union(ownerRecord.metadata.member_screens), union(Object.keys(selectedUnit.host_visual_evidence)))) fail('host membership differs');
    for (const [id, selected] of Object.entries(selectedUnit.host_visual_evidence)) {
      const host = home(`screen:${id}`);
      if (host.metadata.domain !== ownerRecord.metadata.domain) fail('host domain differs');
      mapping(host, selected.mapping_ref, selected.m_keys);
    }
  }
  let graph = resolveScopedContractGraph({ ...args, contracts: [...roots], ...context() }); audit(graph);
  // A screen's selected mapping rows also consume the matching provenance rows.
  // Enumerate raw keys, then let the existing mapping resolver validate grammar,
  // row bijection, owning screen/domain and actual inherited Figma evidence.
  // The unit's own contracts and the screen's own opted-in mapping stay strict.
  // Another screen's mapping, or a legacy one without provenance_contract, can
  // also reach the graph as an effect target or body reference (#287). It stays
  // ordinary read/basis evidence, without M-key rows or a host interpretation.
  const chosen = new Set(selectedUnit.contracts);
  if (parts.kind === 'screen') for (const record of graph.nodes) {
    if (record.metadata.artifact_type !== 'figma-component-mapping' ||
        (record.selection.type !== 'body' && record.selection.section !== 'component-mapping') ||
        (!chosen.has(record.ref) && (record.metadata.screen_id !== parts.id ||
          record.metadata.domain !== ownerRecord.metadata.domain ||
          parseMappingProvenanceContract(record.metadata).version === 0))) continue;
    const section = parseReconciliationMarkdown(document(record).body).occurrences.filter((entry) => entry.slug === 'component-mapping');
    if (section.length !== 1 || section[0].tables.length !== 1) fail('one Component Mapping table required');
    const keys = record.selection.type === 'row' ? [record.selection.key]
      : scopedRawTable(section[0].tables[0]).cells.map((cells) => cells[0].split('`')[1]);
    mapping(ownerRecord, `artifact:${record.artifact_id}#component-mapping`, keys);
  }
  if (!same(union([...roots]), graph.roots)) { graph = resolveScopedContractGraph({ ...args, contracts: [...roots], ...context() }); audit(graph); }
  const contracts = graph.nodes.filter((record) => record.kind !== 'input-evidence');
  const selections = new Map(), origins = new Map(), pending = [];
  function selected(id) {
    normalizeWorkOrigins([{ input_id: id, source_refs: [] }]);
    if (!selections.has(id)) selections.set(id, { input_id: id, items: new Set(), source_refs: new Set() });
    return selections.get(id);
  }
  function origin(id, value) {
    selected(id);
    if (!origins.has(id)) origins.set(id, new Map());
    origins.get(id).set(scopeJson(value), value);
  }
  for (const source of selectedUnit.sources) {
    const out = selected(source.input_id);
    source.items.forEach((id) => out.items.add(id));
    // Preserve the native input/anchor error boundary before register inference.
    source.source_refs.forEach((ref) => { inputNode(ref); out.source_refs.add(ref); });
    origin(source.input_id, { kind: 'unit-source', ref: ownerRecord.ref });
  }
  const inferred = new Map();
  const inputIndex = buildInputArtifactIndex(inputArtifacts);
  const inputErrors = validateInputArtifacts(inputArtifacts).errors;
  for (const record of graph.nodes) {
    if (record.kind === 'input-evidence') {
      inferred.set(record.ref, { input_id: record.input_id, ref: record.ref });
      origin(record.input_id, { kind: 'contract-source', ref: record.ref });
    }
    for (const source of record.metadata.sources || []) if (typeof source.ref === 'string' && source.ref.startsWith('IN-')) {
      normalizeWorkOrigins([{ input_id: source.ref, source_refs: [] }]);
      const found = resolveInputArtifact(inputIndex, source.ref);
      if (found.status !== 'ok' || found.artifact.parseError || inputErrors.some((error) => error.file === found.artifact.file)) {
        fail(`missing, ambiguous or invalid canonical input: ${source.ref}`);
      }
      const file = path.relative(projectRoot, found.artifact.file).split(path.sep).join('/');
      document({ kind: 'input-evidence', file, metadata: found.artifact.fm });
      nativeInputs.set(source.ref, { input_id: source.ref, file });
      inferred.set(source.ref, { input_id: source.ref, ref: null });
      origin(source.ref, { kind: 'canonical-input', ref: record.ref });
    }
  }
  let rows = [], legacy = null;
  if (selections.size) {
    const required = requireEffects || selectedUnit.sources.length > 0;
    let register = null;
    if (typeof registerFile !== 'string') {
      if (required) fail('canonical register path required for source connections');
    } else {
      const relative = path.isAbsolute(registerFile) ? path.relative(projectRoot, registerFile).split(path.sep).join('/') : registerFile;
      if (path.isAbsolute(registerFile) && path.resolve(registerFile) !== registerFile) fail('noncanonical register path');
      const actual = canonicalRepositoryPath(projectRoot, relative,
        { required, type: 'file', label: 'scoped source register' });
      if (actual.exists) {
        presentRegister = read(registerFile).file;
        // Both register parsers read disk independently. Keep their per-pass
        // byte checks so transient effects cannot become retained witnesses.
        snapshot.verifyFile(presentRegister);
        register = parseReconciliationRegister(actual.absolute);
      } else {
        absentRegister = relative; snapshot.absentRegister(relative);
      }
    }
    if (register) {
      const contract = parseRegisterContract(register.fm);
      if (register.fmParseError || register.fmStructuralError || contract.errors.length ||
          (contract.version !== 2 && (required || contract.version !== 1))) fail('valid Reconciliation Contract v2 required');
      if (contract.version === 2) {
        const validation = validateReconciliationV2({ register, registerFile, inputArtifacts, targetIndex });
        if (validation.errors.length) fail(validation.errors.map((entry) => entry.message).join('; '));
        rows = parseReconciliationItems(register.body).rows;
        legacy = { since: contract.structuredSinceMs, summaries: register.rows, body: register.body };
      }
    } else if (required) fail('Reconciliation Contract v2 required');
  }
  // #269: the register contract keeps an input captured before structured_since as a summary-only
  // legacy row. A reconciled Summary with a canonical Result connects it without item-level
  // evidence; the Decisions and Conflicts it created keep their own gates. Any Item, a later or
  // invalid capture time, or another Summary state keeps the item-level rule. The validated row
  // decides; its Status and Result must also be canonical as written, since a comment the table parser
  // dropped cannot make them so (as for an Item source, SW-SOURCE-RAW). The evidence is the row as written.
  function legacyConnection({ input_id: id, ref }) {
    if (!legacy || rows.some((row) => row.inputId === id)) return null;
    const summaries = legacy.summaries.filter((row) => row.inputId === id);
    const summary = summaries.length === 1 ? summaries[0] : null;
    if (summary?.reconcileStatus !== 'reconciled' || !RESULT_BY_STATUS.reconciled.includes(summary.result)) return null;
    const found = resolveInputArtifact(inputIndex, id);
    const captured = found.status === 'ok' ? parseRfc3339(found.artifact.fm?.captured_at) : null;
    if (captured === null || legacy.since === null || captured >= legacy.since) return null;
    legacy.asWritten ??= summaryAsWritten(legacy.body);
    const row = legacy.asWritten[legacy.summaries.indexOf(summary)];
    // The marked row must be the validated one (if the two parses ever drift apart, nothing connects),
    // and its Status and Result must carry no comment.
    if (!row || SUMMARY_COLUMNS.some(([field]) => row[field].plain !== summary[field]) ||
        row.reconcileStatus.commented || row.result.commented) return null;
    // The validated cells and the row's line as written are the evidence, so any change to the row moves the
    // projection and its basis, as any change to the input's bytes does.
    return { input_id: id, ref, reason: 'legacy-summary-only', summary: { input_id: summary.inputId, source: summary.source,
      classification: summary.classification, reconcile_status: summary.reconcileStatus, result: summary.result,
      touched_artifacts: summary.touched, created_items: summary.created, supersedes: summary.supersedes, row: row.line },
    input_sha256: read(found.artifact.file).sha256 };
  }
  const legacyConnections = [], targetDiagnostics = [];
  function witnesses(target, historicalRow = null, observeResolution) {
    const parsed = parseTargetRef(target);
    if (!parsed || ['none', 'input'].includes(parsed.kind)) {
      observeResolution?.('not-exact');
      return [];
    }
    const record = historicalRow ? refs.historicalTarget(target) : refs.contract(target); document(record);
    observeResolution?.(record.historical_target ? 'fallback' : record.selection.type === 'row' ? 'exact' : 'not-exact');
    if (historicalRow && record.historical_target) {
      const file = path.isAbsolute(registerFile) ? path.relative(projectRoot, registerFile).split(path.sep).join('/') : registerFile;
      const warning = scopedHistoricalTargetWarning(record, historicalRow, file);
      fallbacks.set(scopeJson(warning), warning);
    }
    return contracts.filter((node) => overlaps(record, node)).map((node) => node.ref);
  }
  for (const connection of inferred.values()) {
    const anchor = connection.ref ? inputNode(connection.ref) : null;
    // Explain the existing negative result without computing new dependencies,
    // reading new files, or using the diagnostic as positive coverage.
    const inputId = connection.input_id;
    const explain = requireEffects && !anchor &&
      [...origins.get(inputId).values()].every((source) => source.kind === 'canonical-input');
    let candidates = 0, hasFallback = false, hasNonRow = false;
    const observeResolution = explain ? (resolution) => {
      candidates += 1;
      hasFallback ||= resolution === 'fallback';
      hasNonRow ||= resolution === 'not-exact';
    } : undefined;
    const matches = rows.filter((row) => row.inputId === inputId &&
      ((!requireEffects && anchor) || witnesses(row.target, row, observeResolution).length) &&
      (!anchor || overlaps(anchor, inputNode(row.evidence))));
    if (!matches.length) {
      const summary = legacyConnection(connection);
      if (summary) legacyConnections.push(summary);
      else {
        pending.push({ input_id: inputId, ref: connection.ref, reason: 'source-effect-unconnected' });
        if (explain) targetDiagnostics.push({ input_id: inputId,
          reason: !candidates ? 'no-declared-items' : hasFallback ? 'historical-target-fallback'
            : hasNonRow ? 'declared-targets-not-exact' : 'declared-exact-targets-no-direct-overlap' });
      }
      continue;
    }
    const out = selected(connection.input_id);
    matches.forEach((row) => { out.items.add(row.item); out.source_refs.add(row.evidence); });
    if (connection.ref) out.source_refs.add(connection.ref);
  }
  const contractHashes = Object.fromEntries(union(contracts.map((node) => node.file)).map((file) => [file, reads.get(file).sha256]));
  const resolved = [];
  for (const choice of selections.values()) {
    if (!choice.items.size || !choice.source_refs.size) continue;
    const selection = { input_id: choice.input_id, items: union([...choice.items]), source_refs: union([...choice.source_refs]) };
    const source = sourceReader.source(selection); read(source.input.file, source.input.input_sha256);
    for (const warning of source.warnings) if (warning.code === 'SW-SOURCE-TARGET-FALLBACK') fallbacks.set(scopeJson(warning), warning);
    const connections = [], issues = [];
    for (const group of source.groups) {
      const groupWitnesses = [];
      for (const effect of group.effects) {
        const targets = witnesses(effect.target.ref);
        const anchors = source.anchors.filter((anchor) => overlaps(inputNode(anchor.ref), inputNode(effect.evidence.ref))).map((anchor) => anchor.ref);
        if (targets.length && anchors.length) groupWitnesses.push({ item_id: group.item_id, target: effect.target.ref,
          evidence: effect.evidence.ref, contracts: union(targets), source_refs: union(anchors) });
      }
      if (!groupWitnesses.length) issues.push({ item_id: group.item_id, reason: 'source-effect-unconnected' });
      connections.push(...groupWitnesses);
    }
    for (const anchor of source.anchors) if (!connections.some((entry) => entry.source_refs.includes(anchor.ref))) {
      issues.push({ ref: anchor.ref, reason: 'source-anchor-unconnected' });
    }
    const dependencyRoots = union(source.groups.flatMap((group) => group.effects.flatMap((effect) =>
      [effect.evidence.ref, ...(['none', 'input'].includes(effect.target.kind) ? [] : [effect.target.ref])])));
    const dependencies = resolveScopedContractGraph({ ...args, contracts: dependencyRoots }); audit(dependencies);
    const effects = scopeSet(source.groups.flatMap((group) => group.effects.map((effect) => effect.fields)));
    // Distinct retired rows can now share one section/document witness. Keep all
    // original effects and warnings, deduplicating only those derived facts.
    const connectionFacts = source.groups.some((group) => group.effects.some((effect) => effect.target.historical_target))
      ? [...new Map(connections.map((entry) => [scopeJson(entry), entry])).values()] : connections;
    resolved.push({ selection, source, connections: scopeSet(connectionFacts), issues: scopeSet(issues),
      provenance: scopeSet([...origins.get(choice.input_id).values()]),
      basis: { version: 1, owner, unit, input_id: choice.input_id, item_ids: selection.items, source_refs: selection.source_refs,
        input_sha256: source.input.input_sha256, effects_sha256: hashBytes(Buffer.from(scopeJson(effects))),
        contracts_sha256: hashBytes(Buffer.from(scopeJson(contractHashes))) } });
    scopedProjectionProgress('sources');
  }
  if (presentRegister) snapshot.verifyFile(presentRegister);
  if (absentRegister && canonicalRepositoryPath(projectRoot, absentRegister,
    { required: false, type: 'file', label: 'scoped source register' }).exists) fail('register appeared during source projection');
  return { owner, unit, sources: scopedEvidenceSet(resolved), pending_connections: scopeSet(pending),
    legacy_connections: scopeSet(legacyConnections),
    ...(targetDiagnostics.length ? { source_target_diagnostics: scopeSet(targetDiagnostics) } : {}),
    inferred_sources: scopeSet([...inferred.values()]), native_inputs: scopeSet([...nativeInputs.values()]),
    contracts: graph, contract_hashes: contractHashes, read_set: scopeSet([...reads.values()]),
    ...(fallbacks.size ? { target_fallbacks: scopeSet([...fallbacks.values()]) } : {}) };
}
