import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import axios from 'axios';
import Calendar from 'react-calendar';
import 'react-calendar/dist/Calendar.css';
import { API_BASE_URL, API_ENDPOINTS, apiPatch, getFullImageUrl } from '../utils/api';
import { handleError } from '../utils/errorHandler';
import { validatePhoneFormat } from '../utils/phone';
import {
  startOfCalendarDay,
  isTuesdayDate,
  getLagosTodayDate,
  getInitialBookingDate,
  formatCalendarDateStr,
  formatTime12h
} from '../utils/lagosTime';
import { useAuth } from '../contexts/AuthContext';
import ImageManagerModal from '../components/ImageManagerModal';
import StyleCard from '../components/public-booking/StyleCard';
import StyleQuickLook from '../components/public-booking/StyleQuickLook';
import OptionPicker from '../components/public-booking/OptionPicker';
import { buildMediaList, autoplayIsPossible } from '../components/public-booking/media';
import {
  activeOptions,
  hasOptions,
  lineLabel,
  resolveChoice,
  formatMinutes,
  formatDurationLabel,
  formatPrice as formatNaira
} from '../utils/serviceOptions';
import '../components/public-booking/theme.css';
import { toast } from 'react-hot-toast';
import {
  Clock,
  Search,
  Camera,
  Eye,
  EyeOff,
  SlidersHorizontal,
  X,
  Phone,
  Mail,
  User,
  ArrowLeft,
  ArrowRight,
  Loader2,
  ExternalLink,
  ChevronDown,
  ChevronUp,
  Play
} from 'lucide-react';

const endpoints = {
  services: `${API_BASE_URL}/public/services`,
  availableSlots: `${API_BASE_URL}/public/bookings/available-slots`,
  createBooking: `${API_BASE_URL}/public/bookings`,
  validateVoucher: `${API_BASE_URL}/public/vouchers/validate`
};

const AUTOPLAY_KEY = 'vonne-booking-autoplay';

const PUBLIC_CATEGORIES = ['Braids', 'Lashes', 'Nails', 'Pedicure', 'Haircare', 'Barbing'];

const mapToPublicCategory = (service) => {
  const haystack = `${service?.category || ''} ${service?.name || ''}`.toLowerCase();
  if (/(barb|haircut|\bfade\b|shave|beard)/.test(haystack)) return 'Barbing';
  if (/pedicure/.test(haystack)) return 'Pedicure';
  if (/(nail|acrylic|biab|overlay|stick\s*on|manicure)/.test(haystack)) return 'Nails';
  if (/(lash|brow)/.test(haystack)) return 'Lashes';
  if (/(hair\s*care|haircare|wash|steam|masque|treatment|intense\s*care)/.test(haystack)) return 'Haircare';
  return 'Braids';
};

const hasServiceMedia = (service) =>
  Boolean((Array.isArray(service?.images) && service.images.length > 0) || service?.image_url);

// Helper function to safely extract time and label from any slot format
const parseSlot = (slot) => {
  let time = null;
  let label = null;

  if (typeof slot === 'string') {
    time = slot;
    label = slot;
    return { time, label, isValid: true };
  }

  if (typeof slot === 'object' && slot !== null) {
    let extractedTime = slot.time;
    while (typeof extractedTime === 'object' && extractedTime !== null) {
      extractedTime = extractedTime.time;
    }
    time = extractedTime;

    let extractedLabel = slot.label;
    while (typeof extractedLabel === 'object' && extractedLabel !== null) {
      extractedLabel = extractedLabel.label;
    }
    label = extractedLabel;

    if (!label && typeof slot.time === 'object' && slot.time !== null) {
      let nestedLabel = slot.time.label;
      while (typeof nestedLabel === 'object' && nestedLabel !== null) {
        nestedLabel = nestedLabel.label;
      }
      if (nestedLabel) label = nestedLabel;
    }

    if (!label && time) {
      label = time;
    }

    const isValid = typeof time === 'string' && time.trim() !== '';
    return { time, label, isValid };
  }

  return { time: null, label: null, isValid: false };
};

const startOfDay = startOfCalendarDay;

const isTuesday = isTuesdayDate;

// The first date to offer: today in Lagos, unless today is the closed day
const getInitialDate = getInitialBookingDate;

const addDays = (date, days) => {
  const copy = new Date(date);
  copy.setDate(copy.getDate() + days);
  return copy;
};

const formatShortDate = (date, withYear = false) =>
  date.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    ...(withYear ? { year: 'numeric' } : {})
  });

// Look ahead for the first day with open times, so a full day is never a dead end
const findNextAvailableDate = async (afterDate, serviceIds, isCancelled, optionsParam = null) => {
  for (let i = 1; i <= 7; i += 1) {
    const candidate = addDays(afterDate, i);
    if (isTuesday(candidate)) continue;
    if (isCancelled()) return { date: null, count: 0 };

    const params = new URLSearchParams({ date: formatCalendarDateStr(candidate) });
    if (serviceIds.length > 0) params.set('service_ids', serviceIds.join(','));
    // The options chosen decide how long each style takes
    if (optionsParam) params.set('service_options', optionsParam);
    try {
      const response = await axios.get(`${endpoints.availableSlots}?${params.toString()}`, { timeout: 15000 });
      const slots = Array.isArray(response.data)
        ? response.data
        : (response.data?.available_slots || response.data?.slots || []);
      if (slots.length > 0) return { date: candidate, count: slots.length };
    } catch (error) {
      return { date: null, count: 0 };
    }
  }
  return { date: null, count: 0 };
};

