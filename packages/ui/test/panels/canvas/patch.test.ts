import { describe, expect, it } from 'vitest';
import { patchBoard, type PatchOp } from '../../../src/panels/kinds/canvas/patch';

/** Applies ops the way the frame does, on a parsed copy, to check that they reach `next`. */
function applyTo(source: string, ops: PatchOp[]): string {
  const body = new DOMParser().parseFromString(`<!doctype html><body>${source}`, 'text/html').body;
  for (const op of ops) {
    let node: Node = body;
    for (const index of op.path) node = node.childNodes[index] as Node;
    expect(node.nodeName).toBe(op.name);
    if (op.op === 'attrs') {
      for (const name of op.remove) (node as Element).removeAttribute(name);
      for (const [name, value] of op.set) (node as Element).setAttribute(name, value);
    } else if (op.op === 'data') {
      (node as CharacterData).data = op.value;
    } else {
      op.remove.forEach((name, offset) => expect(node.childNodes[op.at + offset]?.nodeName).toBe(name));
      for (let i = 0; i < op.remove.length; i += 1) node.removeChild(node.childNodes[op.at] as Node);
      const before = node.childNodes[op.at] ?? null;
      for (const item of op.insert) {
        const range = document.createRange();
        range.selectNodeContents(node);
        const nodes =
          item.kind === 'element'
            ? Array.from(range.createContextualFragment(item.html).childNodes)
            : [item.kind === 'text' ? document.createTextNode(item.value) : document.createComment(item.value)];
        for (const child of nodes) node.insertBefore(child, before);
      }
    }
  }
  return body.innerHTML;
}

function expectReaches(previous: string, next: string): PatchOp[] {
  const patch = patchBoard(previous, next);
  if (patch === 'reload') throw new Error('expected ops, got reload');
  expect(applyTo(previous, patch)).toBe(applyTo(next, []));
  return patch;
}

describe('patch · previous and next source of a board → ops or reload', () => {
  it('identical sources: nothing to do', () => {
    expect(patchBoard('<p>a</p>', '<p>a</p>')).toEqual([]);
  });

  it('a text change is one data op at the text node', () => {
    const ops = expectReaches('<main><h1>Cart</h1><p>x</p></main>', '<main><h1>Your cart</h1><p>x</p></main>');
    expect(ops).toEqual([{ op: 'data', path: [0, 0, 0], name: '#text', value: 'Your cart' }]);
  });

  it('an attribute change is one attrs op on that element', () => {
    const ops = expectReaches('<button class="a" disabled>go</button>', '<button class="b" title="t">go</button>');
    expect(ops).toEqual([{ op: 'attrs', path: [0], name: 'BUTTON', set: [['class', 'b'], ['title', 't']], remove: ['disabled'] }]);
  });

  it('a style change patches the style text', () => {
    const ops = expectReaches('<style>p{margin:0}</style><p>a</p>', '<style>p{margin:4px}</style><p>a</p>');
    expect(ops).toEqual([{ op: 'data', path: [0, 0], name: '#text', value: 'p{margin:4px}' }]);
  });

  it('an element added in a list is one splice, the siblings untouched', () => {
    const ops = expectReaches('<ul><li>a</li><li>b</li><li>c</li></ul>', '<ul><li>a</li><li>x</li><li>b</li><li>c</li></ul>');
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ op: 'splice', path: [0], name: 'UL', at: 1, remove: [], insert: [{ kind: 'element', html: '<li>x</li>' }] });
  });

  it('removed, replaced and retagged subtrees reach the new source', () => {
    expectReaches('<div><p>a</p><span>b</span><p>c</p></div>', '<div><p>a</p><p>c</p></div>');
    expectReaches('<div><p>a</p></div><footer>f</footer>', '<section><p>a</p></section>');
    expectReaches('<main><h1>t</h1></main>', '<main><h1>t</h1><p>new</p></main><footer>f</footer>');
    expectReaches('<table><tr><td>1</td></tr></table>', '<table><tr><td>1</td><td>2</td></tr></table>');
    expectReaches('<svg><circle r="1"></circle></svg>', '<svg><circle r="2"></circle><rect></rect></svg>');
    expectReaches('<p>a<!--x-->b</p>', '<p>a<!--y-->c</p>');
    expectReaches('<template><p>a</p></template>', '<template><p>b</p></template>');
  });

  it('paths are computed against the previous source, last child first', () => {
    const ops = expectReaches(
      '<div><p>1</p><p>2</p></div><div><p>3</p></div>',
      '<div><b>0</b><p>1</p><p>two</p></div><div><p>three</p><i>4</i></div>',
    );
    const paths = ops.map((op) => op.path.join('/'));
    expect(paths.indexOf('1')).toBeLessThan(paths.indexOf('0'));
  });

  it('an edited script reloads the board', () => {
    expect(patchBoard('<p>a</p><script>let n = 1</script>', '<p>a</p><script>let n = 2</script>')).toBe('reload');
    expect(patchBoard('<script src="a"></script>', '<script src="b"></script>')).toBe('reload');
  });

  it('a script added or removed, alone or inside a subtree, reloads the board', () => {
    expect(patchBoard('<p>a</p>', '<p>a</p><script>go()</script>')).toBe('reload');
    expect(patchBoard('<div><script>go()</script></div>', '<p>b</p>')).toBe('reload');
  });

  it('a script that did not change does not stop its neighbours from being patched', () => {
    const ops = expectReaches('<div><h1>a</h1><script>go()</script></div>', '<div><h1>b</h1><script>go()</script></div>');
    expect(ops).toEqual([{ op: 'data', path: [0, 0, 0], name: '#text', value: 'b' }]);
  });
});
