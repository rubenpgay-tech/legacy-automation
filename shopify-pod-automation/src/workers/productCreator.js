/**
 * Product Creator Worker
 * Creates Shopify products from Airtable records that are ready for listing
 */

import { getLogger } from '../logger.js';

export class ProductCreatorWorker {
  constructor(config, shopifyService, airtableService) {
    this.config = config;
    this.shopify = shopifyService;
    this.airtable = airtableService;
    this.logger = getLogger().child({ worker: 'productCreator' });
    this.isRunning = false;
    this.intervalId = null;
    this.processingRecords = new Set(); // Track in-flight records
  }

  /**
   * Process a single Airtable record
   * @param {Object} record - Airtable record
   */
  async processRecord(record) {
    const designId = record.get('design_id');
    const recordId = record.id;

    // Idempotency: check if already processing
    if (this.processingRecords.has(recordId)) {
      this.logger.debug('Record already being processed', { designId });
      return;
    }

    // Idempotency: check if already listed
    const existingProductId = record.get('shopify_product_id');
    const status = record.get('status');

    if (existingProductId || status === 'LISTED') {
      this.logger.debug('Record already listed, skipping', {
        designId,
        existingProductId,
        status,
      });
      return;
    }

    this.processingRecords.add(recordId);

    try {
      const headline = record.get('headline');
      const mockupUrl = record.get('mockup_file_url');
      const printUrl = record.get('print_file_url');

      this.logger.info('Processing record for Shopify product creation', {
        designId,
        headline,
        recordId,
      });

      // Additional validation
      if (!headline || !mockupUrl || !printUrl) {
        this.logger.warn('Record missing required fields', {
          designId,
          hasHeadline: !!headline,
          hasMockupUrl: !!mockupUrl,
          hasPrintUrl: !!printUrl,
        });
        return;
      }

      // Dry run mode
      if (this.config.dryRun) {
        this.logger.info('[DRY RUN] Would create Shopify product', {
          designId,
          headline,
          mockupUrl,
        });
        return;
      }

      // Create the product in Shopify
      const result = await this.shopify.createProduct({
        headline,
        mockupUrl,
        designId,
      });

      // Update Airtable with the result
      await this.airtable.markAsListed(recordId, {
        productId: result.productId,
        productUrl: result.productUrl,
      });

      this.logger.info('Product created and Airtable updated', {
        designId,
        shopifyProductId: result.productId,
        shopifyProductUrl: result.productUrl,
      });

    } catch (error) {
      this.logger.error('Error creating product', {
        designId,
        recordId,
        error: error.message,
      });

      // Update Airtable with error status
      try {
        await this.airtable.markAsError(recordId, error, {
          designId,
          headline: record.get('headline'),
          mockupUrl: record.get('mockup_file_url'),
        });
      } catch (updateError) {
        this.logger.error('Failed to update Airtable error status', {
          designId,
          error: updateError.message,
        });
      }
    } finally {
      this.processingRecords.delete(recordId);
    }
  }

  /**
   * Run a single processing cycle
   */
  async runCycle() {
    this.logger.debug('Starting product creation cycle');

    try {
      // Get records ready for listing
      const records = await this.airtable.getRecordsReadyForListing();

      if (records.length === 0) {
        this.logger.debug('No records ready for listing');
        return;
      }

      this.logger.info(`Found ${records.length} records ready for listing`);

      // Process records with concurrency limit
      const pLimit = (await import('p-limit')).default;
      const limit = pLimit(this.config.maxConcurrency);

      await Promise.all(
        records.map(record => limit(() => this.processRecord(record)))
      );

      this.logger.info('Product creation cycle complete', {
        recordsProcessed: records.length,
      });

    } catch (error) {
      this.logger.error('Error in product creation cycle', {
        error: error.message,
        stack: error.stack,
      });
    }
  }

  /**
   * Start the product creator worker
   */
  start() {
    if (this.isRunning) {
      this.logger.warn('Product creator already running');
      return;
    }

    this.isRunning = true;
    this.logger.info('Starting product creator worker', {
      pollInterval: this.config.pollIntervalSeconds,
    });

    // Run immediately (but with a slight delay to let drive scanner run first)
    setTimeout(() => this.runCycle(), 5000);

    // Then run on interval (offset from drive scanner)
    this.intervalId = setInterval(
      () => this.runCycle(),
      this.config.pollIntervalSeconds * 1000
    );
  }

  /**
   * Stop the product creator worker
   */
  stop() {
    if (!this.isRunning) {
      return;
    }

    this.isRunning = false;
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }

    this.logger.info('Product creator worker stopped');
  }
}
