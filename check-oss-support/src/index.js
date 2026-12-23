import * as core from "@actions/core";
import { execute, isMain, TitledError } from "./run.js";

/** The generation of a version: 7.0.9 and 7.0.9.1 are of 7.0.x. */
export function generationOf(version) {
  const match = /^(\d+)\.(\d+)\./.exec((version ?? "").trim());
  if (!match) {
    throw new Error(
      `"${version}" is not a version: expected <major>.<minor>.<patch>`,
    );
  }
  return `${match[1]}.${match[2]}.x`;
}

/** The next page of a list of GitHub, from the header Link, or undefined. */
const nextPage = (link) => /<([^>]+)>;\s*rel="next"/.exec(link ?? "")?.[1];

/** The milestones of a repository (owner/name), open and closed, as GitHub has them. */
export async function readMilestones(
  { repository, token, githubApiUrl },
  { fetch },
) {
  const base = (githubApiUrl || "https://api.github.com").replace(/\/$/, "");
  let url = `${base}/repos/${repository}/milestones?state=all&per_page=100`;
  const milestones = [];
  while (url) {
    let response;
    try {
      response = await fetch(url, {
        headers: {
          Accept: "application/vnd.github+json",
          "User-Agent": "release-automation-actions",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      });
    } catch (error) {
      throw new Error(
        `Reading the milestones of ${repository} failed: ${error.message}`,
      );
    }
    if (!response.ok) {
      throw new Error(
        `Reading the milestones of ${repository} failed with ${response.status} ${response.statusText ?? ""}`.trim(),
      );
    }
    milestones.push(...(await response.json()));
    url = nextPage(response.headers?.get?.("link"));
  }
  return milestones;
}

/**
 * The release of OSS that a hotfix implies: its fixes ship again in the next patch, so 7.0.9.1
 * implies 7.0.10. "" for a version that is not a hotfix.
 */
export function impliedReleaseOf(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)\.\d+$/.exec((version ?? "").trim());
  return match ? `${match[1]}.${match[2]}.${Number(match[3]) + 1}` : "";
}

/**
 * Fails if the generation of the version has reached its EOD (end of development) by the date. An embargoed
 * fix of a generation is disclosed on that date (the release is made public), and the EOD decides the
 * branches: a generation that is not developed as OSS any more by then is not frozen and active branches, it is
 * commercial, and has one embargoed/lts branch instead (embargoed/lts/<generation>).
 *
 * The milestone of the generation (7.0.x) says it. It being closed is the EOD. Its due date is the EOL (end of
 * life, the last day of support, so a release on that day is fine; an open milestone with no due date has no
 * EOL), and the EOL implies the EOD: the milestone is closed the day after it. So the EOD has come by the date
 * if the milestone is closed, or if its EOL is before the date.
 *
 *   - `oss`: the milestone in the OSS repository (OSS EOD and OSS EOL).
 *   - `commercial`: the milestone in the commercial repository (commercial EOD and EOL). A generation with none
 *     there, and an open milestone in the OSS repository, is OSS: its OSS EOL always comes before the commercial
 *     one, so the OSS EOD is the one that bounds it, and it has no commercial EOD to check.
 *
 * It returns { generation, eol }, the EOL of the milestone that was checked ("" if there is none).
 */
