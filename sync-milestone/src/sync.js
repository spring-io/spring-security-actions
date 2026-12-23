import {
  ALIGNMENT_ERROR,
  cannotLeave,
  hotfixCovered,
  hotfixUncovered,
  joinClosed,
  eodClosed,
  eolBefore,
  eolUnknown,
  nextEodClosed,
  nextEolBefore,
  noAvailability,
  notAligned,
  overrideOf,
  parseDescription,
  releaseBlocked,
  requestedTrainOf,
  stateOf,
  trainMissing,
  trainOf,
  trainOfDate,
  withHeader,
  withLink,
} from "./descriptions.js";
import { checkEod } from "./support.js";
import { call, parseRepository } from "./octokit.js";
import { discover, rebuildReleases } from "./rebuild.js";
import {
  commercialAvailability,
  dateOf,
  hashesOf,
  joinDate,
  noon,
  readTrain,
} from "./trains.js";

export const LEAVE_WORKFLOW = "release-train-leave.yml";

const RELEASE = /^\d+\.\d+\.\d+(-(M|RC)\d+)?$/;
const PATCH = /^\d+\.\d+\.\d+$/;
const PRERELEASE = /-(M|RC)\d+$/;
const HOTFIX = /^\d+\.\d+\.\d+\.\d+$/;

const previousPatch = (title) => {
  if (!PATCH.test(title)) {
    return "";
  }
  const parts = title.split(".");
  const patch = Number(parts[2]);
  return patch > 0 ? `${parts[0]}.${parts[1]}.${patch - 1}` : "";
};
const nextPatch = (title) => {
  const parts = title.split(".");
  return `${parts[0]}.${parts[1]}.${Number(parts[2]) + 1}`;
};

/** The OSS repository and the commercial one, from either: the commercial one ends with -commercial. */
export function repositoriesOf(repository) {
  return repository.endsWith("-commercial")
    ? { oss: repository.slice(0, -"-commercial".length), host: repository }
    : { oss: repository, host: `${repository}-commercial` };
}

/**
 * Keeps the milestones of a release in step with its release train, and says what it did.
 *
 * A release of OSS (7.0.9) is made in the OSS repository, in the release train of its due
 * date (the train 2026.11.19 for a milestone due on 2026-11-19). Its hotfix (7.0.9.1) is in
 * the commercial repository, in the same train, and is due on the commercial general
 * availability of it. The commercial milestone of the release itself follows the due date.
 * The first line of the description of the OSS milestone and of its commercial milestone, and
 * the description of the hotfix, name the train: `Release Train: 2026.11.19`. An edit of any of them, in either
 * repository, makes them all follow the OSS milestone.
 *
 * A long-term support version (5.8.30) is only in the commercial repository, and its
 * description names its train (typed by a person): the due date follows the train.
 *
 * - A due date is kept when its train does not exist (yet): the milestones just have no
 *   train line, and the line comes once the release is in the train. A train that has no
 *   commercial general availability makes the hotfix say ERROR: and why.
 * - A release is never joined here. The release workflow joins it, once it has built the
 *   release branch, so that the branch has the dependency updates of the train. A release
 *   that is not built is not joined, which is not an error. When the due date (or the line of
 *   a long-term support milestone) changes, the release leaves the train that it was in, and
 *   its branches are built again, which joins the new one (see rebuildReleases).
 * - The line is written when the train says that the release has joined, or with `dispatch`
 *   false, which is for the release workflow, right after it joined.
 * - A release that joined a train that it is not due in any more leaves it (the previous
 *   train is known from the previous due date, or from the line that the description had).
 *   If that train is ready it cannot, and the description says so, and nothing is changed.
 *
 * Nothing is written to a milestone that is right already, so that a run that is done again
 * makes no edit (and so no event of GitHub).
 *
 * `dryRun` does the same and writes nothing and runs nothing: `actions` says what would be
 * done, and `events` has it in a form that can be counted (see syncAll). What it would write
 * is kept in memory, so that what comes after sees it, as it would.
 *
 * `override` is for an edit that the user of the token made on purpose: its description
 * starts with !, which is taken out first (that edit is the handler's own, and is ignored,
 * so it does not run it again).
 *
 * `changes` is the field `changes` of the event of GitHub, with what the edit changed
 * (due_on, description or title, each with `from`). `dispatch` false runs nothing (no leave,
 * no rebuild) and takes the releases as joined: it is for after the release workflow joined,
 * to write the lines. `rebuild` false does not start the rebuild (the run for all does it). A run
 * for one milestone with no `changes` (by hand) builds its releases again, whatever the train.
 *
 * `train` (2026.12.17) moves the release into that train: the due date of the OSS milestone is
 * set to its date (for a long-term support version, the line of its description is), after the
 * release has left the train that its old due date or line names. The rest is as for an edit
 * of the due date. It is how the run for all moves the current releases into a train.
 */
