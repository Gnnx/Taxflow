/** @type {import('next').NextConfig} */
// A host may inject PORT; NEXT_DIST_DIR lets a production build sit next to a
// running dev server without the two clobbering each other's `.next` folder.
const nextConfig = {
  reactStrictMode: true,
  distDir: process.env.NEXT_DIST_DIR ?? '.next',
  poweredByHeader: false,
  eslint: { ignoreDuringBuilds: true },
  async headers() {
    // Nothing may frame the app by default. FRAME_ANCESTORS is the explicit
    // exception — a preview pane or a partner portal embedding the app.
    const ancestors = (process.env.FRAME_ANCESTORS ?? '').trim();
    const frameHeaders = ancestors
      ? [{ key: 'Content-Security-Policy', value: `frame-ancestors 'self' ${ancestors}` }]
      : [
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'Content-Security-Policy', value: "frame-ancestors 'self'" },
        ];

    return [
      {
        source: '/(.*)',
        headers: [
          ...frameHeaders,
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        ],
      },
    ];
  },
};

export default nextConfig;
