const REVIEWER_FAMILIES = new Map([
  ["copilot-pull-request-reviewer[bot]", "Copilot"],
  ["chatgpt-codex-connector[bot]", "Codex"],
]);

const AUTHOR_FAMILIES = ["Claude", "Codex", "Copilot", "Human"];
const ROUTINE_LABEL = "review:routine";
const STATUS_CONTEXT = "review-evidence";
const COMPLETED_REVIEW_STATES = new Set([
  "APPROVED",
  "CHANGES_REQUESTED",
  "COMMENTED",
]);

// Examples and template comments are not review declarations.
function visibleBody(body) {
  let fence = null;
  let htmlCode = null;
  let comment = false;
  function columns(spaces) {
    return [...spaces].reduce((count, char) => count + (char === "\t" ? 4 - count % 4 : 1), 0);
  }
  function startsCode(line) {
    const opening = line.match(/^( {0,3})((?:[-+*]|\d{1,9}[.)])[ \t]+)?(`{3,}|~{3,})(.*)$/);
    if (opening && (opening[3][0] === "~" || !opening[4].includes("`"))) {
      fence = { marker: opening[3], indent: opening[2] ? columns(opening[1] + opening[2]) : 0 };
      return true;
    }
    const htmlOpening = line.match(/^ {0,3}<(pre|code|script|style|textarea)(?:[ \t>])/i);
    if (htmlOpening) {
      const tag = htmlOpening[1];
      if (!new RegExp(`</${tag}\\s*>`, "i").test(line)) htmlCode = tag;
      return true;
    }
    return false;
  }
  return (body || "").replace(/\r\n?/g, "\n").split("\n").map((raw) => {
    if (fence) {
      const closing = raw.match(/^([ \t]*)(`{3,}|~{3,})[ \t]*$/);
      if (closing && columns(closing[1]) >= fence.indent && columns(closing[1]) <= fence.indent + 3 &&
          closing[2][0] === fence.marker[0] && closing[2].length >= fence.marker.length) fence = null;
      return "";
    }
    if (htmlCode) {
      if (new RegExp(`</${htmlCode}\\s*>`, "i").test(raw)) htmlCode = null;
      return "";
    }
    // Code examples can contain literal HTML comment delimiters. Do not let
    // those delimiters hide real declarations after the example ends.
    if (!comment && (/^(?: {4}| {0,3}\t)/.test(raw) || startsCode(raw))) return "";
    let line = "";
    let rest = raw;
    while (rest) {
      if (comment) {
        const end = rest.indexOf("-->");
        if (end === -1) break;
        rest = rest.slice(end + 3);
        comment = false;
      } else {
        const start = rest.indexOf("<!--");
        if (start === -1) { line += rest; break; }
        line += rest.slice(0, start);
        rest = rest.slice(start + 4);
        comment = true;
      }
    }
    return /^(?: {4}| {0,3}\t)/.test(line) || startsCode(line) ? "" : line;
  }).join("\n");
}

function declaration(body, name) {
  const lines = [...body.matchAll(new RegExp(`^(?:-[ \t]+)?${name}:[ \t]*([^\\n]*)$`, "gim"))];
  return lines.length === 1 ? lines[0][1].trim() : null;
}

function substantive(value) {
  return Boolean(value?.trim()) &&
    !/^<[^>]*>$/.test(value.trim()) &&
    !/^(?:\.{2,}|…+|[-?]+)$/.test(value.trim()) &&
    !/^(?:todo|tbd|pending|unresolved|not reviewed)\b/i.test(value.trim()) &&
    !/^(?:n\/a|none|not run)[.!]?$/i.test(value.trim());
}

function localReviewResult(body, headSha) {
  const visible = visibleBody(body);
  const reviewedHead = declaration(visible, "Review head");
  if (!reviewedHead || !/^[a-f0-9]{40}$/i.test(reviewedHead) || reviewedHead.toLowerCase() !== headSha.toLowerCase()) {
    return { state: "pending", description: "record local review evidence for the current full head SHA" };
  }
  const problems = [];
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
      problems.push({ state: "pending", description: `record one valid ${name.toLowerCase()} verdict with evidence or N/A reason` });
      continue;
    }
    if (verdict === "BLOCKER") {
      return { state: "failure", description: `${name.toLowerCase()} BLOCKER must be fixed and re-reviewed` };
    }
    if (!substantive(fields.get(verdict === "N/A" ? "reason" : "evidence"))) {
      problems.push({ state: "pending", description: `${name.toLowerCase()} review needs ${verdict === "N/A" ? "an N/A reason" : "concrete evidence"}` });
    }
    if (verdict === "CONCERN" && !["resolution", "override"].some((key) => substantive(fields.get(key)))) {
      return { state: "failure", description: `${name.toLowerCase()} CONCERN needs a resolution or reasoned override` };
    }
  }
  return problems[0] || null;
}

function authorFamilies(body) {
  const line = declaration(visibleBody(body), "Authoring agent\\(s\\)");
  const authors = new Set();
  if (!line) return authors;
  for (const entry of line.split(",")) {
    const name = entry.trim().toLowerCase();
    const family = AUTHOR_FAMILIES.find(value => value.toLowerCase() === name);
    if (!family) return new Set();
    authors.add(family);
  }
  return authors;
}

function hasRoutineLabel(labels) {
  return (labels || []).some((label) => {
    const name = typeof label === "string" ? label : label?.name;
    return name?.toLowerCase() === ROUTINE_LABEL;
  });
}

function evaluateGate(body, headSha, reviews, labels = []) {
  const localResult = localReviewResult(body, headSha);
  if (localResult) return localResult;

  const authors = authorFamilies(body);
  if (authors.size === 0) {
    return {
      state: "pending",
      description: "use one Authoring agent(s) line with comma-separated names from Claude, Codex, Copilot, Human",
    };
  }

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
      needsHostedReview: true,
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

// Commit statuses are shared by every PR with that head, so publish one
// aggregate verdict per SHA. No PR may overwrite another PR's blocker.
function aggregate(entries) {
  const priority = { success: 0, pending: 1, failure: 2, error: 3 };
  const selected = entries.reduce((worst, entry) =>
    priority[entry.result.state] > priority[worst.result.state] ? entry : worst);
  const description = entries.length === 1 ? selected.result.description :
    `#${selected.pull.number}: ${selected.result.description} (${entries.length} PRs share this head)`;
  return { ...selected.result, description: description.slice(0, 140), pull: selected.pull };
}

function reviewInputs(pull) {
  return JSON.stringify([
    pull.state, pull.head.sha, pull.body,
    (pull.labels || []).map((label) => typeof label === "string" ? label : label.name).sort(),
  ]);
}

async function sweep({ github, context, core }) {
  const pulls = await github.paginate(github.rest.pulls.list, {
    owner: context.repo.owner, repo: context.repo.repo, state: "open", per_page: 100,
  });
  const byHead = new Map();
  let failures = 0;
  for (const listed of pulls) {
    let pull = listed;
    let result;
    try {
      // Event/list metadata can be stale. Once known, retain the live SHA even
      // if reading reviews fails, so an old success cannot survive that error.
      ({ data: pull } = await github.rest.pulls.get({
        owner: context.repo.owner, repo: context.repo.repo, pull_number: listed.number,
      }));
      if (pull.state !== "open") continue;
      result = evaluateGate(pull.body, pull.head.sha, [], pull.labels);
      if (result.needsHostedReview) {
        const reviews = await github.paginate(github.rest.pulls.listReviews, {
          owner: context.repo.owner, repo: context.repo.repo,
          pull_number: pull.number, per_page: 100,
        });
        result = evaluateGate(pull.body, pull.head.sha, reviews, pull.labels);
      }
    } catch (error) {
      failures += 1;
      core.warning(`#${pull.number} could not be evaluated: ${error.message}`);
      result = { state: "error", description: "review evaluation failed; rerun the trusted sweep" };
    }
    const entries = byHead.get(pull.head.sha) || [];
    entries.push({ pull, result });
    byHead.set(pull.head.sha, entries);
  }

  // Recheck every evaluated PR before publishing any result. A PR from a
  // non-passing group can move onto a passing head too. Include observed moves
  // in the destination aggregate rather than issuing a second status write.
  for (const entry of [...byHead.values()].flat()) {
    try {
      const { data: current } = await github.rest.pulls.get({
        owner: context.repo.owner, repo: context.repo.repo, pull_number: entry.pull.number,
      });
      if (reviewInputs(current) !== reviewInputs(entry.pull)) {
        entry.result = { state: "pending",
          description: "PR metadata changed during review; rerun the trusted sweep" };
        if (current.state === "open" && current.head.sha !== entry.pull.head.sha) {
          const destination = byHead.get(current.head.sha) || [];
          destination.push({ pull: current, result: entry.result });
          byHead.set(current.head.sha, destination);
        }
      }
    } catch (error) {
      failures += 1;
      core.warning(`#${entry.pull.number} could not be rechecked: ${error.message}`);
      entry.result = { state: "error", description: "review recheck failed; rerun the trusted sweep" };
    }
  }

  for (const [sha, entries] of byHead) {
    const result = aggregate(entries);
    try {
      const published = await publishedStatus({ github, context, sha });
      if (published?.state === result.state && published?.description === result.description) {
        core.info(`${sha} unchanged: ${result.state}`);
        continue;
      }
      await github.rest.repos.createCommitStatus({
        owner: context.repo.owner, repo: context.repo.repo, sha,
        state: result.state, context: STATUS_CONTEXT,
        description: result.description, target_url: result.pull.html_url,
      });
      core.info(`${sha} ${result.state}: ${result.description}`);
    } catch (error) {
      failures += 1;
      core.warning(`${sha} status could not be published: ${error.message}`);
      try {
        await github.rest.repos.createCommitStatus({
          owner: context.repo.owner, repo: context.repo.repo, sha,
          state: "error", context: STATUS_CONTEXT,
          description: "review publication failed; rerun the trusted sweep",
          target_url: result.pull.html_url,
        });
      } catch (publishError) {
        core.warning(`${sha} error status could not be published: ${publishError.message}`);
      }
    }
  }
  if (failures) core.setFailed(`${failures} review evaluation/publication error(s)`);
  core.info(`swept ${pulls.length} open pull request(s)`);
  return pulls.length;
}

module.exports = { sweep, authorFamilies, hasRoutineLabel, evaluateGate, localReviewResult,
  REVIEWER_FAMILIES, ROUTINE_LABEL, STATUS_CONTEXT, COMPLETED_REVIEW_STATES };
