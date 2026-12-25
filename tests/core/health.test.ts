import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HealthRegistry, sanitizeHealthError } from '../../src/core/health.js';
import { makeDescriptor } from '../fixtures/core/helpers.js';

const tempDirs: string[] = [];

async function makeTempFile(name = 'health.json'): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vega-health-test-'));
  tempDirs.push(dir);
  return path.join(dir, name);
}

afterEach(async () => {
  vi.useRealTimers();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('HealthRegistry', () => {
  it('registers providers once with default unknown state and returns existing record', () => {
    const registry = new HealthRegistry('us-east');
    const first = registry.register(makeDescriptor('alpha'));
    expect(first).toEqual({
      providerId: 'alpha',
      state: 'unknown',
      consecutiveFailures: 0,
      consecutiveSuccesses: 0,
      score: 62,
      region: 'us-east',
    });

    first.score = 88;
    const second = registry.register(makeDescriptor('alpha'));
    expect(second).toBe(first);
    expect(second.score).toBe(88);
    expect(registry.get('alpha')).toBe(first);
    expect(registry.get('missing')).toBeUndefined();
    expect(registry.all()).toEqual([first]);
    registry.dispose();
  });

  it('recordSuccess updates EWMA latency, score, lastCheckedAt and clears lastError', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-01T12:00:00.000Z'));

    const registry = new HealthRegistry('global');
    registry.register(makeDescriptor('alpha'));
    registry.recordFailure('alpha', new Error('boom'));
    expect(registry.get('alpha')?.lastError).toBe('boom');

    registry.recordSuccess('alpha', 100);
    const first = registry.get('alpha')!;
    expect(first.state).toBe('healthy');
    expect(first.consecutiveFailures).toBe(0);
    expect(first.consecutiveSuccesses).toBe(1);
    expect(first.latencyMs).toBe(100);
    expect(first.score).toBe(69); // 58 + 3 + (16 - log10(100)*4)
    expect(first.lastError).toBeUndefined();
    expect(first.lastSuccessAt).toBe('2026-06-01T12:00:00.000Z');
    expect(first.lastCheckedAt).toBe('2026-06-01T12:00:00.000Z');

    vi.setSystemTime(new Date('2026-06-01T12:01:00.000Z'));
    registry.recordSuccess('alpha', 200);
    const second = registry.get('alpha')!;
    expect(second.consecutiveSuccesses).toBe(2);
    expect(second.latencyMs).toBe(Math.round(100 * 0.75 + 200 * 0.25)); // 125
    expect(second.lastCheckedAt).toBe('2026-06-01T12:01:00.000Z');

    // Latency bounds are clamped to [1, 60000].
    registry.recordSuccess('alpha', 500_000);
    expect(registry.get('alpha')?.latencyMs).toBe(Math.round(125 * 0.75 + 60_000 * 0.25));
    registry.dispose();
  });

  it('recordFailure transitions degraded -> disabled at 3 and sanitizes error text', () => {
    const registry = new HealthRegistry('global');
    registry.register(makeDescriptor('alpha'));
    registry.recordSuccess('alpha', 50);

    registry.recordFailure(
      'alpha',
      new Error('Fetch failed for https://secret.example.com/a?token=abc123&key=xyz999\nline2'),
    );
    const f1 = registry.get('alpha')!;
    expect(f1.state).toBe('degraded');
    expect(f1.consecutiveFailures).toBe(1);
    expect(f1.consecutiveSuccesses).toBe(0);
    expect(f1.lastFailureAt).toBeDefined();
    expect(f1.lastError).toBe('Fetch failed for [redacted-url] line2');

    registry.recordFailure('alpha', new Error('bad bearer=supersecret password=pw123'));
    const f2 = registry.get('alpha')!;
    expect(f2.state).toBe('degraded');
    expect(f2.consecutiveFailures).toBe(2);
    expect(f2.lastError).toBe('bad bearer=[redacted] password=[redacted]');

    registry.recordFailure('alpha', new Error('third failure'));
    const f3 = registry.get('alpha')!;
    expect(f3.state).toBe('disabled');
    expect(f3.consecutiveFailures).toBe(3);

    // Score has a minimum floor of 5.
    for (let i = 0; i < 10; i += 1) registry.recordFailure('alpha', new Error('repeat'));
    expect(registry.get('alpha')?.score).toBe(5);
    registry.dispose();
  });

  it('recordEmpty updates lastCheckedAt, moves unknown to degraded, and caps consecutiveFailures at 2', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-01T12:00:00.000Z'));

    const registry = new HealthRegistry('global');
    registry.register(makeDescriptor('alpha'));

    registry.recordEmpty('alpha');
    expect(registry.get('alpha')?.state).toBe('degraded');
    expect(registry.get('alpha')?.consecutiveFailures).toBe(1);
    expect(registry.get('alpha')?.lastCheckedAt).toBe('2026-06-01T12:00:00.000Z');
    expect(registry.get('alpha')?.lastError).toBe('No playable streams returned');

    registry.recordEmpty('alpha');
    expect(registry.get('alpha')?.consecutiveFailures).toBe(2);

    registry.recordEmpty('alpha');
    expect(registry.get('alpha')?.consecutiveFailures).toBe(2);
    expect(registry.get('alpha')?.state).toBe('degraded');

    // Score does not fall below 12 on repeated empty responses.
    for (let i = 0; i < 40; i += 1) registry.recordEmpty('alpha');
    expect(registry.get('alpha')?.score).toBe(12);
    registry.dispose();
  });

  it('markChecked never downgrades disabled to degraded but allows disabled -> healthy', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-01T12:00:00.000Z'));

    const registry = new HealthRegistry('global');
    registry.register(makeDescriptor('alpha'));
    registry.recordFailure('alpha', new Error('f1'));
    registry.recordFailure('alpha', new Error('f2'));
    registry.recordFailure('alpha', new Error('f3'));
    expect(registry.get('alpha')?.state).toBe('disabled');

    vi.setSystemTime(new Date('2026-06-01T12:05:00.000Z'));
    registry.markChecked('alpha', 'degraded');
    expect(registry.get('alpha')?.state).toBe('disabled');
    expect(registry.get('alpha')?.lastCheckedAt).toBe('2026-06-01T12:05:00.000Z');

    registry.markChecked('alpha', 'unknown');
    expect(registry.get('alpha')?.state).toBe('disabled');

    registry.markChecked('alpha', 'healthy');
    expect(registry.get('alpha')?.state).toBe('healthy');
    registry.dispose();
  });

  it('canAttempt enforces a 10 minute half-open cooldown window for disabled providers', () => {
    const t0 = Date.parse('2026-06-01T12:00:00.000Z');
    vi.useFakeTimers();
    vi.setSystemTime(t0);

    const registry = new HealthRegistry('global');
    expect(registry.canAttempt('unregistered', t0)).toBe(true);

    registry.register(makeDescriptor('alpha'));
    expect(registry.canAttempt('alpha', t0)).toBe(true);

    registry.recordFailure('alpha', new Error('1'));
    registry.recordFailure('alpha', new Error('2'));
    expect(registry.get('alpha')?.state).toBe('degraded');
    expect(registry.canAttempt('alpha', t0)).toBe(true);

    registry.recordFailure('alpha', new Error('3'));
    expect(registry.get('alpha')?.state).toBe('disabled');

    const cooldownMs = 10 * 60 * 1000;
    expect(registry.canAttempt('alpha', t0)).toBe(false);
    expect(registry.canAttempt('alpha', t0 + cooldownMs - 1)).toBe(false);
    expect(registry.canAttempt('alpha', t0 + cooldownMs)).toBe(false);
    expect(registry.canAttempt('alpha', t0 + cooldownMs + 1)).toBe(true);
    registry.dispose();
  });

  it('persists and reloads health records in JSON scoped to region', async () => {
    const file = await makeTempFile('nested/health.json');
    const writer = new HealthRegistry('eu-west', file);
    writer.register(makeDescriptor('alpha'));
    writer.register(makeDescriptor('beta'));
    writer.recordSuccess('alpha', 120);
    writer.recordFailure('beta', new Error('timeout'));
    await writer.save();

    const raw = JSON.parse(await fs.readFile(file, 'utf8')) as { region: string; records: unknown[] };
    expect(raw.region).toBe('eu-west');
    expect(raw.records).toHaveLength(2);

    // Matching region loads only registered providers.
    const reader = new HealthRegistry('eu-west', file);
    reader.register(makeDescriptor('alpha'));
    await reader.load();
    expect(reader.get('alpha')?.state).toBe('healthy');
    expect(reader.get('alpha')?.latencyMs).toBe(120);
    expect(reader.get('beta')).toBeUndefined();
    reader.dispose();

    // Mismatched region ignores persisted state.
    const otherRegion = new HealthRegistry('ap-south', file);
    otherRegion.register(makeDescriptor('alpha'));
    await otherRegion.load();
    expect(otherRegion.get('alpha')?.state).toBe('unknown');
    otherRegion.dispose();

    // Corrupt or missing file is non-fatal.
    const corruptFile = await makeTempFile('corrupt.json');
    await fs.writeFile(corruptFile, '{not-json');
    const corrupt = new HealthRegistry('eu-west', corruptFile);
    corrupt.register(makeDescriptor('alpha'));
    await corrupt.load();
    expect(corrupt.get('alpha')?.state).toBe('unknown');
    corrupt.dispose();

    const missing = new HealthRegistry('eu-west', path.join(path.dirname(file), 'missing.json'));
    missing.register(makeDescriptor('alpha'));
    await missing.load();
    expect(missing.get('alpha')?.state).toBe('unknown');
    missing.dispose();
  });

  it('redactErrors sanitizes stored errors and truncates to 240 chars', () => {
    const registry = new HealthRegistry('global');
    const rec = registry.register(makeDescriptor('alpha'));
    rec.lastError = `leak https://example.com/path?secret=123 cookie=abc ${'x'.repeat(300)}`;
    registry.redactErrors();
    expect(rec.lastError).not.toContain('https://example.com');
    expect(rec.lastError).not.toContain('cookie=abc');
    expect(rec.lastError).toContain('[redacted-url]');
    expect(rec.lastError).toContain('cookie=[redacted]');
    expect(rec.lastError!.length).toBeLessThanOrEqual(240);

    expect(sanitizeHealthError('plain')).toBe('plain');
    expect(sanitizeHealthError(undefined)).toBe('Unknown error');
    registry.dispose();
  });
});
