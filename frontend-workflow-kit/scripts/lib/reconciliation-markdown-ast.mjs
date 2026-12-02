// Reconciliation Contract v2가 소비하는 Markdown 구조를 CommonMark/GFM AST 한 번으로 해석한다.
// heading, table, reference definition, visible prose가 모두 같은 tree를 사용해야 container 순서에
// 따라 서로 다른 구조를 추론하는 fail-open/fail-closed가 생기지 않는다.
import { fromMarkdown } from 'mdast-util-from-markdown';
import { types } from 'node:util';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';
import { createSyntaxCache } from './syntax-cache.mjs';
import { ordinaryArrayTraversal } from './syntax-traversal.mjs';

const BLOCK_TEXT_TYPES = new Set([
  'root',
  'blockquote',
  'list',
  'listItem',
  'table',
  'tableRow',
]);

const NON_VISIBLE_TYPES = new Set([
  'code',
  'definition',
  'html',
  'inlineCode',
]);

// GFM 문법이 root table을 만들더라도 reconciliation canonical 표로 승격하려면
// 앞 문단과 명시적으로 분리돼야 한다. 이 block들은 빈 줄 없이도 그 경계를 만든다.
const EXPLICIT_TABLE_BOUNDARY_TYPES = new Set([
  'code',
  'heading',
  'html',
  'thematicBreak',
]);

// micromark 4.x는 CommonMark type-1의 tag-name 경계와 달리 `<pre/>`도 HTML flow로 연다.
// 같은 UTF-16 길이의 sentinel로 slash만 바꿔 AST position을 유지하면서 이 비표준 opener를 막는다.
const SELF_CLOSING_LITERAL_SENTINEL = '\uE000';

export function slugifySectionTitle(title) {
  return String(title || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

// Canonical Markdown table header helpers. They live with the AST parser so every
// consumer (reconciliation, mapping provenance, future structured sections) uses
// the same case/whitespace normalization and exact-order rule.
export function normalizedTableHeaders(table) {
  return (table?.headers || []).map((header) => String(header).toLowerCase().replace(/\s+/g, ''));
}

export function tableHeadersAreUnique(table) {
  const normalized = normalizedTableHeaders(table);
  return new Set(normalized).size === normalized.length;
}

export function describeHeaderMismatch(table, canonicalCols) {
  const actual = normalizedTableHeaders(table);
  const expected = canonicalCols.map((header) => String(header).toLowerCase().replace(/\s+/g, ''));
  if (actual.length === expected.length && actual.every((header, index) => header === expected[index])) {
    return null;
  }
  const problems = [];
  if (actual.length !== expected.length) problems.push(`컬럼 수 ${actual.length} ≠ ${expected.length}`);
  if (new Set(actual).size !== actual.length) problems.push('중복 header 존재');
  const missing = expected.filter((header) => !actual.includes(header));
  const extra = actual.filter((header) => !expected.includes(header));
  if (missing.length) problems.push(`누락: ${missing.join(', ')}`);
  if (extra.length) problems.push(`추가: ${extra.join(', ')}`);
  if (!problems.length) problems.push('canonical 순서 불일치');
  return problems.join(' / ');
}

// The tree is a pure function of the source text, and scoped work asks for the same bodies once
// per candidate row and applicability pass (#265). One read-only tree per text is shared within
// the process. Bound source characters, native nodes and entries independently:
// dense tables/lists can occupy far more heap than their short source suggests.
// Derived views share this tree's lifetime; an oversized tree is never retained
// by this cache. Live graph selections may still own the syntax they require.
const trees = createSyntaxCache();
const treeSizes = new WeakMap();
const parseStats = { parsed: 0, reused: 0 };
let activeSyntax = null;
let activeSyntaxReuse = null;
const { max_source_chars: maxRetainedSource, max_nodes: maxRetainedNodes } = trees.stats();

// A relation evaluation can repeatedly visit the same oversized dependency
// outside its current authored-document scope. Keep at most one such tree for
// that synchronous evaluation. A second oversized source replaces the first;
// ordinary documents continue using the existing bounded LRU. This is syntax
// reuse only: every consumer still owns its current-file/hash/audit checks.
export function withReconciliationSyntaxReuse(run) {
  const previous = activeSyntaxReuse, scope = { oversized: null };
  activeSyntaxReuse = scope;
  try {
    return run();
  } finally {
    scope.oversized = null;
    activeSyntaxReuse = previous;
  }
}

// Keep the one document currently being processed alive across nested parser
// consumers, even when it exceeds the retained-cache budgets. Only exact source
// text can reuse this internally parsed tree; callers cannot supply a tree or a
// file-validity result. Synchronous scopes restore their predecessor on every
// exit, so neither later calls nor asynchronous continuations inherit a pin.
export function withReconciliationSyntax(text, run) {
  const source = String(text || ''), tree = sharedTree(source);
  const previous = activeSyntax;
  activeSyntax = isImmutableReconciliationNode(tree) ? { source, tree, previous } : previous;
  try {
    return run();
  } finally {
    activeSyntax = previous;
  }
}

// Native trees are immutable, so count once per exact tree, including a tree
// supplied by another parser generation. This weak sidecar owns no tree.
export function reconciliationTreeNodeCount(tree) {
  if (treeSizes.has(tree)) return treeSizes.get(tree);
  const cacheable = isImmutableReconciliationNode(tree) && ordinaryArrayTraversal();
  let count = 0;
  const visit = (node) => {
    count += 1;
    for (const child of node.children || []) visit(child);
  };
  visit(tree);
  if (cacheable && ordinaryArrayTraversal()) treeSizes.set(tree, count);
  return count;
}

export function reconciliationSyntaxCacheStats() {
  return trees.stats();
}

// Only the parser's own deep-freeze pass certifies a native node. A caller's
// frozen wrapper may still contain mutable descendants or accessors.
const immutableNativeNodes = new WeakSet();
export function isImmutableReconciliationNode(value) {
  return immutableNativeNodes.has(value);
}

function freezeTree(value, nativeNodes = null) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) freezeTree(child, nativeNodes);
    if (nativeNodes && typeof value.type === 'string') nativeNodes.push(value);
  }
  return value;
}

