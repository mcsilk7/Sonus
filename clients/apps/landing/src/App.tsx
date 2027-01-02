import { useEffect, useMemo, useState } from 'react';
import { LANDING_CONFIG } from './config';
import { ConnectSection } from './components/ConnectSection';
import { DownloadSection } from './components/DownloadSection';
import { FaqSection } from './components/FaqSection';
import { FeaturesSection } from './components/FeaturesSection';
import { Footer } from './components/Footer';
import { HeroSection } from './components/HeroSection';
import { Navbar } from './components/Navbar';
import {
  detectUserPlatform,
  fetchLatestRelease,
  type ReleaseFetchResult,
} from './lib/releases';

export function App() {
  const [release, setRelease] = useState<ReleaseFetchResult | null>(null);
  const [loading, setLoading] = useState(true);
  const detectedPlatform = useMemo(() => detectUserPlatform(), []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void fetchLatestRelease(LANDING_CONFIG)
      .then((res) => {
        if (active) {
          setRelease(res);
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, []);

  const releaseUrl = release?.releaseUrl || LANDING_CONFIG.githubReleasesLatestUrl;

  return (
    <div className="min-h-screen bg-sonus-base text-sonus-text">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-sonus-accent focus:px-4 focus:py-2 focus:text-sm focus:font-bold focus:text-sonus-base"
      >
        Przejdź do treści głównej
      </a>

      <Navbar />

      <main id="main-content">
        <HeroSection version={release?.version ?? null} releaseUrl={releaseUrl} />
        <FeaturesSection />
        <ConnectSection />
        <DownloadSection
          release={release}
          loading={loading}
          detectedPlatform={detectedPlatform}
        />
        <FaqSection />
      </main>

      <Footer version={release?.version ?? null} releaseUrl={releaseUrl} />
    </div>
  );
}
