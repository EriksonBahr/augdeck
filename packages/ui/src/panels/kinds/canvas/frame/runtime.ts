import type { Inserted, PatchOp } from '../patch';
import type { HostMessage } from './messages';

export interface Boot {
  /** Knob name → value, set on the root before the board's markup is parsed. */
  knobs: Record<string, string>;
}

/**
 * Runs inside a board's frame, ahead of the board's markup. It is serialised with `toString`, so
 * it uses nothing from this module but types, and no global but those of `win`. It takes data
 * only: a fixed set of commands from the parent window, and nothing that evaluates text.
 *
 * Layout: helpers, then one `switch` of commands, then the listeners that report to the host.
 */
export function canvasRuntime(win: Window, boot: Boot): void {
  const doc = win.document;
  const root = doc.documentElement;
  const marksMax = 5;
  const tagMax = 300;
  const textMax = 120;
  const hrefMax = 2000;
  const controls =
    'button, input, select, textarea, summary, [role="button"], [role="link"], [role="tab"], [role="menuitem"], ' +
    '[role="checkbox"], [role="radio"], [role="switch"], [role="option"]';
  let picking = false;
  let hovered: Element | null = null;
  const post = (message: object): void => {
    win.parent.postMessage(message, '*');
  };

  // ── helpers ────────────────────────────────────────────────────────────────
  const setKnob = (name: string, value: string | null): void => {
    if (value === null) root.removeAttribute(`data-${name}`);
    else root.setAttribute(`data-${name}`, value);
  };

  const at = (path: number[], name: string): Node => {
    let node: Node | null = doc.body;
    for (const index of path) node = node === null ? null : (node.childNodes[index] ?? null);
    if (node === null || node.nodeName !== name) throw new Error(`no ${name} at ${path.join('/')}`);
    return node;
  };

  const elementOf = (node: Node | null): Element | null =>
    node === null ? null : node.nodeType === 1 ? (node as Element) : node.parentElement;

  const build = (parent: Node, item: Inserted): Node[] => {
    if (item.kind !== 'element') {
      return [item.kind === 'text' ? doc.createTextNode(item.value) : doc.createComment(item.value)];
    }
    const range = doc.createRange();
    range.selectNodeContents(parent);
    return Array.from(range.createContextualFragment(item.html).childNodes);
  };

  const apply = (op: PatchOp, changed: Element[]): void => {
    const node = at(op.path, op.name);
    if (op.op === 'attrs') {
      const element = node as Element;
      for (const name of op.remove) element.removeAttribute(name);
      for (const [name, value] of op.set) element.setAttribute(name, value);
      changed.push(element);
      return;
    }
    if (op.op === 'data') {
      (node as CharacterData).data = op.value;
      const parent = elementOf(node.parentNode);
      if (parent !== null) changed.push(parent);
      return;
    }
    op.remove.forEach((name, offset) => {
      const child = node.childNodes[op.at + offset];
      if (child === undefined || child.nodeName !== name) throw new Error(`no ${name} at ${op.at + offset}`);
    });
    for (let i = 0; i < op.remove.length; i += 1) node.removeChild(node.childNodes[op.at] as Node);
    const before = node.childNodes[op.at] ?? null;
    let added = false;
    for (const item of op.insert) {
      for (const child of build(node, item)) {
        node.insertBefore(child, before);
        if (child.nodeType === 1) {
          changed.push(child as Element);
          added = true;
        }
      }
    }
    const parent = elementOf(node);
    if (!added && parent !== null) changed.push(parent);
  };

  const rectsOf = (elements: Element[]): Array<{ x: number; y: number; w: number; h: number }> => {
    const rects: Array<{ x: number; y: number; w: number; h: number }> = [];
    for (const element of Array.from(new Set(elements))) {
      if (rects.length === marksMax) break;
      const box = element.getBoundingClientRect();
      if (box.width > 0 && box.height > 0) rects.push({ x: box.left, y: box.top, w: box.width, h: box.height });
    }
    return rects;
  };

  const rectOf = (element: Element | null): { x: number; y: number; w: number; h: number } | null => {
    if (element === null) return null;
    const box = element.getBoundingClientRect();
    return box.width > 0 && box.height > 0 ? { x: box.left, y: box.top, w: box.width, h: box.height } : null;
  };

  const fold = (value: string | null | undefined, max: number): string =>
    (value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

  /** The opening tag as the page has it now. */
  const openingTag = (element: Element): string => {
    let tag = `<${element.localName}`;
    for (const attribute of Array.from(element.attributes)) {
      if (tag.length > tagMax) break;
      tag += ` ${attribute.name}="${attribute.value.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`;
    }
    return fold(`${tag}>`, tagMax);
  };

  const nameOf = (control: Element): string => {
    const field = control as HTMLInputElement;
    const labels = field.labels === undefined || field.labels === null ? [] : Array.from(field.labels);
    const pressable = control.localName === 'input' && /^(button|submit|reset)$/.test(field.type);
    const names = [
      control.getAttribute('aria-label'),
      labels.map((label) => label.textContent ?? '').join(' '),
      control.textContent,
      pressable ? field.value : '',
      control.getAttribute('title'),
      control.getAttribute('placeholder'),
      control.getAttribute('name'),
    ];
    for (const name of names) {
      const folded = fold(name, textMax);
      if (folded !== '') return folded;
    }
    return control.localName;
  };

  /** The page itself, not an element of it: picking it picks the board. */
  const pickable = (target: EventTarget | null): Element | null => {
    const element = elementOf(target as Node | null);
    return element === null || element === doc.body || element === root ? null : element;
  };

  const canMove = (position: number, size: number, view: number, delta: number): boolean =>
    size - view > 1 && (delta > 0 ? position + view < size - 1 : position > 0);

  /** Whether anything from `target` up would scroll by this wheel; the page's root last. */
  const scrolls = (target: EventTarget | null, dx: number, dy: number): boolean => {
    for (let element = elementOf(target as Node | null); element !== null; element = element.parentElement) {
      if (element === doc.body || element === root) continue;
      const style = win.getComputedStyle(element);
      const y = /auto|scroll|overlay/.test(style.overflowY);
      const x = /auto|scroll|overlay/.test(style.overflowX);
      if (y && dy !== 0 && canMove(element.scrollTop, element.scrollHeight, element.clientHeight, dy)) return true;
      if (x && dx !== 0 && canMove(element.scrollLeft, element.scrollWidth, element.clientWidth, dx)) return true;
    }
    const page = doc.scrollingElement ?? root;
    const held = (axis: 'overflowX' | 'overflowY'): boolean =>
      /hidden|clip/.test(win.getComputedStyle(root)[axis]) ||
      (doc.body !== null && /hidden|clip/.test(win.getComputedStyle(doc.body)[axis]));
    if (dy !== 0 && !held('overflowY') && canMove(page.scrollTop, page.scrollHeight, page.clientHeight, dy)) return true;
    return dx !== 0 && !held('overflowX') && canMove(page.scrollLeft, page.scrollWidth, page.clientWidth, dx);
  };

  const forward = (event: WheelEvent, zoom: boolean): void => {
    post({
      type: 'canvas:wheel',
      dx: event.deltaX,
      dy: event.deltaY,
      mode: event.deltaMode,
      zoom,
      x: event.clientX,
      y: event.clientY,
    });
  };

  for (const name of Object.keys(boot.knobs)) setKnob(name, boot.knobs[name] ?? null);

  // ── commands from the host ─────────────────────────────────────────────────
  win.addEventListener('message', (event: MessageEvent) => {
    if (event.source !== win.parent) return;
    const data = event.data as HostMessage | null;
    if (data === null || typeof data !== 'object') return;
    switch (data.type) {
      case 'canvas:knob':
        setKnob(data.name, data.value);
        doc.dispatchEvent(new CustomEvent('knob', { detail: { name: data.name, value: data.value } }));
        return;
      case 'canvas:styles': {
        const style = doc.querySelector('style[data-augdeck-shared]');
        if (style !== null) style.textContent = data.css;
        for (const sheet of Array.from(doc.querySelectorAll('style[data-augdeck-link]'))) {
          const css = data.sheets[sheet.getAttribute('data-augdeck-link') ?? ''];
          const text = typeof css === 'string' ? css : '';
          if (sheet.textContent !== text) sheet.textContent = text;
        }
        return;
      }
      case 'canvas:patch': {
        const changed: Element[] = [];
        try {
          for (const op of data.ops) apply(op, changed);
        } catch {
          post({ type: 'canvas:restart' });
          return;
        }
        post({ type: 'canvas:changed', rects: rectsOf(changed) });
        return;
      }
      case 'canvas:pick':
        picking = data.on === true;
        hovered = null;
        return;
      default:
        return;
    }
  });

  // ── reports to the host ────────────────────────────────────────────────────
  // Registered before the board's own scripts run, so while picking no listener of the board,
  // on the window or below, sees a press or a click.
  for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'dblclick', 'auxclick', 'contextmenu']) {
    win.addEventListener(
      type,
      (event: Event) => {
        if (!picking) return;
        event.preventDefault();
        event.stopImmediatePropagation();
      },
      true,
    );
  }

  win.addEventListener(
    'mouseover',
    (event: MouseEvent) => {
      if (!picking) return;
      event.stopImmediatePropagation();
      const element = pickable(event.target);
      if (element === hovered) return;
      hovered = element;
      post({ type: 'canvas:hover', rect: rectOf(element) });
    },
    true,
  );

  win.addEventListener(
    'mouseout',
    (event: MouseEvent) => {
      if (!picking || event.relatedTarget !== null || hovered === null) return;
      hovered = null;
      post({ type: 'canvas:hover', rect: null });
    },
    true,
  );

  win.addEventListener(
    'click',
    (event: MouseEvent) => {
      if (picking) {
        event.preventDefault();
        event.stopImmediatePropagation();
        const element = pickable(event.target);
        post(
          element === null
            ? { type: 'canvas:picked', rect: null }
            : { type: 'canvas:picked', tag: openingTag(element), text: fold(element.textContent, textMax), rect: rectOf(element) },
        );
        return;
      }
      const target = elementOf(event.target as Node | null);
      const link = target?.closest('a[href], area[href]') ?? null;
      if (link === null) {
        const control = target?.closest(controls) ?? null;
        if (control !== null) post({ type: 'canvas:click', text: nameOf(control) });
        return;
      }
      event.preventDefault();
      const href = link.getAttribute('href') ?? '';
      if (href !== '' && !/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(href)) post({ type: 'canvas:link', href: href.slice(0, hrefMax) });
    },
    true,
  );

  // A zoom gesture is the canvas's before the board can see it.
  win.addEventListener(
    'wheel',
    (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      forward(event, true);
    },
    { capture: true, passive: false },
  );

  win.addEventListener(
    'wheel',
    (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey || event.defaultPrevented) return;
      if (scrolls(event.target, event.deltaX, event.deltaY)) return;
      event.preventDefault();
      forward(event, false);
    },
    { passive: false },
  );

  win.addEventListener('keydown', (event: KeyboardEvent) => {
    if (event.key === 'Escape' && !event.defaultPrevented) post({ type: 'canvas:escape' });
  });
}
