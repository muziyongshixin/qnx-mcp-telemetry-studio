#!/usr/bin/env node
/**
 * Builds the zero-backend browser-native static demo (`docs/index.html`) for GitHub Pages
 * by embedding `src/simulator.mjs` and `src/analyzer.mjs` directly into `public/index.html`.
 * Zero external bundlers or dependencies required!
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function stripExports(source) {
  return source
    .replace(/^\s*import\s+.*?;?\s*$/gm, '')
    .replace(/\bexport\s+(const|function|async\s+function)\b/g, '$1');
}

const template = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
const simSrc = stripExports(fs.readFileSync(path.join(ROOT, 'src', 'simulator.mjs'), 'utf8'));
const anaSrc = stripExports(fs.readFileSync(path.join(ROOT, 'src', 'analyzer.mjs'), 'utf8'));

const engineScript = `
  <script>
    window.__QNX_LOCAL_ENGINE__ = (function () {
      ${simSrc}
      ${anaSrc}
      return {
        SCENARIOS,
        generateSimulatedSnapshot,
        renderPidinText,
        renderTraceloggerEvents,
        parsePidinThreads,
        parseTraceloggerEvents,
        detectPriorityInversions,
        buildIpcGraph,
        computeCpuMetrics,
        analyzeSnapshot,
        analyzeRawText,
        formatMarkdownReport,
        formatJsonReport
      };
    })();
  </script>
`;

const marker = '<!--__STATIC_ENGINE_INJECT__-->';
if (!template.includes(marker)) {
  throw new Error(`Missing injection marker ${marker} in public/index.html`);
}

const docsDir = path.join(ROOT, 'docs');
fs.mkdirSync(docsDir, { recursive: true });
const outputHtml = template.replace(marker, engineScript);
fs.writeFileSync(path.join(docsDir, 'index.html'), outputHtml, 'utf8');
// Also add .nojekyll so GitHub Pages serves static HTML cleanly
fs.writeFileSync(path.join(docsDir, '.nojekyll'), '', 'utf8');

console.log(`Built browser-native static demo -> docs/index.html (${Buffer.byteLength(outputHtml, 'utf8')} bytes)`);
