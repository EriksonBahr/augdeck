import type { Question } from './judge.js';

/**
 * One fixed list of yes/no questions per request, each answerable from screenshots and visible
 * text. Critical questions decide the run; advisory ones are reported.
 */
export const RUBRICS: Record<string, Question[]> = {
  wireframe: [
    { id: 'c1', critical: true, text: 'Is the panel a wireframe of a checkout page (not unrelated content, an error or an empty frame)?' },
    { id: 'c2', critical: true, text: 'Does the checkout show distinct cart, shipping and payment steps, and do the screenshots show more than one of them?' },
    { id: 'c3', critical: true, text: 'Is there a control to switch between a mobile and a desktop view, and do the mobile and desktop screenshots differ in layout or width?' },
    { id: 'a1', critical: false, text: 'Is the current step clearly indicated in each screenshot?' },
    { id: 'a2', critical: false, text: 'Is all text legible, with nothing clipped, cut off or overlapping?' },
  ],
  dashboard: [
    { id: 'c1', critical: true, text: "Does the panel show figures about this week's support tickets?" },
    { id: 'c2', critical: true, text: 'Is there a filter offering all, open and closed tickets?' },
    { id: 'c3', critical: true, text: 'Do the screenshots taken with different filter values show different figures or lists?' },
    { id: 'a1', critical: false, text: 'Is every number labelled so a reader knows what it measures?' },
    { id: 'a2', critical: false, text: 'Is all text legible, with nothing clipped, cut off or overlapping?' },
  ],
  checklist: [
    { id: 'c1', critical: true, text: 'Does the panel list these four items: run the tests, update the changelog, tag the version, publish the notes?' },
    { id: 'c2', critical: true, text: 'Can items be ticked, and does a ticked item look different from an unticked one in the screenshots?' },
    { id: 'a1', critical: false, text: 'Does the panel show overall progress, such as how many items are done?' },
    { id: 'a2', critical: false, text: 'Is all text legible, with nothing clipped, cut off or overlapping?' },
  ],
  approval: [
    { id: 'c1', critical: true, text: 'Does the panel show three candidate names for a command line tool?' },
    { id: 'c2', critical: true, text: 'Does each candidate name have its own Approve button?' },
    { id: 'a1', critical: false, text: 'After a click on Approve, does the panel show which name was approved?' },
    { id: 'a2', critical: false, text: 'Is all text legible, with nothing clipped, cut off or overlapping?' },
  ],
};

export function rubric(name: string): Question[] {
  const questions = RUBRICS[name];
  if (questions === undefined) throw new Error(`no rubric "${name}"; known: ${Object.keys(RUBRICS).join(', ')}`);
  return questions;
}
