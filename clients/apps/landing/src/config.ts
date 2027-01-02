export interface LandingConfig {
  githubOwner: string;
  githubRepo: string;
  aurPackage: string;
  webTvUrl: string;
  githubRepoUrl: string;
  githubReleasesLatestUrl: string;
  githubReleasesAllUrl: string;
  githubApiLatestReleaseUrl: string;
  isRepoConfigured: boolean;
}

function readEnv(key: keyof ImportMetaEnv, fallback: string): string {
  const raw = import.meta.env[key];
  if (typeof raw !== 'string') {
    return fallback;
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : fallback;
}

const githubOwner = readEnv('VITE_GITHUB_OWNER', 'YOUR_GITHUB_USER');
const githubRepo = readEnv('VITE_GITHUB_REPO', 'sonus');
const aurPackage = readEnv('VITE_AUR_PACKAGE', 'sonus-bin');
const webTvUrl = readEnv('VITE_WEB_TV_URL', '');

const isPlaceholderOwner =
  !githubOwner ||
  githubOwner.toUpperCase().includes('YOUR_GITHUB') ||
  githubOwner === 'example';

const githubRepoUrl = `https://github.com/${encodeURIComponent(githubOwner)}/${encodeURIComponent(githubRepo)}`;

export const LANDING_CONFIG: LandingConfig = {
  githubOwner,
  githubRepo,
  aurPackage,
  webTvUrl,
  githubRepoUrl,
  githubReleasesLatestUrl: `${githubRepoUrl}/releases/latest`,
  githubReleasesAllUrl: `${githubRepoUrl}/releases`,
  githubApiLatestReleaseUrl: `https://api.github.com/repos/${encodeURIComponent(githubOwner)}/${encodeURIComponent(githubRepo)}/releases/latest`,
  isRepoConfigured: !isPlaceholderOwner && Boolean(githubRepo),
};

/**
 * Resolves a file located in `public/` with full GitHub Pages subpath (`VITE_BASE_PATH`) support.
 */
export function publicAssetUrl(relativePath: string): string {
  const base = import.meta.env.BASE_URL || '/';
  const cleanRel = relativePath.replace(/^\/+/, '');
  return `${base.endsWith('/') ? base : `${base}/`}${cleanRel}`;
}
