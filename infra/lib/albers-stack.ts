import { Duration, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
import * as acm from 'aws-cdk-lib/aws-certificatemanager';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as route53 from 'aws-cdk-lib/aws-route53';
import * as targets from 'aws-cdk-lib/aws-route53-targets';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as s3deploy from 'aws-cdk-lib/aws-s3-deployment';
import * as wafv2 from 'aws-cdk-lib/aws-wafv2';
import { NagSuppressions } from 'cdk-nag';
import type { Construct } from 'constructs';
import { CSP_ENFORCEMENT, CSP_HEADER_NAME, CSP_POLICY, PERMISSIONS_POLICY } from './csp.js';
import type { InfraConfig } from './config.js';

export interface AlbersStackProps extends StackProps {
  readonly config: InfraConfig;
}

/** Static Albers web app: private S3 origin, CloudFront, ACM and Route 53. */
export class AlbersStack extends Stack {
  constructor(scope: Construct, id: string, props: AlbersStackProps) {
    super(scope, id, props);
    const { config } = props;

    const siteBucket = new s3.Bucket(this, 'SiteBucket', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      encryption: s3.BucketEncryption.S3_MANAGED,
      versioned: true,
      lifecycleRules: [{ noncurrentVersionExpiration: Duration.days(30) }],
      removalPolicy: RemovalPolicy.RETAIN,
    });

    // CloudFront standard logging delivers objects through ACLs, so the log
    // bucket must keep ACL-based object ownership.
    const logBucket = new s3.Bucket(this, 'LogBucket', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      encryption: s3.BucketEncryption.S3_MANAGED,
      objectOwnership: s3.ObjectOwnership.OBJECT_WRITER,
      removalPolicy: RemovalPolicy.RETAIN,
      lifecycleRules: [{ expiration: Duration.days(config.site.logRetentionDays) }],
    });

    const hostedZone = route53.HostedZone.fromHostedZoneAttributes(this, 'HostedZone', {
      hostedZoneId: config.hostedZone.id,
      zoneName: config.hostedZone.name,
    });

    const certificate = new acm.Certificate(this, 'Certificate', {
      domainName: config.site.domainName,
      validation: acm.CertificateValidation.fromDns(hostedZone),
    });

    const responseHeadersPolicy = new cloudfront.ResponseHeadersPolicy(
      this,
      'ResponseHeadersPolicy',
      {
        comment: 'Albers security headers',
        securityHeadersBehavior: {
          contentTypeOptions: { override: true },
          frameOptions: { frameOption: cloudfront.HeadersFrameOption.DENY, override: true },
          referrerPolicy: {
            referrerPolicy: cloudfront.HeadersReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN,
            override: true,
          },
          strictTransportSecurity: {
            accessControlMaxAge: Duration.days(730),
            includeSubdomains: true,
            preload: false,
            override: true,
          },
          ...(CSP_ENFORCEMENT === 'enforce'
            ? { contentSecurityPolicy: { contentSecurityPolicy: CSP_POLICY, override: true } }
            : {}),
        },
        customHeadersBehavior: {
          customHeaders: [
            { header: 'Permissions-Policy', value: PERMISSIONS_POLICY, override: true },
            ...(CSP_ENFORCEMENT === 'report-only'
              ? [{ header: CSP_HEADER_NAME, value: CSP_POLICY, override: true }]
              : []),
          ],
        },
      },
    );

    let webAcl: wafv2.CfnWebACL | undefined;
    if (config.site.enableWaf) {
      webAcl = new wafv2.CfnWebACL(this, 'WebAcl', {
        scope: 'CLOUDFRONT',
        defaultAction: { allow: {} },
        visibilityConfig: {
          cloudWatchMetricsEnabled: true,
          metricName: 'AlbersWebAcl',
          sampledRequestsEnabled: true,
        },
        rules: [
          {
            name: 'AWSManagedRulesCommonRuleSet',
            priority: 1,
            overrideAction: { none: {} },
            statement: {
              managedRuleGroupStatement: {
                name: 'AWSManagedRulesCommonRuleSet',
                vendorName: 'AWS',
              },
            },
            visibilityConfig: {
              cloudWatchMetricsEnabled: true,
              metricName: 'AlbersCommonRuleSet',
              sampledRequestsEnabled: true,
            },
          },
        ],
      });
    }

    const distribution = new cloudfront.Distribution(this, 'Distribution', {
      comment: `Albers - ${config.site.domainName}`,
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(siteBucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
        responseHeadersPolicy,
        allowedMethods: cloudfront.AllowedMethods.ALLOW_GET_HEAD,
        compress: true,
      },
      domainNames: [config.site.domainName],
      certificate,
      minimumProtocolVersion: cloudfront.SecurityPolicyProtocol.TLS_V1_2_2021,
      httpVersion: cloudfront.HttpVersion.HTTP2_AND_3,
      priceClass: cloudfront.PriceClass.PRICE_CLASS_100,
      defaultRootObject: 'index.html',
      enableLogging: true,
      logBucket,
      logFilePrefix: 'cloudfront/',
      webAclId: webAcl?.attrArn,
    });

    const aliasTarget = route53.RecordTarget.fromAlias(new targets.CloudFrontTarget(distribution));
    new route53.ARecord(this, 'SiteAliasA', {
      zone: hostedZone,
      recordName: config.site.domainName,
      target: aliasTarget,
    });
    new route53.AaaaRecord(this, 'SiteAliasAAAA', {
      zone: hostedZone,
      recordName: config.site.domainName,
      target: aliasTarget,
    });

    // Pass A: hashed assets, cached for a year, never pruned.
    const assetsDeployment = new s3deploy.BucketDeployment(this, 'DeployAssets', {
      sources: [s3deploy.Source.asset('../dist')],
      destinationBucket: siteBucket,
      exclude: ['index.html'],
      prune: false,
      cacheControl: [s3deploy.CacheControl.fromString('public,max-age=31536000,immutable')],
    });

    // Pass B: entry page, always revalidated, then invalidated in CloudFront.
    const entryPageDeployment = new s3deploy.BucketDeployment(this, 'DeployEntryPage', {
      sources: [s3deploy.Source.asset('../dist')],
      destinationBucket: siteBucket,
      distribution,
      distributionPaths: ['/', '/index.html'],
      exclude: ['*'],
      include: ['index.html'],
      prune: false,
      cacheControl: [s3deploy.CacheControl.noCache()],
    });
    entryPageDeployment.node.addDependency(assetsDeployment);

    NagSuppressions.addResourceSuppressions(siteBucket, [
      {
        id: 'AwsSolutions-S1',
        reason:
          'The site bucket is a private CloudFront origin with OAC; request logs are captured by CloudFront standard logging in the log bucket.',
      },
    ]);
    NagSuppressions.addResourceSuppressions(logBucket, [
      {
        id: 'AwsSolutions-S1',
        reason:
          'This bucket stores CloudFront access logs; enabling S3 server access logging on it would recursively log log delivery.',
      },
    ]);
    NagSuppressions.addResourceSuppressions(distribution, [
      {
        id: 'AwsSolutions-CFR1',
        reason:
          'Geo restriction is out of scope: the public site intentionally serves all countries.',
      },
      ...(config.site.enableWaf
        ? []
        : [
            {
              id: 'AwsSolutions-CFR2',
              reason:
                'WAF is optional and disabled for this deployment (enable_waf=false); set enable_waf=true to associate the managed common rule set.',
            },
          ]),
    ]);

    // The BucketDeployment singleton Lambda is created by the CDK construct
    // itself, so its role and runtime cannot be configured from here.
    const deploymentSingleton = this.node
      .findAll()
      .find((child) => child.node.id.startsWith('Custom::CDKBucketDeployment'));
    if (deploymentSingleton) {
      const descendants = deploymentSingleton.node.findAll();
      const serviceRole = descendants.find(
        (child): child is iam.CfnRole => child instanceof iam.CfnRole,
      );
      const serviceRolePolicy = descendants.find(
        (child): child is iam.CfnPolicy => child instanceof iam.CfnPolicy,
      );
      const deploymentFunction = descendants.find(
        (child): child is lambda.CfnFunction => child instanceof lambda.CfnFunction,
      );

      if (serviceRole) {
        NagSuppressions.addResourceSuppressions(serviceRole, [
          {
            id: 'AwsSolutions-IAM4',
            reason:
              'The CDK BucketDeployment singleton Lambda uses the AWS managed basic execution role for CloudWatch Logs; the construct does not expose a role override.',
          },
        ]);
      }
      if (serviceRolePolicy) {
        NagSuppressions.addResourceSuppressions(serviceRolePolicy, [
          {
            id: 'AwsSolutions-IAM5',
            reason:
              'The CDK BucketDeployment singleton needs these exact S3 grants to read the asset bundle and write the site bucket, plus the CloudFront invalidation grant; every wildcard produced is enumerated below.',
            appliesTo: [
              { regex: '/^Action::s3:GetObject\\*$/' },
              { regex: '/^Action::s3:GetBucket\\*$/' },
              { regex: '/^Action::s3:List\\*$/' },
              { regex: '/^Action::s3:DeleteObject\\*$/' },
              { regex: '/^Action::s3:Abort\\*$/' },
              { regex: '/^Resource::arn:<AWS::Partition>:s3:::cdk-hnb659fds-assets-[^/]+\\/\\*$/' },
              { regex: '/^Resource::<SiteBucket[A-Z0-9]+\\.Arn>\\/\\*$/' },
              { regex: '/^Resource::\\*$/' },
            ],
          },
        ]);
      }
      if (deploymentFunction) {
        NagSuppressions.addResourceSuppressions(deploymentFunction, [
          {
            id: 'AwsSolutions-L1',
            reason:
              'The runtime belongs to the CDK BucketDeployment singleton and is upgraded by updating aws-cdk-lib.',
          },
        ]);
      }
    }
  }
}
