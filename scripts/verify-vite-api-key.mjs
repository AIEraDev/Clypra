import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function verifyViteApiKey(env = process.env) {
  const apiKey = typeof env.VITE_CLYPRA_API_KEY === "string"
    ? env.VITE_CLYPRA_API_KEY.trim()
    : "";

  if (!apiKey) {
    throw new Error(
      "VITE_CLYPRA_API_KEY is required for release builds but was not provided.",
    );
  }

  return true;
}

const isDirectExecution =
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  try {
    verifyViteApiKey();
    console.log("[ReleaseConfig] VITE_CLYPRA_API_KEY is configured.");
  } catch (error) {
    console.error(`[ReleaseConfig] ${error.message}`);
    process.exitCode = 1;
  }
}
