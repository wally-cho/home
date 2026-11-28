import type { MetadataRoute } from 'next';

/** 홈 화면에 올렸을 때의 앱. 앞문은 허브(`/`)다 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'home',
    short_name: 'home',
    start_url: '/',
    display: 'standalone',
    background_color: '#F3F4F6',
    theme_color: '#F3F4F6',
    icons: [{ src: '/icon.png', sizes: '512x512', type: 'image/png' }],
  };
}
