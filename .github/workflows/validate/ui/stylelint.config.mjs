/**
 * UI 設計標準 Stylelint 設定
 * - profile="nuage"（既定）: 生カラー禁止（ENTRY_CSS 指定時は同ファイルのみ除外）+ :hover ガード
 * - profile="pwa": :hover ガード（@media (hover: hover) 外の :hover 禁止）のみ
 * 例外は「stylelint-disable-next-line <rule>」でオプトアウトする。
 */
import fs from "node:fs";
import path from "node:path";
import defensiveCss from "stylelint-plugin-defensive-css";

const DEFAULT_IGNORES = [
  "**/node_modules/**", "**/.next/**", "**/dist/**", "**/build/**", "**/out/**", "**/coverage/**",
  "**/e2e/**", "**/mocks/**", "**/public/**", "**/.git/**", "**/.storybook/**", "**/.nuage-workspace-policies/**",
  "**/tests/**", "**/__tests__/**", "**/__mocks__/**", "**/playwright-report/**", "**/test-results/**", "**/storybook-static/**",
  "**/*.test.*", "**/*.spec.*", "**/*.stories.*", "**/*.config.*", "**/*.d.ts",
];
const toPosix = (p) => p.split(path.sep).join("/");
const parseList = (raw) => (raw ? raw.split(/[,\n]/).map((s) => s.trim()).filter(Boolean) : []);
const escapeGlob = (s) => s.replace(/([*?[\](){}!,+@])/g, "[$1]");
const VALID_PROFILES = new Set(["nuage", "pwa"]);

export function resolveProfile(profile = process.env.UI_PROFILE) {
  if (profile === undefined || profile === null || profile === "") return "nuage";
  if (typeof profile !== "string" || !VALID_PROFILES.has(profile)) {
    throw new Error(`Invalid UI profile '${profile}'. Expected "nuage" or "pwa".`);
  }
  return profile;
}

export function buildStylelintConfig({
  cwd = process.cwd(),
  repoRoot = process.env.REPO_ROOT || "",
  entryCss = process.env.ENTRY_CSS || "",
  entryFile = "",
  excludes = parseList(process.env.EXCLUDE),
  useIgnoreFiles = true,
  profile = process.env.UI_PROFILE || "",
} = {}) {
  const resolvedProfile = resolveProfile(profile);
  const root = toPosix(path.resolve(cwd));
  const rootGlob = escapeGlob(root);
  let resolvedEntry = entryFile;
  if (!resolvedEntry && entryCss) {
    const candidates = path.isAbsolute(entryCss) ? [entryCss] : [path.resolve(root, entryCss), ...(repoRoot ? [path.resolve(repoRoot, entryCss)] : [])];
    const found = candidates.find((c) => fs.existsSync(c) && fs.statSync(c).isFile());
    if (!found) throw new Error(`Entry CSS file '${entryCss}' does not exist.`);
    resolvedEntry = fs.realpathSync(found);
  }
  const entryGlobs = resolvedEntry ? [...new Set([escapeGlob(toPosix(path.resolve(resolvedEntry))), escapeGlob(toPosix(resolvedEntry))])] : [];
  const ignoreFiles = useIgnoreFiles ? [
    ...DEFAULT_IGNORES.map((g) => `${rootGlob}/${g}`),
    ...excludes.flatMap((raw) => {
      const p = toPosix(raw).replace(/^\.\//, "").replace(/\/+$/, "");
      if (!/[*?]/.test(p)) return [`${rootGlob}/${escapeGlob(p)}`, `${rootGlob}/${escapeGlob(p)}/**`];
      return p.includes("/") ? [`${rootGlob}/${p}`, `${rootGlob}/${p}/**`] : [`${rootGlob}/**/${p}`, `${rootGlob}/**/${p}/**`];
    }),
    ...entryGlobs.map((g) => `!${g}`),
  ] : [];
  const rules = resolvedProfile === "nuage"
    ? {
        "color-no-hex": true,
        "color-named": "never",
        "function-disallowed-list": ["rgb", "rgba", "hsl", "hsla"],
        "defensive-css/no-accidental-hover": true,
      }
    : {
        "defensive-css/no-accidental-hover": true,
      };
  return {
    plugins: [defensiveCss],
    ...(useIgnoreFiles ? { ignoreFiles } : {}),
    rules,
    ...(resolvedProfile === "nuage" && entryGlobs.length > 0
      ? { overrides: [{ files: entryGlobs, rules: { "color-no-hex": null, "color-named": null, "function-disallowed-list": null } }] }
      : {}),
  };
}

const isStylelintCli = /^stylelint(?:\.[cm]?js)?$/.test(path.basename(process.argv[1] || ""));
export default buildStylelintConfig({
  entryCss: isStylelintCli ? process.env.ENTRY_CSS || "" : "",
  profile: isStylelintCli ? process.env.UI_PROFILE || "" : "",
});
