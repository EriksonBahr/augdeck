import { useMemo, type ReactNode, type JSX } from 'react';
import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { parsePanelContent } from '@augdeck/shared';
import { InvalidContent } from './InvalidContent';
import type { PanelKindProps } from './types';

/** No rehype-raw here: react-markdown drops raw HTML by default and that is the sanitization. */
const COMPONENTS: Components = {
  a: ({ href, children }: { href?: string | undefined; children?: ReactNode }) => (
    <a href={href} target="_blank" rel="noreferrer noopener">
      {children}
    </a>
  ),
};

const PLUGINS = [remarkGfm];

export function MarkdownPanel({ content }: PanelKindProps): JSX.Element {
  const parsed = useMemo(() => parsePanelContent('markdown', content), [content]);
  if (!parsed.success) return <InvalidContent kind="markdown" error={parsed.error} />;
  return (
    <div className="panel-markdown" data-testid="panel-markdown">
      <Markdown remarkPlugins={PLUGINS} components={COMPONENTS}>
        {parsed.data}
      </Markdown>
    </div>
  );
}
