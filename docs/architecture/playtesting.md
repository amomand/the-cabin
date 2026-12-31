# Playtesting and Model Evaluation

How to drive real game sessions locally, assert on what they show the player,
and evaluate candidate interpreter models. AGENTS.md covers the day-to-day commands; this page owns runner and seed
operation. [The prose rubric](../game_mechanics/prose-review-manifest.md) owns
whole-game editorial acceptance, not every narrow documentation change.

## Local playtest runner

The playtest runner drives real terminal, web-session, or both-at-once game
objects, checks their visible output, and writes transcripts under
`reports/playtests/` (ignored by git).

```bash
python -m tools.playtest_runner
python -m tools.playtest_runner playtests/scenarios/act1_smoke.yaml
```

Scenarios live in `playtests/scenarios/` and run offline by default, so
deterministic smoke paths never call a model API. Use the reports as PR
evidence alongside the local diegesis and continuity review skills.

## Shared diegesis and continuity evidence

From a clean checkout of the commit under review, prepare one packet for both
skills. Choose routes that exercise the changed behaviour and its aftermath;
omitting `--scenario` runs every existing scenario. Add only the relevant
tracked contracts or source files with `--context`.

```bash
python -m tools.review_evidence --base origin/main --output reports/review/camera \
  --scenario playtests/scenarios/act2_camera_stages.yaml \
  --context docs/game_mechanics/camera_footage_miniquest.md
python -m tools.review_evidence --base origin/main --output reports/review/docs \
  --sources-only --context docs/architecture/configuration.md --context game/config.py
```

The output directory must be new, under `reports/` or outside the checkout.
The packet contains the exact source/base SHAs, merge-base diff, selected
scenario inputs, full transcripts with starting and closing state, relevant
contracts, both review skills, content hashes and explicit inspection gaps.
`--sources-only` skips gameplay; it does not award a PASS. The packet does not
decide which routes cover a change: the reviewer owns that judgement and adds
further offline probes when needed. Commit changes before preparing the final
packet; dirty or hidden tracked-file edits and a source move during preparation
are rejected by comparing file contents with the Git tree. A local
`config.json` is refused for gameplay packets, even when Git excludes it,
because it changes game settings.

Read the packet once, then apply both review perspectives and record their
separate verdicts through the [existing PR evidence format](review-gate.md).
The deterministic runner result is not an editorial verdict. Retain failed
transcripts too. Exit status is 0 for completed checks, 1 for a scenario
failure or a requested iOS lane that failed/was unavailable, and 2 for a
preparation error. None means the review itself passed.
An interrupted or rejected preparation may leave diagnostic files without a
manifest; that directory is not a complete review packet.

The runner refuses live-model scenarios before any selected route starts and
removes model credentials in its child process. Browser presentation, physical
devices and live-model turns remain separate inspections. `--ios` reuses the
weekly review's iPhone Air XCTest helper; its logs and result bundle stay in
the packet. An unavailable lane remains a visible gap. Do not copy private
Obsidian notes into a packet: consult them locally when narrative authority is
needed and name any missing access in the verdict.
Gameplay logs are confined to the new packet, so preparation cannot rotate an
existing game log directory supplied through the environment.
Evidence subprocesses use a fresh Python cache location with bytecode writes
disabled, preventing ignored stale bytecode from replacing committed source.
Scenario metadata comes from the same isolated runner execution as the
transcripts, rather than importing the parser into the packet preparer. The
manifest records whether each route passed; a surface stays an inspection gap
unless one of its routes completed a command.

CI preserves the existing tests against GitHub's merged result and prepares
the packet in a separate checkout of the PR head, with all committed scenarios.
It uploads the packet even when a scenario fails. A packet
preparation error does not fail the job, because a head behind `main` may lack the tool or a scenario
fix; the merged-result run decides whether scenarios pass. These artifacts are for
reviewers; the trusted review gate and scheduled issue publisher never consume
them. The weekly guarded workflow keeps its existing manifests and publication
contract. Both workflows reuse the playtest runner and iOS helper.