const PublicBooking = () => {
  const navigate = useNavigate();
  const { user, hasRole } = useAuth();

  const canManageCatalog = Boolean(user && (hasRole('admin') || hasRole('manager')));
  const [manageMode, setManageMode] = useState(false);

  // Services catalog state
  const [services, setServices] = useState([]);
  const [servicesLoading, setServicesLoading] = useState(true);
  const [selectedServiceIds, setSelectedServiceIds] = useState([]);
  // The option chosen for each selected style that has options: { serviceId: optionId }
  const [optionPicks, setOptionPicks] = useState({});
  // The style whose options are open for choosing
  const [pickerService, setPickerService] = useState(null);
  const [consultationOnly, setConsultationOnly] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All');

  // Whether clips in the catalog start on their own
  const [autoplay, setAutoplay] = useState(
    () => autoplayIsPossible() && (typeof localStorage === 'undefined' || localStorage.getItem(AUTOPLAY_KEY) !== 'off')
  );

  // Quick look (full-screen gallery) state
  const [quickLook, setQuickLook] = useState(null);

  // Admin Image Manager Modal state (for editing service media directly from /public-booking)
  const [imageModalService, setImageModalService] = useState(null);
  const [isImageModalOpen, setIsImageModalOpen] = useState(false);

  // Form State
  const [formData, setFormData] = useState({
    customer_name: '',
    customer_phone: '',
    customer_email: '',
    instagram_handle: '',
    voucher_code: '',
    notes: '',
    booking_date: getInitialDate(),
    booking_time: ''
  });

  // Voucher check state
  const [voucherInfo, setVoucherInfo] = useState(null);
  const [voucherError, setVoucherError] = useState(null);
  const [checkingVoucher, setCheckingVoucher] = useState(false);

  // Flow state: which panel step is open, and whether optional fields are shown
  const [openStep, setOpenStep] = useState('time');
  const [showOptional, setShowOptional] = useState(false);
  const dateTouchedRef = useRef(false);
  const [jumpNote, setJumpNote] = useState(null);
  const [nextAvailable, setNextAvailable] = useState(null);
  const probeTokenRef = useRef(0);
  const [catalogHint, setCatalogHint] = useState(false);
  const hintTimerRef = useRef(null);

  // UI & Slots State
  const [loading, setLoading] = useState(false);
  const [availableSlots, setAvailableSlots] = useState([]);
  const [slotsLoading, setSlotsLoading] = useState(true);
  const [slotsError, setSlotsError] = useState(null);
  const [validationErrors, setValidationErrors] = useState({});
  const slotsControllerRef = useRef(null);
  const scheduleSectionRef = useRef(null);
  const detailsSectionRef = useRef(null);
  const catalogSectionRef = useRef(null);

  // Fetch public services (or all active services when admin is in manageMode)
  const fetchCatalogServices = useCallback(async () => {
    setServicesLoading(true);
    try {
      const url = manageMode && canManageCatalog
        ? `${endpoints.services}?include_hidden=true`
        : endpoints.services;
      const response = await axios.get(url, { timeout: 15000 });
      const rawData = Array.isArray(response?.data)
        ? response.data
        : (response?.data?.data || []);
      const validServices = Array.isArray(rawData)
        ? rawData.filter((item) => item && item.id !== undefined && typeof item.name === 'string')
        : [];
      setServices(validServices);
    } catch (error) {
      console.error('Error loading services:', error);
    } finally {
      setServicesLoading(false);
    }
  }, [manageMode, canManageCatalog]);

  // Counts per public category (for category tabs)
  const categoryCounts = useMemo(() => {
    const counts = { All: services.length };
    PUBLIC_CATEGORIES.forEach((cat) => {
      counts[cat] = 0;
    });
    services.forEach((service) => {
      const cat = mapToPublicCategory(service);
      counts[cat] = (counts[cat] || 0) + 1;
    });
    return counts;
  }, [services]);

  // Catalog as shown: searchable & filterable by public category, with media-backed styles first
  const filteredServices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = services.filter((service) => {
      if (selectedCategory !== 'All' && mapToPublicCategory(service) !== selectedCategory) {
        return false;
      }
      if (!q) return true;
      return (
        service.name?.toLowerCase().includes(q) ||
        service.description?.toLowerCase().includes(q) ||
        service.category?.toLowerCase().includes(q) ||
        mapToPublicCategory(service).toLowerCase().includes(q)
      );
    });
    return [...list].sort((a, b) => {
      if (manageMode) {
        const hiddenDiff = Number(a.show_on_public === false) - Number(b.show_on_public === false);
        if (hiddenDiff !== 0) return hiddenDiff;
      }
      const mediaDiff = Number(hasServiceMedia(b)) - Number(hasServiceMedia(a));
      if (mediaDiff !== 0) return mediaDiff;
      return String(a.name || '').localeCompare(String(b.name || ''));
    });
  }, [services, manageMode, searchQuery, selectedCategory]);

  // Ready-to-print labels for the cards
  const displayServices = useMemo(
    () => filteredServices.map((s) => {
      // A style with options reads "5 options · 3–7 hrs" and "from ₦30,000"
      const optionCount = activeOptions(s).length;
      const durationLabel = formatDurationLabel(s.duration, s.max_duration);
      return {
        ...s,
        publicCategory: mapToPublicCategory(s),
        priceLabel: hasOptions(s) ? `from ${formatNaira(s.price)}` : formatNaira(s.price),
        durationLabel: optionCount > 0
          ? `${optionCount} option${optionCount === 1 ? '' : 's'} · ${durationLabel}`
          : durationLabel
      };
    }),
    [filteredServices]
  );

  // Grouped view when browsing "All" without an active search query
  const groupedDisplayServices = useMemo(() => {
    if (selectedCategory !== 'All' || searchQuery.trim()) return null;
    return PUBLIC_CATEGORIES.map((cat) => ({
      category: cat,
      items: displayServices.filter((s) => s.publicCategory === cat)
    })).filter((group) => group.items.length > 0);
  }, [displayServices, selectedCategory, searchQuery]);

  const selectedServices = useMemo(() => {
    return services.filter((s) => selectedServiceIds.includes(s.id));
  }, [services, selectedServiceIds]);

  // An option only belongs to a style that is still selected
  useEffect(() => {
    setOptionPicks((prev) => {
      if (Object.keys(prev).every((serviceId) => selectedServiceIds.includes(serviceId))) return prev;
      return Object.fromEntries(Object.entries(prev).filter(([serviceId]) => selectedServiceIds.includes(serviceId)));
    });
  }, [selectedServiceIds]);

  // Each selected style at its price and time: those of the chosen option, or
  // of the style itself when it has none. A style with options waits for its
  // option to be picked, and so has no price and time yet.
  const selectedLines = useMemo(
    () => selectedServices.map((service) => ({ service, choice: resolveChoice(service, optionPicks[service.id]) })),
    [selectedServices, optionPicks]
  );
  const lineWaitingForChoice = selectedLines.find((line) => !line.choice) || null;

  // What the schedule needs to know about the chosen options, as one query value
  const optionsParam = useMemo(() => {
    const picks = {};
    selectedLines.forEach(({ service, choice }) => {
      if (choice?.optionId) picks[service.id] = choice.optionId;
    });
    return Object.keys(picks).length > 0 ? JSON.stringify(picks) : null;
  }, [selectedLines]);

  const totalAmount = useMemo(() => {
    return selectedLines.reduce((sum, { choice }) => sum + (choice ? choice.price : 0), 0);
  }, [selectedLines]);

  const totalDuration = useMemo(() => {
    if (selectedServices.length === 0) return 60;
    return selectedLines.reduce(
      (sum, { choice }) => sum + (choice ? (parseInt(choice.maxDuration, 10) || 60) : 0),
      0
    );
  }, [selectedLines, selectedServices.length]);

  // Fetch available slots when date or selected services change
  useEffect(() => {
    const fetchAvailableSlots = async () => {
      if (slotsControllerRef.current) {
        try {
          slotsControllerRef.current.abort();
        } catch (e) {
          /* ignore */
        }
      }

      setSlotsLoading(true);
      setSlotsError(null);
      setFormData((prev) => ({ ...prev, booking_time: '' }));

      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      if (controller) {
        slotsControllerRef.current = controller;
      }

      try {
        const dateStr = formatCalendarDateStr(formData.booking_date);
        const params = new URLSearchParams({ date: dateStr });
        if (selectedServiceIds.length > 0) {
          params.set('service_ids', selectedServiceIds.join(','));
        }
        // The options chosen decide how long the visit takes
        if (optionsParam) {
          params.set('service_options', optionsParam);
        }
        const url = `${endpoints.availableSlots}?${params.toString()}`;

        const response = await axios.get(url, { signal: controller?.signal, timeout: 15000 });

        let slots = [];
        if (Array.isArray(response.data)) {
          slots = response.data;
        } else if (response.data && typeof response.data === 'object') {
          slots = response.data.available_slots || response.data.slots || [];
        }

        setAvailableSlots(slots);
        setSlotsLoading(false);
      } catch (error) {
        if (axios.isCancel(error)) return;
        console.error('Error fetching slots:', error);
        setSlotsError('Could not load available times. Please try another date.');
        setSlotsLoading(false);
      }
    };

    if (formData.booking_date) {
      fetchAvailableSlots();
    }
    return () => {
      if (slotsControllerRef.current) {
        slotsControllerRef.current.abort();
      }
    };
  }, [formData.booking_date, selectedServiceIds, optionsParam]);

  // When the chosen day has nothing left, look for the next open day to offer
  useEffect(() => {
    if (slotsLoading || slotsError || availableSlots.length > 0 || isTuesday(formData.booking_date)) {
      return undefined;
    }
    const token = probeTokenRef.current + 1;
    probeTokenRef.current = token;
    const isCancelled = () => probeTokenRef.current !== token;

    setNextAvailable({ loading: true, date: null, count: 0 });
    findNextAvailableDate(formData.booking_date, selectedServiceIds, isCancelled, optionsParam)
      .then((found) => {
        if (!isCancelled()) setNextAvailable({ loading: false, ...found });
      })
      .catch(() => {
        if (!isCancelled()) setNextAvailable({ loading: false, date: null, count: 0 });
      });

    return () => {
      // Invalidate any probe still in flight when the day or the selection changes
      probeTokenRef.current += 1;
    };
  }, [slotsLoading, slotsError, availableSlots, formData.booking_date, selectedServiceIds, optionsParam]);

  // First visit only: land on the next open day instead of a dead end
  useEffect(() => {
    if (dateTouchedRef.current || !nextAvailable || nextAvailable.loading || !nextAvailable.date) return;
    dateTouchedRef.current = true;
    setJumpNote('No times left today — showing the next open day.');
    setFormData((prev) => ({ ...prev, booking_date: nextAvailable.date, booking_time: '' }));
    setNextAvailable(null);
  }, [nextAvailable]);

  useEffect(() => {
    fetchCatalogServices();
  }, [fetchCatalogServices]);

  useEffect(
    () => () => {
      if (hintTimerRef.current) clearTimeout(hintTimerRef.current);
    },
    []
  );

  const toggleServiceSelection = (serviceId) => {
    setConsultationOnly(false);
    setCatalogHint(false);
    setSelectedServiceIds((prev) =>
      prev.includes(serviceId)
        ? prev.filter((id) => id !== serviceId)
        : [...prev, serviceId]
    );
  };

  // Tapping a style selects it. A style with options is chosen by picking one
  // of its options instead, since each has its own price and time.
  const handleStyleTap = (service) => {
    if (hasOptions(service)) {
      setPickerService(service);
      return;
    }
    toggleServiceSelection(service.id);
  };

  const chooseOption = (service, option) => {
    setConsultationOnly(false);
    setCatalogHint(false);
    setOptionPicks((prev) => ({ ...prev, [service.id]: option.id }));
    setSelectedServiceIds((prev) => (prev.includes(service.id) ? prev : [...prev, service.id]));
    setPickerService(null);
  };

  const removeService = (serviceId) => {
    setSelectedServiceIds((prev) => prev.filter((id) => id !== serviceId));
  };

  const handleSelectConsultationOnly = () => {
    setSelectedServiceIds([]);
    setConsultationOnly(true);
    setOpenStep('time');
    if (typeof scheduleSectionRef.current?.scrollIntoView === 'function') {
      scheduleSectionRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const handleToggleAutoplay = () => {
    setAutoplay((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(AUTOPLAY_KEY, next ? 'on' : 'off');
      } catch (e) {
        /* storage unavailable */
      }
      return next;
    });
  };

  const handleToggleServiceVisibility = async (e, service) => {
    e.stopPropagation();
    const nextVal = !(service.show_on_public !== false);
    try {
      await apiPatch(API_ENDPOINTS.SERVICE_PUBLIC_VISIBILITY(service.id), {
        show_on_public: nextVal
      });
      setServices((prev) =>
        prev.map((s) => (s.id === service.id ? { ...s, show_on_public: nextVal } : s))
      );
      toast.success(
        nextVal
          ? `"${service.name}" is now visible to public clients`
          : `"${service.name}" is now hidden from public clients`
      );
    } catch (err) {
      console.error('Failed to toggle visibility:', err);
      toast.error('Could not update service visibility');
    }
  };

  const handleOpenServiceImageEditor = (e, service) => {
    e.stopPropagation();
    setImageModalService(service);
    setIsImageModalOpen(true);
  };

  const handleInputChange = (e) => {
    const { name, value } = e.target;
    setFormData((prev) => ({
      ...prev,
      [name]: value
    }));

    if (validationErrors[name]) {
      setValidationErrors((prev) => ({ ...prev, [name]: null }));
    }
  };

  const handleDateChange = (date) => {
    dateTouchedRef.current = true;
    setJumpNote(null);
    setNextAvailable(null);
    setFormData((prev) => ({
      ...prev,
      booking_date: startOfDay(date),
      booking_time: ''
    }));
    if (validationErrors.booking_date) {
      setValidationErrors((prev) => ({ ...prev, booking_date: null }));
    }
  };

  const handleTimeSelect = (time) => {
    setFormData((prev) => ({
      ...prev,
      booking_time: time
    }));

    if (validationErrors.booking_time) {
      setValidationErrors((prev) => ({ ...prev, booking_time: null }));
    }
    // Time is set: bring the details step forward next
    setOpenStep('details');
  };

  const validateForm = () => {
    const errors = {};
    const sanitizedPhone = formData.customer_phone.replace(/[\s\-()]/g, '');

    if (!formData.customer_name.trim()) errors.customer_name = 'Name is required';
    if (!formData.customer_phone.trim()) {
      errors.customer_phone = 'Phone number is required';
    } else {
      const phoneError = validatePhoneFormat(sanitizedPhone);
      if (phoneError) errors.customer_phone = phoneError;
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (formData.customer_email.trim() && !emailRegex.test(formData.customer_email)) {
      errors.customer_email = 'Please enter a valid email address';
    }

    if (formData.instagram_handle.trim() && !formData.instagram_handle.startsWith('@')) {
      errors.instagram_handle = 'Handle must start with @ (e.g. @username)';
    }

    if (!formData.booking_date) errors.booking_date = 'Date is required';
    if (!formData.booking_time) errors.booking_time = 'Time is required';

    setValidationErrors(errors);
    return errors;
  };

  // Bring a panel step into view and focus its first input
  const focusStep = (ref, inputId) => {
    ref.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    if (inputId) {
      setTimeout(() => {
        document.getElementById(inputId)?.focus({ preventScroll: true });
      }, 350);
    }
  };

  const handleCheckVoucher = async () => {
    const code = formData.voucher_code.trim();
    if (!code) {
      setVoucherInfo(null);
      setVoucherError('Enter a voucher code to check');
      return;
    }
    setCheckingVoucher(true);
    setVoucherError(null);
    try {
      const response = await axios.post(endpoints.validateVoucher, { code });
      const data = response.data?.data || response.data;
      setVoucherInfo(data);
      setFormData((prev) => ({ ...prev, voucher_code: data.code || code.toUpperCase() }));
    } catch (error) {
      setVoucherInfo(null);
      const msg =
        error?.response?.data?.error?.message ||
        error?.response?.data?.message ||
        'Invalid or expired voucher code';
      setVoucherError(msg);
    } finally {
      setCheckingVoucher(false);
    }
  };

  const handleSubmit = async (e) => {
    if (e?.preventDefault) e.preventDefault();

    const errors = validateForm();
    if (Object.keys(errors).length > 0) {
      if (errors.booking_time) {
        setOpenStep('time');
        scheduleSectionRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
      } else if (errors.customer_email || errors.instagram_handle) {
        setShowOptional(true);
        focusStep(detailsSectionRef, errors.customer_email ? 'customer_email' : 'instagram_handle');
      } else {
        focusStep(detailsSectionRef, errors.customer_name ? 'customer_name' : 'customer_phone');
      }
      return;
    }

    setLoading(true);

    try {
      const dateStr = formatCalendarDateStr(formData.booking_date);
      const scheduledTime = `${dateStr}T${formData.booking_time}:00+01:00`;
      const sanitizedPhone = formData.customer_phone.replace(/[\s\-()]/g, '');

      const bookingData = {
        customer_name: formData.customer_name.trim(),
        customer_email: formData.customer_email.trim(),
        customer_phone: sanitizedPhone,
        instagram_handle: formData.instagram_handle.trim(),
        scheduled_time: scheduledTime,
        notes: formData.notes.trim(),
        voucher_code: voucherInfo?.code || formData.voucher_code.trim() || undefined,
        payment_status: 'pending',
        customer_type: 'pre_booked',
        service_ids: selectedServiceIds,
        // The option chosen for each style that has options
        service_options: selectedLines.reduce((picks, { service, choice }) => {
          if (choice?.optionId) picks[service.id] = choice.optionId;
          return picks;
        }, {})
      };

      const response = await axios.post(endpoints.createBooking, bookingData);
      toast.success('Appointment booked!');
      const serverBookingData = response.data.data || response.data;

      const bookedServiceNames =
        selectedLines.length > 0
          ? selectedLines
              .map(({ service, choice }) => lineLabel(service.name, choice?.optionName))
              .join(', ')
          : 'In-Studio Consultation';

      navigate('/booking-confirmation', {
        state: {
          bookingData: {
            ...serverBookingData,
            booking_date: scheduledTime,
            booking_time: formData.booking_time,
            service_name: bookedServiceNames,
            total_amount: serverBookingData.total_amount ?? totalAmount,
            duration: serverBookingData.duration ?? totalDuration
          },
          paymentCompleted: false
        }
      });
    } catch (error) {
      console.error('Error creating booking:', error);
      let errorMessage = 'Failed to create booking. Please try again.';
      if (error.response?.data?.message) {
        errorMessage = error.response.data.message;
      } else if (error.response?.data?.error?.message) {
        errorMessage = error.response.data.error.message;
      }
      handleError(error, errorMessage);
    } finally {
      setLoading(false);
    }
  };

  // Group parsed slots into Morning / Afternoon / Evening for effortless scanning
  const groupedSlots = useMemo(() => {
    const groups = { morning: [], afternoon: [], evening: [] };
    availableSlots.forEach((rawSlot, index) => {
      const parsed = parseSlot(rawSlot);
      if (!parsed.isValid) return;
      const hour = parseInt(parsed.time.split(':')[0], 10);
      const item = { ...parsed, key: `slot-${index}-${parsed.time}` };
      if (hour < 12) groups.morning.push(item);
      else if (hour < 17) groups.afternoon.push(item);
      else groups.evening.push(item);
    });
    return groups;
  }, [availableSlots]);

  // ── Flow: what the main button does next ────────────────────────────────
  const hasStyle = consultationOnly || selectedServices.length > 0;
  // A style with options is not fully chosen until its option is picked
  const hasChoices = !lineWaitingForChoice;
  const hasTime = Boolean(formData.booking_time);
  const hasDetails = Boolean(formData.customer_name.trim() && formData.customer_phone.trim());
  const missing = !hasStyle
    ? 'style'
    : !hasChoices
      ? 'option'
      : !hasTime
        ? 'time'
        : !hasDetails
          ? 'details'
          : null;
  const ctaLabel =
    missing === 'style'
      ? 'Choose a style'
      : missing === 'option'
        ? 'Choose an option'
        : missing === 'time'
          ? 'Pick a time'
          : missing === 'details'
            ? 'Add your details'
            : 'Confirm booking';

  // The one button: it always knows the next step and takes you there
  const handleCta = () => {
    if (!missing) {
      handleSubmit();
      return;
    }
    if (missing === 'style') {
      catalogSectionRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
      setCatalogHint(true);
      if (hintTimerRef.current) clearTimeout(hintTimerRef.current);
      hintTimerRef.current = setTimeout(() => setCatalogHint(false), 2500);
      return;
    }
    if (missing === 'option') {
      setPickerService(lineWaitingForChoice.service);
      return;
    }
    if (missing === 'time') {
      setOpenStep('time');
      scheduleSectionRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
      return;
    }
    if (missing === 'details') {
      setOpenStep('details');
      focusStep(detailsSectionRef, formData.customer_name.trim() ? 'customer_phone' : 'customer_name');
    }
  };

  const isTuesdaySelected = isTuesday(formData.booking_date);
  const timeStepOpen = openStep === 'time' || !hasTime;
  const durationLabel = selectedServices.length > 0 ? formatMinutes(totalDuration) : '';

  const stepState = (done) => (done ? 'done' : 'todo');
  const stepDotClass = (state) =>
    state === 'done'
      ? 'bg-vb-accent text-vb-on-accent border-vb-accent'
      : 'bg-vb-surface text-vb-soft border-vb-border';

  const renderServiceCard = (service) => (
    <StyleCard
      key={service.id}
      service={service}
      media={buildMediaList(service)}
      selected={selectedServiceIds.includes(service.id)}
      dimmed={manageMode && service.show_on_public === false}
      autoplay={autoplay}
      onSelect={() => handleStyleTap(service)}
      onPreview={() => setQuickLook(service)}
      adminControls={
        canManageCatalog && manageMode ? (
          <div
            className="absolute inset-x-2 top-2 flex flex-wrap items-center gap-1.5 z-10 pr-9"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={(e) => handleOpenServiceImageEditor(e, service)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-vb-gold text-vb-bg hover:bg-vb-gold/90 transition-colors"
              title="Add a cover photo or videos"
            >
              <Camera className="w-3 h-3" strokeWidth={1.75} />
              Edit photo &amp; video
            </button>
            <button
              type="button"
              onClick={(e) => handleToggleServiceVisibility(e, service)}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold transition-colors ${
                service.show_on_public !== false
                  ? 'bg-vb-success/95 text-vb-bg'
                  : 'bg-vb-surface/95 text-vb-soft border border-vb-border'
              }`}
              title={
                service.show_on_public !== false
                  ? 'Shown on this page (click to hide)'
                  : 'Hidden from this page (click to show)'
              }
            >
              {service.show_on_public !== false ? (
                <>
                  <Eye className="w-3 h-3" strokeWidth={1.75} />
                  Shown
                </>
              ) : (
                <>
                  <EyeOff className="w-3 h-3" strokeWidth={1.75} />
                  Hidden
                </>
              )}
            </button>
          </div>
        ) : null
      }
    />
  );

  return (
    <div className="vonne-booking-root min-h-screen bg-vb-bg text-vb-ink antialiased selection:bg-vb-accent selection:text-vb-on-accent">
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Bodoni+Moda:ital,opsz,wght@0,6..96,500;0,6..96,600;0,6..96,700;1,6..96,500&family=Figtree:wght@400;500;600;700&family=IBM+Plex+Mono:wght@400;500;600&display=swap');

        .vonne-booking-root {
          font-family: 'Figtree', -apple-system, BlinkMacSystemFont, sans-serif;
        }
        .vonne-font-display {
          font-family: 'Bodoni Moda', Georgia, serif;
        }
        .vonne-font-mono {
          font-family: 'IBM Plex Mono', monospace;
          font-variant-numeric: tabular-nums;
        }

        @keyframes vb-fade-in {
          from { opacity: 0; }
          to { opacity: 1; }
        }
        .vb-fade-in {
          animation: vb-fade-in 600ms ease-out both;
        }
        @keyframes vb-rise {
          from { opacity: 0; transform: translateY(12px); }
          to { opacity: 1; transform: translateY(0); }
        }
        .vb-rise {
          animation: vb-rise 380ms cubic-bezier(0.2, 0.8, 0.2, 1) both;
        }

        /* Custom React Calendar Overrides for Editorial Studio Theme */
        .vonne-calendar.react-calendar {
          width: 100%;
          background: transparent;
          border: none;
          box-shadow: none;
          font-family: 'Figtree', sans-serif;
        }
        .vonne-calendar .react-calendar__navigation {
          display: flex;
          margin-bottom: 0.5rem;
          height: 36px;
          padding: 0;
          background: transparent;
          border: none;
        }
        .vonne-calendar .react-calendar__navigation button {
          min-width: 36px;
          background: none;
          font-weight: 600;
          color: rgb(var(--vb-ink));
          border-radius: 8px;
          font-size: 0.95rem;
        }
        .vonne-calendar .react-calendar__navigation button:enabled:hover,
        .vonne-calendar .react-calendar__navigation button:enabled:focus {
          background-color: rgb(var(--vb-raise));
        }
        .vonne-calendar .react-calendar__month-view__weekdays {
          text-align: center;
          text-transform: uppercase;
          font-weight: 600;
          font-size: 0.68rem;
          letter-spacing: 0.06em;
          color: rgb(var(--vb-soft));
          margin-bottom: 0.2rem;
          background: transparent;
          border: none;
        }
        .vonne-calendar .react-calendar__month-view__weekdays__weekday abbr {
          text-decoration: none;
        }
        .vonne-calendar .react-calendar__tile {
          padding: 0.5rem 0.2rem;
          border-radius: 999px;
          font-size: 0.85rem;
          font-weight: 500;
          color: rgb(var(--vb-ink));
          font-variant-numeric: tabular-nums;
          transition: background-color 150ms ease, color 150ms ease;
        }
        .vonne-calendar .react-calendar__tile:enabled:hover,
        .vonne-calendar .react-calendar__tile:enabled:focus {
          background-color: rgb(var(--vb-raise));
          color: rgb(var(--vb-ink));
        }
        .vonne-calendar .react-calendar__tile--now {
          background: rgb(var(--vb-raise));
          font-weight: 700;
          color: rgb(var(--vb-ink));
        }
        .vonne-calendar .react-calendar__tile--active,
        .vonne-calendar .react-calendar__tile--active:enabled:hover,
        .vonne-calendar .react-calendar__tile--active:enabled:focus {
          background: rgb(var(--vb-accent)) !important;
          color: rgb(var(--vb-on-accent)) !important;
          font-weight: 600;
        }
        .vonne-calendar .react-calendar__tile:disabled {
          background-color: transparent;
          color: rgb(var(--vb-faint));
          cursor: not-allowed;
        }

        @media (prefers-reduced-motion: reduce) {
          .vb-fade-in, .vb-rise { animation: none; }
        }
      `}</style>

      {/* Top Studio Header Bar */}
      <header className="sticky top-0 z-30 border-b border-vb-line bg-vb-bg/95 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            {user && (
              <button
                type="button"
                onClick={() => navigate('/bookings')}
                className="inline-flex items-center gap-1.5 text-sm font-medium text-vb-soft hover:text-vb-ink pr-3 border-r border-vb-border transition-colors"
              >
                <ArrowLeft className="w-4 h-4" strokeWidth={1.75} />
                <span className="hidden sm:inline">Dashboard</span>
              </button>
            )}
            <a href="/public-booking" className="flex items-center gap-3 min-w-0">
              <img src="/logo.png" alt="Vonne X2X Logo" className="h-10 w-auto max-w-[120px] object-contain flex-shrink-0" />
              <div className="min-w-0">
                <span className="vonne-font-display font-semibold text-base tracking-tight text-vb-ink block leading-none">
                  Vonne <span className="text-xl sm:text-2xl font-bold">X2X</span>
                </span>
                <span className="text-xs text-vb-soft block mt-0.5 truncate">Appointment &amp; Style Reservations</span>
              </div>
            </a>
          </div>

          <div className="flex items-center gap-2.5 flex-shrink-0">
            {canManageCatalog && (
              <>
                <button
                  type="button"
                  onClick={() => setManageMode((prev) => !prev)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold border transition-colors ${
                    manageMode
                      ? 'bg-vb-accent text-vb-on-accent border-vb-accent'
                      : 'bg-vb-surface text-vb-ink border-vb-border hover:bg-vb-raise hover:border-vb-gold/60'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" strokeWidth={1.75} />
                  {manageMode ? 'Done Customizing' : 'Edit Styles & Media'}
                </button>
                <Link
                  to="/inventory"
                  className="hidden md:inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-medium text-vb-soft hover:text-vb-ink border border-transparent hover:border-vb-gold/60 transition-colors"
                >
                  Full Service Manager
                  <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.75} />
                </Link>
              </>
            )}
            <div className="hidden sm:flex items-center gap-1.5 text-xs text-vb-soft bg-vb-surface/80 px-3 py-1.5 rounded-full border border-vb-border">
              <Clock className="w-3.5 h-3.5 text-vb-gold" strokeWidth={1.75} />
              <span className="tabular-nums">Mon, Wed–Sat 9:00am–8:30pm · Sun 12:30pm–7pm</span>
            </div>
          </div>
        </div>
      </header>

      {/* Admin In-Place Customization Banner */}
      {canManageCatalog && manageMode && (
        <div className="bg-vb-accent text-vb-on-accent border-b border-vb-accent-hover">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs">
            <div className="flex items-start sm:items-center gap-2">
              <Camera className="w-4 h-4 text-vb-on-accent/75 flex-shrink-0 mt-0.5 sm:mt-0" strokeWidth={1.75} />
              <span>
                <strong>Catalog Editor Active:</strong> use <strong>Edit photo &amp; video</strong> on a card to add a cover photo, then clips. Toggle <strong>Shown / Hidden</strong> to choose which styles appear here.
              </span>
            </div>
            <Link
              to="/inventory"
              className="inline-flex items-center gap-1 text-vb-on-accent/80 hover:underline font-semibold flex-shrink-0"
            >
              Add or Edit Service Prices in Inventory
              <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.75} />
            </Link>
          </div>
        </div>
      )}

      {/* Hero: what this is, and the three steps */}
      <section className="vb-hero border-b border-vb-border">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10">
          <p className="vonne-font-mono text-xs font-medium tracking-[0.14em] uppercase text-vb-gold">
            Online booking · Lagos
          </p>
          <h1 className="vonne-font-display mt-2 text-4xl sm:text-5xl lg:text-[56px] font-semibold text-vb-ink tracking-tight leading-[1.05]">
            Book Your Appointment
          </h1>
          <p className="mt-4 text-base sm:text-lg text-vb-soft leading-relaxed max-w-xl">
            Pick a style, pick a time — that&apos;s it. No account and no deposit needed.
          </p>

          <ol className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-vb-soft" aria-label="How booking works">
            {['Pick a style', 'Pick a time', 'Confirm'].map((label, i) => (
              <li key={label} className="inline-flex items-center gap-2">
                <span className="vonne-font-mono text-xs font-semibold text-vb-gold">0{i + 1}</span>
                {label}
              </li>
            ))}
          </ol>

          <div className="mt-5 flex flex-wrap items-center gap-3">
            <p className="text-xs text-vb-soft sm:hidden">
              Mon, Wed–Sat 9:00am–8:30pm · Sun 12:30pm–7pm
            </p>
            <div className="inline-flex items-center gap-2 rounded-full border border-vb-border bg-vb-surface/80 px-3 py-1.5 text-xs">
              <span className="text-vb-soft">Already in the salon?</span>
              <Link
                to="/walk-in-booking"
                className="font-semibold text-vb-gold hover:underline"
              >
                Quick Walk-in Check-in →
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* Main: catalog on the left, sticky booking panel on the right */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 pb-28 lg:pb-16">
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_400px] gap-8 lg:gap-10 items-start">

          {/* Catalog */}
          <section ref={catalogSectionRef} aria-labelledby="catalog-heading" className="min-w-0 scroll-mt-24">
            <div className="flex items-end justify-between gap-4 mb-5">
              <div>
                <h2 id="catalog-heading" className="vonne-font-display text-2xl sm:text-3xl font-semibold text-vb-ink tracking-tight">
                  Choose Your Style
                </h2>
                <p className="text-sm text-vb-soft mt-1">
                  {filteredServices.length > 0
                    ? `${filteredServices.length} style${filteredServices.length > 1 ? 's' : ''} · tap one to select`
                    : 'Pick a style to begin'}
                </p>
              </div>

              <button
                type="button"
                onClick={handleToggleAutoplay}
                aria-pressed={autoplay}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors flex-shrink-0 ${
                  autoplay
                    ? 'bg-vb-accent text-vb-on-accent border-vb-accent'
                    : 'bg-vb-surface text-vb-soft border-vb-border hover:border-vb-gold hover:text-vb-ink'
                }`}
                title="Play the style videos automatically while you browse"
              >
                {autoplay ? <Play className="w-3 h-3" strokeWidth={2} /> : <Clock className="w-3 h-3" strokeWidth={1.75} />}
                {autoplay ? 'Videos on' : 'Videos off'}
              </button>
            </div>

            {/* Category filter tabs (always shows all 6 studio categories) */}
            <div className="flex flex-wrap items-center gap-2 mb-4" role="tablist" aria-label="Service categories">
              {['All', ...PUBLIC_CATEGORIES].map((cat) => {
                const isSelected = selectedCategory === cat;
                const count = categoryCounts[cat] ?? 0;
                return (
                  <button
                    key={cat}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    onClick={() => setSelectedCategory(cat)}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold border transition-colors ${
                      isSelected
                        ? 'bg-vb-accent text-vb-on-accent border-vb-accent'
                        : 'bg-vb-surface text-vb-soft border-vb-border hover:border-vb-gold hover:text-vb-ink'
                    }`}
                  >
                    <span>{cat}</span>
                    <span className={`tabular-nums text-[11px] ${isSelected ? 'text-vb-on-accent/75' : 'text-vb-mute'}`}>
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>

            {(services.length > 0 || (canManageCatalog && manageMode)) && (
              <div className="relative w-full sm:w-80 mb-5">
                <Search className="w-4 h-4 text-vb-mute absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" strokeWidth={1.75} />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={manageMode ? 'Find a style to show or hide…' : 'Search styles, braids, lashes, nails…'}
                  aria-label="Search styles"
                  className="w-full pl-9 pr-8 py-2 bg-vb-surface border border-vb-border rounded-full text-sm text-vb-ink placeholder-vb-faint focus:outline-none focus:border-vb-gold transition-colors"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-vb-mute hover:text-vb-ink"
                    aria-label="Clear search"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}

            <p
              role="status"
              className={`mb-4 text-sm text-vb-ink transition-opacity duration-300 ${catalogHint ? 'opacity-100' : 'opacity-0'}`}
              aria-hidden={!catalogHint}
            >
              Tap any style to select it
            </p>

            {servicesLoading ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                {[1, 2, 3, 4, 5, 6].map((n) => (
                  <div key={n} className="animate-pulse">
                    <div className="aspect-[3/4] rounded-2xl bg-vb-raise" />
                    <div className="p-3 space-y-2">
                      <div className="h-4 bg-vb-raise rounded w-3/4" />
                      <div className="h-3 bg-vb-raise rounded w-1/2" />
                    </div>
                  </div>
                ))}
              </div>
            ) : services.length === 0 ? (
              <div className="rounded-2xl border border-vb-border bg-vb-surface p-8 text-center">
                <p className="text-base font-medium text-vb-ink">No styles listed right now</p>
                <p className="text-sm text-vb-soft mt-1 max-w-md mx-auto">
                  You can still reserve a time and choose your style in the studio with our team.
                </p>
                <button
                  type="button"
                  onClick={handleSelectConsultationOnly}
                  className="mt-4 inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-vb-accent text-vb-on-accent text-xs font-semibold hover:bg-vb-accent-hover transition-colors"
                >
                  Book In-Studio Consultation
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : filteredServices.length === 0 ? (
              <div className="rounded-2xl border border-vb-border bg-vb-surface p-8 text-center">
                <p className="text-base font-medium text-vb-ink">
                  {selectedCategory !== 'All' && !searchQuery.trim()
                    ? `No ${selectedCategory.toLowerCase()} services listed yet`
                    : 'No matching styles found'}
                </p>
                <p className="text-sm text-vb-soft mt-1 max-w-md mx-auto">
                  Browse another category or book an in-studio consultation with our team.
                </p>
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedCategory('All');
                      setSearchQuery('');
                    }}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full border border-vb-border bg-vb-surface text-vb-ink text-xs font-semibold hover:border-vb-gold transition-colors"
                  >
                    View all styles
                  </button>
                  <button
                    type="button"
                    onClick={handleSelectConsultationOnly}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-vb-accent text-vb-on-accent text-xs font-semibold hover:bg-vb-accent-hover transition-colors"
                  >
                    Book In-Studio Consultation
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ) : groupedDisplayServices ? (
              <div className="space-y-10">
                {groupedDisplayServices.map((group) => (
                  <div key={group.category} aria-label={group.category}>
                    <div className="flex items-baseline justify-between border-b border-vb-border pb-2 mb-4">
                      <h3 className="vonne-font-display text-xl font-semibold text-vb-ink">
                        {group.category}
                      </h3>
                      <span className="vonne-font-mono text-xs text-vb-mute tabular-nums">
                        {group.items.length}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                      {group.items.map(renderServiceCard)}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                {displayServices.map(renderServiceCard)}
              </div>
            )}

            <p className="mt-6 text-sm text-vb-soft">
              Not sure yet?{' '}
              <button
                type="button"
                onClick={handleSelectConsultationOnly}
                className="underline underline-offset-2 font-medium text-vb-gold hover:text-vb-ink"
              >
                Book an in-studio consultation
              </button>{' '}
              and decide with your stylist.
            </p>
          </section>

          {/* Booking panel: the three steps, always within reach */}
          <aside
            aria-label="Your booking"
            className="lg:sticky lg:top-24 rounded-2xl border border-vb-border bg-vb-surface p-5 sm:p-6 lg:max-h-[calc(100vh-7rem)] lg:overflow-y-auto"
          >
            <h2 className="vonne-font-display text-2xl font-semibold text-vb-ink">Your Booking</h2>

            <ol className="mt-4 flex items-center gap-2 text-xs font-semibold" aria-label="Booking steps">
              {[
                { label: 'Style', state: stepState(hasStyle) },
                { label: 'Time', state: stepState(hasTime) },
                { label: 'Details', state: stepState(hasDetails) }
              ].map(({ label, state }, i, arr) => (
                <li key={label} className="flex items-center gap-2 min-w-0">
                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border whitespace-nowrap ${stepDotClass(state)}`}
                  >
                    {state === 'done' ? (
                      <span aria-hidden="true">✓</span>
                    ) : (
                      <span className="vonne-font-mono">0{i + 1}</span>
                    )}
                    {label}
                  </span>
                  {i < arr.length - 1 && <span className="h-px flex-1 bg-vb-border min-w-[8px]" aria-hidden="true" />}
                </li>
              ))}
            </ol>

            {/* Step 1: chosen styles */}
            <div className="py-4 border-b border-vb-line space-y-3">
              {selectedServices.length === 0 ? (
                <p className="text-sm text-vb-soft">
                  {consultationOnly
                    ? 'In-studio consultation — you’ll choose your style with our team.'
                    : 'No style selected yet. Tap one in the catalog.'}
                </p>
              ) : (
                <>
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-vb-soft">
                      Selected ({selectedServices.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedServiceIds([])}
                      className="text-xs text-vb-ink hover:underline font-medium"
                    >
                      Clear all
                    </button>
                  </div>
                  <ul className="space-y-2 max-h-52 overflow-y-auto pr-1">
                    {selectedServices.map((svc) => {
                      const thumb = buildMediaList(svc)[0];
                      // The option chosen, with its price and time; null while none is chosen yet
                      const choice = resolveChoice(svc, optionPicks[svc.id]);
                      return (
                        <li
                          key={svc.id}
                          className="flex items-center justify-between gap-3 p-2 rounded-xl bg-vb-field border border-vb-line"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-9 h-11 rounded-lg overflow-hidden bg-vb-raise flex-shrink-0 flex items-center justify-center">
                              {thumb?.kind === 'image' ? (
                                <img src={getFullImageUrl(thumb.url)} alt="" className="w-full h-full object-cover" />
                              ) : (
                                <span className="vonne-font-display text-xs font-semibold text-vb-ink">
                                  {svc.name.trim().slice(0, 2).toUpperCase()}
                                </span>
                              )}
                            </div>
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-vb-ink truncate">{svc.name}</p>
                              {hasOptions(svc) && (
                                <p className="text-[11px] text-vb-ink truncate">{choice ? choice.optionName : 'Choose an option'}</p>
                              )}
                              <p className="text-[11px] text-vb-soft tabular-nums">
                                {choice
                                  ? `${formatDurationLabel(choice.duration, choice.maxDuration)} · ${formatNaira(choice.price)}`
                                  : `${activeOptions(svc).length} options · from ${formatNaira(svc.price)}`}
                              </p>
                            </div>
                          </div>
                          <div className="flex items-center gap-1 flex-shrink-0">
                            {hasOptions(svc) && (
                              <button
                                type="button"
                                onClick={() => setPickerService(svc)}
                                className="text-xs font-medium text-vb-ink hover:underline"
                                aria-label={`Change option for ${svc.name}`}
                              >
                                {choice ? 'Change' : 'Choose'}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => removeService(svc.id)}
                              className="p-1.5 text-vb-mute hover:text-vb-error transition-colors"
                              aria-label={`Remove ${svc.name}`}
                            >
                              <X className="w-4 h-4" />
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
            </div>

            {/* Step 2: date & time */}
            <div ref={scheduleSectionRef} className="py-4 border-b border-vb-line scroll-mt-24">
              <div className="flex items-center justify-between gap-3 mb-3">
                <h3 id="schedule-heading" className="text-sm font-semibold text-vb-ink">
                  Date &amp; Time
                </h3>
                {!timeStepOpen && (
                  <button
                    type="button"
                    onClick={() => setOpenStep('time')}
                    className="text-xs font-medium text-vb-ink hover:underline"
                  >
                    Change
                  </button>
                )}
              </div>

              {!timeStepOpen ? (
                <button
                  type="button"
                  onClick={() => setOpenStep('time')}
                  className="w-full flex items-center justify-between gap-3 p-3 rounded-xl bg-vb-field border border-vb-line text-left hover:border-vb-gold/60 transition-colors"
                >
                  <span className="text-sm text-vb-ink">
                    {formatShortDate(formData.booking_date)}, <span className="font-semibold tabular-nums">{formatTime12h(formData.booking_time)}</span>
                  </span>
                  <span className="text-xs text-vb-soft">Lagos time</span>
                </button>
              ) : (
                <>
                  {jumpNote && (
                    <p role="status" className="mb-3 text-xs text-vb-ink bg-vb-raise rounded-lg px-3 py-2">
                      {jumpNote}
                    </p>
                  )}

                  {(() => {
                    const today = getLagosTodayDate();
                    const todayStr = formatCalendarDateStr(today);
                    const tomorrowStr = formatCalendarDateStr(addDays(today, 1));
                    const selectedStr = formatCalendarDateStr(formData.booking_date);
                    const quickDates = [];
                    let offset = 0;
                    while (quickDates.length < 3 && offset < 10) {
                      const d = addDays(today, offset);
                      offset += 1;
                      if (isTuesday(d)) continue;
                      const dStr = formatCalendarDateStr(d);
                      const label =
                        dStr === todayStr
                          ? 'Today'
                          : dStr === tomorrowStr
                            ? 'Tomorrow'
                            : formatShortDate(d);
                      quickDates.push({ date: d, dateStr: dStr, label });
                    }
                    return (
                      <div className="mb-3 flex flex-wrap items-center gap-2">
                        <span className="text-[11px] font-medium text-vb-soft">Quick pick:</span>
                        {quickDates.map((item) => {
                          const active = item.dateStr === selectedStr;
                          return (
                            <button
                              key={item.dateStr}
                              type="button"
                              onClick={() => handleDateChange(item.date)}
                              className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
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
                    );
                  })()}

                  <div className="rounded-xl border border-vb-border bg-vb-field p-3">
                    <Calendar
                      onChange={handleDateChange}
                      value={formData.booking_date}
                      className="vonne-calendar"
                      minDate={getLagosTodayDate()}
                      tileDisabled={({ date, view }) => view === 'month' && date.getDay() === 2}
                    />
                    <div className="mt-2 pt-2 border-t border-vb-border flex items-center justify-between text-xs text-vb-soft">
                      <span>Tuesdays: studio closed</span>
                      <span className="tabular-nums font-medium text-vb-ink">
                        {formatShortDate(formData.booking_date)}
                      </span>
                    </div>
                    {validationErrors.booking_date && (
                      <p className="mt-2 text-xs text-vb-error error-message">{validationErrors.booking_date}</p>
                    )}
                  </div>

                  <p className="mt-4 mb-2 text-xs font-semibold text-vb-ink">
                    Open times · <span className="text-vb-soft font-normal">{formatShortDate(formData.booking_date)}</span>
                    {durationLabel && (
                      <span className="text-vb-soft font-normal"> · about {durationLabel} needed</span>
                    )}
                  </p>

                  {slotsLoading ? (
                    <div className="rounded-xl border border-vb-border bg-vb-field py-10 flex flex-col items-center justify-center gap-2 text-sm text-vb-soft">
                      <Loader2 className="w-5 h-5 animate-spin text-vb-ink" />
                      <span>Checking the schedule…</span>
                    </div>
                  ) : slotsError ? (
                    <div className="rounded-xl border border-vb-error/40 bg-vb-error/10 p-5 text-center text-sm text-vb-error">
                      {slotsError}
                    </div>
                  ) : availableSlots.length === 0 ? (
                    <div className="rounded-xl border border-vb-border bg-vb-field p-5 text-center">
                      <p className="text-sm font-semibold text-vb-ink">
                        {isTuesdaySelected ? 'The studio is closed on Tuesdays' : 'No times left on this day'}
                      </p>
                      {!isTuesdaySelected && (
                        <>
                          {nextAvailable?.loading && (
                            <p className="text-xs text-vb-soft mt-1 inline-flex items-center gap-1.5">
                              <Loader2 className="w-3 h-3 animate-spin" /> Checking the next few days…
                            </p>
                          )}
                          {nextAvailable && !nextAvailable.loading && nextAvailable.date && (
                            <button
                              type="button"
                              onClick={() => handleDateChange(nextAvailable.date)}
                              className="mt-3 inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-vb-accent text-vb-on-accent text-xs font-semibold hover:bg-vb-accent-hover transition-colors"
                            >
                              Next open day: {formatShortDate(nextAvailable.date)}
                              <span className="text-vb-on-accent/75 font-normal">· {nextAvailable.count} times</span>
                              <ArrowRight className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {nextAvailable && !nextAvailable.loading && !nextAvailable.date && (
                            <p className="text-xs text-vb-soft mt-1">
                              Nothing open in the next week. Pick another day or book a consultation.
                            </p>
                          )}
                        </>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {[
                        { id: 'morning', title: 'Morning', items: groupedSlots.morning },
                        { id: 'afternoon', title: 'Afternoon', items: groupedSlots.afternoon },
                        { id: 'evening', title: 'Evening', items: groupedSlots.evening }
                      ]
                        .filter((group) => group.items.length > 0)
                        .map((group) => (
                          <div key={group.id}>
                            <div className="text-xs font-medium text-vb-soft mb-1.5">{group.title}</div>
                            <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                              {group.items.map(({ time, label, key }) => {
                                const isSelected = formData.booking_time === time;
                                return (
                                  <button
                                    key={key}
                                    type="button"
                                    onClick={() => handleTimeSelect(time)}
                                    aria-pressed={isSelected}
                                    className={`py-2 px-2 rounded-lg text-xs sm:text-sm font-medium border transition-colors tabular-nums ${
                                      isSelected
                                        ? 'bg-vb-accent text-vb-on-accent border-vb-accent font-semibold'
                                        : 'bg-vb-surface text-vb-ink border-vb-border hover:border-vb-gold hover:bg-vb-raise/50'
                                    }`}
                                  >
                                    {String(label || time)}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                    </div>
                  )}

                  {validationErrors.booking_time && (
                    <p className="mt-2.5 text-xs text-vb-error error-message">{validationErrors.booking_time}</p>
                  )}
                </>
              )}
            </div>

            {/* Step 3: name and phone (the rest is optional) */}
            <div ref={detailsSectionRef} className="py-4 border-b border-vb-line scroll-mt-24">
              <h3 id="details-heading" className="text-sm font-semibold text-vb-ink mb-3">
                Your Details
              </h3>

              <div className="space-y-3">
                <div>
                  <label htmlFor="customer_name" className="block text-xs font-semibold text-vb-ink mb-1.5">
                    Full Name
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-vb-mute absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" strokeWidth={1.75} />
                    <input
                      id="customer_name"
                      type="text"
                      name="customer_name"
                      autoComplete="name"
                      enterKeyHint="next"
                      value={formData.customer_name}
                      onChange={handleInputChange}
                      placeholder="Jane Doe"
                      className={`w-full pl-10 pr-4 py-3 rounded-xl border bg-vb-field text-sm text-vb-ink placeholder-vb-faint focus:bg-vb-surface focus:outline-none focus:border-vb-gold transition-colors ${
                        validationErrors.customer_name ? 'border-vb-error bg-vb-error/10' : 'border-vb-border'
                      }`}
                    />
                  </div>
                  {validationErrors.customer_name && (
                    <p className="mt-1 text-xs text-vb-error error-message">{validationErrors.customer_name}</p>
                  )}
                </div>

                <div>
                  <label htmlFor="customer_phone" className="block text-xs font-semibold text-vb-ink mb-1.5">
                    Phone Number
                  </label>
                  <div className="relative">
                    <Phone className="w-4 h-4 text-vb-mute absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" strokeWidth={1.75} />
                    <input
                      id="customer_phone"
                      type="tel"
                      inputMode="tel"
                      name="customer_phone"
                      autoComplete="tel"
                      enterKeyHint="done"
                      value={formData.customer_phone}
                      onChange={handleInputChange}
                      placeholder="08012345678"
                      className={`w-full pl-10 pr-4 py-3 rounded-xl border bg-vb-field text-sm text-vb-ink placeholder-vb-faint tabular-nums focus:bg-vb-surface focus:outline-none focus:border-vb-gold transition-colors ${
                        validationErrors.customer_phone ? 'border-vb-error bg-vb-error/10' : 'border-vb-border'
                      }`}
                    />
                  </div>
                  <p className="mt-1 text-[11px] text-vb-soft">
                    Nigerian or international numbers accepted (e.g. 08012345678 or +44...)
                  </p>
                  {validationErrors.customer_phone && (
                    <p className="mt-1 text-xs text-vb-error error-message">{validationErrors.customer_phone}</p>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setShowOptional((prev) => !prev)}
                  aria-expanded={showOptional}
                  className="inline-flex items-center gap-1 text-xs font-medium text-vb-soft hover:text-vb-ink transition-colors"
                >
                  {showOptional ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  {showOptional ? 'Hide optional details' : 'Add email, Instagram or notes (optional)'}
                </button>

                {showOptional && (
                  <div className="space-y-3 pt-1">
                    <div>
                      <label htmlFor="customer_email" className="block text-xs font-semibold text-vb-ink mb-1.5">
                        Email Address <span className="font-normal text-vb-mute">(Optional)</span>
                      </label>
                      <div className="relative">
                        <Mail className="w-4 h-4 text-vb-mute absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" strokeWidth={1.75} />
                        <input
                          id="customer_email"
                          type="email"
                          inputMode="email"
                          name="customer_email"
                          autoComplete="email"
                          value={formData.customer_email}
                          onChange={handleInputChange}
                          placeholder="jane@example.com"
                          className={`w-full pl-10 pr-4 py-3 rounded-xl border bg-vb-field text-sm text-vb-ink placeholder-vb-faint focus:bg-vb-surface focus:outline-none focus:border-vb-gold transition-colors ${
                            validationErrors.customer_email ? 'border-vb-error bg-vb-error/10' : 'border-vb-border'
                          }`}
                        />
                      </div>
                      {validationErrors.customer_email && (
                        <p className="mt-1 text-xs text-vb-error error-message">{validationErrors.customer_email}</p>
                      )}
                    </div>

                    <div>
                      <label htmlFor="instagram_handle" className="block text-xs font-semibold text-vb-ink mb-1.5">
                        Instagram Handle <span className="font-normal text-vb-mute">(Optional)</span>
                      </label>
                      <input
                        id="instagram_handle"
                        type="text"
                        name="instagram_handle"
                        value={formData.instagram_handle}
                        onChange={handleInputChange}
                        placeholder="@username"
                        className={`w-full px-4 py-3 rounded-xl border bg-vb-field text-sm text-vb-ink placeholder-vb-faint focus:bg-vb-surface focus:outline-none focus:border-vb-gold transition-colors ${
                          validationErrors.instagram_handle ? 'border-vb-error bg-vb-error/10' : 'border-vb-border'
                        }`}
                      />
                      {validationErrors.instagram_handle && (
                        <p className="mt-1 text-xs text-vb-error error-message">{validationErrors.instagram_handle}</p>
                      )}
                    </div>

                    <div>
                      <label htmlFor="voucher_code" className="block text-xs font-semibold text-vb-ink mb-1.5">
                        Digital Voucher Code <span className="font-normal text-vb-mute">(Optional)</span>
                      </label>
                      <div className="flex gap-2">
                        <input
                          id="voucher_code"
                          type="text"
                          name="voucher_code"
                          value={formData.voucher_code}
                          onChange={(e) => {
                            setVoucherInfo(null);
                            setVoucherError(null);
                            handleInputChange(e);
                          }}
                          placeholder="VONNE-XXXX-XXXX"
                          className="flex-1 px-4 py-2.5 rounded-xl border border-vb-border bg-vb-field text-sm uppercase text-vb-ink placeholder-vb-faint focus:bg-vb-surface focus:border-vb-gold focus:outline-none transition-colors"
                        />
                        <button
                          type="button"
                          onClick={handleCheckVoucher}
                          disabled={checkingVoucher}
                          className="px-4 py-2.5 rounded-xl bg-vb-accent text-vb-on-accent text-xs font-semibold hover:bg-vb-accent-hover transition-colors disabled:opacity-50"
                        >
                          {checkingVoucher ? 'Checking…' : 'Check'}
                        </button>
                      </div>
                      {voucherInfo && (
                        <p className="mt-1.5 text-xs text-vb-success font-medium">
                          Valid voucher ({voucherInfo.code}) — {formatNaira(voucherInfo.remaining_balance)} available
                          {voucherInfo.service_name ? ` · ${voucherInfo.service_name}` : ''}
                        </p>
                      )}
                      {voucherError && (
                        <p className="mt-1.5 text-xs text-vb-error">{voucherError}</p>
                      )}
                    </div>

                    <div>
                      <label htmlFor="notes" className="block text-xs font-semibold text-vb-ink mb-1.5">
                        Styling Notes <span className="font-normal text-vb-mute">(Optional)</span>
                      </label>
                      <textarea
                        id="notes"
                        name="notes"
                        value={formData.notes}
                        onChange={handleInputChange}
                        rows="3"
                        placeholder="Hair length, colour, or anything your stylist should know…"
                        className="w-full px-4 py-3 rounded-xl border border-vb-border bg-vb-field text-sm text-vb-ink placeholder-vb-faint focus:bg-vb-surface focus:border-vb-gold focus:outline-none transition-colors"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Total and the one button */}
            <div className="pt-4 flex items-baseline justify-between">
              <span className="text-sm font-semibold text-vb-ink">
                {selectedServices.length > 0 ? 'Estimated total' : 'Consultation'}
              </span>
              <span className="vonne-font-mono text-xl font-semibold text-vb-gold tabular-nums">
                {selectedServices.length > 0 ? formatNaira(totalAmount) : 'In-shop quote'}
              </span>
            </div>

            <button
              type="button"
              onClick={handleCta}
              disabled={loading}
              className="cta-button mt-4 w-full py-3.5 px-5 rounded-full bg-vb-accent hover:bg-vb-accent-hover text-vb-on-accent font-semibold text-sm transition-colors flex items-center justify-center gap-2 disabled:opacity-60"
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Confirming…
                </>
              ) : (
                <>
                  <span>{ctaLabel}</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>

            <p className="mt-3 text-[11px] text-vb-soft text-center leading-relaxed">
              No account or deposit needed. We&apos;ll confirm your appointment shortly.
            </p>
          </aside>
        </div>
      </main>

      {/* Mobile: one thumb-reachable button once a style is chosen */}
      {hasStyle && (
        <div className="fixed bottom-0 inset-x-0 z-30 lg:hidden border-t border-vb-border bg-vb-surface/95 backdrop-blur-md px-4 py-3 vb-rise">
          <div className="max-w-lg mx-auto flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-vb-ink truncate">
                {selectedServices.length > 0
                  ? `${selectedServices.length} style${selectedServices.length > 1 ? 's' : ''} · ${formatNaira(totalAmount)}`
                  : 'In-studio consultation'}
              </div>
              <div className="text-[11px] text-vb-soft tabular-nums">
                {formData.booking_time
                  ? `${formatShortDate(formData.booking_date)} at ${formatTime12h(formData.booking_time)}`
                  : `${formatShortDate(formData.booking_date)} · choose a time`}
              </div>
            </div>
            <button
              type="button"
              onClick={handleCta}
              disabled={loading}
              className="cta-button px-5 py-2.5 rounded-full bg-vb-accent hover:bg-vb-accent-hover text-vb-on-accent text-xs font-semibold whitespace-nowrap inline-flex items-center gap-1.5 transition-colors disabled:opacity-60"
            >
              {loading ? 'Booking…' : ctaLabel}
              {!loading && <ArrowRight className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>
      )}

      {/* Full-screen gallery for one style */}
      {quickLook && (
        <StyleQuickLook
          service={{
            ...quickLook,
            durationLabel: formatDurationLabel(quickLook.duration, quickLook.max_duration),
            priceLabel: formatNaira(quickLook.price)
          }}
          media={buildMediaList(quickLook)}
          selected={selectedServiceIds.includes(quickLook.id)}
          selectLabel={hasOptions(quickLook) ? 'Choose an option' : 'Select this style'}
          onClose={() => setQuickLook(null)}
          onSelect={() => {
            // Picking an option happens in its own list, over the catalog
            setQuickLook(null);
            handleStyleTap(quickLook);
          }}
        />
      )}

      {/* The options of a style, one tap to pick one */}
      {pickerService && (
        <OptionPicker
          service={pickerService}
          selectedOptionId={optionPicks[pickerService.id]}
          onPick={(option) => chooseOption(pickerService, option)}
          onClose={() => setPickerService(null)}
        />
      )}

      {/* Admin / Manager In-Place Service Media Studio Modal */}
      {canManageCatalog && (
        <ImageManagerModal
          isOpen={isImageModalOpen}
          onClose={() => {
            setIsImageModalOpen(false);
            setImageModalService(null);
          }}
          item={imageModalService}
          type="service"
          onUpdate={() => {
            fetchCatalogServices();
          }}
        />
      )}
    </div>
  );
};

export default PublicBooking;
