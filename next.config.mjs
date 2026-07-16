/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // The replay engine and in-memory store rely on a single long-lived Node
  // server process. `output: 'standalone'` makes self-hosting (Docker / Render
  // / Railway / Fly) straightforward — see README "Deploy".
  output: 'standalone',
  // Keep Solana/Anchor off client bundles — settle CPI runs on Node only.
  experimental: {
    serverComponentsExternalPackages: [
      '@coral-xyz/anchor',
      '@solana/web3.js',
      '@solana/spl-token',
      'bn.js',
    ],
  },
};

export default nextConfig;
