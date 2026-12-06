import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export function isProductionMain(env) {
  return env.BRANCH === "main" && env.CONTEXT === "production";
}

// Ignore only known non-web files. Unknown paths still rebuild, so a new
// dependency or configuration file cannot silently leave the live app stale.
export function affectsWebDeployment(path) {
  if (/^(supabase|drizzle|\.lovable)\//.test(path)) return false;
  if (/^(roadmap|README|AGENTS)\.md$/.test(path)) return false;
  if (/^(src\/test\/|.*\/(AGENTS|README)\.md$)/.test(path)) return false;
  if (/\.(test|spec)\.[cm]?[jt]sx?$/.test(path)) return false;
  if (/^vitest\.config\./.test(path)) return false;
  if (path.startsWith("deploy/") && path !== "deploy/netlify-build.mjs") return false;
  return true;
}

export function shouldIgnoreBuild(env, cwd = process.cwd()) {
  if (!isProductionMain(env)) return true;
  const previous = env.CACHED_COMMIT_REF;
  const current = env.COMMIT_REF;
  // First deploy, cleared cache, or shallow history: rebuild conservatively.
  if (!previous || !current) return false;
  const diff = spawnSync("git", ["diff", "--name-only", "-z", previous, current, "--"], {
    cwd,
    encoding: "utf8",
  });
  if (diff.error || diff.status !== 0) return false;
  return !diff.stdout.split("\0").filter(Boolean).some(affectsWebDeployment);
}

export function run(env, mode) {
  if (mode === "--ignore") {
    const skip = shouldIgnoreBuild(env);
    console.log(skip ? "Netlify: build skipped (not production main, or no web changes)." : "Netlify: production main requires a build.");
    // Netlify ignore semantics: 0 cancels, 1 continues.
    return skip ? 0 : 1;
  }
  if (mode !== "--build") return 1;
  // Netlify build hooks bypass `ignore`. This second guard prevents them from
  // publishing another branch even when the early ignore check is bypassed.
  if (!isProductionMain(env)) {
    console.error("Netlify: deployment refused; only production main is allowed.");
    return 1;
  }
  const result = spawnSync("npm", ["run", "build"], { stdio: "inherit" });
  return result.status ?? 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = run(process.env, process.argv[2]);
}