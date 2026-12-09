import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CfnOutput, Duration, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
import type { Construct } from 'constructs';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import { PASSWORD_POLICY, ROLES, ROLE_DESCRIPTIONS, ROLE_LABELS, ROLE_PRECEDENCE } from '@hrms/shared';

const ASSETS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../assets');

export interface AuthStackProps extends StackProps {
  stage: string;
}

/**
 * Cognito only (plan.md 1). Kept in its own stack so sign-in can be deployed and
 * tried before the rest of the system: `npm run deploy:auth`.
 *
 * - No self sign-up: the Super Admin creates every login (Users screen or `npm run auth:create-user`).
 * - One Cognito group per HRMS role; groups reach the API in the ID token (`cognito:groups`).
 * - custom:sites holds the Site HR site list. Only admins can write it (the web client cannot).
 */
export class AuthStack extends Stack {
  readonly userPool: cognito.UserPool;
  readonly webClient: cognito.UserPoolClient;
  /** Managed login host, e.g. vehrms-dev-123456789012.auth.ap-south-1.amazoncognito.com */
  readonly loginDomain: string;

  constructor(scope: Construct, id: string, props: AuthStackProps) {
    super(scope, id, props);
    const isProd = props.stage === 'prod';
    // Where the app runs. Cognito only redirects back to these after sign-in / sign-out.
    // Add the CloudFront URL (or custom domain) in cdk.json "webUrls" after the first full deploy.
    const webUrls = String(this.node.tryGetContext('webUrls') ?? 'http://localhost:5173')
      .split(',')
      .map((u) => u.trim().replace(/\/+$/, ''))
      .filter(Boolean);
    const webUrl = webUrls.find((u) => !u.includes('localhost'));

    this.userPool = new cognito.UserPool(this, 'UserPool', {
      userPoolName: `ve-hrms-${props.stage}`,
      selfSignUpEnabled: false,
      signInAliases: { email: true },
      signInCaseSensitive: false,
      autoVerify: { email: true },
      keepOriginal: { email: true }, // an email change only applies once the new address is verified
      standardAttributes: { email: { required: true, mutable: true }, fullname: { required: true, mutable: true } },
      customAttributes: { sites: new cognito.StringAttribute({ mutable: true, maxLen: 2048 }) },
      passwordPolicy: {
        minLength: PASSWORD_POLICY.minLength,
        requireDigits: PASSWORD_POLICY.requireDigits,
        requireLowercase: PASSWORD_POLICY.requireLowercase,
        requireUppercase: PASSWORD_POLICY.requireUppercase,
        requireSymbols: PASSWORD_POLICY.requireSymbols,
        tempPasswordValidity: Duration.days(PASSWORD_POLICY.tempPasswordValidityDays),
      },
      mfa: cognito.Mfa.OPTIONAL,
      mfaSecondFactor: { sms: false, otp: true },
      accountRecovery: cognito.AccountRecovery.EMAIL_ONLY,
      featurePlan: cognito.FeaturePlan.ESSENTIALS, // needed for the managed login page; 10,000 MAU free
      userInvitation: {
        emailSubject: 'Your VE HRMS login',
        emailBody: [
          'Hello,',
          '<br><br>A VE HRMS account has been created for you.',
          '<br>Email: {username}',
          '<br>Temporary password: {####}',
          webUrl ? `<br>Sign in at: <a href="${webUrl}">${webUrl}</a>` : '',
          `<br><br>You will be asked to choose your own password. The temporary password expires in ${PASSWORD_POLICY.tempPasswordValidityDays} days.`,
        ].join(''),
      },
      userVerification: {
        emailSubject: 'Your VE HRMS verification code',
        emailBody: 'Your VE HRMS verification code is {####}',
        emailStyle: cognito.VerificationEmailStyle.CODE,
      },
      // Cognito's built-in sender allows ~50 emails/day. For production, verify a domain in SES and use:
      // email: cognito.UserPoolEmail.withSES({ fromEmail: 'hrms@yourdomain', sesRegion: 'ap-south-1' }),
      deletionProtection: isProd,
      removalPolicy: RemovalPolicy.RETAIN,
    });

    for (const role of ROLES) {
      new cognito.CfnUserPoolGroup(this, `Group${role}`, {
        userPoolId: this.userPool.userPoolId,
        groupName: role,
        description: `${ROLE_LABELS[role]} – ${ROLE_DESCRIPTIONS[role]}`,
        precedence: ROLE_PRECEDENCE[role],
      });
    }

    this.webClient = this.userPool.addClient('WebClient', {
      userPoolClientName: 'web',
      // Sign-in happens on Cognito's managed login page (authorization code + PKCE).
      // userSrp is listed only so Cognito doesn't fall back to its default flows (which include custom auth).
      authFlows: { userSrp: true },
      oAuth: {
        flows: { authorizationCodeGrant: true },
        scopes: [
          cognito.OAuthScope.OPENID, // ID token with groups + custom:sites
          cognito.OAuthScope.EMAIL,
          cognito.OAuthScope.PROFILE,
          cognito.OAuthScope.COGNITO_ADMIN, // lets the user change their own password / set up MFA in the app
        ],
        // app routes: /auth/callback finishes sign-in, /signed-out follows sign-out
        callbackUrls: webUrls.map((u) => `${u}/auth/callback`),
        logoutUrls: webUrls.map((u) => `${u}/signed-out`),
      },
      supportedIdentityProviders: [cognito.UserPoolClientIdentityProvider.COGNITO],
      generateSecret: false,
      preventUserExistenceErrors: true,
      enableTokenRevocation: true,
      idTokenValidity: Duration.hours(1),
      accessTokenValidity: Duration.hours(1),
      refreshTokenValidity: Duration.hours(12), // one working day, then sign in again
      readAttributes: new cognito.ClientAttributes()
        .withStandardAttributes({ email: true, emailVerified: true, fullname: true })
        .withCustomAttributes('sites'),
      // Cognito requires the client to be able to write every required attribute (email, name).
      // custom:sites is left out, so users can never change their own site list. The app has no
      // email-change screen, and keepOriginal means a changed email only applies once verified.
      writeAttributes: new cognito.ClientAttributes().withStandardAttributes({ email: true, fullname: true }),
    });

    // ---------- Managed login page (sign in, forgot password, first-login new password, MFA) ----------
    // Self sign-up is off, so the page has no "Sign up" link: logins come from the Super Admin.
    const domain = this.userPool.addDomain('LoginDomain', {
      // must be unique in the region; may not contain "aws", "amazon" or "cognito"
      cognitoDomain: { domainPrefix: `vehrms-${props.stage}-${this.account}` },
      managedLoginVersion: cognito.ManagedLoginVersion.NEWER_MANAGED_LOGIN,
    });
    // VE look for the Cognito pages: logo on the form, navy buttons/links, the app's page colour.
    // Cognito merges these with its defaults (PATCH model); colours are RRGGBBAA without '#'.
    const navy = '14407bff';
    const navyDeep = '0f3363ff';
    new cognito.CfnManagedLoginBranding(this, 'LoginBranding', {
      userPoolId: this.userPool.userPoolId,
      clientId: this.webClient.userPoolClientId,
      useCognitoProvidedValues: false,
      settings: {
        categories: { global: { colorSchemeMode: 'LIGHT' } },
        componentClasses: {
          buttons: { borderRadius: 8.0 },
          link: { lightMode: { defaults: { textColor: navy }, hover: { textColor: navyDeep } } },
          focusState: { lightMode: { borderColor: navy } },
        },
        components: {
          primaryButton: {
            lightMode: {
              defaults: { backgroundColor: navy, textColor: 'ffffffff' },
              hover: { backgroundColor: navyDeep, textColor: 'ffffffff' },
            },
          },
          pageBackground: { lightMode: { color: 'f5f7fbff' }, image: { enabled: false } },
          form: {
            borderRadius: 12.0,
            lightMode: { backgroundColor: 'ffffffff', borderColor: 'dde3edff' },
            logo: { enabled: true, formInclusion: 'IN', location: 'CENTER', position: 'TOP' },
          },
        },
      },
      assets: [
        {
          category: 'FORM_LOGO',
          colorMode: 'LIGHT',
          extension: 'SVG',
          bytes: fs.readFileSync(path.join(ASSETS, 'login-logo.svg')).toString('base64'),
        },
      ],
    });
    this.loginDomain = `${domain.domainName}.auth.${this.region}.amazoncognito.com`;

    new CfnOutput(this, 'UserPoolId', { value: this.userPool.userPoolId });
    new CfnOutput(this, 'LoginDomain', { value: this.loginDomain });
    new CfnOutput(this, 'CallbackUrls', { value: webUrls.join(', ') });
    new CfnOutput(this, 'UserPoolClientId', { value: this.webClient.userPoolClientId });
    new CfnOutput(this, 'Region', { value: this.region });
  }
}
