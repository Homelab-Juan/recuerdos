#!/usr/bin/env node
/* global __dirname */

const fs = require('fs');
const path = require('path');

const DOMAINS = ['workouts', 'health', 'finance', 'routines', 'activity'];
// Aggregator domains are allowed to compose other domains' public APIs.
const AGGREGATOR_DOMAINS = ['activity'];
const DOMAIN_DIR = path.join(__dirname, '..', 'domains');

function getAllFiles(dir, extensions = ['.ts', '.tsx']) {
  const files = [];
  
  if (!fs.existsSync(dir)) return files;
  
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    
    if (entry.isDirectory() && !entry.name.startsWith('.') && !entry.name.startsWith('_')) {
      files.push(...getAllFiles(fullPath, extensions));
    } else if (extensions.some(ext => entry.name.endsWith(ext))) {
      files.push(fullPath);
    }
  }
  
  return files;
}

function checkCrossDomainImports(filePath) {
  const content = fs.readFileSync(filePath, 'utf-8');
  const issues = [];
  
  const importingDomain = DOMAINS.find(d => filePath.includes(`/domains/${d}/`));
  if (!importingDomain) return issues;
  if (AGGREGATOR_DOMAINS.includes(importingDomain)) return issues;
  
  for (const targetDomain of DOMAINS) {
    if (targetDomain === importingDomain) continue;

    // Cross-domain reuse is allowed ONLY through a domain's public barrel
    // (`@/domains/<domain>`). Reaching into internal files
    // (`@/domains/<domain>/<...>`) is forbidden.
    const pattern = new RegExp(`from ['"]@/domains/${targetDomain}/`, 'g');
    if (pattern.test(content)) {
      issues.push({
        file: filePath,
        from: `domains/${importingDomain}`,
        to: `domains/${targetDomain}`,
      });
    }
  }
  
  return issues;
}

console.log('🔍 Checking domain boundaries...\n');

const allFiles = getAllFiles(DOMAIN_DIR);
let issueCount = 0;

for (const file of allFiles) {
  const issues = checkCrossDomainImports(file);
  
  for (const issue of issues) {
    const relativePath = path.relative(process.cwd(), issue.file);
    console.log(`❌ ${relativePath}`);
    console.log(`   ${issue.from} → ${issue.to}`);
    issueCount++;
  }
}

if (issueCount === 0) {
  console.log('✅ No cross-domain violations found!');
  process.exit(0);
} else {
  console.log(`\n⚠️  Found ${issueCount} cross-domain violation(s)`);
  process.exit(1);
}