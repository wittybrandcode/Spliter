#!/usr/bin/env node
import path from 'node:path';
import { build } from 'esbuild';

const root = path.resolve(import.meta.dirname, '..');

await build({
  entryPoints: [path.join(root, 'server.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  external: ['vite'],
  define: {
    'import.meta.url': 'importMetaUrl',
  },
  banner: {
    js: "const importMetaUrl=require('node:url').pathToFileURL(__filename).href;",
  },
  outfile: path.join(root, 'dist-server', 'server.cjs'),
});

await build({
  entryPoints: [path.join(root, 'bridge', 'server.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: path.join(root, 'dist-server', 'bridge.cjs'),
});

console.log('Built dist-server/server.cjs and dist-server/bridge.cjs');
