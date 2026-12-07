import {
  activeOptions,
  hasOptions,
  formatPrice,
  servicePriceLabel,
  timeRangeLabel,
  formatMinutes,
  formatDurationLabel,
  lineLabel,
  summarizeOptions,
  resolveChoice
} from '../utils/serviceOptions';

const knotless = {
  id: 'svc-1',
  name: 'Knotless Braids',
  price: '30000.00',
  duration: 180,
  max_duration: 420,
  options: [
    { id: 'opt-big', name: 'Short – Big', price: '30000.00', duration: 180, max_duration: 240 },
    { id: 'opt-small', name: 'Long – Small', price: '60000.00', duration: 360, max_duration: 420 }
  ]
};

describe('service options helpers', () => {
  test('a service without an options list simply has none', () => {
    expect(hasOptions({ name: 'Wash' })).toBe(false);
    expect(hasOptions({ options: [] })).toBe(false);
    expect(hasOptions(knotless)).toBe(true);
    expect(activeOptions(null)).toEqual([]);
  });

  test('prices read "from ₦X" while options set the price', () => {
    expect(formatPrice('30000.00')).toBe('₦30,000');
    expect(formatPrice('not a number')).toBe('₦0');
    expect(servicePriceLabel({ price: 25000 })).toBe('₦25,000');
    expect(servicePriceLabel(knotless)).toBe('from ₦30,000');
  });

  test('times read as a range when they can run longer', () => {
    expect(timeRangeLabel(60, null)).toBe('60 mins');
    expect(timeRangeLabel(180, 240)).toBe('180 – 240 mins');
    // The public page speaks in hours
    expect(formatMinutes(45)).toBe('45 min');
    expect(formatMinutes(90)).toBe('1½ hrs');
    expect(formatMinutes(150)).toBe('2½ hrs');
    expect(formatMinutes(170)).toBe('2 hrs 50 min');
    expect(formatDurationLabel(180, 420)).toBe('3 hrs–7 hrs');
    expect(formatDurationLabel(90)).toBe('1½ hrs');
  });

  test('a booked line reads "Style – Option"', () => {
    expect(lineLabel('Knotless Braids', 'Short – Big')).toBe('Knotless Braids – Short – Big');
    expect(lineLabel('Regular Wash', null)).toBe('Regular Wash');
  });

  test('the options say what the style itself costs and takes', () => {
    expect(summarizeOptions(knotless.options)).toEqual({ price: 30000, duration: 180, maxDuration: 420 });
    expect(summarizeOptions([])).toEqual({ price: 0, duration: 0, maxDuration: 0 });
  });

  test('a choice takes the price and time of the option, or of the style when it has none', () => {
    expect(resolveChoice(knotless, 'opt-small')).toEqual({
      serviceId: 'svc-1',
      name: 'Knotless Braids',
      optionId: 'opt-small',
      optionName: 'Long – Small',
      price: 60000,
      duration: 360,
      maxDuration: 420
    });

    // No option chosen yet for a style that has them
    expect(resolveChoice(knotless, undefined)).toBeNull();
    expect(resolveChoice(knotless, 'opt-gone')).toBeNull();

    expect(resolveChoice({ id: 'svc-2', name: 'Regular Wash', price: '6000', duration: 45 }, undefined)).toEqual({
      serviceId: 'svc-2',
      name: 'Regular Wash',
      optionId: null,
      optionName: null,
      price: 6000,
      duration: 45,
      maxDuration: 45
    });
    expect(resolveChoice(null, 'opt-big')).toBeNull();
  });
});
