export const IMMUTABLE_ASSET_CACHE_CONTROL = 'public, max-age=31536000, immutable'
export const SPA_ENTRY_CACHE_CONTROL = 'no-cache'
// Non-hashed media/static files (avatars, logos, fonts, icons). These live in
// public/ and keep stable names, so they cannot use the immutable policy, but
// they almost never change in place. Without a max-age the browser re-downloads
// them on every navigation (hermes.png alone is ~1 MB), which dominates the
// first paint of the SPA. One day keeps repeat opens instant while letting an
// update land quickly.
export const MEDIA_ASSET_CACHE_CONTROL = 'public, max-age=86400'
const MEDIA_ASSET_RE = /\.(?:png|jpe?g|gif|webp|avif|svg|ico|bmp|woff2?|ttf|otf|eot)$/i

export function getStaticCacheControl(relativePath: string): string | null {
  const normalizedPath = relativePath.replaceAll('\\', '/').replace(/^\.\//, '')
  if (normalizedPath === 'index.html') return SPA_ENTRY_CACHE_CONTROL
  if (normalizedPath.startsWith('assets/')) return IMMUTABLE_ASSET_CACHE_CONTROL
  if (MEDIA_ASSET_RE.test(normalizedPath)) return MEDIA_ASSET_CACHE_CONTROL
  return null
}