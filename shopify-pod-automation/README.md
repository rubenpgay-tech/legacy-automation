# Shopify POD Automation

A production-grade automation service that replaces n8n for POD (Print-on-Demand) product creation workflow.

## Overview

This service automates the POD product creation pipeline:

1. **Google Drive Scanner** - Monitors `/Legacy/PRINTS/`, `/Legacy/MOCKUPS/`, and `/Legacy/MOTION/` folders for new files
2. **Airtable Integration** - Updates the design queue with file URLs
3. **Shopify Product Creation** - Creates products when all required assets are ready

```
┌─────────────┐     ┌─────────────┐     ┌─────────────┐
│   Canva     │     │   Google    │     │  Airtable   │
│  (Manual)   │────▶│   Drive     │────▶│   Queue     │
└─────────────┘     └─────────────┘     └─────────────┘
                                               │
                                               ▼
                                        ┌─────────────┐
                                        │   Shopify   │
                                        │   Product   │
                                        └─────────────┘
```

## Features

- **Idempotent Operations** - Safe to restart; won't duplicate files or products
- **Structured JSON Logging** - Production-ready observability
- **Automatic Retries** - Exponential backoff for transient failures
- **Concurrency Control** - Configurable parallel processing
- **Dry Run Mode** - Test without making real changes
- **Graceful Shutdown** - Clean termination on SIGTERM/SIGINT
- **Docker Ready** - Single command deployment

## Prerequisites

- Node.js 20+ (for local development)
- Docker & Docker Compose (for deployment)
- Shopify store with Admin API access
- Airtable account with Personal Access Token
- Google Cloud project with Drive API enabled

---

## Setup Instructions

### 1. Shopify Custom App Setup

1. **Go to Shopify Admin** → Settings → Apps and sales channels → Develop apps

2. **Create a new app**:
   - Click "Create an app"
   - Name: `POD Automation`
   - Click "Create app"

3. **Configure API scopes**:
   - Go to "Configuration" tab
   - Under "Admin API integration", click "Configure"
   - Select these scopes:
     - `write_products`
     - `read_products`
   - Click "Save"

4. **Install the app**:
   - Go to "API credentials" tab
   - Click "Install app"
   - Confirm installation

5. **Get credentials**:
   - Copy the **Admin API access token** (starts with `shpat_`)
   - Note your store domain: `yourstore.myshopify.com`

### 2. Airtable Setup

1. **Create the Base**:
   - Create a new base named "Legacy Tees"
   - Create a table named "DesignQueue"

2. **Create these exact fields**:

   | Field Name | Field Type | Options |
   |------------|------------|---------|
   | `design_id` | Single line text | - |
   | `headline` | Single line text | - |
   | `template_id` | Single select | T1, T2, T3, T4, T5 |
   | `color` | Single select | WHITE, BLACK |
   | `status` | Single select | NEW, EXPORTED, LISTED, ERROR |
   | `print_file_url` | URL | - |
   | `mockup_file_url` | URL | - |
   | `motion_file_url` | URL | - |
   | `shopify_product_id` | Single line text | - |
   | `shopify_product_url` | URL | - |
   | `error_note` | Long text | - |

3. **Get your Base ID**:
   - Open your base
   - Go to Help → API documentation
   - Find the Base ID in the URL: `airtable.com/appXXXXXXXXXXXXXX/api/docs`
   - Or look at the URL: `airtable.com/appXXXXXXXXXXXXXX`

4. **Create a Personal Access Token**:
   - Go to https://airtable.com/create/tokens
   - Click "Create new token"
   - Name: `POD Automation`
   - Scopes:
     - `data.records:read`
     - `data.records:write`
   - Access: Select your "Legacy Tees" base
   - Click "Create token"
   - Copy the token (starts with `pat.`)

### 3. Google Cloud & Drive Setup

1. **Create a Google Cloud Project** (or use existing):
   - Go to https://console.cloud.google.com
   - Create a new project or select existing
   - Note the project ID

