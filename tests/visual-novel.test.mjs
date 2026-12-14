import assert from "node:assert/strict";
import { accessSync } from "node:fs";
import test from "node:test";
import { read, start, turn } from "../assets/vn/story.mjs";

function* routes(state = start, previous = []) {
  assert.ok(!previous.some(step => step.id === state.id), "loop before the ending: " + state.id);
  const page = read(state);
  const steps = [...previous, { ...state, ...page }];
  if (state.id === "end") {
    yield steps;
    return;
  }
  assert.ok(page.choices.length, "stranded at " + state.id);
  for (const choice of page.choices) yield* routes(turn(state, choice), steps);
}

test("every route through the visit leads to a refusal, the call and a fresh start", () => {
  const paths = new Set();
  for (const route of routes()) {
    const prints = route.map(page => page.print);
    for (const print of prints) accessSync(new URL("../assets/vn/" + print + ".webp", import.meta.url));
    assert.ok(prints.includes("refusal"));
    assert.ok(prints.indexOf("frost") > prints.indexOf("refusal"));
    const end = route.at(-1);
    assert.deepEqual(turn(end, end.choices[0]), start);
    paths.add(route.map(step => step.id).join("/"));
  }
  // Three approaches, three at the door, four in the room and two ways to say no.
  assert.equal(paths.size, 3 * 3 * 4 * 2);
});

test("the reflection follows the choice in the room and persists until you turn round", () => {
  for (const route of routes()) {
    const prints = route.map(page => page.print);
    const expected = prints.includes("acceptance") ? "occupied"
      : prints.includes("shelf") ? "open" : "glass";
    const window = route.filter(page => page.heading === "The Glass");
    assert.deepEqual(window.map(page => page.print), [expected, expected]);
  }
});
