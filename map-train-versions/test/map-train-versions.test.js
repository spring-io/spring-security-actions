import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { mapVersions } from "../src/index.js";
import { readVersions } from "../src/toml.js";
import { runAction } from "./support/run-action.js";

const fixtures = path.join(import.meta.dirname, "fixtures");
const toml = path.join(fixtures, "libs.versions.toml");

const readTrain = (branch) => {
  const directory = path.join(fixtures, "train", branch);
  return {
    releaseVersions: JSON.parse(
      fs.readFileSync(path.join(directory, "release-versions.json"), "utf8"),
    ),
    train: parse(fs.readFileSync(path.join(directory, "train.yml"), "utf8")),
  };
};

const map = (options = {}, versions = readVersions(readFile(toml))) =>
  mapVersions({ ...readTrain("2026.11.19"), versions, ...options });
function readFile(file) {
  return fs.readFileSync(file, "utf8");
}
const catalog = (entries) => new Map(Object.entries(entries));

describe("the four ways of the release workflow, with the practice train", () => {
  it("the release branch: the newest version of the generation, no hotfix", async () => {
    expect((await map()).changes).toEqual({
      micrometer: "1.16.8",
      reactor: "2025.0.8",
      "spring-data-bom": "2025.1.8",
      "spring-framework": "7.0.10",
      "spring-ldap": "4.0.6",
    });
  });

  it("the release branch of a hotfix: a hotfix if there is one", async () => {
    expect((await map({ preferHotfix: true })).changes).toEqual({
      micrometer: "1.16.8", // no hotfix in the train
      reactor: "2025.0.8", // none either
      "spring-data-bom": "2025.1.8.1",
      "spring-framework": "7.0.10.1",
      "spring-ldap": "4.0.6.1",
    });
  });

  it("the snapshot branch of a frozen embargoed branch: an internal snapshot of each", async () => {
    expect((await map({ suffix: "-INTERNAL-SNAPSHOT" })).changes).toEqual({
      micrometer: "1.16.8-INTERNAL-SNAPSHOT",
      reactor: "2025.0.8-INTERNAL-SNAPSHOT", // joined, but not ready: that is enough
      "spring-data-bom": "2025.1.8-INTERNAL-SNAPSHOT",
      "spring-framework": "7.0.10-INTERNAL-SNAPSHOT",
      "spring-ldap": "4.0.6-INTERNAL-SNAPSHOT",
    });
  });

  it("the snapshot branch of a hotfix: a snapshot of the hotfix, else the internal snapshot", async () => {
    expect(
      (
        await map({
          preferHotfix: true,
          hotfixSuffix: "-SNAPSHOT",
          suffix: "-INTERNAL-SNAPSHOT",
        })
      ).changes,
    ).toEqual({
      micrometer: "1.16.8-INTERNAL-SNAPSHOT",
      reactor: "2025.0.8-INTERNAL-SNAPSHOT",
      "spring-data-bom": "2025.1.8.1-SNAPSHOT",
      "spring-framework": "7.0.10.1-SNAPSHOT",
      "spring-ldap": "4.0.6.1-SNAPSHOT",
    });
  });

  it("logs what it did for every version", async () => {
    const { log } = await map();
    expect(log).toHaveLength(5);
    expect(log).toContain("spring-framework 7.0.9: to 7.0.10");
  });
});

