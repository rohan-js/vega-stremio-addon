import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import type { CoverageEntry, ProviderStatus } from '../src/types.js';

const PROVIDER_STATUSES = [
  'integrated-native',
  'integrated-sandbox',
  'integrated-federation',
  'degraded-health',
  'excluded-adult',
  'excluded-no-license',
  'excluded-obfuscated',
  'excluded-compiled-runtime',
  'excluded-unavailable',
  'excluded-credentials',
  'excluded-unmoderated',
  'excluded-out-of-scope',
  'excluded-unverified',
] as const satisfies readonly ProviderStatus[];

// Ensure the runtime enum stays strictly synchronized with ProviderStatus.
type _AssertAllStatusesCovered = Exclude<ProviderStatus, (typeof PROVIDER_STATUSES)[number]> extends never ? true : never;
const _statusesMatchType: _AssertAllStatusesCovered = true;
void _statusesMatchType;

const INTEGRATED_STATUSES = new Set<ProviderStatus>([
  'integrated-native',
  'integrated-sandbox',
  'integrated-federation',
]);

const coverageEntrySchema: z.ZodType<CoverageEntry> = z.object({
  repository: z.string().trim().min(1),
  ecosystem: z.string().trim().min(1),
  license: z.string().trim().min(1),
  status: z.enum(PROVIDER_STATUSES),
  providerIds: z.array(z.string().trim().min(1)).optional(),
  reason: z.string().trim().min(1).optional(),
  checkedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'checkedAt must use YYYY-MM-DD format'),
  sourcePins: z.record(z.string().min(1), z.string().min(1)).optional(),
});

const ledgerFileSchema = z.object({
  version: z.literal(1),
  updatedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'updatedAt must use YYYY-MM-DD format'),
  entries: z.array(coverageEntrySchema).min(1),
});

function escapeCell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
}

function formatPins(pins?: Record<string, string>): string {
  if (!pins) return '—';
  const parts = Object.entries(pins).map(([key, value]) => `\`${key}:${value.slice(0, 12)}\``);
  return parts.length ? parts.join(', ') : '—';
}

function formatProviderIds(ids?: string[]): string {
  if (!ids || ids.length === 0) return '—';
  return ids.map(id => `\`${escapeCell(id)}\``).join(', ');
}

