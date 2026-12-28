#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { pathToFileURL } from "node:url";

function assertHttps(url, label) {
  if (!url) return undefined;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`Invalid ${label}: ${url}`);
  }
  if (parsed.protocol !== "https:") {
    throw new Error(`${label} must use https:// (got ${parsed.protocol})`);
  }
  return url;
}

export function sha256File(filePath) {
  const hash = crypto.createHash("sha256");
  hash.update(fs.readFileSync(filePath));
  return hash.digest("hex");
}

export function buildMobileManifest({
  version,
  notes = "",
  androidUrl,
  androidApkPath,
  androidSha256,
  androidStoreUrl,
  iosStoreUrl,
  publishedAt = new Date().toISOString(),
}) {
  const cleanVer = String(version || "").trim().replace(/^v/i, "");
  if (!/^\d+\.\d+\.\d+(-[a-zA-Z0-9.-]+)?$/.test(cleanVer)) {
    throw new Error(`Invalid semantic version: "${version}"`);
  }

  const platforms = {};

  const safeAndroidUrl = assertHttps(androidUrl, "androidUrl");
  const safeAndroidStoreUrl = assertHttps(androidStoreUrl, "androidStoreUrl");
  if (safeAndroidUrl || safeAndroidStoreUrl) {
    const sha = androidSha256
      ? String(androidSha256).trim().toLowerCase()
      : androidApkPath
        ? sha256File(androidApkPath)
        : undefined;
    if (sha && !/^[a-f0-9]{64}$/.test(sha)) {
      throw new Error(`Invalid SHA-256 digest: "${sha}"`);
    }
    platforms.android = {
      version: cleanVer,
      ...(safeAndroidUrl ? { apkUrl: safeAndroidUrl } : {}),
      ...(sha ? { sha256: sha } : {}),
      ...(safeAndroidStoreUrl ? { storeUrl: safeAndroidStoreUrl } : {}),
    };
  }

  const safeIosStoreUrl = assertHttps(iosStoreUrl, "iosStoreUrl");
  if (safeIosStoreUrl) {
    platforms.ios = {
      version: cleanVer,
      storeUrl: safeIosStoreUrl,
    };
  }

  if (Object.keys(platforms).length === 0) {
    throw new Error("At least one platform (android or ios) URL is required");
  }

  return {
    version: cleanVer,
    notes: String(notes || "").trim(),
    publishedAt,
    platforms,
  };
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (!flag.startsWith("--")) continue;
    const key = flag.slice(2);
    out[key] = argv[++i];
  }
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = parseArgs(process.argv.slice(2));
  const versionFile = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../VERSION");
  const fallbackVersion = fs.existsSync(versionFile)
    ? fs.readFileSync(versionFile, "utf8").trim()
    : "";
  const manifest = buildMobileManifest({
    version: args.version || fallbackVersion,
    notes: args.notes || "",
    androidUrl: args["android-url"],
    androidApkPath: args["android-apk"],
    androidSha256: args["android-sha256"],
    androidStoreUrl: args["android-store-url"],
    iosStoreUrl: args["ios-store-url"],
  });
  const target = path.resolve(args.out || "mobile-latest.json");
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, JSON.stringify(manifest, null, 2) + "\n", "utf8");
  console.log(`Wrote ${target}`);
}
