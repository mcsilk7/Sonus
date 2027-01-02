import { ExternalLink, Github } from 'lucide-react';
import { LANDING_CONFIG, publicAssetUrl } from '../config';

interface FooterProps {
  version: string | null;
  releaseUrl: string;
}

export function Footer({ version, releaseUrl }: FooterProps) {
  return (
    <footer className="bg-sonus-base py-12">
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="flex flex-col items-start justify-between gap-8 md:flex-row md:items-center">
          <div>
            <a href="#" className="inline-flex items-center gap-2.5">
              <img
                src={publicAssetUrl('favicon.svg')}
                alt=""
                width={28}
                height={28}
                className="h-7 w-7 rounded-lg"
              />
              <span className="text-base font-extrabold text-sonus-text">Sonus</span>
              {version && (
                <span className="rounded-full border border-sonus-border bg-sonus-surface px-2 py-0.5 text-[11px] font-semibold text-sonus-muted">
                  {version}
                </span>
              )}
            </a>
            <p className="mt-2.5 max-w-md text-xs leading-relaxed text-sonus-muted">
              Otwarty, self-hosted ekosystem muzyczny: Spring Boot, FastAPI + LAION-CLAP/pgvector,
              Electron (Windows &amp; Arch Linux), React Native oraz Sonus TV.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs font-medium text-sonus-secondary">
            <a href="#funkcje" className="transition hover:text-sonus-text">
              Funkcje
            </a>
            <a href="#connect" className="transition hover:text-sonus-text">
              Connect 2.0
            </a>
            <a href="#pobierz" className="transition hover:text-sonus-text">
              Pobierz
            </a>
            <a href="#faq" className="transition hover:text-sonus-text">
              FAQ
            </a>
            <a
              href={releaseUrl || LANDING_CONFIG.githubReleasesLatestUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 transition hover:text-sonus-text"
            >
              Changelog / Releases
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
            <a
              href={LANDING_CONFIG.githubRepoUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 transition hover:text-sonus-text"
            >
              <Github className="h-3.5 w-3.5" aria-hidden="true" />
              GitHub
            </a>
          </div>
        </div>

        <div className="mt-8 border-t border-sonus-border/50 pt-6 text-xs text-sonus-dim">
          © {new Date().getFullYear()} Sonus · Projekt open-source (self-hosted). Brak śledzenia i
          telemetrii.
        </div>
      </div>
    </footer>
  );
}
