> **Note:** this is a fresh repository with clean history, created 2026-11-04. The previous history
> contained hidden malicious code and is archived privately as `shoplify-DANGER`. Do not use that one.

# Shoplify

Shoplify is an AI-powered product listing generator for Shopify.

Upload a CSV containing supplier product URLs from platforms like Amazon, AliExpress, Alibaba, or 1688. Shoplify generates product descriptions, SEO content, and product images, then lets you push the generated products to Shopify as drafts.

## Stack

- Next.js 15
- TypeScript
- Supabase (PostgreSQL)
- Shopify Admin API (GraphQL)
- Anthropic Claude
- Google Gemini
- Vercel

## Architecture

```mermaid
 flowchart LR
    subgraph APP["Alivio Hub (Next.js on Vercel)"]
        UI[Dashboard UI]
        API["/api/* routes"]
        Q[Job queue / sweep]
    end

    %% Commerce
    SHOP[(Shopify Admin API<br/>OAuth · GraphQL · metafields · webhooks)]
    API <-->|install / callback / push / resync| SHOP
    SHOP -->|webhooks/shopify/:storeId| API

    %% Data & storage
    NEON[(Neon Postgres<br/>replaces Supabase)]
    R2[(Cloudflare R2<br/>images & renditions)]
    API --> NEON
    Q --> NEON
    API --> R2

    %% AI engines
    GEM[Google Gemini<br/>Nano Banana images]
    VEO[Google Veo 3.1<br/>video + audio]
    CLAUDE[Anthropic Claude<br/>copy · SEO · analysis]
    HIGGS[Higgsfield<br/>DoP video]
    Q --> GEM
    Q --> VEO
    Q --> HIGGS
    API --> CLAUDE

    %% Ingest
    APIFY[Apify<br/>website crawler + 1688 scraper]
    SRC[Supplier pages<br/>1688 · Amazon · AliExpress]
    API --> APIFY --> SRC
    API -->|cheerio direct scrape| SRC

    %% Content ops
    AIR[(Airtable<br/>import · provision · webhook)]
    DRIVE[(Google Drive<br/>OAuth storage)]
    API <--> AIR
    AIR -->|webhooks/airtable/:storeId| API
    API <--> DRIVE

    %% Notifications
    FCM[Firebase Cloud Messaging<br/>push]
    RESEND[Resend<br/>email]
    Q --> FCM
    Q --> RESEND

    UI --> API
```


## Run Locally

### 1. Clone the repository

```bash
git clone https://github.com/Ferousco-dev/shoplify
cd shoplify
```

### 2. Install dependencies

```bash
npm install
```



### 3. Configure environment variables

```bash
cp .env.example .env.local
```

Fill in the required environment variables in `.env.local`.

### 4. Start the development server

```bash
npm run dev
```

Open:

```text
http://localhost:3000
```

