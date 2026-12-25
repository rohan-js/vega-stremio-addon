export {
  FEDERATION_LICENSE_VALUES,
  FEDERATION_LIMITS,
  FederationError,
  PINNED_FEDERATION_TARGETS,
  buildFederationProviders,
  createCuratedFederationProvider,
  federationConfig,
  federationConfigSchema,
  federationProviders,
  federationTargetSchema,
  federationTargets,
  isFederationTargetEnabled,
  parseFederationConfig,
  stremioManifestSchema,
} from './curatedFederation.js';
export type {
  FederationConfig,
  FederationErrorCode,
  FederationTarget,
  PinnedFederationTarget,
  StremioManifest,
} from './curatedFederation.js';