describe("what it does not touch", () => {
  it("leaves the versions that are not a project of the train", async () => {
    const { changes } = await map();
    expect(changes).not.toHaveProperty("org-aspectj");
    expect(changes).not.toHaveProperty("com-squareup-okhttp3");
  });

  it("does not look at the projects of the train that the catalog has not", async () => {
    // the train has spring-boot, and the catalog does not
    expect(Object.keys((await map()).changes)).not.toContain("spring-boot");
    expect(
      (await map({}, catalog({ "spring-framework": "7.0.9" }))).changes,
    ).toEqual({
      "spring-framework": "7.0.10",
    });
  });

  it("leaves a version that has been updated already", async () => {
    const { changes, log } = await map(
      {},
      catalog({ "spring-framework": "7.0.10" }),
    );
    expect(changes).toEqual({});
    expect(log).toEqual([
      "spring-framework 7.0.10: already 7.0.10, left alone",
    ]);
  });

  it("updates a snapshot version to the internal snapshot, which is not the same", async () => {
    expect(
      (
        await map(
          { suffix: "-INTERNAL-SNAPSHOT" },
          catalog({ "spring-framework": "7.0.10-SNAPSHOT" }),
        )
      ).changes,
    ).toEqual({ "spring-framework": "7.0.10-INTERNAL-SNAPSHOT" });
  });

  it("leaves a version that is already the one it would be changed to, with the suffix", async () => {
    expect(
      (
        await map(
          { suffix: "-INTERNAL-SNAPSHOT" },
          catalog({ "spring-framework": "7.0.10-INTERNAL-SNAPSHOT" }),
        )
      ).changes,
    ).toEqual({});
  });

  it("leaves a release of the train that the catalog has, when a snapshot is asked for", async () => {
    // 7.0.10 is released: there is no snapshot of it to go to
    const { changes, log } = await map(
      { suffix: "-INTERNAL-SNAPSHOT" },
      catalog({ "spring-framework": "7.0.10" }),
    );
    expect(changes).toEqual({});
    expect(log[0]).toContain("already the 7.0.10 of the train");
  });

  it("goes forward from a milestone to the snapshot of the next release candidate", async () => {
    const releaseVersions = { x: ["7.1.0-RC1"] };
    expect(
      (
        await mapVersions({
          releaseVersions,
          versions: catalog({ x: "7.1.0-M3" }),
          requireJoined: false,
          suffix: "-INTERNAL-SNAPSHOT",
        })
      ).changes,
    ).toEqual({ x: "7.1.0-INTERNAL-SNAPSHOT" });
  });

  it("leaves a version whose generation is not in the train", async () => {
    const { changes, log } = await map({}, catalog({ micrometer: "1.15.0" }));
    expect(changes).toEqual({});
    expect(log[0]).toContain("no version of 1.15 to go to");
  });

  it("does not take a version of another generation, such as 7.1.0-RC1 for 7.0", async () => {
    expect(
      (await map({}, catalog({ "spring-framework": "7.0.9" }))).changes[
        "spring-framework"
      ],
    ).toBe("7.0.10");
  });

  it("does not mix up 7.1 and 7.10", async () => {
    const releaseVersions = { x: ["7.10.0", "7.1.5"] };
    expect(
      (
        await mapVersions({
          releaseVersions,
          versions: catalog({ x: "7.1.0" }),
          requireJoined: false,
        })
      ).changes,
    ).toEqual({ x: "7.1.5" });
  });
});

describe("joined", () => {
  it("leaves a version that has not joined the train, if joining is required", async () => {
    const releaseVersions = { ...readTrain("2026.11.19").releaseVersions };
    const train = structuredClone(readTrain("2026.11.19").train);
    delete train.releases["spring-ldap"]["4.0.6"];
    const { changes, log } = await mapVersions({
      releaseVersions,
      train,
      versions: catalog({ "spring-ldap": "4.0.5", micrometer: "1.16.7" }),
    });
    expect(changes).toEqual({ micrometer: "1.16.8" });
    expect(log).toContain(
      "spring-ldap 4.0.5: 4.0.6 has not joined the train, left alone",
    );
  });

  it("changes it if joining is not required", async () => {
    const train = structuredClone(readTrain("2026.11.19").train);
    delete train.releases["spring-ldap"]["4.0.6"];
    expect(
      (
        await mapVersions({
          releaseVersions: readTrain("2026.11.19").releaseVersions,
          train,
          versions: catalog({ "spring-ldap": "4.0.5" }),
          requireJoined: false,
        })
      ).changes,
    ).toEqual({ "spring-ldap": "4.0.6" });
  });

  it("does not need the train if joining is not required", async () => {
    expect(
      (
        await mapVersions({
          releaseVersions: readTrain("2026.11.19").releaseVersions,
          versions: catalog({ "spring-ldap": "4.0.5" }),
          requireJoined: false,
        })
      ).changes,
    ).toEqual({ "spring-ldap": "4.0.6" });
  });

  it("needs the train if joining is required", async () => {
    await expect(
      mapVersions({
        releaseVersions: readTrain("2026.11.19").releaseVersions,
        versions: catalog({ "spring-ldap": "4.0.5" }),
      }),
    ).rejects.toThrow("The train (train.yml) is needed");
  });

  it("looks at the hotfix that was chosen, and not at the version before it", async () => {
    const train = structuredClone(readTrain("2026.11.19").train);
    delete train.releases["spring-framework"]["7.0.10.1"]; // the hotfix has not joined
    const { changes, log } = await mapVersions({
      releaseVersions: readTrain("2026.11.19").releaseVersions,
      train,
      versions: catalog({ "spring-framework": "7.0.9" }),
      preferHotfix: true,
    });
    expect(changes).toEqual({});
    expect(log[0]).toContain("7.0.10.1 has not joined");
  });

  it("a train where spring-ldap is not known leaves it alone", async () => {
    const { releaseVersions, train } = readTrain("2027.01.14");
    expect(
      (
        await mapVersions({
          releaseVersions,
          train,
          versions: catalog({ "spring-ldap": "4.0.5" }),
        })
      ).changes,
    ).toEqual({});
  });
});

