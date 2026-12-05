import { useEffect, useRef, useState } from 'react';
import { Check, Play, Volume2, VolumeX, Maximize2, Video } from 'lucide-react';
import { getFullImageUrl } from '../../utils/api';
import {
  requestVideoSlot,
  getAudibleKey,
  setAudibleKey,
  subscribeAudible
} from './media';

// How long each photo holds before the next item shows
const PHOTO_HOLD_MS = 1800;

const formatClock = (seconds) => {
  if (!Number.isFinite(seconds)) return '';
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/**
 * One style in the catalog. Tapping selects it; the gallery plays on its own:
 * the cover photo shows first, then each video in turn, once per visit.
 */
const StyleCard = ({
  service,
  media,
  selected,
  dimmed = false,
  autoplay = false,
  onSelect,
  onPreview,
  adminControls = null
}) => {
  const [index, setIndex] = useState(0);
  const [inView, setInView] = useState(false);
  const [pinned, setPinned] = useState(false); // visitor picked an item, stop the auto sequence
  const [played, setPlayed] = useState(false);
  const [videoReady, setVideoReady] = useState(false);
  const [videoDuration, setVideoDuration] = useState(null);
  const [muted, setMuted] = useState(true);

  const cardRef = useRef(null);
  const videoRef = useRef(null);

  const hasMedia = media.length > 0;
  const cover = media.find((m) => m.kind === 'image') || null;
  const hasVideo = media.some((m) => m.kind === 'video');
  const active = hasMedia ? media[Math.min(index, media.length - 1)] : null;
  const isActiveVideo = active?.kind === 'video';

  // Watch the card: near the viewport it counts as seen, mostly in view it may play
  useEffect(() => {
    const el = cardRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return undefined;

    const observer = new IntersectionObserver(
      ([entry]) => {
        setInView(entry.isIntersecting && entry.intersectionRatio >= 0.6);
      },
      { threshold: [0, 0.6, 1] }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Leaving the view rewinds to the cover, so coming back replays from the photo
  useEffect(() => {
    if (inView) return;
    setIndex(0);
    setPinned(false);
    setPlayed(false);
    setVideoReady(false);
    setMuted(true);
  }, [inView]);

  // Photos hand over to the next item after a short hold
  useEffect(() => {
    if (!inView || !autoplay || pinned || played) return undefined;
    if (!active || active.kind !== 'image' || media.length < 2) return undefined;
    const timer = setTimeout(() => setIndex((i) => i + 1), PHOTO_HOLD_MS);
    return () => clearTimeout(timer);
  }, [inView, autoplay, pinned, played, active, media.length]);

  // A video only plays while it is on screen and it holds a playback slot
  useEffect(() => {
    const el = videoRef.current;
    if (!isActiveVideo || !el || !inView || !(autoplay || pinned)) return undefined;

    const release = requestVideoSlot(service.id, () => {
      el.muted = true;
      el.play().catch(() => {});
    });
    return () => {
      release();
      el.pause();
    };
  }, [isActiveVideo, active?.id, inView, autoplay, pinned, service.id]);

  // Unmuting another card silences this one
  useEffect(() => subscribeAudible((key) => {
    if (key !== service.id) setMuted(true);
  }), [service.id]);

  const show = (nextIndex, byUser) => {
    if (byUser) {
      setPinned(true);
      setPlayed(false);
    }
    setVideoReady(false);
    setVideoDuration(null);
    setIndex(nextIndex);
  };

  const finishVideo = () => {
    if (autoplay && !pinned && index < media.length - 1) {
      show(index + 1, false);
      return;
    }
    // End of the reel: rest on the cover photo
    setPlayed(true);
    setPinned(false);
    show(0, false);
  };

  const toggleSound = (e) => {
    e.stopPropagation();
    const next = !muted;
    setMuted(next);
    if (videoRef.current) videoRef.current.muted = next;
    if (!next) setAudibleKey(service.id);
    else if (getAudibleKey() === service.id) setAudibleKey(null);
  };

  const replay = (e) => {
    e.stopPropagation();
    const firstVideo = media.findIndex((m) => m.kind === 'video');
    if (firstVideo >= 0) show(firstVideo, true);
  };

  return (
    <article
      ref={cardRef}
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      aria-label={`${service.name}, ${service.category || 'style'}`}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect();
        }
      }}
      className={`group relative flex flex-col text-left cursor-pointer select-none focus:outline-none ${
        dimmed ? 'opacity-55' : ''
      }`}
    >
      {/* Media stage */}
      <div
        className={`relative aspect-[3/4] w-full overflow-hidden rounded-2xl bg-vb-raise transition-shadow duration-200 ${
          selected
            ? 'ring-2 ring-vb-gold ring-offset-2 ring-offset-vb-bg'
            : 'group-hover:shadow-[0_0_0_1.5px_rgb(var(--vb-gold)/0.55),0_10px_30px_-12px_rgb(var(--vb-gold)/0.3)]'
        } group-focus-visible:ring-2 group-focus-visible:ring-vb-gold group-focus-visible:ring-offset-2 group-focus-visible:ring-offset-vb-bg`}
      >
        {!hasMedia && (
          <div className="flex h-full w-full flex-col items-center justify-center bg-vb-raise text-vb-ink p-4 text-center">
            <span className="vonne-font-display text-4xl sm:text-5xl font-semibold tracking-tight text-vb-gold">
              {service.name.trim().slice(0, 2).toUpperCase()}
            </span>
            <span className="mt-2 text-[11px] font-medium text-vb-soft line-clamp-1">
              {service.category || 'Studio Service'}
            </span>
          </div>
        )}

        {hasMedia && isActiveVideo && cover && (
          <img
            src={getFullImageUrl(cover.url)}
            alt=""
            aria-hidden="true"
            className="absolute inset-0 h-full w-full object-cover"
          />
        )}

        {hasMedia && !isActiveVideo && (
          <img
            key={active.id}
            src={getFullImageUrl(active.url)}
            alt={service.name}
            loading="lazy"
            className="vb-fade-in absolute inset-0 h-full w-full object-cover"
          />
        )}

        {hasMedia && isActiveVideo && (
          <video
            key={active.id}
            ref={videoRef}
            src={getFullImageUrl(active.url)}
            muted
            playsInline
            preload="metadata"
            aria-label={`${service.name} video`}
            onLoadedMetadata={(e) => setVideoDuration(e.currentTarget.duration)}
            onPlaying={() => setVideoReady(true)}
            onEnded={finishVideo}
            onError={finishVideo}
            className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-500 ${
              videoReady ? 'opacity-100' : 'opacity-0'
            }`}
          />
        )}

        {/* Selection control */}
        <div
          className={`absolute top-3 right-3 w-7 h-7 rounded-full flex items-center justify-center border transition-colors ${
            selected
              ? 'bg-vb-accent text-vb-on-accent border-vb-accent'
              : 'bg-vb-bg/75 text-vb-ink border-vb-border group-hover:border-vb-gold'
          }`}
        >
          {selected ? (
            <Check className="w-4 h-4" strokeWidth={2.25} />
          ) : (
            <span className="text-xs font-semibold leading-none">+</span>
          )}
        </div>

        {/* Video badge on the photo: a clip is waiting */}
        {hasVideo && !isActiveVideo && !adminControls && (
          <button
            type="button"
            onClick={replay}
            className="absolute top-3 left-3 inline-flex items-center gap-1 px-2 py-1 rounded-full text-[11px] font-semibold bg-vb-bg/75 text-vb-ink hover:bg-vb-bg transition-colors tabular-nums"
            aria-label={`Play ${service.name} video`}
            title="Play video"
          >
            <Play className="w-3 h-3 fill-current" strokeWidth={0} />
            {videoDuration ? formatClock(videoDuration) : <Video className="w-3 h-3" strokeWidth={1.75} />}
          </button>
        )}

        {/* Item dots */}
        {media.length > 1 && (
          <div
            className="absolute bottom-2.5 left-1/2 -translate-x-1/2 flex items-center gap-1.5"
            onClick={(e) => e.stopPropagation()}
          >
            {media.map((item, i) => (
              <button
                key={item.id}
                type="button"
                onClick={() => show(i, true)}
                aria-label={`Show ${item.kind} ${i + 1} of ${media.length}`}
                className={`h-1.5 rounded-full transition-all ${
                  i === index ? 'w-5 bg-white' : 'w-1.5 bg-white/60 hover:bg-white/90'
                }`}
              />
            ))}
          </div>
        )}

        {/* Sound (only meaningful while a clip is on screen) */}
        {isActiveVideo && (
          <button
            type="button"
            onClick={toggleSound}
            className="absolute bottom-2 right-2 w-8 h-8 rounded-full flex items-center justify-center bg-vb-bg/75 text-vb-ink hover:bg-vb-bg transition-colors"
            aria-label={muted ? `Unmute ${service.name} video` : `Mute ${service.name} video`}
            title={muted ? 'Unmute' : 'Mute'}
          >
            {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>
        )}

        {/* Quick look */}
        {hasMedia && onPreview && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onPreview();
            }}
            className="absolute bottom-2 left-2 w-8 h-8 rounded-full flex items-center justify-center bg-vb-bg/75 text-vb-ink hover:bg-vb-bg transition-colors shadow-sm"
            aria-label={`View ${service.name} in full screen`}
            title="View larger"
          >
            <Maximize2 className="w-3.5 h-3.5" strokeWidth={1.75} />
          </button>
        )}

        {adminControls}
      </div>

      {/* Name, duration, price */}
      <div className="pt-3 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm sm:text-[15px] font-semibold text-vb-ink leading-snug line-clamp-2">
            {service.name}
          </h3>
          <p className="text-xs text-vb-soft mt-0.5 tabular-nums">{service.durationLabel}</p>
        </div>
        <span className="vonne-font-mono font-semibold text-vb-gold text-xs sm:text-sm tabular-nums flex-shrink-0">
          {service.priceLabel}
        </span>
      </div>
    </article>
  );
};

export default StyleCard;
