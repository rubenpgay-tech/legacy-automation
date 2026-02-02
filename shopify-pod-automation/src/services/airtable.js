/**
 * Airtable service for managing the design queue
 */

import Airtable from 'airtable';
import { getLogger } from '../logger.js';
import { withRetry, isRetryableAirtableError } from '../utils/retry.js';

export class AirtableService {
  constructor(config) {
    this.config = config;
    this.logger = getLogger().child({ service: 'airtable' });

    // Configure Airtable
    Airtable.configure({
      apiKey: config.airtable.pat,
    });

    this.base = Airtable.base(config.airtable.baseId);
    this.table = this.base(config.airtable.tableName);
  }

  /**
   * Find a record by design_id
   * @param {string} designId - The design ID to search for
   * @returns {Promise<Object|null>} - The record or null if not found
   */
  async findByDesignId(designId) {
    return withRetry(
      async () => {
        const records = await this.table.select({
          filterByFormula: `{design_id} = '${designId}'`,
          maxRecords: 1,
        }).firstPage();

        return records.length > 0 ? records[0] : null;
      },
      {
        operation: `findByDesignId(${designId})`,
        shouldRetry: isRetryableAirtableError,
      }
    );
  }

  /**
   * Get records ready for product creation
   * Filter: status="NEW" AND print_file_url != "" AND mockup_file_url != "" AND headline != "" AND shopify_product_id is empty
   * @returns {Promise<Array>} - Array of records ready for listing
   */
  async getRecordsReadyForListing() {
    return withRetry(
      async () => {
        const records = await this.table.select({
          filterByFormula: `AND(
            {status} = 'NEW',
            {print_file_url} != '',
            {mockup_file_url} != '',
            {headline} != '',
            OR({shopify_product_id} = '', {shopify_product_id} = BLANK())
          )`,
        }).all();

        this.logger.debug(`Found ${records.length} records ready for listing`);
        return records;
      },
      {
        operation: 'getRecordsReadyForListing',
        shouldRetry: isRetryableAirtableError,
      }
    );
  }

  /**
   * Update a record's file URL (idempotent - won't overwrite existing)
   * @param {string} recordId - Airtable record ID
   * @param {string} field - Field name (print_file_url, mockup_file_url, motion_file_url)
   * @param {string} url - The URL to set
   * @param {string} currentValue - Current value of the field (for idempotency check)
   * @returns {Promise<Object>} - Updated record
   */
  async updateFileUrl(recordId, field, url, currentValue) {
    // Idempotency: don't overwrite if already set
    if (currentValue && currentValue.trim() !== '') {
      this.logger.debug(`Skipping update for ${field} - already set`, {
        recordId,
        existingUrl: currentValue,
      });
      return null;
    }

    return withRetry(
      async () => {
        const record = await this.table.update(recordId, {
          [field]: url,
        });
        this.logger.info(`Updated ${field}`, { recordId, field, url });
        getLogger().trackAirtableUpdate();
        return record;
      },
      {
        operation: `updateFileUrl(${recordId}, ${field})`,
        shouldRetry: isRetryableAirtableError,
      }
    );
  }

  /**
   * Update record after successful Shopify product creation
   * @param {string} recordId - Airtable record ID
   * @param {Object} shopifyData - Shopify product data
   * @param {string} shopifyData.productId - Shopify product ID
   * @param {string} shopifyData.productUrl - Shopify product URL
   * @returns {Promise<Object>} - Updated record
   */
  async markAsListed(recordId, shopifyData) {
    return withRetry(
      async () => {
        const record = await this.table.update(recordId, {
          status: 'LISTED',
          shopify_product_id: shopifyData.productId,
          shopify_product_url: shopifyData.productUrl,
        });
        this.logger.info('Marked record as LISTED', {
          recordId,
          shopifyProductId: shopifyData.productId,
        });
        getLogger().trackAirtableUpdate();
        return record;
      },
      {
        operation: `markAsListed(${recordId})`,
        shouldRetry: isRetryableAirtableError,
      }
    );
  }

  /**
   * Update record with error status
   * @param {string} recordId - Airtable record ID
   * @param {Error} error - The error that occurred
   * @param {Object} context - Additional context for debugging
   * @returns {Promise<Object>} - Updated record
   */
  async markAsError(recordId, error, context = {}) {
    const errorNote = [
      `Timestamp: ${new Date().toISOString()}`,
      `Error: ${error.message}`,
      `Context: ${JSON.stringify(context, null, 2)}`,
      `Stack: ${error.stack}`,
    ].join('\n\n');

    return withRetry(
      async () => {
        const record = await this.table.update(recordId, {
          status: 'ERROR',
          error_note: errorNote,
        });
        this.logger.error('Marked record as ERROR', {
          recordId,
          error: error.message,
        });
        getLogger().trackAirtableUpdate();
        return record;
      },
      {
        operation: `markAsError(${recordId})`,
        shouldRetry: isRetryableAirtableError,
        maxRetries: 2, // Fewer retries for error marking
      }
    );
  }

  /**
   * Update status to EXPORTED (after files are found in Drive)
   * @param {string} recordId - Airtable record ID
   * @returns {Promise<Object>} - Updated record
   */
  async markAsExported(recordId) {
    return withRetry(
      async () => {
        const record = await this.table.update(recordId, {
          status: 'EXPORTED',
        });
        this.logger.info('Marked record as EXPORTED', { recordId });
        getLogger().trackAirtableUpdate();
        return record;
      },
      {
        operation: `markAsExported(${recordId})`,
        shouldRetry: isRetryableAirtableError,
      }
    );
  }
}
