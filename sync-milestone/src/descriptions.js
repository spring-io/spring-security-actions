/**
 * The lines of a milestone description that the handler writes. A description starts with a
 * header, in this order:
 *
 *   1. one state line: `Release Train Requested: 2026.11.19` (asked for, not joined) or
 *      `Release Train: 2026.11.19` (the train says that the release has joined),
 *   2. a `Hotfix: ...` line (the milestone of a hotfix only),
 *   3. `INFO: ...` lines (why a request waits: not an error),
 *   4. `ERROR: ...` lines (they never replace the state line, and fail the run that finds them).
 *
 * Whatever follows the header (notes, `OSS milestone: <url>`, and the lines that a person
 * types, such as `Support Override: <reason>`) is kept as it is.
 */

const TRAIN = String.raw`\d{4}\.\d{2}\.\d{2}`;
const STATE_LINE = /^\s*Release Train( Requested)?:\s*(\S+)\s*$/i;
const MANAGED_LINE = /^\s*(Release Train( Requested)?:|Hotfix:|INFO:|ERROR:)/i;
const RELEASE_TRAIN = new RegExp(`^${TRAIN}$`);

/** The line that says the release asked to join a train and has not joined it. */
export const requestedLine = (train) => `Release Train Requested: ${train}`;

/** The line that says the release is in a train. */
export const trainLine = (train) => `Release Train: ${train}`;

export const trainMissing = (train) =>
  `INFO: The Release Train ${train} does not exist yet. The release will join it once it does.`;

export const cannotLeave = (train) =>
  `ERROR: Cannot leave the Release Train ${train}: it is ready`;

export const noAvailability = (train) =>
  `ERROR: The Release Train ${train} has no commercial-general-availability`;

export const joinClosed = (train, joinDate) =>
  `ERROR: The join date of the Release Train ${train} (${joinDate}) has passed`;

const labelOf = (kind) => (kind === "oss" ? "OSS" : "Commercial");

export const eolBefore = ({ kind, generation, eol, due }) =>
  `ERROR: ${labelOf(kind)} EOL of ${generation} is ${eol}, and its EOD comes with it, before the due date ${due}. Add 'Support Override: <reason>' to join anyway`;

export const eodClosed = ({ kind, generation, repository }) =>
  `ERROR: ${labelOf(kind)} EOD of ${generation}: the milestone ${generation} of ${repository} is closed. Add 'Support Override: <reason>' to join anyway`;

export const nextEolBefore = ({ generation, eol, next, due, hotfix }) =>
  `ERROR: OSS EOL of ${generation} is ${eol}, and its EOD comes with it, before ${next} (${due}), the next release that ${hotfix} implies. Add 'Support Override: <reason>' to join anyway`;

export const nextEodClosed = ({ generation, repository, next, due, hotfix }) =>
  `ERROR: OSS EOD of ${generation}: the milestone ${generation} of ${repository} is closed, before ${next} (${due}), the next release that ${hotfix} implies. Add 'Support Override: <reason>' to join anyway`;

export const releaseBlocked = ({ release, hotfix, train }) =>
  `ERROR: ${release} cannot join Release Train ${train} (its milestone says why), so its hotfix ${hotfix} cannot join it either`;

export const eolUnknown = ({ kind, repository, generation }) =>
  `ERROR: ${repository} has no milestone ${generation}, so the ${labelOf(kind)} EOL and EOD of the generation cannot be checked. Add 'Support Override: <reason>' to join anyway`;

export const notAligned = ({ ossTitle, due, hotfix, train, availability }) =>
  `ERROR: OSS ${ossTitle} is ${due ? `due ${due}` : "not due on any date"}, but hotfix ${hotfix} joined Release Train ${train}, which is commercially available on ${availability}. Set the due date of OSS ${ossTitle} to ${availability}, or add 'Alignment Override: <reason>' to this milestone to allow it`;

/** The patterns that tell an alignment error, so that it can be replaced on its own. */
export const ALIGNMENT_ERROR = /^ERROR: OSS \S+ is .*, but hotfix /;

export const hotfixCovered = ({ train, version }) =>
  `Hotfix: no changes. It will join Release Train ${train} if changes are made, because ${version} is in it.`;

