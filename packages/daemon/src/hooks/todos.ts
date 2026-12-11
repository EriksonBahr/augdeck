import { z } from 'zod';
import type { Panel } from '@augdeck/shared';
import type { DaemonContext } from '../seams.js';
import type { HookEvent } from './events.js';

/** Ambient mirror of the native TodoWrite list; the curated `tasks` panel is the model's. */
export const TODOS_PANEL_ID = 'todos';

const todoSchema = z.object({
  content: z.string().min(1),
  status: z.enum(['pending', 'in_progress', 'completed']),
  activeForm: z.string().optional(),
});

const todoWriteInput = z.object({ todos: z.array(todoSchema).min(1).max(200) });

const STATUS: Record<z.infer<typeof todoSchema>['status'], 'todo' | 'doing' | 'done'> = {
  pending: 'todo',
  in_progress: 'doing',
  completed: 'done',
};

export function todosPanel(sid: string, todos: z.infer<typeof todoSchema>[], at: number): Panel {
  return {
    panelId: TODOS_PANEL_ID,
    sid,
    title: 'Todos',
    kind: 'tasklist',
    content: {
      tasks: todos.map((todo, index) => ({
        id: `t${index + 1}`,
        title: todo.content,
        status: STATUS[todo.status],
      })),
    },
    placement: 'context',
    pin: false,
    updatedAt: at,
  };
}

/**
 * `PostToolUse` for TodoWrite already carries the whole list, so the operator can see it for
 * **zero tokens** — and it shows up even when the skill never fires, which is the point.
 */
export function attachTodoMirror(ctx: DaemonContext): (event: HookEvent) => void {
  return (event) => {
    if (event.event !== 'PostToolUse') return;
    const body = event.body as { tool_name?: unknown; tool_input?: unknown };
    if (body.tool_name !== 'TodoWrite') return;
    const parsed = todoWriteInput.safeParse(body.tool_input);
    if (!parsed.success) {
      ctx.log.debug({ sid: event.sid }, 'TodoWrite payload did not match the expected shape');
      return;
    }
    if (ctx.registry.get(event.sid) === undefined) return;
    ctx.bus.publish('panel.upsert', {
      panel: todosPanel(event.sid, parsed.data.todos, event.receivedAt),
    });
  };
}
