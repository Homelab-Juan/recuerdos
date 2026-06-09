/* global __dirname */
const fs = require('fs');
const path = require('path');

const PROJECT_ROOT = path.join(__dirname, '..');

console.log('🔍 Verifying module structure...\n');

const files = {
  hooks: [
    'hooks/useHomeData.ts',
    'hooks/useUserSettings.ts', 
    'hooks/index.ts',
  ],
  domains: [
    'domains/index.ts',
  ],
  components: [
    'components/ui/ExerciseForm.tsx',
  ],
};

let allGood = true;

for (const [category, fileList] of Object.entries(files)) {
  console.log(`📁 ${category}:`);
  
  for (const file of fileList) {
    const fullPath = path.join(PROJECT_ROOT, file);
    const exists = fs.existsSync(fullPath);
    console.log(`   ${exists ? '✅' : '❌'} ${file}`);
    if (!exists) allGood = false;
  }
  console.log('');
}

if (allGood) {
  console.log('✅ All modules present!');
} else {
  console.log('❌ Some modules missing');
  process.exit(1);
}