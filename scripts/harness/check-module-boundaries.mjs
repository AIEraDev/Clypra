import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import ts from "typescript";

const root = process.cwd();
const baselinePath = path.join(root, "scripts/harness/module-boundary-baseline.json");
const baseline = JSON.parse(await readFile(baselinePath, "utf8"));
const counts = new Map();

async function visitDirectory(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    const absolutePath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "__tests__" && entry.name !== "node_modules") {
        await visitDirectory(absolutePath);
      }
      continue;
    }
    if (!/\.(?:ts|tsx)$/.test(entry.name) || /\.(?:test|spec)\.(?:ts|tsx)$/.test(entry.name)) {
      continue;
    }

    const sourcePath = path.relative(root, absolutePath).split(path.sep).join("/");
    if (!sourcePath.startsWith("src/core/") && !sourcePath.startsWith("src/lib/")) continue;
    const source = ts.createSourceFile(
      sourcePath,
      await readFile(absolutePath, "utf8"),
      ts.ScriptTarget.Latest,
      true,
      entry.name.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );

    const recordSpecifier = (specifier) => {
      if (!specifier?.startsWith("@/components/")) return;
      const key = `${sourcePath} -> ${specifier}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    };
    const visit = (node) => {
      if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
          node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        recordSpecifier(node.moduleSpecifier.text);
      }
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword &&
          node.arguments.length === 1 && ts.isStringLiteral(node.arguments[0])) {
        recordSpecifier(node.arguments[0].text);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
}

await visitDirectory(path.join(root, "src/core"));
await visitDirectory(path.join(root, "src/lib"));

const baselineEdges = baseline.edges ?? {};
const violations = [...counts.entries()]
  .filter(([edge, count]) => count > (baselineEdges[edge] ?? 0))
  .map(([edge, count]) => `${edge} (${count}; baseline ${baselineEdges[edge] ?? 0})`);
const remainingDebt = [...counts.values()].reduce((sum, count) => sum + count, 0);

if (violations.length > 0) {
  console.error("❌ New core/lib dependencies on editor presentation modules:");
  for (const violation of violations) console.error(`  - ${violation}`);
  process.exit(1);
}

console.log(`✅ Core/lib presentation-import boundary holds (${remainingDebt} existing import edges tracked).`);
