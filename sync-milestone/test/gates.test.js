import { describe, expect, it } from "vitest";
import { failOnErrors } from "../src/index.js";
import { syncAll, syncMilestone } from "../src/sync.js";
import {
  HOST,
  OSS,
  TRAINS,
  fakeGitHub,
  milestone,
  trainYaml,
} from "./support/fake.js";

const due = (date) => `${date}T00:00:00Z`;
const FROZEN = "embargoed/frozen/7.0.x";
const ACTIVE = "embargoed/active/7.0.x";

// the milestones of the generation 7.0.x: its OSS EOL is 2026-10-31, and its commercial EOL 2027-12-31
const support = { oss: "2026-10-31", commercial: "2027-12-31" };
// no EOL
const noEnd = { oss: null, commercial: null };
// no OSS EOL here, and the commercial EOL is 2027-12-31
const commercialOnly = { oss: null, commercial: "2027-12-31" };
/** The milestones 7.0.x of the OSS and of the commercial repository: { oss, commercial } are their due dates. */
const generationOf = ({ oss, commercial, ossState = "open" }) => ({
  [OSS]: [
    milestone(OSS, "7.0.x", {
      due_on: oss ? due(oss) : null,
      state: ossState,
    }),
  ],
  [HOST]:
    commercial === undefined
      ? []
      : [
          milestone(HOST, "7.0.x", {
            due_on: commercial ? due(commercial) : null,
          }),
        ],
});

/** OSS 7.0.9 (due 2026-11-19), its commercial copy, the hotfix 7.0.9.1 and the tracker 7.0.10. */
function world({
  ossDue = "2026-11-19",
  trains,
  branches = ["release/7.0.9", "release/7.0.9.1"],
  ossNext,
  mirrorDescription = "",
  ossDescription = "",
  generation,
} = {}) {
  const oss = milestone(OSS, "7.0.9", {
    due_on: ossDue ? due(ossDue) : null,
    description: ossDescription,
  });
  const mirror = milestone(HOST, "7.0.9", { description: mirrorDescription });
  const fix = milestone(HOST, "7.0.9.1");
  const tracker = milestone(HOST, "7.0.10");
  const next = ossNext
    ? milestone(OSS, "7.0.10", { due_on: due(ossNext) })
    : undefined;
  const generations = generation
    ? generationOf(generation)
    : { [OSS]: [], [HOST]: [] };
  const github = fakeGitHub({
    milestones: {
      [OSS]: [oss, ...(next ? [next] : []), ...generations[OSS]],
      [HOST]: [mirror, fix, tracker, ...generations[HOST]],
    },
    branches,
    versions: { [FROZEN]: "7.0.9-SNAPSHOT", [ACTIVE]: "7.0.9-SNAPSHOT" },
    trains: trains ?? {
      "2026.11.19": trainYaml({
        availability: "2026-12-17",
        join: "2026-11-05",
      }),
      "2026.12.17": trainYaml({ availability: "2027-01-14" }),
    },
  });
  const sync = (options = {}, deps = {}) =>
    syncMilestone(
      {
        repository: OSS,
        milestone: "7.0.9",
        project: "spring-security",
        trainRepository: TRAINS,
        ...options,
      },
      {
        octokit: github,
        sleep: async () => {},
        intervalMs: 0,
        today: () => "2026-11-01",
        ...deps,
      },
    );
  return { github, oss, mirror, fix, tracker, next, sync };
}

const joinedTrains = {
  "2026.11.19": trainYaml({
    availability: "2026-12-17",
    join: "2026-11-05",
    joined: ["7.0.9", "7.0.9.1"],
  }),
  "2026.12.17": trainYaml({ availability: "2027-01-14" }),
};