## Evaluating the review skills

`evals/review_skills.json` is a small, synthetic evaluation set with an
evaluator-only answer key. It covers early revelations, repeated discoveries,
parser leakage, allowed HUD/warmth/vocabulary, separated connection controls,
intentional manuscript/game divergence, documentation defaults and prose-only
publication. These excerpts are fixtures, not additional story authority.

```bash
python -m tools.review_skill_eval validate
python -m tools.review_skill_eval prepare --output reports/review-eval/run-1
python -m tools.review_skill_eval score \
  --packet reports/review-eval/run-1/packet.json \
  --responses reports/review-eval/run-1/responses.json > reports/review-eval/run-1/score.json
```

Give a fresh reviewer context only the prepared directory and its instructions,
without repository access, expected answers or earlier scores. It completes
the response template with both verdicts for every case, evidence references,
rationales and actual model/provider/route. The scorer is offline: it never
calls a model. It reports verdict matches, evidence matches, missed findings
and false alarms separately for each skill. Missing/duplicate cases, invalid
references, missing provenance and stale corpus/rubric packets are errors.
Then inspect the rationales beside the expected reasons: matching labels and
references alone cannot establish good judgement. Retain failures as well as
successes; do not tune answers to fit the model.

Repeat after changing a rubric or reviewer model, and add cases for useful
real misses. Keep a few unseen cases when the set grows; this tiny public set
is a smoke evaluation, not a claim about whole-game review accuracy. CI
validates the fixtures and scorer's behaviour only; it does not run or claim
a model evaluation. Evaluation scores are advisory and do not replace PR
reviews or change the merge gate.

## Cross-surface scenarios

A scenario's `surface:` can be `terminal`, `web`, or `both`.

`both` plays the same command script through `GameEngine` and `WebGameSession`
together and fails if they disagree about anything the player can see: the
rendered text of every turn, and the full story-state snapshot after every turn.
The game's promise is that it is the same thing whichever way you play it.
`game/turn.py` makes both surfaces *decide* a turn through one implementation
and `tests/test_turn_parity.py` pins that at unit level; neither covers
rendering, which is where the remaining risk lives.

The comparison normalises away differences that are presentation rather than
disagreement — hard wrapping, how many frames a turn is split into, the
terminal's trailing prompt, asterisk emphasis on overlay cues, and save
timestamps. Everything that survives is something a player would notice. See
`DifferentialScenarioDriver` in `tools/playtest_runner.py`.

`both` is the right surface for anything touching rendering, overlays, or save
state. It costs roughly double the runtime of a single-surface scenario, so the
narrower story scenarios stay on `web`.

## Story-state assertions

Each report ends with a `## Story state at close` block: the engine's story state
(world layer, reunion stage, ending, wrongness log, flags, health and fear) captured
when the scenario finished. Scenarios can assert against it with `expected_state`
entries, each a `key=value` line matching the block:

```yaml
expected_state:
  - world_layer=wrong
  - reunion_stage=arrival
```

A mismatch is a finding, so story-state contracts fail CI the same way a forbidden
phrase does.

## Dev seed saves

Named seeds jump playtests to known story beats. List the current registry rather
than maintaining a second seed inventory in documentation:

```bash
python -m game.devtools.seed_saves list
python -m game.devtools.seed_saves generate
python -m game.devtools.seed_saves use act3_arrival
```

`generate` (also the default with no subcommand) writes to `saves/dev/`. `use NAME`
copies that seed to the player slot `saves/NAME.json`, regenerating it first if
missing. In-game `load NAME` can build a seed directly when no disk payload
resolves. A valid disk slot takes precedence; [save/load](../game_mechanics/save-load-mechanic.md)
owns that fallback and compatibility contract.

