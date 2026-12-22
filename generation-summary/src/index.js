import fs from "node:fs";
import path from "node:path";
import * as core from "@actions/core";
import { execute, isMain } from "./run.js";
import { addSummary, table } from "./summary.js";

const read = (file) => {
  if (!file || !fs.existsSync(file)) {
    return undefined;
  }
  return JSON.parse(fs.readFileSync(file, "utf8"));
};

const short = (sha) => (sha ? sha.slice(0, 7) : "");
const code = (text) => `\`${text}\``;

/** Every problem that the plan, the apply step and the push check found, in this order. */
export function problemsOf({ plan, apply, push }) {
  return [
    ...(plan?.problems ?? []),
    ...(apply?.problems ?? []),
    ...(push?.problems ?? []),
  ];
}

/** The branches, with what is done to each: created at a commit, or moved by a merge. */
function branchesTable({ plan, apply, dryRun }) {
  const rows = [];
  const named = (b) =>
    b.exists ? `${code(b.branch)} (EXISTS)` : code(b.branch);
  for (const b of apply?.branches ?? []) {
    const repository =
      b.repository === "oss" ? plan.ossRepository : plan.commercialRepository;
    const what = b.created
      ? `${dryRun ? "would be created" : "created"} at ${short(b.after)}, where ${plan.branches.find((p) => p.branch === b.branch)?.from ?? "main"} was`
      : b.changed
        ? `${short(b.before)} to ${short(b.after)}`
        : "unchanged";
    rows.push([named(b), repository, what]);
  }
  if (rows.length === 0) {
    for (const b of plan.branches ?? []) {
      rows.push([
        named(b),
        b.repository === "oss" ? plan.ossRepository : plan.commercialRepository,
        b.exists ? "exists already" : "would be created",
      ]);
    }
  }
  return table(["Branch", "Repository", dryRun ? "Would be" : "Done"], rows);
}

