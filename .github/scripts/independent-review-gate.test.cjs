const test = require("node:test");
const assert = require("node:assert/strict");

const gate = require("./independent-review-gate.cjs");
const { evaluateGate } = gate;

const HEAD = "a".repeat(40);

function body(authors = "Codex", sha = HEAD) {
  return `- Authoring agent(s): ${authors}
- Review head: ${sha}
- Diegesis review: N/A | reason: only review automation and developer docs change
- Continuity review: PASS | evidence: API fixtures exercise current-head and label changes`;
}


function review(login, commitId = HEAD, state = "COMMENTED") {
  return { user: { login }, commit_id: commitId, state };
}

test("requires author provenance", () => {
  const missing = body().replace(/- Authoring agent.*\n/, "");
  for (const text of [missing, body("<!-- Claude, Codex, Copilot, or Human -->")]) {
    assert.equal(evaluateGate(text, HEAD, [], ["review:routine"]).state, "pending");
  }
});

test("does not require hosted review for a human-only change", () => {
  assert.equal(
    evaluateGate(body("Human"), HEAD, []).state,
    "success",
  );
});

test("conflicting author lines cannot exempt agent work from hosted review", () => {
  const duplicate = `${body("Human")}\n- Authoring agent(s): Codex`;
  assert.equal(evaluateGate(duplicate, HEAD, []).state, "pending");
  assert.equal(evaluateGate(duplicate, HEAD, [], ["review:routine"]).state, "pending");
});

test("an unknown author cannot silently turn mixed work into human-only work", () => {
  const result = evaluateGate(body("Human, Codxe"), HEAD, []);
  assert.equal(result.state, "pending");
  assert.match(result.description, /Authoring agent/);
});

test("treats outside review as advisory only with the routine label", () => {
  assert.equal(
    evaluateGate(body("Codex"), HEAD, []).state,
    "pending",
  );
  const result = evaluateGate(
    body("Codex"),
    HEAD,
    [],
    [{ name: "review:routine" }],
  );
  assert.equal(result.state, "success");
  assert.match(result.description, /advisory/);
  assert.equal(
    evaluateGate(
      body("Codex"),
      HEAD,
      [],
      ["REVIEW:ROUTINE"],
    ).state,
    "success",
  );
});

test("accepts an independent Copilot review of Codex work", () => {
  const result = evaluateGate(body("Codex"), HEAD, [
    review("copilot-pull-request-reviewer[bot]"),
  ]);
  assert.equal(result.state, "success");
});

test("rejects same-family and stale reviews", () => {
  assert.equal(
    evaluateGate(body("Codex"), HEAD, [
      review("chatgpt-codex-connector[bot]"),
    ]).state,
    "pending",
  );
  assert.equal(
    evaluateGate(body("Codex"), HEAD, [
      review("copilot-pull-request-reviewer[bot]", "b".repeat(40)),
    ]).state,
    "pending",
  );
});

test("accepts either hosted family for Claude work", () => {
  for (const login of [
    "copilot-pull-request-reviewer[bot]",
    "chatgpt-codex-connector[bot]",
  ]) {
    assert.equal(
      evaluateGate(body("Claude"), HEAD, [review(login)]).state,
      "success",
    );
  }
});

test("requires a reviewer family absent from mixed authorship", () => {
  assert.equal(
    evaluateGate(body("Claude, Codex"), HEAD, [
      review("copilot-pull-request-reviewer[bot]", HEAD, "APPROVED"),
    ]).state,
    "success",
  );
  assert.equal(
    evaluateGate(body("Codex, Copilot"), HEAD, [
      review("copilot-pull-request-reviewer[bot]"),
      review("chatgpt-codex-connector[bot]"),
    ]).state,
    "pending",
  );
});

