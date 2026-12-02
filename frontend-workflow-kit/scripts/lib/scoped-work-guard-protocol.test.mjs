import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const moduleBase = new URL('./', import.meta.url).href;
const refs = { refs: ['artifact:ONE#rules'] };
const missing = { error: 'SW-GRAPH: selected raw row is missing or ambiguous in its native AST', sameSentinel: false };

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


// Use child processes so neither another test nor a static import can initialize
// syntax traversal before the caller installs the temporary import-time hook.
for (const [kind, installed] of [
  ['restored-before-first-parse', 'wrapper installed'],
  ['restored-accessor-before-first-parse', 'accessor installed'],
]) test(`#369 a flatMap ${installed} before imports can restore native traversal before the first parse`, () => {
  const edited = { title: 'Caller title', question: 'Caller question' };
  assert.deepEqual(run(kind), {
    events: [installed, 'modules imported', 'descriptor restored', 'first parse', 'public view edited', 'views relooked up'],
    getterCalls: 0, delegateCalls: 0, immutableTree: true, sameTree: true, certifiedRaw: true, reusedRaw: true,
    bodyOnlySameView: true, explicitSameView: true, bodyOnly: edited, explicit: edited,
  }, 'restored native parsing must retain shared syntax and the edited public authored view');
});

for (const warm of [false, true]) {
  const label = warm ? 'warm' : 'cold', prewarm = warm ? refs : null;
  test(`#369 a ${label} public row lookup consumes a self-restoring Map getter at construction`, () => {
    assert.deepEqual(run('one-shot-Map', warm), warm
      ? { prewarm, first: refs, firstEvents: ['getter', 'constructor'], repeated: refs, repeatedEvents: [] }
      : { prewarm, first: missing, firstEvents: ['getter', 'constructor', 'iterator'],
        repeated: missing, repeatedEvents: ['iterator'] },
    'the caller-supplied constructor and its retained iterator must remain observable');
  });

  test(`#369 a ${label} public row lookup does not add reads of a live native Map getter`, () => {
    assert.deepEqual(run('live-native-Map', warm), { prewarm, first: refs,
      firstEvents: Array(warm ? 2 : 4).fill('getter'), repeated: refs, repeatedEvents: [] },
    'getter reads belong to actual Map construction, including the existing warm aggregate lookup');
  });

  test(`#369 a ${label} public row lookup preserves the original error from a live Map getter`, () => {
    assert.deepEqual(run('live-throwing-Map', warm), { prewarm,
      first: { error: 'live Map getter failed', sameSentinel: true }, firstEvents: ['getter'],
      repeated: refs, repeatedEvents: [] });
  });

  test(`#369 a ${label} public row lookup consumes a one-shot flatMap getter exactly once`, () => {
    assert.deepEqual(run('one-shot-flatMap', warm), { prewarm, first: missing,
      firstEvents: ['getter', 'call'], repeated: refs, repeatedEvents: [] },
    'eligibility checks cannot consume the custom traversal before the actual row lookup');
  });
}
