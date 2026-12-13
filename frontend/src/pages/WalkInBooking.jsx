import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import axios from 'axios';
import Calendar from 'react-calendar';
import 'react-calendar/dist/Calendar.css';
import {
  Clock,
  User,
  Phone,
  Mail,
  ArrowLeft,
  Zap,
  Calendar as CalendarIcon,
  ChevronDown,
  ChevronUp,
  Loader2,
  CheckCircle2,
} from 'lucide-react';
import { API_BASE_URL } from '../utils/api';
import { handleError, handleSuccess } from '../utils/errorHandler';
import { validatePhoneFormat, sanitizePhone } from '../utils/phone';
import { useAuth } from '../contexts/AuthContext';
import '../components/public-booking/theme.css';
import {
  getLagosTodayDate,
  getInitialBookingDate,
  formatCalendarDateStr,
  getLagosNowISO,
  startOfCalendarDay,
  isTuesdayDate,
  isPastLagosSlot,
  syncServerTimeFromResponse,
  subscribeServerTime,
  getServerTimeVersion,
} from '../utils/lagosTime';

const endpoints = {
  availableSlots: `${API_BASE_URL}/public/bookings/available-slots`,
  createBooking: `${API_BASE_URL}/public/bookings`,
};

const addDays = (date, days) => {
  const next = new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
  next.setHours(0, 0, 0, 0);
  return next;
};

const formatTime12h = (timeStr) => {
  if (!timeStr || typeof timeStr !== 'string') return '';
  const [rawH, rawM] = timeStr.split(':');
  const hour = Number.parseInt(rawH, 10);
  const minute = Number.parseInt(rawM, 10);
  if (Number.isNaN(hour) || Number.isNaN(minute)) return timeStr;
  const period = hour >= 12 ? 'PM' : 'AM';
  const displayHour = hour % 12 === 0 ? 12 : hour % 12;
  return `${displayHour}:${String(minute).padStart(2, '0')} ${period}`;
};

const parseSlot = (slot) => {
  if (typeof slot === 'string') {
    return {
      time: slot,
      display: formatTime12h(slot),
      available: true,
    };
  }
  const time = slot?.time || '';
  return {
    time,
    display: slot?.display || formatTime12h(time),
    available: slot?.available !== false,
  };
};

const getQuickDateOptions = () => {
  const today = getLagosTodayDate();
  const todayStr = formatCalendarDateStr(today);
  const tomorrowStr = formatCalendarDateStr(addDays(today, 1));
  const options = [];
  let offset = 0;

  while (options.length < 3 && offset < 10) {
    const candidate = addDays(today, offset);
    offset += 1;
    if (isTuesdayDate(candidate)) continue;
    const dateStr = formatCalendarDateStr(candidate);
    let label;
    if (dateStr === todayStr) {
      label = 'Today';
    } else if (dateStr === tomorrowStr) {
      label = 'Tomorrow';
    } else {
      label = candidate.toLocaleDateString('en-US', {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
      });
    }
    options.push({ date: candidate, dateStr, label });
  }

  return options;
};

