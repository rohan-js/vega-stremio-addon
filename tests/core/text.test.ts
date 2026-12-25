import { describe, expect, it } from 'vitest';
import movieFixture from '../fixtures/core/cinemeta-movie.json' with { type: 'json' };
import seriesFixture from '../fixtures/core/cinemeta-series.json' with { type: 'json' };
import {
  candidateScore,
  episodeScore,
  extractSeasonEpisode,
  extractYear,
  isSfwMetadata,
  isSfwResult,
  mediaMetadataFromCinemeta,
  normalizeLanguage,
  normalizeTitle,
  parseByteSize,
  parseStremioId,
  resolveUrl,
  sanitizeUpstreamText,
  titleSimilarity,
  tokens,
  yearScore,
} from '../../src/core/text.js';

describe('normalizeTitle and tokens', () => {
  it('folds diacritics, replaces ampersands, strips quotes and punctuation, and handles nullish inputs', () => {
    expect(normalizeTitle('Amélie & Friends: Director’s Cut!')).toBe('amelie and friends directors cut');
    expect(normalizeTitle("  Spider-Man:  No  Way  Home`s  ")).toBe('spider man no way homes');
    expect(normalizeTitle(null)).toBe('');
    expect(normalizeTitle(undefined)).toBe('');
    expect(tokens('The Matrix: Reloaded')).toEqual(['the', 'matrix', 'reloaded']);
    expect(tokens('   ')).toEqual([]);
  });
});

describe('titleSimilarity (token Dice + bigrams)', () => {
  it('returns 1 for exact matches ignoring case, articles, and punctuation', () => {
    expect(titleSimilarity('The Matrix', 'Matrix')).toBe(1);
    expect(titleSimilarity('A Quiet Place', 'Quiet Place!')).toBe(1);
    expect(titleSimilarity('Amélie', 'amelie')).toBe(1);
  });

  it('returns 0 when either title normalizes to empty', () => {
    expect(titleSimilarity('', 'Matrix')).toBe(0);
    expect(titleSimilarity('!!!', 'Matrix')).toBe(0);
    expect(titleSimilarity('Matrix', '')).toBe(0);
  });

  it('scores compact spacing differences very high and unrelated titles low', () => {
    expect(titleSimilarity('Spider Man', 'SpiderMan')).toBeGreaterThanOrEqual(0.98);
    expect(titleSimilarity('The Matrix', 'Breaking Bad')).toBeLessThan(0.3);
  });

  it('scores sequel suffixes lower than non-sequel containment', () => {
    const nonSequel = titleSimilarity('The Matrix', 'The Matrix Director Edition');
    const sequel = titleSimilarity('The Matrix', 'The Matrix Reloaded');
    expect(nonSequel).toBeGreaterThan(sequel);
    expect(titleSimilarity('Dune', 'Dune Part Two')).toBeLessThan(0.8);
  });
});

describe('extractYear, yearScore, and candidateScore', () => {
  it('extracts valid 19xx/20xx years and ignores out-of-range numbers', () => {
    expect(extractYear('1999-03-31')).toBe(1999);
    expect(extractYear('2008–2013')).toBe(2008);
    expect(extractYear('Movie (2024) 1080p')).toBe(2024);
    expect(extractYear(1984)).toBe(1984);
    expect(extractYear('1899')).toBeUndefined();
    expect(extractYear('2100')).toBeUndefined();
    expect(extractYear(null)).toBeUndefined();
  });

  it('scores year differences monotonically and neutralizes missing years', () => {
    expect(yearScore(undefined, 2020)).toBe(0.5);
    expect(yearScore(2020, undefined)).toBe(0.5);
    expect(yearScore(2020, 2020)).toBe(1);
    expect(yearScore(2020, 2021)).toBe(0.78);
    expect(yearScore(2020, 2018)).toBe(0.48);
    expect(yearScore(2020, 2015)).toBe(0.05);
  });

  it('combines title similarity (86%) and year score (14%) in candidateScore', () => {
    const exact = candidateScore({ title: 'The Matrix', year: 1999 }, { title: 'Matrix', year: 1999 });
    const wrongYear = candidateScore({ title: 'The Matrix', year: 1999 }, { title: 'Matrix', year: 2010 });
    expect(exact).toBeCloseTo(1, 5);
    expect(wrongYear).toBeCloseTo(0.86 + 0.05 * 0.14, 5);
    expect(exact).toBeGreaterThan(wrongYear);
  });
});

