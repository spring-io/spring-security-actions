import { describe, expect, it } from "vitest";
import { deriveVersions, parseVersion } from "../src/versions.js";

describe("parseVersion", () => {
  it("reads <major>.<minor>.<patch> with or without -SNAPSHOT", () => {
    expect(parseVersion("7.2.0-SNAPSHOT")).toEqual({
      major: 7,
      minor: 2,
      patch: 0,
      snapshot: true,
    });
    expect(parseVersion("7.2.1")).toEqual({
      major: 7,
      minor: 2,
      patch: 1,
      snapshot: false,
    });
  });

  it("refuses anything else", () => {
    for (const bad of [
      "7.2",
      "7.2.0-RC1",
      "7.2.0.1",
      "7.2.0-M1-SNAPSHOT",
      "",
      undefined,
    ]) {
      expect(parseVersion(bad)).toBeUndefined();
    }
  });
});

describe("deriveVersions", () => {
  it("derives everything from 7.2.0-SNAPSHOT", () => {
    expect(deriveVersions("7.2.0-SNAPSHOT")).toEqual({
      version: "7.2.0-SNAPSHOT",
      oldVersion: "7.2.0",
      generation: "7.2.x",
      next: "7.3.0-SNAPSHOT",
      nextMajorMinor: "7.3",
      nextGeneration: "7.3.x",
      frozenMilestone: "7.3.0-M1",
      activeMilestone: "7.3.0-M2",
      problems: [],
    });
  });

  it("keeps the patch in the old version", () => {
    expect(deriveVersions("7.2.1-SNAPSHOT")).toMatchObject({
      oldVersion: "7.2.1",
      generation: "7.2.x",
      next: "7.3.0-SNAPSHOT",
    });
  });

  it("takes an override of a later major", () => {
    expect(deriveVersions("7.2.0-SNAPSHOT", "8.0.0-SNAPSHOT")).toMatchObject({
      next: "8.0.0-SNAPSHOT",
      nextMajorMinor: "8.0",
      nextGeneration: "8.0.x",
      frozenMilestone: "8.0.0-M1",
      problems: [],
    });
  });

  it("takes an override of a later minor", () => {
    expect(deriveVersions("7.2.0-SNAPSHOT", "7.5.0-SNAPSHOT").next).toBe(
      "7.5.0-SNAPSHOT",
    );
  });

  it("reports an override that cannot be used", () => {
    for (const bad of [
      "7.3.0",
      "7.3.1-SNAPSHOT",
      "7.2.0-SNAPSHOT",
      "6.9.0-SNAPSHOT",
      "seven",
    ]) {
      expect(deriveVersions("7.2.0-SNAPSHOT", bad).problems).toHaveLength(1);
    }
  });

  it("reports a version that is not one", () => {
    const result = deriveVersions("7.2.0-RC1");
    expect(result.problems).toEqual([expect.stringContaining("7.2.0-RC1")]);
    expect(result.generation).toBeUndefined();
  });
});
