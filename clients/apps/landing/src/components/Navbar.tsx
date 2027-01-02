import { useState } from 'react';
import { Download, Github, Menu, X } from 'lucide-react';
import { LANDING_CONFIG, publicAssetUrl } from '../config';

const NAV_LINKS = [
  { href: '#funkcje', label: 'Funkcje' },
  { href: '#connect', label: 'Connect' },
  { href: '#pobierz', label: 'Pobierz' },
  { href: '#faq', label: 'FAQ' },
] as const;

export function Navbar() {
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <header className="sticky top-0 z-40 border-b border-sonus-border/60 bg-sonus-base/85 backdrop-blur-md">
      <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3.5 sm:px-6">
        <a
          href="#"
          className="flex items-center gap-2.5 rounded-lg text-sonus-text transition hover:opacity-90"
        >
          <img
            src={publicAssetUrl('favicon.svg')}
            alt=""
            width={32}
            height={32}
            className="h-8 w-8 rounded-lg shadow-sm"
          />
          <span className="text-lg font-extrabold tracking-tight">Sonus</span>
        </a>

        <nav aria-label="Nawigacja główna" className="hidden items-center gap-7 md:flex">
          {NAV_LINKS.map((link) => (
            <a
              key={link.href}
              href={link.href}
              className="text-sm font-medium text-sonus-secondary transition hover:text-sonus-text"
            >
              {link.label}
            </a>
          ))}
        </nav>

        <div className="hidden items-center gap-2.5 md:flex">
          <a
            href={LANDING_CONFIG.githubRepoUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-full border border-sonus-border bg-sonus-surface px-3.5 py-2 text-xs font-semibold text-sonus-secondary transition hover:border-sonus-dim hover:text-sonus-text"
          >
            <Github className="h-3.5 w-3.5" aria-hidden="true" />
            GitHub
          </a>
          <a
            href="#pobierz"
            className="inline-flex items-center gap-1.5 rounded-full bg-sonus-accent px-4 py-2 text-xs font-bold text-sonus-base transition hover:bg-sonus-accent-hover"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Pobierz
          </a>
        </div>

        <button
          type="button"
          className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-sonus-border bg-sonus-surface text-sonus-text md:hidden"
          aria-expanded={mobileOpen}
          aria-controls="mobile-nav"
          aria-label={mobileOpen ? 'Zamknij menu nawigacji' : 'Otwórz menu nawigacji'}
          onClick={() => setMobileOpen((prev) => !prev)}
        >
          {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </div>

      {mobileOpen && (
        <div
          id="mobile-nav"
          className="border-t border-sonus-border/60 bg-sonus-surface/95 px-4 pb-5 pt-3 md:hidden"
        >
          <nav aria-label="Menu mobilne" className="flex flex-col gap-1">
            {NAV_LINKS.map((link) => (
              <a
                key={link.href}
                href={link.href}
                onClick={() => setMobileOpen(false)}
                className="rounded-xl px-3 py-2.5 text-sm font-medium text-sonus-secondary transition hover:bg-sonus-elevated hover:text-sonus-text"
              >
                {link.label}
              </a>
            ))}
          </nav>
          <div className="mt-3 flex flex-col gap-2 border-t border-sonus-border/50 pt-3">
            <a
              href="#pobierz"
              onClick={() => setMobileOpen(false)}
              className="inline-flex items-center justify-center gap-2 rounded-full bg-sonus-accent px-4 py-2.5 text-sm font-bold text-sonus-base"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              Pobierz Sonusa
            </a>
            <a
              href={LANDING_CONFIG.githubRepoUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-2 rounded-full border border-sonus-border bg-sonus-base px-4 py-2.5 text-sm font-semibold text-sonus-secondary"
            >
              <Github className="h-4 w-4" aria-hidden="true" />
              Repozytorium GitHub
            </a>
          </div>
        </div>
      )}
    </header>
  );
}