export const hotfixUncovered = ({ version }) =>
  `Hotfix: no changes. ${version} is not in a release train, so the hotfix joins none until ${version} does.`;

export const linkLine = (url) => `OSS milestone: ${url}`;

/** The reason of an override line (`Support Override: <reason>`) anywhere in the text, or "". */
export function overrideOf(description, kind) {
  const match = new RegExp(`^\\s*${kind} Override:[ \\t]*(.*)$`, "im").exec(
    description ?? "",
  );
  return match ? match[1].trim() || "(no reason given)" : "";
}

/**
 * The state that a description says: { kind: "requested" | "joined", train } for the first
 * state line, or null. A name that is not a train is none.
 */
export function stateOf(description) {
  for (const line of (description ?? "").split(/\r?\n/)) {
    const match = STATE_LINE.exec(line);
    if (match && RELEASE_TRAIN.test(match[2])) {
      return { kind: match[1] ? "requested" : "joined", train: match[2] };
    }
  }
  return null;
}

/** The name of the train that a description names, asked for or joined, or "". */
export function trainOf(description) {
  return stateOf(description)?.train ?? "";
}

/** The train that a description asks for with `Release Train Requested:`, or "". */
export function requestedTrainOf(description) {
  const state = stateOf(description);
  return state?.kind === "requested" ? state.train : "";
}

/** The train of a date, `2026-11-19` gives `2026.11.19`, or "" for no date. */
export function trainOfDate(date) {
  return date ? date.slice(0, 10).replaceAll("-", ".") : "";
}

/**
 * A description as its parts: the state (from the header, or else a state line that a person
 * typed somewhere in the text), the hotfix line, the info and error lines, and the rest.
 */
export function parseDescription(description) {
  const lines = (description ?? "").split(/\r?\n/);
  let end = 0;
  while (end < lines.length && MANAGED_LINE.test(lines[end])) {
    end++;
  }
  const parts = { state: null, hotfix: "", infos: [], errors: [] };
  for (const line of lines.slice(0, end)) {
    const trimmed = line.trim();
    if (STATE_LINE.test(trimmed)) {
      parts.state ??= stateOf(trimmed);
    } else if (/^Hotfix:/i.test(trimmed)) {
      parts.hotfix ||= trimmed;
    } else if (/^INFO:/i.test(trimmed)) {
      parts.infos.push(trimmed);
    } else {
      parts.errors.push(trimmed);
    }
  }
  const rest = [];
  for (const line of lines.slice(end)) {
    if (STATE_LINE.test(line)) {
      parts.state ??= stateOf(line);
    } else {
      rest.push(line);
    }
  }
  parts.rest = rest.join("\n").replace(/^\n+/, "");
  return parts;
}

/** The description of its parts: the header, then a blank-free join with the rest. */
export function composeDescription({ state, hotfix, infos, errors, rest }) {
  const header = [
    state
      ? state.kind === "joined"
        ? trainLine(state.train)
        : requestedLine(state.train)
      : "",
    hotfix,
    ...infos,
    ...errors,
  ].filter(Boolean);
  const text = rest ?? "";
  if (header.length === 0) {
    return text;
  }
  return text.trim() === ""
    ? header.join("\n")
    : `${header.join("\n")}\n${text}`;
}

/**
 * The description with parts of its header replaced, and everything else kept. A part that is
 * not given is left as it is: `state` (an object, or null for none), `hotfix` (a line, or ""),
 * `infos` and `errors` (a list, or a function of the list that it has now).
 */
export function withHeader(description, changes) {
  const parts = parseDescription(description);
  for (const key of ["state", "hotfix"]) {
    if (key in changes) {
      parts[key] = changes[key];
    }
  }
  for (const key of ["infos", "errors"]) {
    if (key in changes) {
      parts[key] =
        typeof changes[key] === "function"
          ? changes[key](parts[key])
          : changes[key];
    }
  }
  return composeDescription(parts);
}

/** The description with the link to the OSS milestone added after its text, if it has none. */
export function withLink(description, url) {
  const text = description ?? "";
  if (text.includes(url)) {
    return text;
  }
  return text.trim() === ""
    ? linkLine(url)
    : `${text.trimEnd()}\n\n${linkLine(url)}`;
}
