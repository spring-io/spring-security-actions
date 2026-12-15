import { describe, expect, it } from "vitest";
import { renderAll } from "../src/index.js";
import { parseVersions, syncAll, syncMilestone } from "../src/sync.js";
import {
  HOST,
  OSS,
  TRAINS,
  fakeGitHub,
  milestone,
  trainYaml,
} from "./support/fake.js";

const due = (date) => `${date}T00:00:00Z`;
const common = { project: "spring-security", trainRepository: TRAINS };

/**
 * A project the way it is before the first sync: OSS 7.0.9 and 7.1.3, due on the train 2026.11.19,
 * with nothing in their descriptions, their mirrors, hotfixes, and a trackers, a long-term
 * support milestone that has its line, and the ones that are not touched.
 */
function project({ joined = true } = {}) {
  const oss = {
    "7.0.9": milestone(OSS, "7.0.9", { due_on: due("2026-11-19") }),
    "7.1.3": milestone(OSS, "7.1.3", { due_on: due("2026-11-19") }),
    old: milestone(OSS, "7.0.8", {
      state: "closed",
      due_on: due("2026-10-22"),
    }),
    branch: milestone(OSS, "7.0.x"),
    // open, and never in a train: no due date, no line
    undated: milestone(OSS, "7.0.11"),
  };
  const host = {
    m709: milestone(HOST, "7.0.9", { due_on: "2026-11-19T12:00:00Z" }),
    h709: milestone(HOST, "7.0.9.1", { due_on: "2026-12-17T12:00:00Z" }),
    m713: milestone(HOST, "7.1.3", { due_on: "2026-11-19T12:00:00Z" }),
    h713: milestone(HOST, "7.1.3.1"),
    tracker: milestone(HOST, "7.0.10", { due_on: "2026-12-17T12:00:00Z" }),
    lts: milestone(HOST, "5.8.30", {
      due_on: "2026-12-17T12:00:00Z",
      description: "Release Train: 2026.11.19",
    }),
    ltsOld: milestone(HOST, "5.8.29", { state: "closed" }),
    other: milestone(HOST, "6.4.21"),
  };
  const github = fakeGitHub({
    milestones: { [OSS]: Object.values(oss), [HOST]: Object.values(host) },
    branches: [
      "release/7.0.9",
      "release/7.0.9.1",
      "release/7.1.3",
      "release/7.1.3.1",
      "release/5.8.30",
      "embargoed/lts/5.8.x",
    ],
    versions: {
      "embargoed/frozen/7.0.x": "7.0.9-SNAPSHOT",
      "embargoed/active/7.0.x": "7.0.9-SNAPSHOT",
      "embargoed/frozen/7.1.x": "7.1.3-SNAPSHOT",
      "embargoed/active/7.1.x": "7.1.3-SNAPSHOT",
      "embargoed/lts/5.8.x": "5.8.30-SNAPSHOT",
    },
    trains: {
      "2026.10.22": trainYaml({ joined: ["7.0.9", "7.0.9.1"] }),
      "2026.12.17": trainYaml({ availability: "2027-01-21" }),
      "2026.11.19": trainYaml({
        availability: "2026-12-17",
        joined: joined
          ? ["7.0.9", "7.0.9.1", "7.1.3", "7.1.3.1", "5.8.30"]
          : [],
      }),
    },
  });
  return { github, oss, host };
}

describe("a dry run of one milestone", () => {
  it("writes nothing and starts nothing, and says what it would do", async () => {
    const { github, oss } = project({ joined: false });
    const { actions, events } = await syncMilestone(
      {
        repository: OSS,
        milestone: "7.0.9",
        changes: { due_on: { from: "2026-10-22T00:00:00Z" } },
        dryRun: true,
        ...common,
      },
      { octokit: github },
    );
    expect(github.updates).toEqual([]);
    expect(github.dispatches).toEqual([]);
    expect(oss["7.0.9"].description).toBe("");
    expect(actions.join("\n")).toMatch(/would change .*7\.0\.9/);
    expect(actions.join("\n")).toMatch(/would be rebuilt/);
    expect(events.filter((e) => e.type === "rebuild")).toHaveLength(2);
  });

  it("does what it said when it is not a dry run", async () => {
    const options = {
      repository: OSS,
      milestone: "7.0.9",
      changes: { due_on: { from: "2026-10-22T00:00:00Z" } },
      ...common,
    };
    const dry = await syncMilestone(
      { ...options, dryRun: true },
      { octokit: project({ joined: false }).github },
    );
    const { github } = project({ joined: false });
    const real = await syncMilestone(options, {
      octokit: github,
      sleep: async () => {},
      intervalMs: 0,
    });
    expect(real.events.map((e) => e.type)).toEqual(
      dry.events.map((e) => e.type),
    );
    // it leaves the train of the old date, and builds the branches again to join the new one
    expect(github.dispatches.map((d) => d.ref)).toEqual([
      "release/7.0.9",
      "release/7.0.9.1",
      "embargoed/frozen/7.0.x",
      "embargoed/active/7.0.x",
    ]);
  });
});

