import type { GlossaryTerm } from '@augdeck/shared';
import type { Terminal } from '@xterm/xterm';
import { useAugDeckStore, type AugDeckState } from '../state';
import { markTerms } from './marks';

/** F49: marks what `sid` declared in its open terminal, for as long as its list has terms. */
export function attachGlossary(term: Terminal, sid: string): () => void {
  let terms: GlossaryTerm[] | undefined;
  let unmark: (() => void) | null = null;

  const follow = (state: AugDeckState): void => {
    const next = state.glossaries.get(sid);
    if (next === terms) return;
    terms = next;
    unmark?.();
    unmark = next === undefined || next.length === 0 ? null : markTerms(term, next);
  };

  follow(useAugDeckStore.getState());
  const unsubscribe = useAugDeckStore.subscribe(follow);
  return () => {
    unsubscribe();
    unmark?.();
  };
}
