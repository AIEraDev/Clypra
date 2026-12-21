#!/usr/bin/env node
/**
 * API-only Cloudflare R2 devlog session downloader, SHA-256 verifier, unpacker,
 * and report runner (zero external dependencies; never prints credentials).
 *
 * Usage:
 *   node scripts/devlog-r2-fetch.mjs [--list] [--session <session-id>] [--out <dir>] [--json]
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

function loadDotEnvIfNeeded() {
  for (const name of [".env", ".env.local"]) {
    const p = path.join(repoRoot, name);
    if (!fs.existsSync(p)) continue;
    const raw = fs.readFileSync(p, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue;
      const idx = trimmed.indexOf("=");
      const key = trimmed.slice(0, idx).trim();
      let val = trimmed.slice(idx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (!process.env[key]) {
        process.env[key] = val;
      }
    }
  }
}

function sha256Hex(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function hmac(key, data) {
  return crypto.createHmac("sha256", key).update(data).digest();
}

function awsEncode(str) {
  return encodeURIComponent(str).replace(/[!'()*]/g, (c) =>
    `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function signR2Request({
  method,
  host,
  canonicalUri,
  queryParams = {},
  accessKey,
  secretKey,
  payload = Buffer.alloc(0),
}) {
  const now = new Date();
  const amzDate = now
    .toISOString()
    .replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const region = "auto";
  const service = "s3";

  const canonicalQuery = Object.keys(queryParams)
    .sort()
    .map((k) => `${awsEncode(k)}=${awsEncode(queryParams[k])}`)
    .join("&");

  const payloadHash = sha256Hex(payload);
  const canonicalHeaders =
    `host:${host}\n` +
    `x-amz-content-sha256:${payloadHash}\n` +
    `x-amz-date:${amzDate}\n`;
  const signedHeaders = "host;x-amz-content-sha256;x-amz-date";

  const canonicalRequest = [
    method,
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");

  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(Buffer.from(canonicalRequest, "utf8")),
  ].join("\n");

  const kDate = hmac(`AWS4${secretKey}`, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, service);
  const kSigning = hmac(kService, "aws4_request");
  const signature = crypto
    .createHmac("sha256", kSigning)
    .update(stringToSign)
    .digest("hex");

  const authorization = `AWS4-HMAC-SHA256 Credential=${accessKey}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  const url = `https://${host}${canonicalUri}${canonicalQuery ? `?${canonicalQuery}` : ""}`;

  return {
    url,
    headers: {
      Host: host,
      "x-amz-content-sha256": payloadHash,
      "x-amz-date": amzDate,
      Authorization: authorization,
    },
  };
}

async function r2Get({ host, canonicalUri, queryParams, accessKey, secretKey }) {
  const { url, headers } = signR2Request({
    method: "GET",
    host,
    canonicalUri,
    queryParams,
    accessKey,
    secretKey,
  });
  const res = await fetch(url, { method: "GET", headers });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`R2 GET ${canonicalUri} failed (${res.status}): ${body.slice(0, 200)}`);
  }
  return Buffer.from(await res.arrayBuffer());
}

async function listSessions({ host, bucket, accessKey, secretKey }) {
  const sessions = [];
  let continuationToken = null;
  do {
    const queryParams = {
      "list-type": "2",
      prefix: "sessions/",
      delimiter: "/",
    };
    if (continuationToken) {
      queryParams["continuation-token"] = continuationToken;
    }
    const xml = (
      await r2Get({
        host,
        canonicalUri: `/${bucket}`,
        queryParams,
        accessKey,
        secretKey,
      })
    ).toString("utf8");

    const prefixMatches = xml.matchAll(/<Prefix>sessions\/([^<]+)\/<\/Prefix>/g);
    for (const m of prefixMatches) {
      if (m[1]) sessions.push(m[1]);
    }
    const truncMatch = xml.match(/<IsTruncated>true<\/IsTruncated>/);
    const tokenMatch = xml.match(/<NextContinuationToken>([^<]+)<\/NextContinuationToken>/);
    continuationToken = truncMatch && tokenMatch ? tokenMatch[1] : null;
  } while (continuationToken);

  // Sort newest-first by embedded timestamp in session-<epochMs> or lexicographically
  sessions.sort((a, b) => b.localeCompare(a));
  return sessions;
}

function defaultRemoteBaseDir() {
  if (process.platform === "darwin") {
    return path.join(
      os.homedir(),
      "Library",
      "Application Support",
      "com.deenminder.clypra",
      "dev_logs",
      "remote",
    );
  }
  return path.join(os.tmpdir(), "clypra-devlogs-remote");
}

function parseArgs(argv) {
  const opts = { list: false, session: null, out: null, json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--list") opts.list = true;
    else if (a === "--json") opts.json = true;
    else if (a === "--session") opts.session = argv[++i];
    else if (a === "--out") opts.out = argv[++i];
  }
  return opts;
}

async function main() {
  loadDotEnvIfNeeded();
  const opts = parseArgs(process.argv.slice(2));

  const accessKey = (process.env.CLOUDFLARE_R2_ACCESS_KEY_ID || "").trim();
  const secretKey = (process.env.CLOUDFLARE_R2_SECRET_ACCESS_KEY || "").trim();
  const accountId = (process.env.CLOUDFLARE_ACCOUNT_ID || "").trim();
  const bucket = (process.env.CLOUDFLARE_R2_BUCKET || "clypra-dev-logs").trim();

  if (!accessKey || !secretKey || !accountId) {
    console.error(
      "Missing Cloudflare R2 environment variables (require CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_R2_ACCESS_KEY_ID, CLOUDFLARE_R2_SECRET_ACCESS_KEY).",
    );
    process.exit(1);
  }
  if (!/^[0-9a-fA-F]{32}$/.test(accountId)) {
    console.error("Invalid CLOUDFLARE_ACCOUNT_ID format.");
    process.exit(1);
  }

  const host = `${accountId}.r2.cloudflarestorage.com`;
  const sessions = await listSessions({ host, bucket, accessKey, secretKey });

  if (opts.list) {
    for (const s of sessions.slice(0, 20)) {
      console.log(s);
    }
    return;
  }

  const sessionId = opts.session || sessions[0];
  if (!sessionId) {
    console.error("No remote sessions found in R2 bucket.");
    process.exit(1);
  }

  const metaUri = `/${bucket}/sessions/${sessionId}/meta.json`;
  const zipUri = `/${bucket}/sessions/${sessionId}/events.zip`;

  const [metaBuf, zipBuf] = await Promise.all([
    r2Get({ host, canonicalUri: metaUri, accessKey, secretKey }),
    r2Get({ host, canonicalUri: zipUri, accessKey, secretKey }),
  ]);

  const meta = JSON.parse(metaBuf.toString("utf8"));
  const actualSha256 = sha256Hex(zipBuf);
  const actualSize = zipBuf.length;

  if (meta.archiveSha256 && meta.archiveSha256.toLowerCase() !== actualSha256.toLowerCase()) {
    throw new Error(
      `SHA-256 mismatch for ${sessionId}: expected ${meta.archiveSha256}, got ${actualSha256}`,
    );
  }
  if (typeof meta.archiveSize === "number" && meta.archiveSize !== actualSize) {
    throw new Error(
      `Size mismatch for ${sessionId}: expected ${meta.archiveSize}, got ${actualSize}`,
    );
  }

  const outDir = opts.out
    ? path.resolve(opts.out)
    : path.join(defaultRemoteBaseDir(), sessionId);
  fs.mkdirSync(outDir, { recursive: true });

  const metaPath = path.join(outDir, "meta.json");
  const zipPath = path.join(outDir, "events.zip");
  fs.writeFileSync(metaPath, metaBuf);
  fs.writeFileSync(zipPath, zipBuf);

  execFileSync("unzip", ["-o", "-q", zipPath, "-d", outDir]);

  const eventsPath = path.join(outDir, "events.jsonl");
  if (!fs.existsSync(eventsPath)) {
    throw new Error(`Unpacked archive did not contain events.jsonl in ${outDir}`);
  }

  const reportOut = execFileSync(
    process.execPath,
    [path.join(repoRoot, "scripts", "devlog-report.mjs"), eventsPath],
    { encoding: "utf8" },
  );

  const firstLine = fs.readFileSync(eventsPath, "utf8").split(/\r?\n/, 2)[0];
  const header = firstLine ? JSON.parse(firstLine) : {};

  const summary = {
    sessionId,
    outDir,
    eventsPath,
    verifiedSha256: actualSha256,
    verifiedSizeBytes: actualSize,
    meta,
    headerComparison: {
      os: header.os ?? null,
      arch: header.arch ?? null,
      headerCommit: header.gitSha ?? header.commit ?? null,
      metaSha: meta.sha ?? null,
      headerDirty: header.dirty ?? null,
      metaDirty: meta.dirty ?? null,
      commitMatches:
        !meta.sha ||
        !header.commit ||
        String(header.commit).startsWith(String(meta.sha)) ||
        String(meta.sha).startsWith(String(header.commit)),
    },
  };

  if (opts.json) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    console.log(`✅ Downloaded & verified ${sessionId} (${actualSize} bytes, sha256=${actualSha256.slice(0, 16)}...)`);
    console.log(`   Unpacked: ${eventsPath}`);
    console.log(`   OS/Arch:  ${summary.headerComparison.os}/${summary.headerComparison.arch}`);
    console.log(`   Commit:   header=${summary.headerComparison.headerCommit} meta=${summary.headerComparison.metaSha} (match=${summary.headerComparison.commitMatches})`);
    console.log(`   Scenario: ${meta.scenario ?? "unknown"} | Date: ${meta.date ?? "unknown"}`);
    console.log("\n--- devlog-report.mjs ---");
    console.log(reportOut.trim());
  }
}

main().catch((err) => {
  console.error(`❌ ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
