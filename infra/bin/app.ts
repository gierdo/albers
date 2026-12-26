#!/usr/bin/env node
import { App, Aspects } from 'aws-cdk-lib';
import { AwsSolutionsChecks } from 'cdk-nag';
import { loadConfig } from '../lib/config.js';
import { AlbersStack } from '../lib/albers-stack.js';

// Load and validate configuration before creating any construct.
const config = loadConfig();

const app = new App();
new AlbersStack(app, 'AlbersStack', {
  config,
  env: { region: 'us-east-1' },
});
Aspects.of(app).add(new AwsSolutionsChecks({ verbose: true }));
