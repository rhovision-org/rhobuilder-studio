// The trust panel: whose word counts for one person. It has two uses: the
// people who checked the booking example, and everybody in a design with a part
// for ratings. Groups are listed like anybody else. The model is src/trust.js. Every reading is one viewer's own.

import {
  PEOPLE, SAMPLE_RATINGS, TRUST_KEY, TRUST_WORDS, YOU, parseChoices, readVotes, trustLevels, trustedThrough, weighReviews,
} from "./trust.js";

const $ = (id) => document.getElementById(id);
const choices = { trust: {}, save: () => {} };
const viewers = { reviewers: YOU, people: null };
let redraw = () => {};

export function setUpTrust(saved) {
  choices.trust = parseChoices(saved.get(TRUST_KEY));
  choices.save = () => saved.set(TRUST_KEY, JSON.stringify(choices.trust));
}

// designKey is "faulty" or "safe": the two states the sample people have reviewed.
export function renderReviewers(level, designKey) {
  const simple = level === "simple";
  if (simple) viewers.reviewers = YOU; // Simple has no viewer picker
  redraw = () => renderReviewers(level, designKey);
  draw({
    simple,
    pick: !simple,
    use: "reviewers",
    title: "Who do you trust to check this?",
    caption: "You choose. Nobody is chosen for you, and trust passes on through the people you pick, getting smaller each time.",
    note: "These people and the bot are made up. Your choices stay in this browser. Opinions never change what the test run shows.",
    people: [{ id: YOU, name: "You" }, ...PEOPLE.map(({ id, name, reviews }) =>
      ({ id, name, says: reviews[designKey] === "good" ? "says it is fine" : "says there is a problem" }))],
    ratings: { ...SAMPLE_RATINGS, [YOU]: choices.trust },
    rate: (viewer) => viewer === YOU && ((id, value) => {
      if (value) choices.trust[id] = value;
      else delete choices.trust[id];
      choices.save();
      redraw();
    }),
    result(levels, viewer, name) {
      const { good, problem } = weighReviews(levels, designKey, viewer);
      const mine = viewer === YOU;
      if (good + problem === 0) return mine ? "You have not chosen anyone yet, so no opinion counts for you." : "No opinion counts from here.";
      const whose = mine ? "The people you trust" : `Those ${name} trusts`;
      const verdict = good === problem ? `${whose} are split.` : `${whose} mostly say ${good > problem ? "it is fine" : "there is a problem"}.`;
      return simple ? verdict : `${verdict} Fine ${good}, problem ${problem}.`;
    },
  });
}

