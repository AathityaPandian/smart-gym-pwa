import { Workbox } from 'workbox-window';

export function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    const wb = new Workbox('/sw.js');

    wb.addEventListener('installed', (event) => {
      if (event.isUpdate) {
        if (confirm('New content available! Click OK to refresh.')) {
          window.location.reload();
        }
      }
    });

    wb.register().catch((err) => {
      console.error('Service worker registration failed:', err);
    });
  }
}