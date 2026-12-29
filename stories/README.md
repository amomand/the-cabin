# Stories

Prose published on the Stories page of the site. Each `.md` file here is a
verbatim snapshot of the author's developing manuscript in Obsidian
(`~/obsidian/Fiction Writing/The Cabin/`):

- `no-further.md` — No Further (Nika's story, the prequel)
- `the-cabin.md` — The Cabin (Elli's story)

The Obsidian copies are the sources for publication. These snapshots do not
settle game canon; follow the [story authority boundary](../docs/lore/playable-story.md#story-authority-while-the-story-is-in-flux).
When a draft changes and publication is requested, refresh the
snapshot wholesale rather than patching lines here:

```bash
cp ~/obsidian/Fiction\ Writing/The\ Cabin/The\ Cabin.md stories/the-cabin.md
cp ~/obsidian/Fiction\ Writing/The\ Cabin/No\ Further.md stories/no-further.md
```

The site pages (`the-cabin.html`, `no-further.html` at repo root) fetch these
files at runtime and render them client-side, so a markdown change is all a
prose tweak needs. Changes under `stories/` deploy to Fly.io on merge to
`main`. The renderer understands:

- blank lines as paragraph breaks
- a line containing only `*` as a scene break
- `*text*` as italics