describe("syncAll", () => {
  it("syncs the open OSS milestones of releases, with their mirrors and hotfixes, and the long-term support ones", async () => {
    const { github } = project();
    const { results, totals } = await syncAll(
      { repository: OSS, dryRun: true, ...common },
      { octokit: github },
    );
    expect(
      results.map((r) => `${r.repository === OSS ? "oss" : "host"} ${r.title}`),
    ).toEqual(["oss 7.0.9", "oss 7.1.3", "host 5.8.30"]);
    expect(github.updates).toEqual([]);
    expect(github.dispatches).toEqual([]);
    // the OSS milestone, the mirror and the hotfix of each of the two releases, and the tracker of 7.0.10 (its hotfix joined)
    expect(totals).toEqual({
      milestones: 3,
      descriptions: 7,
      dueDates: 1,
      leaves: 0,
      rebuilds: 0,
    });
  });

  it("leaves alone the closed milestones, the trackers, and what is not a release", async () => {
    const { github } = project();
    const { results } = await syncAll(
      { repository: OSS, dryRun: true, ...common },
      { octokit: github },
    );
    const titles = results.map((r) => r.title);
    // 6.4.21 has no line and no long-term support branch: it is not one
    for (const left of [
      "7.0.8",
      "7.0.x",
      "7.0.10",
      "5.8.29",
      "7.0.9.1",
      "6.4.21",
      "7.0.11",
    ]) {
      expect(titles).not.toContain(left);
    }
  });

  it("syncs an OSS milestone whose due date was cleared, if its description still has the line", async () => {
    const { github, oss, host } = project();
    oss["7.0.9"].due_on = null;
    oss["7.0.9"].description = "Release Train: 2026.11.19";
    const { results } = await syncAll(
      { repository: OSS, dryRun: true, ...common },
      { octokit: github },
    );
    expect(results.map((r) => r.title)).toContain("7.0.9");
    // the commercial milestones of a milestone that is skipped are not touched
    const skipped = await syncAll(
      { repository: OSS, dryRun: true, ...common },
      { octokit: project().github },
    );
    expect(skipped.results.map((r) => r.title)).not.toContain("7.0.11");
    expect(host.lts.title).toBe("5.8.30");
  });

  it("is the same from the commercial repository", async () => {
    const a = await syncAll(
      { repository: OSS, dryRun: true, ...common },
      { octokit: project().github },
    );
    const b = await syncAll(
      { repository: HOST, dryRun: true, ...common },
      { octokit: project().github },
    );
    expect(b.totals).toEqual(a.totals);
  });

  it("writes it for real, and a second run has nothing to change", async () => {
    const { github, oss, host } = project();
    const first = await syncAll(
      { repository: OSS, ...common },
      { octokit: github },
    );
    expect(first.totals.descriptions).toBe(7);
    expect(oss["7.0.9"].description).toBe("Release Train: 2026.11.19");
    expect(host.h709.description).toBe("Release Train: 2026.11.19");
    expect(host.m709.description).toMatch(
      /^Release Train: 2026\.11\.19\nOSS milestone: /,
    );
    expect(host.h713.due_on).toBe("2026-12-17T12:00:00Z");
    const second = await syncAll(
      { repository: OSS, ...common },
      { octokit: github },
    );
    expect(second.totals).toEqual({
      milestones: 3,
      descriptions: 0,
      dueDates: 0,
      leaves: 0,
      rebuilds: 0,
    });
  });

  it("leaves the train that a description names, when it is not the one of the due date, and counts it", async () => {
    const { github, oss } = project();
    oss["7.0.9"].description = "Release Train: 2026.10.22";
    const { totals } = await syncAll(
      { repository: OSS, ...common },
      { octokit: github },
    );
    expect(totals.leaves).toBe(2);
    expect(github.dispatches.map((d) => d.workflow)).toEqual([
      "release-train-leave.yml",
      "release-train-leave.yml",
    ]);
  });

  it("does not start a rebuild: the nightly run does that for all the branches", async () => {
    const { github } = project({ joined: false });
    const { totals } = await syncAll(
      { repository: OSS, ...common },
      { octokit: github },
    );
    expect(totals.rebuilds).toBe(0);
    expect(github.dispatches).toEqual([]);
  });

  it("starts nothing with dispatch false", async () => {
    const { github, oss } = project();
    oss["7.0.9"].description = "Release Train: 2026.10.22";
    const { totals } = await syncAll(
      { repository: OSS, dispatch: false, ...common },
      { octokit: github },
    );
    expect(totals.leaves).toBe(0);
    expect(github.dispatches).toEqual([]);
  });
});