export async function syncMilestone(
  {
    repository,
    milestone: title,
    changes,
    project,
    trainRepository,
    dispatch = true,
    joinFailed = false,
    fromTrain = false,
    hotfixNoChanges,
    rebuild = true,
    override = false,
    dryRun = false,
    train: assigned = "",
  },
  {
    octokit,
    log = () => {},
    support = false,
    today = () => new Date().toISOString().slice(0, 10),
    ...timing
  },
) {
  const { oss, host } = repositoriesOf(repository);
  const errors = [];
  const actions = [];
  const events = [];
  const lists = new Map();
  const trains = new Map();
  const note = (line) => {
    actions.push(line);
    log(line);
  };

  const list = async (repo) => {
    if (!lists.has(repo)) {
      const { owner, repo: name } = parseRepository(repo);
      lists.set(
        repo,
        await call(
          `Reading the milestones of ${repo}`,
          octokit.paginate(octokit.rest.issues.listMilestones, {
            owner,
            repo: name,
            state: "all",
            per_page: 100,
          }),
        ),
      );
    }
    return lists.get(repo);
  };
  const find = async (repo, wanted) =>
    wanted ? (await list(repo)).find((m) => m.title === wanted) : undefined;
  const trainNamed = async (name) => {
    if (!trains.has(name)) {
      trains.set(name, await readTrain(octokit, trainRepository, name));
    }
    return trains.get(name);
  };

  // Writes what is different: { date: "2026-11-19" | null, description }
  const write = async (repo, found, { date, description }) => {
    const update = {};
    if (date !== undefined) {
      const current = dateOf(found.due_on);
      if ((date ?? "") !== current) {
        update.due_on = date === null ? null : noon(date);
      }
    }
    if (
      description !== undefined &&
      description !== (found.description ?? "")
    ) {
      update.description = description;
    }
    if (Object.keys(update).length === 0) {
      return;
    }
    const { owner, repo: name } = parseRepository(repo);
    if (!dryRun) {
      await call(
        `Updating the milestone ${found.title} of ${repo}`,
        octokit.rest.issues.updateMilestone({
          owner,
          repo: name,
          milestone_number: found.number,
          ...update,
        }),
      );
    }
    events.push({
      type: "update",
      repository: repo,
      title: found.title,
      due: "due_on" in update,
      description: "description" in update,
    });
    Object.assign(found, {
      ...(update.due_on !== undefined && { due_on: update.due_on }),
      ...(update.description !== undefined && {
        description: update.description,
      }),
    });
    note(
      `${dryRun ? "would change" : "changed"} ${repo} ${found.title}: ${[
        "due_on" in update
          ? update.due_on === null
            ? "due date cleared"
            : `due ${date}`
          : "",
        "description" in update
          ? `description is now: ${update.description.split("\n")[0] || "(empty)"}`
          : "",
      ]
        .filter(Boolean)
        .join(", ")}`,
    );
  };

  const releaseExists = async (version) => {
    const { owner, repo } = parseRepository(host);
    try {
      await octokit.rest.repos.getBranch({
        owner,
        repo,
        branch: `release/${version}`,
      });
      return true;
    } catch (error) {
      if (error.status === 404) {
        return false;
      }
      throw error;
    }
  };

  const run = async (workflow, version, inputs) => {
    if (dryRun) {
      return;
    }
    const { owner, repo } = parseRepository(host);
    await call(
      `Running ${workflow} on release/${version} of ${host}`,
      octokit.rest.actions.createWorkflowDispatch({
        owner,
        repo,
        workflow_id: workflow,
        ref: `release/${version}`,
        inputs,
      }),
    );
  };

  // whether the train says that the release is in it (or, with dispatch false, as it was just joined)
  // (a join that failed is not one, so the train alone says it: the milestone keeps its request)
  // (`fromTrain` is for a run that joins nothing and does not assume that anything joined)
  const joinedIn = (version, train) =>
    (!dispatch && !joinFailed && !fromTrain) ||
    Boolean(hashesOf(train, project, version).joined);

  // starts the release workflow on the branches of the releases, which builds them against the
  // train and joins it. `why` is said in the summary: the train changed, or a person asked
  const rebuildAfterChange = async (versions, why) => {
    if (!dispatch || !rebuild) {
      return;
    }
    const { results } = await rebuildReleases(
      {
        repositories: { oss, host },
        project,
        trainRepository,
        only: versions,
        dryRun,
      },
      { octokit, log, ...timing },
    );
    for (const r of results) {
      events.push({ type: "rebuild", branch: r.branch, result: r.result });
      note(
        `${r.branch} (${r.release}): ${dryRun ? "would be rebuilt" : r.result} (${why})${r.reason ? `, ${r.reason}` : ""}`,
      );
    }
    const failed = results.filter((r) => r.result === "failed");
    if (failed.length > 0) {
      throw new Error(
        `The release workflow failed: ${failed.map((r) => `${r.branch}: ${r.reason}`).join("; ")}`,
      );
    }
  };

  /**
   * Leaves the trains that the versions are in and should not be in: the ones that are
   * ready cannot be left, and { blocked } says which. It runs nothing if one is blocked.
   */
  const leave = async (names, versions) => {
    const leaves = [];
    for (const name of names) {
      const train = await trainNamed(name);
      if (!train.found) {
        continue;
      }
      for (const version of versions) {
        const hashes = hashesOf(train, project, version);
        if (hashes.joined && hashes.ready) {
          return { blocked: name };
        }
        if (hashes.joined) {
          leaves.push({ name, version });
        }
      }
    }
    if (dispatch) {
      for (const { name, version } of leaves) {
        if (!(await releaseExists(version))) {
          note(`release/${version} does not exist, so it cannot leave ${name}`);
          continue;
        }
        await run(LEAVE_WORKFLOW, version, {
          "release-train": name,
          "release-train-repository": trainRepository,
        });
        events.push({ type: "leave", version, train: name });
        note(
          `${version} ${dryRun ? "would leave" : "leaves"} the release train ${name}`,
        );
      }
    }
    return {};
  };

  // ERROR lines that this run wrote: the run fails with them at the end, so that we are notified
  const fail = (repo, title, text) =>
    errors.push({ repository: repo, title, text });
  const addError = (line, drop) => (list) => [
    ...list.filter((e) => !drop?.test(e) && e !== line),
    line,
  ];

  // The EOD of the generation has not come by the due date (see checkEod): its milestone (7.0.x) in the OSS or
  // the commercial repository is open, and its EOL, which is its due date, is not before the date. Or the
  // milestone has a `Support Override: <reason>` line (the reason is said in the run).
  // It is only checked when the run asks (`support`).
  const supportOfGeneration = async (args) =>
    checkEod(args, {
      milestones: { oss: await list(oss), commercial: await list(host) },
    });
  const supportErrors = async ({ kind, version, date, descriptions }) => {
    if (!support || !date) {
      return [];
    }
    const result = await supportOfGeneration({ version, date, kind });
    if (result.ok) {
      return [];
    }
    // a milestone or a release candidate of a generation that has no milestone yet (7.3.0-M1) has
    // no EOL or EOD to be checked against
    if (result.reason === "unknown" && PRERELEASE.test(version)) {
      return [];
    }
    const reason = descriptions
      .map((d) => overrideOf(d, "Support"))
      .find(Boolean);
    if (reason) {
      note(
        `${version}: due ${date} is after the ${result.reason === "eod" ? "EOD" : "EOL"} of ${result.generation}, allowed by Support Override: ${reason}`,
      );
      return [];
    }
    const repository = kind === "oss" ? oss : host;
    const label = { kind, repository, generation: result.generation };
    return [
      result.reason === "unknown"
        ? eolUnknown(label)
        : result.reason === "eod"
          ? eodClosed(label)
          : eolBefore({ ...label, eol: result.eol, due: date }),
    ];
  };

  const joinErrors = (name, train, joined) => {
    const closes = joinDate(train);
    return !joined && closes && today() > closes
      ? [joinClosed(name, closes)]
      : [];
  };

  // A hotfix (7.0.9.1) implies the next release of OSS (7.0.10), due on the commercial general availability
  // of the train: that release must be before the OSS EOD, or the fixes of the hotfix would have no
  // release to ship in. `Support Override: <reason>` allows it.
  const nextReleaseErrors = async ({
    ossTitle,
    hotTitle,
    date,
    descriptions,
  }) => {
    if (!support || !date) {
      return [];
    }
    const next = nextPatch(ossTitle);
    const result = await supportOfGeneration({
      version: next,
      date,
      kind: "oss",
    });
    if (result.ok || result.reason === "unknown") {
      // a generation with no milestone is said by the check of the hotfix itself
      return [];
    }
    const reason = descriptions
      .map((d) => overrideOf(d, "Support"))
      .find(Boolean);
    if (reason) {
      note(
        `${hotTitle}: ${next} (${date}) is after the OSS ${result.reason === "eod" ? "EOD" : "EOL"} of ${result.generation}, allowed by Support Override: ${reason}`,
      );
      return [];
    }
    const args = {
      generation: result.generation,
      next,
      due: date,
      hotfix: hotTitle,
    };
    return [
      result.reason === "eod"
        ? nextEodClosed({ ...args, repository: oss })
        : nextEolBefore({ ...args, eol: result.eol }),
    ];
  };

  // The OSS milestone of a patch (7.0.10) is due on the commercial general availability of the
  // train that the hotfix of the patch before (7.0.9.1) joined: its error is on the commercial
  // milestone, which has the notes of the commercial side, and not on the public one.
  const alignmentErrorsFor = async (ossTitle) => {
    const previous = previousPatch(ossTitle);
    if (!previous) {
      return [];
    }
    const hotTitle = `${previous}.1`;
    const hot = await find(host, hotTitle);
    const state = stateOf(hot?.description);
    if (state?.kind !== "joined") {
      return [];
    }
    const train = await trainNamed(state.train);
    const availability = commercialAvailability(train);
    if (!train.found || !availability || !joinedIn(hotTitle, train)) {
      return [];
    }
    const next = await find(oss, ossTitle);
    if (!next) {
      return [];
    }
    const due = dateOf(next.due_on);
    if (due === availability) {
      return [];
    }
    const reason = overrideOf(
      (await find(host, ossTitle))?.description,
      "Alignment",
    );
    if (reason) {
      note(
        `${ossTitle}: due ${due || "never"}, not ${availability} as hotfix ${hotTitle} needs, allowed by Alignment Override: ${reason}`,
      );
      return [];
    }
    return [
      notAligned({
        ossTitle,
        due,
        hotfix: hotTitle,
        train: state.train,
        availability,
      }),
    ];
  };

  // The hotfix joined: the next patch (7.0.10) is due on its commercial general availability, and
  // asks for the train of that date. Its commercial milestone is the tracker until OSS has one.
  const markNext = async (ossTitle, hotTitle, availability) => {
    const nextTitle = nextPatch(ossTitle);
    const tracker = await find(host, nextTitle);
    if (!tracker) {
      return;
    }
    if (await find(oss, nextTitle)) {
      const alignment = await alignmentErrorsFor(nextTitle);
      alignment.forEach((e) => fail(host, nextTitle, e));
      await write(host, tracker, {
        description: withHeader(tracker.description, {
          errors: (list) => [
            ...list.filter((e) => !ALIGNMENT_ERROR.test(e)),
            ...alignment,
          ],
        }),
      });
      return;
    }
    const nextName = trainOfDate(availability);
    const nextTrain = await trainNamed(nextName);
    const joined = nextTrain.found && joinedIn(nextTitle, nextTrain);
    await write(host, tracker, {
      date: availability,
      description: withHeader(tracker.description, {
        state: { kind: joined ? "joined" : "requested", train: nextName },
        infos: nextTrain.found ? [] : [trainMissing(nextName)],
        errors: (list) => list.filter((e) => !ALIGNMENT_ERROR.test(e)),
      }),
    });
    note(
      `${hotTitle} joined: ${nextTitle} asks for the release train ${nextName}`,
    );
  };

  // the release of OSS, and what follows it
  const syncRelease = async (ossTitle, { fromOss }) => {
    const found = await find(oss, ossTitle);
    if (!found) {
      note(`${oss} has no milestone ${ossTitle}: nothing to do`);
      return;
    }
    if (fromOss && changes && !changes.due_on && !changes.description) {
      note(
        `${oss} ${ossTitle}: neither the due date nor the description changed`,
      );
      return;
    }
    const hotTitle = PATCH.test(ossTitle) ? `${ossTitle}.1` : "";
    const hotfix = await find(host, hotTitle);
    const mirror = await find(host, ossTitle);

    // The train that is asked for: by a typed `Release Train Requested:` line (which wins if it
    // is what was edited), or else by the due date
    const requestedNow = requestedTrainOf(found.description);
    const typed =
      !assigned &&
      requestedNow &&
      (!changes ||
        (changes.description &&
          requestedNow !== requestedTrainOf(changes.description.from)));
    let date = dateOf(found.due_on);
    if (assigned) {
      date = assigned.replaceAll(".", "-");
    } else if (typed) {
      date = requestedNow.replaceAll(".", "-");
    }
    const name = trainOfDate(date);

    // the trains that the versions may be in, and are not due in any more
    const previous = new Set([
      assigned || typed ? trainOfDate(dateOf(found.due_on)) : "",
      changes?.due_on ? trainOfDate(dateOf(changes.due_on.from)) : "",
      trainOf(changes?.description?.from),
      trainOf(found.description),
      trainOf(hotfix?.description),
    ]);
    previous.delete("");
    previous.delete(name);
    const versions = [ossTitle, ...(hotfix ? [hotTitle] : [])];

    // what stops the release from joining: the join date of the train, the support timeline
    const train = name ? await trainNamed(name) : undefined;
    const ossJoined = Boolean(train?.found) && joinedIn(ossTitle, train);
    const ossErrors = train?.found
      ? [
          ...joinErrors(name, train, ossJoined),
          ...(await supportErrors({
            kind: "oss",
            version: ossTitle,
            date,
            descriptions: [found.description, mirror?.description],
          })),
        ]
      : [];

    // A move that cannot be made (the join date of the new train has passed, or the due date is outside
    // of the support) does not take the release out of the train that it is in: it stays there, and the
    // milestones say why, next to the state that they have.
    if (ossErrors.length > 0 && !ossJoined) {
      let heldBy = "";
      for (const name of previous) {
        const old = await trainNamed(name);
        if (
          old.found &&
          versions.some((v) => hashesOf(old, project, v).joined)
        ) {
          heldBy = name;
          break;
        }
      }
      if (heldBy) {
        note(
          `${ossTitle} stays in the release train ${heldBy}: it cannot join ${name}`,
        );
        const only = (list) => ossErrors;
        await write(oss, found, {
          description: withHeader(found.description, { errors: only }),
        });
        if (mirror) {
          await write(host, mirror, {
            date: date || null,
            description: withHeader(
              withLink(mirror.description, found.html_url),
              {
                errors: only,
              },
            ),
          });
        }
        if (hotfix) {
          await write(host, hotfix, {
            description: withHeader(hotfix.description, { errors: only }),
          });
        }
        ossErrors.forEach((e) => fail(oss, ossTitle, e));
        return;
      }
    }
    const left = await leave([...previous], versions);
    if (left.blocked) {
      const line = cannotLeave(left.blocked);
      note(`${left.blocked} is ready: it cannot be left`);
      const asError = (list) => [
        ...list.filter((e) => !/^ERROR: Cannot leave/.test(e)),
        line,
        ...ossErrors,
      ];
      await write(oss, found, {
        description: withHeader(found.description, { errors: asError }),
      });
      fail(oss, ossTitle, line);
      ossErrors.forEach((e) => fail(oss, ossTitle, e));
      if (hotfix) {
        await write(host, hotfix, {
          description: withHeader(hotfix.description, { errors: asError }),
        });
        fail(host, hotTitle, line);
      }
      return;
    }

    // moving the release into a train sets its due date, now that it has left the old one
    if (assigned || typed) {
      await write(oss, found, { date });
    }

    // The date is kept. A request is written as one until the train says that the release is in it,
    // and a train that does not exist (yet) says so, and the release joins it once it does. The
    // hotfix is due on the commercial general availability of the train, which is not known without
    // one: its due date stays.
    let hotDate;
    let hotHeader = { state: null, hotfix: "", infos: [], errors: [] };
    let hotBlocked = false;
    const infos = train && !train.found ? [trainMissing(name)] : [];
    const state = name
      ? { kind: ossJoined ? "joined" : "requested", train: name }
      : null;
    if (!name) {
      hotDate = null;
    } else if (!train.found) {
      note(
        `The release train ${name} does not exist yet: the due date is kept, and the milestones ask to join it`,
      );
      hotHeader = { state, hotfix: "", infos, errors: [] };
    } else if (hotfix) {
      const availability = commercialAvailability(train);
      // Whether there is a hotfix to build is told by the release workflow, which compared the branches
      // (`hotfixNoChanges`): a missing branch does not say it, as one that has not been built yet has none.
      // Without being told, the line that it wrote is kept while there is no branch.
      const hotBranch =
        hotfixNoChanges === true
          ? false
          : hotfixNoChanges === false ||
            !dispatch ||
            (await releaseExists(hotTitle));
      const keptLine =
        hotfixNoChanges === undefined
          ? parseDescription(hotfix.description).hotfix
          : "";
      const hotJoined = hotBranch && joinedIn(hotTitle, train);
      if (!availability) {
        hotHeader = {
          state,
          hotfix: "",
          infos: [],
          errors: [noAvailability(name)],
        };
        hotBlocked = true;
      } else {
        hotDate = availability;
        if (hotBranch) {
          const hotErrors = [
            ...joinErrors(name, train, hotJoined),
            ...(await supportErrors({
              kind: "commercial",
              version: hotTitle,
              date: availability,
              descriptions: [hotfix.description, mirror?.description],
            })),
            // the release that it implies must be OSS too, and the hotfix does not join if it is not
            ...(await nextReleaseErrors({
              ossTitle,
              hotTitle,
              date: availability,
              descriptions: [hotfix.description, mirror?.description],
            })),
          ];
          hotBlocked = hotErrors.length > 0;
          hotHeader = {
            state: { kind: hotJoined ? "joined" : "requested", train: name },
            hotfix: "",
            infos: [],
            errors: hotErrors,
          };
        } else if (hotfixNoChanges === true || keptLine) {
          // nothing to build: it says why it will join, or what it waits for
          hotHeader = {
            state: null,
            hotfix:
              hotfixNoChanges === true
                ? ossJoined
                  ? hotfixCovered({ train: name, version: ossTitle })
                  : hotfixUncovered({ version: ossTitle })
                : keptLine,
            infos: [],
            errors: [],
          };
        } else {
          // not built yet: it asked for the train
          hotHeader = {
            state: { kind: "requested", train: name },
            hotfix: "",
            infos: [],
            errors: [],
          };
        }
      }
    }

    // A hotfix is built on its release, so it cannot join where the release cannot
    if (hotfix && ossErrors.length > 0 && name && train?.found) {
      hotHeader = {
        ...hotHeader,
        errors: [
          ...hotHeader.errors,
          releaseBlocked({ release: ossTitle, hotfix: hotTitle, train: name }),
        ],
      };
      hotBlocked = true;
    }
    const alignment = await alignmentErrorsFor(ossTitle);
    await write(oss, found, {
      description: withHeader(found.description, {
        state,
        hotfix: "",
        infos,
        errors: ossErrors,
      }),
    });
    ossErrors.forEach((e) => fail(oss, ossTitle, e));
    if (mirror) {
      // the same header as the OSS milestone, and the link to it after the text
      await write(host, mirror, {
        date: date || null,
        description: withHeader(withLink(mirror.description, found.html_url), {
          state,
          hotfix: "",
          infos,
          errors: [...ossErrors, ...alignment],
        }),
      });
      alignment.forEach((e) => fail(host, ossTitle, e));
    }
    if (hotfix) {
      await write(host, hotfix, {
        ...(hotDate !== undefined && { date: hotDate }),
        description: withHeader(hotfix.description, hotHeader),
      });
      hotHeader.errors.forEach((e) => fail(host, hotTitle, e));
      if (
        hotDate &&
        hotHeader.state?.kind === "joined" &&
        hotHeader.errors.length === 0
      ) {
        await markNext(ossTitle, hotTitle, hotDate);
      }
    }
    // The release asked to join the train that it is due in, and has not joined it: build it
    // again, which joins it. A run by hand for the milestone (it has no changes) builds it
    // again too, as the dependency updates of its train may have changed. What cannot join (the
    // join date, the support) is not built: the run fails with the error instead.
    // (the hotfix merges the release, so it waits for it)
    const buildable =
      ossErrors.length > 0
        ? []
        : versions.filter((v) => v === ossTitle || !hotBlocked);
    if (buildable.length === 0) {
      return;
    }
    if (!changes) {
      await rebuildAfterChange(buildable, "requested");
    } else if (
      (changes.due_on || typed) &&
      train?.found &&
      !hashesOf(train, project, ossTitle).joined
    ) {
      await rebuildAfterChange(buildable, "train changed");
    }
  };

  // a long-term support version, which names its train in its description
  const syncLts = async (ltsTitle) => {
    const found = await find(host, ltsTitle);
    if (!found) {
      return;
    }
    if (changes && !changes.description && !changes.due_on) {
      note(
        `${host} ${ltsTitle}: neither the due date nor the description changed`,
      );
      return;
    }
    const name = assigned || trainOf(found.description);
    const previous = assigned
      ? trainOf(found.description)
      : trainOf(changes?.description?.from);
    const left = await leave(previous && previous !== name ? [previous] : [], [
      ltsTitle,
    ]);
    if (left.blocked) {
      note(`${left.blocked} is ready: it cannot be left`);
      const line = cannotLeave(left.blocked);
      await write(host, found, {
        description: withHeader(found.description, {
          errors: addError(line, /^ERROR: Cannot leave/),
        }),
      });
      fail(host, ltsTitle, line);
      return;
    }
    if (!name) {
      await write(host, found, { date: null });
      return;
    }
    // the request is what a person typed (or the run gave), and is kept: it is joined once the train
    // exists. A train that does not exist (yet) keeps the due date as it is.
    const train = await trainNamed(name);
    const joined = train.found && joinedIn(ltsTitle, train);
    const state = { kind: joined ? "joined" : "requested", train: name };
    if (!train.found) {
      note(
        `The release train ${name} does not exist yet: the due date is kept, and the release is not joined`,
      );
      await write(host, found, {
        description: withHeader(found.description, {
          state,
          infos: [trainMissing(name)],
          errors: [],
        }),
      });
      return;
    }
    const availability = commercialAvailability(train);
    if (!availability) {
      const line = noAvailability(name);
      await write(host, found, {
        description: withHeader(found.description, {
          state,
          infos: [],
          errors: [line],
        }),
      });
      fail(host, ltsTitle, line);
      return;
    }
    const gates = [
      ...joinErrors(name, train, joined),
      ...(await supportErrors({
        kind: "commercial",
        version: ltsTitle,
        date: availability,
        descriptions: [found.description],
      })),
    ];
    await write(host, found, {
      date: availability,
      description: withHeader(found.description, {
        state,
        infos: [],
        errors: gates,
      }),
    });
    gates.forEach((e) => fail(host, ltsTitle, e));
    if (gates.length > 0) {
      return;
    }
    if (!changes) {
      await rebuildAfterChange([ltsTitle], "requested");
    } else if (
      changes.description &&
      !hashesOf(train, project, ltsTitle).joined
    ) {
      await rebuildAfterChange([ltsTitle], "train changed");
    }
  };

  // the commercial milestone of the next patch, while OSS has none: it is no long-term support (a
  // generation that has an embargoed/lts branch has none: that is checked first)
  const isTracker = async (candidate) => {
    const before = previousPatch(candidate);
    return Boolean(before) && Boolean(await find(host, `${before}.1`));
  };

  if (!RELEASE.test(title) && !HOTFIX.test(title)) {
    note(`${title} is not the version of a release: nothing to do`);
    return { actions, events, errors };
  }
  if (override) {
    const edited = await find(repository, title);
    if (edited?.description?.startsWith("!")) {
      await write(repository, edited, {
        description: edited.description.slice(1),
      });
      note(
        `${repository} ${title}: the ! at the start of the description is taken out`,
      );
    }
  }
  if (repository === oss) {
    await syncRelease(title, { fromOss: true });
  } else if (HOTFIX.test(title)) {
    const parent = title.split(".").slice(0, 3).join(".");
    if (await find(oss, parent)) {
      await syncRelease(parent, { fromOss: false });
    } else {
      note(
        `${oss} has no milestone ${parent}, which ${title} is the hotfix of: nothing to do`,
      );
    }
  } else if (await find(oss, title)) {
    await syncRelease(title, { fromOss: false });
  } else if (
    (await isLts(octokit, host, title)) ||
    (!(await isTracker(title)) &&
      (trainOf((await find(host, title))?.description) ||
        trainOf(changes?.description?.from)))
  ) {
    // long-term support: it has a branch for it, or its description names a train
    await syncLts(title);
  } else if (await isTracker(title)) {
    note(
      `${title} is the tracker of the next release, which the hotfix of the patch before it marks: nothing to do`,
    );
  } else {
    note(
      `${title} is not a milestone of OSS, and ${host} has no long-term support branch for it: nothing to do`,
    );
  }
  return { actions, events, errors };
}

