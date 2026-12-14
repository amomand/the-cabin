// Set the quotes before splitting out emphasis so the surrounding words
// determine which way a quote faces, even beside a Markdown asterisk.
function typeset(text) {
  return text
    .replace(/(^|[\s([{—–‘“])(\*?)"/gu, "$1$2“")
    .replaceAll('"', "”")
    .replace(/(^|[\s([{—–‘“])(\*?)'/gu, "$1$2‘")
    .replaceAll("'", "’");
}

// Both readers use the published Markdown snapshots. Keep their text out of HTML.
async function readStory(article) {
  try {
    const response = await fetch(article.dataset.source);
    if (!response.ok) throw new Error("Story unavailable");
    const text = (await response.text()).trim();
    if (!text) throw new Error("Empty story");

    const story = document.createDocumentFragment();
    for (const block of text.split(/\n\s*\n/)) {
      const line = block.trim().replace(/\n+/g, " ");
      if (line === "*") {
        story.append(document.createElement("hr"));
        continue;
      }
      const paragraph = document.createElement("p");
      const parts = typeset(line).split(/\*([^*]+)\*/g);
      parts.forEach((part, index) => {
        if (index % 2) {
          const emphasis = document.createElement("em");
          emphasis.textContent = part;
          paragraph.append(emphasis);
        } else {
          paragraph.append(part);
        }
      });
      story.append(paragraph);
    }
    article.replaceChildren(story);
  } catch {
    article.querySelector(".fallback").textContent = "Text unavailable.";
  }
}

readStory(document.getElementById("story-content"));
