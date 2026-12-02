import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

// Local-only helper for the Pipeline page. While "npm run dev" is running, the page can add a
// watch source, triage a candidate, or run discovery. None of this exists in the published site.
function pipelineApi(): Plugin {
  const mod = (file: string) => import(/* @vite-ignore */ pathToFileURL(resolve('pipeline', file)).href);
  const run = (script: string, args: string[] = []) => new Promise<string>((done) => {
    execFile(process.execPath, [resolve('pipeline', script), ...args], { cwd: process.cwd(), maxBuffer: 16 * 1024 * 1024, timeout: 15 * 60 * 1000 }, (err, stdout, stderr) => done(`${stdout}${stderr}${err && !stdout ? String(err.message) : ''}`));
  });
  return {
    name: 'pipeline-api',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__pipeline', async (req, res) => {
        const send = (code: number, body: unknown) => { res.statusCode = code; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(body)); };
        try {
          // Only this machine may call it.
          const from = req.socket.remoteAddress ?? '';
          if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(from)) return send(403, { error: 'Local use only.' });
          const { pipelineStatus } = await mod('lib/pipeline-status.mjs');
          if (req.method === 'GET') return send(200, pipelineStatus());
          let raw = '';
          for await (const chunk of req) raw += chunk;
          const body = raw ? JSON.parse(raw) : {};
          const action = (req.url ?? '').replace(/^\//, '').split('?')[0];
          if (action === 'add-source') {
            const { addSource } = await mod('watch-add.mjs');
            const { closeBrowser } = await mod('lib/net.mjs');
            const out = await addSource({ url: String(body.url ?? ''), name: body.name || undefined, group: body.group || undefined, note: body.note || undefined });
            await closeBrowser();
            return send(200, { ...out, status: pipelineStatus() });
          }
          if (action === 'triage') {
            const args = ['set', String(body.id), String(body.status)];
            if (body.note) args.push(`--note=${String(body.note)}`);
            const log = await run('inbox.mjs', args);
            return send(200, { log, status: pipelineStatus() });
          }
          if (action === 'discover') {
            const log = await run('discover.mjs', body.only ? [`--only=${String(body.only)}`] : []);
            return send(200, { log, status: pipelineStatus() });
          }
          return send(404, { error: 'Unknown action.' });
        } catch (e) {
          send(400, { error: e instanceof Error ? e.message : String(e) });
        }
      });
    },
  };
}

// Relative base so the same build works at a domain root or under /<repo>/ on GitHub Pages.
export default defineConfig({
  base: './',
  define: { __BUILD_ID__: JSON.stringify(Date.now().toString(36)) },
  plugins: [react(), pipelineApi()],
  build: { chunkSizeWarningLimit: 1500 },
  // The scraped pages under data/ are not part of the app: do not scan them for imports or watch them.
  optimizeDeps: { entries: ['index.html'] },
  server: { watch: { ignored: ['**/data/**', '!**/public/data/**'] } },
});