const WalkInBooking = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const hasStaffSession = Boolean(
    user || (typeof window !== 'undefined' && window.localStorage?.getItem('token'))
  );
  const slotsAbortRef = useRef(null);
  const dateTouchedRef = useRef(false);
  const [serverTimeVersion, setServerTimeVersion] = useState(() => getServerTimeVersion());

  const [timingMode, setTimingMode] = useState('now'); // 'now' | 'slot'
  const [formData, setFormData] = useState({
    customer_name: '',
    customer_phone: '',
    customer_email: '',
    instagram_handle: '',
    booking_date: getInitialBookingDate(),
    booking_time: '',
    notes: '',
  });
  const [showOptionalFields, setShowOptionalFields] = useState(false);
  const [availableSlots, setAvailableSlots] = useState([]);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [slotsError, setSlotsError] = useState('');
  const [validationErrors, setValidationErrors] = useState({});
  const [isSubmitting, setIsSubmitting] = useState(false);

  const quickDates = useMemo(() => getQuickDateOptions(), [serverTimeVersion]);
  const selectedDateStr = useMemo(
    () => formatCalendarDateStr(formData.booking_date),
    [formData.booking_date]
  );

  const groupedSlots = useMemo(() => {
    const groups = [
      { key: 'morning', label: 'Morning', slots: [] },
      { key: 'afternoon', label: 'Afternoon', slots: [] },
      { key: 'evening', label: 'Evening', slots: [] },
    ];

    availableSlots.forEach((slot) => {
      if (isPastLagosSlot(selectedDateStr, slot.time)) return;
      const hour = Number.parseInt(String(slot.time).split(':')[0], 10);
      if (!Number.isNaN(hour) && hour < 12) {
        groups[0].slots.push(slot);
      } else if (!Number.isNaN(hour) && hour >= 17) {
        groups[2].slots.push(slot);
      } else {
        groups[1].slots.push(slot);
      }
    });

    return groups.filter((group) => group.slots.length > 0);
  }, [availableSlots, selectedDateStr]);

  const fetchAvailableSlots = async (dateObj) => {
    if (!dateObj) return;
    if (slotsAbortRef.current) {
      slotsAbortRef.current.abort();
    }
    const controller = new AbortController();
    slotsAbortRef.current = controller;

    const dateStr = formatCalendarDateStr(dateObj);
    setLoadingSlots(true);
    setSlotsError('');

    try {
      const response = await axios.get(`${endpoints.availableSlots}?date=${dateStr}`, {
        signal: controller.signal,
        timeout: 15000,
      });
      syncServerTimeFromResponse(response);
      const rawSlots = Array.isArray(response.data)
        ? response.data
        : response.data?.available_slots || response.data?.slots || [];
      const parsed = rawSlots
        .map(parseSlot)
        .filter((s) => s.time && s.available !== false && !isPastLagosSlot(dateStr, s.time));
      setAvailableSlots(parsed);
    } catch (err) {
      if (axios.isCancel(err) || err.name === 'CanceledError' || err.code === 'ERR_CANCELED') {
        return;
      }
      setAvailableSlots([]);
      setSlotsError('Could not load available times. Please try another date.');
    } finally {
      setLoadingSlots(false);
    }
  };

  useEffect(() => {
    if (timingMode === 'slot') {
      fetchAvailableSlots(formData.booking_date);
    }
    return () => {
      if (slotsAbortRef.current) {
        slotsAbortRef.current.abort();
      }
    };
  }, [timingMode, formData.booking_date]);

  useEffect(() => {
    return subscribeServerTime((version) => {
      setServerTimeVersion(version);
      if (dateTouchedRef.current) return;
      const syncedInitial = getInitialBookingDate();
      setFormData((prev) => {
        if (formatCalendarDateStr(prev.booking_date) === formatCalendarDateStr(syncedInitial)) {
          return prev;
        }
        return { ...prev, booking_date: syncedInitial, booking_time: '' };
      });
    });
  }, []);

  const handleFieldChange = (field, value) => {
    setFormData((prev) => ({ ...prev, [field]: value }));
    if (validationErrors[field]) {
      setValidationErrors((prev) => ({ ...prev, [field]: '' }));
    }
  };

  const handleDateChange = (nextDate) => {
    dateTouchedRef.current = true;
    const normalized = startOfCalendarDay(nextDate);
    setFormData((prev) => ({
      ...prev,
      booking_date: normalized,
      booking_time: '',
    }));
    if (validationErrors.booking_time) {
      setValidationErrors((prev) => ({ ...prev, booking_time: '' }));
    }
  };

  const validateForm = () => {
    const errors = {};
    if (!formData.customer_name.trim()) {
      errors.customer_name = 'Name is required';
    }

    const sanitizedPhone = sanitizePhone(formData.customer_phone);
    if (!sanitizedPhone) {
      errors.customer_phone = 'Phone number is required';
    } else {
      const phoneError = validatePhoneFormat(sanitizedPhone);
      if (phoneError) {
        errors.customer_phone = phoneError;
      }
    }

    if (formData.customer_email.trim()) {
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(formData.customer_email.trim())) {
        errors.customer_email = 'Please enter a valid email address';
      }
    }

    if (timingMode === 'slot' && !formData.booking_time) {
      errors.booking_time = 'Time is required';
    }

    setValidationErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!validateForm()) {
      return;
    }

    setIsSubmitting(true);
    try {
      const sanitizedPhone = sanitizePhone(formData.customer_phone);
      const scheduledTime =
        timingMode === 'now'
          ? getLagosNowISO().iso
          : `${formatCalendarDateStr(formData.booking_date)}T${formData.booking_time}:00+01:00`;

      const payload = {
        customer_name: formData.customer_name.trim(),
        customer_phone: sanitizedPhone,
        customer_email: formData.customer_email.trim() || undefined,
        instagram_handle: formData.instagram_handle.trim() || undefined,
        scheduled_time: scheduledTime,
        notes: formData.notes.trim(),
        customer_type: 'walk_in',
        service_now: timingMode === 'now',
        service_ids: [],
      };

      const response = await axios.post(endpoints.createBooking, payload);
      handleSuccess('Booking created successfully!');
      navigate('/booking-confirmation', {
        state: { bookingData: response.data?.data || response.data },
      });
    } catch (error) {
      handleError(error, 'Failed to create walk-in booking');
    } finally {
      setIsSubmitting(false);
    }
  };

  const selectedDateIsTuesday = isTuesdayDate(formData.booking_date);

  return (
    <div className="vonne-booking-root min-h-screen bg-vb-bg text-vb-ink">
      {/* Studio Header */}
      <header className="sticky top-0 z-30 border-b border-vb-border bg-vb-bg/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <Link
              to="/public-booking"
              className="inline-flex items-center gap-1.5 rounded-full border border-vb-border bg-vb-surface px-3 py-1.5 text-xs font-medium text-vb-ink transition-colors hover:border-vb-gold hover:text-vb-gold"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Booking
            </Link>
            {hasStaffSession && (
              <Link
                to="/dashboard"
                className="inline-flex items-center rounded-full border border-vb-border px-3 py-1.5 text-xs font-medium text-vb-soft transition-colors hover:border-vb-ink hover:text-vb-ink"
              >
                Dashboard
              </Link>
            )}
          </div>

          <div className="flex items-center gap-3">
            <p className="hidden md:block text-xs text-vb-soft">
              Mon, Wed–Sat 9:00am–8:30pm · Sun 12:30pm–7pm
            </p>
            <img
              src="/logo.png"
              alt="Vonne X2x Studio"
              className="h-8 w-auto object-contain"
              onError={(e) => {
                e.currentTarget.style.display = 'none';
              }}
            />
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-2xl px-4 py-6 sm:px-6 sm:py-10">
        <div className="mb-6 text-center sm:text-left">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-vb-gold/40 bg-vb-gold/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-vb-gold">
            <Zap className="h-3 w-3" />
            Fast Check-in
          </span>
          <h1 className="vonne-font-display mt-3 text-3xl font-bold tracking-tight text-vb-ink sm:text-4xl">
            Walk-In Booking
          </h1>
          <p className="mt-2 text-sm text-vb-soft">
            In the studio right now or stopping by later today? Check in in under 30 seconds.
          </p>
          <p className="mt-1.5 text-xs text-vb-soft md:hidden">
            Mon, Wed–Sat 9:00am–8:30pm · Sun 12:30pm–7pm
          </p>
        </div>

        <form
          onSubmit={handleSubmit}
          noValidate
          className="rounded-2xl border border-vb-border bg-vb-surface p-5 shadow-xl sm:p-7 space-y-6"
        >
          {/* Step 1: Timing Selection */}
          <section aria-labelledby="walkin-timing-heading" className="space-y-4">
            <div className="flex items-center justify-between">
              <h2
                id="walkin-timing-heading"
                className="text-sm font-semibold uppercase tracking-wider text-vb-gold"
              >
                1. When do you need service?
              </h2>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => {
                  setTimingMode('now');
                  if (validationErrors.booking_time) {
                    setValidationErrors((prev) => ({ ...prev, booking_time: '' }));
                  }
                }}
                aria-pressed={timingMode === 'now'}
                className={`flex items-start gap-3 rounded-xl border p-4 text-left transition-all ${
                  timingMode === 'now'
                    ? 'border-vb-gold bg-vb-gold/15 ring-1 ring-vb-gold'
                    : 'border-vb-border bg-vb-field hover:border-vb-ink/40'
                }`}
              >
                <div
                  className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                    timingMode === 'now' ? 'bg-vb-gold text-vb-bg' : 'bg-vb-raise text-vb-soft'
                  }`}
                >
                  <Zap className="h-4 w-4" />
                </div>
                <div>
                  <div className="text-sm font-semibold text-vb-ink">⚡ Service Now</div>
                  <p className="mt-0.5 text-xs text-vb-soft">
                    Immediate queue / In-salon customer
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setTimingMode('slot')}
                aria-pressed={timingMode === 'slot'}
                className={`flex items-start gap-3 rounded-xl border p-4 text-left transition-all ${
                  timingMode === 'slot'
                    ? 'border-vb-gold bg-vb-gold/15 ring-1 ring-vb-gold'
                    : 'border-vb-border bg-vb-field hover:border-vb-ink/40'
                }`}
              >
                <div
                  className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                    timingMode === 'slot' ? 'bg-vb-gold text-vb-bg' : 'bg-vb-raise text-vb-soft'
                  }`}
                >
                  <CalendarIcon className="h-4 w-4" />
                </div>
                <div>
                  <div className="text-sm font-semibold text-vb-ink">📅 Schedule Slot</div>
                  <p className="mt-0.5 text-xs text-vb-soft">
                    Pick a time today or upcoming
                  </p>
                </div>
              </button>
            </div>

            {timingMode === 'now' ? (
              <div className="flex items-start gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3.5 text-xs text-emerald-200">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                <div>
                  <p className="font-medium text-emerald-100">
                    You&apos;ll join today&apos;s walk-in queue immediately.
                  </p>
                  <p className="mt-0.5 text-emerald-200/80">
                    No slot selection required — our front desk is notified right away.
                  </p>
                </div>
              </div>
            ) : (
              <div className="space-y-4 rounded-xl border border-vb-border bg-vb-field p-4">
                {/* Quick date pills */}
                <div>
                  <p className="mb-2 text-xs font-medium text-vb-soft">Quick Select Day</p>
                  <div className="flex flex-wrap gap-2">
                    {quickDates.map((item) => {
                      const active = item.dateStr === selectedDateStr;
                      return (
                        <button
                          key={item.dateStr}
                          type="button"
                          onClick={() => handleDateChange(item.date)}
                          className={`rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
                            active
                              ? 'border-vb-gold bg-vb-gold text-vb-bg'
                              : 'border-vb-border bg-vb-surface text-vb-ink hover:border-vb-gold/60'
                          }`}
                        >
                          {item.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Calendar */}
                <div className="rounded-xl border border-vb-gold/30 bg-[#181614] p-3.5 shadow-inner">
                  <Calendar
                    onChange={handleDateChange}
                    value={formData.booking_date}
                    className="vonne-calendar"
                    minDate={getLagosTodayDate()}
                    tileDisabled={({ date, view }) => view === 'month' && date.getDay() === 2}
                  />
                  <div className="mt-3 flex items-center justify-between border-t border-vb-border/80 pt-2.5 text-xs">
                    <span className="text-vb-soft">Tuesdays: studio closed</span>
                    <span className="font-semibold text-vb-gold tabular-nums">
                      {formData.booking_date.toLocaleDateString('en-US', {
                        weekday: 'short',
                        month: 'short',
                        day: 'numeric',
                      })}
                    </span>
                  </div>
                </div>

                {/* Time Slots */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-vb-ink">
                      <Clock className="h-3.5 w-3.5 text-vb-gold" />
                      Available Times
                    </span>
                    {formData.booking_time && (
                      <span className="text-xs font-medium text-vb-gold">
                        Selected: {formatTime12h(formData.booking_time)}
                      </span>
                    )}
                  </div>

                  {loadingSlots ? (
                    <div className="flex items-center justify-center gap-2 py-6 text-xs text-vb-soft">
                      <Loader2 className="h-4 w-4 animate-spin text-vb-gold" />
                      Loading available times...
                    </div>
                  ) : slotsError ? (
                    <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2.5 text-xs text-red-300">
                      {slotsError}
                    </p>
                  ) : availableSlots.length === 0 ? (
                    <p className="rounded-lg border border-vb-border bg-vb-surface px-3 py-2.5 text-xs text-vb-soft">
                      {selectedDateIsTuesday
                        ? "We're closed on Tuesdays. Please choose Today, Tomorrow, or another open day."
                        : 'No available slots for this date. Please select another day.'}
                    </p>
                  ) : (
                    <div className="space-y-3">
                      {groupedSlots.map((group) => (
                        <div key={group.key}>
                          <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-vb-soft">
                            {group.label}
                          </p>
                          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                            {group.slots.map((slot) => {
                              const isSelected = formData.booking_time === slot.time;
                              return (
                                <button
                                  key={slot.time}
                                  type="button"
                                  onClick={() => {
                                    handleFieldChange('booking_time', slot.time);
                                  }}
                                  className={`rounded-lg border px-2.5 py-2 text-xs font-medium transition-all ${
                                    isSelected
                                      ? 'bg-black text-white border-black ring-2 ring-vb-gold'
                                      : 'border-vb-border bg-vb-surface text-vb-ink hover:border-vb-gold/60'
                                  }`}
                                >
                                  {slot.display}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {validationErrors.booking_time && (
                    <p className="text-xs text-vb-error error-message">
                      {validationErrors.booking_time}
                    </p>
                  )}
                </div>
              </div>
            )}
          </section>

          <hr className="border-vb-border" />

          {/* Step 2: Customer Details */}
          <section aria-labelledby="walkin-details-heading" className="space-y-4">
            <h2
              id="walkin-details-heading"
              className="text-sm font-semibold uppercase tracking-wider text-vb-gold"
            >
              2. Your Details
            </h2>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="walkin-customer-name"
                  className="mb-1.5 block text-xs font-medium text-vb-ink"
                >
                  Name *
                </label>
                <div className="relative">
                  <User className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-vb-soft" />
                  <input
                    id="walkin-customer-name"
                    type="text"
                    value={formData.customer_name}
                    onChange={(e) => handleFieldChange('customer_name', e.target.value)}
                    placeholder="Full name"
                    className={`w-full rounded-xl border bg-vb-field py-2.5 pl-9 pr-3 text-sm text-vb-ink placeholder:text-vb-soft/60 focus:outline-none focus:ring-2 focus:ring-vb-gold ${
                      validationErrors.customer_name ? 'border-vb-error' : 'border-vb-border'
                    }`}
                  />
                </div>
                {validationErrors.customer_name && (
                  <p className="mt-1 text-xs text-vb-error error-message">
                    {validationErrors.customer_name}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="walkin-customer-phone"
                  className="mb-1.5 block text-xs font-medium text-vb-ink"
                >
                  Phone *
                </label>
                <div className="relative">
                  <Phone className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-vb-soft" />
                  <input
                    id="walkin-customer-phone"
                    type="tel"
                    value={formData.customer_phone}
                    onChange={(e) => handleFieldChange('customer_phone', e.target.value)}
                    placeholder="08012345678"
                    className={`w-full rounded-xl border bg-vb-field py-2.5 pl-9 pr-3 text-sm text-vb-ink placeholder:text-vb-soft/60 focus:outline-none focus:ring-2 focus:ring-vb-gold ${
                      validationErrors.customer_phone ? 'border-vb-error' : 'border-vb-border'
                    }`}
                  />
                </div>
                <p className="mt-1 text-[11px] text-vb-soft">
                  Nigerian or international numbers accepted (e.g. 08012345678 or +44...)
                </p>
                {validationErrors.customer_phone && (
                  <p className="mt-1 text-xs text-vb-error error-message">
                    {validationErrors.customer_phone}
                  </p>
                )}
              </div>
            </div>

            {/* Optional Email / Instagram Accordion */}
            <div className="rounded-xl border border-vb-border bg-vb-field/60 p-3">
              <button
                type="button"
                onClick={() => setShowOptionalFields((prev) => !prev)}
                aria-expanded={showOptionalFields}
                className="flex w-full items-center justify-between text-xs font-medium text-vb-soft transition-colors hover:text-vb-ink"
              >
                <span>Add Email or Instagram (Optional)</span>
                {showOptionalFields ? (
                  <ChevronUp className="h-4 w-4" />
                ) : (
                  <ChevronDown className="h-4 w-4" />
                )}
              </button>

              {showOptionalFields && (
                <div className="mt-3 grid grid-cols-1 gap-3 border-t border-vb-border pt-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="walkin-customer-email"
                      className="mb-1 block text-xs font-medium text-vb-ink"
                    >
                      Email (Optional)
                    </label>
                    <div className="relative">
                      <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-vb-soft" />
                      <input
                        id="walkin-customer-email"
                        type="email"
                        value={formData.customer_email}
                        onChange={(e) => handleFieldChange('customer_email', e.target.value)}
                        placeholder="you@example.com"
                        className={`w-full rounded-xl border bg-vb-surface py-2 pl-9 pr-3 text-sm text-vb-ink placeholder:text-vb-soft/60 focus:outline-none focus:ring-2 focus:ring-vb-gold ${
                          validationErrors.customer_email ? 'border-vb-error' : 'border-vb-border'
                        }`}
                      />
                    </div>
                    {validationErrors.customer_email && (
                      <p className="mt-1 text-xs text-vb-error error-message">
                        {validationErrors.customer_email}
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="walkin-instagram"
                      className="mb-1 block text-xs font-medium text-vb-ink"
                    >
                      Instagram (Optional)
                    </label>
                    <input
                      id="walkin-instagram"
                      type="text"
                      value={formData.instagram_handle}
                      onChange={(e) => handleFieldChange('instagram_handle', e.target.value)}
                      placeholder="@handle"
                      className="w-full rounded-xl border border-vb-border bg-vb-surface px-3 py-2 text-sm text-vb-ink placeholder:text-vb-soft/60 focus:outline-none focus:ring-2 focus:ring-vb-gold"
                    />
                  </div>
                </div>
              )}
            </div>

            <div>
              <label
                htmlFor="walkin-notes"
                className="mb-1.5 block text-xs font-medium text-vb-ink"
              >
                Service Notes (Optional)
              </label>
              <textarea
                id="walkin-notes"
                rows={2}
                value={formData.notes}
                onChange={(e) => handleFieldChange('notes', e.target.value)}
                placeholder="Any style preference or note for the team..."
                className="w-full rounded-xl border border-vb-border bg-vb-field px-3 py-2 text-sm text-vb-ink placeholder:text-vb-soft/60 focus:outline-none focus:ring-2 focus:ring-vb-gold"
              />
            </div>
          </section>

          <button
            type="submit"
            disabled={isSubmitting}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-vb-accent px-5 py-3.5 text-sm font-semibold text-vb-on-accent shadow-lg transition-all hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Submitting...
              </>
            ) : (
              'Confirm Booking'
            )}
          </button>
        </form>
      </main>
    </div>
  );
};

export default WalkInBooking;
