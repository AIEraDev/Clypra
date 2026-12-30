import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";
import { buildJwt, parseArgs } from "./asc-submit.mjs";

test("parseArgs validates required version/build and parses flags", () => {
  const parsed = parseArgs([
    "--bundle-id", "com.clypra.mobile",
    "--version", "v0.2.0",
    "--build-number", "12",
    "--notes", "Release notes",
    "--submit",
  ]);
  assert.equal(parsed.bundleId, "com.clypra.mobile");
  assert.equal(parsed.version, "0.2.0");
  assert.equal(parsed.buildNumber, "12");
  assert.equal(parsed.notes, "Release notes");
  assert.equal(parsed.submit, true);
  assert.equal(parsed.locale, "en-US");

  assert.throws(() => parseArgs(["--version", "bad", "--build-number", "1"]));
  assert.throws(() => parseArgs(["--version", "0.1.0", "--build-number", "0"]));
});

test("buildJwt produces a valid verifiable ES256 App Store Connect JWT", () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
  });
  const privatePem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const jwt = buildJwt({
    keyId: "ABCDE12345",
    issuerId: "11111111-2222-3333-4444-555555555555",
    privateKeyPem: privatePem,
    nowSec: 1700000000,
  });

  const parts = jwt.split(".");
  assert.equal(parts.length, 3);

  const header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
  const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  assert.equal(header.alg, "ES256");
  assert.equal(header.kid, "ABCDE12345");
  assert.equal(payload.iss, "11111111-2222-3333-4444-555555555555");
  assert.equal(payload.aud, "appstoreconnect-v1");
  assert.equal(payload.exp - payload.iat, 19 * 60);

  const ok = crypto.verify(
    "sha256",
    Buffer.from(`${parts[0]}.${parts[1]}`, "utf8"),
    { key: publicKey, dsaEncoding: "ieee-p1363" },
    Buffer.from(parts[2], "base64url"),
  );
  assert.equal(ok, true);
});
