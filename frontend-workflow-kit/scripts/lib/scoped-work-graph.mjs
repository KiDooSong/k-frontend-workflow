// Recursive *selected evidence* graph, not the complete R1 owner/scope projection.
// No permit, approval, basis_digest, or caller-supplied resolver callbacks. The
// eventual basis builder must add every owner/unit/decision/host and project
// metadata explicitly; hashing this raw evidence graph is NOT scope-basis-v1.
import { types } from 'node:util';
import { ordinaryArrayTraversal, reuseStableSyntax } from './syntax-traversal.mjs';
import { splitFrontmatter } from './util.mjs';
import { splitRow, hasHeader, apiCandidateColumns, parseApiCandidateTracking } from './spec.mjs';
import { canonicalRepositoryPath, createCanonicalRepositoryPathResolver } from './artifact-path.mjs';
import { readCurrentBytes, hashBytes, normalizeWorkOrigins } from './current-work-request.mjs';
import { decodeGitUtf8 } from './visual-refresh-git-objects.mjs';
import { parseInputEvidenceRef } from './provenance.mjs';
import { resolveArtifact } from './reconciliation-target-index.mjs';
import { parseReconciliationReferenceView, sharedReconciliationReferenceView, isSharedReconciliationReferenceView,
  reconciliationReferenceLabel, isImmutableReconciliationNode } from './reconciliation-markdown-ast.mjs';
import { createCanonicalScopedReferenceResolver as createScopedReferenceResolver, parseScopedTargetRef, scopedSectionsBySlug, scopedIndexedBy,
  scopedReferenceResolverView } from './scoped-work-refs.mjs';
import { createScopedSourceResolver, scopedSourceResolverView } from './scoped-work-sources.mjs';
import { workText, workSet, workObject, ScopedWorkContractError } from './scoped-work-request.mjs';
import { scopeJson, scopeSet } from './scoped-work-normalize.mjs';
import { sharedScopedAuthoredSections, sharedScopedAuthoredSubsections as scopedAuthoredSubsections, scopedSelectionNodes, rememberScopedSelection, copyScopedSelectionContext, copyScopedNodeContexts } from './scoped-work-authored.mjs';
import { scopedProjectionProgress } from './workflow-progress.mjs';

const fail = (message) => { throw new ScopedWorkContractError(`SW-GRAPH: ${message}`); };
// Loading this module is not proof that the current traversal methods are
// native: a caller may already have installed an accessor, proxy or stateful
// function. Inspect own data only, and never call an unverified values method
// merely to discover its iterator prototype. A failed native check only loses
// span sharing; the actual walk continues to honor the caller's iteration.
const functionSource = Function.prototype.toString;
const nativeMethod = (value, name) => typeof value === 'function' && !types.isProxy(value) &&
  Reflect.apply(functionSource, value, []) === `function ${name}() { [native code] }`;
