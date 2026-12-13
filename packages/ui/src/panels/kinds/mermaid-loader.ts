import { mermaidThemeVariables } from '../../theme';

export interface MermaidRenderer {
  initialize: (config: Record<string, unknown>) => void;
  parse: (text: string) => Promise<unknown>;
  render: (id: string, text: string) => Promise<{ svg: string }>;
}

/**
 * The shell's palette, read when a diagram is set up; `strict` keeps mermaid from emitting raw HTML labels.
 * Layout, look and flowchart node sizing are pinned: mermaid's own defaults re-lay and widen diagrams.
 */
export function mermaidConfig(): Record<string, unknown> {
  const themeVariables = mermaidThemeVariables();
  return {
    startOnLoad: false,
    theme: 'dark',
    layout: 'dagre',
    look: 'classic',
    flowchart: { minNodeWidth: 0, wrappingWidth: 200 },
    darkMode: true,
    securityLevel: 'strict',
    fontFamily: themeVariables.fontFamily,
    themeVariables,
  };
}

const importMermaid = async (): Promise<MermaidRenderer> => (await import('mermaid')).default;

let loader: () => Promise<MermaidRenderer> = importMermaid;
let counter = 0;

export function loadMermaid(): Promise<MermaidRenderer> {
  return loader();
}

/** Test seam: the real module needs a layout engine jsdom does not have. */
export function setMermaidLoader(next: (() => Promise<MermaidRenderer>) | null): void {
  loader = next ?? importMermaid;
}

/** mermaid injects a scratch node under this id; reusing one would collide across renders. */
export function nextRenderId(panelId: string): string {
  counter += 1;
  return `mermaid-${panelId.replace(/[^A-Za-z0-9_-]/g, '')}-${counter}`;
}
