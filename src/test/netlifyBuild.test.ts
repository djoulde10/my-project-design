import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const script = resolve("deploy/netlify-build.mjs");
const production = { BRANCH: "main", CONTEXT: "production" };

function run(env: Record<string, string>, cwd = process.cwd(), mode = "--ignore") {
  return spawnSync(process.execPath, [script, mode], {
    cwd,
    env: { ...process.env, CACHED_COMMIT_REF: "", COMMIT_REF: "", ...env },
    encoding: "utf8",
  });
}

function classifyChanges(paths: string[]) {
  // Exercise the actual dependency-free policy under the Node runtime Netlify
  // uses, without writing Git history or invoking an application build.
  return spawnSync(process.execPath, ["--input-type=module", "-e", `
    import { affectsWebDeployment } from ${JSON.stringify(pathToFileURL(script).href)};
    const paths = ${JSON.stringify(paths)};
    process.exitCode = paths.some(affectsWebDeployment) ? 1 : 0;
  `], { encoding: "utf8" });
}

describe("Netlify main-only deployment policy", () => {
  it.each(["develop", "staging", "main-copy"])("cancels production from %s instead of main", (BRANCH) => {
    expect(run({ ...production, BRANCH }).status).toBe(0);
  });

  it.each(["deploy-preview", "branch-deploy"])("cancels %s even for main", (CONTEXT) => {
    expect(run({ ...production, CONTEXT }).status).toBe(0);
  });

  it("continues the first production build on main", () => {
    expect(run(production).status).toBe(1);
  });

  it("continues production when cached history cannot be read", () => {
    expect(run({ ...production, CACHED_COMMIT_REF: "missing-ref", COMMIT_REF: "HEAD" }).status).toBe(1);
  });

  it("skips documentation, tests and server-only changes", () => {
    expect(classifyChanges(["README.md", "src/test/example.test.ts", "supabase/functions/example/index.ts", "drizzle/migrations/example.sql", "deploy/README.md"]).status).toBe(0);
  });

  it.each(["src/pages/Dashboard.tsx", "public/favicon.png", "package.json", "netlify.toml", "deploy/netlify-build.mjs", "new-config.json"])("rebuilds production when %s changes", (path) => {
    expect(classifyChanges(["README.md", path]).status).toBe(1);
  });

  it("skips main when both commit references are unchanged", () => {
    expect(run({ ...production, CACHED_COMMIT_REF: "HEAD", COMMIT_REF: "HEAD" }).status).toBe(0);
  });

  it("refuses another branch before compilation when a hook bypasses ignore", () => {
    const result = run({ BRANCH: "develop", CONTEXT: "production" }, process.cwd(), "--build");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("deployment refused");
    expect(result.stdout).toBe("");
  });

  it("refuses compilation of a main deploy preview", () => {
    expect(run({ BRANCH: "main", CONTEXT: "deploy-preview" }, process.cwd(), "--build").status).toBe(1);
  });
});