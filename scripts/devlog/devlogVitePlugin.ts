import path from "node:path";
import ts from "typescript";
import type { Plugin } from "vite";
import {
  DEVLOG_CATEGORIES,
  DEVLOG_LEVELS,
  type DevLogCategoryName,
  type DevLogLevelName,
} from "../../src/lib/devLogCategories";

interface SpliceEdit {
  start: number;
  end: number;
  text: string;
}

function applySplices(code: string, edits: SpliceEdit[]): string {
  if (edits.length === 0) return code;
  const sorted = [...edits].sort((a, b) => b.start - a.start);
  let out = code;
  for (const e of sorted) {
    out = out.slice(0, e.start) + e.text + out.slice(e.end);
  }
  return out;
}

function isDevLogImport(specifier: string): boolean {
  return (
    specifier === "@/lib/devLog" ||
    specifier.endsWith("/lib/devLog") ||
    specifier === "./devLog" ||
    specifier === "../lib/devLog"
  );
}

function checkNoSideEffects(node: ts.Node, sourceFile: ts.SourceFile, filePath: string): void {
  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
    node.operatorToken.kind <= ts.SyntaxKind.LastAssignment
  ) {
    const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
    throw new Error(`[devlog] Side-effectful assignment in dlog() argument at ${filePath}:${line + 1}`);
  }
  if (
    (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) &&
    (node.operator === ts.SyntaxKind.PlusPlusToken ||
      node.operator === ts.SyntaxKind.MinusMinusToken)
  ) {
    const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
    throw new Error(`[devlog] Side-effectful ++/-- in dlog() argument at ${filePath}:${line + 1}`);
  }
  if (ts.isDeleteExpression(node) || ts.isAwaitExpression(node) || ts.isYieldExpression(node)) {
    const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
    throw new Error(`[devlog] Side-effectful expression in dlog() argument at ${filePath}:${line + 1}`);
  }
  ts.forEachChild(node, (child) => checkNoSideEffects(child, sourceFile, filePath));
}

