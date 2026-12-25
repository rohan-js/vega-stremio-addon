import type { InstallConfig, ResolvedStream } from '../types.js';
import { detectTransport } from '../core/quality.js';
import { sanitizeUpstreamText } from '../core/text.js';

export interface StremioSubtitle {
  id: string;
  url: string;
  lang: string;
}

export interface StremioStream {
  name: string;
  title: string;
  url: string;
  behaviorHints?: {
    notWebReady?: boolean;
    bingeGroup?: string;
    proxyHeaders?: { request?: Record<string, string> };
  };
  subtitles?: StremioSubtitle[];
}

const LANG_NAMES: Record<string, string> = {
  en: 'English', hi: 'Hindi', ta: 'Tamil', te: 'Telugu', ml: 'Malayalam', kn: 'Kannada', bn: 'Bengali', mr: 'Marathi', pa: 'Punjabi',
  es: 'Spanish', fr: 'French', de: 'German', it: 'Italian', pt: 'Portuguese', tr: 'Turkish', ar: 'Arabic', id: 'Indonesian',
  ja: 'Japanese', ko: 'Korean', ru: 'Russian', zh: 'Chinese', uk: 'Ukrainian', pl: 'Polish', nl: 'Dutch',
};

export function languageName(code: string | undefined): string | undefined {
  if (!code) return undefined;
  return LANG_NAMES[code.toLowerCase()] ?? code.toUpperCase();
}

export function buildStremioStream(stream: ResolvedStream, proxyBaseUrl: string): StremioStream {
  const quality = stream.quality === 'auto' ? 'Auto' : stream.quality;
  const transport = stream.transport === 'unknown' ? 'Direct' : stream.transport.toUpperCase();
  const language = languageName(stream.language);
  const badges = [quality, transport];
  if (language) badges.push(language);
  const detail = sanitizeUpstreamText(stream.server ?? stream.filename ?? '', 120);
  const titleParts = [detail, badges.join(' · ')].filter(Boolean);
  const result: StremioStream = {
    name: `Vega | ${sanitizeUpstreamText(stream.providerName, 28)}`,
    title: titleParts.join('\n') + (stream.proxied ? '\nSecure stream proxy' : ''),
    url: stream.proxied ? `${proxyBaseUrl}/proxy/v1/${stream.playbackUrl}/__base__` : stream.playbackUrl,
    behaviorHints: {
      bingeGroup: `vega|${stream.providerId}|${stream.quality}|${stream.transport}`,
    },
  };
  if (!stream.proxied && stream.headers && Object.keys(stream.headers).length > 0) {
    result.behaviorHints!.notWebReady = true;
    result.behaviorHints!.proxyHeaders = { request: stream.headers };
  }
  if (stream.subtitles?.length) {
    const seen = new Set<string>();
    const subtitles: StremioSubtitle[] = [];
    for (const sub of stream.subtitles) {
      if (!sub || typeof sub.url !== 'string' || !/^https?:\/\//i.test(sub.url) || seen.has(sub.url)) continue;
      seen.add(sub.url);
      subtitles.push({ id: `${stream.providerId}-${subtitles.length}`, url: sub.url, lang: sub.language || 'eng' });
      if (subtitles.length >= 30) break;
    }
    if (subtitles.length) result.subtitles = subtitles;
  }
  return result;
}

export function filterAndFormatStreams(streams: ResolvedStream[], config: InstallConfig, publicUrl: string, proxyBaseUrl: string, transform?: (stream: ResolvedStream) => ResolvedStream): StremioStream[] {
  return streams
    .filter(s => config.qualities.includes(s.quality) || s.quality === 'auto')
    .slice(0, config.maxResults)
    .map(stream => buildStremioStream(transform ? transform(stream) : stream, proxyBaseUrl || publicUrl));
}

export function inferTransportFromUrl(url: string): ResolvedStream['transport'] {
  return detectTransport(url);
}
