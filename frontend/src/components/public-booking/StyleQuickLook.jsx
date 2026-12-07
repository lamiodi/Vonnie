import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, X, Check } from 'lucide-react';
import { getFullImageUrl } from '../../utils/api';

/**
 * Full-screen look at one style: photo and videos large, with a one-tap select.
 */
const StyleQuickLook = ({
  service,
  media,
  initialIndex = 0,
  selected,
  selectLabel = 'Select this style',
  onClose,
  onSelect
}) => {
  const [index, setIndex] = useState(
    Math.max(0, Math.min(initialIndex, Math.max(media.length - 1, 0)))
  );
  const items = media.length > 0 ? media : [];
  const item = items[index] || null;

  const step = (delta) => setIndex((i) => (i + delta + items.length) % items.length);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
      if (items.length > 1 && e.key === 'ArrowLeft') step(-1);
      if (items.length > 1 && e.key === 'ArrowRight') step(1);
    };
    window.addEventListener('keydown', onKey);
    const { overflow } = document.body.style;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
    };
  }, [items.length, onClose]);

  return (
    <div
      className="fixed inset-0 z-50 bg-vb-bg/95 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`${service.name} gallery`}
    >
      <div
        className="relative w-full max-w-[520px] max-h-full flex flex-col rounded-2xl overflow-hidden bg-vb-surface text-vb-ink"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold truncate">{service.name}</h3>
            <p className="text-xs text-vb-soft tabular-nums">
              {items.length > 0 ? `${index + 1} / ${items.length} · ` : ''}
              {service.durationLabel} · {service.priceLabel}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-full text-vb-soft hover:text-vb-ink hover:bg-white/10 transition-colors"
            aria-label="Close gallery"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="relative aspect-[3/4] w-full max-h-[68vh] bg-black">
          {!item && (
            <div className="flex h-full items-center justify-center vonne-font-display text-5xl font-semibold text-vb-gold">
              {service.name.trim().slice(0, 2).toUpperCase()}
            </div>
          )}
          {item?.kind === 'image' && (
            <img
              key={item.id}
              src={getFullImageUrl(item.url)}
              alt={service.name}
              className="vb-fade-in w-full h-full object-cover"
            />
          )}
          {item?.kind === 'video' && (
            <video
              key={item.id}
              src={getFullImageUrl(item.url)}
              controls
              autoPlay
              playsInline
              className="w-full h-full object-contain bg-black"
            />
          )}

          {items.length > 1 && (
            <>
              <button
                type="button"
                onClick={() => step(-1)}
                className="absolute left-2 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-vb-bg/75 text-vb-ink flex items-center justify-center hover:bg-vb-bg"
                aria-label="Previous"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
              <button
                type="button"
                onClick={() => step(1)}
                className="absolute right-2 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-vb-bg/75 text-vb-ink flex items-center justify-center hover:bg-vb-bg"
                aria-label="Next"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            </>
          )}
        </div>

        <div className="p-3 sm:p-4">
          <button
            type="button"
            onClick={() => {
              if (!selected) onSelect();
              onClose();
            }}
            className={`w-full py-3 rounded-full text-sm font-semibold transition-colors inline-flex items-center justify-center gap-2 ${
              selected ? 'bg-white/10 text-vb-ink border border-white/20' : 'bg-vb-accent text-vb-on-accent hover:bg-vb-accent-hover'
            }`}
          >
            {selected ? (
              <>
                <Check className="w-4 h-4" strokeWidth={2.25} /> Selected
              </>
            ) : (
              selectLabel
            )}
          </button>
        </div>
      </div>
    </div>
  );
};

export default StyleQuickLook;