2. **Enable the Drive API**:
   - Go to "APIs & Services" → "Library"
   - Search for "Google Drive API"
   - Click "Enable"

3. **Create a Service Account**:
   - Go to "APIs & Services" → "Credentials"
   - Click "Create Credentials" → "Service Account"
   - Name: `pod-automation`
   - Click "Create and Continue"
   - Skip optional steps, click "Done"

4. **Generate Key**:
   - Click on the service account you created
   - Go to "Keys" tab
   - Click "Add Key" → "Create new key"
   - Select "JSON"
   - Download the file (keep it secure!)

5. **Set up Google Drive folder structure**:
   ```
   Legacy/
   ├── PRINTS/
   ├── MOCKUPS/
   └── MOTION/
   ```

6. **Share the Legacy folder with the service account**:
   - Right-click the "Legacy" folder in Google Drive
   - Click "Share"
   - Add the service account email (found in the JSON file: `client_email`)
   - Give "Editor" access
   - Click "Share"

7. **Get the folder ID**:
   - Open the "Legacy" folder in Google Drive
   - Copy the ID from the URL: `drive.google.com/drive/folders/XXXXXXXXXXXXX`

---

## Configuration

1. **Copy the example environment file**:
   ```bash
   cp .env.example .env
   ```

2. **Edit `.env` with your values**:
   ```bash
   # Use your actual credentials
   AIRTABLE_PAT=pat.xxxxx
   AIRTABLE_BASE_ID=appXXXXXXXXXXXXXX
   SHOPIFY_STORE_DOMAIN=yourstore.myshopify.com
   SHOPIFY_ADMIN_TOKEN=shpat_xxxxx
   GOOGLE_DRIVE_ROOT_FOLDER_ID=1XXXXXXXXXXXX

   # For the service account JSON, either:
   # Option A: Paste the entire JSON (escape quotes if needed)
   GOOGLE_SERVICE_ACCOUNT_JSON={"type":"service_account",...}

   # Option B: Use a file path
   GOOGLE_SERVICE_ACCOUNT_JSON=/path/to/service-account.json
   ```

---

## Running the Service

### Local Development

```bash
# Install dependencies
npm install

# Run with dry-run mode first
DRY_RUN=true npm start

# Run in production mode
npm start
```

### Docker Deployment

```bash
# Build and start
docker-compose up -d

# View logs
docker-compose logs -f

# Stop
docker-compose down
```

### Using Docker with file-based credentials

If you prefer to mount the service account JSON as a file:

1. Create a `credentials` directory:
   ```bash
   mkdir credentials
   mv ~/Downloads/service-account.json credentials/
   ```

2. Uncomment the volume mount in `docker-compose.yml`:
   ```yaml
   volumes:
     - ./credentials/service-account.json:/app/credentials/service-account.json:ro
   ```

3. Update `.env`:
   ```bash
   GOOGLE_SERVICE_ACCOUNT_JSON=/app/credentials/service-account.json
   ```

---

## File Naming Conventions

Files in Google Drive **must** follow these exact naming patterns:

| Folder | Pattern | Example |
|--------|---------|---------|
| `/Legacy/PRINTS/` | `PRINT_{design_id}.png` | `PRINT_TX-20250201-001.png` |
| `/Legacy/MOCKUPS/` | `MOCKUP_{design_id}.png` | `MOCKUP_TX-20250201-001.png` |
| `/Legacy/MOTION/` | `MOTION_{design_id}.mp4` | `MOTION_TX-20250201-001.mp4` |

The `design_id` extracted from filenames must match a record in the Airtable `design_id` field.

---

## Workflow

### Automatic Flow

1. **Create Airtable record** with `status=NEW` and a unique `design_id`
2. **Export from Canva** and save files to Google Drive folders with correct naming
3. **Automation detects files** and updates Airtable with public URLs
4. **When ready** (status=NEW, print_file_url set, mockup_file_url set, headline set):
   - Creates Shopify product
   - Updates Airtable: status=LISTED, shopify_product_id, shopify_product_url

