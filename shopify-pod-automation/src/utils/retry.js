/**
 * Retry utility with exponential backoff
 */

import { getLogger } from '../logger.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Retry a function with exponential backoff
 * @param {Function} fn - Async function to retry
 * @param {Object} options - Retry options
 * @param {number} options.maxRetries - Maximum number of retries (default: 3)
 * @param {number} options.baseDelay - Base delay in ms (default: 1000)
 * @param {number} options.maxDelay - Maximum delay in ms (default: 30000)
 * @param {Function} options.shouldRetry - Function to determine if error is retryable
 * @param {string} options.operation - Operation name for logging
 * @returns {Promise<*>} - Result of the function
 */
export async function withRetry(fn, options = {}) {
  const {
    maxRetries = 3,
    baseDelay = 1000,
    maxDelay = 30000,
    shouldRetry = () => true,
    operation = 'operation',
  } = options;

  const logger = getLogger();
  let lastError;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;

      // Check if we should retry
      if (attempt >= maxRetries || !shouldRetry(error)) {
        logger.error(`${operation} failed after ${attempt + 1} attempts`, {
          error: error.message,
          stack: error.stack,
        });
        throw error;
      }

      // Calculate delay with exponential backoff and jitter
      const exponentialDelay = baseDelay * Math.pow(2, attempt);
      const jitter = Math.random() * 0.3 * exponentialDelay;
      const delay = Math.min(exponentialDelay + jitter, maxDelay);

      logger.warn(`${operation} failed, retrying in ${Math.round(delay)}ms`, {
        attempt: attempt + 1,
        maxRetries,
        error: error.message,
      });

      await sleep(delay);
    }
  }

  throw lastError;
}

/**
 * Determine if an HTTP error is retryable
 * @param {Error} error - The error to check
 * @returns {boolean} - Whether the error is retryable
 */
export function isRetryableHttpError(error) {
  // Network errors
  if (error.code === 'ECONNRESET' ||
      error.code === 'ETIMEDOUT' ||
      error.code === 'ENOTFOUND' ||
      error.code === 'ECONNREFUSED') {
    return true;
  }

  // HTTP status codes that are retryable
  const status = error.status || error.statusCode || error.response?.status;
  if (status) {
    // 429 = rate limited, 5xx = server errors
    return status === 429 || (status >= 500 && status < 600);
  }

  return false;
}

/**
 * Determine if an Airtable error is retryable
 */
export function isRetryableAirtableError(error) {
  if (isRetryableHttpError(error)) return true;

  // Airtable-specific retryable errors
  if (error.error === 'RATE_LIMIT_REACHED') return true;

  return false;
}

/**
 * Determine if a Shopify error is retryable
 */
export function isRetryableShopifyError(error) {
  if (isRetryableHttpError(error)) return true;

  // Shopify rate limiting
  if (error.message?.includes('Throttled')) return true;

  return false;
}
