// Cache admission for syntax derived through native Array traversal. Inspect
// descriptors without executing caller hooks; actual parsing/building still
// consumes their current semantics. Source and derived caches share this check.
import { types } from 'node:util';

const absent = Symbol('non-data-field');
const data = (value, key) => {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor && Object.hasOwn(descriptor, 'value') ? descriptor.value : absent;
};
const functionSource = Function.prototype.toString;
const nativeMethod = (value, name) => typeof value === 'function' && !types.isProxy(value) &&
  Reflect.apply(functionSource, value, []) === `function ${name}() { [native code] }`;
const arrayValues = data(Array.prototype, 'values'), arrayForEach = data(Array.prototype, 'forEach');
const arrayMap = data(Array.prototype, 'map'), arraySlice = data(Array.prototype, 'slice');
// Import may run under a temporary wrapper. Learn only a native identity, so
// restoring the protocol permits new stable builds without certifying the old ones.
let arrayFlatMap = null;
const arrayConstructor = Array;
let arraySpecies = null;
const iteratorPrototype = (() => {
  if (!nativeMethod(arrayValues, 'values')) return null;
  try { return Object.getPrototypeOf(Reflect.apply(arrayValues, [], [])); }
  catch { return null; }
})();
let iteratorNext = null;
export function ordinaryArrayTraversal() {
  // Native map/slice/flatMap also consume inherited constructor/species. A custom
  // result can change later iteration without changing any raw descriptor.
  // Inspect the getter itself; eligibility must never call it or a constructor.
  if (!nativeMethod(arrayConstructor, 'Array') || Array !== arrayConstructor ||
      data(Array.prototype, 'constructor') !== arrayConstructor) return false;
  const species = Object.getOwnPropertyDescriptor(arrayConstructor, Symbol.species);
  if (arraySpecies === null && nativeMethod(species?.get, 'get [Symbol.species]')) arraySpecies = species.get;
  if (!arraySpecies || !species || species.get !== arraySpecies || species.set !== undefined) return false;
  const currentFlatMap = data(Array.prototype, 'flatMap');
  if (arrayFlatMap === null && nativeMethod(currentFlatMap, 'flatMap')) arrayFlatMap = currentFlatMap;
  if (!iteratorPrototype || data(Array.prototype, Symbol.iterator) !== arrayValues ||
      !nativeMethod(arrayForEach, 'forEach') || data(Array.prototype, 'forEach') !== arrayForEach ||
      !nativeMethod(arrayMap, 'map') || data(Array.prototype, 'map') !== arrayMap ||
      !nativeMethod(arraySlice, 'slice') || data(Array.prototype, 'slice') !== arraySlice ||
      arrayFlatMap === null || currentFlatMap !== arrayFlatMap) return false;
  const next = data(iteratorPrototype, 'next');
  if (iteratorNext === null && nativeMethod(next, 'next')) iteratorNext = next;
  return iteratorNext !== null && next === iteratorNext;
}

// A stable hit is independent of current hooks. A miss publishes only a
// completed ordinary build; nested resolver caches cannot retain its transient
// arrays or indexes after a failed/custom first lookup.
export function reuseStableSyntax(cache, key, build) {
  if (cache.has(key)) return cache.get(key);
  const cacheable = ordinaryArrayTraversal();
  const value = build();
  if (cacheable && ordinaryArrayTraversal()) cache.set(key, value);
  return value;
}
