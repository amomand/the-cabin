(function () {
  const WS_URL = location.hostname === "127.0.0.1" || location.hostname === "localhost"
    ? "ws://127.0.0.1:8080/ws"
    : "wss://the-cabin-api.fly.dev/ws";

  const opening = document.getElementById("opening");
  const voice = document.getElementById("voice");
  const output   = document.getElementById("output");
  const inputArea = document.getElementById("input-area");
  const inputEl  = document.getElementById("input");
  const inputPfx = document.getElementById("input-prefix");
  const connDot  = document.getElementById("conn-dot");
  const connText = document.getElementById("conn-text");

  let ws = null;
  let mode = "connecting"; // "connecting" | "keypress" | "input" | "ended"

  const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  motion.addEventListener("change", () => {
    if (motion.matches && opening.className === "playing") revealOpening();
  });

  // Only the first server frame gets the painting. Later keypress frames
  // (map, cutscenes and so on) stay in the ordinary transcript.
  function showOpening(lines) {
    for (const line of lines.join("\n").split("\n")) {
      const span = document.createElement("span");
      span.textContent = line.replaceAll("'", "’");
      voice.appendChild(span);
    }
    mode = "keypress";
    opening.hidden = false;
    const road = opening.querySelector("img");
    road.decode().then(() => {
      if (!opening.className) opening.className = motion.matches ? "still" : "playing";
    }, revealOpening);
  }

  function revealOpening() {
    opening.querySelector("i").textContent = "Open your eyes.";
    opening.className = "revealed";
  }

  opening.addEventListener("animationend", (event) => {
    if (event.target === voice.lastElementChild) revealOpening();
  });

  function setStatus(state, text) {
    connDot.className = "dot " + state;
    connText.textContent = text;
  }

  function scrollToBottom() {
    requestAnimationFrame(() => {
      const last = output.lastElementChild;
      if (last) {
        last.scrollIntoView({ behavior: motion.matches ? "auto" : "smooth", block: "end" });
      } else {
        output.scrollTop = output.scrollHeight;
      }
    });
  }

  function addBlock(text, cls, delayMs) {
    const el = document.createElement("div");
    el.className = "block" + (cls ? " " + cls : "");
    el.textContent = text;
    if (delayMs) el.style.animationDelay = delayMs + "ms";
    output.appendChild(el);
  }

  function clearOutput() {
    output.innerHTML = "";
  }

  function renderFrame(data) {
    if (opening.isConnected) {
      if (opening.hidden && data.wait_for_key && !data.game_over) {
        showOpening(data.lines);
        return;
      }
      opening.remove();
    }
    if (data.clear) {
      clearOutput();
    }
    const firstNewBlockIndex = output.children.length;

    // Render lines with smart styling. New blocks fade in with a small
    // stagger so the text arrives rather than printing all at once; the
    // delay is capped so long rooms never feel slow.
    const lines = data.lines || [];
    let delay = 0;
    const nextDelay = () => {
      const d = delay;
      delay = Math.min(delay + 110, 900);
      return d;
    };
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];

      // A dashed underline marks a room title.
      if (i + 1 < lines.length && /^-{3,}$/.test(lines[i + 1])) {
        addBlock(line, "room-title", nextDelay());
        i += 2;
        continue;
      }

      // Keep authored scene boundaries, without wrapping the text asset's
      // fixed-width rule on a narrower or proportional-font display.
      if (/^─{3,}$/.test(line.trim())) {
        addBlock("", "separator", nextDelay());
        i++;
        continue;
      }

      // Status line
      if (/^Health:\s*\d+/.test(line)) {
        addBlock(line, "status", nextDelay());
        i++;
        continue;
      }

      // "What would you like to do?"
      if (/what would you like/i.test(line)) {
        addBlock(line, "prompt-text", nextDelay());
        i++;
        continue;
      }

      // The last italic line on a waiting overlay is its dismissal cue.
      if (data.wait_for_key && i === lines.length - 1 && /^\*.*\*$/.test(line.trim())) {
        const hint = document.createElement("div");
        hint.className = "keypress-hint";
        hint.textContent = line.trim().replace(/^\*|\*$/g, "");
        if (!motion.matches) {
          const d = nextDelay();
          hint.style.animation = "arrive 0.5s ease " + d + "ms both, pulse 2s ease-in-out " + (d + 500) + "ms infinite";
        }
        output.appendChild(hint);
        i++;
        continue;
      }

      // Italic markers
      if (/^\*.*\*$/.test(line.trim())) {
        addBlock(line.replace(/^\*|\*$/g, ""), "italic", nextDelay());
        i++;
        continue;
      }

      // Regular line (or blank); blank lines don't consume a stagger step
      addBlock(line, "", line.trim() === "" ? delay : nextDelay());
      i++;
    }

    // Determine interaction mode
    if (data.game_over) {
      mode = "ended";
      inputArea.classList.add("hidden");
    } else if (data.wait_for_key) {
      mode = "keypress";
      inputArea.classList.add("hidden");
    } else if (data.prompt) {
      mode = "input";
      inputPfx.textContent = data.prompt;
      inputArea.classList.remove("hidden");
      inputEl.value = "";
      inputEl.focus();
    } else {
      // Default: show input
      mode = "input";
      inputArea.classList.remove("hidden");
      inputEl.value = "";
      inputEl.focus();
    }

    // Begin each reply where it begins. A long scene must not arrive with
    // its opening paragraphs already above the viewport. Short replies
    // still settle at the bottom when there is no further content to scroll.
    const firstNewBlock = output.children[firstNewBlockIndex];
    if (firstNewBlock) {
      requestAnimationFrame(() => {
        firstNewBlock.scrollIntoView({ behavior: "auto", block: "start" });
      });
    }
  }

  function advance() {
    if (opening.isConnected && opening.className !== "revealed") {
      revealOpening();
      return;
    }
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: "keypress" }));
      // One keypress per frame: key auto-repeat or a double-tap must not
      // send again before the server's next frame flips the mode.
      mode = "connecting";
    }
  }

  function sendInput(text) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      // Echo the input
      addBlock("> " + text, "input-echo");
      scrollToBottom();
      ws.send(JSON.stringify({ type: "input", text: text }));
    }
  }

  function connect() {
    setStatus("", "reaching…");
    mode = "connecting";

    ws = new WebSocket(WS_URL);

    ws.onopen = function () {
      setStatus("connected", "listening");
    };

    ws.onmessage = function (ev) {
      let data;
      try {
        data = JSON.parse(ev.data);
      } catch (e) {
        return;
      }

      if (data.type === "error") {
        if (opening.isConnected) {
          opening.remove();
          mode = "keypress";
        }
        addBlock(data.message, "error");
        scrollToBottom();
        return;
      }

      if (data.type === "render") {
        renderFrame(data);
      }
    };

    ws.onclose = function () {
      opening.remove();
      setStatus("error", "silent");
      if (mode !== "ended") {
        addBlock("", "");
        addBlock("The thread thins. The room goes quiet.", "system");
        mode = "ended";
        inputArea.classList.add("hidden");
      }
    };

    ws.onerror = function () {
      setStatus("error", "silent");
    };
  }

  // Global key listener for keypress mode
  document.addEventListener("keydown", function (ev) {
    if (mode === "keypress") {
      if (ev.metaKey || ev.ctrlKey || ev.altKey || ev.key === "Tab" || ev.key === "Shift") return;
      ev.preventDefault();
      if (!ev.repeat) advance();
      return;
    }

    // Focus input if typing and not already focused
    if (mode === "input" && document.activeElement !== inputEl) {
      if (ev.key.length === 1 && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
        inputEl.focus();
      }
    }
  });

  // Click anywhere to focus input
  document.addEventListener("click", function () {
    if (mode === "input") {
      inputEl.focus();
    } else if (mode === "keypress") {
      advance();
    }
  });

  // Submit input on Enter
  inputEl.addEventListener("keydown", function (ev) {
    if (ev.key === "Enter") {
      ev.preventDefault();
      const text = inputEl.value.trim();
      if (text === "") return;
      sendInput(text);
      inputEl.value = "";
      inputArea.classList.add("hidden");
      mode = "connecting"; // wait for server response
    }
  });

  connect();
})();