describe("milestones and release candidates", () => {
  const releaseVersions = { x: ["7.1.0-M2", "7.1.0-RC1", "7.0.9"] };

  it("goes to the newest of the generation, a release candidate over a milestone", async () => {
    expect(
      (
        await mapVersions({
          releaseVersions,
          versions: catalog({ x: "7.1.0-M1" }),
          requireJoined: false,
        })
      ).changes,
    ).toEqual({ x: "7.1.0-RC1" });
  });

  it("drops the release candidate for a snapshot: it never carries one", async () => {
    expect(
      (
        await mapVersions({
          releaseVersions,
          versions: catalog({ x: "7.1.0-M1" }),
          requireJoined: false,
          suffix: "-INTERNAL-SNAPSHOT",
        })
      ).changes,
    ).toEqual({ x: "7.1.0-INTERNAL-SNAPSHOT" });
  });
});

describe("what is wrong", () => {
  it("fails if the catalog has a newer version than the train", async () => {
    await expect(map({}, catalog({ micrometer: "1.16.9" }))).rejects.toThrow(
      "micrometer is 1.16.9, which is newer than the 1.16.8 of the train",
    );
  });

  it("fails if the catalog has a hotfix and the train does not give one", async () => {
    await expect(
      map({}, catalog({ "spring-framework": "7.0.11" })),
    ).rejects.toThrow("newer than the 7.0.10");
    await expect(
      map({}, catalog({ "spring-framework": "7.0.10.1" })),
    ).rejects.toThrow("newer than the 7.0.10");
  });

  it("fails if a version of the catalog cannot be read", async () => {
    await expect(map({}, catalog({ micrometer: "latest" }))).rejects.toThrow(
      '"latest"',
    );
  });

  it("fails if a version of the train cannot be ordered", async () => {
    await expect(
      mapVersions({
        releaseVersions: { x: ["1.0.18.RELEASE"] },
        versions: catalog({ x: "1.0.1" }),
        requireJoined: false,
      }),
    ).rejects.toThrow('"1.0.18.RELEASE"');
  });
});

