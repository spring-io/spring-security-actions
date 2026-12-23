const TITLE = /^(=\s+.*?)(\d+\.\d+)\s*$/;
const PLACEHOLDER = /^This is a placeholder\b/;

/**
 * Makes What's New an empty section for a version (7.3): the lines before the title (an
 * anchor, [[new]] or [[whats-new]], or none) and the title stay, with its <major>.<minor>
 * replaced, and everything below the title goes. A placeholder sentence right below the title
 * (This is a placeholder for updates to Spring Security 7.2) stays, with the version replaced.
 *
 * Returns { text, changed, from }: `from` is the version of the title that was there. The text
 * is the same if the title has the version already (a run that is done again). It throws if there
 * is no title that ends with a <major>.<minor>: nothing is guessed.
 */
export function rewriteWhatsNew(text, majorMinor) {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  const index = lines.findIndex((line) => /^=\s/.test(line));
  const match = index < 0 ? null : TITLE.exec(lines[index]);
  if (!match) {
    throw new Error(
      index < 0
        ? "it has no title (a line that begins with `= `)"
        : `its title "${lines[index]}" does not end with a <major>.<minor> version`,
    );
  }
  const from = match[2];
  if (from === majorMinor) {
    return { text, changed: false, from };
  }
  const below = lines.slice(index + 1).find((line) => line.trim() !== "");
  const kept = [
    ...lines.slice(0, index),
    `${match[1]}${majorMinor}`,
    ...(below && PLACEHOLDER.test(below)
      ? ["", below.split(from).join(majorMinor)]
      : []),
  ];
  return { text: `${kept.join(eol)}${eol}`, changed: true, from };
}

/**
 * The path of a file of the repository, as it is written in a commit: relative, with no `..`
 * and no drive or leading slash. Returns undefined if it is not such a path.
 */
export function repositoryPath(file) {
  const normalized = file.replace(/\\/g, "/").replace(/^\.\//, "");
  const parts = normalized.split("/");
  if (
    !normalized ||
    normalized.startsWith("/") ||
    /^[A-Za-z]:/.test(normalized) ||
    parts.some((part) => part === ".." || part === "" || part === ".")
  ) {
    return undefined;
  }
  return normalized;
}
