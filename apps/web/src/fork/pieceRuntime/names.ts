// How comments find an element again that its code gave no id: by its React keys, which the code
// gives the items of a list and which stay with them wherever they go.
interface Fiber {
  readonly key: string | null;
  readonly stateNode: unknown;
  readonly return: Fiber | null;
}
const NAME_CHARS = 80;

let property: string | undefined;
function fiberOf(element: Element): Fiber | null {
  property ??= Object.keys(element).find((name) => name.startsWith("__reactFiber$"));
  return property === undefined ? null : (Reflect.get(element, property) ?? null);
}

/** The keys from the outermost list to this element, or null when it is no item of one itself. */
function nameOf(element: Element): string | null {
  const own = fiberOf(element);
  if (own === null) return null;
  const keys: string[] = [];
  let isItem = false;
  let inside = true;
  for (let fiber: Fiber | null = own; fiber !== null; fiber = fiber.return) {
    // The next element out is another one, so only keys before it are this one's own.
    if (fiber !== own && fiber.stateNode instanceof Element) inside = false;
    if (fiber.key === null) continue;
    keys.unshift(fiber.key);
    isItem ||= inside;
  }
  return isItem ? keys.join("/").slice(-NAME_CHARS) : null;
}

const ownKey = (name: string) => name.split("/").at(-1)!;

export const elementNames = {
  of: nameOf,
  /** The element of that name, or else the one item with its key, as the lists around it may change. */
  find(name: string) {
    const key = ownKey(name);
    const like: Element[] = [];
    for (const element of document.body.querySelectorAll("*")) {
      const other = nameOf(element);
      if (other === name) return element;
      if (other !== null && ownKey(other) === key) like.push(element);
    }
    // A bare number is a place in a list, and every list has one.
    return like.length === 1 && !/^\d*$/.test(key) ? like[0]! : null;
  },
};
