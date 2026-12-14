/** `childNodes` indices from `<body>`, the parent the board's markup is parsed into. */
export type NodePath = number[];

export type Inserted = { kind: 'text' | 'comment'; value: string } | { kind: 'element'; html: string };

/**
 * Each op names the `nodeName` it expects at its path: a live page that no longer has it there
 * restarts the board instead of being patched in the wrong place.
 */
export type PatchOp =
  | { op: 'attrs'; path: NodePath; name: string; set: Array<[string, string]>; remove: string[] }
  | { op: 'data'; path: NodePath; name: string; value: string }
  | { op: 'splice'; path: NodePath; name: string; at: number; remove: string[]; insert: Inserted[] };

export type Patch = PatchOp[] | 'reload';

class Reload extends Error {}

const isScript = (node: Node): boolean => node.nodeName.toUpperCase() === 'SCRIPT';
const holdsScript = (node: Node): boolean =>
  isScript(node) || (node instanceof Element && node.querySelector('script') !== null);

function identical(a: Node, b: Node): boolean {
  if (a.nodeName !== b.nodeName) return false;
  if (a instanceof Element && b instanceof Element) return a.outerHTML === b.outerHTML;
  return a.nodeValue === b.nodeValue;
}

/** A template keeps its children out of `childNodes`, so it is replaced whole rather than walked. */
const pairable = (a: Node, b: Node): boolean => a.nodeName === b.nodeName && a.nodeName !== 'TEMPLATE';

function inserted(node: Node): Inserted {
  if (node instanceof Element) return { kind: 'element', html: node.outerHTML };
  return { kind: node.nodeType === Node.COMMENT_NODE ? 'comment' : 'text', value: node.nodeValue ?? '' };
}

function diffAttributes(a: Element, b: Element, path: NodePath, ops: PatchOp[]): void {
  const set: Array<[string, string]> = [];
  for (const attribute of Array.from(b.attributes)) {
    if (a.getAttribute(attribute.name) !== attribute.value) set.push([attribute.name, attribute.value]);
  }
  const remove = Array.from(a.attributes)
    .map((attribute) => attribute.name)
    .filter((name) => !b.hasAttribute(name));
  if (set.length > 0 || remove.length > 0) ops.push({ op: 'attrs', path, name: a.nodeName, set, remove });
}

function diffNode(a: Node, b: Node, path: NodePath, ops: PatchOp[]): void {
  if (identical(a, b)) return;
  if (!(a instanceof Element) || !(b instanceof Element)) {
    ops.push({ op: 'data', path, name: a.nodeName, value: b.nodeValue ?? '' });
    return;
  }
  if (isScript(a)) throw new Reload();
  diffAttributes(a, b, path, ops);
  diffChildren(a, b, path, ops);
}

/**
 * Identical nodes are trimmed from both ends, then nodes of the same name are paired from both
 * ends; what is left between is one splice. Ops are emitted from the last child to the first, so
 * every index still names the node it was computed for when the op runs.
 */
function diffChildren(parentA: Node, parentB: Node, path: NodePath, ops: PatchOp[]): void {
  const a = Array.from(parentA.childNodes);
  const b = Array.from(parentB.childNodes);
  let start = 0;
  while (start < a.length && start < b.length && identical(a[start], b[start])) start += 1;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && identical(a[endA - 1], b[endB - 1])) {
    endA -= 1;
    endB -= 1;
  }
  let low = start;
  while (low < endA && low < endB && pairable(a[low], b[low])) low += 1;
  let highA = endA;
  let highB = endB;
  while (highA > low && highB > low && pairable(a[highA - 1], b[highB - 1])) {
    highA -= 1;
    highB -= 1;
  }
  for (let i = endA - 1; i >= highA; i -= 1) diffNode(a[i], b[i - highA + highB], [...path, i], ops);
  if (highA > low || highB > low) {
    const removed = a.slice(low, highA);
    const added = b.slice(low, highB);
    if (removed.some(holdsScript) || added.some(holdsScript)) throw new Reload();
    ops.push({
      op: 'splice',
      path,
      name: parentA.nodeName,
      at: low,
      remove: removed.map((node) => node.nodeName),
      insert: added.map(inserted),
    });
  }
  for (let i = low - 1; i >= start; i -= 1) diffNode(a[i], b[i], [...path, i], ops);
}

function bodyOf(source: string): HTMLElement {
  return new DOMParser().parseFromString(`<!doctype html><body>${source}`, 'text/html').body;
}

/**
 * The difference between two sources of one board, as ops on the live page. A script that would
 * have to run again, be added or be removed makes it `reload`: an edited script cannot be applied
 * to a page that already ran the old one.
 */
export function patchBoard(previous: string, next: string): Patch {
  if (previous === next) return [];
  const ops: PatchOp[] = [];
  const [before, after] = [bodyOf(previous), bodyOf(next)];
  try {
    diffAttributes(before, after, [], ops);
    diffChildren(before, after, [], ops);
  } catch (error) {
    if (error instanceof Reload) return 'reload';
    throw error;
  }
  return ops;
}
