import { App, Aspects } from 'aws-cdk-lib';
import { Annotations, Match, Template } from 'aws-cdk-lib/assertions';
import { AwsSolutionsChecks } from 'cdk-nag';
import { describe, expect, it } from 'vitest';
import type { InfraConfig } from '../lib/config.js';
import { CSP_POLICY } from '../lib/csp.js';
import { AlbersStack } from '../lib/albers-stack.js';

const CONFIG: InfraConfig = {
  hostedZone: { name: 'example.com', id: 'Z0123456789ABCDEFGHIJ' },
  site: { subdomain: 'app', domainName: 'app.example.com', enableWaf: false, logRetentionDays: 30 },
};

function createStack(
  options: { enableWaf?: boolean; logRetentionDays?: number } = {},
): AlbersStack {
  const app = new App();
  return new AlbersStack(app, 'TestStack', {
    config: {
      hostedZone: CONFIG.hostedZone,
      site: {
        ...CONFIG.site,
        enableWaf: options.enableWaf ?? false,
        logRetentionDays: options.logRetentionDays ?? 30,
      },
    },
    env: { region: 'us-east-1' },
  });
}

interface TemplateResource {
  readonly Properties: Record<string, unknown>;
}

interface DeploymentProperties {
  readonly Prune?: boolean;
  readonly Exclude?: string[];
  readonly Include?: string[];
  readonly SystemMetadata?: Record<string, string>;
  readonly DistributionId?: unknown;
  readonly DistributionPaths?: string[];
}

interface DeploymentResource {
  readonly DependsOn?: string[];
  readonly Properties: DeploymentProperties;
}

