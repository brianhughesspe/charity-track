import { withScriptLock, type LockLike } from './sheets';

export interface PropertyStore {
  getProperty(key: string): string | null;
  setProperty(key: string, value: string): void;
}

export interface AppConfig {
  googleClientId: string;
  googleClientSecret: string;
  sessionSecret: string;
  allowSignups: boolean;
  appUrl: string;
  frontendUrl: string;
  adminEmail: string;
}

export const DEFAULT_ADMIN_EMAIL = 'brian.hughesspe@gmail.com';
export const DEFAULT_FRONTEND_URL = 'https://charitytrack.hughesplex.uk';
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

function defaultPropertyStore(): PropertyStore {
  return PropertiesService.getScriptProperties();
}

function generateCryptoSecretHex(): string {
  if (typeof Utilities !== 'undefined' && Utilities.computeDigest && Utilities.getUuid) {
    const seed = `${Utilities.getUuid()}|${Utilities.getUuid()}|${Utilities.getUuid()}|${Date.now()}`;
    const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, seed);
    return bytes
      .map((b) => ((b < 0 ? b + 256 : b) & 0xff).toString(16).padStart(2, '0'))
      .join('');
  }
  // Test-environment fallback only (never reached in GAS V8)
  const chars = '0123456789abcdef';
  let out = '';
  for (let i = 0; i < 64; i++) {
    out += chars[Math.floor(Math.random() * 16)];
  }
  return out;
}

export function getAppConfig(
  props: PropertyStore = defaultPropertyStore(),
  getServiceUrl: () => string = () => {
    try {
      return ScriptApp.getService().getUrl() || '';
    } catch {
      return '';
    }
  },
  getLock?: () => LockLike
): AppConfig {
  let sessionSecret = (props.getProperty('SESSION_SECRET') || '').trim();
  if (!sessionSecret) {
    const lockRunner =
      getLock || (typeof LockService !== 'undefined' ? () => LockService.getScriptLock() : undefined);
    if (lockRunner) {
      sessionSecret = withScriptLock(
        () => {
          const recheck = (props.getProperty('SESSION_SECRET') || '').trim();
          if (recheck) return recheck;
          const created = generateCryptoSecretHex();
          props.setProperty('SESSION_SECRET', created);
          return created;
        },
        10000,
        lockRunner
      );
    } else {
      sessionSecret = generateCryptoSecretHex();
      props.setProperty('SESSION_SECRET', sessionSecret);
    }
  }

  const rawAllow = props.getProperty('ALLOW_SIGNUPS');
  const allowSignups =
    rawAllow === null ? true : rawAllow.trim().toLowerCase() === 'true';

  const appUrl = (props.getProperty('APP_URL') || getServiceUrl()).trim();
  const frontendUrl = (props.getProperty('FRONTEND_URL') || DEFAULT_FRONTEND_URL)
    .trim()
    .replace(/\/+$/, '');
  const adminEmail = (props.getProperty('ADMIN_EMAIL') || DEFAULT_ADMIN_EMAIL)
    .trim()
    .toLowerCase();

  return {
    googleClientId: (props.getProperty('GOOGLE_CLIENT_ID') || '').trim(),
    googleClientSecret: (props.getProperty('GOOGLE_CLIENT_SECRET') || '').trim(),
    sessionSecret,
    allowSignups,
    appUrl,
    frontendUrl,
    adminEmail,
  };
}

export function setAllowSignups(
  enabled: boolean,
  props: PropertyStore = defaultPropertyStore()
): boolean {
  props.setProperty('ALLOW_SIGNUPS', enabled ? 'true' : 'false');
  return enabled;
}