function parseTree(text) {
  const parserSource = String(text || '').replace(
    /<(pre|script|style|textarea)\/>/gi,
    (_, tagName) => `<${tagName}${SELF_CLOSING_LITERAL_SENTINEL}>`,
  );
  return fromMarkdown(parserSource, {
    extensions: [gfm()],
    mdastExtensions: [gfmFromMarkdown()],
  });
}

// A live document scope also survives global-cache eviction or oversized bypass.
function sharedTree(text) {
  const source = String(text || '');
  for (let active = activeSyntax; active; active = active.previous) {
    if (active.source === source) {
      parseStats.reused += 1;
      return active.tree;
    }
  }
  if (activeSyntaxReuse?.oversized?.source === source) {
    parseStats.reused += 1;
    return activeSyntaxReuse.oversized.tree;
  }
  const cached = trees.get(source);
  if (cached) {
    parseStats.reused += 1;
    return cached;
  }
  const cacheable = ordinaryArrayTraversal(), nativeNodes = [];
  const tree = freezeTree(parseTree(source), nativeNodes);
  parseStats.parsed += 1;
  // A custom species/iterator may alter parsing itself. Its frozen result is
  // valid only for this call, not proof of native syntax for any later cache.
  if (cacheable && ordinaryArrayTraversal()) {
    for (const node of nativeNodes) immutableNativeNodes.add(node);
    const nodes = reconciliationTreeNodeCount(tree);
    trees.set(source, tree, { nodes });
    if (activeSyntaxReuse && (source.length > maxRetainedSource || nodes > maxRetainedNodes)) {
      activeSyntaxReuse.oversized = { source, tree };
    }
  }
  return tree;
}

// Process-wide Markdown parse counts: read-only diagnostics (#265).
export function reconciliationParseStats() {
  return { ...parseStats };
}

function restoreParserSentinels(value) {
  return String(value || '').replaceAll(SELF_CLOSING_LITERAL_SENTINEL, '/');
}

function walk(node, visitor, parent = null) {
  visitor(node, parent);
  for (const child of node.children || []) walk(child, visitor, node);
}

function sourceRange(node) {
  const start = node?.position?.start?.offset;
  const end = node?.position?.end?.offset;
  return Number.isInteger(start) && Number.isInteger(end) ? { start, end } : null;
}

function removeRangesPreservingLines(source, ranges) {
  if (!ranges.length) return source;
  const ordered = ranges
    .filter((range) => range.start < range.end)
    .sort((a, b) => a.start - b.start || b.end - a.end);
  let cursor = 0;
  let output = '';
  for (const range of ordered) {
    if (range.end <= cursor) continue;
    const start = Math.max(cursor, range.start);
    output += source.slice(cursor, start);
    output += source.slice(start, range.end).replace(/[^\r\n]/g, '');
    cursor = range.end;
  }
  return output + source.slice(cursor);
}

