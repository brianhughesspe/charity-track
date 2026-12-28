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
  adminEmail: string;
}

export const DEFAULT_ADMIN_EMAIL = 'brian.hughesspe@gmail.com';
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

function defaultPropertyStore(): PropertyStore {
  return PropertiesService.getScriptProperties();
}

function generateRandomHex(bytes = 32): string {
  const chars = '0123456789abcdef';
  let out = '';
  for (let i = 0; i < bytes * 2; i++) {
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
  }
): AppConfig {
  let sessionSecret = props.getProperty('SESSION_SECRET') || '';
  if (!sessionSecret) {
    sessionSecret = generateRandomHex(32);
    props.setProperty('SESSION_SECRET', sessionSecret);
  }

  const rawAllow = props.getProperty('ALLOW_SIGNUPS');
  const allowSignups = rawAllow === null ? true : rawAllow.toLowerCase() !== 'false';

  const appUrl = (props.getProperty('APP_URL') || getServiceUrl()).trim();
  const adminEmail = (props.getProperty('ADMIN_EMAIL') || DEFAULT_ADMIN_EMAIL).trim().toLowerCase();

  return {
    googleClientId: (props.getProperty('GOOGLE_CLIENT_ID') || '').trim(),
    googleClientSecret: (props.getProperty('GOOGLE_CLIENT_SECRET') || '').trim(),
    sessionSecret,
    allowSignups,
    appUrl,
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
