/**
 * The cage. `default-src 'none'` is what stops the model's markup from reaching the network;
 * it must be parsed before the model's HTML, so the meta stays the first thing in the document.
 */
export const HTML_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:;";

/** The frame has an opaque origin, so it cannot name the host's origin: `postMessage` targets `*`. */
const SHIM = `
(function () {
  var post = function (message) { parent.postMessage(message, '*'); };
  var report = function () {
    post({ type: 'augdeck:resize', height: Math.ceil(document.documentElement.scrollHeight) });
  };
  var api = {
    props: null,
    resize: report,
    action: function (action, payload) { post({ type: 'augdeck:action', action: action, payload: payload }); }
  };
  window.augdeck = api;
  // Panels stored before the rename use the old name, for the global and for the event.
  window.cockpit = api;
  addEventListener('message', function (event) {
    if (event.source !== parent) return;
    var data = event.data;
    if (data === null || typeof data !== 'object' || data.type !== 'augdeck:init') return;
    api.props = data.props;
    dispatchEvent(new CustomEvent('augdeck:init', { detail: data.props }));
    dispatchEvent(new CustomEvent('cockpit:init', { detail: data.props }));
  });
  addEventListener('load', report);
  if (typeof ResizeObserver === 'function') new ResizeObserver(report).observe(document.documentElement);
})();
`;

// The scheme on the root alone: the body inherits it, so a page that sets it on `:root` sets it everywhere.
const STYLE = 'html,body{margin:0;padding:0;font:13px system-ui,sans-serif}html{color-scheme:dark light}';

/**
 * Model markup is embedded verbatim -- arbitrary HTML is the feature. Everything that makes it
 * safe is in front of it and in the `sandbox` attribute of the frame that loads this.
 */
export function srcdocFor(html: string): string {
  return [
    '<!doctype html><meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${HTML_CSP}">`,
    `<style>${STYLE}</style>`,
    `<script>${SHIM}</script>`,
    html,
  ].join('');
}
