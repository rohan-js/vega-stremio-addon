export function buildManifest(publicUrl: string) {
  const base = publicUrl.replace(/\/+$/, '');
  return {
    id: 'org.vega.stremio.addon',
    version: '2.0.0',
    name: 'Vega Streams',
    description: 'Strictly SFW streams for movies and series from a curated, health-checked set of providers. Configure providers, quality and playback options in the add-on settings.',
    types: ['movie', 'series'],
    resources: ['stream', 'subtitles'],
    idPrefixes: ['tt'],
    catalogs: [],
    background: `${base}/assets/background.svg`,
    logo: `${base}/assets/logo.svg`,
    behaviorHints: {
      configurable: true,
      configurationRequired: false,
    },
  };
}

export type StremioManifest = ReturnType<typeof buildManifest>;
