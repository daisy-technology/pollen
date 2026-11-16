import { defineConfig } from 'vite';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export default defineConfig({
  server: {
    host: 'localhost',
  },
  optimizeDeps: {
    exclude: ['maplibre-gl'],
  },
  plugins: [
    {
      name: 'serve-world-pmtiles',
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          const parsedUrl = new URL(req.url || '', 'http://localhost');
          if (parsedUrl.pathname === '/world.pmtiles') {
            const filePath = path.resolve(__dirname, '../../data/world.pmtiles');
            if (!fs.existsSync(filePath)) {
              res.statusCode = 404;
              res.end('File not found: data/world.pmtiles');
              return;
            }

            const stat = fs.statSync(filePath);
            const fileSize = stat.size;

            if (req.method === 'OPTIONS') {
              res.writeHead(204, {
                'Access-Control-Allow-Origin': '*',
                'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
                'Access-Control-Allow-Headers': 'Range, If-Match, If-None-Match',
                'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges, ETag',
              });
              res.end();
              return;
            }

            if (req.method === 'HEAD') {
              res.writeHead(200, {
                'Content-Length': fileSize,
                'Content-Type': 'application/vnd.pmtiles',
                'Accept-Ranges': 'bytes',
                'Access-Control-Allow-Origin': '*',
                'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges, ETag',
              });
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
                res.end();
                return;
              }

              const chunksize = end - start + 1;
              res.writeHead(206, {
                'Content-Range': `bytes ${start}-${end}/${fileSize}`,
                'Accept-Ranges': 'bytes',
                'Content-Length': chunksize,
                'Content-Type': 'application/vnd.pmtiles',
                'Access-Control-Allow-Origin': '*',
                'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges, ETag',
                'Cache-Control': 'public, max-age=3600',
              });
              fs.createReadStream(filePath, { start, end }).pipe(res);
            } else {
              res.writeHead(200, {
                'Content-Length': fileSize,
                'Content-Type': 'application/vnd.pmtiles',
                'Accept-Ranges': 'bytes',
                'Access-Control-Allow-Origin': '*',
                'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges, ETag',
                'Cache-Control': 'public, max-age=3600',
              });
              fs.createReadStream(filePath).pipe(res);
            }
          } else {
            next();
          }
        });
      },
    },
  ],
});
