import { useMemo, useState, type JSX } from 'react';
import { html } from 'diff2html';
import { ColorSchemeType, type OutputFormatType } from 'diff2html/lib/types';
import 'diff2html/bundles/css/diff2html.min.css';
import { parsePanelContent, type PanelContent } from '@augdeck/shared';
import { InvalidContent } from './InvalidContent';
import type { PanelKindProps } from './types';

interface DiffFile {
  path: string | null;
  unified: string;
}

/** Both C3 shapes collapse to a list; `{ unified }` is the single anonymous file. */
function toFiles(content: PanelContent['diff']): DiffFile[] {
  return 'unified' in content
    ? [{ path: null, unified: content.unified }]
    : content.files.map((file) => ({ path: file.path, unified: file.unified }));
}

function DiffView({ files }: { files: DiffFile[] }): JSX.Element {
  const [format, setFormat] = useState<OutputFormatType>('line-by-line');

  // diff2html escapes every diff line, so its output is safe to inject.
  const rendered = useMemo(
    () =>
      files.map((file) =>
        html(file.unified, {
          drawFileList: false,
          outputFormat: format,
          colorScheme: ColorSchemeType.DARK,
        }),
      ),
    [files, format],
  );

  return (
    <div className="panel-diff" data-testid="panel-diff" data-format={format}>
      <div className="panel-toolbar">
        <button
          type="button"
          onClick={() => setFormat(format === 'side-by-side' ? 'line-by-line' : 'side-by-side')}
        >
          {format === 'side-by-side' ? 'unified' : 'side by side'}
        </button>
      </div>
      {files.map((file, index) => (
        <section className="panel-diff-file" key={file.path ?? index}>
          {file.path === null ? null : <h3 className="panel-diff-path">{file.path}</h3>}
          <div
            className="panel-diff-html"
            dangerouslySetInnerHTML={{ __html: rendered[index] ?? '' }}
          />
        </section>
      ))}
    </div>
  );
}

export function DiffPanel({ content }: PanelKindProps): JSX.Element {
  const parsed = useMemo(() => parsePanelContent('diff', content), [content]);
  const files = useMemo(() => (parsed.success ? toFiles(parsed.data) : []), [parsed]);
  if (!parsed.success) return <InvalidContent kind="diff" error={parsed.error} />;
  return <DiffView files={files} />;
}
