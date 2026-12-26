// FreeTrust, "freedom to trust": trust starts from the people YOU choose.
//
// The rule is quantum-os `trustLevels` (packages/browser/src/gov.ts), phase 1,
// which rholo also ships as `rho:gov:trustLevels`: a root has level 5, and a
// rating passes on at most one level less than the rater's own. Trust starts
// when a person or a bot rates another. The root is always one viewer: a level
// is that viewer's own reading. A group's rating is what the group decided, so
// no group level is computed here. Censure is not modelled.
//
// Sample people and local choices only: no identity, signature or network.

export const TRUST_MAX = 5;
export const YOU = "you";
export const TRUST_KEY = "vrb-trust";
export const TRUST_WORDS = ["not chosen", "a little", "some", "quite a bit", "a lot"];

export const PEOPLE = [
  { id: "maya", name: "Maya", reviews: { faulty: "problem", safe: "good" } },
  { id: "theo", name: "Theo", reviews: { faulty: "good", safe: "good" } },
  { id: "ines", name: "Ines", reviews: { faulty: "problem", safe: "good" } },
  { id: "kofi", name: "Kofi", reviews: { faulty: "good", safe: "problem" } },
  { id: "scan", name: "Scan bot", bot: true, reviews: { faulty: "good", safe: "problem" } },
];

// Who the sample people trust. Nobody trusts the bot yet, so its ratings reach
// no one until somebody chooses it.
export const SAMPLE_RATINGS = {
  maya: { ines: 4, theo: 2 },
  theo: { ines: 2, kofi: 4 },
  ines: { maya: 4 },
  kofi: { theo: 4 },
  scan: { kofi: 4, theo: 4 },
};

export function trustLevels(ratings, roots) {
  const ids = new Set(roots);
  for (const [rater, row] of Object.entries(ratings)) {
    ids.add(rater);
    for (const ratee of Object.keys(row)) ids.add(ratee);
  }
  const level = Object.fromEntries([...ids].map((id) => [id, roots.includes(id) ? TRUST_MAX : 0]));
  for (let changed = true; changed; ) {
    changed = false;
    for (const [rater, row] of Object.entries(ratings)) {
      for (const [ratee, value] of Object.entries(row)) {
        if (ratee === rater || !(value > 0)) continue;
        const conferred = Math.min(value, level[rater] - 1);
        if (conferred > level[ratee]) {
          level[ratee] = conferred;
          changed = true;
        }
      }
    }
  }
  return level;
}

// The person whose rating gave `id` its level, so a level can be explained.
export function trustedThrough(ratings, level, id) {
  if (!(level[id] > 0)) return null;
  return (
    Object.keys(ratings)
      .filter((rater) => rater !== id && Math.min(ratings[rater][id] || 0, level[rater] - 1) === level[id])
      .sort((a, b) => level[b] - level[a] || a.localeCompare(b))[0] ?? null
  );
}

// Reviews of one design, weighted by the viewer's own trust. A person the
// viewer has no path to counts for nothing, and nobody is hidden.
export function weighReviews(level, designKey, viewer) {
  const totals = { good: 0, problem: 0 };
  for (const person of PEOPLE) {
    if (person.id !== viewer) totals[person.reviews[designKey]] += level[person.id] || 0;
  }
  return totals;
}

// The votes, one each, and what the people the viewer trusts chose, each as
// heavy as the viewer's trust in them. The second never changes the first.
export function readVotes(votes, level, viewer) {
  const [plain, trusted] = [new Map(), new Map()];
  for (const [person, choice] of Object.entries(votes)) {
    plain.set(choice, (plain.get(choice) ?? 0) + 1);
    if (person !== viewer && level[person] > 0) trusted.set(choice, (trusted.get(choice) ?? 0) + level[person]);
  }
  const sorted = (counts) => [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return { plain: sorted(plain), trusted: sorted(trusted) };
}

// Saved choices are data from storage: keep only known people and 1 to 4.
export function parseChoices(text) {
  try {
    const saved = JSON.parse(text) || {};
    return Object.fromEntries(
      PEOPLE.map(({ id }) => [id, saved[id]]).filter(([, v]) => Number.isInteger(v) && v > 0 && v < TRUST_MAX),
    );
  } catch {
    return {};
  }
}