describe("the join date of the train", () => {
  it("is open on the day itself, and the release asks to join", async () => {
    const { oss, sync } = world();
    const { errors } = await sync({}, { today: () => "2026-11-05" });
    expect(oss.description).toBe("Release Train Requested: 2026.11.19");
    expect(errors).toEqual([]);
  });

  it("has passed: it stays requested, says why, builds nothing, and is an error", async () => {
    const { github, oss, mirror, fix, sync } = world();
    const { errors } = await sync({}, { today: () => "2026-11-06" });
    const line =
      "ERROR: The join date of the Release Train 2026.11.19 (2026-11-05) has passed";
    expect(oss.description).toBe(
      `Release Train Requested: 2026.11.19\n${line}`,
    );
    expect(mirror.description).toBe(
      `Release Train Requested: 2026.11.19\n${line}\nOSS milestone: ${oss.html_url}`,
    );
    expect(github.dispatches).toEqual([]);
    expect(errors.map((e) => e.text)).toContain(line);
    expect(fix.description).toContain("Release Train Requested: 2026.11.19");
  });

  it("is not asked of a release that joined already", async () => {
    const { oss, sync } = world({ trains: joinedTrains });
    const { errors } = await sync({}, { today: () => "2026-12-01" });
    expect(oss.description).toBe("Release Train: 2026.11.19");
    expect(errors).toEqual([]);
  });
});

describe("the EOL and the EOD of the generation", () => {
  it("fails an OSS due date after the OSS EOL (which implies the EOD), and does not join", async () => {
    const { github, oss, sync } = world({
      ossDue: "2026-11-19",
      generation: support,
    });
    const { errors } = await sync({}, { support: true });
    const line =
      "ERROR: OSS EOL of 7.0.x is 2026-10-31, and its EOD comes with it, before the due date 2026-11-19. Add 'Support Override: <reason>' to join anyway";
    expect(oss.description).toBe(
      `Release Train Requested: 2026.11.19\n${line}`,
    );
    // the hotfix is blocked too, as the release that it implies is after the OSS EOL
    expect(errors.map((e) => e.text)).toContain(line);
    expect(github.dispatches).toEqual([]);
  });

  it("passes on the last day before the EOL (the EOL itself)", async () => {
    const { oss, sync } = world({
      ossDue: "2026-10-31",
      branches: ["release/7.0.9"],
      trains: { "2026.10.31": trainYaml({ availability: "2026-11-19" }) },
      generation: support,
    });
    const { errors } = await sync({}, { support: true });
    expect(errors).toEqual([]);
    expect(oss.description).toBe("Release Train Requested: 2026.10.31");
  });

  it("lets a milestone with a Support Override join, and says the reason", async () => {
    const { github, oss, sync } = world({
      branches: ["release/7.0.9"],
      ossDescription: "Support Override: the board agreed",
      generation: support,
    });
    const { errors, actions } = await sync({}, { support: true });
    expect(errors).toEqual([]);
    expect(oss.description).toBe(
      "Release Train Requested: 2026.11.19\nSupport Override: the board agreed",
    );
    expect(actions.join("\n")).toContain("Support Override: the board agreed");
    expect(github.dispatches.length).toBeGreaterThan(0);
  });

  it("has no end date: no error", async () => {
    const { sync } = world({ generation: noEnd });
    expect((await sync({}, { support: true })).errors).toEqual([]);
  });

  it("checks the hotfix against the commercial EOL", async () => {
    // the hotfix is due on the commercial general availability, 2028-01-14
    const { fix, sync } = world({
      trains: {
        "2026.11.19": trainYaml({
          availability: "2028-01-14",
          join: "2026-11-05",
        }),
      },
      generation: commercialOnly,
    });
    const { errors } = await sync(
      {},
      { support: true, today: () => "2026-11-01" },
    );
    const line =
      "ERROR: Commercial EOL of 7.0.x is 2027-12-31, and its EOD comes with it, before the due date 2028-01-14. Add 'Support Override: <reason>' to join anyway";
    expect(fix.description).toMatch(/^Release Train Requested: 2026\.11\.19\n/);
    expect(fix.description).toContain(line);
    expect(errors.map((e) => `${e.title}: ${e.text}`)).toContain(
      `7.0.9.1: ${line}`,
    );
  });

  it("fails when the milestone of the generation is closed (the OSS EOD), even with a later EOL", async () => {
    const { oss, sync } = world({
      generation: {
        oss: "2027-01-31",
        commercial: "2027-12-31",
        ossState: "closed",
      },
    });
    const { errors } = await sync({}, { support: true });
    const line =
      "ERROR: OSS EOD of 7.0.x: the milestone 7.0.x of spring-projects/spring-security is closed. Add 'Support Override: <reason>' to join anyway";
    expect(oss.description).toContain(line);
    expect(errors.map((e) => e.text)).toContain(line);
  });

  it("takes an OSS generation with no commercial milestone as having no commercial EOD to check", async () => {
    // the hotfix is due 2028-01-14, and the commercial repository has no milestone 7.0.x: it is OSS
    const { fix, sync } = world({
      trains: {
        "2026.11.19": trainYaml({
          availability: "2028-01-14",
          join: "2026-11-05",
        }),
      },
      generation: { oss: "2030-12-31" },
    });
    const { errors } = await sync({}, { support: true });
    expect(fix.description).not.toMatch(/ERROR: Commercial EO/);
    expect(errors.map((e) => e.text).join()).not.toContain("Commercial EO");
  });

  it("is not checked unless the run asks for it", async () => {
    const { sync } = world();
    expect((await sync()).errors).toEqual([]);
  });
});