// The source offset of each character removeRangesPreservingLines keeps, in output order.
function keptSourceOffsets(source, ranges) {
  const ordered = ranges
    .filter((range) => range.start < range.end)
    .sort((a, b) => a.start - b.start || b.end - a.end);
  const kept = [];
  const keep = (from, to, lineEndsOnly) => {
    for (let i = from; i < to; i += 1) if (!lineEndsOnly || source[i] === '\r' || source[i] === '\n') kept.push(i);
  };
  let cursor = 0;
  for (const range of ordered) {
    if (range.end <= cursor) continue;
    const start = Math.max(cursor, range.start);
    keep(cursor, start, false);
    keep(start, range.end, true);
    cursor = range.end;
  }
  keep(cursor, source.length, false);
  return kept;
}

function isNonContentHtml(node, parent) {
  if (node.type !== 'html') return false;
  // HTML comment는 block/inline 위치와 무관하게 렌더링되지 않는다.
  if (/^\s*<!--/.test(node.value || '')) return true;
  // paragraph/heading/table cell의 raw HTML tag는 inline markup이다. 태그 자체는 prose에서
  // 제외하되 stripNonContent 호환 결과에서는 주변 visible source를 보존한다.
  return !['paragraph', 'heading', 'tableCell'].includes(parent?.type);
}

function nonContentRanges(tree) {
  const ranges = [];
  walk(tree, (node, parent) => {
    if (node.type !== 'code' && !isNonContentHtml(node, parent)) return;
    const range = sourceRange(node);
    if (range) ranges.push(range);
  });
  return ranges;
}

function inlineCodeRanges(tree) {
  const ranges = [];
  walk(tree, (node) => {
    if (node.type !== 'inlineCode') return;
    const range = sourceRange(node);
    if (range) ranges.push(range);
  });
  return ranges;
}

const CASE_FOLD_SINGLE_OVERRIDES = new Map([
  ['µ', 'μ'],
  ['ſ', 's'],
  ['ͅ', 'ι'],
  ['ς', 'σ'],
  ['ϐ', 'β'],
  ['ϑ', 'θ'],
  ['ϕ', 'φ'],
  ['ϖ', 'π'],
  ['ϰ', 'κ'],
  ['ϱ', 'ρ'],
  ['ϵ', 'ε'],
  ['ᲀ', 'в'],
  ['ᲁ', 'д'],
  ['ᲂ', 'о'],
  ['ᲃ', 'с'],
  ['ᲄ', 'т'],
  ['ᲅ', 'т'],
  ['ᲆ', 'ъ'],
  ['ᲇ', 'ѣ'],
  ['ᲈ', 'ꙋ'],
  ['ẛ', 'ṡ'],
  ['ι', 'ι'],
]);

function unicodeCaseFold(value) {
  let output = '';
  for (const character of String(value || '').toLowerCase()) {
    const code = character.codePointAt(0);
    if (code >= 0xab70 && code <= 0xabbf) {
      output += String.fromCodePoint(code - 0x97d0);
      continue;
    }
    if (code >= 0x13f8 && code <= 0x13fd) {
      output += String.fromCodePoint(code - 0x8);
      continue;
    }
    const override = CASE_FOLD_SINGLE_OVERRIDES.get(character);
    if (override !== undefined) {
      output += override;
      continue;
    }
    const upper = character.toUpperCase();
    output += [...upper].length > 1 ? upper.toLowerCase() : character;
  }
  return output;
}

function normalizeReferenceLabel(label) {
  return unicodeCaseFold(label).trim().replace(/[\t\r\n ]+/g, ' ');
}

function definitionLabels(tree) {
  const labels = new Set();
  walk(tree, (node) => {
    if (node.type === 'definition') labels.add(normalizeReferenceLabel(node.label ?? node.identifier));
  });
  return labels;
}

function isUrlOnlyAutolink(node, context) {
  if (node.type !== 'link') return false;
  const range = sourceRange(node);
  if (!range) return false;

  const sourceForm = context.source.slice(range.start, range.end);
  if (sourceForm.startsWith('<') && sourceForm.endsWith('>')) return true;

  // GFM literal autolink는 link와 단일 text child의 source range가 같다. 명시적
  // `[visible text](destination)` link는 range가 다르므로 visible text를 보존한다.
  const [onlyChild] = node.children || [];
  const childRange = node.children?.length === 1 ? sourceRange(onlyChild) : null;
  return (
    onlyChild?.type === 'text' &&
    childRange?.start === range.start &&
    childRange?.end === range.end
  );
}

