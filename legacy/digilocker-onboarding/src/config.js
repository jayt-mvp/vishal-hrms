const env = process.env;

const port = Number(env.PORT || 3000);
const appBaseUrl = (env.APP_BASE_URL || `http://localhost:${port}`).replace(/\/$/, '');
const mock = (env.DIGILOCKER_MOCK ?? 'true').toLowerCase() === 'true';

export const config = {
  port,
  appBaseUrl,
  isProd: env.NODE_ENV === 'production',
  sessionSecret: env.SESSION_SECRET || 'dev-only-insecure-secret',
  mock,
  digilocker: {
    clientId: mock ? 'MOCK_CLIENT' : env.DIGILOCKER_CLIENT_ID,
    clientSecret: mock ? 'MOCK_SECRET' : env.DIGILOCKER_CLIENT_SECRET,
    redirectUri: env.DIGILOCKER_REDIRECT_URI || `${appBaseUrl}/auth/digilocker/callback`,
    // In mock mode the "provider" is served by this same app under /mock/public
    baseUrl: mock
      ? `${appBaseUrl}/mock/public`
      : (env.DIGILOCKER_BASE_URL || 'https://digilocker.meripehchaan.gov.in/public').replace(/\/$/, ''),
    paths: {
      authorize: env.DIGILOCKER_AUTHORIZE_PATH || '/oauth2/1/authorize',
      token: env.DIGILOCKER_TOKEN_PATH || '/oauth2/2/token',
      user: env.DIGILOCKER_USER_PATH || '/oauth2/1/user',
      issuedFiles: env.DIGILOCKER_ISSUED_FILES_PATH || '/oauth2/2/files/issued',
      file: env.DIGILOCKER_FILE_PATH || '/oauth2/1/file',
      xml: env.DIGILOCKER_XML_PATH || '/oauth2/1/xml',
      eaadhaar: env.DIGILOCKER_EAADHAAR_PATH || '/oauth2/3/xml/eaadhaar',
    },
    extraAuthParams: env.DIGILOCKER_EXTRA_AUTH_PARAMS || '',
  },
};

export function assertConfig() {
  if (config.mock) return;
  const missing = ['clientId', 'clientSecret'].filter((k) => !config.digilocker[k]);
  if (missing.length) {
    throw new Error(
      `DIGILOCKER_MOCK=false but missing: ${missing
        .map((k) => (k === 'clientId' ? 'DIGILOCKER_CLIENT_ID' : 'DIGILOCKER_CLIENT_SECRET'))
        .join(', ')}`,
    );
  }
  if (config.isProd && config.sessionSecret === 'dev-only-insecure-secret') {
    throw new Error('Set SESSION_SECRET in production');
  }
}
