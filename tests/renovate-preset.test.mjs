import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const presetPath = path.join(repoRoot, "default.json");
const config = JSON.parse(fs.readFileSync(presetPath, "utf8"));

const require = createRequire(import.meta.url);
const RE2 = process.env.RE2_MODULE_PATH
  ? require(process.env.RE2_MODULE_PATH)
  : null;

function buildEngines(pattern) {
  const engines = [{ name: "RegExp", compile: (p) => new RegExp(p, "g") }];
  if (RE2) {
    engines.push({ name: "RE2", compile: (p) => new RE2(p, "g") });
  }
  return engines.map((e) => ({ name: e.name, regex: e.compile(pattern) }));
}

function extractMatches(regex, content) {
  const results = [];
  let match;
  while ((match = regex.exec(content)) !== null) {
    const groups = match.groups ?? {};
    const entry = {
      datasource: groups.datasource,
      depName: groups.depName,
      currentValue: groups.currentValue,
    };
    if (groups.packageName) entry.packageName = groups.packageName;
    if (groups.versioning) entry.versioning = groups.versioning;
    if (groups.extractVersion) entry.extractVersion = groups.extractVersion;
    if (groups.registryUrl) entry.registryUrl = groups.registryUrl;
    if (groups.currentDigest) entry.currentDigest = groups.currentDigest;
    results.push({ entry, replaceString: match[0] });
  }
  return results;
}

test("default.json satisfies required preset structure", () => {
  assert.equal(config.$schema, "https://docs.renovatebot.com/renovate-schema.json");
  assert.equal(config.timezone, "Asia/Tokyo");
  assert.deepEqual(config.schedule, ["before 9am on monday"]);
  assert.deepEqual(config.dependencyDashboard, { enabled: true });
  assert.deepEqual(config.enabledManagers, [
    "dockerfile",
    "kubernetes",
    "helmv3",
    "kustomize",
    "custom.regex",
  ]);
  assert.equal(config.prConcurrentLimit, 1);
  assert.equal(config.separateMajorMinor, false);
  assert.deepEqual(config.labels, ["dependencies"]);
  assert.equal(config.packageRules.length, 1);
  assert.deepEqual(config.packageRules[0], {
    matchPackageNames: ["*"],
    groupName: "weekly-containers-and-charts",
    groupSlug: "weekly-containers",
  });
  assert.equal(config.customManagers.length, 1);
  assert.equal(config.customManagers[0].customType, "regex");
});

