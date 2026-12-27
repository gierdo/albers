# AWS deployment plan (AWS CDK)

Status: revision 4, addresses review r3 (changes_requested). Pending re-review.

## Goal

Host the static Albers web app (`pnpm build` output in `dist/`) on AWS with
infrastructure defined in code (AWS CDK, TypeScript). Optimize for cost,
maintainability and security. A Route 53 public hosted zone already exists and
is referenced, not created.

## Scope decisions

- Supported hostname: `app.<zone>` only. The zone apex is out of scope. Apex
  hosting needs an alias to CloudFront plus a certificate that covers the apex
  and any redirect host, and is a separate change. The stack must not create
  any record at the apex.
- Single production stage. A second stage would reuse the stack with a different
  `domainName`.
- CI/CD pipeline definition is out of scope; the same two commands apply.

## What is deployed

The app is fully client-side. The build produces:

- `dist/index.html` (no inline scripts)
- `dist/assets/index-*.js` (module script, same origin)
- `dist/assets/sorter.worker-*.js` (Web Worker, same origin)
- `dist/assets/index-*.css`

No runtime server, database, or API. Hosting is therefore a private S3 origin,
CloudFront, Route 53 alias records, and an ACM certificate.

## Architecture

```
user -> Route 53 (A/AAAA alias app.<zone>, existing zone)
     -> CloudFront distribution (HTTPS only, TLS 1.2+, security headers)
          -> S3 bucket (private, Block Public Access, OAC, SSE-S3, versioned)
```

- Region: everything in `us-east-1`. CloudFront requires its ACM certificate in
  `us-east-1`, and one region keeps the stack to one stack.
- Synthesis works offline. The hosted zone is imported with
  `HostedZone.fromHostedZoneAttributes`, not `fromLookup`, so `cdk synth` needs
  no AWS credentials.
- No SPA fallback. The app has no client-side routes. 403 and 404 responses are
  not rewritten to `index.html`; missing objects stay errors.

## Context configuration (validated at startup)

Configuration comes from a TOML file, not CDK context. The path is the
`ALBERS_CONFIG` environment variable (relative to the current directory) when
set, otherwise `infra/config/prod.toml`. `infra/config/example.toml` is the
committed template; real configuration files are gitignored.

```toml
[hosted_zone]
name = "example.com"          # zone name, trailing dot optional and normalized
id = "Z0123456789ABCDEFGHIJ"  # must match ^Z[A-Z0-9]{10,32}$

[site]
subdomain = "app"            # DNS label; the site is <subdomain>.<name>
enable_waf = false           # boolean
log_retention_days = 30      # integer 1..365
```

A typed parser in `infra/lib/config.ts` (using `smol-toml`) runs before any
construct is created and fails fast with a clear message. A missing file, a TOML
parse error, unknown keys, wrong types and invalid values all stop synth.

| Key                       | Type    | Rule                                                                         |
| ------------------------- | ------- | ---------------------------------------------------------------------------- |
| `hosted_zone.name`        | string  | Valid DNS name; trailing dot optional and normalized; lowercase DNS labels   |
| `hosted_zone.id`          | string  | Matches `^Z[A-Z0-9]{10,32}$`                                                 |
| `site.subdomain`          | string  | Single lowercase DNS label; the derived `domainName` is `<subdomain>.<name>` |
| `site.enable_waf`         | boolean | TOML boolean only; `false` is the default when absent                        |
| `site.log_retention_days` | integer | Integer 1 to 365; default 30                                                 |

Missing or malformed values stop synth. The derived `domainName` is always
`<subdomain>.<zoneName>` with the trailing dot removed from the zone name, so it
can never be the zone apex. TOML values are type-checked explicitly, so the
parser never relies on JavaScript truthiness.

## Components