describe("syncAll with a release train", () => {
  const options = { repository: OSS, train: "2026.12.17", ...common };
  const run = (github, more = {}) =>
    syncAll({ ...options, ...more }, { octokit: github });

  it("moves the current releases, with their mirrors, hotfixes and long-term support, and not the rest", async () => {
    const { github, oss, host } = project();
    const { results, only } = await run(github);
    // the release of each frozen branch and each long-term support branch: not the active ones
    expect(
      results.map((r) => `${r.repository === OSS ? "oss" : "host"} ${r.title}`),
    ).toEqual(["oss 7.0.9", "oss 7.1.3", "host 5.8.30"]);
    expect(only).toEqual(["7.0.9", "7.0.9.1", "7.1.3", "7.1.3.1", "5.8.30"]);
    for (const title of ["7.0.9", "7.1.3"]) {
      expect(oss[title].due_on).toBe("2026-12-17T12:00:00Z");
    }
    expect(host.m709.due_on).toBe("2026-12-17T12:00:00Z");
    // the hotfix is due on the commercial general availability of the train, at once
    expect(host.h709.due_on).toBe("2027-01-21T12:00:00Z");
    expect(host.h713.due_on).toBe("2027-01-21T12:00:00Z");
    expect(host.lts.description).toBe("Release Train Requested: 2026.12.17");
    // the trackers of the next train, and what is not a release, are not touched
    expect(oss.undated.due_on).toBeNull();
    expect(host.tracker.due_on).toBe("2026-12-17T12:00:00Z");
    expect(host.tracker.description).toBe("");
    expect(host.other.description).toBe("");
    expect(
      github.updates
        .map((u) => u.number)
        .filter((n) => n === oss.undated.number),
    ).toEqual([]);
  });

  it("asks for the train, and does not say that it joined until the train says it: that is after the rebuild", async () => {
    const { github, oss, host } = project();
    await run(github);
    expect(oss["7.0.9"].description).toBe(
      "Release Train Requested: 2026.12.17",
    );
    expect(host.h709.description).toBe("Release Train Requested: 2026.12.17");
  });

  it("makes the releases leave the train that they are in, and only that one", async () => {
    // 7.0.9 and 7.1.3 were due on 2026.11.19, and joined it, with their hotfixes, and 5.8.30 names it
    const { github } = project({ joined: true });
    const { totals } = await run(github);
    expect(totals.leaves).toBe(5);
    expect(
      github.dispatches.map((d) => `${d.workflow} ${d.ref}`).sort(),
    ).toEqual([
      "release-train-leave.yml release/5.8.30",
      "release-train-leave.yml release/7.0.9",
      "release-train-leave.yml release/7.0.9.1",
      "release-train-leave.yml release/7.1.3",
      "release-train-leave.yml release/7.1.3.1",
    ]);
    // a train that none of them joined has nothing to leave
    const none = project({ joined: false });
    expect((await run(none.github)).totals.leaves).toBe(0);
    expect(none.github.dispatches).toEqual([]);
  });

  it("says that a release cannot leave a train in which it is ready, and changes nothing else of it", async () => {
    const { oss, host } = project();
    oss["7.0.9"].description = "Release Train: 2026.10.22";
    const github = fakeGitHub({
      milestones: { [OSS]: Object.values(oss), [HOST]: Object.values(host) },
      branches: ["release/7.0.9", "release/7.0.9.1"],
      versions: {
        "embargoed/frozen/7.0.x": "7.0.9-SNAPSHOT",
        "embargoed/active/7.0.x": "7.0.9-SNAPSHOT",
      },
      trains: {
        "2026.10.22": trainYaml({
          joined: ["7.0.9", "7.0.9.1"],
          ready: ["7.0.9"],
        }),
        "2026.12.17": trainYaml({ availability: "2027-01-21" }),
      },
    });
    await syncAll({ ...options, versions: ["7.0.9"] }, { octokit: github });
    // the error is next to the state: it is still in the train that it cannot leave
    expect(oss["7.0.9"].description).toBe(
      "Release Train: 2026.10.22\nERROR: Cannot leave the Release Train 2026.10.22: it is ready",
    );
    expect(oss["7.0.9"].due_on).toBe("2026-11-19T00:00:00Z");
    expect(github.dispatches).toEqual([]);
  });

  it("moves the versions that are named, and only them", async () => {
    const { github, oss } = project();
    const { results, only } = await run(github, { versions: ["7.1.3"] });
    expect(results.map((r) => r.title)).toEqual(["7.1.3"]);
    expect(only).toEqual(["7.1.3", "7.1.3.1"]);
    expect(oss["7.1.3"].due_on).toBe("2026-12-17T12:00:00Z");
    expect(oss["7.0.9"].due_on).toBe("2026-11-19T00:00:00Z");
    const lts = project();
    const named = await run(lts.github, { versions: ["5.8.30"] });
    expect(named.only).toEqual(["5.8.30"]);
    expect(lts.host.lts.description).toBe(
      "Release Train Requested: 2026.12.17",
    );
  });

  it("fails for a version that is not an open milestone of a release", async () => {
    const { github } = project();
    await expect(run(github, { versions: ["7.0.8"] })).rejects.toThrow(
      /7\.0\.8 is not an open milestone/,
    );
    await expect(run(github, { versions: ["6.4.21"] })).rejects.toThrow(
      /6\.4\.21 is not an open milestone/,
    );
    expect(github.updates).toEqual([]);
  });

  it("fails, and writes nothing, for a train that does not exist", async () => {
    const { github } = project();
    await expect(run(github, { train: "2030.01.01" })).rejects.toThrow(
      /2030\.01\.01 does not exist/,
    );
    expect(github.updates).toEqual([]);
    expect(github.dispatches).toEqual([]);
  });

  it("writes nothing and starts nothing in a dry run, and says what it would do", async () => {
    const { github, oss } = project({ joined: true });
    const { results } = await run(github, { dryRun: true });
    expect(github.updates).toEqual([]);
    expect(github.dispatches).toEqual([]);
    expect(oss["7.0.9"].due_on).toBe("2026-11-19T00:00:00Z");
    const said = results.flatMap((r) => r.actions).join("\n");
    expect(said).toMatch(/would change .* 7\.0\.9: due 2026-12-17/);
    expect(said).toMatch(/7\.0\.9 would leave the release train 2026\.11\.19/);
  });

  it("changes nothing when it is done again", async () => {
    const { github } = project();
    await run(github);
    const again = await run(github);
    expect(again.totals.descriptions).toBe(0);
    expect(again.totals.dueDates).toBe(0);
  });
});

