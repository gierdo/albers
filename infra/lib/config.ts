import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'smol-toml';

export interface HostedZoneConfig {
  readonly name: string;
  readonly id: string;
}

export interface SiteConfig {
  readonly subdomain: string;
  readonly domainName: string;
  readonly enableWaf: boolean;
  readonly logRetentionDays: number;
}

export interface InfraConfig {
  readonly hostedZone: HostedZoneConfig;
  readonly site: SiteConfig;
}

const DEFAULT_CONFIG_PATH = fileURLToPath(new URL('../config/prod.toml', import.meta.url));
const HOSTED_ZONE_ID = /^Z[A-Z0-9]{10,32}$/;
const DNS_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** Resolve the config file: ALBERS_CONFIG (relative to cwd) or infra/config/prod.toml. */
export function resolveConfigPath(
  env: NodeJS.ProcessEnv = process.env,
  cwd: string = process.cwd(),
): string {
  const fromEnv = env.ALBERS_CONFIG;
  return fromEnv ? resolve(cwd, fromEnv) : DEFAULT_CONFIG_PATH;
}

export function loadConfig(path: string = resolveConfigPath()): InfraConfig {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    throw new Error(
      `Cannot read Albers config file "${path}": ${errorMessage(error)}. ` +
        'Set ALBERS_CONFIG or create the file (see config/example.toml).',
      { cause: error },
    );
  }
  return parseConfig(text, path);
}

export function parseConfig(text: string, source = '<inline>'): InfraConfig {
  let raw: unknown;
  try {
    raw = parse(text);
  } catch (error) {
    throw new Error(`Invalid TOML in Albers config (${source}): ${errorMessage(error)}`, {
      cause: error,
    });
  }

  const root = asTable(raw, 'root', source);
  onlyKeys(root, ['hosted_zone', 'site'], '', source);

  const zoneTable = asTable(
    required(root, 'hosted_zone', 'hosted_zone', source),
    'hosted_zone',
    source,
  );
  onlyKeys(zoneTable, ['name', 'id'], 'hosted_zone.', source);
  const zoneName = asDnsName(
    asString(required(zoneTable, 'name', 'hosted_zone.name', source), 'hosted_zone.name', source),
    'hosted_zone.name',
    source,
  );
  const zoneId = asString(
    required(zoneTable, 'id', 'hosted_zone.id', source),
    'hosted_zone.id',
    source,
  );
  if (!HOSTED_ZONE_ID.test(zoneId)) {
    fail(source, `"hosted_zone.id" must match ${HOSTED_ZONE_ID.source}, got "${zoneId}"`);
  }

  const siteTable = asTable(required(root, 'site', 'site', source), 'site', source);
  onlyKeys(siteTable, ['subdomain', 'enable_waf', 'log_retention_days'], 'site.', source);
  const subdomain = asDnsLabel(
    asString(required(siteTable, 'subdomain', 'site.subdomain', source), 'site.subdomain', source),
    'site.subdomain',
    source,
  );
  const domainName = `${subdomain}.${zoneName}`;
  if (domainName.length > 253) {
    fail(
      source,
      `derived domain name "${domainName}" is ${domainName.length} characters, the DNS limit is 253`,
    );
  }
  const enableWaf =
    'enable_waf' in siteTable ? asBoolean(siteTable.enable_waf, 'site.enable_waf', source) : false;
  const logRetentionDays =
    'log_retention_days' in siteTable
      ? asInteger(siteTable.log_retention_days, 'site.log_retention_days', source)
      : 30;
  if (logRetentionDays < 1 || logRetentionDays > 365) {
    fail(
      source,
      `"site.log_retention_days" must be an integer between 1 and 365, got ${logRetentionDays}`,
    );
  }

  return {
    hostedZone: { name: zoneName, id: zoneId },
    site: { subdomain, domainName, enableWaf, logRetentionDays },
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function fail(source: string, message: string): never {
  throw new Error(`Invalid Albers config (${source}): ${message}`);
}

function required(
  table: Record<string, unknown>,
  key: string,
  where: string,
  source: string,
): unknown {
  if (!(key in table)) fail(source, `missing required key "${where}"`);
  return table[key];
}

function asTable(value: unknown, key: string, source: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    fail(source, `"${key}" must be a TOML table`);
  }
  return value as Record<string, unknown>;
}

function onlyKeys(
  table: Record<string, unknown>,
  allowed: readonly string[],
  prefix: string,
  source: string,
): void {
  for (const key of Object.keys(table)) {
    if (!allowed.includes(key)) {
      fail(
        source,
        `unknown key "${prefix}${key}" (allowed: ${allowed.map((name) => `${prefix}${name}`).join(', ')})`,
      );
    }
  }
}

function asString(value: unknown, key: string, source: string): string {
  if (typeof value !== 'string') fail(source, `"${key}" must be a string`);
  return value;
}

function asBoolean(value: unknown, key: string, source: string): boolean {
  if (typeof value !== 'boolean') fail(source, `"${key}" must be a boolean`);
  return value;
}

function asInteger(value: unknown, key: string, source: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value))
    fail(source, `"${key}" must be an integer`);
  return value;
}

function asDnsName(value: string, key: string, source: string): string {
  const name = value.endsWith('.') ? value.slice(0, -1) : value;
  if (name.length === 0 || name.length > 253) {
    fail(source, `"${key}" must be a DNS name of 1 to 253 characters, got "${value}"`);
  }
  for (const label of name.split('.')) {
    if (!DNS_LABEL.test(label)) {
      fail(
        source,
        `"${key}" has invalid DNS label "${label}": use lowercase a-z, 0-9 or "-", 1-63 characters, not starting or ending with "-"`,
      );
    }
  }
  return name;
}

function asDnsLabel(value: string, key: string, source: string): string {
  if (!DNS_LABEL.test(value)) {
    fail(
      source,
      `"${key}" must be a single lowercase DNS label (a-z, 0-9, "-", 1-63 characters, not starting or ending with "-"), got "${value}"`,
    );
  }
  return value;
}