| Component               | Configuration                                                                                                                                                                                                                                           | Reason                                                                             |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| S3 site bucket          | Block Public Access on all four settings, `enforceSSL`, SSE-S3, versioning on, noncurrent versions expire after 30 days, `removalPolicy` RETAIN                                                                                                         | No public read; cheap encryption that meets baseline; object history for recovery  |
| CloudFront distribution | Origin via Origin Access Control (OAC), `viewerProtocolPolicy` redirect-to-https, `minimumProtocolVersion` TLS_V1_2_2021, HTTP/2 and HTTP/3, `priceClass` PriceClass_100, default root object `index.html`                                              | Bucket reachable only through CloudFront; lowest-cost edge tier covering NA and EU |
| Cache policy            | Managed `CachingOptimized` for hashed assets; `index.html` is served with `Cache-Control: no-cache` from the object metadata                                                                                                                            | Hashed assets cached long; entry page always revalidated                           |
| Response headers policy | CSP (see below), HSTS (max-age 2 years, includeSubdomains, no preload), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` denying camera, microphone and geolocation | Security baseline at no extra cost                                                 |
| ACM certificate         | Single name `app.<zone>`, DNS validation against the existing zone, us-east-1                                                                                                                                                                           | Free public certificate, auto-renewing                                             |
| Route 53 records        | A and AAAA alias `app.<zone>` to the distribution                                                                                                                                                                                                       | No extra cost beyond the existing zone                                             |
| Access logs             | CloudFront standard logging to a dedicated log bucket (Block Public Access, SSE-S3, ACL-compatible ownership, expiry per `logRetentionDays`)                                                                                                            | Traceability; storage and request charges apply                                    |

### Two-pass deployment

Both passes use `BucketDeployment` from `../dist`. Pass A uploads the hashed
assets. Pass B uploads the entry page and invalidates the entry paths. Pass B
depends on pass A (`passB.node.addDependency(passA)`).

- Pass A (assets): `exclude: ['index.html']`, `prune: false`, cache control
  `public,max-age=31536000,immutable`, no distribution, so no invalidation.
  Pass A never deletes anything. Old hashed assets remain in the bucket until
  the separate cleanup removes them, so a client still running an older
  `index.html` can load its assets. That protection holds only within the
  retention window of the five most recent release tags (see Risks).
- Pass B (entry page): `exclude: ['*']`, `include: ['index.html']`,
  `prune: false`, cache control `no-cache`, `distribution` set,
  `distributionPaths: ['/', '/index.html']`. The explicit `exclude: ['*']` is
  required because the AWS CLI includes every file unless excluded, so
  `include` alone does not restrict the sync. Both paths are invalidated
  because the root request and the explicit index request can occupy distinct
  cache entries. Pass B runs only after pass A, so the invalidation happens
  after the new index is uploaded and the assets it references exist.

No pass prunes. Hashed assets from each release are small (about 0.5 MB), so
retaining them costs cents per month. Their cleanup is an explicit, separate
maintenance step that is out of scope for this plan. Noncurrent object versions
expire after 30 days, which bounds overwritten-file history.

Tests assert both passes, their order, `exclude` and `include` on pass B,
`prune: false` on both passes, the cache-control values, and the invalidation
paths (see Maintainability).

### Content Security Policy

Derived from the build output, which has no inline script, no eval, no
innerHTML, no external URLs, and no blob workers:

```
default-src 'none';
script-src 'self';
worker-src 'self';
style-src 'self';
img-src 'self';
connect-src 'self';
font-src 'self';
object-src 'none';
base-uri 'none';
form-action 'none';
frame-ancestors 'none'
```

`img-src` is `'self'` because the app renders into canvases and the only object
URL is used for an anchor download, not as an image source.

The CSP string lives in one module (`infra/lib/security-headers.ts`). The
browser validation test imports the same string, so the test and the deployed
header cannot drift.

Rollout:

1. First deployment sends `Content-Security-Policy-Report-Only` with the same
   policy.
2. Release gate: the Playwright CSP test (below) passes, and a manual run on
   the deployed domain shows no `securitypolicyviolation` events.
3. A follow-up deployment switches the header to enforcing
   `Content-Security-Policy`.

### Browser validation (required release gate)

A Playwright test in `tests/e2e/csp.spec.ts` serves `dist/` with the exact CSP
string and the other headers from the shared module, then:

- fails on any console error and on any `securitypolicyviolation` event,
- loads an image through the file input,
- waits for the worker to produce a preview (exercises the worker and blob
  transfer),
- changes the preview size (exercises resizing),
- triggers a save download (exercises the blob object URL),
- asserts the downloaded file is non-empty with the expected signature.

The gate runs before enforcement and before each release that changes CSP,
assets, or worker code.

### Optional (off by default)

- AWS WAF web ACL with the AWS managed common rule set, behind `enableWaf`.
  It has a monthly base fee plus per-rule and per-request charges.
- CloudWatch alarm on CloudFront 5xxErrorRate. Off by default.

## Cost estimate

Pricing reference: AWS public pricing pages as checked for this plan revision
(2026-12). Re-check before deploying; prices and free-tier terms change.

- Route 53 hosted zone: already exists, no change in cost.
- ACM public certificate: no charge.
- CloudFront: the always-free tier covers 1 TB of data transfer out and 10
  million requests per month. This is an aggregate allowance for the account
  under its current eligibility, not a guarantee for one distribution. Usage
  above it is billed.
- CloudFront invalidations: billed per path. The first 1,000 paths per month are
  free under the documented offer. Each deploy invalidates two paths.
- Standard logs: delivered to S3 and billed as S3 storage and requests. Small
  at this traffic, but not zero.
- S3 site bucket: a few MB of storage and few requests.
- `BucketDeployment` helper Lambda: billed per invocation and duration only,
  which is a few cents at most per deploy.
- Expected total at low traffic: a few cents to a few dollars per month, rising
  with traffic and logs.
- Not used to avoid cost: Lambda@Edge, WAF by default, KMS customer keys,
  provisioned capacity, NAT gateways, VPC.

## Security baseline

- The origin is reachable only through CloudFront (OAC with SigV4). The bucket
  policy denies non-TLS requests and grants `s3:GetObject` only to the
  distribution.
- Encryption at rest on all buckets (SSE-S3).
- TLS 1.2 minimum, HSTS, strict CSP, clickjacking and MIME protections.
- `cdk-nag` (AwsSolutions pack) runs as an Aspect during synth and in tests.
  Any unsuppressed finding fails the build. Each suppression has a written
  justification in code.

### Deploy-role boundary

Two roles are involved in every deployment and are scoped separately.

1. Deploy role (the operator's path into the account). `cdk deploy` assumes the
   bootstrap deploy role `cdk-<qualifier>-deploy-role-<account>-us-east-1`. The
   operator principal (SSO permission set or IAM user) may assume only the
   bootstrap deploy, file publishing, and lookup roles. It holds no direct
   permissions on the stack's resources.
2. CloudFormation execution role. The deploy role passes it to CloudFormation,
   and CloudFormation uses it to create, update and delete the stack's
   resources. It is set by `cdk bootstrap --cloudformation-execution-policies
