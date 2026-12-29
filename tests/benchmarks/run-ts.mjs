import { createServer } from '../../apps/web/node_modules/vite/dist/node/index.js';
import path from 'node:path';

const target = process.argv[2];
if (!target) {
  console.error('Usage: node run-ts.mjs <path-to-ts>');
  process.exit(1);
}

const server = await createServer({
  configFile: path.resolve('apps/web/vite.config.ts'),
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'silent',
});

try {
  await server.ssrLoadModule(path.resolve(target));
} finally {
  await server.close();
}