function visibleText(node, context, options = {}) {
  const { omitNestedLists = false, root = true } = options;
  if (omitNestedLists && !root && (node.type === 'list' || node.type === 'listItem')) return '';
  if (
    (node.type === 'linkReference' || node.type === 'imageReference') &&
    !context.definitions.has(normalizeReferenceLabel(node.label ?? node.identifier))
  ) {
    const range = sourceRange(node);
    return range ? context.source.slice(range.start, range.end) : '';
  }
  // URL-only autolink 안의 INV-/VER-는 링크 목적지와 마찬가지로 reconciliation
  // 근거가 아니다. 제거 지점에는 공백을 남겨 양옆 text가 새 INV-/VER- ID로 합성되지 않게 한다.
  if (isUrlOnlyAutolink(node, context)) return ' ';
  // inline code도 hard-reference 근거에서 제외하지만, 양옆 prose의 token boundary는 보존한다.
  if (node.type === 'inlineCode') return ' ';
  // raw inline HTML은 markup/attribute 자체가 근거가 아니며, <br> 같은 렌더링 경계를
  // 빈 문자열로 지우면 양옆 text가 새 ID로 합성된다. 모든 omitted HTML 경계를 보존한다.
  if (node.type === 'html') return ' ';
  if (NON_VISIBLE_TYPES.has(node.type)) return '';
  if (node.type === 'text') return restoreParserSentinels(node.value);
  if (node.type === 'break') return '\n';
  if (node.type === 'image' || node.type === 'imageReference') {
    // 빈 alt image도 inline 위치를 차지한다. 완전히 지우면 양옆 text가 새 ID로 합성된다.
    return restoreParserSentinels(node.alt) || ' ';
  }
  if (!node.children?.length) {
    // destination/definition은 근거가 아니지만 빈 link 자체의 token boundary는 보존한다.
    if (node.type === 'link' || node.type === 'linkReference') return ' ';
    return '';
  }
  const separator = BLOCK_TEXT_TYPES.has(node.type) ? '\n' : '';
  return node.children
    .map((child) => visibleText(child, context, { omitNestedLists, root: false }))
    .filter(Boolean)
    .join(separator);
}

function cellText(node) {
  if (node.type === 'text') return restoreParserSentinels(node.value);
  if (node.type === 'inlineCode') return `\`${restoreParserSentinels(node.value)}\``;
  if (node.type === 'break') return '\n';
  if (node.type === 'image' || node.type === 'imageReference') return node.alt || '';
  if (node.type === 'html') return restoreParserSentinels(node.value);
  return (node.children || []).map(cellText).join('');
}

function lineEndOffset(source, offset) {
  const lineEnding = /\r\n?|\n/.exec(source.slice(offset));
  return lineEnding
    ? offset + lineEnding.index + lineEnding[0].length
    : source.length;
}

function tableStartsWithColumnZeroPipe(source, node) {
  const start = node?.position?.start?.offset;
  const end = node?.position?.end?.offset;
  if (
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    node?.position?.start?.column !== 1
  ) {
    return false;
  }
  return source
    .slice(start, end)
    .split(/\r\n?|\n/)
    .every((line) => line.startsWith('|'));
}

function tableFromNode(source, node) {
  const [headerRow, ...dataRows] = node.children || [];
  if (!headerRow) return null;
  const headers = (headerRow.children || []).map((cell) => cellText(cell).trim());
  const rows = dataRows.map((rowNode) => {
    const cells = (rowNode.children || []).map((cell) => cellText(cell).trim());
    const row = {};
    headers.forEach((header, index) => {
      row[header] = cells[index] ?? '';
    });
    return row;
  });
  const range = sourceRange(node);
  return {
    headers,
    rows,
    rowCount: rows.length,
    sourceText: range ? source.slice(range.start, range.end) : '',
  };
}

function sourceGapHasBlankLine(source, previousNode, node) {
  const previousRange = sourceRange(previousNode);
  const range = sourceRange(node);
  if (!previousRange || !range) return false;
  const normalizedGap = source
    .slice(previousRange.end, range.start)
    .replace(/\r\n|\r|\n/g, '\n');
  return /\n[\t ]*\n/.test(normalizedGap);
}

