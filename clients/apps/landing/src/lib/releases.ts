import type { LandingConfig } from '../config';

export type UserPlatform = 'windows' | 'linux' | 'android' | 'tv' | 'macos' | 'unknown';

export interface GitHubReleaseAsset {
  name: string;
  browser_download_url: string;
  size: number;
  content_type?: string;
}

export interface GitHubReleasePayload {
  tag_name: string;
  name: string | null;
  html_url: string;
  published_at: string | null;
  body?: string | null;
  assets: GitHubReleaseAsset[];
}

export interface MatchedReleaseAssets {
  windowsInstaller: GitHubReleaseAsset | null;
  windowsPortable: GitHubReleaseAsset | null;
  archPacman: GitHubReleaseAsset | null;
  archTarGz: GitHubReleaseAsset | null;
  linuxAppImage: GitHubReleaseAsset | null;
  androidMobileApk: GitHubReleaseAsset | null;
  androidTvApk: GitHubReleaseAsset | null;
  checksums: GitHubReleaseAsset | null;
}

export type ReleaseFallbackReason =
  | 'unconfigured'
  | 'not_found'
  | 'rate_limited'
  | 'network_error';

export interface ReleaseFetchResult {
  status: 'ok' | 'fallback';
  version: string | null;
  releaseName: string | null;
  publishedAt: string | null;
  releaseUrl: string;
  assets: MatchedReleaseAssets;
  fallbackReason?: ReleaseFallbackReason;
  fromCache?: boolean;
}

export const EMPTY_MATCHED_ASSETS: MatchedReleaseAssets = {
  windowsInstaller: null,
  windowsPortable: null,
  archPacman: null,
  archTarGz: null,
  linuxAppImage: null,
  androidMobileApk: null,
  androidTvApk: null,
  checksums: null,
};

const CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes
const FETCH_TIMEOUT_MS = 6_000;

interface CachedReleaseEntry {
  cachedAt: number;
  payload: GitHubReleasePayload;
}

const TV_NAME_RE = /(?:^|[-_.\s])tv(?:[-_.\s]|$)/i;
const INSTALLER_RE = /(?:setup|installer|nsis)/i;
const PORTABLE_RE = /portable/i;
const CHECKSUM_RE = /(?:sha256sums(?:\.txt)?$|\.sha256(?:sum)?$)/i;

/**
 * Matches GitHub Release assets to Sonus platform download slots.
 * Supports both Etap 24 conventions (`sonus-2.0.0-linux-x64.pacman`, `.tar.gz`, `.AppImage`)
 * and standard Windows / Android / Android TV build filenames.
 */
export function matchReleaseAssets(rawAssets: GitHubReleaseAsset[] | undefined): MatchedReleaseAssets {
  const assets = Array.isArray(rawAssets) ? rawAssets : [];
  const result: MatchedReleaseAssets = { ...EMPTY_MATCHED_ASSETS };

  const exeAssets: GitHubReleaseAsset[] = [];
  const tarGzAssets: GitHubReleaseAsset[] = [];

  for (const asset of assets) {
    if (!asset?.name || !asset.browser_download_url) {
      continue;
    }
    const lower = asset.name.toLowerCase();

    if (CHECKSUM_RE.test(lower)) {
      if (!result.checksums) {
        result.checksums = asset;
      }
      continue;
    }

    if (lower.endsWith('.exe')) {
      exeAssets.push(asset);
      continue;
    }

    if (lower.endsWith('.pacman') || lower.endsWith('.pkg.tar.zst')) {
      if (!result.archPacman) {
        result.archPacman = asset;
      }
      continue;
    }

    if (lower.endsWith('.tar.gz')) {
      tarGzAssets.push(asset);
      continue;
    }

    if (lower.endsWith('.appimage')) {
      if (!result.linuxAppImage) {
        result.linuxAppImage = asset;
      }
      continue;
    }

    if (lower.endsWith('.apk')) {
      if (TV_NAME_RE.test(lower)) {
        if (!result.androidTvApk) {
          result.androidTvApk = asset;
        }
      } else if (!result.androidMobileApk) {
        result.androidMobileApk = asset;
      }
    }
  }

  // Prefer Windows installer (.exe with Setup/Installer/NSIS) over Portable .exe
  if (exeAssets.length > 0) {
    const explicitInstaller = exeAssets.find(
      (a) => INSTALLER_RE.test(a.name) && !PORTABLE_RE.test(a.name)
    );
    const explicitPortable = exeAssets.find((a) => PORTABLE_RE.test(a.name));
    const fallbackExe = exeAssets.find((a) => a !== explicitPortable) ?? exeAssets[0];

    result.windowsInstaller = explicitInstaller ?? fallbackExe ?? null;
    result.windowsPortable =
      explicitPortable && explicitPortable !== result.windowsInstaller ? explicitPortable : null;
  }

  // Prefer Linux-labeled .tar.gz for Arch PKGBUILD
  if (tarGzAssets.length > 0) {
    result.archTarGz =
      tarGzAssets.find((a) => a.name.toLowerCase().includes('linux')) ?? tarGzAssets[0];
  }

  return result;
}

interface NavigatorWithUAData {
  userAgent?: string;
  platform?: string;
  userAgentData?: {
    platform?: string;
    mobile?: boolean;
  };
}

/**
 * Detects the visitor's platform so the download center can highlight a suggested card.
 */