export async function run(
  {
    ossRepository,
    commercialRepository,
    token,
    githubApiUrl,
    project,
    version,
    date,
    branch,
    kind = "oss",
    override = "",
    implied = false,
  },
  { fetch, warn = () => {} },
) {
  const next = implied ? impliedReleaseOf(version) : "";
  if (implied && !next) {
    throw new Error(`"${version}" is not a hotfix, which implies no release`);
  }
  if (kind !== "oss" && kind !== "commercial") {
    throw new Error(`The kind is oss or commercial, and not "${kind}"`);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? "")) {
    throw new Error(`The date ${date} is not a date, expected YYYY-MM-DD`);
  }
  if (!ossRepository || (kind === "commercial" && !commercialRepository)) {
    throw new Error(
      `The ${kind === "oss" ? "oss-repository" : "oss-repository and commercial-repository"} of ${project || "the project"} is needed to read the milestones of its generations`,
    );
  }
  const generation = generationOf(version);
  const named = async (repository) =>
    (await readMilestones({ repository, token, githubApiUrl }, { fetch })).find(
      (m) => m.title === generation,
    );
  const oss = await named(ossRepository);
  const commercial =
    kind === "commercial" ? await named(commercialRepository) : undefined;
  // OSS EOL always comes before the commercial one: an OSS generation has no commercial EOL to check, and its
  // OSS EOL bounds a hotfix (see implied-release)
  const viaOss = kind === "commercial" && !commercial && oss?.state === "open";
  const found =
    kind === "oss" ? oss : (commercial ?? (viaOss ? oss : undefined));
  const where = kind === "oss" ? ossRepository : commercialRepository;
  if (!found && /-(M|RC)\d+$/.test(version)) {
    // a milestone or a release candidate of a generation that has no milestone yet has no EOL
    warn(
      `${where} has no milestone ${generation} yet: the EOL of ${version} is not checked`,
    );
    return { generation, eol: "" };
  }
  if (!found) {
    throw new Error(
      `${where} has no milestone ${generation}, which says its EOL (the due date) and its EOD (closed): make it, with the EOL as its due date`,
    );
  }
  const eol = viaOss ? "" : (found.due_on?.slice(0, 10) ?? "");
  const closed = found.state !== "open";
  const pastEol = Boolean(eol) && eol < date;
  const label = kind === "oss" ? "OSS" : "Commercial";
  // what says that the EOD has come: the milestone is closed, or its EOL comes before the date (and implies it)
  const what = closed
    ? `${label} EOD of ${generation}: the milestone ${generation} of ${where} is closed`
    : `${label} EOL of ${generation} is ${eol}, and the EOD comes with it`;
  const on = branch ? ` of ${branch}` : "";
  const title = `${label} EOD of ${generation} is before the date`;
  if ((closed || pastEol) && override) {
    warn(
      `Support Override: ${override}. ${what}, before ${date}, and the release goes on`,
    );
  } else if ((closed || pastEol) && next) {
    throw new TitledError(
      `OSS EOD of ${generation} is before the date`,
      `${what}, and ${next} (${date}), the next release that ${version} implies${branch ? ` on ${branch}` : ""}, comes after it: the fixes of the hotfix would have no release of OSS. Move the due date, or add 'Support Override: <reason>' to the description of the milestone of the hotfix to release anyway.`,
    );
  } else if ((closed || pastEol) && kind === "commercial") {
    throw new TitledError(
      title,
      `${what}, before the due date ${date}${on}. Move the due date of the milestone, or add 'Support Override: <reason>' to the description of the milestone to release anyway.`,
    );
  } else if (closed || pastEol) {
    throw new TitledError(
      title,
      `${what}, before the disclosure date ${date}${on}: replace embargoed/frozen/${generation} and embargoed/active/${generation} with the embargoed/lts branch of the generation, which is for the generations that are commercial. To release anyway, add 'Support Override: <reason>' to the description of the milestone.`,
    );
  }
  return { generation, eol };
}

export async function main() {
  const result = await run(
    {
      ossRepository: core.getInput("oss-repository", { required: true }),
      commercialRepository: core.getInput("commercial-repository"),
      token: core.getInput("token"),
      githubApiUrl: process.env.GITHUB_API_URL,
      project: core.getInput("project"),
      version: core.getInput("version", { required: true }),
      date: core.getInput("date", { required: true }),
      branch: core.getInput("branch"),
      kind: core.getInput("kind") || "oss",
      override: core.getInput("override"),
      implied: core.getInput("implied-release") === "true",
    },
    {
      fetch: globalThis.fetch,
      warn: (m) => core.warning(m, { title: "Support Override" }),
    },
  );
  core.setOutput("generation", result.generation);
  core.setOutput("eol", result.eol);
  core.info(
    `The EOL of ${result.generation} ${result.eol ? `is ${result.eol}` : "is not set"}, and its EOD has not come: not before the date`,
  );
}

if (isMain(import.meta.url)) {
  execute(main);
}
