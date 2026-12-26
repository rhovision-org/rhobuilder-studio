// The Help menu and the panel it opens. The words are in src/help-topics.js.
// It stands on its own: it finds the page's own buttons and never changes a drawing.

import { GROUPS, TOPICS } from "./help-topics.js";
import { LEVELS } from "./levels.js";

const $ = (id) => document.getElementById(id);

function h(tag, props = {}, ...children) {
  const element = Object.assign(document.createElement(tag), props);
  element.append(...children.flat().filter((child) => child || child === 0));
  return element;
}

// "Press **Play**." with the name in bold.
const words = (text) => text.split("**").map((part, index) => (index % 2 ? h("strong", {}, part) : part));

const outside = (text, href) => h("a", { href, target: "_blank", rel: "noopener" }, text);
const button = (text, onclick, className = "text-button") => h("button", { type: "button", className, onclick }, text);

const now = () => document.documentElement.dataset.level;
const rank = (level) => LEVELS.findIndex(({ id }) => id === level);
const labelOf = (level) => LEVELS[rank(level)].label;

// The level a place on the page needs, when the level now hides it.
function levelFor(target) {
  const needed = target.closest("[data-level-min]")?.dataset.levelMin;
  return needed && rank(needed) > rank(now()) ? needed : null;
}

// The page's own switch does the work, so the choice is kept as always. It
// takes the focus, which belongs back in the panel.
function switchTo(level) {
  const before = document.activeElement;
  $("level-switch").children[rank(level)].click();
  before.focus({ preventScroll: true });
}

let relabel = []; // what to say again when the level changes
let marked = null;
let timer = null;

function unmark() {
  clearTimeout(timer);
  marked?.classList.remove("help-target");
  marked = null;
}

function showMe(selector, answer) {
  const target = document.querySelector(selector);
  const level = levelFor(target);
  if (level) switchTo(level);
  unmark();
  if (!target.getClientRects().length) {
    answer.textContent = selector.startsWith("#trust") ? "This is there in the seat examples, and in any drawing with trust in it." : "This is not there right now. It appears when it is needed.";
    return;
  }
  answer.textContent = level ? `Switched to ${labelOf(level)}.` : "";
  marked = target;
  target.classList.add("help-target");
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  // Something taller than the window is shown from its top.
  target.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: target.offsetHeight > window.innerHeight / 3 ? "start" : "center" });
  timer = setTimeout(unmark, 5000);
}

function drawStep({ text, show, code }) {
  const answer = h("span", { className: "help-answer" });
  answer.setAttribute("role", "status");
  const find = show && button("Show me", () => showMe(show, answer));
  if (show) {
    relabel.push(() => {
      const level = levelFor(document.querySelector(show));
      find.textContent = level ? `Show me in ${labelOf(level)}` : "Show me";
    });
  }
  return h("li", {}, h("p", {}, words(text)),
    code && h("pre", { tabIndex: 0 }, code),
    show && h("p", { className: "help-show" }, find, " ", answer));
}

function draw(id) {
  const { title, intro, level, steps, list, note, more, then } = TOPICS[id];
  relabel = [];
  const change = level && h("p", {}, button(`Switch to ${labelOf(level)}`, () => {
    switchTo(level);
    $("help-title").focus({ preventScroll: true });
  }, "button small"));
  if (change) relabel.push(() => { change.hidden = level === now(); });
  $("help-panel").replaceChildren(
    h("div", { className: "help-head" }, h("h2", { id: "help-title", tabIndex: -1 }, title),
      button("Close", close, "button small ghost")),
    h("div", { className: "help-body" },
      h("p", {}, words(intro)),
      change,
      h("ol", {}, steps.map(drawStep)),
      ...(list ? [h("h3", {}, list[0]), h("ul", {}, list[1].map((text) => h("li", {}, words(text))))] : []),
      note && h("p", { className: "help-note" }, words(note)),
      more && h("p", {}, outside(more[0], more[1])),
      h("h3", {}, "Next"),
      h("ul", { className: "help-next" }, then.map((id) => h("li", {}, button(TOPICS[id].title, () => openTopic(id)))))));
  for (const say of relabel) say();
}

function openTopic(id) {
  toggleMenu(false);
  $("help-panel").hidden = false;
  document.documentElement.classList.add("help-open");
  draw(id);
  $("help-panel").scrollTop = 0;
  $("help-title").focus({ preventScroll: true });
}

function close() {
  unmark();
  $("help-panel").hidden = true;
  document.documentElement.classList.remove("help-open");
  $("help").focus({ preventScroll: true });
}

function toggleMenu(show) {
  $("help-menu").hidden = !show;
  $("help").setAttribute("aria-expanded", String(show));
}

export function setUpHelp() {
  $("help-menu").append(...GROUPS.map(({ title, topics }) => h("div", {},
    h("h2", {}, title), h("ul", {}, topics.map((id) => h("li", {}, button(TOPICS[id].title, () => openTopic(id), "")))))));
  $("help").onclick = () => toggleMenu($("help-menu").hidden);
  document.addEventListener("click", (event) => {
    if (!event.target.closest(".help")) toggleMenu(false);
  });
  $("help-menu").parentElement.addEventListener("focusout", (event) => {
    if (event.relatedTarget && !event.relatedTarget.closest(".help")) toggleMenu(false);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (!$("help-menu").hidden) {
      toggleMenu(false);
      $("help").focus();
    } else if (event.target.closest("#help-panel")) close();
  });
  new MutationObserver(() => { for (const say of relabel) say(); })
    .observe(document.documentElement, { attributeFilter: ["data-level"] });
  const asked = new URLSearchParams(window.location.search).get("help");
  if (Object.hasOwn(TOPICS, asked ?? "")) openTopic(asked);
}