export function detectUserPlatform(nav?: NavigatorWithUAData): UserPlatform {
  const target: NavigatorWithUAData | undefined =
    nav ?? (typeof navigator !== 'undefined' ? (navigator as unknown as NavigatorWithUAData) : undefined);

  if (!target) {
    return 'unknown';
  }

  const ua = (target.userAgent || '').toLowerCase();
  const uaPlatform = (target.userAgentData?.platform || target.platform || '').toLowerCase();

  // Smart TV / Android TV detection first (Android TV UAs also contain "android")
  if (
    /android\s*tv|googletv|aft[a-z0-9]|bravia|smart-tv|smarttv|tizen|web0s|webos|crkey/i.test(ua)
  ) {
    return 'tv';
  }

  if (ua.includes('android') || uaPlatform.includes('android')) {
    return 'android';
  }

  if (uaPlatform.includes('win') || ua.includes('windows')) {
    return 'windows';
  }

  if (uaPlatform.includes('linux') || (ua.includes('linux') && !ua.includes('android'))) {
    return 'linux';
  }

  if (uaPlatform.includes('mac') || ua.includes('macintosh') || ua.includes('mac os')) {
    return 'macos';
  }

  return 'unknown';
}

function cacheKey(config: LandingConfig): string {
  return `sonus.landing.release.v1:${config.githubOwner}/${config.githubRepo}`;
}

function readCachedRelease(config: LandingConfig, storage?: Storage): CachedReleaseEntry | null {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
    if (!store) return null;
    const raw = store.getItem(cacheKey(config));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedReleaseEntry>;
    if (
      typeof parsed.cachedAt === 'number' &&
      parsed.payload &&
      typeof parsed.payload.tag_name === 'string'
    ) {
      return parsed as CachedReleaseEntry;
    }
    return null;
  } catch {
    return null;
  }
}

function writeCachedRelease(
  config: LandingConfig,
  payload: GitHubReleasePayload,
  storage?: Storage
): void {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
    if (!store) return;
    const entry: CachedReleaseEntry = { cachedAt: Date.now(), payload };
    store.setItem(cacheKey(config), JSON.stringify(entry));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

function toSuccessResult(
  payload: GitHubReleasePayload,
  fallbackUrl: string,
  fromCache: boolean
): ReleaseFetchResult {
  return {
    status: 'ok',
    version: payload.tag_name || null,
    releaseName: payload.name || payload.tag_name || null,
    publishedAt: payload.published_at || null,
    releaseUrl: payload.html_url || fallbackUrl,
    assets: matchReleaseAssets(payload.assets),
    fromCache,
  };
}

export interface FetchReleaseOptions {
  fetchImpl?: typeof fetch;
  storage?: Storage;
  now?: () => number;
  timeoutMs?: number;
}

/**
 * Fetches latest GitHub Release metadata with 15-minute localStorage caching,
 * 6-second AbortController timeout, and graceful fallback on API errors / rate limits.
 */
export async function fetchLatestRelease(
  config: LandingConfig,
  options: FetchReleaseOptions = {}
): Promise<ReleaseFetchResult> {
  if (!config.isRepoConfigured) {
    return {
      status: 'fallback',
      version: null,
      releaseName: null,
      publishedAt: null,
      releaseUrl: config.githubReleasesLatestUrl,
      assets: { ...EMPTY_MATCHED_ASSETS },
      fallbackReason: 'unconfigured',
    };
  }

  const now = options.now ?? Date.now;
  const cached = readCachedRelease(config, options.storage);
  if (cached && now() - cached.cachedAt < CACHE_TTL_MS) {
    return toSuccessResult(cached.payload, config.githubReleasesLatestUrl, true);
  }

  const fetchFn = options.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timeoutId = setTimeout(
    () => controller.abort(),
    options.timeoutMs ?? FETCH_TIMEOUT_MS
  );

  try {
    const response = await fetchFn(config.githubApiLatestReleaseUrl, {
      method: 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      // Serve stale cache if GitHub temporarily rate-limits the visitor
      if (cached && (response.status === 403 || response.status === 429)) {
        return toSuccessResult(cached.payload, config.githubReleasesLatestUrl, true);
      }

      const reason: ReleaseFallbackReason =
        response.status === 404
          ? 'not_found'
          : response.status === 403 || response.status === 429
            ? 'rate_limited'
            : 'network_error';

      return {
        status: 'fallback',
        version: null,
        releaseName: null,
        publishedAt: null,
        releaseUrl: config.githubReleasesLatestUrl,
        assets: { ...EMPTY_MATCHED_ASSETS },
        fallbackReason: reason,
      };
    }

    const payload = (await response.json()) as GitHubReleasePayload;
    writeCachedRelease(config, payload, options.storage);
    return toSuccessResult(payload, config.githubReleasesLatestUrl, false);
  } catch {
    if (cached) {
      return toSuccessResult(cached.payload, config.githubReleasesLatestUrl, true);
    }
    return {
      status: 'fallback',
      version: null,
      releaseName: null,
      publishedAt: null,
      releaseUrl: config.githubReleasesLatestUrl,
      assets: { ...EMPTY_MATCHED_ASSETS },
      fallbackReason: 'network_error',
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

export function formatFileSize(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(0)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatPolishDate(isoString?: string | null): string | null {
  if (!isoString) return null;
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat('pl-PL', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(date);
}
