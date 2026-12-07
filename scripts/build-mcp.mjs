import { chmodSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');
const entry = resolve(rootDir, 'mcp/src/index.ts');
const outfile = resolve(rootDir, 'mcp/dist/vpw-mcp.mjs');

mkdirSync(dirname(outfile), { recursive: true });

await esbuild.build({
    entryPoints: [entry],
    outfile,
    bundle: true,
    platform: 'node',
    target: 'node20',
    format: 'esm',
    packages: 'external',
    sourcemap: true,
    banner: {
        js: '#!/usr/bin/env node',
    },
});

chmodSync(outfile, 0o755);
console.log(`Built MCP server -> ${outfile}`);
