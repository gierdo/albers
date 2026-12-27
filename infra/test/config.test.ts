import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig, parseConfig, resolveConfigPath } from '../lib/config.js';

const VALID = `
[hosted_zone]
name = "example.com"
id = "Z0123456789ABCDEFGHIJ"

[site]
subdomain = "app"
`;

const tempDirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'albers-config-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('parseConfig', () => {
  it('applies defaults and derives the domain', () => {
    expect(parseConfig(VALID)).toEqual({
      hostedZone: { name: 'example.com', id: 'Z0123456789ABCDEFGHIJ' },
      site: {
        subdomain: 'app',
        domainName: 'app.example.com',
        enableWaf: false,
        logRetentionDays: 30,
      },
    });
  });

  it('accepts explicit values and normalizes a trailing dot', () => {
    const config = parseConfig(`
[hosted_zone]
name = "example.com."
id = "Z0123456789ABCDEFGHIJ"

[site]
subdomain = "app"
enable_waf = true
log_retention_days = 365
`);
    expect(config.hostedZone.name).toBe('example.com');
    expect(config.site.domainName).toBe('app.example.com');
    expect(config.site.enableWaf).toBe(true);
    expect(config.site.logRetentionDays).toBe(365);
  });

  it('rejects invalid TOML', () => {
    expect(() => parseConfig('[hosted_zone', 'broken.toml')).toThrow(/Invalid TOML.*broken\.toml/);
  });

  it('rejects unknown keys at every level', () => {
    expect(() => parseConfig(`extra = 1\n${VALID}`)).toThrow(/unknown key "extra"/);
    expect(() =>
      parseConfig(
        VALID.replace(
          'id = "Z0123456789ABCDEFGHIJ"',
          'id = "Z0123456789ABCDEFGHIJ"\nregion = "eu-west-1"',
        ),
      ),
    ).toThrow(/unknown key "hosted_zone\.region"/);
    expect(() => parseConfig(`${VALID}enableWaf = false\n`)).toThrow(
      /unknown key "site\.enableWaf"/,
    );
  });

  it('rejects missing required keys', () => {
    expect(() => parseConfig('[site]\nsubdomain = "app"\n')).toThrow(
      /missing required key "hosted_zone"/,
    );
    expect(() => parseConfig('[hosted_zone]\nname = "example.com"\n')).toThrow(
      /missing required key "hosted_zone\.id"/,
    );
    expect(() =>
      parseConfig('[hosted_zone]\nname = "example.com"\nid = "Z0123456789ABCDEFGHIJ"\n'),
    ).toThrow(/missing required key "site"/);
  });

  it('rejects wrong types', () => {
    expect(() => parseConfig(VALID.replace('name = "example.com"', 'name = 42'))).toThrow(
      /"hosted_zone\.name" must be a string/,
    );
    expect(() => parseConfig(VALID.replace('id = "Z0123456789ABCDEFGHIJ"', 'id = true'))).toThrow(
      /"hosted_zone\.id" must be a string/,
    );
    expect(() => parseConfig(VALID.replace('subdomain = "app"', 'subdomain = ["app"]'))).toThrow(
      /"site\.subdomain" must be a string/,
    );
    expect(() => parseConfig(`${VALID}enable_waf = "true"\n`)).toThrow(
      /"site\.enable_waf" must be a boolean/,
    );
    expect(() => parseConfig(`${VALID}log_retention_days = "30"\n`)).toThrow(
      /"site\.log_retention_days" must be an integer/,
    );
    expect(() => parseConfig(`${VALID}log_retention_days = 30.5\n`)).toThrow(
      /"site\.log_retention_days" must be an integer/,
    );
  });

  it('rejects a malformed hosted zone id', () => {
    expect(() => parseConfig(VALID.replace('Z0123456789ABCDEFGHIJ', 'Z123'))).toThrow(
      /"hosted_zone\.id" must match/,
    );
    expect(() =>
      parseConfig(VALID.replace('Z0123456789ABCDEFGHIJ', 'A0123456789ABCDEFGHIJ')),
    ).toThrow(/"hosted_zone\.id" must match/);
  });

  it('rejects invalid DNS labels', () => {
    expect(() => parseConfig(VALID.replace('example.com', 'Example.com'))).toThrow(
      /invalid DNS label "Example"/,
    );
    expect(() => parseConfig(VALID.replace('example.com', 'example..com'))).toThrow(
      /invalid DNS label ""/,
    );
    expect(() => parseConfig(VALID.replace('subdomain = "app"', 'subdomain = "App"'))).toThrow(
      /"site\.subdomain" must be a single lowercase DNS label/,
    );
    expect(() =>
      parseConfig(VALID.replace('subdomain = "app"', 'subdomain = "app.example.com"')),
    ).toThrow(/"site\.subdomain" must be a single lowercase DNS label/);
    expect(() => parseConfig(VALID.replace('subdomain = "app"', 'subdomain = "-app"'))).toThrow(
      /"site\.subdomain" must be a single lowercase DNS label/,
    );
  });

  it('enforces the 253 character DNS limit on the derived domain name', () => {
    const config = (lastLabel: number): string => `
[hosted_zone]
name = "${['a'.repeat(63), 'b'.repeat(63), 'c'.repeat(63), 'd'.repeat(lastLabel)].join('.')}"
id = "Z0123456789ABCDEFGHIJ"

[site]
subdomain = "app"
`;
    expect(parseConfig(config(57)).site.domainName).toHaveLength(253);
    expect(() => parseConfig(config(58))).toThrow(/is 254 characters, the DNS limit is 253/);
  });

  it('rejects out-of-range log retention', () => {
    expect(() => parseConfig(`${VALID}log_retention_days = 0\n`)).toThrow(
      /between 1 and 365, got 0/,
    );
    expect(() => parseConfig(`${VALID}log_retention_days = 366\n`)).toThrow(
      /between 1 and 365, got 366/,
    );
  });
});

describe('loadConfig', () => {
  it('reads the file at the given path', () => {
    const path = join(tempDir(), 'test.toml');
    writeFileSync(path, VALID);
    expect(loadConfig(path).site.domainName).toBe('app.example.com');
  });

  it('fails with a clear message when the file is missing', () => {
    expect(() => loadConfig(join(tempDir(), 'missing.toml'))).toThrow(
      /Cannot read Albers config file .*missing\.toml/,
    );
  });
});

describe('resolveConfigPath', () => {
  it('uses ALBERS_CONFIG relative to the working directory', () => {
    expect(resolveConfigPath({ ALBERS_CONFIG: 'config/example.toml' }, '/srv/infra')).toBe(
      '/srv/infra/config/example.toml',
    );
  });

  it('falls back to config/prod.toml next to the infra package', () => {
    expect(resolveConfigPath({}, '/srv/infra')).toMatch(/infra\/config\/prod\.toml$/);
  });
});
