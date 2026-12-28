import type { GlossaryTerm } from '@augdeck/shared';
import { placeTooltip } from './place';

/** On the body: the terminal's pane clips what leaves it. */
export function openTooltip({ term, meaning }: GlossaryTerm, mark: DOMRect): () => void {
  const tooltip = document.createElement('div');
  tooltip.className = 'glossary-tooltip';
  tooltip.dataset['testid'] = 'glossary-tooltip';
  tooltip.setAttribute('role', 'tooltip');
  const label = document.createElement('strong');
  label.textContent = term;
  const text = document.createElement('span');
  text.textContent = meaning;
  tooltip.append(label, text);
  document.body.append(tooltip);

  const { left, top } = placeTooltip(mark, tooltip.getBoundingClientRect(), {
    width: window.innerWidth,
    height: window.innerHeight,
  });
  tooltip.style.left = `${left}px`;
  tooltip.style.top = `${top}px`;
  return () => tooltip.remove();
}
