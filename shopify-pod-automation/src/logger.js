/**
 * Structured JSON logger with file output support
 */

import { appendFileSync, mkdirSync, existsSync } from 'fs';
import { dirname } from 'path';

const LOG_LEVELS = {
  error: 0,
  warn: 1,
  info: 2,
  debug: 3,
};

class Logger {
  constructor(config = {}) {
    this.level = LOG_LEVELS[config.logLevel] ?? LOG_LEVELS.info;
    this.logFile = config.logFile || '';
    this.stats = {
      filesProcessed: 0,
      airtableUpdates: 0,
      productsCreated: 0,
      errors: 0,
    };

    if (this.logFile) {
      const dir = dirname(this.logFile);
      if (!existsSync(dir)) {
        mkdirSync(dir, { recursive: true });
      }
    }
  }

  _formatMessage(level, message, meta = {}) {
    return JSON.stringify({
      timestamp: new Date().toISOString(),
      level,
      message,
      ...meta,
    });
  }

  _log(level, message, meta = {}) {
    if (LOG_LEVELS[level] > this.level) return;

    const formatted = this._formatMessage(level, message, meta);

    // Write to stdout
    console.log(formatted);

    // Write to file if configured
    if (this.logFile) {
      try {
        appendFileSync(this.logFile, formatted + '\n');
      } catch (err) {
        console.error(JSON.stringify({
          timestamp: new Date().toISOString(),
          level: 'error',
          message: 'Failed to write to log file',
          error: err.message,
        }));
      }
    }
  }

  error(message, meta = {}) {
    this.stats.errors++;
    this._log('error', message, meta);
  }

  warn(message, meta = {}) {
    this._log('warn', message, meta);
  }

  info(message, meta = {}) {
    this._log('info', message, meta);
  }

  debug(message, meta = {}) {
    this._log('debug', message, meta);
  }

  // Stats tracking
  trackFileProcessed() {
    this.stats.filesProcessed++;
  }

  trackAirtableUpdate() {
    this.stats.airtableUpdates++;
  }

  trackProductCreated() {
    this.stats.productsCreated++;
  }

  getStats() {
    return { ...this.stats };
  }

  logStats() {
    this.info('Current statistics', { stats: this.getStats() });
  }

  // Child logger for specific context
  child(context) {
    const childLogger = Object.create(this);
    childLogger.context = { ...this.context, ...context };
    childLogger._log = (level, message, meta = {}) => {
      this._log(level, message, { ...childLogger.context, ...meta });
    };
    return childLogger;
  }
}

let loggerInstance = null;

export function createLogger(config) {
  loggerInstance = new Logger(config);
  return loggerInstance;
}

export function getLogger() {
  if (!loggerInstance) {
    loggerInstance = new Logger();
  }
  return loggerInstance;
}