// `votes` is each one's choice, or null without a vote. `ratings` is who rated whom, both as the
// contracts keep them. rate(person, whom, value) asks the contract to change one.
export function renderPeople(level, { people, votes, ratings, rate }) {
  const simple = level === "simple";
  redraw = () => renderPeople(level, { people, votes, ratings, rate });
  if (!people.some(({ id }) => id === viewers.people)) viewers.people = people[0].id;
  const say = (counts) => counts.map(([choice, count]) => `${choice} ${count}`).join(", ");
  draw({
    simple,
    pick: true,
    use: "people",
    title: "Who trusts whom?",
    caption: `Anyone can rate anyone, at any time. A person, a group or organization, and a federation of them all count as one here, and trust works the same for each.${
      votes ? " A rating never changes the vote: one vote each." : ""}`,
    note: "The ratings are kept by the trust part, which rholo's interpreter runs in this page. Anyone can read them.",
    people: people.map((person) => ({
      ...person, says: !votes ? "" : Object.hasOwn(votes, person.id) ? `chose “${votes[person.id]}”` : "has not voted",
    })),
    ratings,
    rate: (viewer) => (id, value) => rate(viewer, id, value),
    result(levels, viewer, name) {
      if (!votes) {
        const reached = people.filter(({ id }) => id !== viewer && levels[id] > 0);
        const chosen = reached.filter(({ id }) => trustedThrough(ratings, levels, id) === viewer);
        const others = reached.filter((person) => !chosen.includes(person));
        const list = (some) => some.map((person) => person.name).join(", ");
        if (!reached.length) return `${name} trusts nobody yet.`;
        return `${name} trusts ${list(chosen)}${others.length ? `, and through them ${list(others)}` : ""}.`;
      }
      const { plain, trusted } = readVotes(votes, levels, viewer);
      if (!plain.length) return "Nobody has voted yet. Press Play.";
      const count = `The count, one vote each: ${say(plain)}.`;
      if (!trusted.length) return `${count} Nobody ${name} trusts has voted.`;
      const tied = trusted.length > 1 && trusted[0][1] === trusted[1][1];
      const verdict = tied ? "are split" : trusted.length > 1 ? `mostly chose “${trusted[0][0]}”` : `chose “${trusted[0][0]}”`;
      return `${count} Those ${name} trusts ${verdict}.${simple ? "" : ` By trust: ${say(trusted)}.`}`;
    },
  });
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function draw({ simple, pick, use, title, caption, note, people, ratings, rate, result }) {
  $("trust-title").textContent = title;
  $("trust-caption").textContent = caption;
  $("trust-note").textContent = note;
  $("trust-viewer-label").hidden = !pick;
  const viewer = viewers[use];
  const nameOf = (id) => people.find((person) => person.id === id)?.name ?? id;
  $("trust-viewer").replaceChildren(...people.map(({ id, name }) => new Option(name, id, false, id === viewer)));
  $("trust-viewer").onchange = (event) => {
    viewers[use] = event.target.value;
    redraw();
  };
  const level = trustLevels(ratings, [viewer]);
  const set = rate(viewer);
  const you = viewer === YOU;
  const list = $("trust-list");
  // Redrawing replaces the control in use, so put the focus back on it.
  const focused = list.contains(document.activeElement) ? document.activeElement.dataset.person : null;
  list.replaceChildren(...people.filter(({ id }) => id !== viewer).map((person) => {
    const through = trustedThrough(ratings, level, person.id);
    const why = through === null
      ? you ? "You have no link to them." : `${nameOf(viewer)} has no link to them.`
      : through === viewer
        ? you ? "You chose them." : `${nameOf(viewer)} chose them.`
        : `Trusted through ${nameOf(through)}.`;
    const item = document.createElement("li");
    item.className = `trust-person${level[person.id] ? " known" : ""}`;
    item.innerHTML = `
      <span class="role-avatar">${escapeHtml(person.name.match(/\d+$/)?.[0] ?? person.name[0])}</span>
      <div><strong>${escapeHtml(person.name)}</strong> ${escapeHtml(person.says)}<br><small>${escapeHtml(why)}${
        simple ? "" : ` Level ${level[person.id] ?? 0}.`
      }</small></div>
    `;
    if (set) item.append(trustControl(person, ratings[viewer]?.[person.id] || 0, simple, you, set));
    return item;
  }));
  if (focused) list.querySelector(`[data-person="${CSS.escape(focused)}"]`)?.focus();
  $("trust-result").textContent = result(level, viewer, nameOf(viewer));
}

// Simple: one button. Advanced and Expert: how much, from 0 to 4.
function trustControl(person, value, simple, you, set) {
  const control = document.createElement(simple ? "button" : "select");
  control.dataset.person = person.id;
  if (simple) {
    control.type = "button";
    control.className = `button small${value ? " primary" : ""}`;
    control.textContent = value ? (you ? "I trust them" : "Trusted") : "Trust";
    control.setAttribute("aria-pressed", String(value > 0));
    control.setAttribute("aria-label", `Trust ${person.name}`);
    control.addEventListener("click", () => set(person.id, value ? 0 : TRUST_WORDS.length - 1));
  } else {
    control.setAttribute("aria-label", `How much to trust ${person.name}`);
    TRUST_WORDS.forEach((word, index) => control.append(new Option(`${index} · ${word}`, index, false, index === value)));
    control.addEventListener("change", () => set(person.id, Number(control.value)));
  }
  return control;
}
