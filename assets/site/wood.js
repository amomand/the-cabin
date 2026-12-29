// Walk through the painted wood as the page scrolls. Each layer stands at a
// depth, and the camera moves among them, so near trunks pass and far ones
// barely stir. One tree has no depth. It keeps pace with the reader, and it only
// changes place while it is out of sight.
(function () {
  const wood = document.querySelector(".wood");
  const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const tall = window.matchMedia("(max-aspect-ratio: 4/5)");

  const LIGHT = 8;
  const walks = {
    // Forward, past every trunk, to the door.
    home: { steps: 1.4, camera: p => ({ forward: 1.75 * p, across: 0 }) },
    // Sideways, until something stands between the reader and the window.
    elli: { steps: 0.75, camera: p => ({ forward: 0, across: 0.62 * p }) },
    // A few paces, and no further.
    nika: { steps: 0.6, camera: p => ({ forward: 0.6 * p, across: 0 }) },
  };
  const walk = walks[wood.dataset.walk];

  // Where the other tree stands, as [offset from the light, width], in turn.
  const places = {
    home: { wide: [[-30.7, 1], [-28.5, 1.4], [-24, 1.75]], tall: [[7.2, 0.5], [6, 0.75], [4.5, 0.95]] },
    elli: { wide: [[-30, 1.5], [-26, 1.7]], tall: [[-9, 0.6], [-8, 0.8]] },
    nika: { wide: [[-30.7, 1], [-29, 1.3]], tall: [[7.2, 0.5], [6, 0.7]] },
  }[wood.dataset.walk];

  const layers = [...wood.querySelectorAll("[data-depth]")].map(el => ({ el, depth: +el.dataset.depth }));
  const other = wood.querySelector(".other");
  const trees = wood.querySelector(".trees");
  const sign = wood.querySelector(".sign");
  const point = wood.querySelector(".point");
  const dark = wood.querySelector(".dark");
  const screen = wood.querySelector(".t2");

  const clamp = x => Math.min(1, Math.max(0, x));
  const ease = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };

  let place = 0;
  let passed = false;
  let left = false;
  let at = null;
  let frame = 0;
  let breadth = 0;
  let height = 1;

  function progress() {
    return clamp(window.scrollY / (walk.steps * height));
  }

  function standOther() {
    const spots = tall.matches ? places.tall : places.wide;
    const [x, width] = spots[Math.min(place, spots.length - 1)];
    other.style.transform = `translateX(${x}%) scale(${width}, ${Math.max(1, width)})`;
  }

  function moveOther() {
    place += 1;
    other.classList.add("here");
    standOther();
  }

  function draw(p) {
    const { forward, across } = walk.camera(p);
    for (const layer of layers) {
      const gap = layer.depth - forward;
      const scale = gap > 0.3 ? layer.depth / gap : 0;
      layer.el.style.visibility = scale ? "" : "hidden";
      const x = layer.shift + (across / layer.depth) * 100;
      if (scale) layer.el.style.transform = `scale(${scale.toFixed(4)}) translateX(${x.toFixed(3)}%)`;
      if (layer.el === screen && !tall.matches && walk === walks.home) {
        // The nearest trunk on that side wholly hides the other tree here.
        if (!passed && scale > 1.45) { passed = true; moveOther(); }
      }
    }
    const near = LIGHT / (LIGHT - forward);
    if (p) sign.style.animation = "none"; // or its fade in would hide the fade out
    if (walk === walks.home) {
      sign.style.transform = `translate(-50%, -50%) scale(${near.toFixed(4)})`;
      // Every tree stays outside. The room covers even the late arrivals.
      const indoors = ease(0.66, 0.96, p);
      dark.style.opacity = indoors;
      trees.style.visibility = indoors === 1 ? "hidden" : "";
      sign.style.opacity = 1 - ease(0.62, 0.86, p);
    } else {
      sign.style.opacity = 1 - ease(0.35, 0.95, p);
      point.style.transform = `translate(calc(-50% + ${((across / LIGHT) * breadth).toFixed(1)}px), -50%) scale(${near.toFixed(4)})`;
    }
    // Keep keyboard focus available to bring the links back, but no ghost taps.
    sign.style.pointerEvents = sign.style.opacity === "0" ? "none" : "";
  }

  function tick() {
    const target = progress();
    at += (target - at) * 0.16;
    if (Math.abs(target - at) < 0.0004) at = target;
    draw(at);
    frame = at === target ? 0 : requestAnimationFrame(tick);
  }

  function onScroll() {
    if (!frame) frame = requestAnimationFrame(tick);
  }

  function measure() {
    breadth = wood.querySelector(".frame").offsetWidth;
    height = wood.querySelector(".stage").offsetHeight; // steady while a phone's toolbar slides
    for (const layer of layers) {
      layer.shift = parseFloat(getComputedStyle(layer.el).getPropertyValue("--shift")) || 0;
    }
    standOther();
    draw(at);
  }

  const unseen = new IntersectionObserver(([entry]) => {
    if (!entry.isIntersecting) left = true;
    else if (left) { left = false; moveOther(); }
  });

  function start() {
    wood.classList.add("walking");
    height = wood.querySelector(".stage").offsetHeight;
    at = progress();
    passed = false;
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", measure);
    unseen.observe(wood.querySelector(".stage"));
    measure();
  }

  function stop() {
    wood.classList.remove("walking");
    window.removeEventListener("scroll", onScroll);
    window.removeEventListener("resize", measure);
    unseen.disconnect();
    cancelAnimationFrame(frame);
    frame = 0;
    for (const el of [...layers.map(layer => layer.el), trees, other, sign, point, dark]) el?.removeAttribute("style");
  }

  // A link reached by keyboard after the walk has faded brings the reader back to it.
  sign.addEventListener("focusin", () => {
    if (wood.classList.contains("walking") && progress() > 0.5) window.scrollTo(0, 0);
  });

  motion.addEventListener("change", () => (motion.matches ? stop() : start()));
  if (!motion.matches) start();
})();
