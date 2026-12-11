import type { JSX } from 'react';
import type { ZodError } from 'zod';
import type { PanelKind } from '@augdeck/shared';

/** The WS boundary already validates by kind; this only fires on a contract drift. */
export function InvalidContent({ kind, error }: { kind: PanelKind; error: ZodError }): JSX.Element {
  return (
    <div className="panel-invalid" data-testid="panel-invalid" role="status">
      <p className="panel-invalid-title">{`invalid ${kind} content`}</p>
      <p className="panel-note">
        {error.issues
          .map((issue) => `${issue.path.join('.') || 'content'}: ${issue.message}`)
          .join('; ')}
      </p>
    </div>
  );
}
