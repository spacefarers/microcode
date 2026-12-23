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

/** Marks a key of the library's own that only says a place in a list, so it names nothing. */
const PLACE = "\u00b7";
export const placeKey = (index: number) => `${PLACE}${index}`;
/** Keys for a list from what each entry shows, or from its place where that is missing or repeated. */
export function keysFrom(shown: readonly unknown[]): string[] {
  const texts = shown.map((value) =>
    typeof value === "string" || typeof value === "number" ? String(value).trim() : "",
  );
  return texts.map((text, index) =>
    text !== "" && texts.indexOf(text) === texts.lastIndexOf(text) ? text : placeKey(index),
  );
}

/** The keys from the outermost list to this element, or null when it is no item of one itself. */
function keysOf(element: Element): string | null {
  const own = fiberOf(element);
  if (own === null) return null;
  const keys: string[] = [];
  let isItem = false;
  let inside = true;
  for (let fiber: Fiber | null = own; fiber !== null; fiber = fiber.return) {
    // The next element out is another one, so only keys before it are this one's own.
    if (fiber !== own && fiber.stateNode instanceof Element) inside = false;
    if (fiber.key === null) continue;
    if (fiber.key.startsWith(PLACE)) return null;
    keys.unshift(fiber.key.replaceAll("/", "%2F"));
    isItem ||= inside;
  }
  return isItem ? keys.join("/").slice(-NAME_CHARS) : null;
}

/** Between a name and which of the elements that have it is meant: keys are only unique in a list. */
const NTH = "~";
const named = () =>
  [...document.body.querySelectorAll("*")].flatMap((element) => {
    const keys = keysOf(element);
    return keys === null ? [] : [{ element, keys }];
  });
const ownKey = (keys: string) => keys.split("/").at(-1)!;

export const elementNames = {
  of(element: Element) {
    const keys = keysOf(element);
    if (keys === null) return null;
    const nth = named()
      .filter((other) => other.keys === keys)
      .findIndex((other) => other.element === element);
    return nth > 0 ? `${keys}${NTH}${nth + 1}` : keys;
  },
  /** The element of that name, or else the one item with its key, as the lists around it may change. */
  find(name: string) {
    const all = named();
    const [, keys = name, nth = "1"] = /^(.*)~(\d+)$/.exec(name) ?? [];
    const same = all.filter((other) => other.keys === keys);
    if (same.length > 0) return same[Number(nth) - 1]?.element ?? null;
    const like = all.filter((other) => ownKey(other.keys) === ownKey(keys));
    // A bare number is a place in a list, and every list has one.
    return like.length === 1 && !/^\d*$/.test(ownKey(keys)) ? like[0]!.element : null;
  },
};
