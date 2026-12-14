/** The operator's own toggle for one session (C6 5.2.0), and the panels the dock held then. */
export interface ContextChoice {
  expanded: boolean;
  panels: readonly string[];
}

/** By session; viewer state, never persisted. */
export type ContextChoices = ReadonlyMap<string, ContextChoice>;

export interface ContextInput {
  /** The active session; `null` with none. */
  sid: string | null;
  /** Keys of the panels its context dock holds. */
  panels: readonly string[];
  choices: ContextChoices;
  /** The dock as it is now. */
  expanded: boolean;
}

/** `follow`: the active session or its panels changed, or zen ended. `toggle`: the operator's gesture. */
export type ContextEvent = { kind: 'follow' } | { kind: 'toggle'; expanded: boolean };

export interface ContextDecision {
  expanded: boolean;
  choices: ContextChoices;
}

/** C6 5.2.0: the context dock follows the active session's panels; the operator's toggle wins until a new panel arrives. */
export function decideContext(input: ContextInput, event: ContextEvent): ContextDecision {
  const { sid, panels, choices } = input;
  if (event.kind === 'toggle') {
    const kept = sid === null ? choices : withChoice(choices, sid, { expanded: event.expanded, panels });
    return { expanded: event.expanded, choices: kept };
  }
  // No session, nothing to follow: the dock stays as it was saved or toggled.
  if (sid === null) return { expanded: input.expanded, choices };

  const choice = choices.get(sid);
  if (choice === undefined) return { expanded: panels.length > 0, choices };
  // Only an id that was not there ends the choice: a `progress` panel is upserted every few seconds.
  if (panels.some((key) => !choice.panels.includes(key))) {
    const rest = new Map(choices);
    rest.delete(sid);
    return { expanded: true, choices: rest };
  }
  // Ids that left are forgotten, so one that comes back counts as new.
  const kept =
    panels.length === choice.panels.length
      ? choices
      : withChoice(choices, sid, { expanded: choice.expanded, panels });
  return { expanded: choice.expanded, choices: kept };
}

function withChoice(choices: ContextChoices, sid: string, choice: ContextChoice): ContextChoices {
  const next = new Map(choices);
  next.set(sid, choice);
  return next;
}
