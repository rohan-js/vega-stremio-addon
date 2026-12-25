import type { MediaMetadata, MediaRequest } from '../types.js';
import { AsyncTtlCache } from './cache.js';
import type { SafeHttpClient } from './http.js';
import { HttpError } from './http.js';
import { mediaMetadataFromCinemeta, parseStremioId, isSfwMetadata } from './text.js';

const CINEMETA_BASE = 'https://v3-cinemeta.strem.io/meta';

export class MetadataService {
  private readonly cache: AsyncTtlCache<MediaMetadata>;

  constructor(private readonly ttlSeconds: number, maxEntries: number) {
    this.cache = new AsyncTtlCache<MediaMetadata>(maxEntries);
  }

  async resolve(request: MediaRequest, http: SafeHttpClient, signal?: AbortSignal): Promise<MediaMetadata> {
    const key = `${request.type}:${request.imdbId}:${request.season ?? ''}:${request.episode ?? ''}`;
    return this.cache.getOrLoad(key, this.ttlSeconds, async () => {
      const url = `${CINEMETA_BASE}/${request.type === 'movie' ? 'movie' : 'series'}/${encodeURIComponent(request.imdbId)}.json`;
      let payload: any;
      try {
        payload = await http.getJson<{ meta?: Record<string, any> }>(url, { signal, timeoutMs: 10_000, maxBytes: 5 * 1024 * 1024 });
      } catch (error) {
        if (error instanceof HttpError) throw new Error(`Metadata lookup failed (${error.status ?? error.code ?? 'network'})`);
        throw error;
      }
      if (!payload || typeof payload !== 'object' || !payload.meta || typeof payload.meta !== 'object') {
        throw new Error('Title metadata was not found');
      }
      return mediaMetadataFromCinemeta(payload.meta, request);
    });
  }

  async resolveSafe(request: MediaRequest, http: SafeHttpClient, signal?: AbortSignal): Promise<MediaMetadata | null> {
    try {
      const metadata = await this.resolve(request, http, signal);
      if (!metadata.title) return null;
      return isSfwMetadata(metadata) ? metadata : null;
    } catch {
      return null;
    }
  }

  clear(): void {
    this.cache.clear();
  }
}

export function requestFromParsed(id: string, type: 'movie' | 'series'): MediaRequest | null {
  return parseStremioId(id, type);
}
