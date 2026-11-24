self.addEventListener('notificationclick', (event) => {
  const notification = event.notification;
  if (!notification || notification.tag !== 'temple-music-playing') {
    return;
  }

  const action = event.action || 'focus';
  notification.close();

  event.waitUntil(
    (async () => {
      const clientList = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });

      if (action === 'pause-music' || action === 'next-track' || action === 'prev-track') {
        for (const client of clientList) {
          client.postMessage({
            type: 'TEMPLE_MUSIC_NOTIFICATION_ACTION',
            action,
          });
        }
        return;
      }

      for (const client of clientList) {
        if ('focus' in client) {
          await client.focus();
          return;
        }
      }

      if (self.clients.openWindow) {
        await self.clients.openWindow('/');
      }
    })()
  );
});
