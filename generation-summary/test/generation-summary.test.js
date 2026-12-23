import { describe, expect, it } from "vitest";
import { problemsOf, render } from "../src/index.js";

const plan = (extra = {}) => ({
  ossRepository: "spring-projects/spring-security",
  commercialRepository: "spring-projects/spring-security-commercial",
  version: "7.2.0-SNAPSHOT",
  oldVersion: "7.2.0",
  generation: "7.2.x",
  next: "7.3.0-SNAPSHOT",
  nextMajorMinor: "7.3",
  frozenMilestone: "7.3.0-M1",
  activeMilestone: "7.3.0-M2",
  branches: [
    { repository: "oss", branch: "7.2.x", from: "main", exists: false },
    {
      repository: "commercial",
      branch: "embargoed/frozen/7.2.x",
      from: "embargoed/frozen/main",
      exists: false,
    },
    {
      repository: "commercial",
      branch: "embargoed/active/7.2.x",
      from: "embargoed/active/main",
      exists: false,
    },
  ],
  whatsNew: { file: "docs/whats-new.adoc", action: "update", from: "7.2" },
  milestones: {
    source: {
      repository: "spring-projects/spring-security-commercial",
      title: "7.2.0",
      found: true,
    },
    oss: { frozen: { title: "7.3.0-M1", found: false } },
    commercial: {
      frozen: { title: "7.3.0-M1", found: false },
      active: { title: "7.3.0-M2", found: true },
    },
  },
  problems: [],
  ...extra,
});

const apply = {
  branches: [
    {
      repository: "oss",
      branch: "main",
      before: "aaaaaaaa1",
      after: "bbbbbbbb2",
      created: false,
      changed: true,
    },
    {
      repository: "oss",
      branch: "7.2.x",
      before: "",
      after: "aaaaaaaa1",
      created: true,
      changed: true,
    },
  ],
  bump: { commit: "cccccccc3", from: "7.2.0-SNAPSHOT", to: "7.3.0-SNAPSHOT" },
  whatsNew: {
    file: "docs/whats-new.adoc",
    action: "updated",
    from: "7.2",
    to: "7.3",
    commit: "dddddddd4",
  },
  merges: [
    {
      target: "embargoed/frozen/main",
      source: "refs/generation/oss/main",
      outcome: "merged",
      commit: "eeeeeeee5",
    },
    {
      target: "embargoed/active/main",
      source: "refs/generation/commercial/embargoed/frozen/main",
      outcome: "fast-forward",
      commit: "ffffffff6",
    },
  ],
  skipped: [],
  created: { oss: [], commercial: [] },
  problems: [],
};

const steps = {
  "milestone-oss-frozen": { outputs: { created: "true" } },
  "milestone-commercial-frozen": { outputs: { created: "true" } },
  "milestone-commercial-active": { outputs: { created: "false" } },
  copy: { outputs: { copied: "4", skipped: "0" } },
  "close-commercial-frozen": { outputs: { closed: "true" } },
};

describe("generation-summary", () => {
  it("says what was done", () => {
    const markdown = render({
      plan: plan(),
      apply,
      steps,
      dryRun: false,
      status: "success",
    });
    expect(markdown).toContain("# New generation 7.2.x");
    expect(markdown).not.toContain("DRY RUN");
    expect(markdown).toContain("`7.2.0-SNAPSHOT` to `7.3.0-SNAPSHOT`");
    expect(markdown).toContain(
      "What's New `docs/whats-new.adoc`: 7.2 to 7.3, an empty section (ddddddd)",
    );
    expect(markdown).toContain(
      "| `7.2.x` | spring-projects/spring-security | created at aaaaaaa, where main was |",
    );
    expect(markdown).toContain(
      "| `embargoed/active/main` | `embargoed/frozen/main` | fast-forward (fffffff) |",
    );
    expect(markdown).toContain(
      "4 copied from the milestone `7.2.0` to `7.3.0-M1`",
    );
    expect(markdown).toContain(
      "| `7.3.0-M2` | spring-projects/spring-security-commercial | exists, reused |",
    );
    expect(markdown).toContain(
      "Closing `7.3.0-M1` in spring-projects/spring-security-commercial: closed.",
    );
  });

  it("says in a dry run what would be done", () => {
    const markdown = render({
      plan: plan(),
      apply,
      steps,
      dryRun: true,
      status: "success",
    });
    expect(markdown).toContain("DRY RUN");
    expect(markdown).toContain("would be created");
    expect(markdown).toContain("4 would be copied");
    expect(markdown).toContain("would be closed");
  });

  it("says that the copy is left out if the milestone to copy from is missing", () => {
    const p = plan();
    p.milestones.source.found = false;
    const markdown = render({
      plan: p,
      apply,
      steps,
      dryRun: false,
      status: "success",
    });
    expect(markdown).toContain(
      "the copy is left out, as spring-projects/spring-security-commercial has no milestone `7.2.0`",
    );
  });

  it("says that What's New is skipped without a file", () => {
    const p = plan({ whatsNew: { file: "", action: "none" } });
    expect(
      render({ plan: p, apply, steps, dryRun: false, status: "success" }),
    ).toContain("What's New: skipped, as no file was given");
  });

  it("lists every problem, and says FAILED", () => {
    const p = plan({
      problems: ["7.2.x exists already in spring-projects/spring-security"],
    });
    const a = { ...apply, problems: ["Merging x into y conflicts in z"] };
    const markdown = render({
      plan: p,
      apply: a,
      dryRun: true,
      status: "success",
    });
    expect(markdown).toContain("## 2 problems");
    expect(markdown).toContain(
      "- 7.2.x exists already in spring-projects/spring-security",
    );
    expect(markdown).toContain("- Merging x into y conflicts in z");
    expect(markdown).toContain("FAILED");
  });

  it("says that a branch exists already", () => {
    const p = plan({ problems: ["x"] });
    p.branches[0].exists = true;
    expect(render({ plan: p, dryRun: true, status: "success" })).toContain(
      "`7.2.x` (EXISTS)",
    );
  });

  it("says that the run stopped before the plan", () => {
    expect(render({ dryRun: false, status: "failure" })).toContain(
      "The run stopped before it made a plan.",
    );
  });

  it("says that the milestones were not reached", () => {
    const markdown = render({
      plan: plan(),
      apply,
      steps: {},
      dryRun: false,
      status: "failure",
    });
    expect(markdown).toContain("not reached");
  });

  it("collects the problems of the plan, the apply step and the push check", () => {
    expect(
      problemsOf({
        plan: { problems: ["a"] },
        apply: { problems: ["b"] },
        push: { problems: ["c"] },
      }),
    ).toEqual(["a", "b", "c"]);
  });
});