function isEmptyContainerNode(node) {
  if (!['blockquote', 'list', 'listItem'].includes(node?.type)) return false;
  const children = node.children || [];
  return children.length === 0 || children.every((child) => isEmptyContainerNode(child));
}

function tableHasExplicitBlockBoundary(source, node, previousNode) {
  if (!previousNode) return true;
  if (EXPLICIT_TABLE_BOUNDARY_TYPES.has(previousNode.type)) return true;
  if (isEmptyContainerNode(previousNode)) return true;
  return sourceGapHasBlankLine(source, previousNode, node);
}

function rootTable(source, node, previousNode) {
  if (node.type !== 'table' || !tableStartsWithColumnZeroPipe(source, node)) return null;
  if (!tableHasExplicitBlockBoundary(source, node, previousNode)) return null;
  return tableFromNode(source, node);
}

function headingText(node) {
  return (node.children || []).map(cellText).join('').trim();
}

function normalizeVisibleBulletText(value) {
  return String(value || '')
    .replace(/[\t ]+/g, ' ')
    .replace(/\s*\n\s*/g, ' ')
    .trim();
}

// Scope content is original source, not the lossy visible-prose relation view.
// Exclude the outer list marker and trailing nested lists by selecting the item's
// own block span. Remove nested list subtrees within that span, without trimming
// or rendering the remaining inline code, markup, whitespace or paragraph order.
function bulletSourceText(source, item) {
  const own = (item.children || []).filter((node) => node.type !== 'list');
  const first = sourceRange(own[0]);
  const last = sourceRange(own.at(-1));
  if (!first || !last) return '';
  const omitted = [];
  walk(item, (node) => {
    if (node.type === 'list') {
      const range = sourceRange(node);
      if (range) omitted.push(range);
    }
  });
  omitted.sort((a, b) => a.start - b.start || b.end - a.end);
  let cursor = first.start;
  let text = '';
  for (const range of omitted) {
    if (range.end <= cursor || range.start >= last.end) continue;
    text += source.slice(cursor, Math.max(cursor, range.start));
    cursor = Math.min(last.end, range.end);
  }
  return text + source.slice(cursor, last.end);
}

// A raw section and its node array keep only their original H2 (null for preamble),
// not its tree or source body. Empty literal/formatted homes can otherwise be
// indistinguishable after callers remove or reorder the mutable section list.
const referenceSectionHeadings = new WeakMap();
export function reconciliationReferenceSectionHeading(sectionOrNodes) {
  return referenceSectionHeadings.get(sectionOrNodes);
}

function sectionOccurrences(source, tree, suppliedContext = null, { includeNodes = false, evidenceOnly = false } = {}) {
  const context = suppliedContext || { source, definitions: definitionLabels(tree) };
  const occurrences = [];
  let current = {
    title: '',
    slug: '',
    contentStart: 0,
    contentEnd: source.length,
    nodes: [],
    heading: null,
  };

  const flush = (endOffset) => {
    current.contentEnd = endOffset;
    const bulletTexts = [];
    const bulletNodes = [];
    for (const { node } of current.nodes) {
      walk(node, (child) => {
        if (child.type !== 'listItem') return;
        if (includeNodes) bulletNodes.push(child);
        bulletTexts.push(
          normalizeVisibleBulletText(
            visibleText(child, context, { omitNestedLists: true, root: true }),
          ),
        );
      });
    }
    if (evidenceOnly) {
      occurrences.push({ slug: current.slug, bulletTexts });
      return;
    }
    // The projection and structural view must share the very same canonical
    // table candidates (column-zero pipes AND explicit block boundaries).
    const tables = current.nodes
      .map(({ node, previousNode }) => ({ node, table: rootTable(source, node, previousNode) }))
      .filter(({ table }) => table !== null);
    const nodes = includeNodes ? current.nodes.map(({ node }) => node) : null;
    if (includeNodes) referenceSectionHeadings.set(nodes, current.heading);
    const section = {
      title: current.title,
      slug: current.slug,
      text: source.slice(current.contentStart, current.contentEnd),
      bulletCount: bulletTexts.length,
      bulletTexts,
      ...(includeNodes ? {
        nodes,
        bulletNodes,
        bulletSources: bulletNodes.map((node) => bulletSourceText(source, node)),
        tableNodes: tables.map(({ node }) => node),
      } : {}),
      tables: tables.map(({ table }) => table),
    };
    if (includeNodes) referenceSectionHeadings.set(section, current.heading);
    occurrences.push(section);
  };

  const rootChildren = tree.children || [];
  for (let index = 0; index < rootChildren.length; index += 1) {
    const node = rootChildren[index];
    if (node.type === 'heading' && node.depth === 2) {
      const headingStart = node.position?.start?.offset ?? source.length;
      flush(headingStart);
      const title = headingText(node);
      current = {
        title,
        slug: slugifySectionTitle(title),
        contentStart: lineEndOffset(source, node.position?.end?.offset ?? headingStart),
        contentEnd: source.length,
        nodes: [],
        heading: node,
      };
      continue;
    }
    current.nodes.push({ node, previousNode: rootChildren[index - 1] || null });
  }
  flush(source.length);
  return occurrences;
}

