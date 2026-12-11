import { useMemo, type JSX } from 'react';
import { parsePanelContent, type PanelContent } from '@augdeck/shared';
import { InvalidContent } from './InvalidContent';
import type { PanelKindProps } from './types';

type Task = PanelContent['tasklist']['tasks'][number];
type TaskStatus = Task['status'];

const GLYPH: Record<TaskStatus, string> = {
  todo: '○',
  doing: '◐',
  done: '●',
  blocked: '⊘',
};

export function doneCount(tasks: Task[]): number {
  return tasks.filter((task) => task.status === 'done').length;
}

export function TasklistPanel({ content }: PanelKindProps): JSX.Element {
  const parsed = useMemo(() => parsePanelContent('tasklist', content), [content]);
  if (!parsed.success) return <InvalidContent kind="tasklist" error={parsed.error} />;

  return (
    <ul className="panel-tasks" data-testid="panel-tasklist">
      {parsed.data.tasks.map((task) => (
        <li className="panel-task" key={task.id} data-status={task.status} data-task-id={task.id}>
          <span className="panel-task-glyph" aria-hidden="true">
            {GLYPH[task.status]}
          </span>
          <span className="panel-task-text">
            <span className="panel-task-title" title={task.note ?? ''}>
              {task.title}
            </span>
            {task.note === undefined ? null : (
              <span className="panel-task-note">{task.note}</span>
            )}
          </span>
          <span className="panel-task-status">{task.status}</span>
        </li>
      ))}
    </ul>
  );
}
