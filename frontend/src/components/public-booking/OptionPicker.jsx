import { useEffect, useRef } from 'react';
import { X, Check } from 'lucide-react';
import { activeOptions, formatDurationLabel, formatPrice } from '../../utils/serviceOptions';

/**
 * The options of one style, one tap to pick one. A style with options is only
 * ever chosen this way, because each option has its own price and time.
 */
const OptionPicker = ({ service, selectedOptionId, onPick, onClose }) => {
  const options = activeOptions(service);
  const headingRef = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  // The page behind stays still, and Escape closes
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') closeRef.current();
    };
    window.addEventListener('keydown', onKey);
    const { overflow } = document.body.style;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
    };
  }, []);

  // Focus lands on the heading, so it is announced where we are
  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  if (options.length === 0) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-vb-bg/95 backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-6"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="option-picker-title"
    >
      <div
        className="relative w-full sm:max-w-[520px] max-h-[88vh] flex flex-col rounded-t-3xl sm:rounded-2xl overflow-hidden bg-vb-surface text-vb-ink"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 px-4 py-3 border-b border-vb-line">
          <div className="min-w-0">
            <h3
              id="option-picker-title"
              ref={headingRef}
              tabIndex={-1}
              className="text-base font-semibold text-vb-ink outline-none"
            >
              {service.name}
            </h3>
            <p className="text-xs text-vb-soft mt-0.5 tabular-nums">
              {options.length} option{options.length === 1 ? '' : 's'} · from {formatPrice(service.price)} · pick one
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 -mr-1 rounded-full text-vb-soft hover:text-vb-ink hover:bg-white/10 transition-colors"
            aria-label="Close options"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <ul className="overflow-y-auto overscroll-contain p-2 sm:p-3 space-y-2">
          {options.map((option) => {
            const isSelected = String(option.id) === String(selectedOptionId);
            return (
              <li key={option.id}>
                <button
                  type="button"
                  onClick={() => onPick(option)}
                  aria-pressed={isSelected}
                  className={`w-full flex items-center justify-between gap-4 p-3 rounded-xl border text-left transition-colors ${
                    isSelected
                      ? 'border-vb-gold bg-vb-gold/10'
                      : 'border-vb-line bg-vb-field hover:border-vb-gold/60'
                  }`}
                >
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-vb-ink">{option.name}</span>
                    <span className="block text-xs text-vb-soft tabular-nums mt-0.5">
                      {formatDurationLabel(option.duration, option.max_duration)}
                    </span>
                  </span>
                  <span className="flex items-center gap-2 flex-shrink-0">
                    <span className="vonne-font-mono text-sm font-semibold text-vb-gold tabular-nums">
                      {formatPrice(option.price)}
                    </span>
                    <span
                      className={`w-6 h-6 rounded-full flex items-center justify-center border ${
                        isSelected
                          ? 'bg-vb-accent border-vb-accent text-vb-on-accent'
                          : 'border-vb-border text-transparent'
                      }`}
                      aria-hidden="true"
                    >
                      <Check className="w-3.5 h-3.5" strokeWidth={2.5} />
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
};

export default OptionPicker;
