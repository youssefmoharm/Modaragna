import type { MetadataRoute } from 'next';

/** Lets people add Modaragna to a phone's home screen, which iPhone and iPad require before they allow push notifications. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'Modaragna · مدرجنا',
    short_name: 'مدرجنا',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: '#06224a',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
