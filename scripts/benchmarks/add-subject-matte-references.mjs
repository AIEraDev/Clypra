import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const [manifestPathArg, outputPathArg, ...referenceArgs] = process.argv.slice(2);
if (!manifestPathArg || !outputPathArg || referenceArgs.length === 0) {
  throw new Error("Usage: node scripts/benchmarks/add-subject-matte-references.mjs <manifest.json> <output.json> <clip-id=reference-directory> [...]");
}

const sha256 = (filePath) => crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
const manifest = JSON.parse(fs.readFileSync(path.resolve(manifestPathArg), "utf8"));
const references = new Map(referenceArgs.map((value) => {
  const separator = value.indexOf("=");
  if (separator <= 0) throw new Error(`Invalid reference mapping: ${value}`);
  const clipId = value.slice(0, separator);
  const mapping = value.slice(separator + 1);
  const timestampSeparator = mapping.lastIndexOf("@");
  const directory = timestampSeparator > 0 ? mapping.slice(0, timestampSeparator) : mapping;
  const timestamps = timestampSeparator > 0
    ? mapping.slice(timestampSeparator + 1).split(",").map((seconds) => Number(seconds))
    : [1, 5, 9];
  if (timestamps.length < 3 || timestamps.some((seconds) => !Number.isFinite(seconds) || seconds <= 0)) {
    throw new Error(`Reference mapping must contain at least three positive timestamps in seconds: ${value}`);
  }
  return [clipId, { directory: path.resolve(directory), timestamps }];
}));

for (const [clipId, mapping] of references) {
  const clip = manifest.clips.find((item) => item.id === clipId);
  if (!clip) throw new Error(`Clip not found in manifest: ${clipId}`);
  clip.referenceTier = "keyed";
  clip.source.owner = "user-confirmed";
  clip.source.license = "user-confirmed licensed access";
  clip.frames = mapping.timestamps.map((seconds) => {
    const timestampUs = Math.round(seconds * 1_000_000);
    const imagePath = path.join(mapping.directory, `${seconds}s.png`);
    return {
      timestampUs,
      reference: {
        path: imagePath,
        sha256: sha256(imagePath),
        width: 512,
        height: 288,
        format: "png-alpha-8bit",
        owner: "user-confirmed",
        license: "user-confirmed licensed access",
      },
    };
  });
}

fs.mkdirSync(path.dirname(path.resolve(outputPathArg)), { recursive: true });
fs.writeFileSync(path.resolve(outputPathArg), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(path.resolve(outputPathArg));
