import path from 'node:path';
import type { IncomingMessage } from 'node:http';
import { defineConfig, loadEnv } from 'vite';
import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const API_NAME_RE = /^[a-z][a-z0-9-]*$/;
// Bu dosyalar HTTP işleyicisi değil, paylaşılan yardımcılardır.
const NON_HANDLER_MODULES = new Set(['db-client', 'db-wake']);

async function readRequestBody(req: IncomingMessage): Promise<string | undefined> {
  if (req.method === 'GET' || req.method === 'HEAD') return undefined;
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks).toString('utf8') || undefined;
}

// Vercel işlevlerini (api/<ad>.js) geliştirme sunucusunda /api/<ad> adresinde çalıştırır.
// Böylece yerel önizleme de canlı sitedeki gibi JSON yanıt verir.
function vercelApiDev(): Plugin {
  return {
    name: 'vercel-api-dev',
    configureServer(server) {
      const env = loadEnv(server.config.mode, server.config.root, '');
      for (const [key, value] of Object.entries(env)) process.env[key] ??= value;
      // Sunucu kodu NEXT_PUBLIC_ adlarını okur; yalnızca VITE_ adları tanımlıysa onları kullan.
      process.env.NEXT_PUBLIC_SUPABASE_URL ??= env.VITE_SUPABASE_URL;
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= env.VITE_SUPABASE_ANON_KEY;

      server.middlewares.use('/api', async (req, res, next) => {
        const url = new URL(req.url ?? '/', 'http://localhost');
        const name = url.pathname.replace(/^\/+|\/+$/g, '');
        const isHandler = API_NAME_RE.test(name) && !NON_HANDLER_MODULES.has(name);
        if (!isHandler) return next();

        const modulePath = path.join(server.config.root, 'api', `${name}.js`);
        try {
          const mod = await server.ssrLoadModule(`/api/${name}.js`);
          if (typeof mod.default !== 'function') return next();
          const apiReq = Object.assign(req, {
            query: Object.fromEntries(url.searchParams),
            body: await readRequestBody(req),
          });
          const apiRes = Object.assign(res, {
            status(code: number) {
              res.statusCode = code;
              return res;
            },
            json(data: unknown) {
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.end(JSON.stringify(data));
              return res;
            },
            send(data: string) {
              res.end(data);
              return res;
            },
          });
          await mod.default(apiReq, apiRes);
        } catch (err) {
          server.config.logger.error(`[api] ${modulePath}: ${err instanceof Error ? err.stack : String(err)}`);
          if (res.headersSent) return;
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify({ error: 'Geliştirme sunucusunda API hatası oluştu.', detail: err instanceof Error ? err.message : String(err) }));
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), vercelApiDev()],
  server: {
    host: '0.0.0.0',
    port: 3000,
    strictPort: true,
    allowedHosts: [
      'web-sitesi-beyaz-sayfa-hatas-d4d4f19dd0af60d3.v0.build',
      'workspace-twu6mirb-64b76fd8795ee248.v0.build',
      'localhost',
    ],
  },
});
