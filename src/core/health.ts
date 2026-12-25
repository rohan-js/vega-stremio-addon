import fs from 'node:fs/promises';
import path from 'node:path';
import type { HealthRecord, ProviderDescriptor, ProviderHealthState } from '../types.js';

export class HealthRegistry {
  private readonly records = new Map<string, HealthRecord>();
  private saveTimer: NodeJS.Timeout | undefined;

  constructor(private readonly region = 'global', private readonly persistFile?: string) {}

  register(descriptor: ProviderDescriptor): HealthRecord {
    const existing = this.records.get(descriptor.id);
    if (existing) return existing;
    const record: HealthRecord = {
      providerId: descriptor.id,
      state: 'unknown',
      consecutiveFailures: 0,
      consecutiveSuccesses: 0,
      score: 62,
      region: this.region,
    };
    this.records.set(descriptor.id, record);
    return record;
  }

  async load(): Promise<void> {
    if (!this.persistFile) return;
    try {
      const data = JSON.parse(await fs.readFile(this.persistFile, 'utf8')) as { region?: string; records?: HealthRecord[] };
      if (data.region !== this.region || !Array.isArray(data.records)) return;
      for (const rec of data.records) {
        if (rec && typeof rec.providerId === 'string' && this.records.has(rec.providerId)) {
          this.records.set(rec.providerId, { ...rec, region: this.region });
        }
      }
    } catch {
      // Missing/corrupt health state is non-fatal; start from unknown.
    }
  }

  get(providerId: string): HealthRecord | undefined {
    return this.records.get(providerId);
  }

  all(): HealthRecord[] {
    return [...this.records.values()];
  }

  canAttempt(providerId: string, now = Date.now()): boolean {
    const record = this.records.get(providerId);
    if (!record) return true;
    if (record.state !== 'disabled') return true;
    const last = record.lastFailureAt ? Date.parse(record.lastFailureAt) : 0;
    // Half-open: allow an occasional request after a 10 minute cooldown.
    return now - last > 10 * 60 * 1000;
  }

  recordSuccess(providerId: string, latencyMs: number): void {
    const record = this.records.get(providerId);
    if (!record) return;
    record.consecutiveFailures = 0;
    record.consecutiveSuccesses += 1;
    record.state = 'healthy';
    record.lastSuccessAt = new Date().toISOString();
    record.lastCheckedAt = record.lastSuccessAt;
    record.lastError = undefined;
    const boundedLatency = Math.max(1, Math.min(latencyMs, 60_000));
    record.latencyMs = record.latencyMs ? Math.round(record.latencyMs * 0.75 + boundedLatency * 0.25) : Math.round(boundedLatency);
    record.score = Math.min(100, 58 + Math.min(18, record.consecutiveSuccesses * 3) + Math.max(0, 16 - Math.log10(boundedLatency) * 4));
    this.scheduleSave();
  }

  recordFailure(providerId: string, error: unknown): void {
    const record = this.records.get(providerId);
    if (!record) return;
    record.consecutiveSuccesses = 0;
    record.consecutiveFailures += 1;
    record.lastFailureAt = new Date().toISOString();
    record.lastError = sanitizeHealthError(error);
    record.state = record.consecutiveFailures >= 3 ? 'disabled' : 'degraded';
    record.score = Math.max(5, record.score * 0.55 - 8);
    this.scheduleSave();
  }

  recordEmpty(providerId: string): void {
    const record = this.records.get(providerId);
    if (!record) return;
    // A clean empty result is not a transport error, but repeated emptiness is strong evidence of breakage.
    record.consecutiveSuccesses = 0;
    record.consecutiveFailures = Math.min(2, record.consecutiveFailures + 1);
    if (record.state === 'unknown') record.state = 'degraded';
    record.lastError = 'No playable streams returned';
    record.lastCheckedAt = new Date().toISOString();
    record.score = Math.max(12, record.score - 2);
    this.scheduleSave();
  }

  markChecked(providerId: string, state: ProviderHealthState): void {
    const record = this.records.get(providerId);
    if (!record) return;
    record.lastCheckedAt = new Date().toISOString();
    // Do not downgrade a 'disabled' circuit state to 'degraded'; only verified recovery clears it.
    if (record.state !== 'disabled' || state === 'healthy' || state === 'disabled') {
      record.state = state;
    }
    this.scheduleSave();
  }

  redactErrors(): void {
    for (const record of this.records.values()) {
      if (record.lastError) record.lastError = sanitizeHealthError(new Error(record.lastError));
    }
  }

  private scheduleSave(): void {
    if (!this.persistFile || this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = undefined;
      void this.save();
    }, 500);
    this.saveTimer.unref();
  }

  dispose(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = undefined;
    }
  }

  async save(): Promise<void> {
    this.dispose();
    if (!this.persistFile) return;
    try {
      await fs.mkdir(path.dirname(this.persistFile), { recursive: true });
      const tmp = `${this.persistFile}.tmp`;
      await fs.writeFile(tmp, JSON.stringify({ region: this.region, updatedAt: new Date().toISOString(), records: this.all() }, null, 2));
      await fs.rename(tmp, this.persistFile);
    } catch {
      // Health persistence must never take down request handling.
    }
  }
}

const URL_PATTERN = /https?:\/\/[^\s"'<>]+/gi;
export function sanitizeHealthError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error ?? 'Unknown error');
  return raw
    .replace(URL_PATTERN, '[redacted-url]')
    .replace(/(bearer|token|key|secret|password|cookie)=[^\s&;,]+/gi, '$1=[redacted]')
    .replace(/[\r\n\t]+/g, ' ')
    .slice(0, 240);
}