export function transformDevLogSource(
  code: string,
  id: string,
  rootDir: string,
): { code: string; map: null } | null {
  if (!code.includes("dlog") && !code.includes("dspan")) return null;
  if (!/\.(ts|tsx|js|jsx|mts|mjs)$/.test(id)) return null;
  if (id.includes("node_modules") || id.endsWith("/src/lib/devLog.ts")) return null;

  const isTsx = /\.(tsx|jsx)$/.test(id);
  const sourceFile = ts.createSourceFile(
    id,
    code,
    ts.ScriptTarget.Latest,
    true,
    isTsx ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );

  const dlogBindings = new Set<string>();
  const dspanBindings = new Set<string>();
  for (const stmt of sourceFile.statements) {
    if (!ts.isImportDeclaration(stmt)) continue;
    if (!ts.isStringLiteral(stmt.moduleSpecifier)) continue;
    if (!isDevLogImport(stmt.moduleSpecifier.text)) continue;
    const clause = stmt.importClause;
    if (!clause) continue;
    if (clause.name) dlogBindings.add(clause.name.text);
    if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
      for (const el of clause.namedBindings.elements) {
        const imported = el.propertyName ? el.propertyName.text : el.name.text;
        if (imported === "dlog" || imported === "default") {
          dlogBindings.add(el.name.text);
        } else if (imported === "dspan") {
          dspanBindings.add(el.name.text);
        }
      }
    }
  }

  if (dlogBindings.size === 0 && dspanBindings.size === 0) return null;

  const edits: SpliceEdit[] = [];
  const relFile = path.relative(rootDir, id).replace(/\\/g, "/");

  function collectBindingNames(name: ts.BindingName, out: Set<string>) {
    if (ts.isIdentifier(name)) {
      out.add(name.text);
    } else if (ts.isObjectBindingPattern(name) || ts.isArrayBindingPattern(name)) {
      for (const el of name.elements) {
        if (ts.isBindingElement(el)) collectBindingNames(el.name, out);
      }
    }
  }

  function visit(node: ts.Node, shadowed: Set<string>) {
    let nextShadowed = shadowed;

    if (ts.isBlock(node) || ts.isFunctionLike(node)) {
      const locals = new Set<string>(shadowed);
      if (ts.isFunctionLike(node)) {
        for (const p of node.parameters) collectBindingNames(p.name, locals);
      }
      if (ts.isBlock(node)) {
        for (const st of node.statements) {
          if (ts.isVariableStatement(st)) {
            for (const d of st.declarationList.declarations) {
              collectBindingNames(d.name, locals);
            }
          } else if (ts.isFunctionDeclaration(st) && st.name) {
            locals.add(st.name.text);
          }
        }
      }
      nextShadowed = locals;
    }

    if (ts.isCallExpression(node)) {
      let bindingName: string | null = null;
      let levelName: DevLogLevelName = "info";

      if (ts.isIdentifier(node.expression)) {
        bindingName = node.expression.text;
      } else if (
        ts.isPropertyAccessExpression(node.expression) &&
        ts.isIdentifier(node.expression.expression)
      ) {
        const prop = node.expression.name.text;
        if (prop in DEVLOG_LEVELS && prop !== "off") {
          bindingName = node.expression.expression.text;
          levelName = prop as DevLogLevelName;
        }
      }

      if (
        bindingName &&
        !nextShadowed.has(bindingName) &&
        (dlogBindings.has(bindingName) || (dspanBindings.has(bindingName) && levelName === "info"))
      ) {
        const isSpan = dspanBindings.has(bindingName);
        const args = node.arguments;
        if (args.length < 2) {
          const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
          throw new Error(`[devlog] ${bindingName}() requires at least (category, message) at ${relFile}:${line + 1}`);
        }
        const catArg = args[0];
        if (!ts.isStringLiteral(catArg) && !ts.isNoSubstitutionTemplateLiteral(catArg)) {
          const { line } = sourceFile.getLineAndCharacterOfPosition(catArg.getStart(sourceFile));
          throw new Error(`[devlog] ${bindingName}() category must be a string literal at ${relFile}:${line + 1}`);
        }
        const catName = catArg.text as DevLogCategoryName;
        if (!(catName in DEVLOG_CATEGORIES)) {
          const { line } = sourceFile.getLineAndCharacterOfPosition(catArg.getStart(sourceFile));
          throw new Error(`[devlog] Unknown devlog category "${catName}" at ${relFile}:${line + 1}`);
        }

        for (let i = 1; i < args.length; i++) {
          checkNoSideEffects(args[i], sourceFile, relFile);
        }

        const catId = DEVLOG_CATEGORIES[catName];
        const lvlId = DEVLOG_LEVELS[levelName];
        const msgText = args[1].getText(sourceFile);
        const fieldsText = args.length >= 3 ? args[2].getText(sourceFile) : "undefined";
        const flowText = args.length >= 4 ? args[3].getText(sourceFile) : "0";
        const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));

        const replacement = isSpan
          ? `((__DEVLOG__ && globalThis.__devlogEnabled?.(${catId}, ${lvlId})) ? ${bindingName}.__start(${catId}, ${lvlId}, ${msgText}, ${fieldsText}, ${flowText}, ${JSON.stringify(relFile)}, ${line + 1}) : ${bindingName}.__noop)`
          : `((__DEVLOG__ && globalThis.__devlogEnabled?.(${catId}, ${lvlId})) && ${bindingName}.__write(${catId}, ${lvlId}, ${msgText}, ${fieldsText}, ${flowText}, ${JSON.stringify(relFile)}, ${line + 1}))`;
        edits.push({
          start: node.getStart(sourceFile),
          end: node.getEnd(),
          text: replacement,
        });
        return;
      }
    }

    ts.forEachChild(node, (child) => visit(child, nextShadowed));
  }

  visit(sourceFile, new Set<string>());
  if (edits.length === 0) return null;

  return {
    code: applySplices(code, edits),
    map: null,
  };
}

export function devlogVitePlugin(rootDir: string): Plugin {
  return {
    name: "clypra-devlog-transform",
    enforce: "pre",
    transform(code, id) {
      return transformDevLogSource(code, id, rootDir);
    },
  };
}
