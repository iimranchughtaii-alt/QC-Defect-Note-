import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import dotenv from 'dotenv';
import express from 'express';
import type { Request, Response } from 'express';

dotenv.config();

const PORT = Number(process.env.PORT) || 3000;
const WORKSPACE_ROOT = path.resolve(process.cwd());

const EXCLUDED_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'dev-dist',
  '.aistudio',
  '.vite',
]);

const EXCLUDED_FILES = new Set([
  '.env',
  '.env.local',
  '.env.development',
  '.env.production',
  'server.js',
  'complete_source_code.txt',
  'bun.lock',
]);

const TEXT_SOURCE_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.json',
  '.html',
  '.css',
  '.md',
  '.rules',
  '.yml',
  '.yaml',
  '.svg',
  '.txt',
]);

const MAX_FILE_BYTES = 2 * 1024 * 1024; // 2 MB per file

function collectWorkspaceFiles(
  currentDir: string,
  out: { repoPath: string; contentBase64: string }[]
): void {
  const entries = fs.readdirSync(currentDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const resolved = path.resolve(currentDir, entry.name);
    if (!resolved.startsWith(WORKSPACE_ROOT + path.sep)) continue;

    if (entry.isDirectory()) {
      if (EXCLUDED_DIRS.has(entry.name)) continue;
      collectWorkspaceFiles(resolved, out);
      continue;
    }

    if (!entry.isFile()) continue;
    if (EXCLUDED_FILES.has(entry.name)) continue;
    if (entry.name.startsWith('.env.') && entry.name !== '.env.example') continue;
    if (entry.name.endsWith('.log')) continue;

    const stat = fs.statSync(resolved);
    if (stat.size > MAX_FILE_BYTES) continue;

    const relPath = path.relative(WORKSPACE_ROOT, resolved).split(path.sep).join('/');
    const contentBase64 = fs.readFileSync(resolved).toString('base64');
    out.push({ repoPath: relPath, contentBase64 });
  }
}

function buildSourceBundleText(): {
  text: string;
  fileCount: number;
  lineCount: number;
} {
  const rawFiles: { repoPath: string; contentBase64: string }[] = [];
  collectWorkspaceFiles(WORKSPACE_ROOT, rawFiles);

  const textFiles = rawFiles
    .filter((f) => {
      if (f.repoPath === 'firebase-applet-config.json') return false;
      const ext = path.extname(f.repoPath).toLowerCase();
      return TEXT_SOURCE_EXTENSIONS.has(ext) || f.repoPath.endsWith('.env.example');
    })
    .sort((a, b) => a.repoPath.localeCompare(b.repoPath));

  const sections: string[] = [
    '================================================================================',
    'DEFECT NOTE DATABASE — ROYAL FAN INDUSTRY',
    'COMPLETE SOURCE CODE BUNDLE',
    '================================================================================',
    `Total Files: ${textFiles.length}`,
    `Generated: ${new Date().toISOString()}`,
    '',
    'TABLE OF CONTENTS:',
  ];

  const decodedFiles = textFiles.map((f) => {
    const content = Buffer.from(f.contentBase64, 'base64').toString('utf8');
    const lines = content.split('\n').length;
    return { path: f.repoPath, content, lines };
  });

  decodedFiles.forEach((f, idx) => {
    sections.push(`  ${String(idx + 1).padStart(2, '0')}. ${f.path} (${f.lines} lines)`);
  });

  for (const f of decodedFiles) {
    sections.push('');
    sections.push('================================================================================');
    sections.push(`FILE: ${f.path}`);
    sections.push('================================================================================');
    sections.push(f.content.endsWith('\n') ? f.content.slice(0, -1) : f.content);
  }

  sections.push('');
  sections.push('================================================================================');
  sections.push(`END OF COMPLETE SOURCE CODE (${decodedFiles.length} FILES)`);
  sections.push('================================================================================');

  const text = sections.join('\n') + '\n';
  return {
    text,
    fileCount: decodedFiles.length,
    lineCount: text.split('\n').length,
  };
}

async function createServer() {
  const app = express();
  const httpServer = http.createServer(app);
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '1mb' }));

  // 0. Download complete source code bundle (.txt)
  app.get('/api/source/download', (req: Request, res: Response) => {
    try {
      const { text, fileCount, lineCount } = buildSourceBundleText();
      const inline = req.query.inline === '1';
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `${inline ? 'inline' : 'attachment'}; filename="Defect-Note-Database-Complete-Source.txt"`
      );
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Source-Files-Count', String(fileCount));
      res.setHeader('X-Source-Lines-Count', String(lineCount));
      res.send(text);
    } catch {
      res.status(500).json({ error: 'Unable to generate source code bundle.' });
    }
  });

  // Vite middleware in dev, static dist in production
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        ws: { server: httpServer },
        ...(hmrDisabled ? { hmr: false } : { hmr: { server: httpServer } }),
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(WORKSPACE_ROOT, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Defect Note Database server listening on http://0.0.0.0:${PORT}`);
  });
}

createServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
