import { describe, expect, it, vi } from 'vitest';
import type { LandingConfig } from '../config';
import {
  detectUserPlatform,
  fetchLatestRelease,
  matchReleaseAssets,
  type GitHubReleaseAsset,
} from './releases';

function makeConfig(overrides: Partial<LandingConfig> = {}): LandingConfig {
  return {
    githubOwner: 'mcsilk7',
    githubRepo: 'Sonus',
    aurPackage: 'sonus-bin',
    webTvUrl: '',
    githubRepoUrl: 'https://github.com/mcsilk7/Sonus',
    githubReleasesLatestUrl: 'https://github.com/mcsilk7/Sonus/releases/latest',
    githubReleasesAllUrl: 'https://github.com/mcsilk7/Sonus/releases',
    githubApiLatestReleaseUrl: 'https://api.github.com/repos/mcsilk7/Sonus/releases/latest',
    isRepoConfigured: true,
    ...overrides,
  };
}

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    removeItem: (k: string) => {
      map.delete(k);
    },
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
  };
}

describe('matchReleaseAssets', () => {
  it('matches all platform assets and prefers Windows installer over portable', () => {
    const assets: GitHubReleaseAsset[] = [
      {
        name: 'Sonus 2.0.0.exe',
        browser_download_url: 'https://example.com/Sonus-portable.exe',
        size: 85_000_000,
      },
      {
        name: 'Sonus Setup 2.0.0.exe',
        browser_download_url: 'https://example.com/Sonus-Setup.exe',
        size: 88_000_000,
      },
      {
        name: 'sonus-2.0.0-linux-x64.pacman',
        browser_download_url: 'https://example.com/sonus.pacman',
        size: 92_000_000,
      },
      {
        name: 'sonus-2.0.0-linux-x64.tar.gz',
        browser_download_url: 'https://example.com/sonus.tar.gz',
        size: 94_000_000,
      },
      {
        name: 'sonus-2.0.0-linux-x64.AppImage',
        browser_download_url: 'https://example.com/sonus.AppImage',
        size: 96_000_000,
      },
      {
        name: 'Sonus-android.apk',
        browser_download_url: 'https://example.com/Sonus-android.apk',
        size: 38_000_000,
      },
      {
        name: 'sonus-tv-2.0.0.apk',
        browser_download_url: 'https://example.com/sonus-tv.apk',
        size: 32_000_000,
      },
      {
        name: 'SHA256SUMS.txt',
        browser_download_url: 'https://example.com/SHA256SUMS.txt',
        size: 1_200,
      },
    ];

    const matched = matchReleaseAssets(assets);

    expect(matched.windowsInstaller?.name).toBe('Sonus Setup 2.0.0.exe');
    expect(matched.archPacman?.name).toBe('sonus-2.0.0-linux-x64.pacman');
    expect(matched.archTarGz?.name).toBe('sonus-2.0.0-linux-x64.tar.gz');
    expect(matched.linuxAppImage?.name).toBe('sonus-2.0.0-linux-x64.AppImage');
    expect(matched.androidMobileApk?.name).toBe('Sonus-android.apk');
    expect(matched.androidTvApk?.name).toBe('sonus-tv-2.0.0.apk');
    expect(matched.checksums?.name).toBe('SHA256SUMS.txt');
  });

  it('falls back to portable .exe when no explicit installer exists', () => {
    const matched = matchReleaseAssets([
      {
        name: 'Sonus-2.0.0-portable.exe',
        browser_download_url: 'https://example.com/portable.exe',
        size: 80_000_000,
      },
    ]);
    expect(matched.windowsInstaller?.name).toBe('Sonus-2.0.0-portable.exe');
    expect(matched.windowsPortable).toBeNull();
  });
});

describe('detectUserPlatform', () => {
  it('detects Windows, Linux, Android Mobile, Android TV and macOS accurately', () => {
    expect(
      detectUserPlatform({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' })
    ).toBe('windows');
    expect(
      detectUserPlatform({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Firefox/134.0' })
    ).toBe('linux');
    expect(
      detectUserPlatform({ userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) Chrome/131.0' })
    ).toBe('android');
    expect(
      detectUserPlatform({ userAgent: 'Mozilla/5.0 (Linux; Android 12; BRAVIA 4K Android TV)' })
    ).toBe('tv');
    expect(
      detectUserPlatform({ userAgentData: { platform: 'macOS' }, userAgent: '' })
    ).toBe('macos');
  });
});

describe('fetchLatestRelease', () => {
  it('returns immediate unconfigured fallback without calling fetch', async () => {
    const fetchSpy = vi.fn();
    const res = await fetchLatestRelease(makeConfig({ isRepoConfigured: false }), {
      fetchImpl: fetchSpy as unknown as typeof fetch,
      storage: makeMemoryStorage(),
    });
    expect(res.status).toBe('fallback');
    expect(res.fallbackReason).toBe('unconfigured');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('caches successful GitHub release response in localStorage for 15 minutes', async () => {
    const storage = makeMemoryStorage();
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        tag_name: 'v2.0.0',
        name: 'Sonus v2.0.0',
        html_url: 'https://github.com/mcsilk7/Sonus/releases/tag/v2.0.0',
        published_at: '2027-01-02T12:00:00Z',
        assets: [
          {
            name: 'sonus-2.0.0-linux-x64.pacman',
            browser_download_url: 'https://github.com/mcsilk7/Sonus/releases/download/v2.0.0/sonus.pacman',
            size: 90_000_000,
          },
        ],
      }),
    });

    const first = await fetchLatestRelease(makeConfig(), {
      fetchImpl: fetchSpy as unknown as typeof fetch,
      storage,
    });
    expect(first.status).toBe('ok');
    expect(first.version).toBe('v2.0.0');
    expect(first.fromCache).toBe(false);
    expect(first.assets.archPacman?.name).toBe('sonus-2.0.0-linux-x64.pacman');

    const second = await fetchLatestRelease(makeConfig(), {
      fetchImpl: fetchSpy as unknown as typeof fetch,
      storage,
    });
    expect(second.status).toBe('ok');
    expect(second.fromCache).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('handles 404 and 403/429 rate limits gracefully without throwing', async () => {
    const res404 = await fetchLatestRelease(makeConfig(), {
      fetchImpl: vi.fn().mockResolvedValue({ ok: false, status: 404 }) as unknown as typeof fetch,
      storage: makeMemoryStorage(),
    });
    expect(res404.status).toBe('fallback');
    expect(res404.fallbackReason).toBe('not_found');

    const res429 = await fetchLatestRelease(makeConfig(), {
      fetchImpl: vi.fn().mockResolvedValue({ ok: false, status: 429 }) as unknown as typeof fetch,
      storage: makeMemoryStorage(),
    });
    expect(res429.status).toBe('fallback');
    expect(res429.fallbackReason).toBe('rate_limited');
  });
});