test("accepts only explicit completed review states", () => {
  assert.equal(
    evaluateGate(body("Codex"), HEAD, [
      {
        user: { login: "copilot-pull-request-reviewer[bot]" },
        commit_id: HEAD,
      },
    ]).state,
    "pending",
  );
  for (const state of ["DISMISSED", "PENDING", null, "", "UNKNOWN"]) {
    assert.equal(
      evaluateGate(body("Codex"), HEAD, [
        review("copilot-pull-request-reviewer[bot]", HEAD, state),
      ]).state,
      "pending",
    );
  }
  for (const state of ["APPROVED", "CHANGES_REQUESTED", "COMMENTED"]) {
    assert.equal(
      evaluateGate(body("Codex"), HEAD, [
        review("copilot-pull-request-reviewer[bot]", HEAD, state),
      ]).state,
      "success",
    );
  }
});

test("uses each allowed reviewer's latest state on the head", () => {
  assert.equal(
    evaluateGate(body("Codex"), HEAD, [
      review("copilot-pull-request-reviewer[bot]", HEAD, "COMMENTED"),
      review("copilot-pull-request-reviewer[bot]", HEAD, "DISMISSED"),
    ]).state,
    "pending",
  );
  assert.equal(
    evaluateGate(body("Codex"), HEAD, [
      review("copilot-pull-request-reviewer[bot]", HEAD, "DISMISSED"),
      review("copilot-pull-request-reviewer[bot]", HEAD, "COMMENTED"),
    ]).state,
    "success",
  );
});

function openPull(number, sha, description = body("Codex", sha)) {
  return {
    number,
    state: "open",
    body: description,
    labels: [],
    head: { sha },
    html_url: `https://example.test/pull/${number}`,
  };
}

function sweepHarness({ pulls, reviews = {}, published = {}, live = pulls }) {
  const created = [];
  const warnings = [];
  const errors = [];
  const rest = {
    pulls: {
      list() {},
      listReviews() {},
      get: async ({ pull_number }) => ({ data: live.find((pull) => pull.number === pull_number) }),
    },
    repos: {
      getCombinedStatusForRef: async ({ ref }) => ({
        data: { statuses: published[ref] ? [published[ref]] : [] },
      }),
      createCommitStatus: async (value) => {
        created.push(value);
      },
    },
  };
  const github = {
    rest,
    paginate: async (endpoint, params) => {
      if (endpoint === rest.pulls.list) {
        return pulls;
      }
      if (endpoint === rest.pulls.listReviews) {
        const entry = reviews[params.pull_number];
        if (entry instanceof Error) {
          throw entry;
        }
        return entry || [];
      }
      throw new Error("unexpected endpoint");
    },
  };
  return {
    created,
    warnings,
    errors,
    github,
    context: { payload: {}, repo: { owner: "example", repo: "the-cabin" } },
    core: {
      info() {},
      setFailed(message) { errors.push(message); },
      warning(message) {
        warnings.push(message);
      },
    },
  };
}

test("the sweep evaluates every open pull request", async () => {
  const other = "b".repeat(40);
  const harness = sweepHarness({
    pulls: [openPull(1, HEAD), openPull(2, other)],
    reviews: { 1: [review("copilot-pull-request-reviewer[bot]")] },
  });

  const count = await gate.sweep(harness);

  assert.equal(count, 2);
  assert.deepEqual(
    harness.created.map((status) => [status.sha, status.state]),
    [
      [HEAD, "success"],
      [other, "pending"],
    ],
  );
  assert.equal(harness.created[0].context, "review-evidence");
});

test("the sweep leaves an unchanged status alone", async () => {
  const harness = sweepHarness({
    pulls: [openPull(1, HEAD)],
    published: {
      [HEAD]: {
        context: "review-evidence",
        state: "pending",
        description: "awaiting an independent review of the current head",
      },
    },
  });

  await gate.sweep(harness);

  assert.deepEqual(harness.created, []);
});

test("the sweep rewrites a status whose verdict has moved", async () => {
  const harness = sweepHarness({
    pulls: [openPull(1, HEAD)],
    reviews: { 1: [review("copilot-pull-request-reviewer[bot]")] },
    published: {
      [HEAD]: {
        context: "review-evidence",
        state: "pending",
        description: "awaiting an independent review of the current head",
      },
    },
  });

  await gate.sweep(harness);

  assert.equal(harness.created.length, 1);
  assert.equal(harness.created[0].state, "success");
});

