self.addEventListener('push', (event) => {
  let payload = {
    title: 'Temple Cinema',
    body: 'New update waiting for you.',
    url: '/',
    submissionId: '',
    tag: 'temple-submission-alert',
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') {
        payload = {
          title: typeof parsed.title === 'string' && parsed.title ? parsed.title : payload.title,
          body: typeof parsed.body === 'string' ? parsed.body : payload.body,
          url: typeof parsed.url === 'string' && parsed.url ? parsed.url : payload.url,
          submissionId:
            typeof parsed.submissionId === 'string' ? parsed.submissionId : payload.submissionId,
          tag: typeof parsed.tag === 'string' && parsed.tag ? parsed.tag : payload.tag,
          kind: typeof parsed.kind === 'string' ? parsed.kind : '',
          callId: typeof parsed.callId === 'string' ? parsed.callId : '',
        };
      }
    } catch {
      const txt = event.data.text();
      if (txt) {
        payload.body = txt;
      }
    }
  }

  const isCall = payload.kind === 'incoming_call' && Boolean(payload.callId);

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/app-icon.jpg',
      badge: '/app-icon.jpg',
      tag: payload.tag,
      renotify: true,
      requireInteraction: isCall,
      ...(isCall
        ? {
            vibrate: [240, 120, 240, 120, 240],
            actions: [
              { action: 'answer-call', title: 'Answer' },
              { action: 'decline-call', title: 'Decline' },
            ],
          }
        : {}),
      data: {
        url: payload.url,
        submissionId: payload.submissionId,
        kind: payload.kind || '',
        callId: payload.callId || '',
      },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  const notification = event.notification;
  if (!notification) {
    return;
  }

  const action = event.action || 'focus';
  const data = notification.data || {};
  notification.close();

  if (notification.tag === 'temple-music-playing') {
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
    return;
  }

  if (data.kind === 'incoming_call' && data.callId) {
    event.waitUntil(
      (async () => {
        const clientList = await self.clients.matchAll({
          type: 'window',
          includeUncontrolled: true,
        });

        for (const client of clientList) {
          if ('focus' in client) {
            if (action !== 'decline-call') {
              await client.focus();
            }
            client.postMessage({
              type: 'TEMPLE_CALL_ACTION',
              callId: data.callId,
              action,
            });
            return;
          }
        }

        if (action !== 'decline-call' && self.clients.openWindow) {
          await self.clients.openWindow(data.url || `/?view=chat&incomingCall=${encodeURIComponent(data.callId)}`);
        }
      })()
    );
    return;
  }

  const submissionId = typeof data.submissionId === 'string' ? data.submissionId : '';
  const targetUrl =
    typeof data.url === 'string' && data.url
      ? data.url
      : submissionId
        ? `/?openSubmission=${encodeURIComponent(submissionId)}`
        : '/';

  event.waitUntil(
    (async () => {
      const clientList = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });

      for (const client of clientList) {
        if ('focus' in client) {
          await client.focus();
          if (submissionId) {
            client.postMessage({
              type: 'TEMPLE_OPEN_SUBMISSION',
              submissionId,
            });
          }
          return;
        }
      }

      if (self.clients.openWindow) {
        await self.clients.openWindow(targetUrl);
      }
    })()
  );
});