describe("the release that a hotfix implies", () => {
  // the OSS EOL of 7.0.x is 2026-12-01: the hotfix is due 2026-12-17, and so is 7.0.10
  const endsEarly = { oss: "2026-12-01", commercial: "2027-12-31" };
  const line =
    "ERROR: OSS EOL of 7.0.x is 2026-12-01, and its EOD comes with it, before 7.0.10 (2026-12-17), the next release that 7.0.9.1 implies. Add 'Support Override: <reason>' to join anyway";

  it("blocks the hotfix, which keeps its request, and marks nothing for the next release", async () => {
    const { github, fix, tracker, sync } = world({ generation: endsEarly });
    const { errors } = await sync({}, { support: true });
    expect(fix.description).toBe(
      `Release Train Requested: 2026.11.19\n${line}`,
    );
    expect(errors.map((e) => `${e.title}: ${e.text}`)).toContain(
      `7.0.9.1: ${line}`,
    );
    expect(tracker.description).toBe("");
    expect(tracker.due_on).toBeNull();
    // the release is built, and the hotfix, which is built on the active branch, is not
    expect(github.dispatches.map((d) => d.ref)).toEqual([FROZEN]);
  });

  it("is lifted by a Support Override on the hotfix", async () => {
    const { fix, tracker, sync } = world({
      trains: joinedTrains,
      generation: endsEarly,
    });
    fix.description = "Support Override: the board agreed";
    const { errors } = await sync({}, { support: true });
    expect(errors).toEqual([]);
    expect(fix.description).toBe(
      "Release Train: 2026.11.19\nSupport Override: the board agreed",
    );
    expect(tracker.description).toBe("Release Train Requested: 2026.12.17");
  });

  it("is not asked of a hotfix with no changes: nothing joins", async () => {
    const { fix, sync } = world({
      trains: joinedTrains,
      branches: ["release/7.0.9"],
      generation: endsEarly,
    });
    const { errors } = await sync(
      { dispatch: false, fromTrain: true, hotfixNoChanges: true },
      { support: true },
    );
    expect(errors).toEqual([]);
    expect(fix.description).toMatch(/^Hotfix: no changes/);
  });

  it("passes when the release that it implies is on the OSS EOL itself", async () => {
    const lastDay = { oss: "2026-12-17", commercial: "2027-12-31" };
    const { sync } = world({ trains: joinedTrains, generation: lastDay });
    expect((await sync({}, { support: true })).errors).toEqual([]);
  });
});

describe("an error fails the run", () => {
  it("says every error, and passes a dry run", () => {
    const errors = [
      { repository: OSS, title: "7.0.9", text: "ERROR: one" },
      { repository: HOST, title: "7.0.9.1", text: "ERROR: two" },
    ];
    expect(() => failOnErrors(errors)).toThrow(
      /2 errors[\s\S]*7\.0\.9: one[\s\S]*7\.0\.9\.1: two/,
    );
    expect(() => failOnErrors(errors, { dryRun: true })).not.toThrow();
    expect(() => failOnErrors([])).not.toThrow();
  });
});

