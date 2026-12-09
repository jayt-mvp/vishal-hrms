import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CfnOutput, Duration, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
import type { Construct } from 'constructs';
import * as apigw from 'aws-cdk-lib/aws-apigateway';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as events from 'aws-cdk-lib/aws-events';
import * as targets from 'aws-cdk-lib/aws-events-targets';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as kms from 'aws-cdk-lib/aws-kms';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as nodejs from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as s3deploy from 'aws-cdk-lib/aws-s3-deployment';
import { API_ROUTES } from '@hrms/shared';
import { MODULE_TABLES, MODULES, tableName, type ModuleTable, type TableDef } from '../../backend/src/lib/table.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export interface HrmsStackProps extends StackProps {
  stage: string;
  /** From AuthStack – deployed separately so sign-in can be tried first. */
  userPool: cognito.IUserPool;
  webClient: cognito.IUserPoolClient;
  /** Managed login host from AuthStack. */
  loginDomain: string;
}

/** Everything from plan.md section 3 except Cognito (AuthStack): DynamoDB, S3, KMS, Lambda, API Gateway REST, CloudFront, EventBridge. */
export class HrmsStack extends Stack {
  constructor(scope: Construct, id: string, props: HrmsStackProps) {
    super(scope, id, props);
    const isProd = props.stage === 'prod';
    const keep = RemovalPolicy.RETAIN; // HR data is never auto-deleted

    // ---------- Keys ----------
    const piiKey = new kms.Key(this, 'PiiKey', {
      alias: `alias/ve-hrms-${props.stage}-pii`,
      description: 'Encrypts Aadhaar, bank account numbers, device credentials and KYC documents',
      enableKeyRotation: true,
      removalPolicy: keep,
    });
    const hmacKey = new kms.Key(this, 'HmacKey', {
      alias: `alias/ve-hrms-${props.stage}-hmac`,
      description: 'Keyed hash for duplicate detection (Aadhaar / PAN) without storing raw values as keys',
      keySpec: kms.KeySpec.HMAC_256,
      keyUsage: kms.KeyUsage.GENERATE_VERIFY_MAC,
      removalPolicy: keep,
    });

    // ---------- DynamoDB: one table per module (plan.md 3.2; layout in backend/src/lib/table.ts) ----------
    const tablePrefix = `ve-hrms-${props.stage}`;
    const sortKeyOf = (m: ModuleTable) => (MODULE_TABLES[m] as TableDef).sk;
    // The first dev deploy (an older prototype, Nov 2026) had an "AuditTable" of the classic table
    // type; CloudFormation cannot turn it into a TableV2 under the same id, so the audit table gets
    // its own id. The table name (ve-hrms-<stage>-audit) is unchanged.
    const constructIdOf = (m: ModuleTable) => (m === 'audit' ? 'AuditTrailTable' : `${m[0].toUpperCase()}${m.slice(1)}Table`);
    const tables = MODULES.map(
      (m) =>
        new dynamodb.TableV2(this, constructIdOf(m), {
          tableName: tableName(tablePrefix, m),
          partitionKey: { name: MODULE_TABLES[m].pk, type: dynamodb.AttributeType.STRING },
          ...(sortKeyOf(m) ? { sortKey: { name: sortKeyOf(m)!, type: dynamodb.AttributeType.STRING } } : {}),
          billing: dynamodb.Billing.onDemand(),
          pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
          deletionProtection: isProd,
          removalPolicy: keep,
          globalSecondaryIndexes: MODULE_TABLES[m].gsis.map((g) => ({
            indexName: g.name,
            partitionKey: { name: g.pk, type: dynamodb.AttributeType.STRING },
            sortKey: { name: g.sk, type: dynamodb.AttributeType.STRING },
          })),
        }),
    );

    const { userPool, webClient } = props;

    // ---------- Document bucket (private, KMS, versioned) ----------
    const docsBucket = new s3.Bucket(this, 'DocsBucket', {
      encryption: s3.BucketEncryption.KMS,
      encryptionKey: piiKey,
      bucketKeyEnabled: true,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      versioned: true,
      removalPolicy: keep,
      lifecycleRules: [{ noncurrentVersionExpiration: Duration.days(365) }],
      // Browser uploads/downloads documents straight to S3 with presigned URLs (the signature is
      // the access control; CORS only lets the page read the response). The exact CloudFront
      // domain can't be referenced here without a dependency cycle, so use the custom domain
      // from context (-c webOrigins=https://hrms.example.com) or the CloudFront wildcard.
      // Outside prod the local dev server (STORAGE_MODE=s3) uses this bucket too, from localhost.
      // Headers: '*' because the Super Admin's Storage page signs its own requests (identity pool below).
      cors: [
        {
          allowedMethods: [s3.HttpMethods.PUT, s3.HttpMethods.GET, s3.HttpMethods.HEAD],
          allowedOrigins: [
            ...String(this.node.tryGetContext('webOrigins') ?? 'https://*.cloudfront.net').split(','),
            ...(isProd ? [] : ['http://localhost:5173', 'http://localhost:5183']),
          ],
          allowedHeaders: ['*'],
          exposedHeaders: ['ETag'],
          maxAge: 3000,
        },
      ],
    });

    // ---------- Identity pool: Super Admin reads the documents bucket directly (08 Dec 2026) ----------
    // Only a signed-in user in the SUPER_ADMIN group gets AWS keys, and only to list and read the
    // documents bucket (Storage page). Every other login is refused keys (ambiguous → deny), so the
    // app's own checks – Site HR's sites, PII logging – still decide what everyone else sees.
    const identityPool = new cognito.CfnIdentityPool(this, 'AdminIdentityPool', {
      identityPoolName: `ve_hrms_${props.stage}_admin`,
      allowUnauthenticatedIdentities: false,
      allowClassicFlow: false,
      cognitoIdentityProviders: [
        { providerName: `cognito-idp.${this.region}.amazonaws.com/${userPool.userPoolId}`, clientId: webClient.userPoolClientId, serverSideTokenCheck: true },
      ],
    });
    const signedInFromPool = () =>
      new iam.FederatedPrincipal(
        'cognito-identity.amazonaws.com',
        {
          StringEquals: { 'cognito-identity.amazonaws.com:aud': identityPool.ref },
          'ForAnyValue:StringLike': { 'cognito-identity.amazonaws.com:amr': 'authenticated' },
        },
        'sts:AssumeRoleWithWebIdentity',
      );
    const superAdminStorageRole = new iam.Role(this, 'SuperAdminStorageRole', {
      description: 'VE HRMS Super Admin - read-only access to the documents bucket (identity pool)',
      maxSessionDuration: Duration.hours(1),
      assumedBy: signedInFromPool(),
    });
    // Cognito requires a default role; this one has no permissions at all (and the rule below
    // denies keys to anyone who is not a Super Admin, so it is not handed out in practice)
    const noAccessRole = new iam.Role(this, 'IdentityPoolNoAccessRole', {
      description: 'VE HRMS identity pool default - no permissions',
      maxSessionDuration: Duration.hours(1),
      assumedBy: signedInFromPool(),
    });
    docsBucket.grantRead(superAdminStorageRole); // list + get, and kms:Decrypt for the bucket's key
    new cognito.CfnIdentityPoolRoleAttachment(this, 'AdminIdentityPoolRoles', {
      identityPoolId: identityPool.ref,
      roles: { authenticated: noAccessRole.roleArn },
      roleMappings: {
        superAdmin: {
          identityProvider: `cognito-idp.${this.region}.amazonaws.com/${userPool.userPoolId}:${webClient.userPoolClientId}`,
          type: 'Rules',
          ambiguousRoleResolution: 'Deny', // not a Super Admin → no keys
          rulesConfiguration: {
            rules: [{ claim: 'cognito:groups', matchType: 'Contains', value: 'SUPER_ADMIN', roleArn: superAdminStorageRole.roleArn }],
          },
        },
      },
    });

    // ---------- Lambdas ----------
    const commonEnv = {
      TABLE_PREFIX: tablePrefix,
      DOCS_BUCKET: docsBucket.bucketName,
      PII_KMS_KEY_ID: piiKey.keyArn,
      HMAC_KMS_KEY_ID: hmacKey.keyArn,
      AUTH_MODE: 'cognito',
      STORAGE_MODE: 's3',
      CRYPTO_MODE: 'kms',
      USER_POOL_ID: userPool.userPoolId,
      NODE_OPTIONS: '--enable-source-maps',
    };
    const fnDefaults = (name: string): Partial<nodejs.NodejsFunctionProps> => ({
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.ARM_64,
      depsLockFilePath: path.join(ROOT, 'package-lock.json'),
      projectRoot: ROOT,
      tracing: lambda.Tracing.ACTIVE,
      logGroup: new logs.LogGroup(this, `${name}Logs`, { retention: logs.RetentionDays.THREE_MONTHS, removalPolicy: RemovalPolicy.DESTROY }),
      bundling: {
        format: nodejs.OutputFormat.ESM,
        target: 'node22',
        sourceMap: true,
        mainFields: ['module', 'main'],
        externalModules: ['@aws-sdk/*'], // provided by the Lambda runtime
        banner: "import { createRequire } from 'module'; const require = createRequire(import.meta.url);",
      },
    });

    const punchSyncFn = new nodejs.NodejsFunction(this, 'PunchSyncFn', {
      ...fnDefaults('PunchSync'),
      entry: path.join(ROOT, 'backend/src/handlers/punchSync.ts'),
      memorySize: 512,
      timeout: Duration.minutes(5),
      environment: commonEnv,
      reservedConcurrentExecutions: 1, // never run two syncs at once
    });

    // Scheduled exits (lib/exits.ts): marks employees Exited on their date of exit
    const exitSweepFn = new nodejs.NodejsFunction(this, 'ExitSweepFn', {
      ...fnDefaults('ExitSweep'),
      entry: path.join(ROOT, 'backend/src/handlers/exitSweep.ts'),
      memorySize: 512,
      timeout: Duration.minutes(5),
      environment: commonEnv,
      reservedConcurrentExecutions: 1, // never two runs at once
    });

    const apiFn = new nodejs.NodejsFunction(this, 'ApiFn', {
      ...fnDefaults('Api'),
      entry: path.join(ROOT, 'backend/src/handlers/api.ts'),
      memorySize: 1024,
      timeout: Duration.seconds(29),
      environment: { ...commonEnv, PUNCH_SYNC_FUNCTION: punchSyncFn.functionName },
    });

    for (const fn of [apiFn, punchSyncFn, exitSweepFn]) {
      for (const t of tables) t.grantReadWriteData(fn);
      piiKey.grantEncryptDecrypt(fn);
      fn.addToRolePolicy(new iam.PolicyStatement({ actions: ['kms:GenerateMac'], resources: [hmacKey.keyArn] }));
    }
    docsBucket.grantReadWrite(apiFn);
    punchSyncFn.grantInvoke(apiFn);
    apiFn.addToRolePolicy(
      new iam.PolicyStatement({
        actions: [
          'cognito-idp:AdminCreateUser',
          'cognito-idp:AdminDeleteUser', // only to roll back a half-created user
          'cognito-idp:AdminUserGlobalSignOut',
          'cognito-idp:AdminGetUser',
          'cognito-idp:AdminUpdateUserAttributes',
          'cognito-idp:AdminAddUserToGroup',
          'cognito-idp:AdminRemoveUserFromGroup',
          'cognito-idp:AdminListGroupsForUser',
          'cognito-idp:AdminDisableUser',
          'cognito-idp:AdminEnableUser',
          'cognito-idp:AdminResetUserPassword',
          'cognito-idp:ListUsers',
          'cognito-idp:ListUsersInGroup',
        ],
        // the pool lives in AuthStack; groups are not separate IAM resources
        resources: [userPool.userPoolArn],
      }),
    );

    // Hourly punch sync (plan.md 2.5)
    new events.Rule(this, 'PunchSyncSchedule', {
      description: 'Pull punches from biometric machines every hour',
      schedule: events.Schedule.rate(Duration.hours(1)),
      targets: [new targets.LambdaFunction(punchSyncFn, { retryAttempts: 2 })],
    });

    // Every 24 hours at 00:05 IST (18:35 UTC): employees whose date of exit is today → Exited
    new events.Rule(this, 'ExitSweepSchedule', {
      description: 'Mark employees Exited on their scheduled date of exit (daily, 00:05 IST)',
      schedule: events.Schedule.cron({ minute: '35', hour: '18' }),
      targets: [new targets.LambdaFunction(exitSweepFn, { retryAttempts: 2 })],
    });

    // ---------- API Gateway REST (plan.md 1.1a option A) ----------
    const api = new apigw.RestApi(this, 'Api', {
      restApiName: `ve-hrms-${props.stage}`,
      endpointTypes: [apigw.EndpointType.REGIONAL],
      deployOptions: {
        stageName: 'prod',
        throttlingRateLimit: 50,
        throttlingBurstLimit: 100,
        tracingEnabled: true,
        metricsEnabled: true,
      },
      cloudWatchRole: false,
    });
    const authorizer = new apigw.CognitoUserPoolsAuthorizer(this, 'Authorizer', { cognitoUserPools: [userPool] });
    // One invoke permission for the whole API (not two per route): with ~100 routes the per-route
    // permissions no longer fit in the function's 20 KB resource policy (08 Dec 2026). Every route
    // still has its own Cognito authorizer check, and the router checks each route's permission.
    const integration = new apigw.LambdaIntegration(apiFn, { proxy: true, scopePermissionToMethod: false });
    // One explicit resource per route from shared/routes.ts (no {proxy+}), so per-route
    // gateway checks (scopes or a Lambda authorizer) can be added later.
    for (const r of API_ROUTES) {
      const resource = api.root.resourceForPath(r.path);
      resource.addMethod(
        r.method,
        integration,
        r.access === 'public'
          ? { authorizationType: apigw.AuthorizationType.NONE }
          : { authorizationType: apigw.AuthorizationType.COGNITO, authorizer },
      );
    }

    // ---------- Web hosting: S3 + CloudFront, /api/* → API Gateway ----------
    const webBucket = new s3.Bucket(this, 'WebBucket', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      encryption: s3.BucketEncryption.S3_MANAGED,
      removalPolicy: RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    // SPA routing without hijacking API errors: rewrite extension-less paths to /index.html
    const spaRewrite = new cloudfront.Function(this, 'SpaRewrite', {
      runtime: cloudfront.FunctionRuntime.JS_2_0,
      code: cloudfront.FunctionCode.fromInline(
        "function handler(event){var r=event.request;if(!r.uri.includes('.')){r.uri='/index.html';}return r;}",
      ),
    });

    const securityHeaders = new cloudfront.ResponseHeadersPolicy(this, 'SecurityHeaders', {
      securityHeadersBehavior: {
        contentTypeOptions: { override: true },
        frameOptions: { frameOption: cloudfront.HeadersFrameOption.DENY, override: true },
        referrerPolicy: { referrerPolicy: cloudfront.HeadersReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN, override: true },
        strictTransportSecurity: { accessControlMaxAge: Duration.days(365), includeSubdomains: true, override: true },
      },
    });

    const distribution = new cloudfront.Distribution(this, 'Web', {
      comment: `VE HRMS ${props.stage}`,
      defaultRootObject: 'index.html',
      priceClass: cloudfront.PriceClass.PRICE_CLASS_200, // includes India edge locations
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(webBucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        responseHeadersPolicy: securityHeaders,
        functionAssociations: [{ function: spaRewrite, eventType: cloudfront.FunctionEventType.VIEWER_REQUEST }],
      },
      additionalBehaviors: {
        '/api/*': {
          origin: new origins.RestApiOrigin(api),
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.HTTPS_ONLY,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
          cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
          originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
          responseHeadersPolicy: securityHeaders,
        },
      },
    });

    // Upload the built SPA + runtime config (Cognito ids are only known after deploy)
    const dist = path.join(ROOT, 'frontend/dist');
    if (fs.existsSync(path.join(dist, 'index.html'))) {
      new s3deploy.BucketDeployment(this, 'DeployWeb', {
        destinationBucket: webBucket,
        sources: [
          s3deploy.Source.asset(dist),
          s3deploy.Source.jsonData('config.json', {
            authMode: 'cognito',
            region: this.region,
            userPoolId: userPool.userPoolId,
            userPoolClientId: webClient.userPoolClientId,
            loginDomain: props.loginDomain,
            stage: props.stage,
            identityPoolId: identityPool.ref,
            docsBucket: docsBucket.bucketName,
          }),
        ],
        distribution,
        distributionPaths: ['/index.html', '/config.json'],
      });
    } else {
      console.warn('[infra] frontend/dist not found – run `npm run build` first to include the web app in the deploy');
    }

    // ---------- Outputs ----------
    new CfnOutput(this, 'WebUrl', { value: `https://${distribution.distributionDomainName}` });
    new CfnOutput(this, 'ApiUrl', { value: api.url });
    new CfnOutput(this, 'UserPoolId', { value: userPool.userPoolId });
    new CfnOutput(this, 'UserPoolClientId', { value: webClient.userPoolClientId });
    new CfnOutput(this, 'TablePrefix', { value: tablePrefix });
    new CfnOutput(this, 'DocsBucketName', { value: docsBucket.bucketName });
    new CfnOutput(this, 'IdentityPoolId', { value: identityPool.ref });
    new CfnOutput(this, 'PiiKeyArn', { value: piiKey.keyArn });
    new CfnOutput(this, 'HmacKeyArn', { value: hmacKey.keyArn });
  }
}
