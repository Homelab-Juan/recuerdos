/** @type {import('eslint').Linter.RuleModule} */
module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow direct Convex imports from storage-agnostic lib code.',
      recommended: true,
    },
    schema: [],
    messages: {
      convexImport:
        'Storage-agnostic lib code must not import directly from Convex. Use the appropriate local repository or documented adapter infrastructure.',
    },
  },
  create(context) {
    function check(node, source) {
      if (
        typeof source === 'string' &&
        (/^convex\//.test(source) || /^@\/convex\//.test(source))
      ) {
        context.report({ node, messageId: 'convexImport' });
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
