import type { MediaType, Provider, ProviderCapability, ProviderEcosystem, ProviderLicense } from '../src/types.js';

const COMPATIBLE_LICENSES = new Set<ProviderLicense>([
  'GPL-3.0-or-later',
  'GPL-3.0-only',
  'MIT',
  'Apache-2.0',
  'ISC',
]);

const VALID_MEDIA_TYPES = new Set<MediaType>(['movie', 'series']);
const VALID_CAPABILITIES = new Set<ProviderCapability>(['movie', 'series', 'anime', 'live', 'catalog']);
const VALID_ECOSYSTEMS = new Set<ProviderEcosystem>(['native', 'nuvio', 'miru', 'mangayomi', 'federation']);
const VALID_ADAPTERS = new Set(['native', 'quickjs', 'federation']);
const ID_PATTERN = /^[a-z0-9][a-z0-9._-]*\.[a-z0-9][a-z0-9._-]*$/;

interface CheckViolation {
  providerId: string;
  message: string;
}

function hasDuplicates(values: string[]): boolean {
  return new Set(values).size !== values.length;
}

function validateProvider(provider: Provider, seenIds: Set<string>): CheckViolation[] {
  const violations: CheckViolation[] = [];
  const d = provider?.descriptor;
  const label = typeof d?.id === 'string' && d.id.trim() ? d.id : '<unknown>';

  if (!d || typeof d !== 'object') {
    violations.push({ providerId: label, message: 'Missing provider descriptor object' });
    return violations;
  }

  if (typeof provider.resolve !== 'function') {
    violations.push({ providerId: label, message: 'Provider resolve must be a function' });
  }

  if (typeof d.id !== 'string' || !ID_PATTERN.test(d.id)) {
    violations.push({
      providerId: label,
      message: `Invalid provider id "${String(d.id)}": must be lowercase namespaced (e.g. native.internet-archive)`,
    });
  } else if (seenIds.has(d.id)) {
    violations.push({ providerId: label, message: `Duplicate provider id "${d.id}"` });
  } else {
    seenIds.add(d.id);
  }

  if (typeof d.name !== 'string' || !d.name.trim()) {
    violations.push({ providerId: label, message: 'Provider name must be a non-empty string' });
  }

  if (typeof d.description !== 'string' || !d.description.trim()) {
    violations.push({ providerId: label, message: 'Provider description must be a non-empty string' });
  }

  if (!d.sfw || d.sfw.reviewed !== true || d.sfw.approved !== true) {
    violations.push({ providerId: label, message: 'SFW gate failed: sfw.reviewed === true && sfw.approved === true required' });
  } else {
    if (typeof d.sfw.reviewedAt !== 'string' || !d.sfw.reviewedAt.trim()) {
      violations.push({ providerId: label, message: 'sfw.reviewedAt must be a non-empty string' });
    }
    if (typeof d.sfw.notes !== 'string' || !d.sfw.notes.trim()) {
      violations.push({ providerId: label, message: 'sfw.notes must be a non-empty string' });
    }
  }

  if (!d.provenance || typeof d.provenance !== 'object') {
    violations.push({ providerId: label, message: 'Missing provenance object' });
  } else {
    if (typeof d.provenance.repository !== 'string' || !d.provenance.repository.trim()) {
      violations.push({ providerId: label, message: 'provenance.repository must be a non-empty string' });
    }
    if (!COMPATIBLE_LICENSES.has(d.provenance.license)) {
      violations.push({
        providerId: label,
        message: `Incompatible or missing license "${String(d.provenance.license)}"; allowed: ${[...COMPATIBLE_LICENSES].join(', ')}`,
      });
    }
    if (!VALID_ADAPTERS.has(d.provenance.adapter)) {
      violations.push({ providerId: label, message: `Invalid provenance.adapter "${String(d.provenance.adapter)}"` });
    }
  }

  if (!Array.isArray(d.ecosystems) || d.ecosystems.length === 0) {
    violations.push({ providerId: label, message: 'ecosystems must be a non-empty array' });
  } else {
    for (const eco of d.ecosystems) {
      if (!VALID_ECOSYSTEMS.has(eco)) {
        violations.push({ providerId: label, message: `Invalid ecosystem "${String(eco)}"` });
      }
    }
    if (hasDuplicates(d.ecosystems)) {
      violations.push({ providerId: label, message: 'ecosystems contains duplicates' });
    }
  }

  if (!Array.isArray(d.mediaTypes) || d.mediaTypes.length === 0) {
    violations.push({ providerId: label, message: 'mediaTypes must be a non-empty array' });
  } else {
    for (const mediaType of d.mediaTypes) {
      if (!VALID_MEDIA_TYPES.has(mediaType)) {
        violations.push({ providerId: label, message: `Invalid mediaType "${String(mediaType)}"` });
      }
    }
    if (hasDuplicates(d.mediaTypes)) {
      violations.push({ providerId: label, message: 'mediaTypes contains duplicates' });
    }
  }

  if (!Array.isArray(d.capabilities) || d.capabilities.length === 0) {
    violations.push({ providerId: label, message: 'capabilities must be a non-empty array' });
  } else {
    for (const capability of d.capabilities) {
      if (!VALID_CAPABILITIES.has(capability)) {
        violations.push({ providerId: label, message: `Invalid capability "${String(capability)}"` });
      }
    }
    if (hasDuplicates(d.capabilities)) {
      violations.push({ providerId: label, message: 'capabilities contains duplicates' });
    }
  }

  if (!Array.isArray(d.languages) || d.languages.length === 0 || hasDuplicates(d.languages)) {
    violations.push({ providerId: label, message: 'languages must be a non-empty array without duplicates' });
  }

  if (!Array.isArray(d.regions) || d.regions.length === 0 || hasDuplicates(d.regions)) {
    violations.push({ providerId: label, message: 'regions must be a non-empty array without duplicates' });
  }

  return violations;
}

async function main(): Promise<void> {
  const args = new Set(process.argv.slice(2));
  const allowEmpty = args.has('--allow-empty');

  const { loadProviders } = await import('../src/providers/registry.js');
  const providers = loadProviders();

  if (!Array.isArray(providers)) {
    console.error('loadProviders() did not return an array.');
    process.exitCode = 1;
    return;
  }

  if (providers.length === 0) {
    if (allowEmpty) {
      console.warn('WARNING: 0 providers registered in src/providers/registry.ts (--allow-empty specified).');
      return;
    }
    console.error('ERROR: 0 providers registered in src/providers/registry.ts. Pass --allow-empty to permit an empty registry.');
    process.exitCode = 1;
    return;
  }

  const seenIds = new Set<string>();
  const violations: CheckViolation[] = [];
  for (const provider of providers) {
    violations.push(...validateProvider(provider, seenIds));
  }

  if (violations.length > 0) {
    console.error(`Provider check failed with ${violations.length} violation(s) across ${providers.length} provider(s):`);
    for (const violation of violations) {
      console.error(`  - [${violation.providerId}] ${violation.message}`);
    }
    process.exitCode = 1;
    return;
  }

  console.log(`OK: ${providers.length} registered provider(s) passed descriptor, SFW, license, and uniqueness checks.`);
  for (const provider of providers) {
    const d = provider.descriptor;
    console.log(`  - ${d.id} (${d.provenance.license}, ${d.provenance.adapter}, types=${d.mediaTypes.join('/')})`);
  }
}

main().catch(error => {
  console.error('Unexpected error running provider-check:', error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
