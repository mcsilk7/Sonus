import fs from 'node:fs';
import path from 'node:path';

export interface DesktopPreferences {
  minimizeToTrayOnClose: boolean;
}

const DEFAULT_PREFS: DesktopPreferences = {
  minimizeToTrayOnClose: process.platform === 'linux',
};

export class DesktopPrefsManager {
  private readonly filePath: string;
  private cached: DesktopPreferences = { ...DEFAULT_PREFS };

  constructor(configDir: string) {
    this.filePath = path.join(configDir, 'desktop-prefs.json');
  }

  async load(): Promise<DesktopPreferences> {
    try {
      const raw = await fs.promises.readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<DesktopPreferences>;
      this.cached = {
        minimizeToTrayOnClose:
          typeof parsed.minimizeToTrayOnClose === 'boolean'
            ? parsed.minimizeToTrayOnClose
            : DEFAULT_PREFS.minimizeToTrayOnClose,
      };
    } catch {
      this.cached = { ...DEFAULT_PREFS };
    }
    return { ...this.cached };
  }

  get(): DesktopPreferences {
    return { ...this.cached };
  }

  async update(patch: Partial<DesktopPreferences>): Promise<DesktopPreferences> {
    const next: DesktopPreferences = {
      minimizeToTrayOnClose:
        typeof patch.minimizeToTrayOnClose === 'boolean'
          ? patch.minimizeToTrayOnClose
          : this.cached.minimizeToTrayOnClose,
    };
    this.cached = next;
    try {
      await fs.promises.mkdir(path.dirname(this.filePath), { recursive: true });
      const tmp = `${this.filePath}.tmp`;
      await fs.promises.writeFile(tmp, JSON.stringify(next, null, 2), 'utf8');
      await fs.promises.rename(tmp, this.filePath);
    } catch (err) {
      console.warn('[Sonus] Nie udało się zapisać preferencji desktopowych:', err);
    }
    return { ...next };
  }
}