// The repository that says which versions have an -INTERNAL-SNAPSHOT.
describe("the internal snapshot, if the repository has it", () => {
  const libraries = new Map([
    [
      "spring-framework",
      { group: "org.springframework", artifact: "spring-core" },
    ],
    ["micrometer", { group: "io.micrometer", artifact: "micrometer-bom" }],
    [
      "spring-ldap",
      { group: "org.springframework.ldap", artifact: "spring-ldap-core" },
    ],
  ]);
  const versions = () =>
    catalog({
      "spring-framework": "7.0.9",
      micrometer: "1.16.7",
      "spring-ldap": "4.0.5",
    });
  // the repository answers with the status of the address, 404 for any other
  const repository = (statuses, calls = []) => ({
    url: "https://repo.example/snapshots/",
    username: "user",
    password: "secret",
    fetch: async (url, options) => {
      calls.push({ url, options });
      return { status: statuses[url.split("/snapshots/")[1]] ?? 404 };
    },
  });
  const found = (path, version) => `${path}/${version}/maven-metadata.xml`;
  const options = (snapshotRepository) => ({
    suffix: "-INTERNAL-SNAPSHOT",
    libraries,
    snapshotRepository,
  });

  it("has the internal snapshot where the repository has it, and the snapshot where it has not", async () => {
    const calls = [];
    const { changes, log } = await map(
      options(
        repository(
          {
            [found(
              "org/springframework/spring-core",
              "7.0.10-INTERNAL-SNAPSHOT",
            )]: 200,
            [found("io/micrometer/micrometer-bom", "1.16.8-INTERNAL-SNAPSHOT")]:
              200,
          },
          calls,
        ),
      ),
      versions(),
    );
    expect(changes).toEqual({
      "spring-framework": "7.0.10-INTERNAL-SNAPSHOT",
      micrometer: "1.16.8-INTERNAL-SNAPSHOT",
      "spring-ldap": "4.0.6-SNAPSHOT",
    });
    expect(log).toContain(
      "spring-ldap 4.0.5: to 4.0.6-SNAPSHOT (4.0.6-INTERNAL-SNAPSHOT is not in the repository, org.springframework.ldap:spring-ldap-core)",
    );
    expect(calls[0].url).toBe(
      "https://repo.example/snapshots/org/springframework/spring-core/7.0.10-INTERNAL-SNAPSHOT/maven-metadata.xml",
    );
    expect(calls[0].options.headers.Authorization).toBe(
      `Basic ${Buffer.from("user:secret").toString("base64")}`,
    );
  });

  it("sends no credentials if there are none", async () => {
    const calls = [];
    const given = { ...repository({}, calls), username: "", password: "" };
    await map(options(given), catalog({ micrometer: "1.16.7" }));
    expect(calls[0].options.headers).toEqual({});
  });

  it("does not ask without a repository: every version has the suffix", async () => {
    const { changes } = await map(options(undefined), versions());
    expect(changes["spring-ldap"]).toBe("4.0.6-INTERNAL-SNAPSHOT");
  });

  it("does not ask for a hotfix, which has the plain snapshot", async () => {
    const calls = [];
    const { changes } = await map(
      {
        ...options(repository({}, calls)),
        preferHotfix: true,
        hotfixSuffix: "-SNAPSHOT",
      },
      catalog({ "spring-ldap": "4.0.5" }),
    );
    expect(changes["spring-ldap"]).toBe("4.0.6.1-SNAPSHOT");
    expect(calls).toEqual([]);
  });

  it("does not ask for a long-term support version, which has the plain snapshot", async () => {
    const calls = [];
    const { changes } = await map(
      {
        suffix: "-SNAPSHOT",
        libraries,
        snapshotRepository: repository({}, calls),
      },
      catalog({ "spring-ldap": "4.0.5" }),
    );
    expect(changes["spring-ldap"]).toBe("4.0.6-SNAPSHOT");
    expect(calls).toEqual([]);
  });

  it("leaves a version that has a snapshot already, without asking", async () => {
    const calls = [];
    const { changes, log } = await map(
      options(repository({}, calls)),
      catalog({
        "spring-framework": "7.0.10-INTERNAL-SNAPSHOT",
        "spring-ldap": "4.0.6-SNAPSHOT",
      }),
    );
    expect(changes).toEqual({});
    expect(calls).toEqual([]);
    expect(log).toContain(
      "spring-ldap 4.0.6-SNAPSHOT: already 4.0.6-SNAPSHOT, left alone",
    );
  });

  it("does not ask for a version of the train that the catalog has", async () => {
    const calls = [];
    const { changes } = await map(
      options(repository({}, calls)),
      catalog({ "spring-framework": "7.0.10" }),
    );
    expect(changes).toEqual({});
    expect(calls).toEqual([]);
  });

  it("asks once for an address", async () => {
    const calls = [];
    const given = repository({}, calls);
    const cache = new Map();
    const coordinates = libraries.get("micrometer");
    const { versionExists } = await import("../src/maven.js");
    await versionExists(given, coordinates, "1.16.8-INTERNAL-SNAPSHOT", cache);
    await versionExists(given, coordinates, "1.16.8-INTERNAL-SNAPSHOT", cache);
    expect(calls).toHaveLength(1);
  });

  it.each([401, 403, 500, 503])("fails for the status %i", async (status) => {
    const given = {
      ...repository({}),
      fetch: async () => ({ status }),
    };
    const failure = map(options(given), catalog({ micrometer: "1.16.7" }));
    await expect(failure).rejects.toThrow(`answered ${status}`);
    await expect(failure).rejects.toThrow(
      "https://repo.example/snapshots/io/micrometer/micrometer-bom/1.16.8-INTERNAL-SNAPSHOT/maven-metadata.xml",
    );
    await expect(failure).rejects.not.toThrow("secret");
  });

  it("fails if the repository cannot be reached", async () => {
    const given = {
      ...repository({}),
      fetch: async () => {
        throw new Error("getaddrinfo ENOTFOUND");
      },
    };
    await expect(
      map(options(given), catalog({ micrometer: "1.16.7" })),
    ).rejects.toThrow(
      "Cannot ask https://repo.example/snapshots/io/micrometer",
    );
  });

  it("fails for a version that no library takes its version from", async () => {
    await expect(
      map(options(repository({})), catalog({ micrometer: "1.16.7" })),
    ).resolves.toBeDefined(); // it has one
    await expect(
      map(
        { ...options(repository({})), libraries: new Map() },
        catalog({ micrometer: "1.16.7" }),
      ),
    ).rejects.toThrow('version.ref = "micrometer"');
  });
});

