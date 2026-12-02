// Public #369 guard-protocol probe; production modules are never instrumented.
// Usage: node scoped-guard-protocols.mjs KIT_ROOT [--check] [--result FRESH_FILE]
// Every case gets a fresh process, including the wrapper-before-import case.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [kitArgument, ...extra] = process.argv.slice(2);
let check = false, resultFile;
for (let index = 0; index < extra.length; index += 1) {
  if (extra[index] === '--check') check = true;
  else if (extra[index] === '--result' && extra[index + 1]) resultFile = path.resolve(extra[++index]);
  else throw new Error(`Unknown or incomplete argument: ${extra[index]}`);
}
if (!kitArgument) throw new Error('Usage: node scoped-guard-protocols.mjs KIT_ROOT [--check] [--result FRESH_FILE]');
if (resultFile) assert.equal(fs.existsSync(resultFile), false, 'use a fresh result path');
const kit = fs.realpathSync(kitArgument);
const moduleBase = pathToFileURL(path.join(kit, 'scripts/lib/')).href;

// Keep all application imports inside this function. Merely querying a module
// from the parent would miss the import-time flatMap capture being exercised.
async function childProbe(base, kind, warm) {
  const load = (name) => import(new URL(`${name}.mjs`, base));
  const events = [];
  if (kind === 'restored-before-first-parse' || kind === 'restored-accessor-before-first-parse') {
    const descriptor = Object.getOwnPropertyDescriptor(Array.prototype, 'flatMap');
    let parser, authored, getterCalls = 0, delegateCalls = 0;
    const delegate = function (...args) {
      delegateCalls += 1;
      return Reflect.apply(descriptor.value, this, args);
    };
    const accessor = kind === 'restored-accessor-before-first-parse';
    Object.defineProperty(Array.prototype, 'flatMap', accessor
      ? { configurable: true, get() { getterCalls += 1; return delegate; } }
      : { ...descriptor, value: delegate });
    events.push(accessor ? 'accessor installed' : 'wrapper installed');
    try {
      parser = await load('reconciliation-markdown-ast');
      authored = await load('scoped-work-authored');
      await load('syntax-traversal');
      events.push('modules imported');
    } finally {
      Object.defineProperty(Array.prototype, 'flatMap', descriptor);
      events.push('descriptor restored');
    }
    const body = '## Unknowns\n\n| ID | Question |\n| --- | --- |\n| U-ONE | Original question |\n';
    const raw = parser.parseReconciliationReferenceView(body);
    events.push('first parse');
    const view = authored.scopedAuthoredView(body, raw), home = view.byName.get('unknowns')[0];
    home.title = 'Caller title';
    home.tables[0].rows[0].Question = 'Caller question';
    events.push('public view edited');
    const bodyOnly = authored.scopedAuthoredView(body), explicit = authored.scopedAuthoredView(body, raw);
    const shared = parser.sharedReconciliationReferenceView(body);
    const repeated = parser.sharedReconciliationReferenceView(body);
    events.push('views relooked up');
    const contents = (value) => ({ title: value.byName.get('unknowns')[0].title,
      question: value.byName.get('unknowns')[0].tables[0].rows[0].Question });
    return { events, getterCalls, delegateCalls, immutableTree: parser.isImmutableReconciliationNode(raw.tree),
      sameTree: shared.tree === raw.tree, certifiedRaw: parser.isSharedReconciliationReferenceView(body, shared),
      reusedRaw: repeated === shared, bodyOnlySameView: bodyOnly === view, explicitSameView: explicit === view,
      bodyOnly: contents(bodyOnly), explicit: contents(explicit) };
  }

  const { parseReconciliationReferenceView } = await load('reconciliation-markdown-ast');
  const { scopedGraphSelectionRefs } = await load('scoped-work-graph');
  const body = `## Rules\n\n| ID | Rule |\n| --- | --- |\n| R-ONE | artifact:ONE#rules |\n<!-- ${kind} ${warm} -->\n`;
  const raw = parseReconciliationReferenceView(body);
  const sentinel = new Error('live Map getter failed');
  const read = () => {
    // A fresh selector prevents remembered-selection identity from hiding hooks.
    const selection = { type: 'row', section: 'rules', headers: ['ID', 'Rule'], cells: ['R-ONE', 'artifact:ONE#rules'] };
    try { return { refs: scopedGraphSelectionRefs(body,
      { artifact_id: 'GUARD-PROTOCOLS', artifact_type: 'domain-rules' }, selection, raw) }; }
    catch (error) { return { error: error.message, sameSentinel: error === sentinel }; }
  };
  const prewarm = warm ? read() : null;
  let first;
  if (kind === 'one-shot-flatMap') {
    const descriptor = Object.getOwnPropertyDescriptor(Array.prototype, 'flatMap');
    try {
      Object.defineProperty(Array.prototype, 'flatMap', { configurable: true, get() {
        events.push('getter');
        Object.defineProperty(Array.prototype, 'flatMap', descriptor);
        return function () { events.push('call'); return []; };
      } });
      first = read();
    } finally { Object.defineProperty(Array.prototype, 'flatMap', descriptor); }
  } else {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'Map'), NativeMap = descriptor.value;
    function ProducedMap(...args) {
      events.push('constructor');
      const value = new NativeMap(...args);
      Object.defineProperty(value, Symbol.iterator, { configurable: true, value() {
        events.push('iterator');
        return [][Symbol.iterator]();
      } });
      return value;
    }
    ProducedMap.prototype = NativeMap.prototype;
    try {
      Object.defineProperty(globalThis, 'Map', { configurable: true, get() {
        events.push('getter');
        if (kind === 'live-throwing-Map') throw sentinel;
        if (kind === 'live-native-Map') return NativeMap;
        Object.defineProperty(globalThis, 'Map', descriptor);
        return ProducedMap;
      } });
      first = read();
    } finally { Object.defineProperty(globalThis, 'Map', descriptor); }
  }
  const firstEvents = [...events];
  events.length = 0;
  const repeated = read();
  return { prewarm, first, firstEvents, repeated, repeatedEvents: events };
}