/** Whether the commercial repository has the long-term support branch of a version (5.8.30 is embargoed/lts/5.8.x). */
export async function isLts(octokit, host, version) {
  const [major, minor] = version.split(".");
  const { owner, repo } = parseRepository(host);
  try {
    await octokit.rest.repos.getBranch({
      owner,
      repo,
      branch: `embargoed/lts/${major}.${minor}.x`,
    });
    return true;
  } catch (error) {
    if (error.status === 404) {
      return false;
    }
    throw error;
  }
}

const byVersion = (a, b) =>
  a.title.localeCompare(b.title, undefined, { numeric: true });

/**
 * The release versions of a list typed by a person (`7.0.10, 7.1.4 6.5.15`), commas or
 * spaces between them. A hotfix is not one of them: it follows its release.
 */
export function parseVersions(text) {
  const versions = (text ?? "").split(/[\s,]+/).filter(Boolean);
  for (const version of versions) {
    if (HOTFIX.test(version)) {
      throw new Error(
        `${version} is a hotfix: it follows its release, so name ${version.split(".").slice(0, 3).join(".")}`,
      );
    }
    if (!RELEASE.test(version)) {
      throw new Error(`${version} is not the version of a release`);
    }
  }
  return versions;
}

/** The totals of what was done for each milestone, from their events. */
export function totalsOf(results) {
  const events = results.flatMap((r) => r.events);
  const count = (predicate) => events.filter(predicate).length;
  return {
    milestones: results.length,
    descriptions: count((e) => e.type === "update" && e.description),
    dueDates: count((e) => e.type === "update" && e.due),
    leaves: count((e) => e.type === "leave"),
    rebuilds: count((e) => e.type === "rebuild"),
  };
}

