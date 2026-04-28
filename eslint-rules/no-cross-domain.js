const path = require('path');

const DOMAINS = ['workouts', 'health', 'finance', 'routines', 'activity'];

const FORBIDDEN_IMPORTS = DOMAINS.flatMap(source => 
  DOMAINS.filter(target => target !== source)
    .map(target => ({
      from: `domains/${source}`,
      to: `domains/${target}`,
    }))
);

/** @type {import('eslint').Linter.RuleModule} */
module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description: 'Disallow cross-domain imports between domains',
      recommended: true,
    },
    messages: {
      crossDomain: 'Cross-domain import detected: {{ from }} cannot import from {{ to }}',
    },
  },
  create(context) {
    return {
      Program(node) {
        const filename = context.filename;
        
        for (const { from, to } of FORBIDDEN_IMPORTS) {
          const fromDir = path.dirname(filename).endsWith(from.replace('domains/', 'domains/'));
          
          if (fromDir && filename.includes(`/domains/${to}/`)) {
            context.report({
              node,
              messageId: 'crossDomain',
              data: { from, to },
            });
          }
        }
      },
    };
  },
};