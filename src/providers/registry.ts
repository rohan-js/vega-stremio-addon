import type { Provider } from '../types.js';
import { officialProviders } from './native/f_official.js';
import { multiscraperProviders } from './native/multiscraper.js';
import { webstreamrProviders } from './native/webstreamr.js';

/**
 * Provider registry. Modules are added here only after SFW, license, runtime and contract review.
 * Keep this explicit: no filesystem scan or automatic download of executable providers.
 */
export function loadProviders(): Provider[] {
  return [...officialProviders, ...webstreamrProviders, ...multiscraperProviders];
}