const regexCases = [
  {
    name: "spire values.yaml (comment above tag, double-quoted)",
    yaml: `  insecureScheme:
    nginx:
      image:
        registry: docker.io
        repository: nginx/nginx-unprivileged
        pullPolicy: IfNotPresent
        # renovate: datasource=docker depName=nginx/nginx-unprivileged
        tag: "1.31.10-alpine-slim"
`,
    expected: [
      {
        datasource: "docker",
        depName: "nginx/nginx-unprivileged",
        currentValue: "1.31.10-alpine-slim",
      },
    ],
    newValue: "1.31.11-alpine-slim",
    expectedReplaced: 'tag: "1.31.11-alpine-slim"',
  },
  {
    name: "spire values.yaml (comment above image, unquoted, no trailing newline)",
    yaml: `  insecureScheme:
    nginx:
      # renovate: datasource=docker depName=nginx/nginx-unprivileged
      image:
        registry: docker.io
        repository: nginx/nginx-unprivileged
        pullPolicy: IfNotPresent
        tag: 1.31.10-alpine-slim`,
    expected: [
      {
        datasource: "docker",
        depName: "nginx/nginx-unprivileged",
        currentValue: "1.31.10-alpine-slim",
      },
    ],
    newValue: "1.31.11-alpine-slim",
    expectedReplaced: "tag: 1.31.11-alpine-slim",
  },
  {
    name: "spire values.yaml (comment above registry, versioning=docker, CRLF)",
    yaml:
      "      image:\r\n" +
      "        # renovate: datasource=docker depName=nginx/nginx-unprivileged versioning=docker\r\n" +
      "        registry: docker.io\r\n" +
      "        repository: nginx/nginx-unprivileged\r\n" +
      "        pullPolicy: IfNotPresent\r\n" +
      '        tag: "1.31.10-alpine-slim"\r\n',
    expected: [
      {
        datasource: "docker",
        depName: "nginx/nginx-unprivileged",
        versioning: "docker",
        currentValue: "1.31.10-alpine-slim",
      },
    ],
    newValue: "1.31.11-alpine-slim",
    expectedReplaced: 'tag: "1.31.11-alpine-slim"',
  },
  {
    name: "keel kustomization.yaml (comment above image with inline comment between image and repository)",
    yaml: `    valuesInline:
      # renovate: datasource=docker depName=ghcr.io/keel-hq/keel
      image:
        # 上流が Docker Hub から GitHub Container Registry に移行したため ghcr.io を参照する
        repository: ghcr.io/keel-hq/keel
        tag: 0.22.4
`,
    expected: [
      {
        datasource: "docker",
        depName: "ghcr.io/keel-hq/keel",
        currentValue: "0.22.4",
      },
    ],
    newValue: "0.23.0",
    expectedReplaced: "tag: 0.23.0",
  },
  {
    name: "keel kustomization.yaml (comment above existing comment before repository)",
    yaml: `      image:
        # renovate: datasource=docker depName=ghcr.io/keel-hq/keel
        # 上流が Docker Hub から GitHub Container Registry に移行したため ghcr.io を参照する
        repository: ghcr.io/keel-hq/keel
        tag: 0.22.4
`,
    expected: [
      {
        datasource: "docker",
        depName: "ghcr.io/keel-hq/keel",
        currentValue: "0.22.4",
      },
    ],
  },
  {
    name: "keel kustomization.yaml (comment above repository)",
    yaml: `      image:
        # 上流が Docker Hub から GitHub Container Registry に移行したため ghcr.io を参照する
        # renovate: datasource=docker depName=ghcr.io/keel-hq/keel
        repository: ghcr.io/keel-hq/keel
        tag: 0.22.4
`,
    expected: [
      {
        datasource: "docker",
        depName: "ghcr.io/keel-hq/keel",
        currentValue: "0.22.4",
      },
    ],
  },
  {
    name: "victoria-stack-custom.yaml (multiple entries, single quote, inline comment)",
    yaml: `grafana:
  image:
    # renovate: datasource=docker depName=grafana/grafana
    tag: 13.2.5
  sidecar:
    image:
      # renovate: datasource=docker depName=quay.io/kiwigrid/k8s-sidecar packageName=kiwigrid/k8s-sidecar versioning=semver
      tag: '2.14.3' # inline comment
`,
    expected: [
      {
        datasource: "docker",
        depName: "grafana/grafana",
        currentValue: "13.2.5",
      },
      {
        datasource: "docker",
        depName: "quay.io/kiwigrid/k8s-sidecar",
        versioning: "semver",
        packageName: "kiwigrid/k8s-sidecar",
        currentValue: "2.14.3",
      },
    ],
    newValue: "13.3.0",
    expectedReplaced: "tag: 13.3.0",
  },
  {
    name: "digest with registryUrl and extractVersion",
    yaml: `# renovate: datasource=docker depName=python extractVersion=^(?<version>\\d+\\.\\d+\\.\\d+)-slim$ registryUrl=https://index.docker.io
tag: "3.14.10-slim@sha256:930e1abba7c4e8f96ed93e8012c35d174d7732752731bbd5e8e757d7ec6f3966"
`,
    expected: [
      {
        datasource: "docker",
        depName: "python",
        registryUrl: "https://index.docker.io",
        extractVersion: "^(?<version>\\d+\\.\\d+\\.\\d+)-slim$",
        currentValue: "3.14.10-slim",
        currentDigest:
          "sha256:930e1abba7c4e8f96ed93e8012c35d174d7732752731bbd5e8e757d7ec6f3966",
      },
    ],
    newValue: "3.14.11-slim",
    expectedReplaced: 'tag: "3.14.11-slim@sha256:',
  },
  {
    name: "negative: unannotated image block does not match",
    yaml: `image:
  registry: docker.io
  repository: nginx/nginx-unprivileged
  tag: "1.31.10-alpine-slim"
`,
    expected: [],
  },
  {
    name: "negative: annotated section without tag does not cross into next section",
    yaml: `foo:
  # renovate: datasource=docker depName=foo/bar
  spec:
    replicas: 1
bar:
  image:
    tag: "9.9.9"
`,
    expected: [],
  },
];

for (const tc of regexCases) {
  test(`customManagers regex: ${tc.name}`, () => {
    const engines = buildEngines(config.customManagers[0].matchStrings[0]);
    for (const engine of engines) {
      const matches = extractMatches(engine.regex, tc.yaml);
      assert.deepEqual(
        matches.map((m) => m.entry),
        tc.expected,
        `[${engine.name}] extraction mismatch`
      );
      if (tc.newValue) {
        const first = matches[0];
        const updated = tc.yaml.replace(
          first.replaceString,
          first.replaceString.replace(first.entry.currentValue, tc.newValue)
        );
        assert.ok(
          updated.includes(tc.expectedReplaced),
          `[${engine.name}] replacement mismatch`
        );
      }
    }
  });
}
