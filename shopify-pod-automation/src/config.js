/**
 * Configuration module - loads and validates environment variables
 */

function requireEnv(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function optionalEnv(name, defaultValue) {
  return process.env[name] || defaultValue;
}

function parseBoolean(value) {
  return value === 'true' || value === '1';
}

function parseNumber(value, defaultValue) {
  const num = parseInt(value, 10);
  return isNaN(num) ? defaultValue : num;
}

export function loadConfig() {
  return {
    // Airtable configuration
    airtable: {
      pat: requireEnv('AIRTABLE_PAT'),
      baseId: requireEnv('AIRTABLE_BASE_ID'),
      tableName: optionalEnv('AIRTABLE_TABLE_NAME', 'DesignQueue'),
    },

    // Google Drive configuration
    google: {
      // Can be JSON string or path to file
      serviceAccountJson: requireEnv('GOOGLE_SERVICE_ACCOUNT_JSON'),
      rootFolderId: requireEnv('GOOGLE_DRIVE_ROOT_FOLDER_ID'),
    },

    // Shopify configuration
    shopify: {
      storeDomain: requireEnv('SHOPIFY_STORE_DOMAIN'),
      adminToken: requireEnv('SHOPIFY_ADMIN_TOKEN'),
      apiVersion: optionalEnv('SHOPIFY_API_VERSION', '2025-01'),
      productStatus: optionalEnv('SHOPIFY_PRODUCT_STATUS', 'active'),
    },

    // Worker configuration
    pollIntervalSeconds: parseNumber(optionalEnv('POLL_INTERVAL_SECONDS', '30'), 30),
    maxConcurrency: parseNumber(optionalEnv('MAX_CONCURRENCY', '2'), 2),
    dryRun: parseBoolean(optionalEnv('DRY_RUN', 'false')),

    // Logging
    logLevel: optionalEnv('LOG_LEVEL', 'info'),
    logFile: optionalEnv('LOG_FILE', ''),
  };
}

export function validateConfig(config) {
  const errors = [];

  // Validate Shopify domain format
  if (!config.shopify.storeDomain.includes('.myshopify.com')) {
    errors.push('SHOPIFY_STORE_DOMAIN should be in format: yourstore.myshopify.com');
  }

  // Validate product status
  if (!['active', 'draft'].includes(config.shopify.productStatus)) {
    errors.push('SHOPIFY_PRODUCT_STATUS must be "active" or "draft"');
  }

  // Validate poll interval
  if (config.pollIntervalSeconds < 5) {
    errors.push('POLL_INTERVAL_SECONDS should be at least 5 seconds');
  }

  // Validate concurrency
  if (config.maxConcurrency < 1 || config.maxConcurrency > 10) {
    errors.push('MAX_CONCURRENCY should be between 1 and 10');
  }

  if (errors.length > 0) {
    throw new Error(`Configuration validation failed:\n${errors.join('\n')}`);
  }

  return config;
}
