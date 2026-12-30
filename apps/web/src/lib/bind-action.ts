type Bound = (...args: never[]) => unknown;

const MAX_PER_ACTION = 500;
const cache = new WeakMap<object, Map<string, Bound>>();

/**
 * `action.bind(null, ...args)` that returns the same function for the same arguments. Use it for
 * every action bound inside a client component and passed to `useActionState`.
 *
 * A form sent without JavaScript (or before the page is ready) makes React wait, while rendering,
 * for the bound action's arguments. A new `.bind` on each attempt is never ready, so the render
 * repeats forever and freezes the whole server (tourneasy.com, 27 and 30 December 2026).
 */
export function bindAction<
  A extends (string | number | boolean | null | undefined)[],
  B extends unknown[],
  R,
>(action: (...args: [...A, ...B]) => R, ...args: A): (...rest: B) => R {
  let bound = cache.get(action);
  if (!bound) {
    bound = new Map();
    cache.set(action, bound);
  }
  const key = JSON.stringify(args.map((arg) => [typeof arg, arg]));
  let fn = bound.get(key);
  if (!fn) {
    // Start again when full, so ids in the arguments cannot fill the server's memory.
    if (bound.size >= MAX_PER_ACTION) bound.clear();
    fn = action.bind(null, ...args) as Bound;
    bound.set(key, fn);
  }
  return fn as (...rest: B) => R;
}
