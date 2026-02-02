/**
 * Shopify POD Automation Service
 *
 * Automates POD product creation for Shopify using:
 * - Airtable as the queue/status table
 * - Google Drive as the asset drop location
 * - Shopify Admin API for product creation
 */

import { loadConfig, validateConfig } from './config.js';
import { createLogger, getLogger } from './logger.js';
import { AirtableService } from './services/airtable.js';
import { GoogleDriveService } from './services/drive.js';
import { ShopifyService } from './services/shopify.js';
import { DriveScannerWorker } from './workers/driveScanner.js';
import { ProductCreatorWorker } from './workers/productCreator.js';

let driveScanner = null;
let productCreator = null;

async function main() {
  console.log('='.repeat(60));
  console.log('Shopify POD Automation Service');
  console.log('='.repeat(60));

  // Load and validate configuration
  let config;
  try {
    config = loadConfig();
    validateConfig(config);
  } catch (error) {
    console.error(`Configuration error: ${error.message}`);
    process.exit(1);
  }

  // Initialize logger
  const logger = createLogger({
    logLevel: config.logLevel,
    logFile: config.logFile,
  });

  logger.info('Service starting', {
    dryRun: config.dryRun,
    pollInterval: config.pollIntervalSeconds,
    maxConcurrency: config.maxConcurrency,
  });

  // Initialize services
  logger.info('Initializing services...');

  // Airtable
  const airtable = new AirtableService(config);
  logger.info('Airtable service initialized');

  // Google Drive
  const drive = new GoogleDriveService(config);
  await drive.initialize();

  // Shopify
  const shopify = new ShopifyService(config);
  const shopifyConnected = await shopify.testConnection();
  if (!shopifyConnected) {
    logger.error('Failed to connect to Shopify - check credentials');
    process.exit(1);
  }

  // Initialize workers
  driveScanner = new DriveScannerWorker(config, drive, airtable);
  productCreator = new ProductCreatorWorker(config, shopify, airtable);

  // Start workers
  logger.info('Starting workers...');
  driveScanner.start();
  productCreator.start();

  // Log stats periodically
  setInterval(() => {
    getLogger().logStats();
  }, 60000); // Every minute

  logger.info('Service is running', {
    mode: config.dryRun ? 'DRY RUN' : 'LIVE',
  });
}

// Graceful shutdown
function shutdown(signal) {
  const logger = getLogger();
  logger.info(`Received ${signal}, shutting down gracefully...`);

  if (driveScanner) driveScanner.stop();
  if (productCreator) productCreator.stop();

  // Log final stats
  logger.logStats();
  logger.info('Service stopped');

  process.exit(0);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

// Handle uncaught errors
process.on('uncaughtException', (error) => {
  const logger = getLogger();
  logger.error('Uncaught exception', {
    error: error.message,
    stack: error.stack,
  });
  shutdown('uncaughtException');
});

process.on('unhandledRejection', (reason, promise) => {
  const logger = getLogger();
  logger.error('Unhandled rejection', {
    reason: reason?.message || String(reason),
    stack: reason?.stack,
  });
});

// Start the service
main().catch((error) => {
  console.error('Fatal error during startup:', error.message);
  process.exit(1);
});