function mergesSection(apply) {
  if (!apply?.merges?.length) {
    return "";
  }
  const rows = apply.merges.map((m) => [
    code(m.target),
    code(m.source.replace(/^refs\/generation\/(oss|commercial)\//, "")),
    m.outcome === "up-to-date"
      ? "up to date, nothing to merge"
      : m.outcome === "conflict"
        ? "CONFLICT"
        : `${m.outcome}${m.commit ? ` (${short(m.commit)})` : ""}`,
  ]);
  return `## Merges\n${table(["Into", "From", "Result"], rows)}`;
}

function whatsNewLine(plan, apply) {
  const file = plan.whatsNew?.file;
  if (!file) {
    return "What's New: skipped, as no file was given (the input `whats-new-file`).";
  }
  const done = apply?.whatsNew;
  if (done?.action === "updated") {
    return `What's New ${code(file)}: ${done.from} to ${done.to}, an empty section (${short(done.commit)}).`;
  }
  if (plan.whatsNew.action === "current" || done?.action === "current") {
    return `What's New ${code(file)}: has the section of ${plan.nextMajorMinor} already, left alone.`;
  }
  if (plan.whatsNew.action === "update") {
    return `What's New ${code(file)}: would be changed from ${plan.whatsNew.from} to ${plan.nextMajorMinor}, an empty section.`;
  }
  return `What's New ${code(file)}: not changed.`;
}

const outputsOf = (steps, id) => steps?.[id]?.outputs;

/** What a step that ensures a milestone did, in words. */
function ensured(steps, id, dryRun) {
  const outputs = outputsOf(steps, id);
  if (!outputs) {
    return "not reached";
  }
  const parts = [];
  parts.push(
    outputs.created === "true"
      ? dryRun
        ? "would be created"
        : "created"
      : "exists, reused",
  );
  return parts.join(", ");
}

function closing(steps, id, dryRun) {
  const outputs = outputsOf(steps, id);
  if (!outputs) {
    return "not reached";
  }
  if (outputs.closed === "true") {
    return dryRun ? "would be closed" : "closed";
  }
  return "closed already, left alone";
}

function milestonesSection({ plan, steps, dryRun }) {
  const m = plan.milestones;
  if (!m) {
    return "";
  }
  const rows = [
    [
      code(plan.frozenMilestone),
      plan.ossRepository,
      ensured(steps, "milestone-oss-frozen", dryRun),
    ],
    [
      code(plan.frozenMilestone),
      plan.commercialRepository,
      ensured(steps, "milestone-commercial-frozen", dryRun),
    ],
    [
      code(plan.activeMilestone),
      plan.commercialRepository,
      ensured(steps, "milestone-commercial-active", dryRun),
    ],
  ];
  const lines = [
    `## Milestones\n${table(["Milestone", "Repository", dryRun ? "Would be" : "Done"], rows)}`,
  ];
  const copy = outputsOf(steps, "copy");
  if (!m.source.found) {
    lines.push(
      `Issues: the copy is left out, as ${plan.commercialRepository} has no milestone ${code(m.source.title)}.`,
    );
  } else if (copy) {
    lines.push(
      `Issues: ${copy.copied} ${dryRun ? "would be copied" : "copied"} from the milestone ${code(m.source.title)} to ${code(plan.frozenMilestone)} in ${plan.commercialRepository}, and ${copy.skipped} skipped, as they were copied already.`,
    );
  } else {
    lines.push(
      `Issues: not reached (they are copied from the milestone ${code(m.source.title)} to ${code(plan.frozenMilestone)} in ${plan.commercialRepository}).`,
    );
  }
  lines.push(
    `Closing ${code(plan.frozenMilestone)} in ${plan.commercialRepository}: ${closing(steps, "close-commercial-frozen", dryRun)}.`,
  );
  return lines.join("\n\n");
}

function pushSection(push, dryRun) {
  if (!push) {
    return "";
  }
  const list = (branches) =>
    branches.map((b) => code(b.branch)).join(", ") || "none";
  const verb = dryRun || push.mode === "check" ? "Would push" : "Pushed";
  return [
    "## Push",
    `- ${verb} to OSS, first, in one atomic push: ${list(push.oss.branches)}`,
    `- ${verb} to the commercial repository, in one atomic push: ${list(push.commercial.branches)}`,
    push.leakCheck.problems.length === 0
      ? `- OSS leak check: ${push.leakCheck.commits} new commits, all made by this run, none of them in a commercial branch: OK`
      : `- OSS leak check: FAILED:\n${push.leakCheck.problems.map((p) => `  - ${p}`).join("\n")}`,
  ].join("\n");
}

/**
 * The summary of the creation of a generation, as markdown. Every part is optional, as the run
 * may have stopped before it: the plan came first, then what was applied, and pushed.
 */
export function render({ plan, apply, push, steps, dryRun, status }) {
  const parts = [];
  const problems = problemsOf({ plan, apply, push });
  const flags = [
    dryRun ? "DRY RUN" : "",
    status === "failure" || problems.length > 0 ? "FAILED" : "",
  ]
    .filter(Boolean)
    .join("   ");
  parts.push(
    `# New generation ${plan?.generation ?? "?"}${flags ? `     ${flags}` : ""}`,
  );
  if (!plan) {
    parts.push("The run stopped before it made a plan.");
    return parts.join("\n\n");
  }
  if (problems.length > 0) {
    parts.push(
      `## ${problems.length === 1 ? "A problem" : `${problems.length} problems`}\n${dryRun ? "" : "Nothing was pushed.\n\n"}${problems.map((p) => `- ${p}`).join("\n")}`,
    );
  }
  if (plan.generation) {
    parts.push(
      `## Versions\n${table(
        ["What", "Value"],
        [
          ["main now", code(plan.version)],
          ["Generation", code(plan.generation)],
          ["main moves to", code(plan.next)],
          ["Frozen milestone", code(plan.frozenMilestone)],
          ["Active milestone", code(plan.activeMilestone)],
        ],
      )}\n\n${apply?.bump ? `Version commit on main (${short(apply.bump.commit)}): ${code(apply.bump.from)} to ${code(apply.bump.to)}.` : "The version commit on main is not made."}\n\n${whatsNewLine(plan, apply)}`,
    );
    parts.push(`## Branches\n${branchesTable({ plan, apply, dryRun })}`);
  }
  const merges = mergesSection(apply);
  if (merges) {
    parts.push(merges);
  }
  for (const skipped of apply?.skipped ?? []) {
    parts.push(`Skipped: ${skipped}.`);
  }
  const push_ = pushSection(push, dryRun);
  if (push_) {
    parts.push(push_);
  }
  const milestones = milestonesSection({ plan, steps, dryRun });
  if (milestones) {
    parts.push(milestones);
  }
  return parts.join("\n\n");
}

export async function main() {
  const base = process.env.RUNNER_TEMP ?? process.cwd();
  const file = (name, fallback) =>
    core.getInput(name) || path.join(base, "create-generation", fallback);
  const stepsInput = core.getInput("steps");
  const input = {
    plan: read(file("plan-file", "plan.json")),
    apply: read(file("apply-file", "apply.json")),
    push: read(file("push-file", "push.json")),
    steps: stepsInput ? JSON.parse(stepsInput) : undefined,
    dryRun: core.getInput("dry-run") === "true",
    status: core.getInput("job-status"),
  };
  addSummary(render(input));
  const problems = problemsOf(input);
  if (problems.length > 0 && core.getInput("job-status") !== "failure") {
    core.setFailed(
      `The generation has ${problems.length === 1 ? "a problem" : `${problems.length} problems`}: ${input.dryRun ? "this was a dry run, and nothing would have been pushed" : "nothing was pushed"}. See the summary.`,
    );
  }
}

if (isMain(import.meta.url)) {
  execute(main);
}
