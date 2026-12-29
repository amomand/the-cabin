# Agent Instructions

Shared guidance for coding agents and the humans reading over their shoulders.
The Cabin is a survival horror text adventure in Python 3.10+: free-text player
input, interpreted by a model, driving an authored, deterministic world.
Reference detail lives under `docs/`, the implemented story under `docs/lore/`. This file
is the contract; keep it lean.

The story is being redeveloped. Before narrative work, read
`~/obsidian/Fiction Writing/The Cabin/The Cabin - Raw Notes.md` (the vault
path is a symlink) and the authority boundary in `docs/lore/playable-story.md`.
The raw notes override older drafts and lore; their open questions remain open.
The bible describes the existing game, not a brief to implement the new story.
Do not use the old plotline as current authority or silently adapt the game.
Read the bible before changing a room, beat or gate. For other tasks, choose the relevant reference from
`docs/game_mechanics/mechanics.md`; do not read the whole docs tree. Game code
is `game/`, `server/`, `tests/`, `main.py`; the iOS client is `ios/` (see
`docs/architecture/ios-client.md`); the other root files are deploy
plumbing or the static site mounted by `_mount_site()` in `server/app.py`
(prose snapshots under `stories/`, see `stories/README.md`).

## Hard rules

- Player-facing fiction is diegetic: second person, present tense. Preserve
  each scene's register, including ordinary warmth and comfort where intended.
  Respect the explicit mechanical exceptions in `docs/lore/playable-story.md`,
  including the Health/Fear HUD. Failures are narrated with consequences, never
  parser errors or system/AI explanations. Fourth-wall leaks in fiction are bugs.
- The Lyer is implied in player-facing fiction, never explained or named
  there. In code, docs, commits, and mechanics notes, name it plainly.
- The runtime model parses player intent; it never creates, rewrites or
  advances story truth. A development agent may author or revise canonical
  beats when Alex asks for narrative implementation, following the authority
  boundary above and explicit decisions for that change. Story-state transitions stay deterministic and
  narrated, never silent flag flips.
- Turn decisions live in `game/turn.py` and are shared by the terminal and web
  sessions. Never implement behaviour in only one of those engine surfaces.
- Clients render `RenderFrame`s and send input; they hold no story truth of
  their own.
- Use `AnomalyID` and `log_tell()`, never raw anomaly strings.
- Entry points own `.env` loading. Tests, seeds, and offline playtests must
  never make live model calls.
- Tests guard behaviour, not shape. Each new test names a behaviour nothing
  else asserts. Refactors add tests only for a demonstrated coverage gap.
  One layer per behaviour; `tests/test_turn_parity.py` covers surface
  agreement. No hash, byte-length, prose-paragraph, or private-attribute
  pins as permanent tests. Parametrise, don't duplicate.
- Commits do one thing. Don't bundle unrelated changes.
- Keep docs focused on durable intent, non-obvious constraints and necessary
  operating instructions. Give each decision one authoritative definition;
  brief linked summaries are fine. Prefer code and tests for implementation
  detail. Keep phase status and delivery history in PRs or dated handovers.
  Update existing docs before adding another and remove superseded guidance.
  When code and an intended contract disagree, resolve the discrepancy rather
  than silently copying either.

## Commands

```bash
pip install -r requirements-dev.txt    # full dev set; needed before pytest
python main.py                         # run the game (needs ANTHROPIC_API_KEY)
python -m pytest                       # tests (no API key needed)
python -m tools.playtest_runner        # offline playtest scenarios
python -m game.devtools.seed_saves list  # dev seeds for story beats
```

## Pull requests

- Work in draft. Run the applicable local skills in `.agents/skills/` against
  the final diff (diegesis review for player-facing prose or response
  behaviour, continuity review for docs, mechanics, and contracts) and record
  the verdicts and concrete evidence in the PR, using the format in
  `docs/architecture/review-gate.md`. Give a reason for N/A. Bind both verdicts
  to the current head; after a push, review affected scope and reconfirm any
  unaffected evidence. A BLOCKER prevents readiness; a CONCERN needs a recorded
  resolution or explicit, reasoned override. Routine work still needs these
  declarations. The gate checks evidence records, not editorial judgement.
- Routine work (documentation, tests including removal of redundant tests, or
  mechanical changes that alter no behaviour or contract) carries the
  write-controlled `review:routine` label.
  Hosted review is advisory there; don't wait for it.
- Everything else is Reviewed work: it gets one completed review of the exact
  current head by a hosted reviewer outside every authoring service recognised by the gate; use the
  `copilot-review` skill. Give every finding a visible reply: fixed,
  already covered, outdated, or overridden with the reason.
- Changes touching story truth, turn or state parity across surfaces, offline
  isolation, or validation and publication meaning also get the
  `adversarial-review` skill against the committed head. A closed probe is
  evidence, not a test: commit a test for a probed input only when it is
  reachable from a real client, save file, or model response.
- Record authoring services, actual models/providers and review depth under `Review provenance` in the
  PR body; the gate parses the `Authoring agent(s):` line and the label. Mark
  the PR ready once review work and CI are green. Never merge unless Alex
  explicitly asks.
- Stacked PRs: read `docs/architecture/stacked-prs.md` before merging any
  child.

The hosted gate and its timing are documented in
`docs/architecture/review-gate.md`. Its service categories do not establish
underlying model-provider independence.

The weekly scheduled playtest review is a separate system and never a PR gate;
see `docs/architecture/agentic-playtest-review.md`.