function buildMarkdown(ledger: z.infer<typeof ledgerFileSchema>, counts: Map<ProviderStatus, number>): string {
  const integratedCount = [...INTEGRATED_STATUSES].reduce((sum, status) => sum + (counts.get(status) ?? 0), 0);
  const excludedCount = ledger.entries.length - integratedCount;

  const lines: string[] = [
    '# Provider Coverage Ledger',
    '',
    '> **Generated file** — do not edit by hand. Source of truth: [`config/provider-ledger.json`](../config/provider-ledger.json). Regenerate with `npm run ledger:generate`.',
    '',
    `- **Updated:** ${ledger.updatedAt}`,
    `- **Total tracked entries:** ${ledger.entries.length}`,
    `- **Integrated entries:** ${integratedCount}`,
    `- **Non-integrated / excluded entries:** ${excludedCount}`,
    '',
    'Counts reflect audited repository/source entries, **not** inflated upstream manifest totals or unverified claims.',
    '',
    '## Summary by Status',
    '',
    '| Status | Entries |',
    '|---|---:|',
  ];

  for (const status of PROVIDER_STATUSES) {
    lines.push(`| \`${status}\` | ${counts.get(status) ?? 0} |`);
  }

  lines.push('');
  lines.push('## Summary by Ecosystem');
  lines.push('');
  lines.push('| Ecosystem | Entries |');
  lines.push('|---|---:|');

  const ecosystemCounts = new Map<string, number>();
  for (const entry of ledger.entries) {
    ecosystemCounts.set(entry.ecosystem, (ecosystemCounts.get(entry.ecosystem) ?? 0) + 1);
  }
  const sortedEcosystems = [...ecosystemCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  for (const [ecosystem, count] of sortedEcosystems) {
    lines.push(`| \`${escapeCell(ecosystem)}\` | ${count} |`);
  }

  lines.push('');
  lines.push('## Integrated Entries');
  lines.push('');

  const integratedEntries = ledger.entries.filter(entry => INTEGRATED_STATUSES.has(entry.status));
  if (integratedEntries.length === 0) {
    lines.push('_None yet. Zero providers are currently registered in `src/providers/registry.ts`._');
  } else {
    lines.push('| Repository | Ecosystem | License | Status | Provider IDs | Pins | Notes |');
    lines.push('|---|---|---|---|---|---|---|');
    for (const entry of integratedEntries) {
      lines.push(
        `| ${escapeCell(entry.repository)} | \`${escapeCell(entry.ecosystem)}\` | \`${escapeCell(entry.license)}\` | \`${entry.status}\` | ${formatProviderIds(entry.providerIds)} | ${formatPins(entry.sourcePins)} | ${escapeCell(entry.reason ?? '—')} |`,
      );
    }
  }

  lines.push('');
  lines.push('## All Tracked Entries');
  lines.push('');
  lines.push('| Repository | Ecosystem | License | Status | Provider IDs | Checked | Pins | Reason |');
  lines.push('|---|---|---|---|---|---|---|---|');

  const sortedEntries = [...ledger.entries].sort(
    (a, b) => a.ecosystem.localeCompare(b.ecosystem) || a.status.localeCompare(b.status) || a.repository.localeCompare(b.repository),
  );
  for (const entry of sortedEntries) {
    lines.push(
      `| ${escapeCell(entry.repository)} | \`${escapeCell(entry.ecosystem)}\` | \`${escapeCell(entry.license)}\` | \`${entry.status}\` | ${formatProviderIds(entry.providerIds)} | ${entry.checkedAt} | ${formatPins(entry.sourcePins)} | ${escapeCell(entry.reason ?? '—')} |`,
    );
  }

  lines.push('');
  return lines.join('\n');
}

async function main(): Promise<void> {
  const scriptDir = dirname(fileURLToPath(import.meta.url));
  const repoRoot = resolve(scriptDir, '..');
  const ledgerPath = resolve(repoRoot, 'config/provider-ledger.json');
  const outputPath = resolve(repoRoot, 'docs/PROVIDER_COVERAGE.md');

  const rawText = await readFile(ledgerPath, 'utf8');
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
  } catch (error) {
    console.error(`Failed to parse JSON at ${ledgerPath}:`, error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
    return;
  }

  const parsed = ledgerFileSchema.safeParse(parsedJson);
  if (!parsed.success) {
    console.error('Provider ledger validation failed:');
    for (const issue of parsed.error.issues) {
      console.error(`  - ${issue.path.join('.') || '<root>'}: ${issue.message}`);
    }
    process.exitCode = 1;
    return;
  }

  const ledger = parsed.data;
  const seenRepos = new Set<string>();
  const duplicates: string[] = [];
  for (const entry of ledger.entries) {
    const key = entry.repository.toLowerCase();
    if (seenRepos.has(key)) duplicates.push(entry.repository);
    seenRepos.add(key);
  }
  if (duplicates.length > 0) {
    console.error(`Duplicate repository entries found in ledger: ${duplicates.join(', ')}`);
    process.exitCode = 1;
    return;
  }

  const counts = new Map<ProviderStatus, number>();
  for (const entry of ledger.entries) {
    counts.set(entry.status, (counts.get(entry.status) ?? 0) + 1);
  }

  const markdown = buildMarkdown(ledger, counts);
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, markdown, 'utf8');

  console.log(`Validated ${ledger.entries.length} ledger entries (updated ${ledger.updatedAt}).`);
  console.log('Counts by status:');
  for (const status of PROVIDER_STATUSES) {
    const count = counts.get(status) ?? 0;
    if (count > 0) console.log(`  ${status}: ${count}`);
  }
  console.log(`Wrote ${outputPath}`);
}

main().catch(error => {
  console.error('Unexpected error generating ledger:', error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
