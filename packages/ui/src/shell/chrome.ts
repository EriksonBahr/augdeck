/**
 * `?chrome=inset`: the desktop app on macOS has no title bar of its own and the tab strip takes
 * its place (F34, C6 5.1.0). The query string is the page's only signal; it has no Electron API.
 */
export function applyChrome(root: HTMLElement, search: string): void {
  if (new URLSearchParams(search).get('chrome') === 'inset') root.dataset['chrome'] = 'inset';
  else delete root.dataset['chrome'];
}
