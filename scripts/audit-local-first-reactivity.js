#!/usr/bin/env node
/**
 * Audit script: local-first reactivity
 *
 * Scans frontend hooks/components that use `useSwipeableTab()` or
 * `useWriteCount()` and flags `useEffect` calls whose dependency array
 * is missing the expected reactivity tokens:
 *
 *   - Hooks using `useSwipeableTab()` should include both `refreshKey`
 *     and `writeCount` in data-loading effects.
 *   - Hooks using `useWriteCount()` directly should include `writeCount`
 *     in data-loading effects.
 *
 * This is a heuristic: it tries to avoid flagging UI-only effects by
 * only reporting useEffect calls whose body references repository-like
 * identifiers (imports from `repositories` or names ending in `Repository`).
 *
 * Run with: node scripts/audit-local-first-reactivity.js
 */

const fs = require('fs');
const path = require('path');
const ts = require('typescript');

const ROOTS = ['domains', 'lib', 'shared'];
const EXTENSIONS = /\.(ts|tsx)$/;

function walk(dir, files = []) {
  if (!fs.existsSync(dir)) return files;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(fullPath, files);
    } else if (entry.isFile() && EXTENSIONS.test(entry.name)) {
      files.push(fullPath);
    }
  }
  return files;
}

function findCallArgument(node, depth = 0) {
  if (depth > 10) return null;
  if (!node) return null;
  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
    return node;
  }
  for (const child of node.getChildren()) {
    const found = findCallArgument(child, depth + 1);
    if (found) return found;
  }
  return null;
}

function getIdentifierNames(arrayLiteral) {
  const names = [];
  if (!arrayLiteral || !ts.isArrayLiteralExpression(arrayLiteral)) return names;
  for (const element of arrayLiteral.elements) {
    if (ts.isIdentifier(element)) {
      names.push(element.text);
    }
  }
  return names;
}

function collectLocalIdentifiers(node, set) {
  if (!node) return;
  if (ts.isIdentifier(node)) {
    set.add(node.text);
    return;
  }
  node.forEachChild((child) => collectLocalIdentifiers(child, set));
}

function effectTouchesRepository(node, sourceFile) {
  const text = node.getText(sourceFile);
  // Quick heuristic: does the effect body reference something that looks
  // like a repository call or a `load()` helper?  This avoids flagging pure
  // UI effects.  We intentionally avoid broad /get[A-Z]/ patterns because
  // Date methods (e.g. getUTCMonth) would false-positive.
  return (
    /Repository\./.test(text) ||
    /repository\./.test(text) ||
    /\bload\(/.test(text)
  );
}

function auditFile(filePath) {
  const sourceText = fs.readFileSync(filePath, 'utf-8');
  const sourceFile = ts.createSourceFile(
    filePath,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );

  let usesSwipeableTab = false;
  let usesWriteCount = false;
  const swipeableNames = new Set();
  const writeCountNames = new Set();

  function visit(node) {
    if (ts.isImportDeclaration(node)) {
      const moduleName = node.moduleSpecifier.getText(sourceFile).replace(/['"]/g, '');
      if (moduleName.includes('SwipeableTabs') || moduleName.endsWith('useSwipeableTab')) {
        // We don't strictly need to check the import source; the hook name is enough.
      }
    }

    // Detect `const { refreshKey, writeCount } = useSwipeableTab()`
    if (ts.isVariableDeclaration(node) && node.initializer) {
      const initText = node.initializer.getText(sourceFile);
      if (initText.includes('useSwipeableTab')) {
        usesSwipeableTab = true;
        if (node.name && ts.isObjectBindingPattern(node.name)) {
          for (const element of node.name.elements) {
            if (ts.isIdentifier(element.name)) {
              swipeableNames.add(element.name.text);
            }
          }
        }
      }
      if (initText.includes('useWriteCount')) {
        usesWriteCount = true;
        if (ts.isIdentifier(node.name)) {
          writeCountNames.add(node.name.text);
        }
      }
    }

    node.forEachChild(visit);
  }
  visit(sourceFile);

  if (!usesSwipeableTab && !usesWriteCount) return [];

  const issues = [];

  function visitEffects(node) {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'useEffect' &&
      node.arguments.length === 2
    ) {
      const deps = node.arguments[1];
      if (!ts.isArrayLiteralExpression(deps)) return;

      const effectFn = node.arguments[0];
      const body = findCallArgument(effectFn);
      if (!body) return;

      // Skip effects that don't look data-related.
      if (!effectTouchesRepository(effectFn, sourceFile)) return;

      const depNames = getIdentifierNames(deps);

      if (usesSwipeableTab) {
        const hasRefreshKey = depNames.some((n) => n === 'refreshKey');
        const hasWriteCount = depNames.some((n) => n === 'writeCount');
        if (!hasRefreshKey || !hasWriteCount) {
          issues.push({
            line: sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1,
            message: `useSwipeableTab data effect is missing ${
              !hasRefreshKey && !hasWriteCount
                ? 'refreshKey and writeCount'
                : !hasRefreshKey
                  ? 'refreshKey'
                  : 'writeCount'
            } in dependency array`,
          });
        }
      } else if (usesWriteCount) {
        const hasWriteCount = depNames.some((n) => n === 'writeCount');
        if (!hasWriteCount) {
          issues.push({
            line: sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1,
            message: 'useWriteCount data effect is missing writeCount in dependency array',
          });
        }
      }
    }

    node.forEachChild(visitEffects);
  }
  visitEffects(sourceFile);

  return issues;
}

function main() {
  const files = [];
  for (const root of ROOTS) {
    if (fs.existsSync(root)) files.push(...walk(root));
  }

  let totalIssues = 0;
  const reportLines = [];

  for (const file of files.sort()) {
    try {
      const issues = auditFile(file);
      if (issues.length > 0) {
        totalIssues += issues.length;
        reportLines.push(`\n${file}`);
        for (const issue of issues) {
          reportLines.push(`  line ${issue.line}: ${issue.message}`);
        }
      }
    } catch (err) {
      reportLines.push(`\n${file}: ERROR parsing file - ${err.message}`);
    }
  }

  if (reportLines.length === 0) {
    console.log('No local-first reactivity issues detected.');
    process.exit(0);
  }

  console.log(`Found ${totalIssues} potential issue(s) in ${reportLines.filter((l) => l.startsWith('\n') || l.startsWith('domains/') || l.startsWith('lib/') || l.startsWith('shared/')).length} file(s):`);
  console.log(reportLines.join('\n'));
  process.exit(1);
}

main();
