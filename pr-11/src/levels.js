// The three levels of detail, using the names and rules of quantum-os
// (docs/experience-tiers.md): Simple, Advanced, Expert.
//
// A level is a DISPLAY setting for one browser, never a rank or a permission.
// Anyone may choose any level. Trust is a separate thing, given by people
// (see trust.js), and it does not unlock a level.

export const LEVELS = [
  { id: "simple", label: "Simple", blurb: "For everyone, a child included: a story and three buttons." },
  { id: "advanced", label: "Advanced", blurb: "For people shaping a design together: the graph, races and trace." },
  { id: "expert", label: "Expert", blurb: "For those leading a build: pinned components, gates and edge filters." },
];
export const DEFAULT_LEVEL = "simple";
export const LEVEL_KEY = "vrb-level";

const isLevel = (value) => LEVELS.some((level) => level.id === value);

// A link may open the page at a level for that visit; otherwise the saved
// choice applies, and a new browser starts Simple.
export function chooseLevel(requested, saved) {
  if (isLevel(requested)) return requested;
  if (isLevel(saved)) return saved;
  return DEFAULT_LEVEL;
}

const other = (guest) => (guest === "A" ? "B" : "A");

// Plain words for the last thing that happened. Same simulation, no jargon.
export function story(sim) {
  const last = sim.trace.at(-1);
  if (!last) {
    return sim.mode === "owner-mediated"
      ? "This time a helper looks after the seat. Press Play."
      : "Two guests want the same seat, and there is only one. Press Play.";
  }
  const [who, action] = last.event.split(".");
  const guest = last.actor === "owner" ? action.slice(-1) : who;
  switch (last.kind) {
    case "check":
      return sim.guests[other(guest)].checked
        ? `Guest ${guest} looks too. The seat still looks free.`
        : `Guest ${guest} looks at the seat. It is free.`;
    case "reserve":
      return sim.guests[other(guest)].booked
        ? `Oops! Guest ${guest} takes the seat too. Two guests were promised one seat.`
        : `Guest ${guest} takes the seat.`;
    case "request":
      return `Guest ${guest} asks the helper for the seat.`;
    case "grant":
      return `The helper gives the seat to Guest ${guest}.`;
    case "refuse":
      return `It works! The helper tells Guest ${guest} the seat is taken, so nobody gets a broken promise.`;
    default:
      return last.text;
  }
}
