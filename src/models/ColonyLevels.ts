// Round from the original curve so integer rounding never compounds.
// Once the cost plateaus, even a very large legacy save takes constant time.
const ceiling = 1000;
const costs: number[] = [];
for (let cost = 10; Math.round(cost) < ceiling; cost *= 1.2) costs.push(Math.round(cost));

export function levelCost(level: number) {
  return costs[level - 1] ?? ceiling;
}
export function levelStart(level: number) {
  const paid = Math.max(0, level - 1);
  return (
    costs.slice(0, paid).reduce((sum, cost) => sum + cost, 0) +
    Math.max(0, paid - costs.length) * ceiling
  );
}

export function levelProgress(xp: number) {
  let current = Math.max(0, Math.floor(xp));
  let level = 1;
  for (const cost of costs) {
    if (current < cost) return { level, current, required: cost };
    current -= cost;
    level++;
  }
  return {
    level: level + Math.floor(current / ceiling),
    current: current % ceiling,
    required: ceiling,
  };
}

// Old saves used 10 points per level. Preserve earned equipment and the
// fraction through this level without minting spendable upgrade points.
export function legacyLevelCredit(xp: number) {
  const level = 1 + Math.floor(xp / 10);
  return levelStart(level) + Math.floor(((xp % 10) * levelCost(level)) / 10) - xp;
}
