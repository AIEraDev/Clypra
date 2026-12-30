#!/usr/bin/env node
/**
 * App Store Connect REST API helper (zero external dependencies, Node 22+).
 *
 * Waits for an uploaded iOS build to finish processing (`VALID`), finds or
 * creates the matching `appStoreVersion`, attaches the build, optionally sets
 * `whatsNew` release notes, and optionally submits the version for App Review.
 *
 * Required env vars:
 *   APP_STORE_CONNECT_API_KEY_ID
 *   APP_STORE_CONNECT_ISSUER_ID
 *   APP_STORE_CONNECT_API_KEY_P8  (PEM contents of AuthKey_<ID>.p8)
 *
 * Usage:
 *   node mobile/scripts/asc-submit.mjs \
 *     --bundle-id com.clypra.mobile \
 *     --version 0.1.0 \
 *     --build-number 7 \
 *     --notes "Bug fixes and improvements." \
 *     [--submit] [--dry-run] [--timeout-sec 900]
 */
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ASC_BASE = "https://api.appstoreconnect.apple.com";

export function base64UrlEncode(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input, "utf8");
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function buildJwt({ keyId, issuerId, privateKeyPem, nowSec = Math.floor(Date.now() / 1000) }) {
  if (!keyId || !issuerId || !privateKeyPem) {
    throw new Error("Missing App Store Connect JWT credentials (keyId, issuerId, privateKeyPem).");
  }
  const header = base64UrlEncode(JSON.stringify({ alg: "ES256", kid: keyId, typ: "JWT" }));
  const payload = base64UrlEncode(
    JSON.stringify({
      iss: issuerId,
      iat: nowSec,
      exp: nowSec + 19 * 60, // Apple max is 20 minutes
      aud: "appstoreconnect-v1",
    }),
  );
  const signingInput = `${header}.${payload}`;
  const key = crypto.createPrivateKey(privateKeyPem);
  const sig = crypto.sign("sha256", Buffer.from(signingInput, "utf8"), {
    key,
    dsaEncoding: "ieee-p1363",
  });
  return `${signingInput}.${base64UrlEncode(sig)}`;
}

export function parseArgs(argv) {
  const out = {
    bundleId: "com.clypra.mobile",
    version: "",
    buildNumber: "",
    notes: "",
    locale: "en-US",
    submit: false,
    dryRun: false,
    timeoutSec: 900,
    pollSec: 20,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--submit") out.submit = true;
    else if (arg === "--dry-run") out.dryRun = true;
    else if (arg === "--bundle-id") out.bundleId = argv[++i] ?? "";
    else if (arg === "--version") out.version = (argv[++i] ?? "").replace(/^v/i, "");
    else if (arg === "--build-number") out.buildNumber = String(argv[++i] ?? "");
    else if (arg === "--notes") out.notes = argv[++i] ?? "";
    else if (arg === "--locale") out.locale = argv[++i] ?? "en-US";
    else if (arg === "--timeout-sec") out.timeoutSec = Number(argv[++i] ?? 900);
    else if (arg === "--poll-sec") out.pollSec = Number(argv[++i] ?? 20);
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!out.bundleId) throw new Error("--bundle-id is required");
  if (!/^\d+\.\d+\.\d+(-[a-zA-Z0-9.-]+)?$/.test(out.version)) {
    throw new Error(`Invalid --version: "${out.version}"`);
  }
  if (!/^\d+$/.test(out.buildNumber) || Number(out.buildNumber) < 1) {
    throw new Error(`Invalid --build-number: "${out.buildNumber}"`);
  }
  return out;
}

