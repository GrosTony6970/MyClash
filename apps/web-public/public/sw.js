self.addEventListener('push', (event) => {
  let payload = {};

  if (event.data) {
    try {
      payload = event.data.json();
    } catch {
      payload = { body: event.data.text() };
    }
  }

  const title = payload.title || 'MyClash';
  // No tag: each message is a notification of its own, so it stays in the tray and rings (finding
  // F1, ruled). A tag per severity made a second alert silently replace the first.
  const options = {
    body: payload.body || 'You have a new MyClash notification.',
    data: {
      url: payload.url || '/',
      severity: payload.severity || 'info',
    },
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = event.notification.data?.url || '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      const existing = clients.find((client) => client.url.endsWith(url));
      if (existing) return existing.focus();
      return self.clients.openWindow(url);
    }),
  );
});
