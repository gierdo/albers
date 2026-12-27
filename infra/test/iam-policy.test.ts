import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { InfraConfig } from '../lib/config.js';
import { AlbersStack } from '../lib/albers-stack.js';

const CONFIG: InfraConfig = {
  hostedZone: { name: 'example.com', id: 'Z0123456789ABCDEFGHIJ' },
  site: { subdomain: 'app', domainName: 'app.example.com', enableWaf: false, logRetentionDays: 30 },
};

interface PolicyStatement {
  readonly Effect?: string;
  readonly Action?: string | string[];
  readonly Resource?: string | string[];
}

interface PolicyDocument {
  readonly Statement: PolicyStatement[];
}

interface SynthesizedTemplate {
  readonly Resources: Record<string, { readonly Type: string }>;
}

const POLICY = JSON.parse(
  readFileSync(new URL('../iam/cloudformation-execution-policy.json', import.meta.url), 'utf8'),
) as PolicyDocument;

function actions(statement: PolicyStatement): string[] {
  if (statement.Action === undefined) return [];
  return Array.isArray(statement.Action) ? statement.Action : [statement.Action];
}

function resources(statement: PolicyStatement): string[] {
  if (statement.Resource === undefined) return [];
  return Array.isArray(statement.Resource) ? statement.Resource : [statement.Resource];
}

/** CDK resource type to the IAM service prefix its lifecycle actions live under. */
const SERVICE_BY_RESOURCE_TYPE: Record<string, string | undefined> = {
  'AWS::S3::Bucket': 's3',
  'AWS::S3::BucketPolicy': 's3',
  'AWS::CertificateManager::Certificate': 'acm',
  'AWS::CloudFront::ResponseHeadersPolicy': 'cloudfront',
  'AWS::CloudFront::OriginAccessControl': 'cloudfront',
  'AWS::CloudFront::Distribution': 'cloudfront',
  'AWS::Route53::RecordSet': 'route53',
  'AWS::Lambda::LayerVersion': 'lambda',
  'AWS::Lambda::Function': 'lambda',
  'AWS::IAM::Role': 'iam',
  'AWS::IAM::Policy': 'iam',
  'Custom::CDKBucketDeployment': 'lambda',
  'AWS::WAFv2::WebACL': 'wafv2',
  'AWS::CDK::Metadata': undefined,
};

describe('CloudFormation execution policy', () => {
  it('has no wildcard action and no AdministratorAccess equivalent statement', () => {
    const allActions = POLICY.Statement.flatMap(actions);
    expect(allActions).not.toContain('*');
    expect(allActions.filter((action) => action.endsWith(':*'))).toEqual([]);
    const adminLike = POLICY.Statement.filter(
      (statement) =>
        statement.Effect === 'Allow' &&
        actions(statement).includes('*') &&
        resources(statement).includes('*'),
    );
    expect(adminLike).toEqual([]);
  });

  it.each([false, true])(
    'covers every service used by the synthesized template (enableWaf=%s)',
    (enableWaf) => {
      const app = new App();
      const config: InfraConfig = { ...CONFIG, site: { ...CONFIG.site, enableWaf } };
      const stack = new AlbersStack(app, 'PolicyStack', { config, env: { region: 'us-east-1' } });
      const template = Template.fromStack(stack).toJSON() as unknown as SynthesizedTemplate;
      const types = new Set(Object.values(template.Resources).map((resource) => resource.Type));
      expect(types.size).toBeGreaterThan(0);

      const allActions = POLICY.Statement.flatMap(actions).map((action) => action.toLowerCase());
      for (const type of types) {
        expect(
          Object.prototype.hasOwnProperty.call(SERVICE_BY_RESOURCE_TYPE, type),
          `unmapped resource type ${type}`,
        ).toBe(true);
        const service = SERVICE_BY_RESOURCE_TYPE[type];
        if (service === undefined) continue;
        expect(
          allActions.some((action) => action.startsWith(`${service}:`)),
          `no ${service} action covers ${type}`,
        ).toBe(true);
      }
      if (enableWaf) {
        expect(types.has('AWS::WAFv2::WebACL')).toBe(true);
      }
    },
  );
});
