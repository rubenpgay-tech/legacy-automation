/**
 * Drive Scanner Worker
 * Scans Google Drive folders for new files and updates Airtable with URLs
 */

import { getLogger } from '../logger.js';

export class DriveScannerWorker {
  constructor(config, driveService, airtableService) {
    this.config = config;
    this.drive = driveService;
    this.airtable = airtableService;
    this.logger = getLogger().child({ worker: 'driveScanner' });
    this.isRunning = false;
    this.intervalId = null;
  }

  /**
   * Process a single file: make it public and update Airtable
   * @param {Object} fileInfo - File information from drive scan
   */
  async processFile(fileInfo) {
    const { file, designId, type } = fileInfo;

    this.logger.debug('Processing file', {
      filename: file.name,
      designId,
      type,
    });

    try {
      // Find the corresponding Airtable record
      const record = await this.airtable.findByDesignId(designId);

      if (!record) {
        this.logger.warn('No Airtable record found for design_id', { designId });
        this.drive.markAsProcessed(file.id);
        return;
      }

      // Get the field name and current value
      const fieldName = this.drive.getAirtableFieldForType(type);
      const currentValue = record.get(fieldName);

      // Idempotency check: skip if already set
      if (currentValue && currentValue.trim() !== '') {
        this.logger.debug('Field already has value, skipping', {
          designId,
          fieldName,
          existingUrl: currentValue,
        });
        this.drive.markAsProcessed(file.id);
        return;
      }

      // Dry run mode
      if (this.config.dryRun) {
        this.logger.info('[DRY RUN] Would make file public and update Airtable', {
          filename: file.name,
          designId,
          fieldName,
        });
        this.drive.markAsProcessed(file.id);
        getLogger().trackFileProcessed();
        return;
      }

      // Make the file publicly accessible
      const publicUrl = await this.drive.makeFilePublic(file.id);

      // Update Airtable with the URL
      await this.airtable.updateFileUrl(
        record.id,
        fieldName,
        publicUrl,
        currentValue
      );

      // Mark as processed for idempotency
      this.drive.markAsProcessed(file.id);
      getLogger().trackFileProcessed();

      this.logger.info('File processed successfully', {
        filename: file.name,
        designId,
        fieldName,
        publicUrl,
      });

    } catch (error) {
      this.logger.error('Error processing file', {
        filename: file.name,
        designId,
        error: error.message,
      });
      // Don't mark as processed on error - will retry next scan
    }
  }

  /**
   * Run a single scan cycle
   */
  async runCycle() {
    this.logger.debug('Starting drive scan cycle');

    try {
      // Scan for new files
      const files = await this.drive.scanForNewFiles();

      if (files.length === 0) {
        this.logger.debug('No new files found');
        return;
      }

      this.logger.info(`Found ${files.length} files to process`);

      // Process files with concurrency limit
      const pLimit = (await import('p-limit')).default;
      const limit = pLimit(this.config.maxConcurrency);

      await Promise.all(
        files.map(file => limit(() => this.processFile(file)))
      );

      this.logger.info('Scan cycle complete', {
        filesProcessed: files.length,
      });

    } catch (error) {
      this.logger.error('Error in scan cycle', {
        error: error.message,
        stack: error.stack,
      });
    }
  }

  /**
   * Start the scanner worker
   */
  start() {
    if (this.isRunning) {
      this.logger.warn('Drive scanner already running');
      return;
    }

    this.isRunning = true;
    this.logger.info('Starting drive scanner worker', {
      pollInterval: this.config.pollIntervalSeconds,
    });

    // Run immediately
    this.runCycle();

    // Then run on interval
    this.intervalId = setInterval(
      () => this.runCycle(),
      this.config.pollIntervalSeconds * 1000
    );
  }

  /**
   * Stop the scanner worker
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

    this.logger.info('Drive scanner worker stopped');
  }
}