describe("a hotfix with no changes", () => {
  // the release workflow compared the branches, and tells it: it joins nothing, and the train says
  const told = { dispatch: false, fromTrain: true, hotfixNoChanges: true };

  it("says that it will join the train of the OSS version that joined", async () => {
    const { fix, sync } = world({
      trains: joinedTrains,
      branches: ["release/7.0.9"],
    });
    await sync(told);
    expect(fix.description).toBe(
      "Hotfix: no changes. It will join Release Train 2026.11.19 if changes are made, because 7.0.9 is in it.",
    );
  });

  it("says what it waits for when the OSS version is in no train", async () => {
    const { fix, sync } = world({ branches: ["release/7.0.9"] });
    await sync(told);
    expect(fix.description).toBe(
      "Hotfix: no changes. 7.0.9 is not in a release train, so the hotfix joins none until 7.0.9 does.",
    );
  });

  it("is not said for a missing branch alone: it has not been built yet", async () => {
    const { fix, sync } = world({ branches: ["release/7.0.9"] });
    await sync();
    expect(fix.description).toBe("Release Train Requested: 2026.11.19");
  });

  it("keeps the line that the release workflow wrote while there is no branch", async () => {
    const { fix, sync } = world({
      trains: joinedTrains,
      branches: ["release/7.0.9"],
    });
    await sync(told);
    const line = fix.description;
    await sync();
    expect(fix.description).toBe(line);
  });

  it("takes the line out when the workflow says that there are changes", async () => {
    const { fix, sync } = world({
      branches: ["release/7.0.9", "release/7.0.9.1"],
    });
    fix.description = "Hotfix: no changes. old";
    await sync({ hotfixNoChanges: false });
    expect(fix.description).toBe("Release Train Requested: 2026.11.19");
  });

  it("marks nothing for the next patch", async () => {
    const { tracker, sync } = world({
      trains: joinedTrains,
      branches: ["release/7.0.9"],
    });
    await sync(told);
    expect(tracker.description).toBe("");
    expect(tracker.due_on).toBeNull();
  });
});

describe("the next patch after a hotfix joined", () => {
  it("asks for the next train, due on the commercial general availability", async () => {
    const { tracker, sync } = world({ trains: joinedTrains });
    await sync();
    expect(tracker.due_on).toBe("2026-12-17T12:00:00Z");
    expect(tracker.description).toBe("Release Train Requested: 2026.12.17");
  });

  it("says that the next train does not exist yet", async () => {
    const { tracker, sync } = world({
      trains: { "2026.11.19": joinedTrains["2026.11.19"] },
    });
    await sync();
    expect(tracker.description).toBe(
      "Release Train Requested: 2026.12.17\nINFO: The Release Train 2026.12.17 does not exist yet. The release will join it once it does.",
    );
  });

  it("is an error on the commercial milestone when the OSS one is due on another date", async () => {
    const { oss, tracker, next, sync } = world({
      trains: joinedTrains,
      ossNext: "2026-12-03",
    });
    const { errors } = await sync();
    const line =
      "ERROR: OSS 7.0.10 is due 2026-12-03, but hotfix 7.0.9.1 joined Release Train 2026.11.19, which is commercially available on 2026-12-17. Set the due date of OSS 7.0.10 to 2026-12-17, or add 'Alignment Override: <reason>' to this milestone to allow it";
    expect(tracker.description).toBe(line);
    expect(
      errors.map((e) => `${e.repository} ${e.title}: ${e.text}`),
    ).toContain(`${HOST} 7.0.10: ${line}`);
    // OSS leads: its due date is not changed, and it says nothing about the hotfix
    expect(next.due_on).toBe("2026-12-03T00:00:00Z");
    expect(oss.description).not.toMatch(/hotfix/);
  });

  it("is no error when it is aligned, and the error goes when the date is fixed", async () => {
    const { tracker, next, sync } = world({
      trains: joinedTrains,
      ossNext: "2026-12-03",
    });
    await sync();
    next.due_on = "2026-12-17T00:00:00Z";
    const { errors } = await sync({ repository: OSS, milestone: "7.0.10" });
    expect(errors).toEqual([]);
    expect(tracker.description).not.toMatch(/ERROR/);
  });

  it("lets an Alignment Override on the commercial milestone allow it", async () => {
    const { tracker, sync } = world({
      trains: joinedTrains,
      ossNext: "2026-12-03",
    });
    tracker.description = "Alignment Override: the minor ships early";
    const { errors } = await sync();
    expect(errors).toEqual([]);
    expect(tracker.description).toBe(
      "Alignment Override: the minor ships early",
    );
  });
});