describe('extractSeasonEpisode and episodeScore', () => {
  it('parses SxxEyy, NxN, and Season/Episode forms', () => {
    expect(extractSeasonEpisode('Breaking.Bad.S02E05.1080p')).toEqual({ season: 2, episode: 5 });
    expect(extractSeasonEpisode('Show s1 e12')).toEqual({ season: 1, episode: 12 });
    expect(extractSeasonEpisode('Show 3x07 HD')).toEqual({ season: 3, episode: 7 });
    expect(extractSeasonEpisode('Season 2 Episode 4')).toEqual({ season: 2, episode: 4 });
    expect(extractSeasonEpisode('Episode 9')).toEqual({ season: undefined, episode: 9 });
    expect(extractSeasonEpisode('Just a movie title')).toEqual({});
  });

  it('scores exact, episode-only, bare-number, and mismatched episodes properly', () => {
    expect(episodeScore('Show.S02E05.mp4', 2, 5)).toBe(1);
    expect(episodeScore('Show.S01E05.mp4', 2, 5)).toBe(0);
    expect(episodeScore('Episode 5', 2, 5)).toBe(0.72);
    expect(episodeScore('Ep 5', 2, 5)).toBe(0.65);
    expect(episodeScore('5', 2, 5)).toBe(0.65);
    expect(episodeScore('Ep 6', 2, 5)).toBe(0);
    expect(episodeScore('Unrelated', 2, 5)).toBe(0);
  });
});

describe('parseStremioId', () => {
  it('parses valid movie and series Stremio IDs and lowercases the IMDb id', () => {
    expect(parseStremioId('  TT0133093  ', 'movie')).toEqual({
      type: 'movie',
      id: 'TT0133093',
      imdbId: 'tt0133093',
      season: undefined,
      episode: undefined,
    });
    expect(parseStremioId('tt0903747:2:1', 'series')).toEqual({
      type: 'series',
      id: 'tt0903747:2:1',
      imdbId: 'tt0903747',
      season: 2,
      episode: 1,
    });
    // Specials use season 0.
    expect(parseStremioId('tt0903747:0:1', 'series')).toEqual({
      type: 'series',
      id: 'tt0903747:0:1',
      imdbId: 'tt0903747',
      season: 0,
      episode: 1,
    });
  });

  it.each([
    ['', 'movie'],
    ['tt1234', 'movie'],
    ['tt1234567890123', 'movie'],
    ['nm0000123', 'movie'],
    ['tt0133093:1:1', 'movie'],
    ['tt0903747', 'series'],
    ['tt0903747:1', 'series'],
    ['tt0903747:1:0', 'series'],
    ['tt0903747:-1:1', 'series'],
    ['tt0903747:100:1', 'series'],
    ['tt0903747:1:1000', 'series'],
    ['tt0903747:a:b', 'series'],
  ] as const)('rejects invalid or mismatched id %j for type %s', (id, type) => {
    expect(parseStremioId(id, type)).toBeNull();
  });
});

describe('mediaMetadataFromCinemeta', () => {
  it('maps the movie fixture accurately', () => {
    const req = parseStremioId('tt0133093', 'movie')!;
    const meta = mediaMetadataFromCinemeta(movieFixture.meta, req);
    expect(meta).toEqual({
      imdbId: 'tt0133093',
      tmdbId: '603',
      title: 'The Matrix',
      originalTitle: 'The Matrix',
      year: 1999,
      type: 'movie',
      season: undefined,
      episode: undefined,
      episodeTitle: undefined,
      genres: ['Action', 'Sci-Fi'],
      tags: ['cyberpunk', 'classic'],
      description: 'A computer hacker learns the truth about his reality.',
      poster: 'https://images.metahub.space/poster/medium/tt0133093/img',
      background: 'https://images.metahub.space/background/medium/tt0133093/img',
      isAnime: false,
    });
  });

  it('maps the series fixture and resolves string-typed episode numbers', () => {
    const req = parseStremioId('tt0903747:2:1', 'series')!;
    const meta = mediaMetadataFromCinemeta(seriesFixture.meta, req);
    expect(meta.imdbId).toBe('tt0903747');
    expect(meta.tmdbId).toBe('1396');
    expect(meta.title).toBe('Breaking Bad');
    expect(meta.year).toBe(2008);
    expect(meta.season).toBe(2);
    expect(meta.episode).toBe(1);
    expect(meta.episodeTitle).toBe('Seven Thirty-Seven');
    expect(meta.genres).toEqual(['Crime', 'Drama', 'Thriller']);
    expect(meta.isAnime).toBe(false);
  });

  it('handles alternate fields (genre, moviedb_id, Animation/anime detection, non-numeric tmdbId)', () => {
    const req = parseStremioId('tt1234567', 'movie')!;
    const meta = mediaMetadataFromCinemeta(
      {
        original_name: 'Spirited Away',
        released: '2001-07-20',
        genre: ['Animation', 'Fantasy'],
        moviedb_id: 'not-a-number',
      },
      req,
    );
    expect(meta.title).toBe('Spirited Away');
    expect(meta.year).toBe(2001);
    expect(meta.genres).toEqual(['Animation', 'Fantasy']);
    expect(meta.tmdbId).toBeUndefined();
    expect(meta.isAnime).toBe(true);
  });
});

