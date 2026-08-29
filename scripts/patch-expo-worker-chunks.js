#!/usr/bin/env node

const fs = require('node:fs')
const path = require('node:path')

const serializerPath = require.resolve('@expo/metro-config/build/serializer/serializeChunks.js')
const source = fs.readFileSync(serializerPath, 'utf8')
const broken = 'if (chunk !== chunk2 && chunk.isAsync && chunk2.isAsync) {'
const fixed = 'if (chunk !== chunk2 && chunk.isAsync && chunk2.isAsync && !chunk.isEntry && !chunk2.isEntry) {'

if (source.includes(fixed)) {
  process.stdout.write(`Expo worker chunk patch already applied: ${path.relative(process.cwd(), serializerPath)}\n`)
  process.exit(0)
}

if (!source.includes(broken)) {
  throw new Error(`Unsupported @expo/metro-config serializer; expected worker chunk condition was not found in ${serializerPath}`)
}

fs.writeFileSync(serializerPath, source.replace(broken, fixed))
process.stdout.write(`Patched Expo worker chunk extraction: ${path.relative(process.cwd(), serializerPath)}\n`)
