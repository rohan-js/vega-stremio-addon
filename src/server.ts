import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config.js';
import { HealthRegistry } from './core/health.js';
import { ProviderRuntime } from './core/runtime.js';
import { buildApp } from './app.js';
import { loadProviders } from './providers/registry.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function main(): Promise<void> {
  const config = loadConfig();
  const persistFile = config.nodeEnv === 'test' ? undefined : path.join(__dirname, '..', 'data', 'health.json');
  const health = new HealthRegistry(config.healthRegion, persistFile);
  const runtime = new ProviderRuntime({ config, providers: loadProviders(), health });
  await runtime.initialize();
  const app = await buildApp({ runtime, config });
  if (config.ephemeralSecret) app.log.warn('APP_SECRET was generated for this process; install links become invalid after restart.');
  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'shutting down');
    try {
      await app.close();
      await runtime.close();
    } finally {
      process.exit(0);
    }
  };
  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
  try {
    await app.listen({ host: config.host, port: config.port });
    runtime.startActiveHealth();
  } catch (error) {
    app.log.error({ err: error instanceof Error ? error.message : 'startup failed' }, 'failed to start');
    process.exit(1);
  }
}

void main();
