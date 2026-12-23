// The three levels of detail, using the names and rules of quantum-os
// (docs/experience-tiers.md): Simple, Advanced, Expert.
//
// A level is a DISPLAY setting for one browser, never a rank or a permission.
// Anyone may choose any level. Trust is a separate thing, given by people
// (see trust.js), and it does not unlock a level.

export const LEVELS = [
  { id: "simple", label: "Simple", blurb: "For everyone, a child included: watch the process run, in plain words." },
  { id: "advanced", label: "Advanced", blurb: "For people shaping a design together: draw it, run it, check it." },
  { id: "expert", label: "Expert", blurb: "For those leading a build: adds pinned versions, connection kinds and demo gates." },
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