test("one unevaluable pull request does not stop the sweep", async () => {
  const other = "b".repeat(40);
  const harness = sweepHarness({
    pulls: [openPull(1, HEAD), openPull(2, other)],
    reviews: { 1: new Error("boom") },
  });

  const count = await gate.sweep(harness);

  assert.equal(count, 2);
  assert.deepEqual(
    harness.created.map((status) => status.sha),
    [HEAD, other],
  );
  assert.equal(harness.created[0].state, "error");
  assert.equal(harness.errors.length, 1);
  assert.match(harness.warnings[0], /#1 could not be evaluated: boom/);
});

test("local evidence is required even for Routine and human-only PRs", () => {
  for (const authors of ["Codex", "Human"]) {
    for (const label of [[], ["review:routine"]]) {
      const result = evaluateGate(`- Authoring agent(s): ${authors}`, HEAD, [], label);
      assert.equal(result.state, "pending");
      assert.match(result.description, /local review evidence/);
    }
  }
});

test("a new commit invalidates both local and hosted review evidence", () => {
  const next = "b".repeat(40);
  const reviews = [review("copilot-pull-request-reviewer[bot]")];
  assert.equal(evaluateGate(body(), HEAD, reviews).state, "success");
  assert.equal(evaluateGate(body(), next, reviews).state, "pending");
  assert.equal(evaluateGate(body("Codex", next), next, reviews).state, "pending");
  assert.equal(evaluateGate(body("Codex", next), next, [review("copilot-pull-request-reviewer[bot]", next)]).state, "success");
});

test("each local verdict needs evidence or an N/A reason", () => {
  for (const name of ["Diegesis", "Continuity"]) {
    for (const value of ["PASS", "PASS | evidence: TODO", "PASS | evidence: …", "PASS | evidence: ...", "N/A", "N/A | reason: <!-- explain -->", "PASS | evidence: <transcript>"]) {
      const text = body().replace(new RegExp(`- ${name} review:.*`), `- ${name} review: ${value}`);
      assert.equal(evaluateGate(text, HEAD, [], ["review:routine"]).state, "pending", `${name}: ${value}`);
    }
  }
});

test("comparisons in review evidence are not placeholders", () => {
  const text = body().replace(/evidence:.*/, "evidence: fear < 30 and health > 70 both survive reload");
  assert.equal(evaluateGate(text, HEAD, [], ["review:routine"]).state, "success");
});

test("BLOCKER cannot be overridden by evidence, Routine or a hosted review", () => {
  for (const name of ["Diegesis", "Continuity"]) {
    const text = body().replace(new RegExp(`- ${name} review:.*`), `- ${name} review: BLOCKER | evidence: look reveals the final beat early | override: accept it`);
    const result = evaluateGate(text, HEAD, [review("copilot-pull-request-reviewer[bot]")], ["review:routine"]);
    assert.equal(result.state, "failure");
    assert.match(result.description, /BLOCKER/);
  }
});

test("CONCERN requires a concrete resolution or explicit reasoned override", () => {
  for (const resolution of ["", " | resolution: unresolved", " | resolution: TODO after merge"]) {
    const text = body().replace(/- Continuity review:.*/, `- Continuity review: CONCERN | evidence: reload repeated the discovery${resolution}`);
    assert.equal(evaluateGate(text, HEAD, [], ["review:routine"]).state, "failure");
  }
  for (const resolution of ["resolution: the saved discovery flag now survives reload; probe passed", "override: deliberate existing-adaptation difference; no new story decision in this PR"]) {
    const text = body().replace(/- Continuity review:.*/, `- Continuity review: CONCERN | evidence: inspected reload transcript | ${resolution}`);
    assert.equal(evaluateGate(text, HEAD, [], ["review:routine"]).state, "success");
  }
});

test("examples, duplicate declarations and malformed fields cannot supply evidence", () => {
  const prefix = "- Authoring agent(s): Codex\n";
  for (const text of [
    `${prefix}<!-- ${body()} -->`,
    `${prefix}<!-- unclosed example\n${body()}`,
    `${prefix}<pre>\n${body()}\n</pre>`,
    `${prefix}\n${body().split("\n").map(line => "    " + line).join("\n")}`,
    body().replace(/: /g, ":\n"),
    body().replace(/^- /gm, "  "),
    `${prefix}\n${body().split("\n").map(line => " \t" + line).join("\n")}`,
    `${prefix}\n~~~example\n~~~ continued example\n${body()}\n~~~`,
    `${prefix}\n~~~example\n    ~~~\n${body()}\n~~~`,
    `${prefix}\n\`\`\`markdown\n${body()}\n\`\`\``,
    `${prefix}\n~~~markdown\n${body()}\n~~~`,
    `${body()}\n- Review head: ${HEAD}`,
    `${body()}\n- Diegesis review: PASS | evidence: sample output`,
    body().replace("| evidence:", "| unknown:"),
    body().replace("| evidence:", "| evidence: first | evidence:"),
  ]) {
    for (const value of [text, text.replaceAll("\n", "\r\n")]) {
      assert.equal(evaluateGate(value, HEAD, [], ["review:routine"]).state, "pending");
    }
  }
});

test("a metadata or label notification evaluates live API state, not its old payload", async () => {
  const stale = { ...openPull(1, HEAD), labels: ["review:routine"] };
  const harness = sweepHarness({ pulls: [stale], live: [openPull(1, HEAD)] });
  await gate.sweep(harness);
  assert.equal(harness.created[0].state, "pending");
  const routine = sweepHarness({ pulls: [openPull(1, HEAD)], live: [stale] });
  await gate.sweep(routine);
  assert.equal(routine.created[0].state, "success");
  const missing = sweepHarness({ pulls: [stale], live: [{ ...stale, body: "- Authoring agent(s): Codex" }] });
  await gate.sweep(missing);
  assert.equal(missing.created[0].state, "pending");
});

test("a head changed since listing receives a verdict on the live head only", async () => {
  const next = "b".repeat(40);
  const harness = sweepHarness({ pulls: [openPull(1, HEAD)], live: [openPull(1, next)], reviews: { 1: [review("copilot-pull-request-reviewer[bot]")] } });
  await gate.sweep(harness);
  assert.equal(harness.created[0].sha, next);
  assert.equal(harness.created[0].state, "pending");
});

test("closed PRs are skipped even when a queued sweep listed them as open", async () => {
  const harness = sweepHarness({ pulls: [openPull(1, HEAD)], live: [{ ...openPull(1, HEAD), state: "closed" }] });
  await gate.sweep(harness);
  assert.deepEqual(harness.created, []);
});

test("fork notifications need no artifacts, source code or event PR association", async () => {
  const pull = { ...openPull(1, HEAD), head: { sha: HEAD, repo: { full_name: "someone/fork" } }, labels: ["review:routine"] };
  const harness = sweepHarness({ pulls: [pull] });
  harness.context.payload = { workflow_run: { pull_requests: [], conclusion: "failure" } };
  await gate.sweep(harness);
  assert.equal(harness.created[0].state, "success");
  assert.equal(harness.created[0].sha, HEAD);
});


test("shared commit heads retain the worst PR verdict regardless of listing order", async () => {
  const blocked = { ...openPull(1, HEAD, body().replace("Continuity review: PASS", "Continuity review: BLOCKER")), labels: ["review:routine"] };
  const passed = { ...openPull(2, HEAD), labels: ["review:routine"] };
  for (const pulls of [[blocked, passed], [passed, blocked]]) {
    const harness = sweepHarness({ pulls });
    await gate.sweep(harness);
    assert.equal(harness.created.length, 1);
    assert.equal(harness.created[0].state, "failure");
    assert.match(harness.created[0].description, /#1:.*BLOCKER/);
  }
});

test("review retrieval errors invalidate the live head instead of the old listing head", async () => {
  const next = "b".repeat(40);
  const harness = sweepHarness({
    pulls: [openPull(1, HEAD)], live: [openPull(1, next)],
    reviews: { 1: new Error("review API unavailable") },
    published: { [next]: { context: "review-evidence", state: "success" } },
  });
  await gate.sweep(harness);
  assert.equal(harness.created.length, 1);
  assert.equal(harness.created[0].sha, next);
  assert.equal(harness.created[0].state, "error");
  assert.equal(harness.errors.length, 1);
});

test("a recorded BLOCKER remains visible when the other local review is missing", () => {
  const text = body().replace(/- Diegesis review:.*\n/, "").replace("Continuity review: PASS", "Continuity review: BLOCKER");
  assert.equal(evaluateGate(text, HEAD, [], ["review:routine"]).state, "failure");
});

test("local failures remain visible when author provenance is incomplete", () => {
  for (const verdict of ["BLOCKER", "CONCERN"]) {
    const text = body().replace(/- Authoring agent.*\n/, "").replace("Continuity review: PASS", `Continuity review: ${verdict}`);
    const result = evaluateGate(text, HEAD, []);
    assert.equal(result.state, "failure");
    assert.match(result.description, new RegExp(verdict));
  }
});


test("literal HTML-comment examples do not hide completed review records", () => {
  for (const fence of ["~~~", "```", "<pre>"]) {
    const closing = fence === "<pre>" ? "</pre>" : fence;
    for (const newline of ["\n", "\r\n"]) {
      const text = `${fence}\n<!--\n${closing}\n${body()}`.replaceAll("\n", newline);
      assert.equal(evaluateGate(text, HEAD, [], ["review:routine"]).state, "success");
    }
  }
});

test("hosted API failure cannot block exempt PRs or conceal a local blocker", async () => {
  const blocked = body().replace("Continuity review: PASS", "Continuity review: BLOCKER");
  for (const [description, labels, expected] of [
    [body(), ["review:routine"], "success"],
    [body("Human"), [], "success"],
    [blocked, [], "failure"],
  ]) {
    const pull = { ...openPull(1, HEAD, description), labels };
    const harness = sweepHarness({ pulls: [pull], reviews: { 1: new Error("hosted API unavailable") } });
    await gate.sweep(harness);
    assert.equal(harness.created[0].state, expected);
    assert.deepEqual(harness.errors, []);
  }
});

test("list-contained code examples cannot supply or duplicate review records", () => {
  for (const [prefix, indent] of [["- ", "  "], ["1. ", "   "], ["10. ", "    "], ["  - ", "    "], ["- - ", "    "]]) {
    for (const marker of ["~~~", "```"]) {
      const example = `${prefix}${marker}example\n${body().split("\n").map(line => indent + line).join("\n")}\n${indent}${marker}`;
      assert.equal(evaluateGate(`- Authoring agent(s): Codex\n${example}`, HEAD, [], ["review:routine"]).state, "pending");
      assert.equal(evaluateGate(`${example}\n${body()}`, HEAD, [], ["review:routine"]).state, "success");
    }
  }
});

test("success is withheld if contributing PR metadata changes during evaluation", async () => {
  for (const mutation of [
    pull => { pull.body = body().replace("Continuity review: PASS", "Continuity review: BLOCKER"); },
    pull => { pull.labels = ["another-label"]; },
    pull => { pull.head.sha = "b".repeat(40); },
    pull => { pull.state = "closed"; },
  ]) {
    const live = openPull(1, HEAD);
    const harness = sweepHarness({ pulls: [structuredClone(live)], reviews: { 1: [review("copilot-pull-request-reviewer[bot]")] }, published: { [HEAD]: { context: "review-evidence", state: "success", description: "copilot-pull-request-reviewer[bot] reviewed the current head" } } });
    harness.github.rest.pulls.get = async () => ({ data: structuredClone(live) });
    const paginate = harness.github.paginate;
    harness.github.paginate = async (endpoint, params) => {
      const value = await paginate(endpoint, params);
      if (endpoint === harness.github.rest.pulls.listReviews) mutation(live);
      return value;
    };
    await gate.sweep(harness);
    assert.equal(harness.created.length, live.head.sha === HEAD ? 1 : 2);
    assert.equal(harness.created.at(-1).sha, live.head.sha);
    assert.equal(harness.created.at(-1).state, "pending");
  }
});

test("an observed move invalidates previous success on the new shared head", async () => {
  const next = "b".repeat(40);
  for (const order of [[1, 2], [2, 1]]) {
    const live = openPull(1, HEAD);
    const other = openPull(2, next);
    const pulls = order.map(number => structuredClone(number === 1 ? live : other));
    const harness = sweepHarness({ pulls, reviews: { 1: [review("copilot-pull-request-reviewer[bot]")], 2: [review("copilot-pull-request-reviewer[bot]", next)] }, published: { [next]: { context: "review-evidence", state: "success" } } });
    let firstReads = 0;
    harness.github.rest.pulls.get = async ({ pull_number }) => {
      if (pull_number === 1 && ++firstReads > 1) live.head.sha = next;
      return { data: structuredClone(pull_number === 1 ? live : other) };
    };
    await gate.sweep(harness);
    const newHeadStatuses = harness.created.filter(status => status.sha === next);
    assert.equal(newHeadStatuses.at(-1).state, "pending");
    assert.ok(newHeadStatuses.every(status => status.state !== "success"));
  }
});

test("moves are found in non-passing groups and after another PR changes metadata", async () => {
  const next = "b".repeat(40);
  for (const source of ["pending", "failure", "error", "earlier change"]) {
    const moving = openPull(1, HEAD);
    const destination = { ...openPull(2, next), labels: ["review:routine"] };
    const earlier = { ...openPull(3, HEAD), labels: ["review:routine"] };
    if (source === "failure") moving.body = moving.body.replace("Continuity review: PASS", "Continuity review: BLOCKER");
    const pulls = source === "earlier change" ? [earlier, moving, destination] : [moving, destination];
    const harness = sweepHarness({ pulls: structuredClone(pulls), reviews: {
      1: source === "error" ? new Error("review API unavailable") : source === "earlier change" ? [review("copilot-pull-request-reviewer[bot]")] : [],
    } });
    const reads = new Map();
    harness.github.rest.pulls.get = async ({ pull_number }) => {
      const count = (reads.get(pull_number) || 0) + 1;
      reads.set(pull_number, count);
      if (count > 1 && pull_number === 1) moving.head.sha = next;
      if (count > 1 && pull_number === 3) earlier.body += "\nUpdated description";
      return { data: structuredClone(pulls.find(pull => pull.number === pull_number)) };
    };
    await gate.sweep(harness);
    const statuses = harness.created.filter(status => status.sha === next);
    assert.equal(statuses.at(-1).state, "pending", source);
    assert.ok(statuses.every(status => status.state !== "success"), source);
  }
});

test("a move cannot conceal a destination blocker or evaluation error", async () => {
  const next = "b".repeat(40);
  for (const expected of ["failure", "error"]) {
    const moving = { ...openPull(1, HEAD), labels: ["review:routine"] };
    const destination = openPull(2, next);
    if (expected === "failure") destination.body = destination.body.replace("Continuity review: PASS", "Continuity review: BLOCKER");
    const harness = sweepHarness({ pulls: structuredClone([moving, destination]), reviews: { 2: new Error("review API unavailable") } });
    let reads = 0;
    harness.github.rest.pulls.get = async ({ pull_number }) => {
      if (pull_number === 1 && ++reads > 1) moving.head.sha = next;
      return { data: structuredClone(pull_number === 1 ? moving : destination) };
    };
    await gate.sweep(harness);
    const statuses = harness.created.filter(status => status.sha === next);
    assert.equal(statuses.at(-1).state, expected);
    assert.ok(statuses.every(status => status.state === expected));
  }
});


test("a legacy publisher status cannot satisfy the evidence status", async () => {
  for (const evidence of [true, false]) {
    const pull = openPull(1, HEAD);
    pull.labels = ["review:routine"];
    if (!evidence) pull.body = "- Authoring agent(s): Codex";
    const harness = sweepHarness({
      pulls: [pull],
      published: { [HEAD]: { context: "independent-review", state: "success", description: "routine change; outside review is advisory" } },
    });
    await gate.sweep(harness);
    assert.equal(harness.created.length, 1);
    assert.equal(harness.created[0].context, "review-evidence");
    assert.equal(harness.created[0].state, evidence ? "success" : "pending");
  }
});
