import { loadConfig } from '../src/config.js';
import { ProviderRuntime } from '../src/core/runtime.js';
import type { HealthRecord } from '../src/types.js';

function parseArgs(argv: string[]): { help: boolean; providerIds: string[] } {
  const providerIds: string[] = [];
  let help = false;
  for (const arg of argv) {
    if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg.startsWith('--provider=')) {
      const id = arg.slice('--provider='.length).trim();
      if (id) providerIds.push(id);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return { help, providerIds };
}

function printUsage(): void {
  console.log('Usage: npm run health:live -- [--provider=<id>]... [--help]');
  console.log('');
  console.log('Opt-in live smoke verifier. Resolves probe titles and checks stream');
  console.log('range/playlist reachability via ProviderRuntime.checkProvider().');
  console.log('Never invoked by default tests or CI.');
}

function pad(value: string, width: number): string {
  return value.length >= width ? value.slice(0, width) : value + ' '.repeat(width - value.length);
}

function printTable(records: HealthRecord[]): void {
  const headers = ['Provider ID', 'State', 'Latency (ms)', 'Score', 'Error'];
  const widths = [32, 10, 12, 6, 48];
  const line = headers.map((h, i) => pad(h, widths[i]!)).join(' | ');
  const sep = widths.map(w => '-'.repeat(w)).join('-+-');
  console.log(line);
  console.log(sep);
  for (const rec of records) {
    const row = [
      pad(rec.providerId, widths[0]!),
      pad(rec.state, widths[1]!),
      pad(rec.latencyMs !== undefined ? String(Math.round(rec.latencyMs)) : '-', widths[2]!),
      pad(String(rec.score), widths[3]!),
      pad(rec.lastError ?? '-', widths[4]!),
    ];
    console.log(row.join(' | '));
  }
}

async function main(): Promise<void> {
  const { help, providerIds } = parseArgs(process.argv.slice(2));
  if (help) {
    printUsage();
    return;
  }

  const config = loadConfig({
    ...process.env,
    NODE_ENV: process.env.NODE_ENV ?? 'development',
    ENABLE_ACTIVE_HEALTH: 'false',
  });

  const { loadProviders } = await import('../src/providers/registry.js');
  const allProviders = loadProviders();

  const checkedAt = new Date().toISOString();
  console.log(`Live Smoke Check | date=${checkedAt} | region=${config.healthRegion} | registered=${allProviders.length}`);

  if (allProviders.length === 0) {
    console.warn('No providers are registered in src/providers/registry.ts. Nothing to probe.');
    return;
  }

  let selected = allProviders;
  if (providerIds.length > 0) {
    const wanted = new Set(providerIds);
    selected = allProviders.filter(p => wanted.has(p.descriptor.id));
    const foundIds = new Set(selected.map(p => p.descriptor.id));
    const missing = providerIds.filter(id => !foundIds.has(id));
    if (missing.length > 0) {
      console.error(`Unknown or unregistered provider ID(s): ${missing.join(', ')}`);
      process.exitCode = 1;
      return;
    }
  }

  const runtime = new ProviderRuntime({
    config,
    providers: selected,
    requireHealthForDefault: false,
  });

  const results: HealthRecord[] = [];
  try {
    for (const provider of selected) {
      const record = await runtime.checkProvider(provider.descriptor.id);
      if (record) results.push(record);
    }
  } finally {
    await runtime.close();
  }

  console.log('');
  printTable(results);

  const healthyCount = results.filter(r => r.state === 'healthy').length;
  console.log('');
  console.log(`Summary: ${healthyCount}/${results.length} healthy (region=${config.healthRegion}, date=${checkedAt})`);

  if (healthyCount !== results.length) {
    process.exitCode = 1;
  }
}

main().catch(error => {
  console.error('Live smoke check failed:', error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
