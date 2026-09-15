/**
 * UI data-boundary gate (proposal
 * `docs/architecture/UI_DATA_BOUNDARY_AND_RESPONSIVE_PROPOSAL.md` §4,
 * option B1c).
 *
 * Two checks, both path-scoped so the sanctioned paths stay legal:
 *
 * 1. No `lib/repositories` VALUE imports from UI layers (`app/`, any
 *    `components/` directory, `shared/ui/`). UI reads/writes through a
 *    domain hook (`domains/<domain>/hooks`) or a shared hook instead.
 *    The ≈50 legitimate hook→repository imports are untouched: hooks
 *    live outside those directories. `import type` is allowed (erased
 *    at build, zero runtime coupling), as is the pure-math `loanMath`
 *    module (dismissed false positive, proposal §3 — no persistence
 *    logic).
 *
 * 2. No RUNTIME `convex/` imports (the `convex/*` package or the
 *    `@/convex/*` backend alias) outside the sanctioned surface:
 *    `convex/` itself, `lib/{convex,sync,auth}`, the two documented
 *    shared utilities (`shared/hooks/useCachedQuery.ts` — the
 *    `useQuery` wrapper; `shared/utils/resolveErrorMessage.ts` —
 *    `ConvexError` narrowing), and test files. Consumers go through
 *    `@/lib/convex` or `lib/sync` instead. `import type` is allowed.
 *    Importers under `lib/` are skipped here — that scope is owned by
 *    `no-lib-convex-import` (avoids double reports).
 */

/** @type {import('eslint').Linter.RuleModule} */
module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Enforce the UI data boundary: no lib/repositories imports from UI layers; no runtime convex/ imports outside the sanctioned surface.',
      recommended: true,
    },
    schema: [],
    messages: {
      repositoryImport:
        'UI layers must not import from lib/repositories ({{ source }}). Read/write through a domain hook (domains/<domain>/hooks) or a shared hook instead.',
      convexImport:
        'Runtime convex/ imports ({{ source }}) are only allowed from convex/, lib/{convex,sync,auth} and the sanctioned shared utilities. Go through @/lib/convex or lib/sync instead.',
    },
  },
  create(context) {
    const raw = context.filename || context.getFilename();
    const filename = raw.replace(/\\/g, '/');

    const isTestFile = /\.(test|spec)\.[jt]sx?$/.test(filename);
    // UI layers: route shells, any components/ directory (root or
    // domains/<domain>/components), and reusable shared UI.
    const isUiImporter =
      /(^|\/)app\//.test(filename) ||
      /\/components\//.test(filename) ||
      /shared\/ui\//.test(filename);
    const isSanctionedConvexImporter =
      /(^|\/)convex\//.test(filename) ||
      /\/lib\/(convex|sync|auth)\//.test(filename) ||
      /\/lib\//.test(filename) ||
      filename.endsWith('shared/hooks/useCachedQuery.ts') ||
      filename.endsWith('shared/utils/resolveErrorMessage.ts') ||
      isTestFile;

    function isTypeOnly(node) {
      if (node.importKind === 'type' || node.exportKind === 'type') return true;
      const specifiers = node.specifiers ?? [];
      return (
        specifiers.length > 0 &&
        specifiers.every((s) => s.importKind === 'type' || s.exportKind === 'type')
      );
    }

    function isRepositorySource(source) {
      return /(^|\/)lib\/repositories($|\/)/.test(source);
    }

    function isPureMathAllowlist(source) {
      // Pure math helpers with no persistence logic (proposal §3).
      return /(^|\/)loanMath$/.test(source);
    }

    function isConvexSource(source) {
      // The sanctioned client surface (@/lib/convex) is not a backend import.
      if (source.startsWith('@/lib/convex') || /\/lib\/convex\//.test(source)) return false;
      return /(^|\/)convex\//.test(source) || source.includes('@/convex/');
    }

    function check(node, source) {
      if (typeof source !== 'string') return;
      // Type-only imports are erased at build: zero runtime coupling.
      if (isTypeOnly(node)) return;
      if (isRepositorySource(source) && !isPureMathAllowlist(source) && isUiImporter) {
        context.report({ node, messageId: 'repositoryImport', data: { source } });
        return;
      }
      if (isConvexSource(source) && !isSanctionedConvexImporter) {
        context.report({ node, messageId: 'convexImport', data: { source } });
      }
    }

    return {
      ImportDeclaration(node) {
        check(node, node.source && node.source.value);
      },
      ExportNamedDeclaration(node) {
        if (node.source) check(node, node.source.value);
      },
      ExportAllDeclaration(node) {
        if (node.source) check(node, node.source.value);
      },
    };
  },
};
