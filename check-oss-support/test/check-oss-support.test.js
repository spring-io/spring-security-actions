import { describe, expect, it } from "vitest";
import { generationOf, impliedReleaseOf, run } from "../src/index.js";

const generations = [
  { name: "6.4.x", ossSupportEndDate: "2025-12-31" },
  { name: "7.0.x", ossSupportEndDate: "2026-12-31" },
  { name: "9.0.x", ossSupportEndDate: null },
];
const fetchOf =
  (body, status = 200) =>
  async (url) => ({
    ok: status < 400,
    status,
    statusText: status === 200 ? "OK" : "Error",
    url,
    json: async () => body,
  });
const api = fetchOf({ _embedded: { generations } });
const base = {
  project: "spring-security",
  version: "7.0.9",
  date: "2026-11-19",
};

describe("generationOf", () => {
  it.each([
    ["7.0.9", "7.0.x"],
    ["7.0.9.1", "7.0.x"],
    ["7.2.0", "7.2.x"],
  ])("%s is of %s", (version, generation) => {
    expect(generationOf(version)).toBe(generation);
  });

  it("does not take a text that is not a version", () => {
    expect(() => generationOf("main")).toThrow("is not a version");
  });
});

describe("run", () => {
  it("passes while OSS support lasts, and on its last day", async () => {
    expect(await run(base, { fetch: api })).toEqual({
      generation: "7.0.x",
      ossSupportEnd: "2026-12-31",
    });
    expect(
      (await run({ ...base, date: "2026-12-31" }, { fetch: api })).generation,
    ).toBe("7.0.x");
  });

  it("passes for a generation with no end", async () => {
    expect(await run({ ...base, version: "9.0.1" }, { fetch: api })).toEqual({
      generation: "9.0.x",
      ossSupportEnd: "",
    });
  });

  it("fails if OSS support ends before the date, and says to use the lts branch", async () => {
    let error;
    try {
      await run(
        { ...base, version: "6.4.5", branch: "embargoed/frozen/6.4.x" },
        { fetch: api },
      );
    } catch (caught) {
      error = caught;
    }
    expect(error.title).toBe("OSS support of 6.4.x ended");
    expect(error.message).toBe(
      "OSS support of 6.4.x ended on 2025-12-31, before the disclosure date 2026-11-19 of embargoed/frozen/6.4.x: replace embargoed/frozen/6.4.x and embargoed/active/6.4.x with the embargoed/lts branch of the generation, which is for the generations that are commercial. To release anyway, add 'Support Override: <reason>' to the description of the milestone.",
    );
  });

  it("fails for a generation that the API does not have", async () => {
    await expect(
      run({ ...base, version: "3.0.1" }, { fetch: api }),
    ).rejects.toThrow("has no generation 3.0.x");
  });

  it("fails if the API does not answer, or answers with something else", async () => {
    await expect(run(base, { fetch: fetchOf({}, 404) })).rejects.toThrow(
      "failed with 404",
    );
    await expect(run(base, { fetch: fetchOf({}) })).rejects.toThrow(
      "has no generations",
    );
    await expect(
      run(base, {
        fetch: async () => {
          throw new Error("offline");
        },
      }),
    ).rejects.toThrow("failed: offline");
  });

  it("fails for a date that is not a date", async () => {
    await expect(
      run({ ...base, date: "soon" }, { fetch: api }),
    ).rejects.toThrow("expected YYYY-MM-DD");
  });
});

describe("the kind and the override", () => {
  const generations = {
    _embedded: {
      generations: [
        {
          name: "7.0.x",
          ossSupportEndDate: "2026-10-31",
          commercialSupportEndDate: "2027-12-31",
        },
      ],
    },
  };
  const fetch = async () => ({ ok: true, json: async () => generations });

  it("checks a hotfix against the end of commercial support", async () => {
    const options = { project: "spring-security", version: "7.0.9.1" };
    await expect(
      run({ ...options, date: "2027-12-31", kind: "commercial" }, { fetch }),
    ).resolves.toMatchObject({ generation: "7.0.x" });
    await expect(
      run({ ...options, date: "2028-01-14", kind: "commercial" }, { fetch }),
    ).rejects.toThrow(
      /Commercial support of 7.0.x ended on 2027-12-31.*Support Override/,
    );
  });

  it("goes on with an override, and says it", async () => {
    const warnings = [];
    await run(
      {
        project: "spring-security",
        version: "7.0.9",
        date: "2026-11-19",
        override: "the board agreed",
      },
      { fetch, warn: (m) => warnings.push(m) },
    );
    expect(warnings[0]).toContain("Support Override: the board agreed");
  });

  it("says in the failure how to override it", async () => {
    await expect(
      run(
        { project: "spring-security", version: "7.0.9", date: "2026-11-19" },
        { fetch },
      ),
    ).rejects.toThrow(/Support Override: <reason>/);
  });
});

describe("the release that a hotfix implies", () => {
  const fetch = async () => ({
    ok: true,
    json: async () => ({
      _embedded: {
        generations: [
          {
            name: "7.0.x",
            ossSupportEndDate: "2026-12-01",
            commercialSupportEndDate: "2027-12-31",
          },
        ],
      },
    }),
  });
  const options = {
    project: "spring-security",
    version: "7.0.9.1",
    kind: "oss",
    implied: true,
  };

  it("is the next patch", () => {
    expect(impliedReleaseOf("7.0.9.1")).toBe("7.0.10");
    expect(impliedReleaseOf("7.0.9")).toBe("");
  });

  it("fails if OSS support ends before it, and says so", async () => {
    await expect(
      run({ ...options, date: "2026-12-17" }, { fetch }),
    ).rejects.toThrow(
      /before 7\.0\.10 \(2026-12-17\), the next release that 7\.0\.9\.1 implies.*Support Override/,
    );
  });

  it("passes on the last day, and with an override", async () => {
    await expect(
      run({ ...options, date: "2026-12-01" }, { fetch }),
    ).resolves.toBeDefined();
    const warnings = [];
    await run(
      { ...options, date: "2026-12-17", override: "agreed" },
      { fetch, warn: (m) => warnings.push(m) },
    );
    expect(warnings).toHaveLength(1);
  });

  it("is only for a hotfix", async () => {
    await expect(
      run({ ...options, version: "7.0.9", date: "2026-12-17" }, { fetch }),
    ).rejects.toThrow("is not a hotfix");
  });
});

describe("a pre-release of a generation that the API does not list", () => {
  const fetch = async () => ({
    ok: true,
    json: async () => ({ _embedded: { generations: [] } }),
  });
  const options = { project: "spring-security", date: "2026-12-17" };

  it("is not checked, and says so", async () => {
    const warnings = [];
    await expect(
      run(
        { ...options, version: "7.3.0-M1" },
        { fetch, warn: (m) => warnings.push(m) },
      ),
    ).resolves.toMatchObject({ generation: "7.3.x" });
    expect(warnings[0]).toContain("has no generation 7.3.x");
  });

  it("still fails for a version that is not a pre-release", async () => {
    await expect(
      run({ ...options, version: "7.3.0" }, { fetch }),
    ).rejects.toThrow("has no generation 7.3.x");
  });
});