function run(kind, warm = false) {
  const code = `console.log(JSON.stringify(await (${childProbe.toString()})(${JSON.stringify(moduleBase)}, ${JSON.stringify(kind)}, ${warm})));`;
  const child = spawnSync(process.execPath, ['--input-type=module', '--eval', code],
    { encoding: 'utf8', timeout: 30_000, maxBuffer: 1024 * 1024 });
  assert.equal(child.error, undefined);
  assert.equal(child.status, 0, child.stderr || child.stdout);
  return JSON.parse(child.stdout);
}

const cases = { restoredBeforeFirstParse: run('restored-before-first-parse'),
  restoredAccessorBeforeFirstParse: run('restored-accessor-before-first-parse') };
for (const kind of ['one-shot-Map', 'live-native-Map', 'live-throwing-Map', 'one-shot-flatMap']) {
  cases[kind] = { cold: run(kind), warm: run(kind, true) };
}
const report = { node: process.version, cases,
  semanticSha256: createHash('sha256').update(JSON.stringify(cases)).digest('hex') };
if (resultFile) fs.writeFileSync(resultFile, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
console.log(JSON.stringify(report));

if (check) {
  const refs = { refs: ['artifact:ONE#rules'] };
  const missing = { error: 'SW-GRAPH: selected raw row is missing or ambiguous in its native AST', sameSentinel: false };
  const edited = { title: 'Caller title', question: 'Caller question' };
  for (const [kind, installed] of [['restoredBeforeFirstParse', 'wrapper installed'],
    ['restoredAccessorBeforeFirstParse', 'accessor installed']]) assert.deepEqual(cases[kind], {
      events: [installed, 'modules imported', 'descriptor restored', 'first parse', 'public view edited', 'views relooked up'],
      getterCalls: 0, delegateCalls: 0, immutableTree: true, sameTree: true, certifiedRaw: true, reusedRaw: true,
      bodyOnlySameView: true, explicitSameView: true, bodyOnly: edited, explicit: edited,
    });
  for (const [kind, entry] of Object.entries(cases)) {
    if (kind.startsWith('restored')) continue;
    assert.equal(entry.cold.prewarm, null);
    assert.deepEqual(entry.warm.prewarm, refs);
  }
  assert.deepEqual(cases['one-shot-Map'].cold, { prewarm: null, first: missing,
    firstEvents: ['getter', 'constructor', 'iterator'], repeated: missing, repeatedEvents: ['iterator'] });
  assert.deepEqual(cases['one-shot-Map'].warm, { prewarm: refs, first: refs,
    firstEvents: ['getter', 'constructor'], repeated: refs, repeatedEvents: [] });
  for (const [temperature, getters] of [['cold', 4], ['warm', 2]]) {
    const native = cases['live-native-Map'][temperature];
    assert.deepEqual(native.first, refs);
    assert.deepEqual(native.firstEvents, Array(getters).fill('getter'));
    assert.deepEqual(native.repeated, refs); assert.deepEqual(native.repeatedEvents, []);
    const throwing = cases['live-throwing-Map'][temperature];
    assert.deepEqual(throwing.first, { error: 'live Map getter failed', sameSentinel: true });
    assert.deepEqual(throwing.firstEvents, ['getter']);
    assert.deepEqual(throwing.repeated, refs); assert.deepEqual(throwing.repeatedEvents, []);
    const flatMap = cases['one-shot-flatMap'][temperature];
    assert.deepEqual(flatMap.first, missing); assert.deepEqual(flatMap.firstEvents, ['getter', 'call']);
    assert.deepEqual(flatMap.repeated, refs); assert.deepEqual(flatMap.repeatedEvents, []);
  }
}