// Full reconciliation projection, backed by the shared document parse.
export function parseReconciliationMarkdown(text) {
  const source = String(text || '');
  const tree = sharedTree(source);
  const context = { source, definitions: definitionLabels(tree) };
  return {
    contentBody: removeRangesPreservingLines(source, nonContentRanges(tree)),
    proseBody: visibleText(tree, context),
    occurrences: sectionOccurrences(source, tree, context),
  };
}

// Input evidence consumes only section slugs and visible bullet text. Share the
// full view's section boundaries and reference context without rendering unused
// document prose, raw section content, tables, or native bullet source spans.
export function parseReconciliationEvidence(text) {
  const source = String(text || '');
  return sectionOccurrences(source, sharedTree(source), null, { evidenceOnly: true });
}

// Compatibility helpers used by focused parser tests. Production indexing does not chain these helpers.
export function stripNonContent(text) {
  const source = String(text || '');
  const tree = sharedTree(source);
  return removeRangesPreservingLines(source, nonContentRanges(tree));
}

export function stripFencedCodeBlocks(text) {
  return stripNonContent(text);
}

// Code blocks (fenced or indented) only. HTML blocks and comments stay, so a caller
// that reads them as an existing parser does (e.g. API Candidates tables) still can.
export function stripCodeBlocks(text) {
  const source = String(text || '');
  const ranges = [];
  walk(sharedTree(source), (node) => {
    if (node.type !== 'code') return;
    const range = sourceRange(node);
    if (range) ranges.push(range);
  });
  return removeRangesPreservingLines(source, ranges);
}

export function stripInlineCodeSpans(text) {
  const source = String(text || '');
  return removeRangesPreservingLines(source, inlineCodeRanges(sharedTree(source)));
}

export function toProseBody(text) {
  const source = String(text || '');
  const tree = sharedTree(source);
  return visibleText(tree, { source, definitions: definitionLabels(tree) });
}

export function parseStrictTables(text) {
  return locateStrictTables(text).map(({ table }) => table);
}

// Keep the same full-document AST, root boundaries and header rendering while
// avoiding row projections for tables the caller would discard by signature.
export function parseStrictTablesWithHeaders(text, canonicalCols) {
  const source = String(text || '');
  const rootChildren = sharedTree(source).children || [];
  return rootChildren.flatMap((node, index) => {
    if (node.type !== 'table') return [];
    const headerRow = node.children?.[0];
    if (!headerRow) return [];
    const headers = (headerRow.children || []).map((cell) => cellText(cell).trim());
    if (describeHeaderMismatch({ headers }, canonicalCols) !== null) return [];
    const table = rootTable(source, node, rootChildren[index - 1] || null);
    return table ? [table] : [];
  });
}

