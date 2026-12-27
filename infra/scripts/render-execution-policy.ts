import { writeFileSync, readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadConfig } from '../lib/config.js';

/** Placeholder in iam/cloudformation-execution-policy.json for the hosted zone ID. */
export const HOSTED_ZONE_PLACEHOLDER = '${HOSTED_ZONE_ID}';

const TEMPLATE = fileURLToPath(
  new URL('../iam/cloudformation-execution-policy.json', import.meta.url),
);
const OUTPUT = fileURLToPath(
  new URL('../iam/cloudformation-execution-policy.rendered.json', import.meta.url),
);

/** Render the execution policy with the hosted zone ID from the config file. */
export function renderPolicy(template: string, hostedZoneId: string): string {
  if (!template.includes(HOSTED_ZONE_PLACEHOLDER)) {
    throw new Error(`policy template is missing ${HOSTED_ZONE_PLACEHOLDER}`);
  }
  const rendered = template.split(HOSTED_ZONE_PLACEHOLDER).join(hostedZoneId);
  JSON.parse(rendered);
  return rendered;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const config = loadConfig();
  const rendered = renderPolicy(readFileSync(TEMPLATE, 'utf8'), config.hostedZone.id);
  writeFileSync(OUTPUT, rendered);
  console.log(`wrote ${OUTPUT}`);
}
