import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  reactStrictMode: false,
  // Preview hosts used by the Freebuff VM, so the hot-reload socket works.
  allowedDevOrigins: ["*.space-z.ai", "*.chatglm.cn", "*.z.ai", "*.freebuff.site", "*.agent37.app"],
};

export default nextConfig;