describe("a request that a person types on an OSS milestone", () => {
  it("sets the due date and asks for the train", async () => {
    const { oss, mirror, fix, sync } = world({ ossDue: "" });
    oss.description = "Release Train Requested: 2026.12.17\nNotes";
    await sync({ changes: { description: { from: "Notes" } } });
    expect(oss.due_on).toBe("2026-12-17T12:00:00Z");
    expect(mirror.due_on).toBe("2026-12-17T12:00:00Z");
    expect(fix.due_on).toBe("2027-01-14T12:00:00Z");
    expect(oss.description).toBe("Release Train Requested: 2026.12.17\nNotes");
  });

  it("wins over the due date when it is what was edited", async () => {
    const { oss, sync } = world();
    oss.description = "Release Train Requested: 2026.12.17";
    await sync({
      changes: {
        description: { from: "Release Train Requested: 2026.11.19" },
      },
    });
    expect(oss.due_on).toBe("2026-12-17T12:00:00Z");
  });

  it("loses to the due date when that is what was edited", async () => {
    const { oss, sync } = world();
    oss.description = "Release Train Requested: 2026.12.17";
    await sync({ changes: { due_on: { from: "2026-12-17T00:00:00Z" } } });
    expect(oss.description).toBe("Release Train Requested: 2026.11.19");
    expect(oss.due_on).toBe("2026-11-19T00:00:00Z");
  });
});

describe("a long-term support milestone", () => {
  function lts({ description, trains }) {
    const found = milestone(HOST, "5.8.30", { description });
    const github = fakeGitHub({
      milestones: {
        [OSS]: [],
        [HOST]: [
          found,
          milestone(HOST, "5.8.x", { due_on: due("2026-12-31") }),
        ],
      },
      branches: ["release/5.8.30"],
      versions: { "embargoed/lts/5.8.x": "5.8.30-SNAPSHOT" },
      trains,
    });
    const sync = (deps = {}) =>
      syncMilestone(
        {
          repository: HOST,
          milestone: "5.8.30",
          project: "spring-security",
          trainRepository: TRAINS,
        },
        {
          octokit: github,
          sleep: async () => {},
          intervalMs: 0,
          today: () => "2026-11-01",
          ...deps,
        },
      );
    return { github, found, sync };
  }

  it("keeps the request, sets the due date, and fails when the join date has passed", async () => {
    const { github, found, sync } = lts({
      description: "Release Train Requested: 2026.12.17",
      trains: {
        "2026.12.17": trainYaml({
          availability: "2027-01-14",
          join: "2026-12-04",
        }),
      },
    });
    const { errors } = await sync({ today: () => "2026-12-05" });
    expect(found.due_on).toBe("2027-01-14T12:00:00Z");
    expect(found.description).toBe(
      "Release Train Requested: 2026.12.17\nERROR: The join date of the Release Train 2026.12.17 (2026-12-04) has passed",
    );
    expect(errors).toHaveLength(1);
    expect(github.dispatches).toEqual([]);
  });

  it("fails when the commercial EOL is before the due date", async () => {
    const { found, sync } = lts({
      description: "Release Train Requested: 2026.12.17",
      trains: { "2026.12.17": trainYaml({ availability: "2027-01-14" }) },
    });
    const { errors } = await sync({ support: true });
    expect(found.description).toBe(
      "Release Train Requested: 2026.12.17\nERROR: Commercial EOL of 5.8.x is 2026-12-31, and its EOD comes with it, before the due date 2027-01-14. Add 'Support Override: <reason>' to join anyway",
    );
    expect(errors).toHaveLength(1);
  });

  it("says that the request waits for a train that does not exist yet, and that is no error", async () => {
    const { found, sync } = lts({
      description: "Release Train Requested: 2026.12.17",
      trains: {},
    });
    const { errors } = await sync();
    expect(found.description).toBe(
      "Release Train Requested: 2026.12.17\nINFO: The Release Train 2026.12.17 does not exist yet. The release will join it once it does.",
    );
    expect(errors).toEqual([]);
  });

  it("becomes joined when the train says so", async () => {
    const { found, sync } = lts({
      description: "Release Train Requested: 2026.12.17",
      trains: {
        "2026.12.17": trainYaml({
          availability: "2027-01-14",
          joined: ["5.8.30"],
        }),
      },
    });
    await sync();
    expect(found.description).toBe("Release Train: 2026.12.17");
  });
});

