const AUTH_DB_NAME = 'temple-sw-auth';
const AUTH_STORE_NAME = 'auth';
const AUTH_RECORD_KEY = 'current';

function openAuthDb() {
  return new Promise((resolve, reject) => {
    const req = self.indexedDB.open(AUTH_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(AUTH_STORE_NAME)) {
        db.createObjectStore(AUTH_STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function saveSwAuthRecord(record) {
  try {
    const db = await openAuthDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(AUTH_STORE_NAME, 'readwrite');
      tx.objectStore(AUTH_STORE_NAME).put(record, AUTH_RECORD_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch (err) {
    console.warn('[SW] Could not persist auth token:', err && err.code ? err.code : 'sw/idb-write-failed', err);
  }
}

async function readSwAuthRecord() {
  try {
    const db = await openAuthDb();
    const val = await new Promise((resolve, reject) => {
      const tx = db.transaction(AUTH_STORE_NAME, 'readonly');
      const req = tx.objectStore(AUTH_STORE_NAME).get(AUTH_RECORD_KEY);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return val;
  } catch (err) {
    console.warn('[SW] Could not read auth token:', err && err.code ? err.code : 'sw/idb-read-failed', err);
    return null;
  }
}

async function clearSwAuthRecord() {
  try {
    const db = await openAuthDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(AUTH_STORE_NAME, 'readwrite');
      tx.objectStore(AUTH_STORE_NAME).delete(AUTH_RECORD_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch (err) {
    console.warn('[SW] Could not clear auth token:', err && err.code ? err.code : 'sw/idb-clear-failed', err);
  }
}

async function closeIncomingCallNotifications(callId) {
  if (!callId) return;
  try {
    const tag = 'incoming-call-' + callId;
    const list = await self.registration.getNotifications({ tag });
    list.forEach((n) => n.close());
  } catch (err) {
    console.warn('[SW] Failed closing notifications:', err && err.code ? err.code : 'sw/close-notif-failed', err);
  }
}

self.addEventListener('message', (event) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'TEMPLE_SET_AUTH_TOKEN' && typeof msg.idToken === 'string' && msg.idToken) {
    event.waitUntil(
      saveSwAuthRecord({
        idToken: msg.idToken,
        uid: typeof msg.uid === 'string' ? msg.uid : '',
        apiBaseUrl: typeof msg.apiBaseUrl === 'string' ? msg.apiBaseUrl : '',
        updatedAt: Date.now(),
      })
    );
  } else if (msg.type === 'TEMPLE_CLEAR_AUTH_TOKEN') {
    event.waitUntil(clearSwAuthRecord());
  } else if (msg.type === 'TEMPLE_CLOSE_CALL_NOTIFICATION' && typeof msg.callId === 'string') {
    event.waitUntil(closeIncomingCallNotifications(msg.callId));
  }
});

self.addEventListener('push', (event) => {
  let payload = {
    title: 'Temple Cinema',
    body: 'New update waiting for you.',
    url: '/',
    submissionId: '',
    tag: 'temple-submission-alert',
    type: '',
    kind: '',
    callId: '',
    callerAvatar: '',
    senderUid: '',
    senderAvatar: '',
    conversationId: '',
    isGroup: '',
  };

  if (event.data) {
    try {
      const raw = event.data.json();
      const nestedData = raw && raw.data && typeof raw.data === 'object' ? raw.data : {};
      const notif = raw && raw.notification && typeof raw.notification === 'object' ? raw.notification : {};
      if (raw && typeof raw === 'object') {
        payload = {
          title:
            String(nestedData.title || notif.title || raw.title || '') || payload.title,
          body: String(nestedData.body || notif.body || raw.body || '') || payload.body,
          url: String(nestedData.url || raw.url || '') || payload.url,
          submissionId: String(nestedData.submissionId || raw.submissionId || ''),
          tag: String(nestedData.tag || raw.tag || '') || payload.tag,
          type: String(nestedData.type || raw.type || nestedData.kind || raw.kind || ''),
          kind: String(nestedData.kind || raw.kind || nestedData.type || raw.type || ''),
          callId: String(nestedData.callId || raw.callId || ''),
          callerAvatar: String(nestedData.callerAvatar || raw.callerAvatar || ''),
          senderUid: String(nestedData.senderUid || raw.senderUid || ''),
          senderAvatar: String(nestedData.senderAvatar || raw.senderAvatar || ''),
          conversationId: String(nestedData.conversationId || raw.conversationId || ''),
          isGroup: String(nestedData.isGroup || raw.isGroup || ''),
        };
      }
    } catch {
      const txt = event.data.text();
      if (txt) {
        payload.body = txt;
      }
    }
  }

  if ((payload.type === 'call_ended' || payload.kind === 'call_ended') && payload.callId) {
    event.waitUntil(closeIncomingCallNotifications(payload.callId));
    return;
  }

  const isCall =
    (payload.type === 'incoming_call' || payload.kind === 'incoming_call') &&
    Boolean(payload.callId);

  if (isCall) {
    const callTag = 'incoming-call-' + payload.callId;
    event.waitUntil(
      self.registration.showNotification(payload.title || 'Incoming Call', {
        body: payload.body || 'Someone is calling you on Temple Cinema',
        icon: payload.callerAvatar || '/app-icon.jpg',
        badge: '/app-icon.jpg',
        tag: callTag,
        renotify: true,
        requireInteraction: true,
        silent: false,
        vibrate: [300, 200, 300, 200, 300],
        actions: [
          { action: 'accept', title: 'Accept' },
          { action: 'decline', title: 'Decline' },
        ],
        data: {
          url: '/?call=' + encodeURIComponent(payload.callId),
          type: 'incoming_call',
          kind: 'incoming_call',
          callId: payload.callId,
        },
      })
    );
    return;
  }

  if (payload.type === 'missed_call' || payload.kind === 'missed_call') {
    event.waitUntil(
      (async () => {
        if (payload.callId) {
          await closeIncomingCallNotifications(payload.callId);
        }
        await self.registration.showNotification(payload.title || 'Missed call', {
          body: payload.body || 'Tap to open chat',
          icon: payload.callerAvatar || payload.senderAvatar || '/app-icon.jpg',
          badge: '/app-icon.jpg',
          tag: payload.tag || (payload.callId ? 'missed-call-' + payload.callId : 'temple-missed-call'),
          renotify: true,
          data: {
            url: payload.url || '/',
            submissionId: payload.submissionId || '',
            kind: 'missed_call',
            type: 'missed_call',
            callId: payload.callId || '',
            senderUid: payload.senderUid || '',
            conversationId: payload.conversationId || '',
            isGroup: payload.isGroup === 'true',
          },
        });
      })()
    );
    return;
  }

  const isMessage = payload.type === 'new_message' || payload.kind === 'new_message';
  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: (isMessage ? payload.senderAvatar : '') || '/app-icon.jpg',
      badge: '/app-icon.jpg',
      tag: payload.tag || (isMessage ? 'temple-msg-alert' : 'temple-submission-alert'),
      renotify: true,
      data: {
        url: payload.url,
        submissionId: payload.submissionId,
        kind: payload.kind || '',
        type: payload.type || '',
        callId: payload.callId || '',
        senderUid: payload.senderUid || '',
        conversationId: payload.conversationId || '',
        isGroup: payload.isGroup === 'true',
      },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  const notification = event.notification;
  if (!notification) {
    return;
  }

  const action = event.action || '';
  const data = notification.data || {};

  if (notification.tag === 'temple-music-playing') {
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
    return;
  }

  if ((data.type === 'incoming_call' || data.kind === 'incoming_call') && data.callId) {
    const callId = data.callId;
    event.waitUntil(
      (async () => {
        if (action === 'decline' || action === 'decline-call') {
          try {
            const authRecord = await readSwAuthRecord();
            const idToken =
              authRecord && typeof authRecord.idToken === 'string' ? authRecord.idToken : '';
            const apiBase =
              authRecord && typeof authRecord.apiBaseUrl === 'string'
                ? authRecord.apiBaseUrl.replace(/\/+$/, '')
                : '';
            const endpoint = (apiBase || '') + '/api/decline-call';

            if (!idToken) {
              console.error('[SW] Decline failed: missing auth token (code: auth/missing-token)');
            } else {
              const resp = await fetch(endpoint, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  Authorization: 'Bearer ' + idToken,
                },
                body: JSON.stringify({ callId }),
              });
              if (!resp.ok) {
                const errPayload = await resp.json().catch(() => ({}));
                console.error(
                  '[SW] /api/decline-call failed:',
                  errPayload.code || 'http-' + resp.status,
                  errPayload
                );
              }
            }

            const clientList = await self.clients.matchAll({
              type: 'window',
              includeUncontrolled: true,
            });
            for (const client of clientList) {
              client.postMessage({
                type: 'TEMPLE_CALL_ACTION',
                callId,
                action: 'decline',
              });
            }
          } catch (err) {
            console.error(
              '[SW] Decline call error:',
              err && err.code ? err.code : 'sw/decline-call-error',
              err
            );
          } finally {
            notification.close();
            await closeIncomingCallNotifications(callId);
          }
          return;
        }

        notification.close();
        await closeIncomingCallNotifications(callId);

        const isAccept = action === 'accept' || action === 'answer-call';
        const targetPath = isAccept
          ? '/?call=' + encodeURIComponent(callId) + '&action=accept'
          : '/?call=' + encodeURIComponent(callId);

        const clientList = await self.clients.matchAll({
          type: 'window',
          includeUncontrolled: true,
        });
        for (const client of clientList) {
          if ('focus' in client) {
            await client.focus();
            client.postMessage({
              type: 'TEMPLE_CALL_ACTION',
              callId,
              action: isAccept ? 'accept' : 'open',
            });
            return;
          }
        }

        if (self.clients.openWindow) {
          await self.clients.openWindow(targetPath);
        }
      })()
    );
    return;
  }

  notification.close();
  const submissionId = typeof data.submissionId === 'string' ? data.submissionId : '';
  const isOpenChatNotif =
    data.type === 'new_message' ||
    data.kind === 'new_message' ||
    data.type === 'missed_call' ||
    data.kind === 'missed_call';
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
          if (isOpenChatNotif) {
            client.postMessage({
              type: 'TEMPLE_OPEN_CHAT',
              senderUid: typeof data.senderUid === 'string' ? data.senderUid : '',
              conversationId: typeof data.conversationId === 'string' ? data.conversationId : '',
              isGroup: Boolean(data.isGroup),
            });
          } else if (submissionId) {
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