describe('isSfwMetadata and isSfwResult', () => {
  it('accepts ordinary SFW metadata including romance and drama descriptions', () => {
    expect(
      isSfwMetadata({
        title: 'Love Story',
        genres: ['Romance', 'Drama'],
        tags: ['classic'],
        description: 'A heartfelt romance between two college students.',
      }),
    ).toBe(true);
  });

  it('rejects metadata with adult genres, tags, titles, or explicit descriptions', () => {
    expect(isSfwMetadata({ title: 'Safe Title', genres: ['Adult'], tags: [] })).toBe(false);
    expect(isSfwMetadata({ title: 'Safe Title', genres: [], tags: ['hentai'] })).toBe(false);
    expect(isSfwMetadata({ title: 'Safe Title', genres: ['XXX'], tags: [] })).toBe(false);
    expect(isSfwMetadata({ title: 'Safe Title', genres: ['Erotica'], tags: [] })).toBe(false);
    expect(isSfwMetadata({ title: 'OnlyFans Documentary', genres: [], tags: [] })).toBe(false);
    expect(isSfwMetadata({ title: 'Safe Title', originalTitle: 'Rule 34 Archive', genres: [], tags: [] })).toBe(false);
    expect(isSfwMetadata({ title: 'Safe Title', genres: [], tags: [], description: 'Contains explicit adult scenes' })).toBe(false);
    expect(isSfwMetadata({ title: 'Safe Title', genres: [], tags: [], description: '18+ only showcase' })).toBe(false);
  });

  it('fails closed when metadata title is missing or empty', () => {
    expect(isSfwMetadata({ title: '', genres: [], tags: [] })).toBe(false);
    expect(isSfwMetadata({ title: '   ', genres: [], tags: [] })).toBe(false);
  });

  it('checks provider name, hostname, and raw text in isSfwResult', () => {
    expect(isSfwResult('Demo Provider', 'https://cdn.example.com/movie-1080p.mp4')).toBe(true);
    expect(isSfwResult('Hentai Mirror', 'https://cdn.example.com/video.mp4')).toBe(false);
    expect(isSfwResult('Demo', 'https://pornhub.com/watch/123')).toBe(false);
    expect(isSfwResult('Demo', 'https://cdn.xhamster.live/stream.m3u8')).toBe(false);
    expect(isSfwResult('Demo', 'pornhub.com/watch/123')).toBe(false);
    expect(isSfwResult('Demo', 'Adult Film Server 1')).toBe(false);
  });

  it('detects adult domain preceded by whitespace in non-URL text', () => {
    expect(isSfwResult('Demo', 'not-a-url pornhub.com stream')).toBe(false);
  });
});

describe('sanitizeUpstreamText, resolveUrl, normalizeLanguage, and parseByteSize', () => {
  it('strips control characters, collapses whitespace, and enforces maxLength', () => {
    expect(sanitizeUpstreamText('  Hello\u0000\t\nWorld\u007f!  ')).toBe('Hello World !');
    expect(sanitizeUpstreamText('a'.repeat(50), 10)).toBe('a'.repeat(10));
  });

  it('resolves valid relative/absolute URLs and rejects unsafe schemes', () => {
    expect(resolveUrl('https://example.com/dir/page.html', '../video.mp4')).toBe('https://example.com/video.mp4');
    expect(resolveUrl('https://example.com/', 'https://cdn.example.com/a.m3u8')).toBe('https://cdn.example.com/a.m3u8');
    expect(resolveUrl('https://example.com/', '  javascript:alert(1)  ')).toBeUndefined();
    expect(resolveUrl('https://example.com/', 'data:text/html,hi')).toBeUndefined();
    expect(resolveUrl('https://example.com/', 'blob:https://example.com/id')).toBeUndefined();
    expect(resolveUrl('https://example.com/', 'file:///etc/passwd')).toBeUndefined();
    expect(resolveUrl('https://example.com/', '')).toBeUndefined();
    expect(resolveUrl('https://example.com/', null)).toBeUndefined();
  });

  it('normalizes language names, ISO codes, and locale tags', () => {
    expect(normalizeLanguage('English')).toBe('en');
    expect(normalizeLanguage('en-US')).toBe('en');
    expect(normalizeLanguage('hin_IN')).toBe('hi');
    expect(normalizeLanguage('Japanese')).toBe('ja');
    expect(normalizeLanguage('fra')).toBe('fr');
    expect(normalizeLanguage('deu,eng')).toBe('de');
    expect(normalizeLanguage('sw')).toBe('sw');
    expect(normalizeLanguage('klingon')).toBeUndefined();
    expect(normalizeLanguage(undefined)).toBeUndefined();
  });

  it('parses numeric and human-readable byte sizes', () => {
    expect(parseByteSize(1234.9)).toBe(1234);
    expect(parseByteSize(0)).toBeUndefined();
    expect(parseByteSize(-50)).toBeUndefined();
    expect(parseByteSize('2 KB')).toBe(2048);
    expect(parseByteSize('1.5 MB')).toBe(Math.round(1.5 * 1024 ** 2));
    expect(parseByteSize('2 GB')).toBe(2 * 1024 ** 3);
    expect(parseByteSize('1 TB')).toBe(1024 ** 4);
    expect(parseByteSize('512 bytes')).toBe(512);
    expect(parseByteSize('unknown size')).toBeUndefined();
  });
});
