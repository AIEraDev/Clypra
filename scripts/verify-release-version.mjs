import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function verifyReleaseVersion({
  tagName,
  packageVersion,
  tauriVersion,
  cargoVersion,
}) {
  if (!tagName || !tagName.startsWith("v")) {
    return { skipped: true };
  }

  const releaseVersion = tagName.slice(1);
  const versions = {
    package: packageVersion,
    tauri: tauriVersion,
    cargo: cargoVersion,
  };
  const mismatches = Object.entries(versions)
    .filter(([, version]) => version !== releaseVersion)
    .map(([manifest, version]) => `${manifest}=${version}`);

  if (mismatches.length > 0) {
    throw new Error(
      `Release tag ${tagName} does not match application version ${releaseVersion}. ` +
      `Mismatched manifests: ${mismatches.join(", ")}.`,
    );
  }

  return { skipped: false, version: releaseVersion };
}

function readManifestVersions(rootDir) {
  const packageJson = JSON.parse(
    readFileSync(resolve(rootDir, "package.json"), "utf8"),
  );
  const tauriConfig = JSON.parse(
    readFileSync(resolve(rootDir, "src-tauri/tauri.conf.json"), "utf8"),
  );
  const cargoToml = readFileSync(resolve(rootDir, "src-tauri/Cargo.toml"), "utf8");
  const cargoVersion = cargoToml.match(/^version\s*=\s*"([^"]+)"/m)?.[1];

  return {
    packageVersion: packageJson.version,
    tauriVersion: tauriConfig.version,
    cargoVersion,
  };
}

const isDirectExecution =
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  const tagName = process.argv[2] ?? process.env.GITHUB_REF_NAME ?? "";

  try {
    const result = verifyReleaseVersion({
      tagName,
      ...readManifestVersions(resolve(fileURLToPath(import.meta.url), "../..")),
    });
    if (result.skipped) {
      console.log(`[ReleaseConfig] Version check skipped for ref ${tagName || "(none)"}.`);
    } else {
      console.log(`[ReleaseConfig] Release tag ${tagName} matches version ${result.version}.`);
    }
  } catch (error) {
    console.error(`[ReleaseConfig] ${error.message}`);
    process.exitCode = 1;
  }
}
