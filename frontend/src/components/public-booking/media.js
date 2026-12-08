import { getMediaKind } from '../../utils/api';

/**
 * A service's gallery as one ordered list for the card: photos first, then
 * videos, each in ranked order. The photo shows, then the clips play.
 */
export function buildMediaList(service) {
  if (!service) return [];

  const raw = Array.isArray(service.images) && service.images.length > 0
    ? service.images
    : (service.image_url ? [{ id: 'primary', image_url: service.image_url }] : []);

  const items = [];
  const seen = new Set();
  raw.forEach((item, i) => {
    const url = typeof item === 'string' ? item : item?.image_url;
    if (!url || seen.has(url)) return;
    seen.add(url);
    const ranking = Number(item?.ranking);
    items.push({
      id: item?.id || `media-${i}`,
      url,
      ranking: Number.isFinite(ranking) && ranking > 0 ? ranking : i + 1,
      kind: getMediaKind(typeof item === 'string' ? { image_url: url } : item)
    });
  });

  const byRank = (a, b) => a.ranking - b.ranking;
  const photos = items.filter((m) => m.kind === 'image').sort(byRank);
  const videos = items.filter((m) => m.kind === 'video').sort(byRank);
  return [...photos, ...videos];
}

// Only a couple of clips stream at a time so a grid of cards stays kind to
// mobile data. Returns a release function; onGrant fires when it is this
// card's turn (immediately if a slot is free). A clip the visitor tapped for
// is urgent: it starts at once instead of waiting behind the automatic ones.
const MAX_PLAYING = 2;
const playing = new Set();
const waiting = [];

export function requestVideoSlot(key, onGrant, { urgent = false } = {}) {
  let released = false;

  if (playing.has(key) || urgent || playing.size < MAX_PLAYING) {
    playing.add(key);
    onGrant();
  } else {
    waiting.push({ key, onGrant });
  }

  return () => {
    if (released) return;
    released = true;
    if (playing.delete(key)) {
      // An urgent clip can leave more than MAX_PLAYING on, so a turn only
      // opens up once the count is back under the limit
      const next = playing.size < MAX_PLAYING ? waiting.shift() : null;
      if (next) {
        playing.add(next.key);
        next.onGrant();
      }
    } else {
      const idx = waiting.findIndex((w) => w.key === key);
      if (idx >= 0) waiting.splice(idx, 1);
    }
  };
}

// One card may make sound at a time; unmuting a card mutes the others
let audibleKey = null;
const audioListeners = new Set();

export const getAudibleKey = () => audibleKey;

export function setAudibleKey(key) {
  audibleKey = key;
  audioListeners.forEach((fn) => fn(key));
}

export function subscribeAudible(fn) {
  audioListeners.add(fn);
  return () => audioListeners.delete(fn);
}

/**
 * Whether clips may start on their own. Needs scroll tracking in the browser,
 * and stays off when the visitor asked for less motion or less data.
 */
export function autoplayIsPossible() {
  if (typeof window === 'undefined' || !('IntersectionObserver' in window)) return false;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return false;
  if (typeof navigator !== 'undefined' && navigator.connection?.saveData) return false;
  return true;
}
