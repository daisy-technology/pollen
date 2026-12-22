import { defineConfig } from 'vite';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import config from './src/map.config.json' with { type: 'json' };

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '../..');

function resolveMapPath(envVar: string, defaultRelPath: string): string {
  const envVal = process.env[envVar];
  if (envVal && envVal.trim()) {
    const val = envVal.trim();
    return path.isAbsolute(val) ? val : path.resolve(repoRoot, val);
  }
  return path.resolve(repoRoot, defaultRelPath);
}

function getContentType(filePath: string): string {
  if (filePath.endsWith('.pmtiles')) return 'application/vnd.pmtiles';
  if (filePath.endsWith('.pbf')) return 'application/x-protobuf';
  if (filePath.endsWith('.json')) return 'application/json';
  if (filePath.endsWith('.png')) return 'image/png';
  return 'application/octet-stream';
}

function serveStaticFile(filePath: string, req: any, res: any) {
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    res.statusCode = 404;
    res.end(`File not found: ${filePath}`);
    return;
  }

  const stat = fs.statSync(filePath);
  const fileSize = stat.size;
  const contentType = getContentType(filePath);
  const etag = `"${fileSize.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;

  const ifMatch = req.headers['if-match'];
  if (ifMatch && ifMatch !== '*' && ifMatch !== etag) {
    res.statusCode = 412;
    res.setHeader('ETag', etag);
    res.end();
    return;
  }

  const range = req.headers.range;
  if (range && range.startsWith('bytes=')) {
    const parts = range.replace(/bytes=/, '').split('-');
    const start = parseInt(parts[0], 10);
    const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;

    if (isNaN(start) || start >= fileSize || end >= fileSize || start > end) {
      res.statusCode = 416;
      res.setHeader('Content-Range', `bytes */${fileSize}`);
      res.setHeader('ETag', etag);
      res.end();
      return;
    }

    const chunksize = end - start + 1;
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${fileSize}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': chunksize,
      'Content-Type': contentType,
      'ETag': etag,
      'Cache-Control': 'public, max-age=3600',
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(filePath, { start, end }).pipe(res);
  } else {
    res.writeHead(200, {
      'Content-Length': fileSize,
      'Content-Type': contentType,
      'Accept-Ranges': 'bytes',
      'ETag': etag,
      'Cache-Control': 'public, max-age=3600',
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(filePath).pipe(res);
  }
}

export default defineConfig({
  base: './',
  resolve: {
    alias: {
      'pollen-cache': path.resolve(repoRoot, 'tools/cache/index.mjs'),
    },
  },
  server: {
    host: 'localhost',
    fs: {
      allow: [repoRoot],
    },
  },
  optimizeDeps: {
    exclude: ['maplibre-gl'],
  },
  plugins: [
    {
      name: 'serve-map-data-and-assets',
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          let pathname = '';
          try {
            const parsedUrl = new URL(req.url || '', 'http://localhost');
            pathname = decodeURIComponent(parsedUrl.pathname);
          } catch {
            res.statusCode = 400;
            res.end('Bad Request');
            return;
          }

          const map = config.maps.find(({ id }) => pathname === `/${id}.pmtiles`);
          if (map) {
            const filePath = resolveMapPath(`POLLEN_${map.id.toUpperCase().replace(/\W/g, '_')}_FILE`, `data/${map.id}.pmtiles`);
            serveStaticFile(filePath, req, res);
          } else if (pathname.startsWith('/assets/')) {
            const assetsBaseDir = path.resolve(__dirname, '../../data/assets');
            const relativePath = pathname.slice('/assets/'.length);
            const filePath = path.resolve(assetsBaseDir, relativePath);
            const rel = path.relative(assetsBaseDir, filePath);
            if (rel.startsWith('..') || path.isAbsolute(rel)) {
              res.statusCode = 403;
              res.end('Forbidden');
              return;
            }
            serveStaticFile(filePath, req, res);
          } else {
            next();
          }
        });
      },
    },
  ],
});
