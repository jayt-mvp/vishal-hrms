/// <reference types="vite/client" />
interface ImportMetaEnv {
  readonly VITE_AUTH_MODE?: 'dev' | 'cognito';
  readonly VITE_COGNITO_USER_POOL_ID?: string;
  readonly VITE_COGNITO_CLIENT_ID?: string;
  /** Storage page (Super Admin): identity pool and documents bucket from the main stack's outputs */
  readonly VITE_COGNITO_IDENTITY_POOL_ID?: string;
  readonly VITE_DOCS_BUCKET?: string;
  readonly VITE_AWS_REGION?: string;
  /** Managed login host, e.g. vehrms-dev-123.auth.ap-south-1.amazoncognito.com */
  readonly VITE_COGNITO_DOMAIN?: string;
  /** Who receives "please create my login" emails from /signup */
  readonly VITE_ACCESS_REQUEST_EMAIL?: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
