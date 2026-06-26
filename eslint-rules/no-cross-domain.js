const DOMAINS = ['workouts', 'health', 'finance', 'routines', 'activity'];

// Aggregator domains are allowed to compose other domains' public APIs.
const AGGREGATOR_DOMAINS = ['activity'];

/** @type {import('eslint').Linter.RuleModule} */
module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow deep cross-domain imports. Domains may only consume another domain through its public barrel (@/domains/<domain>), never its internal files.',
      recommended: true,
    },
    schema: [],
    messages: {
      crossDomain:
        'Cross-domain import detected: {{ from }} cannot import an internal file from domains/{{ to }}. Use the public barrel "@/domains/{{ to }}".',
    },
  },
  create(context) {
    const filename = context.filename || context.getFilename();
    const match = filename.match(/[\\/]domains[\\/]([^\\/]+)[\\/]/);
    const importingDomain = match ? match[1] : null;

    if (!importingDomain || !DOMAINS.includes(importingDomain)) return {};
    if (AGGREGATOR_DOMAINS.includes(importingDomain)) return {};

    function check(node, source) {
      if (typeof source !== 'string') return;
      // Only flag deep imports: `@/domains/<target>/<...>`.
      const m = source.match(/^@\/domains\/([^/]+)\/.+/);
      if (!m) return;
      const target = m[1];
      if (target === importingDomain) return;
      if (!DOMAINS.includes(target)) return;
      context.report({
        node,
        messageId: 'crossDomain',
        data: { from: `domains/${importingDomain}`, to: target },
      });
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