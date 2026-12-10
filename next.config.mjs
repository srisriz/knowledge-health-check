/** @type {import('next').NextConfig} */
const nextConfig = {
  // The app links to stored originals as /_blob/<id>; serve those from the /file route.
  async rewrites() {
    return [{ source: "/_blob/:path*", destination: "/file/:path*" }];
  },
};
export default nextConfig;
