// The trust panel: who you trust to check the booking example. The model is src/trust.js.

import {
  PEOPLE, SAMPLE_RATINGS, TRUST_KEY, TRUST_WORDS, YOU, parseChoices, trustLevels, trustedThrough, weighReviews,
} from "./trust.js";

const $ = (id) => document.getElementById(id);
const view = { trust: {}, viewer: YOU, level: "simple", designKey: "faulty", save: () => {} };

export function setUpTrust(saved) {
  view.trust = parseChoices(saved.get(TRUST_KEY));
  view.save = () => saved.set(TRUST_KEY, JSON.stringify(view.trust));
  $("trust-viewer").append(...[YOU, ...PEOPLE.map(({ id }) => id)].map((id) => new Option(personName(id), id)));
  $("trust-viewer").addEventListener("change", (event) => {
    view.viewer = event.target.value;
    draw();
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

// designKey is "faulty" or "safe": the two states the sample people have reviewed.
export function renderTrust(level, designKey) {
  Object.assign(view, { level, designKey });
  if (level === "simple") view.viewer = $("trust-viewer").value = YOU; // Simple has no viewer picker
  draw();
}

function personName(id) {
  return id === YOU ? "You" : PEOPLE.find((person) => person.id === id).name;
}

function draw() {
  const viewer = view.viewer;
  const ratings = { ...SAMPLE_RATINGS, [YOU]: view.trust };
  const level = trustLevels(ratings, [viewer]);
  const mine = viewer === YOU;
  const simple = view.level === "simple";
  const list = $("trust-list");
  // Redrawing replaces the control in use, so put the focus back on it.
  const focused = list.contains(document.activeElement) ? document.activeElement.dataset.person : null;
  list.textContent = "";
  for (const person of PEOPLE) {
    if (person.id === viewer) continue;
    const through = trustedThrough(ratings, level, person.id);
    const why = through === null
      ? mine ? "You have no link to them." : `${personName(viewer)} has no link to them.`
      : through === viewer
        ? mine ? "You chose them." : `${personName(viewer)} chose them.`
        : `Trusted through ${personName(through)}.`;
    const review = person.reviews[view.designKey] === "good" ? "says it is fine" : "says there is a problem";
    const item = document.createElement("li");
    item.className = `trust-person${level[person.id] ? " known" : ""}`;
    item.innerHTML = `
      <span class="role-avatar">${escapeHtml(person.name[0])}</span>
      <div><strong>${escapeHtml(person.name)}</strong> ${review}<br><small>${escapeHtml(why)}${
        simple ? "" : ` Level ${level[person.id]}.`
      }</small></div>
    `;
    if (mine) item.append(trustControl(person, simple));
    list.append(item);
  }
  if (focused) list.querySelector(`[data-person="${focused}"]`)?.focus();

  const { good, problem } = weighReviews(level, view.designKey, viewer);
  const whose = mine ? "The people you trust" : `The people ${personName(viewer)} trusts`;
  const verdict =
    good + problem === 0
      ? mine ? "You have not chosen anyone yet, so no opinion counts for you." : "No opinion counts from here."
      : good === problem
        ? `${whose} are split.`
        : `${whose} mostly say ${good > problem ? "it is fine" : "there is a problem"}.`;
  $("trust-result").textContent = simple || good + problem === 0 ? verdict : `${verdict} Fine ${good}, problem ${problem}.`;
}

// Simple: one button. Advanced and Expert: how much, from 0 to 4.
function trustControl(person, simple) {
  const value = view.trust[person.id] || 0;
  const control = document.createElement(simple ? "button" : "select");
  control.dataset.person = person.id;
  if (simple) {
    control.type = "button";
    control.className = `button small${value ? " primary" : ""}`;
    control.textContent = value ? "I trust them" : "Trust";
    control.setAttribute("aria-pressed", String(value > 0));
    control.setAttribute("aria-label", `Trust ${person.name}`);
    control.addEventListener("click", () => setTrust(person.id, value ? 0 : TRUST_WORDS.length - 1));
  } else {
    control.setAttribute("aria-label", `How much you trust ${person.name}`);
    TRUST_WORDS.forEach((word, index) => control.append(new Option(`${index} · ${word}`, index, false, index === value)));
    control.addEventListener("change", () => setTrust(person.id, Number(control.value)));
  }
  return control;
}

function setTrust(id, value) {
  if (value) view.trust[id] = value;
  else delete view.trust[id];
  view.save();
  draw();
}