function makeClient({ keyId, issuerId, privateKeyPem }) {
  let token = "";
  let tokenCreatedAt = 0;

  async function request(method, apiPath, body) {
    const nowSec = Math.floor(Date.now() / 1000);
    if (!token || nowSec - tokenCreatedAt > 15 * 60) {
      token = buildJwt({ keyId, issuerId, privateKeyPem, nowSec });
      tokenCreatedAt = nowSec;
    }
    const url = apiPath.startsWith("http") ? apiPath : `${ASC_BASE}${apiPath}`;
    const res = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    const json = text ? JSON.parse(text) : null;
    if (!res.ok) {
      const detail = json?.errors?.map((e) => `${e.code ?? ""}: ${e.detail ?? e.title ?? ""}`).join("; ") || text;
      throw new Error(`ASC API ${method} ${apiPath} failed (${res.status}): ${detail}`);
    }
    return json;
  }

  return { request };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const keyId = process.env.APP_STORE_CONNECT_API_KEY_ID?.trim();
  const issuerId = process.env.APP_STORE_CONNECT_ISSUER_ID?.trim();
  const privateKeyPem = process.env.APP_STORE_CONNECT_API_KEY_P8?.trim();

  if (args.dryRun) {
    console.log("Dry-run OK:", JSON.stringify({ ...args, hasCredentials: Boolean(keyId && issuerId && privateKeyPem) }));
    return;
  }

  if (!keyId || !issuerId || !privateKeyPem) {
    throw new Error("APP_STORE_CONNECT_API_KEY_ID, APP_STORE_CONNECT_ISSUER_ID, and APP_STORE_CONNECT_API_KEY_P8 are required.");
  }

  const client = makeClient({ keyId, issuerId, privateKeyPem });

  // 1. Find App ID by bundleId
  const appsRes = await client.request("GET", `/v1/apps?filter[bundleId]=${encodeURIComponent(args.bundleId)}&limit=1`);
  const app = appsRes?.data?.[0];
  if (!app?.id) {
    throw new Error(`No App Store Connect app found for bundleId "${args.bundleId}".`);
  }
  console.log(`Found app ${args.bundleId} (id=${app.id})`);

  // 2. Poll until the uploaded build finishes processing as VALID
  const deadline = Date.now() + args.timeoutSec * 1000;
  let build = null;
  while (Date.now() < deadline) {
    const buildsRes = await client.request(
      "GET",
      `/v1/builds?filter[app]=${app.id}&filter[version]=${encodeURIComponent(args.buildNumber)}&sort=-uploadedDate&limit=5`,
    );
    const candidate = buildsRes?.data?.find((b) => b.attributes?.version === args.buildNumber);
    const state = candidate?.attributes?.processingState;
    if (state === "VALID") {
      build = candidate;
      break;
    }
    if (state === "FAILED" || state === "INVALID") {
      throw new Error(`Build ${args.version} (${args.buildNumber}) processing failed with state: ${state}`);
    }
    console.log(`Waiting for build ${args.buildNumber} processing (state=${state ?? "NOT_VISIBLE_YET"})...`);
    await sleep(args.pollSec * 1000);
  }
  if (!build) {
    throw new Error(`Timed out after ${args.timeoutSec}s waiting for build ${args.buildNumber} to become VALID.`);
  }
  console.log(`Build ${args.buildNumber} is VALID (id=${build.id})`);

  // 3. Find or create editable IOS appStoreVersion
  const versionsRes = await client.request(
    "GET",
    `/v1/apps/${app.id}/appStoreVersions?filter[platform]=IOS&filter[versionString]=${encodeURIComponent(args.version)}&limit=5`,
  );
  let version = versionsRes?.data?.[0];
  if (!version) {
    const created = await client.request("POST", "/v1/appStoreVersions", {
      data: {
        type: "appStoreVersions",
        attributes: {
          platform: "IOS",
          versionString: args.version,
          releaseType: "AFTER_APPROVAL",
        },
        relationships: {
          app: { data: { type: "apps", id: app.id } },
        },
      },
    });
    version = created.data;
    console.log(`Created App Store version ${args.version} (id=${version.id})`);
  } else {
    console.log(`Found existing App Store version ${args.version} (id=${version.id}, state=${version.attributes?.appStoreState})`);
  }

  // 4. Attach build to version
  await client.request("PATCH", `/v1/appStoreVersions/${version.id}/relationships/build`, {
    data: { type: "builds", id: build.id },
  });
  console.log(`Attached build ${args.buildNumber} to version ${args.version}.`);

  // 5. Update What's New localization notes (only if provided and version supports it)
  if (args.notes.trim()) {
    const locsRes = await client.request(
      "GET",
      `/v1/appStoreVersions/${version.id}/appStoreVersionLocalizations?filter[locale]=${encodeURIComponent(args.locale)}&limit=1`,
    );
    const loc = locsRes?.data?.[0];
    if (loc?.id) {
      await client.request("PATCH", `/v1/appStoreVersionLocalizations/${loc.id}`, {
        data: {
          type: "appStoreVersionLocalizations",
          id: loc.id,
          attributes: { whatsNew: args.notes.trim() },
        },
      });
      console.log(`Updated ${args.locale} whatsNew notes.`);
    } else {
      console.log(`No existing ${args.locale} localization found; skipping whatsNew update.`);
    }
  }

  if (!args.submit) {
    console.log(`Version ${args.version} (${args.buildNumber}) is attached and ready in App Store Connect (submit skipped).`);
    return;
  }

  // 6. Create Review Submission, attach version item, and submit for review
  const subRes = await client.request("POST", "/v1/reviewSubmissions", {
    data: {
      type: "reviewSubmissions",
      attributes: { platform: "IOS" },
      relationships: {
        app: { data: { type: "apps", id: app.id } },
      },
    },
  });
  const submissionId = subRes.data.id;

  await client.request("POST", "/v1/reviewSubmissionItems", {
    data: {
      type: "reviewSubmissionItems",
      relationships: {
        reviewSubmission: { data: { type: "reviewSubmissions", id: submissionId } },
        appStoreVersion: { data: { type: "appStoreVersions", id: version.id } },
      },
    },
  });

  await client.request("PATCH", `/v1/reviewSubmissions/${submissionId}`, {
    data: {
      type: "reviewSubmissions",
      id: submissionId,
      attributes: { submitted: true },
    },
  });
  console.log(`Submitted iOS ${args.version} (${args.buildNumber}) for App Review (submissionId=${submissionId}).`);
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  main().catch((err) => {
    console.error(err?.message || err);
    process.exit(1);
  });
}