// Items historically runs stripNonContent -> splitSectionOccurrences -> parseStrictTables
// on the selected section. Keep that content view, but share its tree between the
// heading scan and table extraction instead of parsing the section a second time (#300).
// Only the requested section's tables are materialized; other sections need no
// table/bullet projections. The shared tree stays private; returned tables are fresh.
export function parseContentSectionTables(text, sectionSlug) {
  const source = String(text || '');
  const original = sharedTree(source);
  const content = removeRangesPreservingLines(source, nonContentRanges(original));
  // Removing code/HTML can change block membership or inline syntax, including
  // headings, table delimiters and CR+LF pairs. Only a no-op strip reuses the tree.
  const tree = content === source ? original : sharedTree(content);
  const children = tree.children || [];
  let sectionCount = 0;
  let selected = null;
  for (let index = 0; index < children.length; index += 1) {
    const node = children[index];
    if (node.type !== 'heading' || node.depth !== 2) continue;
    const headingStart = node.position?.start?.offset ?? content.length;
    if (selected?.endIndex === null) {
      selected.endIndex = index;
      selected.end = headingStart;
    }
    if (slugifySectionTitle(headingText(node)) !== sectionSlug) continue;
    sectionCount += 1;
    if (sectionCount === 1) {
      selected = {
        startIndex: index + 1,
        endIndex: null,
        start: lineEndOffset(content, node.position?.end?.offset ?? headingStart),
        end: content.length,
      };
    }
  }
  if (sectionCount !== 1) return { sectionCount, tables: [] };

  const nodes = children.slice(selected.startIndex, selected.endIndex ?? children.length);
  // Ordinary image labels flatten nested references into alt text, so the
  // reference nodes can already be gone. Footnotes also depend on definitions
  // and cellText omits their leaf nodes. Both need the original section scope.
  const needsSectionParse = (node) => node.type === 'linkReference' || node.type === 'imageReference'
    || node.type === 'image' || node.type === 'footnoteReference'
    || (node.children || []).some(needsSectionParse);
  if (nodes.some((node) => node.type === 'table' && needsSectionParse(node))) {
    // The old section-only parse cannot resolve definitions outside this H2.
    // Reparse reference-sensitive tables in that same scope so an external
    // definition never turns an invalid header/Target into an accepted value.
    return { sectionCount, tables: parseStrictTables(content.slice(selected.start, selected.end)) };
  }
  const tables = nodes.flatMap((node, index) => {
    // The first node follows an H2 in the document and has no predecessor in
    // the section. Both are explicit table boundaries; later predecessors stay.
    const table = rootTable(content, node, nodes[index - 1] || null);
    return table ? [table] : [];
  });
  return { sectionCount, tables };
}

// The strict tables of stripNonContent(text), which validateReconciliationV2 reads, with the offsets each one spans
// in text itself. Removing a comment can join a CR and an LF into one line ending, so line numbers of the two do
// not always match; the offsets follow each kept character back instead.
// includeSourceLines adds raw-parser row text, contributing source lines and removed-comment positions.
// sourceLineEndings preserves source separators when the raw parser joins rows through a literal comment.
export function locateContentTables(text, { includeSourceLines = false } = {}) {
  const source = String(text || '');
  const tree = sharedTree(source);
  const ranges = nonContentRanges(tree);
  const kept = keptSourceOffsets(source, ranges);
  const content = removeRangesPreservingLines(source, ranges);
  const located = locateStrictTables(content);
  if (!includeSourceLines) return located
    .map(({ table, start, end }) => ({ table, start: kept[start], end: kept[end - 1] + 1 }));

  // Source rows must follow the validator's LF/CRLF raw-cell parser, including a
  // kept bare CR between pipe fragments. Only their contributing physical source
  // lines supply evidence: CR + removed code/HTML + LF may now be one CRLF.
  const endings = [...source.matchAll(/\r\n?|\n/g)];
  const starts = [0, ...endings.map((ending) => ending.index + ending[0].length)];
  const ends = [...endings.map((ending) => ending.index), source.length];
  const lowerBound = (values, value) => {
    let low = 0, high = values.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (values[middle] < value) low = middle + 1;
      else high = middle;
    }
    return low;
  };
  const comments = [];
  walk(tree, (node, parent) => {
    if (isNonContentHtml(node, parent) && /^\s*<!--/.test(node.value || '')) {
      const range = sourceRange(node);
      if (range) comments.push(range);
    }
  });
  const sourceSlice = (start, end, removed) => removeRangesPreservingLines(source.slice(start, end), removed
    .filter((range) => range.start < end && range.end > start)
    .map((range) => ({ start: Math.max(0, range.start - start), end: Math.min(end, range.end) - start })));
  return located.map(({ table, start, end }) => {
    let offset = start;
    const sourceSpans = [];
    const sourceLines = table.sourceText.split(/\r?\n/).map((text) => {
      const lineStart = offset;
      offset += text.length + (content.slice(offset + text.length, offset + text.length + 2) === '\r\n' ? 2 : 1);
      const first = kept[lineStart], last = kept[lineStart + text.length - 1];
      const physicalStart = starts[lowerBound(starts, first + 1) - 1];
      const physicalEnd = ends[lowerBound(starts, last + 1) - 1];
      // A row owns comments that start on its contributing physical lines.
      // Keep their complete ranges, including CR/LF after the last visible
      // character, and any adjacent comments separated only by horizontal
      // whitespace. An external newline or visible text ends that ownership.
      // A prior row's comment may end on this row's first physical line.
      const sourceStart = Math.max(physicalStart, sourceSpans.at(-1)?.end ?? 0);
      const ownedComments = [];
      for (const range of comments) {
        const previous = ownedComments.at(-1);
        if ((range.start >= sourceStart && range.start < physicalEnd)
          || (previous && range.start >= previous.end && /^[\t ]*$/.test(source.slice(previous.end, range.start)))) {
          ownedComments.push(range);
        }
      }
      const sourceEnd = ownedComments.reduce((end, range) => Math.max(end, range.end), physicalEnd);
      sourceSpans.push({ start: sourceStart, end: sourceEnd });
      const commentOffsets = ownedComments
        .map((range) => Math.max(0, Math.min(text.length, lowerBound(kept, range.start) - lineStart)));
      // A comment starting outside this row can overlap its physical line too;
      // only owned comments are restored, never a clipped tail or code/HTML.
      const ownedKeys = new Set(ownedComments.map(({ start, end }) => `${start}:${end}`));
      const sourceText = sourceSlice(sourceStart, sourceEnd,
        ranges.filter(({ start, end }) => !ownedKeys.has(`${start}:${end}`)));
      return { text, sourceText, commentOffsets };
    });
    // A literal comment inside inline code can span these lines and the legacy
    // raw parser removes it, joining rows. Preserve their original line endings
    // for that row's evidence without restoring non-content between the lines.
    const sourceLineEndings = sourceSpans.map((span, index) => index + 1 < sourceSpans.length
      ? sourceSlice(span.end, sourceSpans[index + 1].start, ranges) : '');
    return { table, start: kept[start], end: kept[end - 1] + 1, sourceLines, sourceLineEndings };
  });
}

