import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const esbuild = createRequire(import.meta.url)('esbuild');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = __dirname;
const distDir = path.join(rootDir, 'plugins', 'reply-card');
const nodePaths = process.env.NODE_PATH?.split(path.delimiter) ?? [];

fs.mkdirSync(distDir, { recursive: true });

// 1. Bundle MCP server as a self-contained ESM file
await esbuild.build({
  entryPoints: [path.join(rootDir, 'src', 'server.mjs')],
  outfile: path.join(distDir, 'server.mjs'),
  bundle: true,
  format: 'esm',
  platform: 'node',
  minify: true,
  nodePaths,
  target: 'node20',
  banner: {
    js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);",
  },
  sourcemap: false,
});

// 2. Bundle browser UI into a single self-contained HTML file
const uiBuild = await esbuild.build({
  entryPoints: [path.join(rootDir, 'src', 'ui', 'app.mjs')],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  nodePaths,
  target: ['es2022'],
  minify: true,
  write: false,
});

const cssCode = (await esbuild.transform(
  fs.readFileSync(path.join(rootDir, 'src', 'ui', 'styles.css'), 'utf8'),
  { loader: 'css', minify: true },
)).code;
const jsCode = uiBuild.outputFiles[0].text.replace(/<\/script>/gi, '<\\/script>');

const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Reply Card</title>
  <style>${cssCode}</style>
</head>
<body>
  <div id="app"></div>
  <script>${jsCode}</script>
</body>
</html>
`;

fs.writeFileSync(path.join(distDir, 'card.html'), html, 'utf8');

const serverBytes = fs.statSync(path.join(distDir, 'server.mjs')).size;
const htmlBytes = fs.statSync(path.join(distDir, 'card.html')).size;
console.log(`Built server.mjs (${serverBytes} bytes) and card.html (${htmlBytes} bytes)`);
