import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { HealthRegistry } from '../src/core/health.js';
import { ProviderRuntime } from '../src/core/runtime.js';
import type { Provider } from '../src/types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'src', 'web', 'public');
const APP_JS_PATH = path.join(PUBLIC_DIR, 'app.js');
const STYLES_CSS_PATH = path.join(PUBLIC_DIR, 'styles.css');

const secret = 'web-ui-test-secret-that-is-long-enough-for-signing-1234';
const config = loadConfig({
  NODE_ENV: 'test',
  APP_SECRET: secret,
  PUBLIC_URL: 'https://addon.example.test',
  ENABLE_ACTIVE_HEALTH: 'false',
  HEALTH_REGION: 'test',
  LOG_LEVEL: 'silent',
});

const apps: FastifyInstance[] = [];

afterEach(async () => {
  while (apps.length) await apps.pop()!.close();
});

async function createApp(providers: Provider[] = []) {
  const runtime = new ProviderRuntime({
    config,
    providers,
    health: new HealthRegistry('test'),
  });
  const app = await buildApp({ runtime, config, publicDir: PUBLIC_DIR });
  apps.push(app);
  return { app, runtime };
}

function collectAssetPaths(html: string): string[] {
  const matches = new Set<string>();
  const attrPattern = /\b(?:href|src)=["'](\/assets\/[^"'?#]+)(?:[?#][^"']*)?["']/gi;
  let match: RegExpExecArray | null;
  while ((match = attrPattern.exec(html)) !== null) {
    if (match[1]) matches.add(match[1]);
  }
  return Array.from(matches).sort();
}

describe('Web UI pages, assets, and CSP compliance', () => {
  const pages = ['/', '/configure', '/status'] as const;

  it('serves /, /configure, and /status as 200 HTML with strict CSP headers', async () => {
    const { app } = await createApp();

    for (const route of pages) {
      const res = await app.inject({ url: route });
      expect(res.statusCode, `GET ${route}`).toBe(200);
      expect(res.headers['content-type']).toMatch(/text\/html/i);

      const csp = String(res.headers['content-security-policy'] ?? '');
      expect(csp).toContain("default-src 'self'");
      expect(csp).toContain("script-src 'self'");
      expect(csp).toContain("font-src 'self'");
      expect(csp).toContain("connect-src 'self'");
      expect(csp).toContain("object-src 'none'");
      expect(csp).toContain("frame-ancestors 'none'");
      expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/i);
      expect(csp).not.toMatch(/script-src[^;]*'unsafe-eval'/i);
    }
  });

  it('serves every /assets/* resource referenced in HTML with the right content-type', async () => {
    const { app } = await createApp();
    const allAssets = new Set<string>();

    for (const route of pages) {
      const res = await app.inject({ url: route });
      expect(res.statusCode).toBe(200);
      for (const asset of collectAssetPaths(res.body)) {
        allAssets.add(asset);
      }
    }

    expect(allAssets.has('/assets/styles.css')).toBe(true);
    expect(allAssets.has('/assets/app.js')).toBe(true);
    expect(allAssets.has('/assets/favicon.svg')).toBe(true);
    expect(allAssets.has('/assets/logo.svg')).toBe(true);

    for (const asset of allAssets) {
      const res = await app.inject({ url: asset });
      expect(res.statusCode, `GET ${asset}`).toBe(200);
      const contentType = String(res.headers['content-type'] ?? '');
      if (asset.endsWith('.css')) {
        expect(contentType, asset).toMatch(/text\/css/i);
      } else if (asset.endsWith('.js')) {
        expect(contentType, asset).toMatch(/javascript/i);
      } else if (asset.endsWith('.svg')) {
        expect(contentType, asset).toMatch(/image\/svg\+xml/i);
      }
      expect(res.body.length, `${asset} body non-empty`).toBeGreaterThan(0);
    }
  });

  it('contains no inline <script> blocks or inline event handlers in HTML', async () => {
    const { app } = await createApp();

    for (const route of pages) {
      const res = await app.inject({ url: route });
      const html = res.body;
      const scriptTags = Array.from(html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi));
      expect(scriptTags.length, `${route} should load external app.js`).toBeGreaterThan(0);
      for (const [, attrs = '', body = ''] of scriptTags) {
        expect(attrs, `${route} script tag must have src attribute`).toMatch(/\bsrc=["']\/assets\/[^"']+["']/i);
        expect(body.trim(), `${route} script tag must have empty inline body`).toBe('');
      }
      expect(html, `${route} must not have inline on* handlers`).not.toMatch(/\son[a-z]+\s*=/i);
    }
  });

  it('contains no external CDN or http(s) script, stylesheet, font, or image imports in HTML/CSS', async () => {
    const { app } = await createApp();

    for (const route of pages) {
      const res = await app.inject({ url: route });
      const html = res.body;
      expect(html, `${route} external stylesheet/script/img/link`).not.toMatch(
        /<(?:script|img|link)\b[^>]+(?:src|href)=["']https?:\/\//i,
      );
      expect(html, `${route} inline @import`).not.toMatch(/@import\s+(?:url\()?["']?https?:\/\//i);
    }

    const css = fs.readFileSync(STYLES_CSS_PATH, 'utf8');
    expect(css).not.toMatch(/@import\b/i);
    expect(css).not.toMatch(/url\(\s*["']?https?:\/\//i);
    expect(css).not.toMatch(/@font-face\b/i);
  });

  it('passes node --check syntax verification and avoids unsafe sinks in app.js', () => {
    expect(() => {
      execFileSync(process.execPath, ['--check', APP_JS_PATH], { stdio: 'pipe' });
    }).not.toThrow();

    const source = fs.readFileSync(APP_JS_PATH, 'utf8');
    expect(source).not.toMatch(/\beval\s*\(/);
    expect(source).not.toMatch(/\bnew\s+Function\b/);
    expect(source).not.toMatch(/\binnerHTML\s*=/);
    expect(source).not.toMatch(/\bouterHTML\s*=/);
    expect(source).not.toMatch(/\bdocument\.write\s*\(/);
  });

  it('truthfully reports zero providers on status and provider endpoints', async () => {
    const { app } = await createApp([]);

    const providersRes = await app.inject({ url: '/api/providers' });
    expect(providersRes.statusCode).toBe(200);
    expect(providersRes.json().stats).toEqual({
      total: 0,
      available: 0,
      healthy: 0,
      degraded: 0,
      disabledByHealth: 0,
    });

    const statusRes = await app.inject({ url: '/api/status' });
    expect(statusRes.statusCode).toBe(200);
    expect(statusRes.json().providerCounts).toEqual({
      total: 0,
      available: 0,
      healthy: 0,
      degraded: 0,
      disabledByHealth: 0,
    });

    const readyRes = await app.inject({ url: '/readyz' });
    expect(readyRes.statusCode).toBe(503);
    expect(readyRes.json()).toMatchObject({ status: 'not_ready', reason: 'no_providers_registered' });
  });
});