// The same tables with the source offsets each one spans, for callers that read a table's own lines.
export function locateStrictTables(text) {
  const source = String(text || '');
  const tree = sharedTree(source);
  const rootChildren = tree.children || [];
  return rootChildren.flatMap((node, index) => {
    const table = rootTable(source, node, rootChildren[index - 1] || null);
    return table ? [{ table, ...sourceRange(node) }] : [];
  });
}

export function splitSectionOccurrences(text) {
  const source = String(text || '');
  const tree = sharedTree(source);
  const context = { source, definitions: definitionLabels(tree) };
  return sectionOccurrences(source, tree, context).map(({ title, slug, text: sectionText }) => ({
    title,
    slug,
    text: sectionText,
  }));
}

// Opt-in structural view for typed dependency traversal. Legacy projections above
// keep their exact shapes. Native nodes retain source offsets and link definitions;
// callers must not reparse rendered text into invented reference identities.
export function parseReconciliationReferenceView(text) {
  const source = String(text || '');
  const tree = sharedTree(source);
  return { tree, sections: sectionOccurrences(source, tree, null, { includeNodes: true }) };
}

// Opt-in raw syntax only. Independent scoped resolvers can reuse these immutable
// sections/tables while still reading and checking their own current evidence.
// Key by the exact native tree so reparsing starts a new generation. Weak keys
// add no source-text cache or lifetime beyond existing owners of that tree;
// the public parser above keeps its fresh, mutable derived containers.
const referenceViews = new WeakMap();
const referenceSources = new WeakMap();
export function sharedReconciliationReferenceView(text) {
  const source = String(text || '');
  const tree = sharedTree(source);
  if (referenceViews.has(tree)) return referenceViews.get(tree);
  const cacheable = isImmutableReconciliationNode(tree) && ordinaryArrayTraversal();
  const view = freezeTree({ tree, sections: sectionOccurrences(source, tree, null, { includeNodes: true }) });
  if (cacheable && ordinaryArrayTraversal()) {
    referenceViews.set(tree, view);
    referenceSources.set(view.sections, { source, tree });
  }
  return view;
}

// Recognize only internally produced immutable raw sections, including the
// plain wrappers used by scoped resolvers. A caller's frozen/custom view is not
// provenance, and the mutable public parser remains outside this registry.
export function isSharedReconciliationReferenceView(text, view) {
  if (!view || typeof view !== 'object' || types.isProxy(view)) return false;
  const tree = Object.getOwnPropertyDescriptor(view, 'tree'), sections = Object.getOwnPropertyDescriptor(view, 'sections');
  if (!tree || !sections || !Object.hasOwn(tree, 'value') || !Object.hasOwn(sections, 'value')) return false;
  const source = referenceSources.get(sections.value);
  return source?.source === String(text || '') && source.tree === tree.value;
}
export { normalizeReferenceLabel as reconciliationReferenceLabel, headingText as reconciliationHeadingText };
