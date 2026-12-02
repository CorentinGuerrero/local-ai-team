// Copy-on-write update of the JSON state. `recipe` receives a draft; only the objects it changes,
// and their parents, are copied. Everything else keeps its identity, which tells storage that it
// does not need to be serialized again. The base is never modified.

const isContainer = value => value !== null && typeof value === 'object' &&
  (Array.isArray(value) || [Object.prototype, null].includes(Object.getPrototypeOf(value)));

/**
 * @template T
 * @param {T} base
 * @param {(draft: T) => unknown} recipe
 * @returns {T}
 */
export function produce(base, recipe) {
  const nodes = new Map(); // original object -> node
  const proxies = new WeakMap(); // proxy -> node
  const source = node => node.copy || node.base;
  const original = value => proxies.get(value)?.base ?? value;
  const writable = node => (node.copy ||= Array.isArray(node.base) ? node.base.slice() : { ...node.base });

  function draft(value) {
    if (!isContainer(value) || proxies.has(value)) return value;
    let node = nodes.get(value);
    if (!node) {
      node = { base: value, copy: null, proxy: null, done: false, result: null };
      node.proxy = new Proxy(value, {
        get: (_, key) => draft(Reflect.get(source(node), key)),
        set(_, key, next) {
          const current = source(node);
          if (Object.hasOwn(current, key) && Object.is(original(current[key]), original(next))) return true;
          writable(node)[key] = next;
          return true;
        },
        deleteProperty(_, key) {
          if (Object.hasOwn(source(node), key)) delete writable(node)[key];
          return true;
        },
        has: (_, key) => Reflect.has(source(node), key),
        ownKeys: () => Reflect.ownKeys(source(node)),
        getOwnPropertyDescriptor(_, key) {
          const descriptor = Reflect.getOwnPropertyDescriptor(source(node), key);
          if (!descriptor) return undefined;
          return { ...descriptor, configurable: !(Array.isArray(node.base) && key === 'length') };
        },
      });
      nodes.set(value, node);
      proxies.set(node.proxy, node);
    }
    return node.proxy;
  }

  const walked = new Set();
  // Replaces drafts with their results, including those placed inside newly created objects.
  function finalize(value) {
    const node = proxies.get(value) || nodes.get(value);
    if (node) return resolve(node);
    if (!isContainer(value) || walked.has(value)) return value;
    walked.add(value);
    for (const key of Object.keys(value)) {
      const next = finalize(value[key]);
      if (next !== value[key]) value[key] = next;
    }
    return value;
  }

  function resolve(node) {
    if (node.done) return node.result;
    node.done = true;
    node.result = source(node);
    if (node.copy) {
      for (const key of Object.keys(node.copy)) {
        const value = node.copy[key];
        if (value === node.base[key] && !nodes.has(value)) continue;
        node.copy[key] = finalize(value);
      }
    } else {
      // Unchanged itself: it is copied only if something below it changed.
      for (const key of Object.keys(node.base)) {
        const child = nodes.get(node.base[key]);
        if (!child) continue;
        const next = resolve(child);
        if (next === node.base[key]) continue;
        writable(node)[key] = next;
        node.result = node.copy;
      }
    }
    return node.result;
  }

  const root = draft(base);
  recipe(root);
  return finalize(root);
}
