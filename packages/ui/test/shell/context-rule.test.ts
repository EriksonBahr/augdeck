import { beforeEach, describe, expect, it } from 'vitest';
import {
  decideContext,
  type ContextChoices,
  type ContextDecision,
  type ContextEvent,
} from '../../src/shell/contextRule';
import { DEFAULT_UI_FLAGS } from '../../src/shell/layout';
import { useShellStore } from '../../src/shell/shellStore';

const FOLLOW: ContextEvent = { kind: 'follow' };
const NONE: ContextChoices = new Map();

/** Feeds the rule a sequence the way the store does, carrying the choices and the dock along. */
class Dock {
  expanded = false;
  choices: ContextChoices = NONE;

  see(sid: string | null, panels: string[]): this {
    return this.apply(sid, panels, FOLLOW);
  }

  toggle(sid: string | null, panels: string[], expanded: boolean): this {
    return this.apply(sid, panels, { kind: 'toggle', expanded });
  }

  private apply(sid: string | null, panels: string[], event: ContextEvent): this {
    const decision: ContextDecision = decideContext(
      { sid, panels, choices: this.choices, expanded: this.expanded },
      event,
    );
    this.expanded = decision.expanded;
    this.choices = decision.choices;
    return this;
  }
}

describe('the context rule (F45, C6 5.2.0)', () => {
  it('expands for an active session with panels in the dock', () => {
    expect(new Dock().see('s1', ['s1/build']).expanded).toBe(true);
  });

  it('collapses for an active session with none', () => {
    const dock = new Dock();
    dock.expanded = true;
    expect(dock.see('s1', []).expanded).toBe(false);
  });

  it('keeps a dock the operator collapsed collapsed for that session', () => {
    const dock = new Dock().see('s1', ['s1/build']).toggle('s1', ['s1/build'], false);
    expect(dock.expanded).toBe(false);
    expect(dock.see('s2', []).see('s1', ['s1/build']).expanded).toBe(false);
  });

  it('keeps a dock the operator expanded with no panel expanded, showing "no panels"', () => {
    const dock = new Dock().see('s1', []).toggle('s1', [], true);
    expect(dock.see('s2', []).expanded).toBe(false);
    expect(dock.see('s1', []).expanded).toBe(true);
  });

  it('expands again on a new panel id, and the choice is over', () => {
    const dock = new Dock().see('s1', ['s1/build']).toggle('s1', ['s1/build'], false);
    dock.see('s1', ['s1/build', 's1/plan']);
    expect(dock.expanded).toBe(true);
    expect(dock.choices.has('s1')).toBe(false);
    expect(dock.see('s1', []).expanded).toBe(false);
  });

  it('a new panel ends a choice to expand too, and the rule applies again', () => {
    const dock = new Dock().see('s1', []).toggle('s1', [], true).see('s1', ['s1/plan']);
    expect(dock.expanded).toBe(true);
    expect(dock.see('s1', []).expanded).toBe(false);
  });

  it('changes nothing when a panel already there is updated', () => {
    const dock = new Dock().see('s1', ['s1/build']).toggle('s1', ['s1/build'], false);
    const before = dock.choices;
    dock.see('s1', ['s1/build']);
    expect(dock.expanded).toBe(false);
    expect(dock.choices).toBe(before);
  });

  it('collapses when the last panel is removed and the operator made no choice', () => {
    expect(new Dock().see('s1', ['s1/build']).see('s1', []).expanded).toBe(false);
  });

  it('keeps the choice when panels are removed, and counts one that comes back as new', () => {
    const dock = new Dock().see('s1', ['s1/a', 's1/b']).toggle('s1', ['s1/a', 's1/b'], false);
    expect(dock.see('s1', ['s1/a']).expanded).toBe(false);
    expect(dock.see('s1', ['s1/a', 's1/b']).expanded).toBe(true);
  });

  it("applies each session's own case when another becomes active", () => {
    const dock = new Dock().see('s1', ['s1/build']).toggle('s1', ['s1/build'], false);
    expect(dock.see('s2', ['s2/notes']).expanded).toBe(true);
    expect(dock.see('s3', []).expanded).toBe(false);
    expect(dock.see('s1', ['s1/build']).expanded).toBe(false);
  });

  it('with no active session follows nothing: the dock stays as it is and a toggle is not kept', () => {
    const dock = new Dock();
    dock.expanded = true;
    expect(dock.see(null, []).expanded).toBe(true);
    dock.toggle(null, [], false);
    expect(dock.expanded).toBe(false);
    expect(dock.choices.size).toBe(0);
  });
});

describe('where the shell applies it', () => {
  beforeEach(() => {
    useShellStore.setState({
      ui: DEFAULT_UI_FLAGS,
      preZen: null,
      follow: { sid: null, panels: [], choices: new Map() },
    });
  });

  const store = () => useShellStore.getState();

  it('expands nothing in zen; leaving zen applies the rule', () => {
    store().toggleZen();
    store().followContext('s1', ['s1/build']);
    expect(store().ui).toEqual({ sidebar: false, context: false, zen: true });
    store().toggleZen();
    expect(store().ui).toEqual({ sidebar: false, context: true, zen: false });
  });

  it('leaving zen from a dock toggle applies the rule to the context dock', () => {
    store().followContext('s1', ['s1/build']);
    store().toggleZen();
    store().toggleGroup('sidebar');
    expect(store().ui).toEqual({ sidebar: true, context: true, zen: false });
  });

  it('records the rail and leader i as the operator choice for the active session', () => {
    store().followContext('s1', ['s1/build']);
    store().toggleGroup('context');
    expect(store().ui.context).toBe(false);
    store().followContext('s1', ['s1/build']);
    expect(store().ui.context).toBe(false);
    store().followContext('s1', ['s1/build', 's1/plan']);
    expect(store().ui.context).toBe(true);
  });

  it('leader g and leader e show the dock, and a later update of a panel there keeps it shown', () => {
    store().followContext('s1', ['s1/git-diff']);
    store().toggleGroup('context');
    store().revealContext();
    expect(store().ui.context).toBe(true);
    store().followContext('s1', ['s1/git-diff']);
    expect(store().ui.context).toBe(true);
  });

  it('decides the context dock on load from the rule, not from the saved flag', () => {
    store().followContext('s1', []);
    store().setUi({ sidebar: true, context: true, zen: false });
    expect(store().ui).toEqual({ sidebar: true, context: false, zen: false });
    store().followContext('s2', ['s2/build']);
    store().setUi({ sidebar: false, context: false, zen: false });
    expect(store().ui).toEqual({ sidebar: false, context: true, zen: false });
  });
});