const arrayValues = Object.getOwnPropertyDescriptor(Array.prototype, 'values')?.value;
const arrayIterator = nativeMethod(arrayValues, 'values') ? arrayValues : null;
const arrayIteratorPrototype = (() => {
  if (!arrayIterator) return null;
  // A different builtin (for example Set#values) can have the same spelling but
  // reject an array receiver. Failed discovery must not prevent a fresh walk.
  try { return Object.getPrototypeOf(Reflect.apply(arrayIterator, [], [])); }
  catch { return null; }
})();
let arrayIteratorNext = null;
const prefix = /^(?:artifact|decision|unknown|conflict|gap|investigation|verification|input):/;
const spelling = /(?:^|[\s([{"';,])((?:artifact|decision|unknown|conflict|gap|investigation|verification|input):[^\s`<>\[\](){}"';,]+)/g;
function canonicalRef(token) {
  workText(token, 'graph reference');
  const input = parseInputEvidenceRef(token);
  if (input) return normalizeWorkOrigins([{ input_id: input.inputId, source_refs: [token] }])[0].source_refs[0];
  const ref = parseScopedTargetRef(token);
  if (!ref || ['none', 'input'].includes(ref.kind)) fail(`unsupported or malformed typed reference: ${token}`);
  return ref.raw;
}
const rawNode = (body, node) => body.slice(node.position.start.offset, node.position.end.offset);
function walk(node, visit, omitNestedLists = false, root = true) {
  if (omitNestedLists && !root && node.type === 'list') return;
  if (visit(node) === false) return;
  for (const child of node.children || []) walk(child, visit, omitNestedLists, false);
}
// Raw header and row keys per native table node. Trees are shared read-only per
// source text (#265), so a table is encoded once instead of once per selected row.
const tableKeys = new WeakMap();
// A native table alone does not certify a row Map made by a custom constructor
// or its value arrays. This capability is private to the direct lookup path.
const directRowIndexes = new WeakSet();
const rowLookupWork = { indexedRows: 0, flattenedRows: 0, probedTables: 0 };
// Read-only work counters for cold and repeated row selections. Count actual
// rows visited/copied, not elapsed time or a predicted input size.
export function scopedGraphRowLookupStats() { return { ...rowLookupWork }; }
function nativeTableKeys(body, node) {
  let entry = tableKeys.get(node);
  if (entry?.body !== body) {
    const cacheable = isImmutableReconciliationNode(node) && ordinaryArrayTraversal();
    const headers = splitRow(rawNode(body, node.children[0]));
    entry = { body, headers, header: scopeJson(headers), rows: null };
    if (cacheable && ordinaryArrayTraversal()) tableKeys.set(node, entry);
  }
  return entry;
}
function nativeRowsByKey(body, node) {
  const entry = nativeTableKeys(body, node);
  if (!entry.rows) {
    const cacheable = isImmutableReconciliationNode(node) && ordinaryArrayTraversal();
    const direct = cacheable && ordinaryRowIndexTraversal();
    const rows = new Map();
    for (const row of node.children.slice(1)) {
      rowLookupWork.indexedRows += 1;
      const key = scopeJson(splitRow(rawNode(body, row)));
      if (!rows.has(key)) rows.set(key, []);
      rows.get(key).push(row);
    }
    if (cacheable && ordinaryArrayTraversal()) {
      entry.rows = rows;
      if (direct && ordinaryRowIndexTraversal()) directRowIndexes.add(rows);
    }
    return rows;
  }
  // A later custom traversal may expose this private Map or its value arrays.
  // Restoration cannot retroactively certify those potentially edited values.
  if (!ordinaryRowIndexTraversal()) directRowIndexes.delete(entry.rows);
  return entry.rows;
}
// A section's native rows by raw header and cells, listed once per section and indexed once, so
// selecting every row of a section whose tables are many, or repeat a header, stays linear (#275).
const sectionRows = new WeakMap();
function nativeSectionRows(body, section, canonical) {
  let entry = canonical ? sectionRows.get(section) : null;
  if (entry?.body !== body) {
    const cacheable = canonical && ordinaryArrayTraversal();
    entry = { body, list: section.tableNodes.flatMap((node) => {
      const { header } = nativeTableKeys(body, node);
      return [...nativeRowsByKey(body, node)].flatMap(([key, rows]) => rows.map((row) => {
        rowLookupWork.flattenedRows += 1;
        return { key: `${header}\n${key}`, row };
      }));
    }) };
    if (cacheable && ordinaryArrayTraversal()) sectionRows.set(section, entry);
  }
  return scopedIndexedBy(entry.list, 'row', (item) => item.key);
}

// The general path spreads each row Map before indexing the section. Bypassing
// that spread must not hide a custom Map iterator/next or key-method callback.
const rowMap = Map;
const rowMapIterator = Object.getOwnPropertyDescriptor(Map.prototype, Symbol.iterator)?.value;
const rowMapGet = Object.getOwnPropertyDescriptor(Map.prototype, 'get')?.value;
const rowMapHas = Object.getOwnPropertyDescriptor(Map.prototype, 'has')?.value;
const rowMapSet = Object.getOwnPropertyDescriptor(Map.prototype, 'set')?.value;
const rowMapIteratorPrototype = (() => {
  if (!nativeMethod(rowMap, 'Map') || !nativeMethod(rowMapIterator, 'entries')) return null;
  try { return Object.getPrototypeOf(Reflect.apply(rowMapIterator, new rowMap(), [])); }
  catch { return null; }
})();
let rowMapIteratorNext = null;
function ordinaryRowMapTraversal() {
  // Reading the global binding could consume a self-restoring getter and discard
  // its constructor. Eligibility leaves that read to the actual new Map() call.
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'Map');
  if (!descriptor || !Object.hasOwn(descriptor, 'value') || descriptor.value !== rowMap || !rowMapIteratorPrototype) return false;
  const prototype = rowMap.prototype;
  if (Object.getOwnPropertyDescriptor(prototype, Symbol.iterator)?.value !== rowMapIterator ||
      !nativeMethod(rowMapGet, 'get') || Object.getOwnPropertyDescriptor(prototype, 'get')?.value !== rowMapGet ||
      !nativeMethod(rowMapHas, 'has') || Object.getOwnPropertyDescriptor(prototype, 'has')?.value !== rowMapHas ||
      !nativeMethod(rowMapSet, 'set') || Object.getOwnPropertyDescriptor(prototype, 'set')?.value !== rowMapSet) return false;
  const next = Object.getOwnPropertyDescriptor(rowMapIteratorPrototype, 'next')?.value;
  if (rowMapIteratorNext === null && nativeMethod(next, 'next')) rowMapIteratorNext = next;
  return rowMapIteratorNext !== null && next === rowMapIteratorNext;
}
const rowArrayPush = Object.getOwnPropertyDescriptor(Array.prototype, 'push')?.value;
function ordinaryRowIndexTraversal() {
  // The row Map's values are made with push. A self-restoring replacement can
  // leave custom arrays behind even when every Map method was ordinary.
  return ordinaryArrayTraversal() && ordinaryRowMapTraversal() && nativeMethod(rowArrayPush, 'push') &&
    Object.getOwnPropertyDescriptor(Array.prototype, 'push')?.value === rowArrayPush;
}

// Public containers are mutable; their certified native tables are not. Read
// current membership on every selection and reuse only each table's row index.
// Eligibility must not execute caller getters/traps or change custom traversal.
const plainRowInput = (value) => value !== null && typeof value === 'object' && !types.isProxy(value) &&
  (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
function ordinaryRowArray(value, accepts) {
  if (types.isProxy(value) || !Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) return false;
  const length = Object.getOwnPropertyDescriptor(value, 'length').value;
  // No own iterator/method/constructor hooks, inherited slots, or sparse holes.
  if (Reflect.ownKeys(value).length !== length + 1) return false;
  for (let index = 0; index < length; index += 1) {
    const member = Object.getOwnPropertyDescriptor(value, index);
    if (!member || !Object.hasOwn(member, 'value') || !accepts(member.value)) return false;
  }
  return true;
}
function publicNativeRowMatches(body, section, selection) {
  if (!ordinaryRowIndexTraversal() || !plainRowInput(section) || !plainRowInput(selection)) return null;
  const tables = Object.getOwnPropertyDescriptor(section, 'tableNodes');
  const headers = Object.getOwnPropertyDescriptor(selection, 'headers');
  const cells = Object.getOwnPropertyDescriptor(selection, 'cells');
  if (!tables || !Object.hasOwn(tables, 'value') || !headers || !Object.hasOwn(headers, 'value') ||
      !cells || !Object.hasOwn(cells, 'value')) return null;
  // A selector getter could mutate table membership. Such selectors keep the
  // existing aggregate-before-key evaluation order on the general path below.
  const string = (value) => typeof value === 'string';
  if (!ordinaryRowArray(tables.value, isImmutableReconciliationNode) ||
      !ordinaryRowArray(headers.value, string) || !ordinaryRowArray(cells.value, string)) return null;
  const indexes = [];
  for (let index = 0; index < tables.value.length; index += 1) {
    const table = tables.value[index];
    // Preserve validation of every current table, including differently headed
    // tables, before validating the selection key. Retain only O(T) index refs.
    const { header } = nativeTableKeys(body, table), rows = nativeRowsByKey(body, table);
    if (!directRowIndexes.has(rows)) return null;
    indexes.push({ header, rows });
  }
  const headerKey = scopeJson(headers.value), cellsKey = scopeJson(cells.value), matches = [];
  for (let index = 0; index < indexes.length; index += 1) {
    const table = indexes[index];
    rowLookupWork.probedTables += 1;
    if (table.header !== headerKey) continue;
    const rows = table.rows.get(cellsKey) || [];
    // Repeated membership and equal rows in different tables remain ambiguous.
    for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) matches.push(rows[rowIndex]);
  }
  return matches;
}
function selectedNodes(view, selection, body) {
  const remembered = scopedSelectionNodes(body, selection);
  if (remembered) return remembered;
  if (selection.type === 'body' || selection.type === 'body-token') return view.tree.children;
  let authored = ['api-candidates', 'unknowns'].includes(selection.section)
    ? sharedScopedAuthoredSections(body, selection.section === 'api-candidates' ? 'api candidates' : 'unknowns', view) : [];
  if (selection.section === 'unknowns' && !authored.some((home) => home.tables.some((table) =>
    ['ID', 'Question'].every((header) => hasHeader(table.headers, header))))) authored = [];
  const canonical = isSharedReconciliationReferenceView(body, view);
  let sections = authored;
  if (!sections.length) {
    if (canonical) sections = scopedSectionsBySlug(view.sections, selection.section);
    else {
      // Explicit raw lists remain editable even when their array identity stays
      // the same. Only certified shared sections may use the identity index.
      sections = [];
      for (const section of view.sections) if (section.slug === selection.section) sections.push(section);
    }
  }
  if (!sections.length && selection.type === 'section' && selection.bullet_index == null) {
    sections = scopedAuthoredSubsections(body, selection.section, view);
    if (sections.length === 1 && selection.content !== sections[0].text.replace(/\r\n|\r/g, '\n')) {
      fail('selected subsection differs from its native source');
    }
    if (sections.length === 1) rememberScopedSelection(selection, body, sections[0].nodes, { subsection: true });
  }
  if (sections.length !== 1) fail('selected section is missing or ambiguous');
  const nodes = sections[0].nodes;
  if (selection.type !== 'row' && selection.bullet_index == null) return nodes;
  if (selection.type === 'row') {
    // Never reintroduce native tables rejected by the canonical resolver.
    const matches = (canonical ? null : publicNativeRowMatches(body, sections[0], selection)) ??
      (nativeSectionRows(body, sections[0], canonical).get(`${scopeJson(selection.headers)}\n${scopeJson(selection.cells)}`) || [])
        .map((item) => item.row);
    if (matches.length !== 1) fail('selected raw row is missing or ambiguous in its native AST');
    rememberScopedSelection(selection, body, matches);
    return matches;
  }
  const selected = sections[0].bulletNodes[selection.bullet_index - 1];
  if (!selected) fail('selected input bullet is missing');
  return [selected];
}

// Never scan rendered text: comments, entities and formatting cannot concatenate
// fragments into a new reference. Inline code containing a complete typed token
// is an explicit reference; fenced/indented code and HTML remain non-evidence.
// A view's reference definitions, collected once per view: one graph resolution selects many
// rows of a document through the same view (#275).
const viewDefinitions = new WeakMap();
function definitionsOf(view) {
  const tree = view.tree;
  if (viewDefinitions.has(tree)) return viewDefinitions.get(tree);
  const cacheable = isImmutableReconciliationNode(tree) && ordinaryArrayTraversal();
  const definitions = new Map();
  walk(tree, (node) => {
    if (node.type !== 'definition') return;
    const key = reconciliationReferenceLabel(node.label ?? node.identifier);
    if (!definitions.has(key)) definitions.set(key, []);
    definitions.get(key).push(node);
  });
  if (cacheable && ordinaryArrayTraversal()) viewDefinitions.set(tree, definitions);
  return definitions;
}

// Index only canonical API table cells. The tree is shared by equal bodies from
// different artifacts, so cache local IDs, never a document's canonical ref.
// Indexing is syntax-only: unselected rows must not resolve or validate targets.
const apiTrackingCells = new WeakMap();
function trackingCellSpan(node) {
  if (node?.type !== 'tableCell') return null;
  const start = node.position?.start?.offset, end = node.position?.end?.offset;
  return Number.isInteger(start) && Number.isInteger(end) && start < end ? `${start}:${end}` : null;
}
function localApiTrackingCells(body, view) {
  // Only canonical views may share a tree's Tracking interpretation. Explicit
  // custom authored views remain mutable even when they share that native tree.
  const canonical = isSharedReconciliationReferenceView(body, view);
  if (canonical && apiTrackingCells.has(view.tree)) return apiTrackingCells.get(view.tree);
  const cacheable = canonical && ordinaryArrayTraversal();
  const cells = new Map();
  // An incomplete or custom traversal must not publish a partial/empty index.
  // Stable empty indexes still cache: active rows need no Tracking shorthand.
  const complete = () => {
    if (cacheable && ordinaryArrayTraversal()) apiTrackingCells.set(view.tree, cells);
    return cells;
  };
  const sections = sharedScopedAuthoredSections(body, 'api candidates', view);
  if (sections.length !== 1) return complete();
  const tables = sections[0].tableNodes.map((node) => ({ node,
    columns: apiCandidateColumns(nativeTableKeys(body, node).headers),
  })).filter(({ columns }) => columns.some(({ indexes }) => indexes.length > 0));
  if (tables.length !== 1) return complete();
  const [{ node: table, columns }] = tables;
  if (columns.some(({ indexes }) => indexes.length !== 1)) return complete();
  const gateIndex = columns.find(({ name }) => name === 'Gate').indexes[0];
  const trackingIndex = columns.find(({ name }) => name === 'Tracking').indexes[0];
  const width = nativeTableKeys(body, table).headers.length;
  for (const row of table.children.slice(1)) {
    // Native cells must correspond to the complete original row, including any
    // extra columns; neither padded nor truncated rows can supply this shorthand.
    const rawCells = splitRow(rawNode(body, row));
    if (row.children.length !== width || rawCells.length !== width) continue;
    if (rawCells[gateIndex].toLowerCase() !== 'deferred') continue;
    const cell = row.children[trackingIndex];
    // Native cell spans include pipe delimiters; the shared raw splitter removes
    // only those delimiters/outer space, without rendering markup or comments.
    const tracking = parseApiCandidateTracking(rawCells[trackingIndex]);
    // A remembered selection may keep native nodes from an earlier parse after
    // eviction, or while an oversized body is deliberately not cached. Exact
    // table-cell positions identify the same physical cell across generations;
    // a different column or GENERATED table cannot borrow this Tracking mode.
    const span = trackingCellSpan(cell);
    if (tracking?.kind === 'unknown' && span !== null) cells.set(span, tracking.id);
  }
  return complete();
}

function dependencies(body, view, nodes, omitNestedLists, metadata = {}) {
  const found = new Set();
  const deferredTracking = new Set();
  const ordinaryRefs = new Set();
  const definitions = definitionsOf(view);
  const trackingCells = ['screen-spec', 'shared-surface-spec'].includes(metadata.artifact_type)
    ? localApiTrackingCells(body, view) : null;
  const add = (token) => { const ref = canonicalRef(token); found.add(ref); ordinaryRefs.add(ref); };
  function destination(node) {
    if (!prefix.test(node.url || '')) return;
    const raw = rawNode(body, node);
    let tail;
    if (node.type === 'definition') {
      const head = `[${node.label}]:`;
      if (!raw.startsWith(head)) fail('typed definition destination lacks exact raw spelling');
      tail = raw.slice(head.length).trimStart();
    } else if (raw.startsWith('<') && raw.endsWith('>')) {
      tail = raw;
    } else {
      const last = node.children?.at(-1);
      const end = last ? last.position.end.offset : node.position.start.offset + 1;
      const suffix = body.slice(end, node.position.end.offset);
      if (!suffix.startsWith('](')) fail('typed link destination lacks exact raw spelling');
      tail = suffix.slice(2).trimStart();
    }
    const literal = tail.startsWith('<') ? tail.slice(1, tail.indexOf('>')) : /^[^\s)]+/.exec(tail)?.[0];
    if (literal !== node.url) fail('encoded or escaped typed destination is not canonical');
    add(literal);
  }
  for (const selected of nodes) walk(selected, (node) => {
    const trackingId = trackingCells?.get(trackingCellSpan(node));
    if (trackingId !== undefined) {
      const artifactId = workText(metadata.artifact_id, 'API Tracking artifact');
      const ref = canonicalRef(`unknown:${trackingId}@${artifactId}`);
      found.add(ref);
      deferredTracking.add(ref);
      return false;
    }
    if (['code', 'html', 'definition'].includes(node.type)) return false;
    if (node.type === 'image' || node.type === 'imageReference') {
      const matches = definitions.get(reconciliationReferenceLabel(node.label ?? node.identifier));
      if (prefix.test(node.url || '') || matches?.some((entry) => prefix.test(entry.url))) {
        fail('typed image dependencies require an explicit text/link reference');
      }
      return false;
    }
    if (node.type === 'link') {
      destination(node);
      const raw = rawNode(body, node);
      const only = node.children?.length === 1 ? node.children[0] : null;
      if ((raw.startsWith('<') && raw.endsWith('>')) ||
          (only?.position.start.offset === node.position.start.offset &&
           only?.position.end.offset === node.position.end.offset)) return false;
    }
    if (node.type === 'linkReference') {
      const matches = definitions.get(reconciliationReferenceLabel(node.label ?? node.identifier));
      if (!matches?.length) fail('referenced definition is missing');
      if (matches.some((entry) => prefix.test(entry.url))) {
        if (matches.length !== 1) fail('referenced definition is missing or ambiguous');
        destination(matches[0]);
      }
    }
    if (node.type === 'inlineCode') {
      const raw = rawNode(body, node);
      const ticks = /^`+/.exec(raw)[0].length;
      const literal = raw.slice(ticks, -ticks).trim();
      if (prefix.test(literal)) add(literal);
      return false;
    }
    if (node.type === 'text') {
      const raw = rawNode(body, node);
      for (const match of raw.matchAll(spelling)) {
        const token = match[1];
        const end = node.position.start.offset + match.index + match[0].length;
        // A text node split by a comment/escape cannot select its first fragment.
        if (end === node.position.end.offset && /[<\\]/.test(body[end] || '')) {
          fail('typed reference crosses a non-text boundary');
        }
        const start = end - token.length;
        if (/[A-Za-z0-9][*_~]+$/.test(body.slice(Math.max(0, start - 16), start)) ||
            /^[*_~]+[A-Za-z0-9]/.test(body.slice(end))) fail('typed reference crosses a formatting boundary');
        add(token);
      }
    }
  }, omitNestedLists);
  return { refs: scopeSet([...found]), deferredTracking: scopeSet([...deferredTracking]), ordinaryRefs: scopeSet([...ordinaryRefs]) };
}

// Only explicitly typed metadata references are graph edges here. Native
// untyped decision IDs / ownership / unit declarations belong to the later
// owner graph; binding approval_ref/basis_digest never seed this traversal.
// Reads the decoded metadata, so an escaped spelling is the same edge (#260).
export function scopedGraphMetadataRefs(metadata) {
  const refs = [];
  for (const key of ['depends_on', 'decision_refs']) {
    if (!Object.hasOwn(metadata, key)) continue;
    if (!Array.isArray(metadata[key])) fail(`${key}: array required`);
    for (const value of metadata[key]) {
      workText(value, key);
      if (prefix.test(value)) refs.push(canonicalRef(value));
    }
  }
  if (Object.hasOwn(metadata, 'sources')) {
    if (!Array.isArray(metadata.sources)) fail('sources: array required');
    for (const source of metadata.sources) {
      workText(source?.ref, 'source ref');
      if (prefix.test(source.ref)) refs.push(canonicalRef(source.ref));
    }
  }
  if (metadata.approval_source?.ref !== undefined) {
    const value = workText(metadata.approval_source.ref, 'approval source ref');
    if (prefix.test(value)) refs.push(canonicalRef(value));
  }
  return refs;
}
// Every typed content edge the native scanner reads anywhere in one body; it
// fails as resolution would on an encoded or escaped typed destination.
export function scopedGraphBodyRefs(body, view, metadata = {}) {
  return dependencies(body, view, view.tree.children, false, metadata).refs;
}

// #275: the typed references one selected table row cites as resolution reads it, with
// its document's typed metadata, for a row whose ID cannot form a typed reference.
// A caller selecting several rows of one body passes its view once.
export function scopedGraphSelectionRefs(body, metadata, selection, view = parseReconciliationReferenceView(body)) {
  return scopeSet([...new Set([...dependencies(body, view, selectedNodes(view, selection, body), false, metadata).refs,
    ...scopedGraphMetadataRefs(metadata)])]);
}

const graphContexts = new WeakMap();
export function scopedGraphContexts(graph) {
  const context = graphContexts.get(graph);
  return context ? { authoredRefs: [...context.authoredRefs], trackingRefs: [...context.trackingRefs], ordinaryRefs: [...context.ordinaryRefs] }
    : { authoredRefs: [], trackingRefs: [], ordinaryRefs: [] };
}
export function copyScopedGraphContexts(from, to) {
  const context = graphContexts.get(from);
  if (context) graphContexts.set(to, context);
  return to;
}

// Relation passes combine independently expanded graphs. Keep every resolution
// demand beside that union so later passes cannot reinterpret a shared ref.
export function mergeScopedGraphContexts(graphs, to) {
  const merged = { authoredRefs: new Set(), trackingRefs: new Set(), ordinaryRefs: new Set() };
  for (const graph of graphs) {
    const context = scopedGraphContexts(graph);
    for (const name of Object.keys(merged)) for (const ref of context[name]) merged[name].add(ref);
  }
  graphContexts.set(to, Object.fromEntries(Object.entries(merged).map(([name, refs]) => [name, [...refs]])));
  return to;
}

// An unapplied-row search audits alternative sources before knowing which rows
// relate. Keep its vertices separate by actual source; an unrelated candidate
// must not impose its resolution mode on another candidate's dependency. This
// is discovery only. Reached roots still require the strict graph below before
// their records can become selected evidence or enter a binding basis.
export function resolveScopedCandidateGraph({ roots = [], targetIndex, inputArtifacts = [], projectRoot, project = null } = {}) {
  const canonicalPath = createCanonicalRepositoryPathResolver(projectRoot);
  const refs = createScopedReferenceResolver({ targetIndex, inputArtifacts, projectRoot, shareMetadata: true });
  const sources = createScopedSourceResolver({ targetIndex, inputArtifacts, projectRoot });
  const selectedRoots = workSet(roots, (root) => {
    workObject(root, ['ref', 'mode'], [], 'candidate graph root');
    const ref = canonicalRef(root.ref), mode = root.mode;
    if (!['ordinary', 'authored', 'tracking'].includes(mode)) fail('invalid candidate graph mode');
    if (mode !== 'ordinary' && parseScopedTargetRef(ref)?.kind !== 'unknown') fail('authored candidate requires an Unknown');
    return { ref, mode };
  }, 'candidate graph roots');
  const queue = [], requests = new Map(), nodes = new Map(), pendingEdges = [];
  const files = new Map(), documents = new Map(), serialized = new WeakMap();
  const serial = (value) => {
    if (value === null || typeof value !== 'object') return scopeJson(value);
    if (!serialized.has(value)) serialized.set(value, scopeJson(value));
    return serialized.get(value);
  };
  function read(file, metadata, expectedBody, artifactId, inputId) {
    if (!documents.has(file)) {
      const canonical = canonicalPath(file, { required: true, type: 'file', label: 'scoped evidence' });
      const raw = readCurrentBytes(canonical.absolute, 'scoped evidence');
      const parsed = splitFrontmatter(decodeGitUtf8(raw, 'scoped evidence'));
      files.set(file, { file, sha256: hashBytes(raw) });
      documents.set(file, { parsed, metadata: parsed.hasFrontmatter && !parsed.parseError ? scopeJson(parsed.data) : null, view: null });
    }
    const document = documents.get(file), { parsed } = document;
    if (document.metadata === null || document.metadata !== serial(metadata) ||
        (expectedBody !== undefined && parsed.body !== expectedBody)) fail('evidence differs from its indexed snapshot');
    // Reuse only the syntax already selected by this resolver, after all
    // current-byte/frontmatter/body checks above. Oversized trees need not
    // survive in a global cache or be parsed a second time for this graph.
    document.view ??= scopedReferenceResolverView(refs, artifactId, parsed.body) ??
      scopedSourceResolverView(sources, inputId, parsed.body) ?? sharedReconciliationReferenceView(parsed.body);
    return { body: parsed.body, view: document.view };
  }
  function enqueue(ref, mode) {
    const identity = scopeJson([mode, ref]);
    if (!requests.has(identity)) {
      const request = { ref, mode, key: null };
      requests.set(identity, request); queue.push(request);
    }
    return requests.get(identity);
  }
  const rootRequests = selectedRoots.map(({ ref, mode }) => enqueue(ref, mode));
  for (let index = 0; index < queue.length; index += 1) {
    const request = queue[index], { ref, mode } = request;
    const input = parseInputEvidenceRef(ref);
    let record, document;
    if (input) {
      const evidence = sources.evidence(ref), { input: data, anchor } = evidence;
      document = read(data.file, data.metadata, undefined, undefined, data.input_id);
      if (files.get(data.file).sha256 !== data.input_sha256) fail('input changed after anchor resolution');
      record = { ref, kind: 'input-evidence', input_id: data.input_id, file: data.file,
        metadata: data.metadata, selection: anchor };
    } else {
      // Resolve each requested mode even if another mode already reached the
      // same source: Tracking must still validate its canonical open status.
      record = mode === 'tracking' ? refs.tracking(ref) : mode === 'authored' ? refs.authoredContract(ref) : refs.contract(ref);
      document = read(record.file, record.metadata, resolveArtifact(targetIndex, record.artifact_id).body, record.artifact_id);
    }
    const selected = selectedNodes(document.view, record.selection, document.body);
    const spans = selected.map((node) => {
      const start = node.position?.start.offset, end = node.position?.end.offset;
      if (!Number.isInteger(start) || !Number.isInteger(end) || start > end) fail('missing native source span');
      return [start, end];
    });
    // A section/body may contain many native nodes and many outgoing edges.
    // Keep its full source identity in a fixed-size digest rather than repeat
    // every selected range in every edge and turn a linear graph quadratic.
    const key = scopeJson([ref, record.file, hashBytes(scopeJson(spans))]);
    request.key = key;
    if (nodes.has(key)) {
      nodes.get(key).modes.add(mode);
      scopedProjectionProgress('candidate-graph');
      continue;
    }
    const projected = project ? project(record) : record;
    if (projected?.selection) copyScopedSelectionContext(record.selection, projected.selection);
    nodes.set(key, { key, ref, modes: new Set([mode]), record: projected });
    const found = dependencies(document.body, document.view, selected,
      Boolean(input) && record.selection.bullet_index != null, input ? {} : record.metadata);
    const ordinary = new Set([...found.ordinaryRefs, ...scopedGraphMetadataRefs(record.metadata)]);
    for (const dependency of ordinary) pendingEdges.push({ from: key, to: enqueue(dependency, 'ordinary') });
    for (const dependency of found.deferredTracking) pendingEdges.push({ from: key, to: enqueue(dependency, 'tracking') });
    scopedProjectionProgress('candidate-graph');
  }
  for (const entry of files.values()) {
    const file = canonicalRepositoryPath(projectRoot, entry.file, { required: true, type: 'file', label: 'scoped evidence' });
    if (hashBytes(readCurrentBytes(file.absolute, 'scoped evidence')) !== entry.sha256) fail('evidence changed during graph resolution');
    scopedProjectionProgress('audit-files');
  }
  const values = [...nodes.values()].map((node) => ({ ...node, modes: scopeSet([...node.modes]) }));
  const normalized = scopeSet(values);
  for (const node of normalized) {
    const original = nodes.get(node.key).record;
    if (original?.selection && node.record?.selection) copyScopedSelectionContext(original.selection, node.record.selection);
  }
  const edges = new Map();
  for (const edge of pendingEdges) {
    const value = { from: edge.from, to: edge.to.key };
    edges.set(scopeJson(value), value);
  }
  return { roots: scopeSet(rootRequests), nodes: normalized, edges: scopeSet([...edges.values()]), read_set: scopeSet([...files.values()]) };
}

// `project` maps each node as it is recorded (the unapplied-row search keeps only the projected
// node, not every row's copy of its document's metadata); edges and the snapshot check still read
// the full record.
export function resolveScopedContractGraph({ contracts, targetIndex, inputArtifacts = [], projectRoot, project = null,
  authoredRefs = [], trackingRefs = [], ordinaryRefs = [] } = {}) {
  const canonicalPath = createCanonicalRepositoryPathResolver(projectRoot);
  const refs = createScopedReferenceResolver({ targetIndex, inputArtifacts, projectRoot, shareMetadata: true });
  const sources = createScopedSourceResolver({ targetIndex, inputArtifacts, projectRoot });
  const roots = workSet(contracts, canonicalRef, 'graph roots', true);
  const queue = [...roots];
  const scheduled = new Set(roots);
  const nodes = new Map();
  const edges = [];
  const files = new Map();
  // Each document is read and viewed once per resolution, however many of its rows are
  // selected (#275); every record is still checked against those bytes, and the re-read
  // below catches a later change.
  const documents = new Map(), serialized = new WeakMap();
  const authored = new Set(workSet(authoredRefs, canonicalRef, 'authored graph references'));
  const tracking = new Set(workSet(trackingRefs, canonicalRef, 'Tracking graph references'));
  const ordinary = new Set([...roots.filter((ref) => !authored.has(ref) && !tracking.has(ref)),
    ...workSet(ordinaryRefs, canonicalRef, 'ordinary graph references')]);
  const resolved = new Map(), contextRecords = new Map();
  // Records of one document share its metadata object, so it is serialized once.
  const serial = (value) => {
    if (value === null || typeof value !== 'object') return scopeJson(value);
    if (!serialized.has(value)) serialized.set(value, scopeJson(value));
    return serialized.get(value);
  };
  function read(file, metadata, expectedBody, artifactId, inputId) {
    if (!documents.has(file)) {
      const canonical = canonicalPath(file, { required: true, type: 'file', label: 'scoped evidence' });
      const raw = readCurrentBytes(canonical.absolute, 'scoped evidence');
      const parsed = splitFrontmatter(decodeGitUtf8(raw, 'scoped evidence'));
      files.set(file, { file, sha256: hashBytes(raw) });
      documents.set(file, { parsed, metadata: parsed.hasFrontmatter && !parsed.parseError ? scopeJson(parsed.data) : null, view: null });
    }
    const document = documents.get(file), { parsed } = document;
    if (document.metadata === null || document.metadata !== serial(metadata) ||
        (expectedBody !== undefined && parsed.body !== expectedBody)) fail('evidence differs from its indexed snapshot');
    document.view ??= scopedReferenceResolverView(refs, artifactId, parsed.body) ??
      scopedSourceResolverView(sources, inputId, parsed.body) ?? sharedReconciliationReferenceView(parsed.body);
    return { body: parsed.body, view: document.view };
  }
  function sameSource(a, b) {
    if (a.file !== b.file || a.artifact_id !== b.artifact_id) return false;
    const doc = read(a.file, a.metadata, resolveArtifact(targetIndex, a.artifact_id).body, a.artifact_id);
    const spans = (record) => selectedNodes(doc.view, record.selection, doc.body)
      .map((node) => [node.position.start.offset, node.position.end.offset]);
    return scopeJson(spans(a)) === scopeJson(spans(b));
  }
  function contextual(ref) {
    const mode = tracking.has(ref) ? 'tracking' : 'authored';
    let cached = contextRecords.get(ref);
    if (!cached || cached.mode !== mode) {
      cached = { mode, record: mode === 'tracking' ? refs.tracking(ref) : refs.authoredContract(ref) };
      contextRecords.set(ref, cached);
    }
    // The same spelling cannot silently select two physical rows, including
    // equal-cell generated/authored rows and a raw root visited before Tracking.
    const other = resolved.get(ref) || (ordinary.has(ref) ? refs.contract(ref) : null);
    if (other && !sameSource(other, cached.record)) fail(`ambiguous raw/authored selection: ${ref}`);
    return cached.record;
  }
  function markOrdinary(ref) {
    ordinary.add(ref);
    if (authored.has(ref) || tracking.has(ref)) {
      const selected = contextual(ref), raw = refs.contract(ref);
      if (!sameSource(raw, selected)) fail(`ambiguous raw/authored selection: ${ref}`);
    }
  }
  // Iterative finite ref index: cycles retain their edges without recursive
  // expansion, and repeated dependencies never select an arbitrary first record.
  for (let index = 0; index < queue.length; index += 1) {
    const ref = queue[index];
    const input = parseInputEvidenceRef(ref);
    let record;
    let document;
    if (input) {
      const evidence = sources.evidence(ref);
      const { input: data, anchor } = evidence;
      document = read(data.file, data.metadata, undefined, undefined, data.input_id);
      if (files.get(data.file).sha256 !== data.input_sha256) fail('input changed after anchor resolution');
      record = { ref, kind: 'input-evidence', input_id: data.input_id, file: data.file,
        metadata: data.metadata, selection: anchor };
    } else {
      record = tracking.has(ref) || authored.has(ref) ? contextual(ref) : refs.contract(ref);
      document = read(record.file, record.metadata, resolveArtifact(targetIndex, record.artifact_id).body, record.artifact_id);
    }
    resolved.set(ref, record);
    const projected = project ? project(record) : record;
    if (projected?.selection) copyScopedSelectionContext(record.selection, projected.selection);
    nodes.set(ref, projected);
    const selected = selectedNodes(document.view, record.selection, document.body);
    const { refs: dependenciesForRef, deferredTracking, ordinaryRefs: contentRefs } = dependencies(document.body, document.view, selected,
      Boolean(input) && record.selection.bullet_index != null, input ? {} : record.metadata);
    for (const dependency of deferredTracking) {
      tracking.add(dependency);
      contextual(dependency);
    }
    const metadataRefs = scopedGraphMetadataRefs(record.metadata);
    for (const dependency of scopeSet([...new Set([...dependenciesForRef, ...metadataRefs])])) {
      if (contentRefs.includes(dependency) || metadataRefs.includes(dependency)) markOrdinary(dependency);
      edges.push({ from: ref, to: dependency });
      if (!scheduled.has(dependency)) { scheduled.add(dependency); queue.push(dependency); }
    }
    scopedProjectionProgress('contract-graph');
  }
  // Re-read consumed paths so a late mutation cannot yield a mixed read set.
  // Every file needs fresh directory entries, even within this final audit:
  // unchanged parent timestamps cannot prove that a later name is unchanged.
  for (const entry of files.values()) {
    const file = canonicalRepositoryPath(projectRoot, entry.file, { required: true, type: 'file', label: 'scoped evidence' });
    if (hashBytes(readCurrentBytes(file.absolute, 'scoped evidence')) !== entry.sha256) fail('evidence changed during graph resolution');
    scopedProjectionProgress('audit-files');
  }
  const values = [...nodes.values()];
  const graph = { roots: scopeSet(roots), nodes: copyScopedNodeContexts(values, scopeSet(values)), edges: scopeSet(edges),
    read_set: scopeSet([...files.values()]) };
  graphContexts.set(graph, { authoredRefs: [...authored], trackingRefs: [...tracking], ordinaryRefs: [...ordinary] });
  return graph;
}

// Share the exact native selection with inverse uncertainty matching. Leaf spans
// avoid treating an input parent bullet as ownership of nested bullets. This is
// source selection only: it neither scans prose for meaning nor grants a path.
export function scopedGraphSelectionSpans(body, view, selection, input = false) {
  return nativeSelectionSpans(selectedNodes(view, selection, body), input && selection.bullet_index != null);
}

function nativeSelectionSpans(nodes, omitNestedLists) {
  const spans = [];
  for (const selected of nodes) walk(selected, (node) => {
    if (node.children?.length) return;
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (!Number.isInteger(start) || !Number.isInteger(end) || start > end) fail('missing native source span');
    spans.push([start, end]);
  }, omitNestedLists);
  return spans;
}

// One relation evaluation can encounter the same native section through many
// candidate graphs. Share immutable spans only inside that evaluation; the
// public helper above still returns independent mutable arrays.
export function createScopedGraphSelectionSpanResolver() {
  // Graphs may own different arrays containing the same ordered native nodes.
  // A weak identity trie shares that physical selection without retaining its
  // wrapper array or merging equal text at different positions.
  const selections = { next: new WeakMap() }, immutable = new WeakMap();
  const absent = Symbol('non-data-field');
  const data = (value, key) => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return descriptor && Object.hasOwn(descriptor, 'value') ? descriptor.value : absent;
  };
  // A frozen array can still run a stateful own iterator. Eligibility and the
  // native walk must see the same indexed sequence; inspect descriptors without
  // invoking caller accessors. Recheck both inherited traversal methods on each
  // call: unchanged Array.prototype iteration can still yield different nodes
  // through a replaced/accessor/inherited next on its iterator prototype.
  const ordinaryArray = (value) => {
    if (!arrayIteratorPrototype || !Array.isArray(value) || types.isProxy(value) ||
        Object.getPrototypeOf(value) !== Array.prototype || Object.hasOwn(value, Symbol.iterator) ||
        data(Array.prototype, Symbol.iterator) !== arrayIterator) return false;
    const next = data(arrayIteratorPrototype, 'next');
    // Missing/inherited or accessor next is valid custom iteration, but cannot
    // certify a cache. Verify a native method once, possibly after restoration,
    // then keep the ordinary fast path to a descriptor identity comparison.
    if (arrayIteratorNext === null && nativeMethod(next, 'next')) arrayIteratorNext = next;
    return arrayIteratorNext !== null && next === arrayIteratorNext;
  };
  const plain = (value) => value !== null && typeof value === 'object' && !types.isProxy(value) &&
    Object.isFrozen(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
  const point = (value) => plain(value) && Number.isInteger(data(value, 'offset'));
  const frozen = (node) => {
    if (!node || typeof node !== 'object') return false;
    if (immutable.has(node)) return immutable.get(node);
    // Frozen accessors/proxies can still supply changing positions or children.
    // Check only the immutable data used by the walk, without invoking getters.
    if (!plain(node) || typeof data(node, 'type') !== 'string') return false;
    const position = data(node, 'position');
    if (!plain(position) || !point(data(position, 'start')) || !point(data(position, 'end'))) return false;
    const children = data(node, 'children');
    let result = children === absent ? !('children' in node) : children == null;
    if (ordinaryArray(children) && Object.isFrozen(children)) {
      result = true;
      for (let index = 0; index < children.length; index += 1) {
        if (!frozen(data(children, String(index)))) { result = false; break; }
      }
    }
    immutable.set(node, result);
    return result;
  };
  return (body, view, selection, input = false) => {
    // Resolve again even on a hit: a copied/replaced selection must retain its
    // actual source body, and callers can mutate a context's node array.
    const nodes = selectedNodes(view, selection, body), omitNestedLists = input && selection.bullet_index != null;
    if (!ordinaryArrayTraversal() || !ordinaryArray(nodes)) return nativeSelectionSpans(nodes, omitNestedLists);
    for (let index = 0; index < nodes.length; index += 1) {
      if (!frozen(data(nodes, String(index)))) return nativeSelectionSpans(nodes, omitNestedLists);
    }
    let sequence = selections;
    for (const node of nodes) {
      if (!sequence.next.has(node)) sequence.next.set(node, { next: new WeakMap() });
      sequence = sequence.next.get(node);
    }
    let cached = sequence.cached;
    if (!cached || cached.body !== body) {
      cached = { body, modes: new Map() };
      sequence.cached = cached;
    }
    return reuseStableSyntax(cached.modes, omitNestedLists, () =>
      Object.freeze(nativeSelectionSpans(nodes, omitNestedLists).map(Object.freeze)));
  };
}

// The API resolver has already checked the canonical v2 table, endpoint and raw
// row correspondence. Traverse just that row's native cells, retaining document
// definitions for reference-style links. Do not select the whole API section.
export function scopedGraphApiRowContext(body, candidate) {
  const view = sharedReconciliationReferenceView(body);
  return apiRowContext(body, candidate, view);
}

// One checked owner body may supply many API candidates in the same evaluation.
// Keep its canonical view/row index in that caller-owned batch even if the body
// exceeds the retained syntax budgets. No file validity or candidate result is
// cached, and a batch without candidates does not parse an unused document.
export function createScopedGraphApiRowContextResolver(body) {
  let view;
  return (candidate) => {
    const current = view || sharedReconciliationReferenceView(body);
    if (isSharedReconciliationReferenceView(body, current)) view = current;
    return apiRowContext(body, candidate, current);
  };
}

function apiRowContext(body, candidate, view) {
  const [row] = selectedNodes(view, { type: 'row', section: 'api-candidates',
    headers: candidate.headers, cells: candidate.cells }, body);
  const trackingIndexes = apiCandidateColumns(candidate.headers).find(({ name }) => name === 'Tracking').indexes;
  const trackingIndex = trackingIndexes[0];
  if (candidate.tracking && (trackingIndexes.length !== 1 ||
      parseApiCandidateTracking(candidate.cells[trackingIndex])?.kind !== 'unknown')) {
    fail('canonical API Unknown Tracking cell required');
  }
  // Only deferred Unknown Tracking permits the API-local unknown:ID shorthand.
  // It was resolved to an exact canonical row by createScopedApiResolver().unit().
  // All other cells use the ordinary strict typed-reference scanner unchanged.
  const cells = row.children.filter((_, index) => !candidate.tracking || index !== trackingIndex);
  const ordinaryRefs = dependencies(body, view, cells, false).refs;
  const trackingRefs = candidate.tracking ? [canonicalRef(candidate.tracking.ref)] : [];
  return { refs: scopeSet([...new Set([...ordinaryRefs, ...trackingRefs])]), ordinaryRefs, trackingRefs };
}
export function scopedGraphApiRowDependencies(body, candidate) {
  return scopedGraphApiRowContext(body, candidate).refs;
}
