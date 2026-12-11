import { describe, expect, it } from 'vitest';
import { todosPanel } from '../src/hooks/index.js';

describe('ambient TodoWrite mirror', () => {
  it('maps the native statuses onto the C3 tasklist vocabulary', () => {
    const panel = todosPanel(
      's1',
      [
        { content: 'read the spec', status: 'completed' },
        { content: 'write the parser', status: 'in_progress' },
        { content: 'wire the route', status: 'pending' },
      ],
      42,
    );

    expect(panel).toMatchObject({ panelId: 'todos', kind: 'tasklist', sid: 's1', updatedAt: 42 });
    expect(panel.content).toEqual({
      tasks: [
        { id: 't1', title: 'read the spec', status: 'done' },
        { id: 't2', title: 'write the parser', status: 'doing' },
        { id: 't3', title: 'wire the route', status: 'todo' },
      ],
    });
  });
});