describe("after the release workflow tried to join", () => {
  it("keeps the request, and says why, when the join failed", async () => {
    const { oss, sync } = world();
    const { errors } = await sync(
      { dispatch: false, joinFailed: true },
      { today: () => "2026-11-06" },
    );
    expect(oss.description).toBe(
      "Release Train Requested: 2026.11.19\nERROR: The join date of the Release Train 2026.11.19 (2026-11-05) has passed",
    );
    // the release, and its hotfix, which has a branch
    // the release, its hotfix (the join date), and the hotfix again: its release cannot join
    expect(errors).toHaveLength(3);
  });

  it("takes the release as joined when the join did not fail", async () => {
    const { oss, sync } = world();
    await sync({ dispatch: false });
    expect(oss.description).toBe("Release Train: 2026.11.19");
  });
});

describe("a move to a train that it cannot join", () => {
  const oldTrain = trainYaml({
    availability: "2026-12-17",
    joined: ["7.0.9", "7.0.9.1"],
  });
  const closed = trainYaml({ availability: "2027-01-14", join: "2026-12-04" });

  it("does not leave the train that it is in when the join date of the new one has passed", async () => {
    const { github, oss, fix, sync } = world({
      ossDue: "2026-12-17",
      trains: { "2026.11.19": oldTrain, "2026.12.17": closed },
      ossDescription: "Release Train: 2026.11.19",
    });
    fix.description = "Release Train: 2026.11.19";
    const { errors } = await sync(
      { changes: { due_on: { from: "2026-11-19T00:00:00Z" } } },
      { today: () => "2026-12-05" },
    );
    expect(github.dispatches).toEqual([]);
    expect(oss.description).toBe(
      "Release Train: 2026.11.19\nERROR: The join date of the Release Train 2026.12.17 (2026-12-04) has passed",
    );
    expect(fix.description).toContain("Release Train: 2026.11.19");
    expect(errors.length).toBeGreaterThan(0);
  });

  it("leaves it when the move can be made", async () => {
    const { github, oss, sync } = world({
      ossDue: "2026-12-17",
      trains: {
        "2026.11.19": oldTrain,
        "2026.12.17": trainYaml({ availability: "2027-01-14" }),
      },
      ossDescription: "Release Train: 2026.11.19",
    });
    await sync({ changes: { due_on: { from: "2026-11-19T00:00:00Z" } } });
    expect(
      github.dispatches.some((d) => d.workflow === "release-train-leave.yml"),
    ).toBe(true);
    expect(oss.description).toBe("Release Train Requested: 2026.12.17");
  });
});

describe("a hotfix of a release that cannot join", () => {
  const line =
    "ERROR: 7.0.9 cannot join Release Train 2026.11.19 (its milestone says why), so its hotfix 7.0.9.1 cannot join it either";

  it("fails too, with a hotfix that has a branch", async () => {
    const { fix, sync } = world({ generation: support });
    const { errors } = await sync({}, { support: true });
    expect(fix.description).toMatch(/^Release Train Requested: 2026\.11\.19\n/);
    expect(fix.description).toContain(line);
    expect(errors.map((e) => `${e.title}: ${e.text}`)).toContain(
      `7.0.9.1: ${line}`,
    );
  });

  it("fails too, with a hotfix that has no branch yet", async () => {
    const { fix, sync } = world({
      branches: ["release/7.0.9"],
      generation: support,
    });
    const { errors } = await sync({}, { support: true });
    expect(fix.description).toBe(
      `Release Train Requested: 2026.11.19\n${line}`,
    );
    expect(errors.some((e) => e.title === "7.0.9.1")).toBe(true);
  });

  it("is not an error when the release can join", async () => {
    const { fix, sync } = world({
      branches: ["release/7.0.9"],
      generation: noEnd,
    });
    const { errors } = await sync({}, { support: true });
    expect(errors).toEqual([]);
    expect(fix.description).not.toMatch(/ERROR/);
  });
});