## Camera and forest reading route

For a warm, powered morning start, use:

```text
load act1_end
out
grounds
test camera
replace battery
compare images
north
north
north
back
```

The last move triggers the encounter and false-cabin arrival. This is a focused
reading route, not an instruction to stop delivery at a completed phase.
`use camera` advances the same repair stages; after replacement the phone or
camera-feed interaction can make the comparison.

Useful departures: try both forest entrances before comparison (direct north
and the shore loop); revisit the powered monitor before and after replacement;
save/load each camera stage; backtrack past the hare without a second sighting.
For a cold/dark start use a fresh game: `north`, `cabin`, `use phone`, `use phone`,
`bedroom`, `use bed`, `cabin`, `grounds`, then the same errand. Dismiss any
intervening overlay. Neither camera repair nor comparison needs mains power.

`act2_camera_stages.yaml` retains repair, gate and intermediate-save checks.
`act3_dependencies_and_return.yaml` retains later stages, repeat attention,
equipment, one-way travel and coda completion. The cold/dark, morning-repair
and later-fire alternative full routes sit beside the escaped and stayed
stories in [playtests/scenarios/](../../playtests/scenarios/). They are executable
evidence, not additional story authorities. Read the job becoming a reason to
inspect the birch, the deterioration drawing Elli deeper, and her turn for home
bringing the encounter without a hidden attention checklist.

## Command interpretation regression harness

`python -m tools.command_interpretation_eval --check` runs the production
interpreter offline against the fixed corpus in
`evals/command_interpretation_corpus.json`, checking exact action and argument
accuracy, routing, and rejection of impossible inventory targets. The recorded
`evals/command_interpretation_baseline.json` preserves the pre-hardening result
and pins the corpus hash; current tests require every case and constraint to pass,
so corpus or baseline changes must be deliberate.

## Model evaluation harness

Compares candidate interpreter models (OpenAI and Anthropic) on the production
prompt path: latency (TTFT and total, avg/P95), deterministic mechanical checks
(routing, guardrails, Lyer-naming), and pairwise LLM judging of prose quality
against the incumbent. Outputs land under `reports/model_eval/` (ignored by
git), including a blind A/B sheet for a human read.

```bash
python -m game.devtools.model_eval --all --dry-run                    # plan without spending
python -m game.devtools.model_eval --runs 1 --no-judge                # smoke test
python -m game.devtools.model_eval --all --runs 10 --judge-runs 10    # decision run
```

Model specs are `provider:model:effort`. For OpenAI, bare reasoning-family
specs default to `none` where the model accepts it and to `low` where it does
not (`gpt-6-astra`, the `gpt-6.1` line); a spec naming an effort the model
rejects is refused rather than silently clamped, so the results table never
lies about what ran. For Anthropic, the effort slot takes `off` (thinking off)
or an adaptive effort level. The incumbent label is pinned to the live default
in `game/config.py`. Scenarios whose input production answers from the rule
layer without calling a model (deterministic fixture use; other rule matches
are only offline fallbacks) are listed as rule-intercepted in the plan and the
summary and are not scored. The default judges are one flagship per provider
at low effort.

One run per scenario is a smoke test, not a decision input. Judge win-rates
are reported with a scenario-cluster bootstrap 95% CI; a challenger only
counts as a prose improvement when the interval's lower bound clears 0.5 and
every judge individually clears parity (otherwise the read is `split`).
Because verdicts cluster on scenarios, extra runs mostly sharpen latency and
routing numbers — widening the judged *scenario* pool is what narrows the
prose interval. Requires the key for each provider in the slate
(`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`) in `.env`. Evaluation history and the standing decision
rule live in the maintainer's notes.

The harness retries transport failures while preserving malformed output as a
quality failure. Production play makes the opposite choice for malformed JSON:
one bad parse would otherwise cost a real turn, so the interpreter retries it
once inside its fixed wall-clock budget.