<customer-managed-policy-arn>` and is the one that needs the lifecycle
   permissions below. The bootstrap default (AdministratorAccess) is not used.

Permissions required by the CloudFormation execution role. Every action needs
create, update, describe and delete coverage, since rollback and replacement
exercise all of them:

- CloudFormation: the stack's change set and stack operations, scoped to the
  `AlbersStack` stack ARN.
- IAM: create, update, delete, get and tag roles, and manage their managed
  policy attachments (attach and detach) and inline policies (`iam:PutRolePolicy`,
  `iam:GetRolePolicy`, `iam:DeleteRolePolicy`, `iam:ListRolePolicies`), on roles
  whose names start with the stack prefix (CDK-generated roles for the
  `BucketDeployment` Lambda, log delivery, and custom resources).
  `iam:PassRole` on those same role ARNs, with `iam:PassedToService` limited to
  `lambda.amazonaws.com`, `cloudfront.amazonaws.com` and
  `logs.amazonaws.com` where applicable.
- Lambda: create, update, delete, get, tag and manage the function's
  permissions, for functions with the stack prefix. Event source mappings are
  not used.
- S3: create, configure (public access block, encryption, versioning,
  lifecycle, ownership, bucket policy), delete and read, scoped to the site and
  log bucket names with the stack prefix. Object writes for asset publishing go
  through the bootstrap file publishing role, not the execution role.
- CloudFront: create, update, delete, get and list distributions, origin access
  controls, response headers policies and cache policies, and create
  invalidations. CloudFront resources cannot be scoped by name at creation, so
  these actions use `*` resources.
- ACM: request, describe, tag and delete the certificate for `app.<zone>`.
- Route 53: change record sets only in the hosted zone ARN given in the
  config file, and `route53:GetChange` for change status.
- CloudWatch Logs: create log groups, put retention, and delete log groups with
  the stack prefix.

The deploy role needs only CloudFormation operations on the stack ARN and
`iam:PassRole` on the execution role. Asset upload permissions belong to the
bootstrap file-publishing role, which the operator assumes for `cdk deploy`,
not to the deploy role. The execution-policy JSON is delivered at
`infra/iam/cloudformation-execution-policy.json` and checked by
`infra/test/iam-policy.test.ts` (no wildcard action, no AdministratorAccess
equivalent statement, and at least one action for every service in the
synthesized template). IAM Access Analyzer validation of the policy is still
required at implementation time. The policy scopes S3 to the site and log
bucket name prefixes and Lambda, IAM and CloudWatch Logs to the
`AlbersStack` prefix. The committed template contains the placeholder
`${HOSTED_ZONE_ID}` for the Route 53 hosted zone, not a real zone ID. Operators
generate the customer-managed policy document with `pnpm render-policy`, which
substitutes the zone ID from the config file. The optional WAFv2 WebACL
statement covers the `AlbersStack-*` CloudFront-scope WebACL ARNs and is
used only when `enable_waf = true`; WebACL names are CloudFormation-generated,
so their prefix is inferred and must be confirmed at implementation time. CloudFront and ACM use
`"Resource": "*"` because their create calls cannot be scoped by resource
name. The plan does not claim stack-only scoping, because CloudFront and ACM
creation cannot be limited by name.

## Deployment steps (operator)

1. Configure credentials for the target account (SSO or a profile).
2. Render the execution policy for the configured hosted zone:
   `cd infra && pnpm render-policy` (reads the same config file; writes the
   gitignored `infra/iam/cloudformation-execution-policy.rendered.json`, with
   the zone ID substituted for the `${HOSTED_ZONE_ID}` placeholder). Create the
   customer-managed policy from that rendered file, then run
   `cdk bootstrap aws://<account>/us-east-1 --cloudformation-execution-policies <policy-arn>`,
   once per account. If the stack is renamed, update the `AlbersStack`
   prefixes in the template first.
