import type { ChatMessage, ChatRoomId } from '../types/cinema';

/**
 * Pure snapshot merger used by CommunityChat and unit tests.
 * - Combines Firestore snapshot messages, WebSocket/HTTP messages, and optimistic messages
 * - Replaces optimistic pending entries as soon as the persisted message (same id or clientId) arrives
 * - Filters strictly by room (never by sender userId)
 * - Sorts chronologically oldest -> newest
 */
export function mergeCommunitySnapshots(params: {
  room: ChatRoomId;
  firestoreMessages?: ChatMessage[];
  wsMessages?: ChatMessage[];
  optimisticMessages?: ChatMessage[];
}): ChatMessage[] {
  const {
    room,
    firestoreMessages = [],
    wsMessages = [],
    optimisticMessages = [],
  } = params;

  const byId = new Map<string, ChatMessage>();
  const resolvedClientIds = new Set<string>();

  const ingest = (msg: ChatMessage, authoritative: boolean) => {
    if (msg.room !== room) return;
    if (msg.clientId && authoritative) {
      resolvedClientIds.add(msg.clientId);
    }
    const existing = byId.get(msg.id);
    if (!existing) {
      byId.set(msg.id, msg);
      return;
    }
    if (authoritative || existing.optimistic) {
      byId.set(msg.id, {
        ...existing,
        ...msg,
        optimistic: false,
        failed: false,
      });
    }
  };

  for (const m of wsMessages) {
    ingest(m, !m.optimistic);
  }
  for (const m of firestoreMessages) {
    ingest(m, true);
  }
  for (const opt of optimisticMessages) {
    if (opt.room !== room) continue;
    if (byId.has(opt.id)) continue;
    if (opt.clientId && resolvedClientIds.has(opt.clientId)) continue;
    byId.set(opt.id, opt);
  }

  return Array.from(byId.values()).sort((a, b) => {
    const tA = Date.parse(a.timestamp) || 0;
    const tB = Date.parse(b.timestamp) || 0;
    if (tA !== tB) return tA - tB;
    return a.id.localeCompare(b.id);
  });
}
