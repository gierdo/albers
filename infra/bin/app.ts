#!/usr/bin/env node
import { App, Aspects } from 'aws-cdk-lib';
import { AwsSolutionsChecks } from 'cdk-nag';
import { loadConfig } from '../lib/config.js';
import { MondrianStack } from '../lib/mondrian-stack.js';

// Load and validate configuration before creating any construct.
const config = loadConfig();

const app = new App();
new MondrianStack(app, 'MondrianStack', {
  config,
  env: { region: 'us-east-1' },
});
Aspects.of(app).add(new AwsSolutionsChecks({ verbose: true }));
