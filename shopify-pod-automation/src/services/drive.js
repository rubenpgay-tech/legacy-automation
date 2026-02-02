/**
 * Google Drive service for scanning and managing assets
 */

import { google } from 'googleapis';
import { readFileSync, existsSync } from 'fs';
import { getLogger } from '../logger.js';
import { withRetry, isRetryableHttpError } from '../utils/retry.js';

// File type patterns
const FILE_PATTERNS = {
  PRINT: /^PRINT_(.+)\.png$/i,
  MOCKUP: /^MOCKUP_(.+)\.png$/i,
  MOTION: /^MOTION_(.+)\.mp4$/i,
};

// Folder names within the root
const FOLDER_NAMES = {
  PRINTS: 'PRINTS',
  MOCKUPS: 'MOCKUPS',
  MOTION: 'MOTION',
};

export class GoogleDriveService {
  constructor(config) {
    this.config = config;
    this.logger = getLogger().child({ service: 'drive' });
    this.drive = null;
    this.folderIds = {};
    this.processedFiles = new Set(); // Track processed files for idempotency
  }

  /**
   * Initialize the Google Drive client
   */
  async initialize() {
    try {
      // Parse service account credentials
      let credentials;
      const jsonInput = this.config.google.serviceAccountJson;

      if (jsonInput.startsWith('{')) {
        // It's a JSON string
        credentials = JSON.parse(jsonInput);
      } else if (existsSync(jsonInput)) {
        // It's a file path
        credentials = JSON.parse(readFileSync(jsonInput, 'utf8'));
      } else {
        throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON must be a JSON string or valid file path');
      }

      // Create auth client
      const auth = new google.auth.GoogleAuth({
        credentials,
        scopes: ['https://www.googleapis.com/auth/drive'],
      });

      this.drive = google.drive({ version: 'v3', auth });

      // Discover folder IDs
      await this.discoverFolders();

      this.logger.info('Google Drive service initialized', {
        folderIds: this.folderIds,
      });
    } catch (error) {
      this.logger.error('Failed to initialize Google Drive service', {
        error: error.message,
      });
      throw error;
    }
  }

  /**
   * Discover the PRINTS, MOCKUPS, and MOTION folder IDs
   */
  async discoverFolders() {
    const rootFolderId = this.config.google.rootFolderId;

    for (const [key, folderName] of Object.entries(FOLDER_NAMES)) {
      try {
        const response = await this.drive.files.list({
          q: `'${rootFolderId}' in parents and name = '${folderName}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
          fields: 'files(id, name)',
          pageSize: 1,
        });

        if (response.data.files && response.data.files.length > 0) {
          this.folderIds[key] = response.data.files[0].id;
          this.logger.debug(`Found folder ${folderName}`, { folderId: this.folderIds[key] });
        } else {
          this.logger.warn(`Folder not found: ${folderName} - will be skipped`);
        }
      } catch (error) {
        this.logger.error(`Error discovering folder ${folderName}`, { error: error.message });
      }
    }
  }

  /**
   * Parse design_id from filename
   * @param {string} filename - The filename to parse
   * @returns {Object|null} - { designId, type } or null if not matching
   */
  parseFilename(filename) {
    for (const [type, pattern] of Object.entries(FILE_PATTERNS)) {
      const match = filename.match(pattern);
      if (match) {
        return {
          designId: match[1],
          type, // 'PRINT', 'MOCKUP', or 'MOTION'
        };
      }
    }
    return null;
  }

  /**
   * List files in a specific folder
   * @param {string} folderId - Google Drive folder ID
   * @returns {Promise<Array>} - Array of file objects
   */
  async listFilesInFolder(folderId) {
    return withRetry(
      async () => {
        const files = [];
        let pageToken = null;

        do {
          const response = await this.drive.files.list({
            q: `'${folderId}' in parents and trashed = false`,
            fields: 'nextPageToken, files(id, name, createdTime, webViewLink, webContentLink)',
            pageSize: 100,
            pageToken,
          });

          if (response.data.files) {
            files.push(...response.data.files);
          }
          pageToken = response.data.nextPageToken;
        } while (pageToken);

        return files;
      },
      {
        operation: `listFilesInFolder(${folderId})`,
        shouldRetry: isRetryableHttpError,
      }
    );
  }

  /**
   * Make a file publicly accessible and return the direct link
   * @param {string} fileId - Google Drive file ID
   * @returns {Promise<string>} - Public URL
   */
  async makeFilePublic(fileId) {
    return withRetry(
      async () => {
        // Create a public permission
        await this.drive.permissions.create({
          fileId,
          requestBody: {
            role: 'reader',
            type: 'anyone',
          },
        });

        // Get the file to retrieve the webContentLink
        const file = await this.drive.files.get({
          fileId,
          fields: 'webContentLink, webViewLink',
        });

        // webContentLink provides a direct download link
        // For images, we can use a thumbnail link that Shopify can ingest
        // Format: https://drive.google.com/uc?export=view&id={fileId}
        const directUrl = `https://drive.google.com/uc?export=view&id=${fileId}`;

        this.logger.debug('Made file public', { fileId, directUrl });
        return directUrl;
      },
      {
        operation: `makeFilePublic(${fileId})`,
        shouldRetry: isRetryableHttpError,
      }
    );
  }

  /**
   * Scan all folders and return new files with their parsed info
   * @returns {Promise<Array>} - Array of { file, designId, type, folderId }
   */
  async scanForNewFiles() {
    const results = [];

    // Scan each folder type
    const scanOperations = [
      { key: 'PRINTS', pattern: FILE_PATTERNS.PRINT },
      { key: 'MOCKUPS', pattern: FILE_PATTERNS.MOCKUP },
      { key: 'MOTION', pattern: FILE_PATTERNS.MOTION },
    ];

    for (const { key } of scanOperations) {
      const folderId = this.folderIds[key];
      if (!folderId) {
        this.logger.debug(`Skipping ${key} - folder not configured`);
        continue;
      }

      try {
        const files = await this.listFilesInFolder(folderId);

        for (const file of files) {
          // Skip already processed files (idempotency)
          if (this.processedFiles.has(file.id)) {
            continue;
          }

          const parsed = this.parseFilename(file.name);
          if (parsed) {
            results.push({
              file,
              designId: parsed.designId,
              type: parsed.type,
              folderId,
            });
          } else {
            this.logger.debug('File does not match expected pattern', {
              filename: file.name,
              folder: key,
            });
          }
        }
      } catch (error) {
        this.logger.error(`Error scanning folder ${key}`, {
          error: error.message,
          folderId,
        });
      }
    }

    this.logger.debug(`Scan complete`, { filesFound: results.length });
    return results;
  }

  /**
   * Mark a file as processed (for idempotency tracking)
   * @param {string} fileId - Google Drive file ID
   */
  markAsProcessed(fileId) {
    this.processedFiles.add(fileId);
  }

  /**
   * Get the Airtable field name for a file type
   * @param {string} type - File type (PRINT, MOCKUP, MOTION)
   * @returns {string} - Airtable field name
   */
  getAirtableFieldForType(type) {
    const mapping = {
      PRINT: 'print_file_url',
      MOCKUP: 'mockup_file_url',
      MOTION: 'motion_file_url',
    };
    return mapping[type];
  }
}
