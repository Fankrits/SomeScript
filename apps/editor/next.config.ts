import { withSentryConfig } from "@sentry/nextjs/config";
import type { NextConfig } from "next";
import { withEve } from "eve/next";
import path from "path";

const isProd = process.env.NODE_ENV === "production";

const cspHeader = `
  default-src 'self' 'unsafe-eval' 'wasm-unsafe-eval' 'unsafe-inline' blob: data: https:;
  script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval' 'unsafe-inline' blob: https:;
  style-src 'self' 'unsafe-inline' https:;
  img-src 'self' blob: data: https:;
  font-src 'self' data: https:;
  connect-src 'self' blob: data: https: wss:${isProd ? "" : " ws://localhost:* http://localhost:*"};
  worker-src 'self' blob: data:;
  object-src 'none';
`;

const nextConfig: NextConfig = {
  serverExternalPackages: ["@aws-sdk/client-s3", "@embedpdf/engine", "@embedpdf/engine-runtime"],
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          {
            key: "Content-Security-Policy",
            value: cspHeader.replace(/\s{2,}/g, " ").trim(),
          },
        ],
      },
    ];
  },
  ...(isProd
    ? {}
    : {
        turbopack: {
          root: path.resolve(__dirname, "../../"),
        },
      }),
};

export default withSentryConfig(withEve(nextConfig), {
  // For all available options, see:
  // https://www.npmjs.com/package/@sentry/webpack-plugin#options

  org: "fankrits",

  project: "somescript-editor",

  // Only print logs for uploading source maps in CI
  silent: !process.env.CI,

  // For all available options, see:
  // https://docs.sentry.io/platforms/javascript/guides/nextjs/manual-setup/

  // Source maps are only useful once uploaded, which needs the auth token. Without it (CI, previews,
  // local builds) skipping them cuts ~10s from every build.
  sourcemaps: { disable: !process.env.SENTRY_AUTH_TOKEN },

  // Upload a larger set of source maps for prettier stack traces (increases build time)
  widenClientFileUpload: true,

  // Route browser requests to Sentry through a Next.js rewrite to circumvent ad-blockers.
  // This can increase your server load as well as your hosting bill.
  // Note: Check that the configured route will not match with your Next.js middleware, otherwise reporting of client-
  // side errors will fail.
  tunnelRoute: "/monitoring",

  webpack: {
    // Enables automatic instrumentation of Vercel Cron Monitors. (Does not yet work with App Router route handlers.)
    // See the following for more information:
    // https://docs.sentry.io/product/crons/
    // https://vercel.com/docs/cron-jobs
    automaticVercelMonitors: true,

    // Tree-shaking options for reducing bundle size
    treeshake: {
      // Automatically tree-shake Sentry logger statements to reduce bundle size
      removeDebugLogging: true,
    },
  },
});