describe('AlbersStack', () => {
  it('keeps both buckets private, encrypted and SSL-only', () => {
    const template = Template.fromStack(createStack());
    template.resourcePropertiesCountIs(
      'AWS::S3::Bucket',
      {
        PublicAccessBlockConfiguration: {
          BlockPublicAcls: true,
          BlockPublicPolicy: true,
          IgnorePublicAcls: true,
          RestrictPublicBuckets: true,
        },
        BucketEncryption: {
          ServerSideEncryptionConfiguration: [
            { ServerSideEncryptionByDefault: { SSEAlgorithm: 'AES256' } },
          ],
        },
      },
      2,
    );
    template.resourcePropertiesCountIs(
      'AWS::S3::BucketPolicy',
      {
        PolicyDocument: {
          Statement: Match.arrayWith([
            Match.objectLike({
              Effect: 'Deny',
              Action: 's3:*',
              Condition: { Bool: { 'aws:SecureTransport': 'false' } },
            }),
          ]),
        },
      },
      2,
    );
  });

  it('versions the site bucket and expires noncurrent versions after 30 days', () => {
    const template = Template.fromStack(createStack());
    template.hasResourceProperties('AWS::S3::Bucket', {
      VersioningConfiguration: { Status: 'Enabled' },
      LifecycleConfiguration: {
        Rules: Match.arrayWith([
          Match.objectLike({ NoncurrentVersionExpiration: { NoncurrentDays: 30 } }),
        ]),
      },
    });
  });

  it('expires log objects after the configured retention', () => {
    Template.fromStack(createStack({ logRetentionDays: 7 })).hasResourceProperties(
      'AWS::S3::Bucket',
      {
        LifecycleConfiguration: {
          Rules: Match.arrayWith([Match.objectLike({ ExpirationInDays: 7, Status: 'Enabled' })]),
        },
      },
    );
  });

  it('uses an origin access control for the S3 origin', () => {
    const template = Template.fromStack(createStack());
    template.hasResourceProperties('AWS::CloudFront::OriginAccessControl', {
      OriginAccessControlConfig: {
        OriginAccessControlOriginType: 's3',
        SigningBehavior: 'always',
        SigningProtocol: 'sigv4',
      },
    });
  });

  it('configures the distribution for HTTPS, TLS 1.2, HTTP/2 and HTTP/3, PriceClass_100 and index.html', () => {
    const template = Template.fromStack(createStack());
    template.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: Match.objectLike({
        PriceClass: 'PriceClass_100',
        HttpVersion: 'http2and3',
        DefaultRootObject: 'index.html',
        ViewerCertificate: Match.objectLike({ MinimumProtocolVersion: 'TLSv1.2_2021' }),
        DefaultCacheBehavior: Match.objectLike({ ViewerProtocolPolicy: 'redirect-to-https' }),
      }),
    });
  });

  it('does not rewrite 403/404 responses to index.html', () => {
    const template = Template.fromStack(createStack());
    const distributions: Record<string, TemplateResource> = template.findResources(
      'AWS::CloudFront::Distribution',
    ) as Record<string, TemplateResource>;
    const configs = Object.values(distributions).map(
      (resource) => resource.Properties.DistributionConfig as Record<string, unknown>,
    );
    expect(configs).toHaveLength(1);
    expect(configs[0]?.CustomErrorResponses).toBeUndefined();
  });

  it('sends the security headers, with CSP in report-only mode by default', () => {
    const template = Template.fromStack(createStack());
    template.hasResourceProperties('AWS::CloudFront::ResponseHeadersPolicy', {
      ResponseHeadersPolicyConfig: Match.objectLike({
        SecurityHeadersConfig: Match.objectLike({
          ContentTypeOptions: { Override: true },
          FrameOptions: { FrameOption: 'DENY', Override: true },
          ReferrerPolicy: { ReferrerPolicy: 'strict-origin-when-cross-origin', Override: true },
          StrictTransportSecurity: {
            AccessControlMaxAgeSec: 63072000,
            IncludeSubdomains: true,
            Preload: false,
            Override: true,
          },
        }),
        CustomHeadersConfig: {
          Items: Match.arrayWith([
            {
              Header: 'Permissions-Policy',
              Value: 'camera=(), microphone=(), geolocation=()',
              Override: true,
            },
            {
              Header: 'Content-Security-Policy-Report-Only',
              Value: CSP_POLICY,
              Override: true,
            },
          ]),
        },
      }),
    });
  });

  it('creates A and AAAA alias records for the site and no apex record', () => {
    const template = Template.fromStack(createStack());
    const records: Record<string, { Properties: { Name: string; Type: string } }> =
      template.findResources('AWS::Route53::RecordSet') as Record<
        string,
        { Properties: { Name: string; Type: string } }
      >;
    const values = Object.values(records).map((resource) => ({
      name: resource.Properties.Name,
      type: resource.Properties.Type,
    }));
    expect(values).toHaveLength(2);
    expect(values).toEqual(
      expect.arrayContaining([
        { name: 'app.example.com.', type: 'A' },
        { name: 'app.example.com.', type: 'AAAA' },
      ]),
    );
    expect(values.some((record) => record.name === 'example.com.')).toBe(false);
  });

  it('never grants public access in a bucket policy', () => {
    const template = Template.fromStack(createStack());
    const policies: Record<
      string,
      { Properties: { PolicyDocument: { Statement: Array<Record<string, unknown>> } } }
    > = template.findResources('AWS::S3::BucketPolicy') as Record<
      string,
      { Properties: { PolicyDocument: { Statement: Array<Record<string, unknown>> } } }
    >;
    for (const policy of Object.values(policies)) {
      for (const statement of policy.Properties.PolicyDocument.Statement) {
        if (statement.Effect === 'Allow') {
          expect(statement.Principal).not.toBe('*');
          expect(statement.Principal).not.toEqual({ AWS: '*' });
        }
      }
    }
  });

  it('deploys assets and the entry page in two ordered passes', () => {
    const template = Template.fromStack(createStack());
    const deployments: Record<string, DeploymentResource> = template.findResources(
      'Custom::CDKBucketDeployment',
    ) as Record<string, DeploymentResource>;
    const entries = Object.entries(deployments);
    expect(entries).toHaveLength(2);

    const assets = entries.find(
      ([, resource]) =>
        resource.Properties.Include === undefined &&
        resource.Properties.Exclude?.includes('index.html'),
    );
    const entryPage = entries.find(([, resource]) =>
      resource.Properties.Include?.includes('index.html'),
    );
    if (!assets || !entryPage) throw new Error('expected an assets pass and an entry page pass');

    expect(assets[1].Properties.Prune).toBe(false);
    expect(assets[1].Properties.Exclude).toEqual(['index.html']);
    expect(assets[1].Properties.SystemMetadata?.['cache-control']).toBe(
      'public,max-age=31536000,immutable',
    );
    expect(assets[1].Properties.DistributionId).toBeUndefined();

    expect(entryPage[1].Properties.Prune).toBe(false);
    expect(entryPage[1].Properties.Exclude).toEqual(['*']);
    expect(entryPage[1].Properties.Include).toEqual(['index.html']);
    expect(entryPage[1].Properties.SystemMetadata?.['cache-control']).toBe('no-cache');
    expect(entryPage[1].Properties.DistributionId).toBeDefined();
    expect(entryPage[1].Properties.DistributionPaths).toEqual(['/', '/index.html']);
    expect(entryPage[1].DependsOn ?? []).toContain(assets[0]);
  });

  it('creates no WAF resources by default', () => {
    const template = Template.fromStack(createStack());
    template.resourceCountIs('AWS::WAFv2::WebACL', 0);
  });

  it('creates and associates a CloudFront WAF when enabled', () => {
    const template = Template.fromStack(createStack({ enableWaf: true }));
    template.hasResourceProperties('AWS::WAFv2::WebACL', {
      Scope: 'CLOUDFRONT',
      Rules: Match.arrayWith([
        Match.objectLike({
          Name: 'AWSManagedRulesCommonRuleSet',
          Statement: {
            ManagedRuleGroupStatement: { Name: 'AWSManagedRulesCommonRuleSet', VendorName: 'AWS' },
          },
        }),
      ]),
    });
    template.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: Match.objectLike({ WebACLId: { 'Fn::GetAtt': ['WebAcl', 'Arn'] } }),
    });
  });

  it('reports no cdk-nag AwsSolutions errors', () => {
    const app = new App();
    const stack = new AlbersStack(app, 'NagStack', {
      config: CONFIG,
      env: { region: 'us-east-1' },
    });
    Aspects.of(app).add(new AwsSolutionsChecks());
    Template.fromStack(stack);
    expect(Annotations.fromStack(stack).findError('*', Match.anyValue())).toEqual([]);
  });
});
