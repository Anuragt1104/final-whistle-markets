/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // The replay engine and in-memory store rely on a single long-lived Node
  // server process. `output: 'standalone'` makes self-hosting (Docker / Render
  // / Railway / Fly) straightforward — see README "Deploy".
  output: 'standalone',
};

export default nextConfig;