describe("parseVersions", () => {
  it("reads commas and spaces", () => {
    expect(parseVersions("7.0.10, 7.1.4  6.5.15,\n7.2.0-RC1")).toEqual([
      "7.0.10",
      "7.1.4",
      "6.5.15",
      "7.2.0-RC1",
    ]);
    expect(parseVersions("")).toEqual([]);
    expect(parseVersions(undefined)).toEqual([]);
  });

  it("fails for a hotfix, and for what is not a release", () => {
    expect(() => parseVersions("7.0.10.1")).toThrow(/follows its release/);
    expect(() => parseVersions("7.0.x")).toThrow(
      /not the version of a release/,
    );
  });
});

describe("renderAll", () => {
  it("says that it is a dry run, what each milestone would do, and the totals", async () => {
    const { github } = project();
    const { results, totals } = await syncAll(
      { repository: OSS, dryRun: true, ...common },
      { octokit: github },
    );
    const markdown = renderAll({
      repository: OSS,
      dryRun: true,
      results,
      totals,
    });
    expect(markdown).toContain(
      `# Sync of all the milestones of ${OSS}     DRY RUN`,
    );
    expect(markdown).toContain(`## ${OSS} 7.0.9`);
    expect(markdown).toContain("- would change");
    expect(markdown).toContain("- nothing to change");
    expect(markdown).toContain(
      "**Totals:** 3 milestones looked at. 7 descriptions would change, 1 due date, 0 releases would leave a train.",
    );
  });

  it("says did, and not would, for a real run", () => {
    const markdown = renderAll({
      repository: OSS,
      dryRun: false,
      results: [],
      totals: {
        milestones: 0,
        descriptions: 1,
        dueDates: 0,
        leaves: 1,
        rebuilds: 0,
      },
      rebuilds: [
        {
          branch: "embargoed/frozen/7.0.x",
          release: "7.0.10",
          result: "rebuilt",
          reason: "https://github.com/x/y/actions/runs/1",
        },
      ],
    });
    expect(markdown).not.toContain("DRY RUN");
    expect(markdown).toContain("1 description did change");
    expect(markdown).toContain(
      "1 release did leave a train, 1 branch were rebuilt.",
    );
    expect(markdown).toContain("## Rebuilds of the release branches");
    expect(markdown).toContain(
      "- embargoed/frozen/7.0.x (7.0.10): rebuilt, https://github.com/x/y/actions/runs/1",
    );
  });
});