// The actions run as programs: the sources, and the bundle that GitHub runs (dist/).
describe.each([["src/index.js"], ["dist/index.js"]])(
  "the program %s",
  (entry) => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "map-train-"));
    const { train } = readTrain("2026.11.19");
    fs.writeFileSync(path.join(directory, "train.json"), JSON.stringify(train));
    fs.copyFileSync(
      path.join(fixtures, "train", "2026.11.19", "release-versions.json"),
      path.join(directory, "release-versions.json"),
    );
    const inputs = (more = {}) => ({
      "release-versions-file": path.join(directory, "release-versions.json"),
      "train-file": path.join(directory, "train.json"),
      "toml-path": toml,
      ...more,
    });

    it("writes its outputs", async () => {
      const result = await runAction(
        entry,
        inputs({ "prefer-hotfix": "true" }),
      );
      expect(result.code).toBe(0);
      expect(result.outputs.count).toBe("5");
      expect(JSON.parse(result.outputs.versions)).toEqual({
        micrometer: "1.16.8",
        reactor: "2025.0.8",
        "spring-data-bom": "2025.1.8.1",
        "spring-framework": "7.0.10.1",
        "spring-ldap": "4.0.6.1",
      });
      expect(result.stdout).toContain("spring-framework 7.0.9: to 7.0.10.1");
    });

    it("takes the suffixes", async () => {
      const result = await runAction(
        entry,
        inputs({ suffix: "-INTERNAL-SNAPSHOT" }),
      );
      expect(JSON.parse(result.outputs.versions)["spring-framework"]).toBe(
        "7.0.10-INTERNAL-SNAPSHOT",
      );
    });

    it("asks the repository which versions have an internal snapshot", async () => {
      const requests = [];
      const server = http.createServer((request, response) => {
        requests.push(request.headers.authorization);
        response.statusCode = request.url.includes("/spring-core/") ? 200 : 404;
        response.end();
      });
      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
      try {
        const catalogFile = path.join(directory, "libraries.toml");
        fs.writeFileSync(
          catalogFile,
          `[versions]
spring-framework = "7.0.9"
spring-ldap = "4.0.5"

[libraries]
spring-core = { module = "org.springframework:spring-core", version.ref = "spring-framework" }
spring-ldap-core = { module = "org.springframework.ldap:spring-ldap-core", version.ref = "spring-ldap" }
`,
        );
        const result = await runAction(
          entry,
          inputs({
            "toml-path": catalogFile,
            suffix: "-INTERNAL-SNAPSHOT",
            "snapshot-repository-url": `http://127.0.0.1:${server.address().port}/snapshots`,
            "snapshot-repository-username": "user",
            "snapshot-repository-password": "secret",
          }),
        );
        expect(result.code).toBe(0);
        expect(JSON.parse(result.outputs.versions)).toEqual({
          "spring-framework": "7.0.10-INTERNAL-SNAPSHOT",
          "spring-ldap": "4.0.6-SNAPSHOT",
        });
        expect(requests).toEqual([
          `Basic ${Buffer.from("user:secret").toString("base64")}`,
          `Basic ${Buffer.from("user:secret").toString("base64")}`,
        ]);
        // the only mention is the command that masks it in the log
        expect(result.stdout.replace("::add-mask::secret", "")).not.toContain(
          "secret",
        );
      } finally {
        server.close();
      }
    });

    it("takes the versions as JSON instead of files", async () => {
      const result = await runAction(entry, {
        "release-versions": JSON.stringify({ "spring-ldap": ["4.0.6"] }),
        "toml-path": toml,
        "require-joined": "false",
      });
      expect(result.code).toBe(0);
      expect(JSON.parse(result.outputs.versions)).toEqual({
        "spring-ldap": "4.0.6",
      });
    });

    it("has no versions to change as an empty object", async () => {
      const result = await runAction(entry, {
        "release-versions": "{}",
        "toml-path": toml,
        "require-joined": "false",
      });
      expect(result.code).toBe(0);
      expect(result.outputs.versions).toBe("{}");
      expect(result.outputs.count).toBe("0");
    });

    it("fails with an error that GitHub shows", async () => {
      const newer = path.join(directory, "newer.toml");
      fs.writeFileSync(newer, '[versions]\nmicrometer = "1.16.9"\n');
      const result = await runAction(entry, inputs({ "toml-path": newer }));
      expect(result.code).toBe(1);
      expect(result.stdout).toContain(
        "::error::micrometer is 1.16.9, which is newer than the 1.16.8 of the train",
      );
    });

    it("fails if there is no train versions, or no catalog", async () => {
      expect((await runAction(entry, { "toml-path": toml })).stdout).toContain(
        "release-versions-file (or release-versions) is required",
      );
      expect(
        (await runAction(entry, inputs({ "toml-path": "/nonexistent.toml" })))
          .stdout,
      ).toContain("The version catalog does not exist");
    });
  },
);
