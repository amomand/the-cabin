const REVIEWER_FAMILIES = new Map([
  ["copilot-pull-request-reviewer[bot]", "Copilot"],
  ["chatgpt-codex-connector[bot]", "Codex"],
]);

const AUTHOR_FAMILIES = ["Claude", "Codex", "Copilot", "Human"];
const ROUTINE_LABEL = "review:routine";
const STATUS_CONTEXT = "independent-review";
const COMPLETED_REVIEW_STATES = new Set([
  "APPROVED",
  "CHANGES_REQUESTED",
  "COMMENTED",
]);

// Examples and template comments are not review declarations.
function visibleBody(body) {
  let fence = null;
  return (body || "").replace(/<!--[\s\S]*?-->/g, "").split("\n").filter((line) => {
    const marker = line.match(/^\s*(`{3,}|~{3,})/);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1][0] === fence[0] && marker[1].length >= fence.length) fence = null;
      return false;
    }
    return !fence;
  }).join("\n");
}

function declaration(body, name) {
  const lines = [...body.matchAll(new RegExp(`^\\s*-?\\s*${name}:\\s*([^\\n]*)$`, "gim"))];
  return lines.length === 1 ? lines[0][1].trim() : null;
}

function substantive(value) {
  return Boolean(value?.trim()) &&
    !/<[^>]*>/.test(value) &&
    !/^(?:todo|tbd|pending|unresolved|not reviewed)\b/i.test(value.trim()) &&
    !/^(?:n\/a|none|not run)[.!]?$/i.test(value.trim());
}

function localReviewResult(body, headSha) {
  const visible = visibleBody(body);
  const reviewedHead = declaration(visible, "Review head");
  if (!reviewedHead || !/^[a-f0-9]{40}$/i.test(reviewedHead) || reviewedHead.toLowerCase() !== headSha.toLowerCase()) {
    return { state: "pending", description: "record local review evidence for the current full head SHA" };
  }
  for (const name of ["Diegesis", "Continuity"]) {
    const line = declaration(visible, `${name} review`);
    const [verdict, ...entries] = (line || "").split("|").map((part) => part.trim());
    const fields = new Map();
    let invalid = false;
    for (const entry of entries) {
      const match = entry.match(/^(evidence|reason|resolution|override):\s*(.*)$/i);
      if (!match || fields.has(match[1].toLowerCase())) { invalid = true; break; }
      fields.set(match[1].toLowerCase(), match[2]);
    }
    if (!line || invalid || !["PASS", "CONCERN", "BLOCKER", "N/A"].includes(verdict)) {
      return { state: "pending", description: `record one valid ${name.toLowerCase()} verdict with evidence or N/A reason` };
    }
    if (verdict === "BLOCKER") {
      return { state: "failure", description: `${name.toLowerCase()} BLOCKER must be fixed and re-reviewed` };
    }
    if (!substantive(fields.get(verdict === "N/A" ? "reason" : "evidence"))) {
      return { state: "pending", description: `${name.toLowerCase()} review needs ${verdict === "N/A" ? "an N/A reason" : "concrete evidence"}` };
    }
    if (verdict === "CONCERN" && !["resolution", "override"].some((key) => substantive(fields.get(key)))) {
      return { state: "failure", description: `${name.toLowerCase()} CONCERN needs a resolution or reasoned override` };
    }
  }
  return null;
}

function authorFamilies(body) {
  const withoutComments = visibleBody(body);
  const match = withoutComments.match(/^\s*-?\s*Authoring agent\(s\):\s*(.+)$/im);
  if (!match) {
    return new Set();
  }
  return new Set(
    AUTHOR_FAMILIES.filter((family) =>
      new RegExp(`\\b${family}\\b`, "i").test(match[1]),
    ),
  );
}

function hasRoutineLabel(labels) {
  return (labels || []).some((label) => {
    const name = typeof label === "string" ? label : label?.name;
    return name?.toLowerCase() === ROUTINE_LABEL;
  });
}

function evaluateGate(body, headSha, reviews, labels = []) {
  const authors = authorFamilies(body);
  if (authors.size === 0) {
    return {
      state: "pending",
      description: "record the PR authoring agent family",
    };
  }

  const localResult = localReviewResult(body, headSha);
  if (localResult) return localResult;

  const agentAuthors = new Set(
    [...authors].filter((family) => family !== "Human"),
  );
  if (agentAuthors.size === 0) {
    return {
      state: "success",
      description: "human-authored change; hosted review is not required",
    };
  }

  if (hasRoutineLabel(labels)) {
    return {
      state: "success",
      description: "routine change; outside review is advisory",
    };
  }

  const allowedReviewers = new Set(
    [...REVIEWER_FAMILIES]
      .filter(([, family]) => !agentAuthors.has(family))
      .map(([login]) => login),
  );
  if (allowedReviewers.size === 0) {
    return {
      state: "pending",
      description: "no independent hosted reviewer remains for these authors",
    };
  }

  const latestByReviewer = new Map();
  for (const review of reviews) {
    if (
      review.commit_id === headSha &&
      allowedReviewers.has(review.user?.login)
    ) {
      latestByReviewer.set(review.user.login, review);
    }
  }
  const completed = [...latestByReviewer.values()].find((review) =>
    COMPLETED_REVIEW_STATES.has((review.state || "").toUpperCase()),
  );
  if (!completed) {
    return {
      state: "pending",
      description: "awaiting an independent review of the current head",
    };
  }

  return {
    state: "success",
    description: `${completed.user.login} reviewed the current head`,
    review: completed,
  };
}

async function publishedStatus({ github, context, sha }) {
  const response = await github.rest.repos.getCombinedStatusForRef({
    owner: context.repo.owner,
    repo: context.repo.repo,
    ref: sha,
    per_page: 100,
  });
  return (
    (response.data.statuses || []).find(
      (status) => status.context === STATUS_CONTEXT,
    ) || null
  );
}

async function run({ github, context, core, pullRequest, onlyWhenChanged }) {
  const requested = pullRequest || context.payload.pull_request;
  if (!requested) {
    throw new Error("independent-review gate requires a pull request event");
  }

  // Event/list metadata can be stale. Only live API data controls the verdict.
  const { data: pull } = await github.rest.pulls.get({
    owner: context.repo.owner,
    repo: context.repo.repo,
    pull_number: requested.number,
  });
  if (pull.state !== "open") return null;

  const reviews = await github.paginate(github.rest.pulls.listReviews, {
    owner: context.repo.owner,
    repo: context.repo.repo,
    pull_number: pull.number,
    per_page: 100,
  });
  const result = evaluateGate(pull.body, pull.head.sha, reviews, pull.labels);

  if (onlyWhenChanged) {
    const published = await publishedStatus({
      github,
      context,
      sha: pull.head.sha,
    });
    if (
      published &&
      published.state === result.state &&
      published.description === result.description
    ) {
      core.info(`#${pull.number} unchanged: ${result.state}`);
      return result;
    }
  }

  await github.rest.repos.createCommitStatus({
    owner: context.repo.owner,
    repo: context.repo.repo,
    sha: pull.head.sha,
    state: result.state,
    context: STATUS_CONTEXT,
    description: result.description,
    target_url: pull.html_url,
  });
  core.info(`#${pull.number} ${result.state}: ${result.description}`);
  return result;
}

// Hosted reviewers submit reviews as bot actors, whose events do not reliably
// start a workflow run, so a review of an unchanged head would otherwise leave
// the gate pending until someone re-ran it by hand. The sweep re-evaluates
// every open pull request on a schedule and only writes a status when the
// verdict actually moves.
async function sweep({ github, context, core }) {
  const pulls = await github.paginate(github.rest.pulls.list, {
    owner: context.repo.owner,
    repo: context.repo.repo,
    state: "open",
    per_page: 100,
  });

  let failures = 0;
  for (const pull of pulls) {
    try {
      await run({
        github,
        context,
        core,
        pullRequest: pull,
        onlyWhenChanged: true,
      });
    } catch (error) {
      failures += 1;
      core.warning(`#${pull.number} could not be evaluated: ${error.message}`);
      // Do not leave a previous success looking current after an API failure.
      try {
        await github.rest.repos.createCommitStatus({
          owner: context.repo.owner, repo: context.repo.repo, sha: pull.head.sha,
          state: "error", context: STATUS_CONTEXT,
          description: "review evaluation failed; rerun the trusted sweep",
          target_url: pull.html_url,
        });
      } catch (publishError) {
        core.warning(`#${pull.number} error status could not be published: ${publishError.message}`);
      }
    }
  }

  if (failures) core.setFailed(`${failures} pull request(s) could not be evaluated`);
  core.info(`swept ${pulls.length} open pull request(s)`);
  return pulls.length;
}

module.exports = run;
module.exports.sweep = sweep;
module.exports.authorFamilies = authorFamilies;
module.exports.hasRoutineLabel = hasRoutineLabel;
module.exports.evaluateGate = evaluateGate;
module.exports.REVIEWER_FAMILIES = REVIEWER_FAMILIES;
module.exports.ROUTINE_LABEL = ROUTINE_LABEL;
module.exports.STATUS_CONTEXT = STATUS_CONTEXT;
module.exports.COMPLETED_REVIEW_STATES = COMPLETED_REVIEW_STATES;

module.exports.localReviewResult = localReviewResult;
