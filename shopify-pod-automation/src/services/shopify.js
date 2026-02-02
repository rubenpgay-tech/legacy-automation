/**
 * Shopify Admin API service for product creation
 */

import { getLogger } from '../logger.js';
import { withRetry, isRetryableShopifyError } from '../utils/retry.js';

export class ShopifyService {
  constructor(config) {
    this.config = config;
    this.logger = getLogger().child({ service: 'shopify' });

    // Build base URL for Admin API
    const { storeDomain, apiVersion, adminToken } = config.shopify;
    this.baseUrl = `https://${storeDomain}/admin/api/${apiVersion}`;
    this.headers = {
      'Content-Type': 'application/json',
      'X-Shopify-Access-Token': adminToken,
    };
  }

  /**
   * Make an API request to Shopify
   * @param {string} endpoint - API endpoint (without base URL)
   * @param {Object} options - Fetch options
   * @returns {Promise<Object>} - Response data
   */
  async request(endpoint, options = {}) {
    const url = `${this.baseUrl}${endpoint}`;
    const response = await fetch(url, {
      ...options,
      headers: {
        ...this.headers,
        ...options.headers,
      },
    });

    // Handle rate limiting
    if (response.status === 429) {
      const retryAfter = response.headers.get('Retry-After') || 2;
      const error = new Error(`Shopify rate limited. Retry after ${retryAfter}s`);
      error.status = 429;
      error.retryAfter = parseInt(retryAfter, 10);
      throw error;
    }

    // Parse response
    let data;
    const contentType = response.headers.get('content-type');
    if (contentType && contentType.includes('application/json')) {
      data = await response.json();
    } else {
      data = await response.text();
    }

    // Handle errors
    if (!response.ok) {
      const error = new Error(
        data.errors
          ? JSON.stringify(data.errors)
          : `Shopify API error: ${response.status}`
      );
      error.status = response.status;
      error.response = data;
      throw error;
    }

    return data;
  }

  /**
   * Create a product in Shopify
   * @param {Object} productData - Product data from Airtable
   * @param {string} productData.headline - Product title
   * @param {string} productData.mockupUrl - Mockup image URL
   * @param {string} productData.designId - Design ID for reference
   * @returns {Promise<Object>} - Created product data
   */
  async createProduct(productData) {
    const { headline, mockupUrl, designId } = productData;
    const { productStatus } = this.config.shopify;

    const payload = {
      product: {
        title: headline,
        body_html: 'Protect the innocent. Stand guard. No compromise.',
        status: productStatus,
        tags: 'protective-authority,text-only',
        images: [
          {
            src: mockupUrl,
            alt: headline,
          },
        ],
        // Add design_id as a metafield for tracking
        metafields: [
          {
            namespace: 'legacy',
            key: 'design_id',
            value: designId,
            type: 'single_line_text_field',
          },
        ],
      },
    };

    this.logger.debug('Creating Shopify product', { designId, headline });

    return withRetry(
      async () => {
        const result = await this.request('/products.json', {
          method: 'POST',
          body: JSON.stringify(payload),
        });

        const product = result.product;
        const productUrl = `https://${this.config.shopify.storeDomain.replace('.myshopify.com', '')}.com/products/${product.handle}`;

        this.logger.info('Shopify product created', {
          productId: product.id,
          handle: product.handle,
          title: product.title,
        });

        getLogger().trackProductCreated();

        return {
          productId: String(product.id),
          productUrl,
          handle: product.handle,
          product,
        };
      },
      {
        operation: `createProduct(${designId})`,
        shouldRetry: isRetryableShopifyError,
        maxRetries: 3,
      }
    );
  }

  /**
   * Check if a product with the given design_id already exists
   * @param {string} designId - Design ID to search for
   * @returns {Promise<Object|null>} - Existing product or null
   */
  async findProductByDesignId(designId) {
    try {
      // Search products by metafield
      // Note: This requires GraphQL for metafield searching
      // For simplicity, we rely on Airtable's shopify_product_id field for idempotency
      // This method is provided for additional checks if needed
      return null;
    } catch (error) {
      this.logger.warn('Error searching for existing product', {
        designId,
        error: error.message,
      });
      return null;
    }
  }

  /**
   * Get a product by ID
   * @param {string} productId - Shopify product ID
   * @returns {Promise<Object>} - Product data
   */
  async getProduct(productId) {
    return withRetry(
      async () => {
        const result = await this.request(`/products/${productId}.json`);
        return result.product;
      },
      {
        operation: `getProduct(${productId})`,
        shouldRetry: isRetryableShopifyError,
      }
    );
  }

  /**
   * Test the connection to Shopify
   * @returns {Promise<boolean>} - True if connection is successful
   */
  async testConnection() {
    try {
      await this.request('/shop.json');
      this.logger.info('Shopify connection test successful');
      return true;
    } catch (error) {
      this.logger.error('Shopify connection test failed', {
        error: error.message,
      });
      return false;
    }
  }
}
