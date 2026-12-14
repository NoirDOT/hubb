import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  reactStrictMode: false,
  // Preview hosts used by the Freebuff VM, so the hot-reload socket works.
  allowedDevOrigins: ["*.space-z.ai", "*.chatglm.cn", "*.z.ai", "*.freebuff.site", "*.agent37.app"],
  // Keep unused weight out of the deployed functions. On Vercel this counts
  // as Functions Storage, and the account limit is 10 GB.
  //   - typescript: a dev tool. No route imports it at run time.
  //   - @img/sharp-*-musl: built for Alpine Linux. Vercel runs glibc, so
  //     those folders (about 17 MB) are never used.
  //   - Prisma runtime files for databases this app never uses. The app
  //     runs SQLite locally and PostgreSQL on Vercel, so cockroachdb,
  //     mysql and sqlserver copies (about 33 MB) go. The sqlite and
  //     postgresql copies stay. The native engine in node_modules/.prisma
  //     is not touched.
  outputFileTracingExcludes: {
    "*": [
      "node_modules/typescript/**/*",
      "node_modules/@img/sharp-libvips-linuxmusl-x64/**/*",
      "node_modules/@img/sharp-linuxmusl-x64/**/*",
      "node_modules/@prisma/client/runtime/*cockroachdb*",
      "node_modules/@prisma/client/runtime/*mysql*",
      "node_modules/@prisma/client/runtime/*sqlserver*",
    ],
  },
};

export default nextConfig;
