import type { Question } from './judge.js';

const LEGIBLE: Question = {
  id: 'a1',
  critical: false,
  text: 'In the screenshots of single boards, is all text legible, with nothing clipped, cut off or overlapping?',
};
const FILLS: Question = {
  id: 'a2',
  critical: false,
  text: 'In the screenshots of single boards, does each board fill its size sensibly, with no large unused area and nothing crammed into a corner?',
};

/**
 * One fixed list of yes/no questions per request, each answerable from screenshots and visible
 * text. Critical questions decide the run; advisory ones are reported. A canvas is judged from
 * each board at its own size and the whole canvas fitted.
 */
export const RUBRICS: Record<string, Question[]> = {
  wireframe: [
    { id: 'c1', critical: true, text: 'Do the boards show a wireframe of a checkout, with cart, shipping and payment as separate screens (not unrelated content, an error or an empty board)?' },
    { id: 'c2', critical: true, text: 'Does the cart screen show a visible control to go on to shipping, and the shipping screen one to go on to payment?' },
    { id: 'c3', critical: true, text: 'Is the checkout shown both for a phone and for a desktop screen, each laid out for its width rather than the same layout stretched?' },
    LEGIBLE,
    FILLS,
  ],
  onboarding: [
    { id: 'c1', critical: true, text: 'Do the boards show the onboarding of a habit tracker app as phone-sized screens?' },
    { id: 'c2', critical: true, text: 'Are there screens that read as Welcome, Pick habits, Reminders and All set: habits to choose on Pick habits, a time or schedule to set on Reminders, a finish on All set?' },
    { id: 'c3', critical: true, text: 'Does every screen but All set show a visible control to go on to the next one?' },
    { id: 'c4', critical: true, text: 'Do the screenshots show the screens both in a light and in a dark appearance, clearly different from each other?' },
    LEGIBLE,
    FILLS,
  ],
  options: [
    { id: 'c1', critical: true, text: 'Do the boards show alternative layouts of the home screen of a recipe app?' },
    { id: 'c2', critical: true, text: 'Do the alternatives hold the same kind of content, so that they compare as versions of one screen?' },
    { id: 'c3', critical: true, text: 'Do the alternatives differ visibly in layout (arrangement, hierarchy or navigation), not only in colour or wording?' },
    LEGIBLE,
    FILLS,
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
