// Service options: the named versions of a style (e.g. "Short – Small"), each
// with its own price and time. Shared by every screen that shows or picks them.

/** The options a customer or staff member can choose from */
export const activeOptions = (service) => (Array.isArray(service?.options) ? service.options : []);

export const hasOptions = (service) => activeOptions(service).length > 0;

/** "₦30,000", the way prices read on the booking page */
export const formatPrice = (amount) => {
  const num = Number(amount);
  if (!Number.isFinite(num)) return '₦0';
  return `₦${num.toLocaleString('en-NG')}`;
};

/** "₦30,000" for a plain service; "from ₦30,000" when its options set the price */
export const servicePriceLabel = (service) => (
  hasOptions(service) ? `from ${formatPrice(service.price)}` : formatPrice(service.price)
);

/** "60 mins", or "180 – 240 mins" when the time can run longer */
export const timeRangeLabel = (duration, maxDuration) => {
  const shortest = Number(duration);
  const longest = Number(maxDuration);
  if (!Number.isFinite(shortest)) return '';
  if (Number.isFinite(longest) && longest > shortest) return `${shortest} – ${longest} mins`;
  return `${shortest} mins`;
};

export const serviceTimeLabel = (service) => timeRangeLabel(service.duration, service.max_duration);

// "45 min", "1½ hrs", "5 hrs 30 min": people think in hours when it comes to braids
export const formatMinutes = (minutes) => {
  const m = parseInt(minutes, 10);
  if (!m) return '';
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (!h) return `${r} min`;
  if (r === 0) return `${h} hr${h > 1 ? 's' : ''}`;
  if (r === 30) return `${h}½ hrs`;
  return `${h} hr${h > 1 ? 's' : ''} ${r} min`;
};

// "1½ hrs", or "3–4 hrs" when the time can run longer
export const formatDurationLabel = (duration, maxDuration) => {
  const d = parseInt(duration, 10) || 60;
  const maxD = parseInt(maxDuration, 10);
  if (maxD && maxD > d) return `${formatMinutes(d)}–${formatMinutes(maxD)}`;
  return formatMinutes(d);
};

/** "Style – Option", or just the style's name when no option was chosen */
export const lineLabel = (name, optionName) => (optionName ? `${name} – ${optionName}` : name);

/**
 * What a list of options says about the style itself: its lowest price, its
 * shortest time and its longest one.
 */
export const summarizeOptions = (options) => {
  // An option still being typed has no price or time yet, so blanks are left out
  const numbers = (read) => options
    .map((option) => read(option))
    .filter((value) => value !== '' && value !== null && value !== undefined)
    .map(Number)
    .filter(Number.isFinite);
  const prices = numbers((option) => option.price);
  const shortest = numbers((option) => option.duration);
  const longest = numbers((option) => option.max_duration || option.duration);
  return {
    price: prices.length ? Math.min(...prices) : 0,
    duration: shortest.length ? Math.min(...shortest) : 0,
    maxDuration: longest.length ? Math.max(...longest) : 0
  };
};

/**
 * The price and time a booking takes: those of the chosen option, or of the
 * service itself when it has none. Returns null while a style with options has
 * no option chosen yet.
 */
export const resolveChoice = (service, optionId) => {
  if (!service) return null;
  const options = activeOptions(service);
  const toNumber = (value) => Number(value) || 0;
  if (options.length === 0) {
    return {
      serviceId: service.id,
      name: service.name,
      optionId: null,
      optionName: null,
      price: toNumber(service.price),
      duration: toNumber(service.duration),
      maxDuration: toNumber(service.max_duration || service.duration)
    };
  }
  const option = options.find((o) => String(o.id) === String(optionId));
  if (!option) return null;
  return {
    serviceId: service.id,
    name: service.name,
    optionId: option.id,
    optionName: option.name,
    price: toNumber(option.price),
    duration: toNumber(option.duration),
    maxDuration: toNumber(option.max_duration || option.duration)
  };
};