/**
 * Syncs every open milestone of a project that has a release: the OSS milestones of the
 * releases (each with its commercial milestone and its hotfix), and the commercial milestones
 * of long-term support that have no OSS milestone. What was done for each, and the totals,
 * are returned: see syncMilestone, which it calls for each, with no previous train known (the
 * descriptions have it). The trackers of the next release, anything that is not the version
 * of a release, and an OSS milestone with no due date and no train line (it has never been in
 * a train, and its commercial milestone may be one that was released long ago), are left
 * alone.
 *
 * With `train` (2026.12.17) it moves releases into that train instead, and the train must
 * exist. They are `versions` if there are any, else the current releases: the release that each
 * frozen branch builds now, and each long-term support branch (see discover). Never the
 * release of an active branch: that is the hotfix of the frozen one, which follows it, and
 * the milestone after it is the tracker of the next train. `only` has the versions that the
 * release workflow has to build for them, the hotfixes too, and `targets` the milestones.
 */
export async function syncAll(
  {
    repository,
    project,
    trainRepository,
    dispatch = true,
    dryRun = false,
    train = "",
    versions = [],
  },
  { octokit, log = () => {}, ...support },
) {
  const { oss, host } = repositoriesOf(repository);
  const list = async (repo, state) => {
    const { owner, repo: name } = parseRepository(repo);
    return call(
      `Reading the milestones of ${repo}`,
      octokit.paginate(octokit.rest.issues.listMilestones, {
        owner,
        repo: name,
        state,
        per_page: 100,
      }),
    );
  };
  const ossAll = await list(oss, "all");
  const known = new Set(ossAll.map((m) => m.title));
  let targets;
  if (train) {
    const found = await readTrain(octokit, trainRepository, train);
    if (!found.found) {
      throw new Error(
        `The release train ${train} does not exist in ${trainRepository}`,
      );
    }
    if (versions.length > 0) {
      const ossOpen = new Set(
        ossAll.filter((m) => m.state === "open").map((m) => m.title),
      );
      const hostOpen = new Set((await list(host, "open")).map((m) => m.title));
      targets = [];
      for (const title of versions) {
        if (ossOpen.has(title)) {
          targets.push({ repository: oss, title });
        } else if (hostOpen.has(title) && (await isLts(octokit, host, title))) {
          targets.push({ repository: host, title });
        } else {
          throw new Error(
            `${title} is not an open milestone of ${oss}, nor of long-term support in ${host}`,
          );
        }
      }
    } else {
      const { items, notes } = await discover(octokit, { oss, host });
      notes.forEach((n) => log(n));
      // the active branches are not asked: their release is the hotfix of the frozen one
      targets = items
        .filter((i) => i.kind === "frozen" || i.kind === "lts")
        .map((i) => ({
          repository: i.kind === "frozen" ? oss : host,
          title: i.release,
        }));
    }
  } else {
    const hostOpen = await list(host, "open");
    const hostTitles = new Set((await list(host, "all")).map((m) => m.title));
    targets = [
      // a milestone with no due date and no line has never been in a train: there is nothing to sync
      ...ossAll
        .filter(
          (m) =>
            m.state === "open" &&
            RELEASE.test(m.title) &&
            (m.due_on || trainOf(m.description)),
        )
        .sort(byVersion)
        .map((m) => ({ repository: oss, title: m.title })),
      // long-term support: it has no OSS milestone, and a branch for it or a line in its description
      ...(
        await Promise.all(
          hostOpen
            .filter((m) => PATCH.test(m.title) && !known.has(m.title))
            .sort(byVersion)
            .map(async (m) => {
              // a generation with a long-term support branch is one, whatever hotfixes it had while it was OSS
              if (await isLts(octokit, host, m.title)) {
                return { repository: host, title: m.title };
              }
              // the tracker of the next release (the hotfix of the patch before it exists) is not
              const tracker = hostTitles.has(`${previousPatch(m.title)}.1`);
              return !tracker && trainOf(m.description)
                ? { repository: host, title: m.title }
                : undefined;
            }),
        )
      ).filter(Boolean),
    ];
  }
  const results = [];
  for (const target of targets) {
    const { actions, events, errors } = await syncMilestone(
      {
        repository: target.repository,
        milestone: target.title,
        project,
        trainRepository,
        dispatch,
        rebuild: false,
        dryRun,
        train,
      },
      { octokit, log, ...support },
    );
    results.push({ ...target, actions, events, errors });
  }
  const only = targets.flatMap((t) =>
    t.repository === oss && PATCH.test(t.title)
      ? [t.title, `${t.title}.1`]
      : [t.title],
  );
  return { results, totals: totalsOf(results), targets, only };
}
