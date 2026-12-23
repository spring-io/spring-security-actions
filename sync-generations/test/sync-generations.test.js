import { describe, expect, it } from "vitest";
import {
  repositoriesOf,
  run,
  withMainLine,
  withoutMainLine,
} from "../src/index.js";

const repository = "spring-projects/spring-security-commercial";
const TODAY = "2026-12-23";

const api = [
  {
    name: "6.4.x",
    initialReleaseDate: "2024-11-30",
    ossSupportEndDate: "2025-12-31",
    commercialSupportEndDate: "2026-12-31",
  },
  {
    name: "6.5.x",
    initialReleaseDate: "2025-05-31",
    ossSupportEndDate: "2026-06-30",
    commercialSupportEndDate: "2032-06-30",
  },
  {
    name: "7.1.x",
    initialReleaseDate: "2026-06-30",
    ossSupportEndDate: "2027-07-31",
    commercialSupportEndDate: "2028-07-31",
  },
];

const milestone = (title, number, extra = {}) => ({
  title,
  number,
  state: "open",
  description: "",
  due_on: null,
  ...extra,
});

/** A fake of GitHub with the milestones of the two repositories, which records what is written. */
function fakeOctokit({ oss = [], commercial = [] }) {
  const written = [];
  const lists = {
    "spring-security": oss,
    "spring-security-commercial": commercial,
  };
  return {
    written,
    paginate: async (_, { repo }) => lists[repo],
    rest: {
      issues: {
        listMilestones: () => {},
        updateMilestone: async (request) => {
          written.push([
            "update",
            request.repo,
            request.milestone_number,
            request,
          ]);
        },
        createMilestone: async (request) => {
          written.push(["create", request.repo, request.title, request]);
          return { data: { number: 99 } };
        },
      },
    },
  };
}

const fetch = async () => ({
  ok: true,
  json: async () => ({ _embedded: { generations: api } }),
});
const sync = (milestones, extra = {}) => {
  const octokit = fakeOctokit(milestones);
  return run({ repository, today: TODAY, ...extra }, { octokit, fetch }).then(
    (changes) => ({ changes, octokit }),
  );
};

describe("repositoriesOf", () => {
  it("names both repositories from either", () => {
    const both = {
      oss: "spring-projects/spring-security",
      commercial: "spring-projects/spring-security-commercial",
    };
    expect(repositoriesOf("spring-projects/spring-security")).toEqual(both);
    expect(
      repositoriesOf("spring-projects/spring-security-commercial"),
    ).toEqual(both);
  });
});

describe("the due date", () => {
  it("is filled in from the API when there is none: the OSS end in OSS, the commercial end in commercial", async () => {
    const { changes, octokit } = await sync({
      oss: [milestone("7.1.x", 1)],
      commercial: [milestone("7.1.x", 2)],
    });
    expect(changes).toEqual([
      {
        repository: "spring-projects/spring-security",
        title: "7.1.x",
        action: "due-set",
        due: "2027-07-31",
      },
      {
        repository: "spring-projects/spring-security-commercial",
        title: "7.1.x",
        action: "due-set",
        due: "2028-07-31",
      },
    ]);
    expect(octokit.written.map((w) => w[3].due_on)).toEqual([
      "2027-07-31T12:00:00Z",
      "2028-07-31T12:00:00Z",
    ]);
  });

  it("is never changed when there is one, and there is none when the API has none (a generation it lacks)", async () => {
    const { changes } = await sync({
      oss: [
        milestone("7.1.x", 1, { due_on: "2030-01-01T08:00:00Z" }),
        milestone("7.3.x", 2),
      ],
    });
    expect(changes).toEqual([]);
  });

  it("is not set on a milestone that is closed, or a title that is no generation", async () => {
    const { changes } = await sync({
      oss: [
        milestone("7.1.x", 1, { state: "closed" }),
        milestone("Planning: 8.0.x", 2),
        milestone("7.1.3", 3),
      ],
    });
    expect(changes).toEqual([]);
  });
});

describe("closing", () => {
  it("closes an open milestone on the day after its due date, and not on it", async () => {
    const { changes, octokit } = await sync({
      commercial: [
        milestone("6.4.x", 1, { due_on: "2026-12-22T08:00:00Z" }),
        milestone("6.5.x", 2, { due_on: "2026-12-23T08:00:00Z" }),
      ],
    });
    expect(changes).toEqual([
      {
        repository: "spring-projects/spring-security-commercial",
        title: "6.4.x",
        action: "closed",
        due: "2026-12-22",
      },
    ]);
    expect(octokit.written[0][3]).toMatchObject({
      milestone_number: 1,
      state: "closed",
    });
  });

  it("sets the EOL from the API and closes (the EOD) at once a milestone whose EOL has passed", async () => {
    const { changes } = await sync({ oss: [milestone("6.5.x", 1)] });
    expect(changes.map((c) => c.action)).toEqual(["due-set", "closed"]);
  });

  it("writes nothing in a dry run, and still says what it would do", async () => {
    const { changes, octokit } = await sync(
      { oss: [milestone("6.5.x", 1)] },
      { dryRun: true },
    );
    expect(changes.map((c) => c.action)).toEqual(["due-set", "closed"]);
    expect(octokit.written).toEqual([]);
  });
});

describe("Branch: main", () => {
  it("makes the milestone of the generation that main is, and takes the line from the old one", async () => {
    const { changes, octokit } = await sync(
      {
        oss: [
          milestone("7.1.x", 1, { description: "Notes\n\nBranch: main" }),
          milestone("7.0.x", 2, { due_on: "2030-01-01T08:00:00Z" }),
        ],
      },
      { main: "7.2.x" },
    );
    expect(changes).toEqual([
      {
        repository: "spring-projects/spring-security",
        title: "7.2.x",
        action: "created",
      },
      {
        repository: "spring-projects/spring-security",
        title: "7.1.x",
        action: "branch-main-removed",
      },
      {
        repository: "spring-projects/spring-security",
        title: "7.1.x",
        action: "due-set",
        due: "2027-07-31",
      },
    ]);
    expect(octokit.written[0][3]).toMatchObject({
      title: "7.2.x",
      description: "Branch: main",
    });
    expect(octokit.written[1][3]).toMatchObject({
      milestone_number: 1,
      description: "Notes",
    });
  });

  it("puts the line in a milestone that exists, and changes nothing when it is there", async () => {
    const first = await sync(
      { oss: [milestone("7.2.x", 1, { description: "Next" })] },
      { main: "7.2.x" },
    );
    expect(first.changes).toEqual([
      {
        repository: "spring-projects/spring-security",
        title: "7.2.x",
        action: "branch-main-set",
      },
    ]);
    expect(first.octokit.written[0][3].description).toBe(
      "Next\n\nBranch: main",
    );
    const again = await sync(
      { oss: [milestone("7.2.x", 1, { description: "Branch: main" })] },
      { main: "7.2.x" },
    );
    expect(again.changes).toEqual([]);
  });

  it("is not a generation if it is not one", async () => {
    await expect(sync({}, { main: "7.2.1" })).rejects.toThrow(
      /not a generation/,
    );
  });

  it("is added to and taken from a description, and the rest is kept", () => {
    expect(withMainLine("")).toBe("Branch: main");
    expect(withMainLine("Branch: 2.7.x\nText")).toBe("Text\n\nBranch: main");
    expect(withoutMainLine("A\n\nBranch: main\n")).toBe("A");
    expect(withoutMainLine("Branch: 2.7.x")).toBe("Branch: 2.7.x");
  });
});
