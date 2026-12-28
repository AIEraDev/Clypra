#!/usr/bin/env node
/**
 * Lightweight API & CORS contract smoke check for Clypra's public catalog endpoints.
 * Zero secrets required; verifies JSON responses and CORS headers for desktop + web origins.
 */

const API_BASE = (
  process.env.VITE_API_BASE_URL ||
  "https://clypra-worker-api.abdulkabirmusa.com/api/v1"
).replace(/\/+$/, "");

const ORIGINS = [
  "http://tauri.localhost",
  "tauri://localhost",
  "https://clypra.abdulkabirmusa.com",
];

const ENDPOINTS = [
  { path: "/text-templates/caption", label: "Text Templates Catalog (caption)" },
  { path: "/text-animations", label: "Text Animations Catalog" },
  { path: "/app-updates?platform=android&version=0.1.0", label: "App Updates" },
];

let failures = 0;

function pass(msg) {
  console.log(`PASS  ${msg}`);
}

function fail(msg) {
  failures++;
  console.error(`FAIL  ${msg}`);
}

async function checkEndpoint({ path, label }) {
  const url = `${API_BASE}${path}`;
  try {
    const res = await fetch(url, {
      headers: { Origin: ORIGINS[0], Accept: "application/json" },
    });
    if (!res.ok) {
      fail(`${label} (${path}) returned HTTP ${res.status}`);
      return;
    }
    const contentType = res.headers.get("content-type") || "";
    if (!contentType.includes("application/json")) {
      fail(`${label} (${path}) returned non-JSON content-type: ${contentType}`);
      return;
    }
    const body = await res.json();
    if (body === null || typeof body !== "object") {
      fail(`${label} (${path}) returned invalid JSON payload`);
      return;
    }
    pass(`${label} (${path}) -> HTTP ${res.status} JSON ok`);
  } catch (err) {
    fail(`${label} (${path}) request error: ${err instanceof Error ? err.message : String(err)}`);
  }
}

async function checkCors(origin) {
  const url = `${API_BASE}/text-templates`;
  try {
    const res = await fetch(url, {
      method: "OPTIONS",
      headers: {
        Origin: origin,
        "Access-Control-Request-Method": "GET",
      },
    });
    const allowOrigin = res.headers.get("access-control-allow-origin");
    if (allowOrigin === origin || allowOrigin === "*") {
      pass(`CORS preflight for ${origin} -> ${allowOrigin}`);
    } else {
      fail(`CORS preflight for ${origin} missing/mismatch (got: ${allowOrigin ?? "none"}, status ${res.status})`);
    }
  } catch (err) {
    fail(`CORS preflight for ${origin} failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

console.log(`Checking Clypra API contract at ${API_BASE} ...\n`);
for (const ep of ENDPOINTS) {
  await checkEndpoint(ep);
}
console.log("");
for (const origin of ORIGINS) {
  await checkCors(origin);
}

console.log(`\nAPI Smoke Summary: ${failures === 0 ? "ALL PASSED" : `${failures} FAILED`}`);
if (failures > 0) process.exit(1);
