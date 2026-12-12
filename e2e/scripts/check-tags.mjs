import { knownBugs, problems, scenarios } from './tags.mjs';

const found = problems();
if (found.length > 0) {
  for (const problem of found) console.error(`tags: ${problem}`);
  process.exit(1);
}
console.log(`tags: ${scenarios().length} scenarios, every one with an area tag from the table`);
const bugs = knownBugs();
if (bugs.length > 0) {
  console.log(`tags: ${bugs.length} skipped as @fixme until a product fix lands:`);
  for (const bug of bugs) console.log(`  ${bug.where} ${bug.name}\n    ${bug.bug}`);
}