3. `pnpm build` at the repo root.
4. `cd infra && pnpm exec cdk diff` (with `ALBERS_CONFIG` set or `config/prod.toml` in place)
5. `pnpm exec cdk deploy`
6. Run the deployed-site smoke test (below).

### Deployed-site smoke test

`infra/scripts/smoke.ts <https-origin>` performs these assertions and exits non
zero on any failure:

1. `GET http://app.<zone>/` returns 301 or 308 to `https://app.<zone>/`.
2. `GET https://app.<zone>/` and `GET https://app.<zone>/index.html` return 200
   with `Cache-Control` containing `no-cache`.
3. The `script` and `stylesheet` URLs found in `index.html` return 200 with
   `Cache-Control` containing `immutable` and `max-age=31536000`.
4. The module worker URL referenced by the JS bundle returns 200 with the same
   immutable policy.
5. Responses include `Strict-Transport-Security`, `X-Content-Type-Options`,
   `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, and the active
   CSP header (`Content-Security-Policy-Report-Only` until the rollout step
   switches it).
6. A missing asset such as `/assets/does-not-exist.js` returns 403 or 404 and
   not an HTML body.

## Rollback

- Content: every release is built from a git tag `release/<sha>`. To roll back,
  check out the previous tag, run `pnpm build`, and deploy. The deploy
  re-invalidates `/` and `/index.html` as part of pass B. Assets from the old
  build are re-uploaded by pass A; S3 versioning keeps the replaced objects for
  30 days as a secondary safety net.
- Infrastructure: deploy the previous CDK revision (the git tag contains
  `infra/` too). S3 versioning does not roll back infrastructure.
- Logs and buckets have `RETAIN` removal policies, so a rollback never deletes
  data.

## Maintainability

- Code in `infra/`, a separate pnpm project with its own `package.json` and
  lockfile, so the web app toolchain is unaffected.
- One stack: `AlbersStack`. Typed props. No hard-coded account IDs.
- Tests (vitest in `infra/`, run with `pnpm test`) use the CDK assertions
  module and check: bucket public access block, `enforceSSL`, encryption,
  OAC present, TLS version, response headers policy values, the CSP string,
  the two-pass deployment (order, prune flags, `exclude` and `include`, cache
  control), invalidation paths `/` and `/index.html`, the A and AAAA records,
  absence of apex records, and absence of public bucket policies. Config
  parsing has unit tests for every rule in the table above.
- `cdk-nag` runs in the same test suite.

## Risks and open questions

- The CSP must pass the browser gate before enforcement. If the gate fails, the
  release stays report-only.
- Retaining all hashed assets grows storage with every release. Cleanup is a
  finite retention set: keep the hashed assets referenced by the N most recent
  release tags (N = 5 by default, a constant in the cleanup tool). The tool
  deletes other hashed assets only after confirming the live `index.html` does
  not reference them, and only after the cache has been invalidated. Untagged
  builds are never published, so they need no retention.
- The S3 origin construct API (`S3BucketOrigin.withOriginAccessControl`)
  depends on the installed `aws-cdk-lib` version; verify at implementation.
  Outbound documentation lookups were not available during review, so these
  AWS behaviors are unverified until implementation.
- The `app.<zone>` name must not already be in use.
- Stack creation fails if the hosted zone ID and zone name do not match; the
  config validator checks the suffix relation first, but AWS remains the final
  authority.
