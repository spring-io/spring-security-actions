/** The generation of a version: 7.0.9, 7.0.9.1 and 7.1.0-RC1 are of 7.0.x, 7.1.x. */
export function generationOf(version) {
  const match = /^(\d+)\.(\d+)\./.exec((version ?? "").trim());
  if (!match) {
    throw new Error(
      `"${version}" is not a version: expected <major>.<minor>.<patch>`,
    );
  }
  return `${match[1]}.${match[2]}.x`;
}

const dueOf = (milestone) => milestone?.due_on?.slice(0, 10) ?? "";

/**
 * Checks that the EOD (end of development) of the generation of a version has not come by a due date
 * (YYYY-MM-DD), as the milestone of the generation (7.0.x) says: `milestones` has the ones of the OSS
 * repository and of the commercial one. The EOD decides the branches of a generation, so a release is
 * for a generation that is still developed.
 *
 * The EOD is the milestone being closed. Its due date is its EOL (end of life, the last day of support:
 * none, no EOL), and the EOL implies the EOD, as the milestone is closed the day after it. So the EOD has
 * come by the date if the milestone is closed, or if its EOL is before the date.
 *
 *   - `oss`: the milestone of the generation in the OSS repository (OSS EOD and EOL).
 *   - `commercial`: the same in the commercial repository. A generation that has none there, and an open
 *     milestone in the OSS repository, is OSS: its OSS EOL comes before the commercial one, so the OSS EOD
 *     is the one that bounds it, and there is no commercial EOD to check.
 *
 * It returns { ok: true, generation, eol }, or { ok: false, reason: "unknown" | "eod" | "eol", generation,
 * eol }: unknown is no milestone for the generation to say, eod is a closed milestone, and eol is an EOL
 * before the date.
 */
export function checkEod({ version, date, kind }, { milestones }) {
  const generation = generationOf(version);
  const named = (list) => list.find((m) => m.title === generation);
  const oss = named(milestones.oss);
  const commercial = named(milestones.commercial);
  const viaOss = kind !== "oss" && !commercial && oss?.state === "open";
  const found =
    kind === "oss" ? oss : (commercial ?? (viaOss ? oss : undefined));
  if (!found) {
    return { ok: false, reason: "unknown", generation };
  }
  const eol = viaOss ? "" : dueOf(found);
  if (found.state !== "open") {
    return { ok: false, reason: "eod", generation, eol };
  }
  if (eol && eol < date) {
    return { ok: false, reason: "eol", generation, eol };
  }
  return { ok: true, generation, eol };
}
