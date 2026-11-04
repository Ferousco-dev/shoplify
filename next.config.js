// Next.js loads `.env`, `.env.local`, etc. automatically from the project
// root — no explicit dotenv call needed. (We used to load from `../.env`
// during local dev when the project was inside a parent repo; now that the
// frontend is its own repo, the standard convention is `.env.local` in this
// directory.)

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Vercel's File Tracing won't pick up `prompts/*.md` because it scans for
  // `import`/`require`, not `fs.readFile` calls. Whitelist the dir so the
  // serverless bundle actually contains the prompt files.
  // `sample/founder.png` is read the same way (fs.readFile at request time), so
  // it needs the same whitelist. Without it the file is committed to the repo
  // and present locally, but absent from the serverless bundle — the founder
  // shot then fails with "Founder reference photo ... could not be loaded" on
  // the deployed app while working perfectly on a dev machine.
  outputFileTracingIncludes: {
    "/api/**/*": ["./prompts/**/*", "./sample/**/*", "./fonts/**/*"],
    "/dashboard/**/*": ["./prompts/**/*", "./sample/**/*", "./fonts/**/*"],
  },
  serverExternalPackages: ["pg", "@aws-sdk/client-s3"],
  webpack: (config, { isServer }) => {
    if (!isServer) {
      config.resolve.fallback = {
        ...config.resolve.fallback,
        fs: false,
        net: false,
        tls: false,
        dns: false,
      };
    }
    return config;
  },
  images: {
    remotePatterns: [
      { protocol: "https", hostname: "cdn.shopify.com" },
      { protocol: "https", hostname: "*.myshopify.com" },
      { protocol: "https", hostname: "shopify-staged-uploads.storage.googleapis.com" },
      { protocol: "https", hostname: "*.media-amazon.com" },
      { protocol: "https", hostname: "*.aliexpress.com" },
      // Supplier reference photos surfaced in the review / product detail pages.
      { protocol: "https", hostname: "*.alicdn.com" },
      { protocol: "https", hostname: "*.amazonaws.com" },
      { protocol: "https", hostname: "*.googleusercontent.com" },
      { protocol: "https", hostname: "*.alibaba.com" },
      { protocol: "https", hostname: "*.alibabagroup.com" },
      { protocol: "https", hostname: "*.r2.dev" },
      { protocol: "https", hostname: "images.unsplash.com" },
    ],
  },
};

module.exports = nextConfig;
