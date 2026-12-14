import htmSource from 'virtual:frame-htm';
import preactSource from 'virtual:frame-preact';
import hooksSource from 'virtual:frame-preact-hooks';
import type { AppState } from '@augdeck/shared';
import { HTML_CSP } from '../html/wrapper';

/** C3 3.2.0: view-local state, so opening a section never costs a round trip to the model. */
export const APP_HOOKS = ['useState', 'useEffect', 'useMemo', 'useRef'] as const;

/**
 * What the model's view is given, and nothing else (C3 2.2.0/3.2.0): `html` (htm bound to preact's
 * h), `augdeck.view`, `augdeck.state`, `augdeck.action`, and the four hooks. There is no `eval`
 * here because the CSP forbids it -- which is exactly why the view arrives as script and every
 * update arrives as data.
 *
 * A view that throws must never leave a white rectangle: the failure replaces the root with the
 * exception and a button that asks the host for a fresh frame.
 */
export const APP_RUNTIME = `
(function () {
  var post = function (message) { parent.postMessage(message, '*'); };
  var root = document.getElementById('augdeck-root');
  var state = window.__augdeckState || {};
  var view = null;
  var broken = false;
  var inView = false;
  var report = function () {
    post({ type: 'augdeck:resize', height: Math.ceil(document.documentElement.scrollHeight) });
  };
  var describe = function (err) {
    var message = err && err.message ? String(err.message) : String(err);
    var stack = err && err.stack ? String(err.stack).split('\\n') : [];
    var where = stack.length > 1 ? stack[1].trim() : '';
    return where ? message + '\\n' + where : message;
  };
  // A fresh root: preact caches its tree on the node, and a node we edited by hand is not one
  // it can diff against.
  var reset = function () {
    var fresh = document.createElement('div');
    fresh.id = 'augdeck-root';
    root.parentNode.replaceChild(fresh, root);
    root = fresh;
  };
  var fail = function (err) {
    reset();
    broken = true;
    var box = document.createElement('div');
    box.className = 'augdeck-error';
    var title = document.createElement('strong');
    title.textContent = 'view error';
    var body = document.createElement('pre');
    body.textContent = describe(err);
    var button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Reload view';
    button.onclick = function () { post({ type: 'augdeck:reload' }); };
    box.appendChild(title);
    box.appendChild(body);
    box.appendChild(button);
    root.appendChild(box);
    report();
  };
  var draw = function () {
    if (view === null) return;
    if (broken) { reset(); broken = false; }
    try {
      var tree;
      inView = true;
      try { tree = view(state); } finally { inView = false; }
      preact.render(tree, root);
    } catch (err) {
      fail(err);
      return;
    }
    report();
  };
  window.html = htm.bind(preact.h);
  // preact calls the view as a plain function, so a hook there has no component to attach to.
  // The flag is only up while the view runs, which leaves preact's own re-renders untouched.
  ${JSON.stringify(APP_HOOKS)}.forEach(function (name) {
    var real = preactHooks[name];
    window[name] = function () {
      if (inView) {
        throw new Error(
          name + ' works only inside a component; augdeck.view(fn) calls fn as a plain function. ' +
            'Move the state into a component and mount it: html\`<\${Section} path=\${p} />\`'
        );
      }
      return real.apply(null, arguments);
    };
  });
  window.augdeck = {
    props: null,
    get state() { return state; },
    view: function (fn) { view = fn; draw(); },
    action: function (action, payload) {
      post({ type: 'augdeck:action', action: action, payload: payload });
    },
    resize: report
  };
  // Panels stored before the rename call the runtime by its old name.
  window.cockpit = window.augdeck;
  // A ResizeObserver that could not deliver within one frame is reported as an error event that
  // carries no exception. Nothing threw, so the view stays.
  addEventListener('error', function (event) {
    if (!event.error && /^ResizeObserver loop/.test(String(event.message))) return;
    fail(event.error || event.message);
  });
  // A hook re-render is scheduled on a promise, so a throw there surfaces as a rejection and
  // would otherwise leave the operator staring at the last good frame.
  addEventListener('unhandledrejection', function (event) { fail(event.reason); });
  addEventListener('message', function (event) {
    if (event.source !== parent) return;
    var data = event.data;
    if (data === null || typeof data !== 'object') return;
    if (data.type === 'augdeck:init') { window.augdeck.props = data.props; return; }
    if (data.type !== 'augdeck:state') return;
    state = data.state;
    draw();
  });
  // C6 4.1.0: an esc the view leaves alone belongs to the host.
  addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && !event.defaultPrevented) post({ type: 'augdeck:escape' });
  });
  addEventListener('load', report);
  if (typeof ResizeObserver === 'function') new ResizeObserver(report).observe(document.documentElement);
})();
`;

const STYLE = [
  'html,body{margin:0;padding:0;color-scheme:dark light;font:13px system-ui,sans-serif}',
  // Without the break a table's longest word sets the page's width, past a narrow dock.
  '#augdeck-root{padding:8px;overflow-wrap:anywhere}',
  '.augdeck-error{padding:8px;border:1px solid #f85149;border-radius:6px;color:#f85149}',
  '.augdeck-error pre{margin:6px 0;white-space:pre-wrap;font:12px ui-monospace,monospace}',
  '.augdeck-error button{font:inherit;padding:2px 8px;cursor:pointer}',
].join('');

/** Devtools would ask for the map, and the cage answers every request with a refusal. */
const PREACT = withoutSourceMap(preactSource);
const HOOKS = withoutSourceMap(hooksSource);
const HTM = withoutSourceMap(htmSource);

/** What the runtime costs, per part, so C3 can keep quoting a number that is true. */
export const RUNTIME_PARTS = {
  preact: PREACT.length,
  hooks: HOOKS.length,
  htm: HTM.length,
  shim: APP_RUNTIME.length,
} as const;

/** Bytes of runtime every app panel carries in its `srcdoc`. */
export const RUNTIME_BYTES = Object.values(RUNTIME_PARTS).reduce((sum, part) => sum + part, 0);

export function appSrcdoc(view: string, state: AppState): string {
  return [
    '<!doctype html><meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${HTML_CSP}">`,
    `<style>${STYLE}</style>`,
    '<div id="augdeck-root"></div>',
    script(PREACT),
    // Hooks read `preact` off the global, so their order is not a preference.
    script(HOOKS),
    script(HTM),
    script(`window.__augdeckState=${jsonLiteral(state)};`),
    script(APP_RUNTIME),
    script(view),
  ].join('');
}

/** The model's view is script, not markup: a `</script` inside it would end the document early. */
function script(source: string): string {
  return `<script>${source.replace(/<\/(script)/gi, '<\\/$1')}</script>`;
}

function jsonLiteral(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function withoutSourceMap(source: string): string {
  return source.replace(/\n?\/\/# sourceMappingURL=\S+\s*$/, '');
}