### Error Handling

- If product creation fails, status is set to `ERROR` and `error_note` contains details
- Failed records can be retried by setting status back to `NEW` and clearing `error_note`

---

## Test Plan

### Test 1: Drive File Detection

1. Create an Airtable record:
   ```
   design_id: TX-20250201-001
   headline: Test Product
   status: NEW
   ```

2. Upload `PRINT_TX-20250201-001.png` to `/Legacy/PRINTS/`

3. Wait for poll interval (default 30s)

4. **Expected**: Airtable `print_file_url` is populated with a Google Drive URL

### Test 2: Mockup Detection

1. Upload `MOCKUP_TX-20250201-001.png` to `/Legacy/MOCKUPS/`

2. Wait for poll interval

3. **Expected**: Airtable `mockup_file_url` is populated

### Test 3: Product Creation

1. Ensure the record has:
   - `status` = NEW
   - `headline` = "Test Product"
   - `print_file_url` = (set from Test 1)
   - `mockup_file_url` = (set from Test 2)
   - `shopify_product_id` = (empty)

2. Wait for poll interval

3. **Expected**:
   - Shopify product created with title "Test Product"
   - Airtable updated:
     - `status` = LISTED
     - `shopify_product_id` = (Shopify ID)
     - `shopify_product_url` = (product URL)

### Test 4: Idempotency

1. Restart the service

2. **Expected**: No duplicate products created, no errors

### Test 5: Error Handling

1. Create a record with invalid data (e.g., invalid mockup URL)

2. **Expected**:
   - `status` = ERROR
   - `error_note` contains error details

### Dry Run Testing

Run with `DRY_RUN=true` to test without creating real Shopify products:

```bash
DRY_RUN=true npm start
```

Logs will show `[DRY RUN]` for operations that would have been performed.

---

## Monitoring

### Logs

Structured JSON logs are output to stdout and optionally to a file:

```json
{"timestamp":"2025-02-01T12:00:00.000Z","level":"info","message":"Product created","productId":"123456","handle":"test-product"}
```

### Statistics

Every 60 seconds, the service logs current statistics:

```json
{"timestamp":"...","level":"info","message":"Current statistics","stats":{"filesProcessed":5,"airtableUpdates":10,"productsCreated":3,"errors":0}}
```

### Health Check

The Docker container includes a health check. Check status with:

```bash
docker-compose ps
```

---

## Troubleshooting

### "Missing required environment variable"

Ensure all required variables are set in `.env`. See `.env.example` for the full list.

### "Failed to connect to Shopify"

- Verify `SHOPIFY_STORE_DOMAIN` is correct (include `.myshopify.com`)
- Verify `SHOPIFY_ADMIN_TOKEN` is valid and has required scopes
- Check if the app is installed in Shopify admin

### "Folder not found: PRINTS"

- Ensure the folder structure exists in Google Drive: `Legacy/PRINTS/`, `Legacy/MOCKUPS/`, `Legacy/MOTION/`
- Verify the service account email has access to the Legacy folder
- Check `GOOGLE_DRIVE_ROOT_FOLDER_ID` is the Legacy folder ID

### "No Airtable record found for design_id"

- Ensure the `design_id` in the filename exactly matches an Airtable record
- Check the filename format: `PRINT_{design_id}.png`

### Files not being detected

- Check filename format matches exactly (case-insensitive)
- Ensure files are in the correct folders
- Wait for the poll interval (default 30s)

### Google Drive permission issues

- Verify the service account has "Editor" access to the Legacy folder
- Check the service account JSON is valid and complete

---

## Security Notes

- **Never commit `.env`** or service account JSON to version control
- Use Docker secrets or environment injection for production deployments
- The service account should only have access to the specific Drive folder needed
- Shopify tokens should have minimal required scopes

---

## License

MIT
