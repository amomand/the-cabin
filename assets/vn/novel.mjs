import { read, start, turn } from "./story.mjs";

const heading = document.querySelector("h1");
const image = document.querySelector("#print");
const closeup = document.querySelector("dialog");
const prose = document.querySelector("#prose");
const choices = document.querySelector("#choices");
const template = document.querySelector("#choice");
const restart = document.querySelector("#restart");
const debug = document.querySelector("#debug");

const descriptions = {
  road: image.alt,
  car: "Through the windscreen, a white square of window and a line of light at the door.",
  door: "A red thread hangs from a splinter in the jamb. Light spills across the step.",
  camera: "The green light on the camera shines above the frosted bracken.",
  room: "A loop of bentwood against the dark doorway. Red thread trails from the chair towards you.",
  acceptance: "Firelight picks out the weave of the coat. The thread is taut across the chair back. Shadows on the floor end in spruce tips.",
  checked: "A table set for one, a kettle and three chairs in narrow bars of light. The thread lies slack on the boards.",
  border: "Firelight stops in a straight line across the floor. Below the seat, the thread bends sharply towards the stove.",
  shelf: "Two pale bands on the spine of a closed green book. A frayed red thread hangs over the shelf.",
  glass: "Bare birches show through the room in the glass. Beyond the empty chairs a long run of floorboards leads to a distant lamp.",
  occupied: "In the glass, a woman in the bentwood chair leans forward, hands on her knees. A birch trunk shows through her back.",
  open: "High above the empty chair, the green book stands open. A red thread hangs from between the pages.",
  refusal: "A broken thread hangs from the pale curve of the chair. Birch trunks in the window and a glint on the kettle handle.",
  shut: "The strip of light is gone. A speck of light in the keyhole.",
  kitchen: "A white mug of black coffee, a phone and a folded till receipt. A trace of frost in the corner of the window.",
  frost: "Between the fronds of frost on the black glass, rows of tiny spruces.",
  snow: "The kitchen light is off. Snow falls beyond the frost. Only the mug and receipt are left on the table."
};

const source = print => "assets/vn/" + print + ".webp";
debug.hidden = !new URLSearchParams(location.search).has("debug");

function show(state) {
  const page = read(state);
  const cover = state.id === "title" || state.id === "end";
  restart.hidden = cover;
  document.querySelector("#book").hidden = cover;
  heading.textContent = page.heading;
  image.alt = descriptions[page.print];
  if (image.getAttribute("src") !== source(page.print)) image.src = source(page.print);

  prose.replaceChildren(...page.paragraphs.map(text => {
    const paragraph = document.createElement("p");
    paragraph.textContent = text;
    return paragraph;
  }));

  // Fetch only the prints that could follow this page.
  const nextPrints = new Set();
  choices.replaceChildren(...page.choices.map(choice => {
    const button = template.content.firstElementChild.cloneNode(true);
    const next = turn(state, choice);
    nextPrints.add(read(next).print);
    button.querySelector("span").textContent = choice.label;
    button.addEventListener("click", () => show(next));
    return button;
  }));
  nextPrints.delete(page.print);
  for (const print of nextPrints) {
    const preview = new Image();
    preview.fetchPriority = "low";
    preview.src = source(print);
  }

  debug.textContent = JSON.stringify(state, null, 2);
  window.scrollTo(0, 0);
  heading.focus({ preventScroll: true });
}

restart.addEventListener("click", () => show(start));
document.querySelector("#enlarge").addEventListener("click", () => {
  const copy = image.cloneNode();
  copy.id = "detail";
  closeup.querySelector("button").replaceChildren(copy);
  closeup.showModal();
  closeup.scrollLeft = (closeup.scrollWidth - closeup.clientWidth) / 2;
  closeup.scrollTop = (closeup.scrollHeight - closeup.clientHeight) / 2;
});
closeup.addEventListener("click", () => closeup.close());

document.addEventListener("keydown", event => {
  if (closeup.open || event.altKey || event.metaKey || event.ctrlKey) return;
  if (event.key.toLowerCase() === "d" && !event.repeat) debug.hidden = !debug.hidden;
  if (event.shiftKey) return;

  const buttons = [...choices.children];
  // On a short screen, let the reader scroll through the prose before
  // the arrows select a choice or Space turns the page.
  const index = buttons.indexOf(document.activeElement);
  if (event.key === "ArrowUp" && index <= 0 && window.scrollY > 0) {
    if (index === 0) heading.focus({ preventScroll: true });
    return;
  }
  if (index < 0 && ["ArrowUp", "ArrowDown", " "].includes(event.key) &&
      choices.getBoundingClientRect().bottom > window.innerHeight) return;

  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    const step = event.key === "ArrowDown" ? 1 : -1;
    const from = index < 0 && step < 0 ? 0 : index;
    buttons[(from + step + buttons.length) % buttons.length].focus();
  } else if (!event.repeat && /^[1-9]$/.test(event.key)) {
    buttons[Number(event.key) - 1]?.click();
  } else if ((event.key === "Enter" || event.key === " ") &&
             !event.target.closest("button, a") && buttons.length === 1) {
    event.preventDefault();
    if (!event.repeat) buttons[0].click();
  }
});

show(start);