describe("a generation that is long-term support now", () => {
  // 7.0.x was OSS, with a hotfix 7.0.10.1, and has an embargoed/lts branch now: 7.0.11 is a release of it
  function lts7() {
    const found = milestone(HOST, "7.0.11");
    const hotfix = milestone(HOST, "7.0.10.1", { state: "closed" });
    const github = fakeGitHub({
      milestones: { [OSS]: [], [HOST]: [hotfix, found] },
      branches: ["release/7.0.11"],
      versions: { "embargoed/lts/7.0.x": "7.0.11-SNAPSHOT" },
      trains: {
        "2027.01.21": trainYaml({ availability: "2027-02-18" }),
      },
    });
    return { github, found };
  }

  it("is moved into a train, and is no tracker", async () => {
    const { github, found } = lts7();
    await syncMilestone(
      {
        repository: HOST,
        milestone: "7.0.11",
        project: "spring-security",
        trainRepository: TRAINS,
        train: "2027.01.21",
        rebuild: false,
      },
      { octokit: github, sleep: async () => {}, intervalMs: 0 },
    );
    expect(found.description).toBe("Release Train Requested: 2027.01.21");
    expect(found.due_on).toBe("2027-02-18T12:00:00Z");
  });

  it("is selected for the run with no milestone when it names a train", async () => {
    const { github, found } = lts7();
    found.description = "Release Train Requested: 2027.01.21";
    const { targets } = await syncAll(
      {
        repository: OSS,
        project: "spring-security",
        trainRepository: TRAINS,
        dryRun: true,
      },
      { octokit: github },
    );
    expect(targets.map((t) => t.title)).toEqual(["7.0.11"]);
  });

  it("is not taken for a tracker when it has the line of a train, but no long-term support branch", async () => {
    const { github, found } = lts7();
    found.description = "Release Train Requested: 2027.01.21";
    github.rest.repos.getBranch = async () => {
      throw Object.assign(new Error("Not Found"), { status: 404 });
    };
    const { targets } = await syncAll(
      {
        repository: OSS,
        project: "spring-security",
        trainRepository: TRAINS,
        dryRun: true,
      },
      { octokit: github },
    );
    expect(targets).toEqual([]);
  });
});

describe("a pre-release of a generation that has no milestone yet", () => {
  it("has no EOL or EOD to check: no error for a milestone", async () => {
    const m1 = milestone(OSS, "7.0.9-M1", { due_on: due("2026-11-19") });
    const github = fakeGitHub({
      milestones: { [OSS]: [m1], [HOST]: [] },
      trains: { "2026.11.19": trainYaml({ availability: "2026-12-17" }) },
    });
    const { errors } = await syncMilestone(
      {
        repository: OSS,
        milestone: "7.0.9-M1",
        project: "spring-security",
        trainRepository: TRAINS,
        rebuild: false,
      },
      { octokit: github, support: true, today: () => "2026-11-01" },
    );
    expect(errors).toEqual([]);
    expect(m1.description).toBe("Release Train Requested: 2026.11.19");
  });

  it("still fails for a version of a generation that has no milestone", async () => {
    const m = milestone(OSS, "7.0.9", { due_on: due("2026-11-19") });
    const github = fakeGitHub({
      milestones: { [OSS]: [m], [HOST]: [] },
      trains: { "2026.11.19": trainYaml({ availability: "2026-12-17" }) },
    });
    const { errors } = await syncMilestone(
      {
        repository: OSS,
        milestone: "7.0.9",
        project: "spring-security",
        trainRepository: TRAINS,
        rebuild: false,
      },
      { octokit: github, support: true, today: () => "2026-11-01" },
    );
    expect(errors.map((e) => e.text).join()).toContain(
      "has no milestone 7.0.x",
    );
  });
});
