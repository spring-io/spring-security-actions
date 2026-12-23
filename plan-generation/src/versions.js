const VERSION = /^(\d+)\.(\d+)\.(\d+)(-SNAPSHOT)?$/;

/**
 * Reads <major>.<minor>.<patch> with an optional -SNAPSHOT. Returns undefined for anything
 * else (7.2, 7.2.0-RC1, 7.2.0.1).
 */
export function parseVersion(text) {
  const match = VERSION.exec(text ?? "");
  if (!match) {
    return undefined;
  }
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    snapshot: Boolean(match[4]),
  };
}

/**
 * What a new generation is made of, from the version that main has (7.2.0-SNAPSHOT, and
 * 7.2.1-SNAPSHOT or 7.2.0 as well) and the version that it moves to, if it is not the next
 * minor (an override, 8.0.0-SNAPSHOT):
 *
 * - oldVersion: the version without -SNAPSHOT, 7.2.0
 * - generation: <major>.<minor>.x of it, 7.2.x
 * - next: 7.3.0-SNAPSHOT (<major>.<minor + 1>.0-SNAPSHOT), or the override
 * - nextGeneration: 7.3.x, the generation that main moves to
 * - nextMajorMinor: 7.3, what the title of What's New says
 * - frozenMilestone, activeMilestone: the milestones of the first two milestone releases of
 *   the next version, 7.3.0-M1 and 7.3.0-M2
 *
 * It returns { ..., problems }, a list that is empty if all is well. The override has to be
 * <major>.<minor>.0-SNAPSHOT (a milestone is made of it), and has to be a later minor or major.
 */
export function deriveVersions(current, override = "") {
  const parsed = parseVersion(current);
  if (!parsed) {
    return {
      problems: [
        `The version of main, ${current === undefined ? "which gradle.properties does not have" : current}, is not <major>.<minor>.<patch>, with -SNAPSHOT or not`,
      ],
    };
  }
  const problems = [];
  const { major, minor } = parsed;
  let nextMajor = major;
  let nextMinor = minor + 1;
  if (override) {
    const given = parseVersion(override);
    if (!given || !given.snapshot || given.patch !== 0) {
      problems.push(
        `The next version ${override} is not <major>.<minor>.0-SNAPSHOT, which is what the milestones of the next version are made from`,
      );
    } else if (
      given.major < major ||
      (given.major === major && given.minor <= minor)
    ) {
      problems.push(
        `The next version ${override} is not after the generation ${major}.${minor}.x`,
      );
    } else {
      nextMajor = given.major;
      nextMinor = given.minor;
    }
  }
  const next = `${nextMajor}.${nextMinor}.0-SNAPSHOT`;
  const release = `${nextMajor}.${nextMinor}.0`;
  return {
    version: current,
    oldVersion: `${major}.${minor}.${parsed.patch}`,
    generation: `${major}.${minor}.x`,
    next,
    nextMajorMinor: `${nextMajor}.${nextMinor}`,
    nextGeneration: `${nextMajor}.${nextMinor}.x`,
    frozenMilestone: `${release}-M1`,
    activeMilestone: `${release}-M2`,
    problems,
  };
}
