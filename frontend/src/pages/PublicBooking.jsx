import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import axios from 'axios';
import Calendar from 'react-calendar';
import 'react-calendar/dist/Calendar.css';
import { API_BASE_URL, API_ENDPOINTS, apiPatch, getFullImageUrl } from '../utils/api';
import { handleError } from '../utils/errorHandler';
import { validatePhoneFormat } from '../utils/phone';
import { useAuth } from '../contexts/AuthContext';
import ImageManagerModal from '../components/ImageManagerModal';
import { toast } from 'react-hot-toast';
import {
  Clock,
  Check,
  Search,
  Calendar as CalendarIcon,
  Camera,
  Eye,
  EyeOff,
  SlidersHorizontal,
  ChevronLeft,
  ChevronRight,
  X,
  Phone,
  Mail,
  User,
  ArrowLeft,
  ArrowRight,
  Sparkles,
  ShieldCheck,
  Images,
  Loader2,
  ExternalLink
} from 'lucide-react';

const endpoints = {
  services: `${API_BASE_URL}/public/services`,
  availableSlots: `${API_BASE_URL}/public/bookings/available-slots`,
  createBooking: `${API_BASE_URL}/public/bookings`
};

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

const formatNaira = (amount) => {
  const num = Number(amount);
  if (isNaN(num)) return '₦0';
  return `₦${num.toLocaleString('en-NG')}`;
};

const formatDurationLabel = (duration, maxDuration) => {
  const d = parseInt(duration, 10) || 60;
  const maxD = parseInt(maxDuration, 10);
  if (maxD && maxD > d) {
    return `${d}–${maxD} min`;
  }
  return `${d} min`;
};

const getServiceMonogram = (name) => {
  if (!name || typeof name !== 'string') return 'V';
  const words = name.trim().split(/\s+/);
  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }
  return name.trim().slice(0, 2).toUpperCase();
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
  const [consultationOnly, setConsultationOnly] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState('All');

  // Lightbox state for multi-image preview
  const [lightboxService, setLightboxService] = useState(null);
  const [lightboxIndex, setLightboxIndex] = useState(0);

  // Admin Image Manager Modal state (for editing service photos directly from /public-booking)
  const [imageModalService, setImageModalService] = useState(null);
  const [isImageModalOpen, setIsImageModalOpen] = useState(false);

  // Form State
  const [formData, setFormData] = useState({
    customer_name: '',
    customer_phone: '',
    customer_email: '',
    instagram_handle: '',
    booking_date: new Date(),
    booking_time: '',
    notes: ''
  });

  // UI & Slots State
  const [loading, setLoading] = useState(false);
  const [availableSlots, setAvailableSlots] = useState([]);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [slotsError, setSlotsError] = useState(null);
  const [validationErrors, setValidationErrors] = useState({});
  const slotsControllerRef = useRef(null);
  const scheduleSectionRef = useRef(null);
  const detailsSectionRef = useRef(null);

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

  // Derived categories & filtered services
  const categories = useMemo(() => {
    const set = new Set();
    services.forEach((s) => {
      if (s.category && s.category.trim()) {
        set.add(s.category.trim());
      }
    });
    return ['All', ...Array.from(set)];
  }, [services]);

  const filteredServices = useMemo(() => {
    return services.filter((service) => {
      const matchesCategory =
        activeCategory === 'All' ||
        (service.category && service.category.trim().toLowerCase() === activeCategory.toLowerCase());
      const q = searchQuery.trim().toLowerCase();
      const matchesSearch =
        !q ||
        service.name?.toLowerCase().includes(q) ||
        service.description?.toLowerCase().includes(q) ||
        service.category?.toLowerCase().includes(q);
      return matchesCategory && matchesSearch;
    });
  }, [services, activeCategory, searchQuery]);

  const selectedServices = useMemo(() => {
    return services.filter((s) => selectedServiceIds.includes(s.id));
  }, [services, selectedServiceIds]);

  const totalAmount = useMemo(() => {
    return selectedServices.reduce((sum, s) => sum + (parseFloat(s.price) || 0), 0);
  }, [selectedServices]);

  const totalDuration = useMemo(() => {
    if (selectedServices.length === 0) return 60;
    return selectedServices.reduce(
      (sum, s) => sum + (parseInt(s.max_duration || s.duration, 10) || 60),
      0
    );
  }, [selectedServices]);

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
        const dateStr = formData.booking_date.toLocaleDateString('en-CA');
        const params = new URLSearchParams({ date: dateStr });
        if (selectedServiceIds.length > 0) {
          params.set('service_ids', selectedServiceIds.join(','));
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
  }, [formData.booking_date, selectedServiceIds]);

  useEffect(() => {
    fetchCatalogServices();
  }, [fetchCatalogServices]);

  const toggleServiceSelection = (serviceId) => {
    setConsultationOnly(false);
    setSelectedServiceIds((prev) =>
      prev.includes(serviceId)
        ? prev.filter((id) => id !== serviceId)
        : [...prev, serviceId]
    );
  };

  const handleSelectConsultationOnly = () => {
    setSelectedServiceIds([]);
    setConsultationOnly(true);
    if (typeof scheduleSectionRef.current?.scrollIntoView === 'function') {
      scheduleSectionRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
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

  const handleOpenLightbox = (e, service) => {
    e.stopPropagation();
    setLightboxService(service);
    setLightboxIndex(0);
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
    setFormData((prev) => ({
      ...prev,
      booking_date: date,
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
    return Object.keys(errors).length === 0;
  };

  const handleSubmit = async (e) => {
    if (e) e.preventDefault();

    if (!validateForm()) {
      if (!formData.booking_time && typeof scheduleSectionRef.current?.scrollIntoView === 'function') {
        scheduleSectionRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } else if (typeof detailsSectionRef.current?.scrollIntoView === 'function') {
        detailsSectionRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      return;
    }

    setLoading(true);

    try {
      const dateStr = formData.booking_date.toLocaleDateString('en-CA');
      const scheduledTime = `${dateStr}T${formData.booking_time}:00+01:00`;
      const sanitizedPhone = formData.customer_phone.replace(/[\s\-()]/g, '');

      const bookingData = {
        customer_name: formData.customer_name.trim(),
        customer_email: formData.customer_email.trim(),
        customer_phone: sanitizedPhone,
        instagram_handle: formData.instagram_handle.trim(),
        scheduled_time: scheduledTime,
        notes: formData.notes.trim(),
        payment_status: 'pending',
        customer_type: 'pre_booked',
        service_ids: selectedServiceIds
      };

      const response = await axios.post(endpoints.createBooking, bookingData);
      toast.success('Appointment booked!');
      const serverBookingData = response.data.data || response.data;

      const bookedServiceNames =
        selectedServices.length > 0
          ? selectedServices.map((s) => s.name).join(', ')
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

  const isTuesdaySelected = formData.booking_date && formData.booking_date.getDay() === 2;

  const lightboxImages = useMemo(() => {
    if (!lightboxService) return [];
    if (Array.isArray(lightboxService.images) && lightboxService.images.length > 0) {
      return lightboxService.images;
    }
    if (lightboxService.image_url) {
      return [{ id: 'primary', image_url: lightboxService.image_url, caption: lightboxService.name }];
    }
    return [];
  }, [lightboxService]);

  return (
    <div className="vonne-booking-root min-h-screen bg-[#F4F5F6] text-[#1f1f1f] antialiased selection:bg-[#1f1f1f] selection:text-[#FFFFFF]">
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

        /* Custom React Calendar Overrides for Editorial Studio Theme */
        .vonne-calendar.react-calendar {
          width: 100%;
          background: transparent;
          border: none;
          font-family: 'Figtree', sans-serif;
        }
        .vonne-calendar .react-calendar__navigation {
          display: flex;
          margin-bottom: 0.75rem;
          height: 40px;
        }
        .vonne-calendar .react-calendar__navigation button {
          min-width: 36px;
          background: none;
          font-weight: 600;
          color: #1f1f1f;
          border-radius: 8px;
          font-size: 0.95rem;
        }
        .vonne-calendar .react-calendar__navigation button:enabled:hover,
        .vonne-calendar .react-calendar__navigation button:enabled:focus {
          background-color: #E5E7EB;
        }
        .vonne-calendar .react-calendar__month-view__weekdays {
          text-align: center;
          text-transform: uppercase;
          font-weight: 600;
          font-size: 0.7rem;
          letter-spacing: 0.06em;
          color: #4B5563;
          margin-bottom: 0.25rem;
        }
        .vonne-calendar .react-calendar__month-view__weekdays__weekday abbr {
          text-decoration: none;
        }
        .vonne-calendar .react-calendar__tile {
          padding: 0.65rem 0.25rem;
          border-radius: 10px;
          font-size: 0.875rem;
          font-weight: 500;
          color: #1f1f1f;
          font-variant-numeric: tabular-nums;
          transition: background-color 150ms ease, color 150ms ease;
        }
        .vonne-calendar .react-calendar__tile:enabled:hover,
        .vonne-calendar .react-calendar__tile:enabled:focus {
          background-color: #E5E7EB;
          color: #1f1f1f;
        }
        .vonne-calendar .react-calendar__tile--now {
          background: #E5E7EB;
          font-weight: 700;
          color: #1f1f1f;
        }
        .vonne-calendar .react-calendar__tile--active,
        .vonne-calendar .react-calendar__tile--active:enabled:hover,
        .vonne-calendar .react-calendar__tile--active:enabled:focus {
          background: #1f1f1f !important;
          color: #FFFFFF !important;
          font-weight: 600;
        }
        .vonne-calendar .react-calendar__tile:disabled {
          background-color: transparent;
          color: #9CA3AF;
          cursor: not-allowed;
        }
      `}</style>

      {/* Top Studio Header Bar */}
      <header className="sticky top-0 z-30 border-b border-[#D1D5DB] bg-[#F4F5F6]/95 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            {user && (
              <button
                type="button"
                onClick={() => navigate('/bookings')}
                className="inline-flex items-center gap-1.5 text-sm font-medium text-[#4B5563] hover:text-[#1f1f1f] pr-3 border-r border-[#D1D5DB] transition-colors"
              >
                <ArrowLeft className="w-4 h-4" strokeWidth={1.75} />
                <span className="hidden sm:inline">Dashboard</span>
              </button>
            )}
            <a href="/public-booking" className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-full bg-[#1f1f1f] p-1 flex items-center justify-center overflow-hidden shadow-sm">
                <img src="/logo.png" alt="Vonne X2X Logo" className="w-full h-full object-contain" />
              </div>
              <div>
                <span className="vonne-font-display font-semibold text-lg tracking-tight text-[#1f1f1f] block leading-none">
                  Vonne X2X Studio
                </span>
                <span className="text-xs text-[#4B5563] block mt-0.5">
                  Appointment &amp; Style Reservations
                </span>
              </div>
            </a>
          </div>

          <div className="flex items-center gap-2.5">
            {canManageCatalog && (
              <>
                <button
                  type="button"
                  onClick={() => setManageMode((prev) => !prev)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold border transition-colors ${
                    manageMode
                      ? 'bg-[#1f1f1f] text-[#FFFFFF] border-[#1f1f1f]'
                      : 'bg-[#FFFFFF] text-[#1f1f1f] border-[#D1D5DB] hover:bg-[#E5E7EB]'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" strokeWidth={1.75} />
                  {manageMode ? 'Done Customizing' : 'Edit Services & Photos'}
                </button>
                <Link
                  to="/inventory"
                  className="hidden md:inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-medium text-[#4B5563] hover:text-[#1f1f1f] border border-transparent hover:border-[#D1D5DB] transition-colors"
                >
                  Full Service Manager
                  <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.75} />
                </Link>
              </>
            )}
            <div className="hidden sm:flex items-center gap-1.5 text-xs text-[#4B5563] bg-[#E5E7EB]/80 px-3 py-1.5 rounded-full border border-[#D1D5DB]">
              <Clock className="w-3.5 h-3.5 text-[#1f1f1f]" strokeWidth={1.75} />
              <span className="tabular-nums">Mon, Wed–Sat 8:30am–8:30pm · Sun 12:30pm–7pm</span>
            </div>
          </div>
        </div>
      </header>

      {/* Admin In-Place Customization Banner */}
      {canManageCatalog && manageMode && (
        <div className="bg-[#1f1f1f] text-[#FFFFFF] border-b border-[#374151]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs">
            <div className="flex items-center gap-2">
              <Camera className="w-4 h-4 text-[#D1D5DB] flex-shrink-0" strokeWidth={1.75} />
              <span>
                <strong>Catalog Editor Active:</strong> Click <strong>Edit Photos</strong> on any service card to upload, reorder, or change its cover image, or toggle <strong>Shown / Hidden</strong> to choose which services appear on this public booking page.
              </span>
            </div>
            <Link
              to="/inventory"
              className="inline-flex items-center gap-1 text-[#D1D5DB] hover:underline font-semibold flex-shrink-0"
            >
              Add or Edit Service Prices in Inventory
              <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.75} />
            </Link>
          </div>
        </div>
      )}

      {/* Hero Storefront Banner */}
      <section className="border-b border-[#D1D5DB] bg-[#ECEEF0]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10">
          <div className="max-w-3xl">
            <h1 className="vonne-font-display text-3xl sm:text-4xl lg:text-[42px] font-semibold text-[#1f1f1f] tracking-tight leading-[1.12]">
              Book Your Appointment
            </h1>
            <p className="mt-3 text-base sm:text-lg text-[#4B5563] leading-relaxed max-w-2xl">
              Explore our signature treatments and styles below. Select one or more services to tailor your appointment duration, or book an in-studio consultation and decide with your stylist upon arrival.
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-3 text-xs text-[#4B5563]">
              <span className="inline-flex items-center gap-1.5 bg-[#FFFFFF] px-3 py-1.5 rounded-full border border-[#D1D5DB]">
                <Sparkles className="w-3.5 h-3.5 text-[#1f1f1f]" strokeWidth={1.75} />
                Curated Studio Menu
              </span>
              <span className="inline-flex items-center gap-1.5 bg-[#FFFFFF] px-3 py-1.5 rounded-full border border-[#D1D5DB]">
                <Clock className="w-3.5 h-3.5 text-[#1f1f1f]" strokeWidth={1.75} />
                Real-Time Lagos Availability
              </span>
              <span className="inline-flex items-center gap-1.5 bg-[#FFFFFF] px-3 py-1.5 rounded-full border border-[#D1D5DB]">
                <ShieldCheck className="w-3.5 h-3.5 text-[#1f1f1f]" strokeWidth={1.75} />
                Instant Booking Confirmation
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Main Two-Column Storefront + Sticky Booking Sidebar */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 pb-28 lg:pb-16">
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_380px] gap-8 lg:gap-10 items-start">
          {/* Left Column: 1. Service Catalog, 2. Schedule, 3. Client Details */}
          <div className="space-y-12 min-w-0">
            {/* SECTION: Signature Services Catalog */}
            <section aria-labelledby="catalog-heading">
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-6">
                <div>
                  <h2 id="catalog-heading" className="vonne-font-display text-2xl sm:text-3xl font-semibold text-[#1f1f1f] tracking-tight">
                    Select Your Style or Treatment
                  </h2>
                  <p className="text-sm text-[#4B5563] mt-1">
                    Pick your preferred service(s) below, or choose an in-studio consultation if you prefer to decide in person.
                  </p>
                </div>

                {/* Search Input */}
                <div className="relative w-full sm:w-64">
                  <Search className="w-4 h-4 text-[#6B7280] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" strokeWidth={1.75} />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search styles or services..."
                    className="w-full pl-9 pr-8 py-2 bg-[#FFFFFF] border border-[#D1D5DB] rounded-full text-sm text-[#1f1f1f] placeholder-[#9CA3AF] focus:outline-none focus:border-[#1f1f1f] transition-colors"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6B7280] hover:text-[#1f1f1f]"
                      aria-label="Clear search"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Category Filter Pills + Consultation Option */}
              <div className="flex items-center gap-2 overflow-x-auto pb-2 mb-6 no-scrollbar">
                {categories.map((cat) => {
                  const isActive = activeCategory === cat;
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setActiveCategory(cat)}
                      className={`px-4 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap border transition-colors ${
                        isActive
                          ? 'bg-[#1f1f1f] text-[#FFFFFF] border-[#1f1f1f]'
                          : 'bg-[#FFFFFF] text-[#4B5563] border-[#D1D5DB] hover:border-[#1f1f1f] hover:text-[#1f1f1f]'
                      }`}
                    >
                      {cat}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={handleSelectConsultationOnly}
                  className={`ml-auto px-4 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap border transition-colors inline-flex items-center gap-1.5 ${
                    consultationOnly && selectedServiceIds.length === 0
                      ? 'bg-[#1f1f1f] text-[#FFFFFF] border-[#1f1f1f]'
                      : 'bg-[#E5E7EB] text-[#1f1f1f] border-[#D1D5DB] hover:border-[#1f1f1f]'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />
                  Decide In-Studio (Consultation)
                </button>
              </div>

              {/* Visual 4:5 Portrait Service Grid (Braids & Beyond VIP Pattern) */}
              {servicesLoading ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                  {[1, 2, 3, 4, 5, 6].map((n) => (
                    <div
                      key={n}
                      className="overflow-hidden rounded-xl border border-[#D1D5DB] bg-[#FFFFFF] animate-pulse"
                    >
                      <div className="aspect-[4/5] bg-[#E5E7EB]" />
                      <div className="p-3.5 space-y-2">
                        <div className="h-4 bg-[#E5E7EB] rounded w-3/4" />
                        <div className="h-3 bg-[#E5E7EB] rounded w-1/2" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : filteredServices.length === 0 ? (
                <div className="rounded-xl border border-[#D1D5DB] bg-[#FFFFFF] p-8 text-center">
                  <p className="text-base font-medium text-[#1f1f1f]">
                    {searchQuery
                      ? `No services matching "${searchQuery}"`
                      : 'No public services listed right now'}
                  </p>
                  <p className="text-sm text-[#4B5563] mt-1 max-w-md mx-auto">
                    You can still reserve your preferred time slot and select your treatment in-studio with our team.
                  </p>
                  <button
                    type="button"
                    onClick={handleSelectConsultationOnly}
                    className="mt-4 inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#1f1f1f] text-[#FFFFFF] text-xs font-semibold hover:bg-[#000000] transition-colors"
                  >
                    Book In-Studio Consultation
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                  {filteredServices.map((service) => {
                    const isSelected = selectedServiceIds.includes(service.id);
                    const isPublic = service.show_on_public !== false;
                    const coverUrl =
                      service.image_url ||
                      (Array.isArray(service.images) && service.images.length > 0
                        ? service.images[0]?.image_url
                        : '');
                    const photoCount = Array.isArray(service.images) ? service.images.length : (coverUrl ? 1 : 0);

                    return (
                      <div
                        key={service.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => toggleServiceSelection(service.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            toggleServiceSelection(service.id);
                          }
                        }}
                        aria-pressed={isSelected}
                        className={`group relative flex flex-col overflow-hidden rounded-xl border text-left transition-colors cursor-pointer select-none ${
                          isSelected
                            ? 'border-[#1f1f1f] bg-[#FFFFFF] ring-2 ring-[#1f1f1f]'
                            : 'border-[#D1D5DB] bg-[#FFFFFF] hover:border-[#9CA3AF]'
                        } ${!isPublic && manageMode ? 'opacity-65' : ''}`}
                      >
                        {/* 4:5 Portrait Image Container */}
                        <div className="aspect-[4/5] w-full relative overflow-hidden bg-[#E5E7EB]">
                          {coverUrl ? (
                            <img
                              src={getFullImageUrl(coverUrl)}
                              alt={service.name}
                              loading="lazy"
                              className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                            />
                          ) : (
                            <div className="flex h-full w-full flex-col items-center justify-center bg-[#E5E7EB] text-[#1f1f1f] p-4 text-center">
                              <span className="vonne-font-display text-4xl sm:text-5xl font-semibold tracking-tight">
                                {getServiceMonogram(service.name)}
                              </span>
                              <span className="mt-2 text-[11px] font-medium text-[#4B5563] line-clamp-1">
                                {service.category || 'Studio Service'}
                              </span>
                            </div>
                          )}

                          {/* Selection Check Indicator */}
                          <div
                            className={`absolute top-3 right-3 w-7 h-7 rounded-full flex items-center justify-center transition-colors border ${
                              isSelected
                                ? 'bg-[#1f1f1f] text-[#FFFFFF] border-[#1f1f1f]'
                                : 'bg-[#FFFFFF]/90 text-[#1f1f1f] border-[#D1D5DB] group-hover:border-[#1f1f1f]'
                            }`}
                          >
                            {isSelected ? (
                              <Check className="w-4 h-4" strokeWidth={2.25} />
                            ) : (
                              <span className="text-xs font-semibold leading-none">+</span>
                            )}
                          </div>

                          {/* Multi-photo Lightbox Trigger */}
                          {photoCount > 1 && (
                            <button
                              type="button"
                              onClick={(e) => handleOpenLightbox(e, service)}
                              className="absolute bottom-2.5 right-2.5 inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#1f1f1f]/80 text-[#FFFFFF] hover:bg-[#1f1f1f] transition-colors tabular-nums"
                              title="View style gallery"
                            >
                              <Images className="w-3 h-3" strokeWidth={1.75} />
                              {photoCount}
                            </button>
                          )}

                          {/* Admin / Manager Quick Photo & Visibility Controls */}
                          {canManageCatalog && manageMode && (
                            <div
                              className="absolute inset-x-2 top-2 flex flex-wrap items-center gap-1.5 z-10 pr-9"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                type="button"
                                onClick={(e) => handleOpenServiceImageEditor(e, service)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[#1f1f1f]/90 text-[#FFFFFF] hover:bg-[#1f1f1f] transition-colors"
                                title="Upload, reorder, or change cover image"
                              >
                                <Camera className="w-3 h-3" strokeWidth={1.75} />
                                Edit Photos
                              </button>
                              <button
                                type="button"
                                onClick={(e) => handleToggleServiceVisibility(e, service)}
                                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold transition-colors ${
                                  isPublic
                                    ? 'bg-[#215E3B]/95 text-[#FFFFFF]'
                                    : 'bg-[#FFFFFF]/95 text-[#4B5563] border border-[#D1D5DB]'
                                }`}
                                title={
                                  isPublic
                                    ? 'Visible on Public Booking (click to hide)'
                                    : 'Hidden from Public Booking (click to show)'
                                }
                              >
                                {isPublic ? (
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
                          )}
                        </div>

                        {/* Service Card Metadata Footer */}
                        <div className="p-3.5 flex-1 flex flex-col justify-between">
                          <div>
                            {service.category && (
                              <span className="text-[11px] font-medium text-[#1f1f1f] block mb-0.5 truncate">
                                {service.category}
                              </span>
                            )}
                            <h3 className="text-sm sm:text-[15px] font-semibold text-[#1f1f1f] leading-snug line-clamp-2">
                              {service.name}
                            </h3>
                            {service.description && (
                              <p className="text-xs text-[#4B5563] mt-1 line-clamp-1">
                                {service.description}
                              </p>
                            )}
                          </div>

                          <div className="mt-3 pt-2.5 border-t border-[#E5E7EB] flex items-center justify-between gap-2 text-xs">
                            <span className="text-[#4B5563] inline-flex items-center gap-1 tabular-nums">
                              <Clock className="w-3.5 h-3.5 text-[#1f1f1f]" strokeWidth={1.75} />
                              {formatDurationLabel(service.duration, service.max_duration)}
                            </span>
                            <span className="vonne-font-mono font-semibold text-[#1f1f1f] text-xs sm:text-sm tabular-nums">
                              {formatNaira(service.price)}
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* SECTION: Date & Available Time Slots */}
            <section
              ref={scheduleSectionRef}
              aria-labelledby="schedule-heading"
              className="rounded-2xl border border-[#D1D5DB] bg-[#FFFFFF] p-5 sm:p-8"
            >
              <div className="mb-6">
                <h2 id="schedule-heading" className="vonne-font-display text-2xl sm:text-3xl font-semibold text-[#1f1f1f] tracking-tight">
                  Date &amp; Time
                </h2>
                <p className="text-sm text-[#4B5563] mt-1">
                  All times are shown in West Africa Time (Lagos). Available slots adjust automatically for your selected treatment duration (<span className="tabular-nums font-medium text-[#1f1f1f]">{totalDuration} min</span>).
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-[310px_1fr] gap-8 items-start">
                {/* Calendar Picker */}
                <div className="rounded-xl border border-[#D1D5DB] bg-[#F4F5F6]/70 p-4">
                  <Calendar
                    onChange={handleDateChange}
                    value={formData.booking_date}
                    className="vonne-calendar"
                    minDate={new Date()}
                    tileDisabled={({ date, view }) => view === 'month' && date.getDay() === 2}
                  />
                  <div className="mt-3 pt-3 border-t border-[#D1D5DB] flex items-center justify-between text-xs text-[#4B5563]">
                    <span>Tuesdays: Studio Closed</span>
                    <span className="tabular-nums font-medium text-[#1f1f1f]">
                      {formData.booking_date.toLocaleDateString('en-US', {
                        weekday: 'short',
                        month: 'short',
                        day: 'numeric'
                      })}
                    </span>
                  </div>
                  {validationErrors.booking_date && (
                    <p className="mt-2 text-xs text-[#B42318] error-message">
                      {validationErrors.booking_date}
                    </p>
                  )}
                </div>

                {/* Available Time Slots */}
                <div>
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-sm font-semibold text-[#1f1f1f]">
                      Available Times for{' '}
                      <span className="text-[#1f1f1f]">
                        {formData.booking_date.toLocaleDateString('en-US', {
                          weekday: 'long',
                          month: 'short',
                          day: 'numeric'
                        })}
                      </span>
                    </h3>
                    {formData.booking_time && (
                      <span className="text-xs font-semibold text-[#1f1f1f] bg-[#E5E7EB] px-2.5 py-1 rounded-full tabular-nums">
                        Selected: {formData.booking_time}
                      </span>
                    )}
                  </div>

                  {slotsLoading ? (
                    <div className="rounded-xl border border-[#D1D5DB] bg-[#F4F5F6]/50 py-12 flex flex-col items-center justify-center gap-2 text-sm text-[#4B5563]">
                      <Loader2 className="w-6 h-6 animate-spin text-[#1f1f1f]" />
                      <span>Checking studio schedule...</span>
                    </div>
                  ) : slotsError ? (
                    <div className="rounded-xl border border-[#E5B8B2] bg-[#FDF3F2] p-5 text-center text-sm text-[#B42318]">
                      {slotsError}
                    </div>
                  ) : availableSlots.length === 0 ? (
                    isTuesdaySelected ? (
                      <div className="rounded-xl border border-[#D1D5DB] bg-[#F4F5F6]/60 p-6 text-center">
                        <p className="text-sm font-semibold text-[#1f1f1f]">
                          The studio is closed on Tuesdays
                        </p>
                        <p className="text-xs text-[#4B5563] mt-1">
                          Please select Monday, Wednesday through Saturday (8:30 AM – 8:30 PM), or Sunday (12:30 PM – 7:00 PM).
                        </p>
                      </div>
                    ) : (
                      <div className="rounded-xl border border-[#D1D5DB] bg-[#F4F5F6]/60 p-6 text-center">
                        <p className="text-sm font-semibold text-[#1f1f1f]">
                          No open slots left for this date
                        </p>
                        <p className="text-xs text-[#4B5563] mt-1">
                          Please try another day on the calendar to view open appointment times.
                        </p>
                      </div>
                    )
                  ) : (
                    <div className="space-y-5">
                      {[
                        { id: 'morning', title: 'Morning', items: groupedSlots.morning },
                        { id: 'afternoon', title: 'Afternoon', items: groupedSlots.afternoon },
                        { id: 'evening', title: 'Evening', items: groupedSlots.evening }
                      ]
                        .filter((group) => group.items.length > 0)
                        .map((group) => (
                          <div key={group.id}>
                            <div className="text-xs font-medium text-[#4B5563] mb-2">
                              {group.title}
                            </div>
                            <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                              {group.items.map(({ time, label, key }) => {
                                const isSelected = formData.booking_time === time;
                                return (
                                  <button
                                    key={key}
                                    type="button"
                                    onClick={() => handleTimeSelect(time, label)}
                                    className={`py-2.5 px-3 rounded-lg text-xs sm:text-sm font-medium border transition-colors tabular-nums ${
                                      isSelected
                                        ? 'bg-[#1f1f1f] text-[#FFFFFF] border-[#1f1f1f] font-semibold'
                                        : 'bg-[#FFFFFF] text-[#1f1f1f] border-[#D1D5DB] hover:border-[#1f1f1f] hover:bg-[#E5E7EB]/50'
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
                    <p className="mt-2.5 text-xs text-[#B42318] error-message">
                      {validationErrors.booking_time}
                    </p>
                  )}
                </div>
              </div>
            </section>

            {/* SECTION: Client Contact Details */}
            <section
              ref={detailsSectionRef}
              aria-labelledby="details-heading"
              className="rounded-2xl border border-[#D1D5DB] bg-[#FFFFFF] p-5 sm:p-8"
            >
              <div className="mb-6">
                <h2 id="details-heading" className="vonne-font-display text-2xl sm:text-3xl font-semibold text-[#1f1f1f] tracking-tight">
                  Your Contact Details
                </h2>
                <p className="text-sm text-[#4B5563] mt-1">
                  We use your contact information solely to send your appointment confirmation and reminders.
                </p>
              </div>

              <form onSubmit={handleSubmit} noValidate className="space-y-5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                  <div>
                    <label htmlFor="customer_name" className="block text-xs font-semibold text-[#1f1f1f] mb-1.5">
                      Full Name *
                    </label>
                    <div className="relative">
                      <User className="w-4 h-4 text-[#6B7280] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" strokeWidth={1.75} />
                      <input
                        id="customer_name"
                        type="text"
                        name="customer_name"
                        value={formData.customer_name}
                        onChange={handleInputChange}
                        placeholder="Jane Doe"
                        className={`w-full pl-10 pr-4 py-3 rounded-xl border bg-[#F4F5F6]/40 text-sm text-[#1f1f1f] placeholder-[#9CA3AF] focus:bg-[#FFFFFF] focus:outline-none transition-colors ${
                          validationErrors.customer_name
                            ? 'border-[#B42318] bg-[#FDF3F2]'
                            : 'border-[#D1D5DB] focus:border-[#1f1f1f]'
                        }`}
                      />
                    </div>
                    {validationErrors.customer_name && (
                      <p className="mt-1 text-xs text-[#B42318] error-message">
                        {validationErrors.customer_name}
                      </p>
                    )}
                  </div>

                  <div>
                    <label htmlFor="customer_phone" className="block text-xs font-semibold text-[#1f1f1f] mb-1.5">
                      Phone Number *
                    </label>
                    <div className="relative">
                      <Phone className="w-4 h-4 text-[#6B7280] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" strokeWidth={1.75} />
                      <input
                        id="customer_phone"
                        type="tel"
                        name="customer_phone"
                        value={formData.customer_phone}
                        onChange={handleInputChange}
                        placeholder="08012345678"
                        className={`w-full pl-10 pr-4 py-3 rounded-xl border bg-[#F4F5F6]/40 text-sm text-[#1f1f1f] placeholder-[#9CA3AF] tabular-nums focus:bg-[#FFFFFF] focus:outline-none transition-colors ${
                          validationErrors.customer_phone
                            ? 'border-[#B42318] bg-[#FDF3F2]'
                            : 'border-[#D1D5DB] focus:border-[#1f1f1f]'
                        }`}
                      />
                    </div>
                    {validationErrors.customer_phone && (
                      <p className="mt-1 text-xs text-[#B42318] error-message">
                        {validationErrors.customer_phone}
                      </p>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                  <div>
                    <label htmlFor="customer_email" className="block text-xs font-semibold text-[#1f1f1f] mb-1.5">
                      Email Address <span className="font-normal text-[#6B7280]">(Optional)</span>
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-[#6B7280] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" strokeWidth={1.75} />
                      <input
                        id="customer_email"
                        type="email"
                        name="customer_email"
                        value={formData.customer_email}
                        onChange={handleInputChange}
                        placeholder="jane@example.com"
                        className={`w-full pl-10 pr-4 py-3 rounded-xl border bg-[#F4F5F6]/40 text-sm text-[#1f1f1f] placeholder-[#9CA3AF] focus:bg-[#FFFFFF] focus:outline-none transition-colors ${
                          validationErrors.customer_email
                            ? 'border-[#B42318] bg-[#FDF3F2]'
                            : 'border-[#D1D5DB] focus:border-[#1f1f1f]'
                        }`}
                      />
                    </div>
                    {validationErrors.customer_email && (
                      <p className="mt-1 text-xs text-[#B42318] error-message">
                        {validationErrors.customer_email}
                      </p>
                    )}
                  </div>

                  <div>
                    <label htmlFor="instagram_handle" className="block text-xs font-semibold text-[#1f1f1f] mb-1.5">
                      Instagram Handle <span className="font-normal text-[#6B7280]">(Optional)</span>
                    </label>
                    <input
                      id="instagram_handle"
                      type="text"
                      name="instagram_handle"
                      value={formData.instagram_handle}
                      onChange={handleInputChange}
                      placeholder="@username"
                      className={`w-full px-4 py-3 rounded-xl border bg-[#F4F5F6]/40 text-sm text-[#1f1f1f] placeholder-[#9CA3AF] focus:bg-[#FFFFFF] focus:outline-none transition-colors ${
                        validationErrors.instagram_handle
                          ? 'border-[#B42318] bg-[#FDF3F2]'
                          : 'border-[#D1D5DB] focus:border-[#1f1f1f]'
                      }`}
                    />
                    {validationErrors.instagram_handle && (
                      <p className="mt-1 text-xs text-[#B42318] error-message">
                        {validationErrors.instagram_handle}
                      </p>
                    )}
                  </div>
                </div>

                <div>
                  <label htmlFor="notes" className="block text-xs font-semibold text-[#1f1f1f] mb-1.5">
                    Styling Notes or Special Requests <span className="font-normal text-[#6B7280]">(Optional)</span>
                  </label>
                  <textarea
                    id="notes"
                    name="notes"
                    value={formData.notes}
                    onChange={handleInputChange}
                    rows="3"
                    placeholder="Hair length, color preferences, or any questions for your stylist..."
                    className="w-full px-4 py-3 rounded-xl border border-[#D1D5DB] bg-[#F4F5F6]/40 text-sm text-[#1f1f1f] placeholder-[#9CA3AF] focus:bg-[#FFFFFF] focus:border-[#1f1f1f] focus:outline-none transition-colors"
                  />
                </div>

                <div className="pt-2 lg:hidden">
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-4 px-6 rounded-xl bg-[#1f1f1f] hover:bg-[#000000] text-[#FFFFFF] font-semibold text-base transition-colors flex items-center justify-center gap-2 disabled:opacity-60"
                  >
                    {loading ? (
                      <>
                        <Loader2 className="w-5 h-5 animate-spin" />
                        Confirming Appointment...
                      </>
                    ) : (
                      <>
                        <span>Reserve Appointment</span>
                        <ArrowRight className="w-4 h-4" />
                      </>
                    )}
                  </button>
                </div>
              </form>
            </section>
          </div>

          {/* Right Column: Sticky Appointment Summary Card (Braids & Beyond VIP Pattern) */}
          <aside className="lg:sticky lg:top-24 rounded-2xl border border-[#D1D5DB] bg-[#FFFFFF] p-6">
            <div className="pb-4 border-b border-[#E5E7EB]">
              <h2 className="vonne-font-display text-2xl font-semibold text-[#1f1f1f]">
                Your Appointment
              </h2>
              <p className="text-xs text-[#4B5563] mt-0.5">
                Live summary of your selected treatments and schedule
              </p>
            </div>

            {/* Selected Services List */}
            <div className="py-4 border-b border-[#E5E7EB] space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#4B5563]">
                  Selected Services ({selectedServices.length})
                </span>
                {selectedServices.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedServiceIds([])}
                    className="text-xs text-[#1f1f1f] hover:underline font-medium"
                  >
                    Clear all
                  </button>
                )}
              </div>

              {selectedServices.length === 0 ? (
                <div className="rounded-xl bg-[#F4F5F6] border border-[#D1D5DB] p-3.5 text-xs text-[#4B5563]">
                  <p className="font-semibold text-[#1f1f1f]">
                    In-Studio Consultation
                  </p>
                  <p className="mt-0.5 text-[#4B5563]">
                    No specific service pre-selected. You can pick a style from the catalog or finalize your choice in-shop with our manager.
                  </p>
                </div>
              ) : (
                <ul className="space-y-2.5 max-h-60 overflow-y-auto pr-1">
                  {selectedServices.map((svc) => {
                    const thumb = svc.image_url || svc.images?.[0]?.image_url;
                    return (
                      <li
                        key={svc.id}
                        className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-[#F4F5F6]/70 border border-[#D1D5DB]"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-10 h-12 rounded-lg overflow-hidden bg-[#E5E7EB] flex-shrink-0 flex items-center justify-center">
                            {thumb ? (
                              <img
                                src={getFullImageUrl(thumb)}
                                alt={svc.name}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <span className="vonne-font-display text-xs font-semibold text-[#1f1f1f]">
                                {getServiceMonogram(svc.name)}
                              </span>
                            )}
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-[#1f1f1f] truncate">
                              {svc.name}
                            </p>
                            <p className="text-[11px] text-[#4B5563] tabular-nums">
                              {formatDurationLabel(svc.duration, svc.max_duration)} · {formatNaira(svc.price)}
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => toggleServiceSelection(svc.id)}
                          className="p-1 text-[#6B7280] hover:text-[#B42318] transition-colors"
                          aria-label={`Remove ${svc.name}`}
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {/* Selected Date & Time Summary */}
            <div className="py-4 border-b border-[#E5E7EB] space-y-2.5 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-xs text-[#4B5563] inline-flex items-center gap-1.5">
                  <CalendarIcon className="w-3.5 h-3.5 text-[#1f1f1f]" strokeWidth={1.75} />
                  Date
                </span>
                <span className="text-xs font-semibold text-[#1f1f1f] tabular-nums">
                  {formData.booking_date.toLocaleDateString('en-US', {
                    weekday: 'short',
                    month: 'short',
                    day: 'numeric',
                    year: 'numeric'
                  })}
                </span>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-xs text-[#4B5563] inline-flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-[#1f1f1f]" strokeWidth={1.75} />
                  Time Slot
                </span>
                <span className="text-xs font-semibold text-[#1f1f1f] tabular-nums">
                  {formData.booking_time ? formData.booking_time : 'Not selected yet'}
                </span>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-xs text-[#4B5563]">Estimated Duration</span>
                <span className="text-xs font-semibold text-[#1f1f1f] tabular-nums">
                  {totalDuration} min
                </span>
              </div>
            </div>

            {/* Total Estimate */}
            <div className="py-4 flex items-baseline justify-between">
              <span className="text-sm font-semibold text-[#1f1f1f]">
                {selectedServices.length > 0 ? 'Estimated Total' : 'Consultation'}
              </span>
              <span className="vonne-font-mono text-xl font-semibold text-[#1f1f1f] tabular-nums">
                {selectedServices.length > 0 ? formatNaira(totalAmount) : 'In-Shop Quote'}
              </span>
            </div>

            {/* Primary CTA Button */}
            <button
              type="button"
              onClick={handleSubmit}
              disabled={loading}
              className="w-full py-3.5 px-5 rounded-xl bg-[#1f1f1f] hover:bg-[#000000] text-[#FFFFFF] font-semibold text-sm transition-colors flex items-center justify-center gap-2 disabled:opacity-60"
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Confirming Appointment...
                </>
              ) : (
                <>
                  <span>Confirm Booking</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>

            <p className="mt-3 text-[11px] text-[#4B5563] text-center leading-relaxed">
              No advance deposit required online. Instant booking reference generated on confirmation.
            </p>
          </aside>
        </div>
      </main>

      {/* Mobile Sticky Bottom Checkout Bar */}
      <div className="fixed bottom-0 inset-x-0 z-30 lg:hidden border-t border-[#D1D5DB] bg-[#FFFFFF]/95 backdrop-blur-md px-4 py-3">
        <div className="max-w-lg mx-auto flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs font-semibold text-[#1f1f1f] truncate">
              {selectedServices.length > 0
                ? `${selectedServices.length} service${selectedServices.length > 1 ? 's' : ''} · ${formatNaira(totalAmount)}`
                : 'In-Studio Consultation'}
            </div>
            <div className="text-[11px] text-[#4B5563] tabular-nums">
              {formData.booking_time
                ? `${formData.booking_date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} at ${formData.booking_time}`
                : 'Choose a time slot below'}
            </div>
          </div>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={loading}
            className="px-5 py-2.5 rounded-full bg-[#1f1f1f] hover:bg-[#000000] text-[#FFFFFF] text-xs font-semibold whitespace-nowrap inline-flex items-center gap-1.5 transition-colors disabled:opacity-60"
          >
            {loading ? 'Booking...' : 'Reserve Slot'}
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Multi-Image Lightbox Modal for Clients */}
      {lightboxService && lightboxImages.length > 0 && (
        <div
          className="fixed inset-0 z-50 bg-[#1f1f1f]/85 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setLightboxService(null)}
        >
          <div
            className="relative max-w-lg w-full rounded-2xl border border-[#D1D5DB] bg-[#FFFFFF] overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-[#E5E7EB]">
              <div>
                <h3 className="text-sm font-semibold text-[#1f1f1f]">{lightboxService.name}</h3>
                <p className="text-xs text-[#4B5563] tabular-nums">
                  Photo {lightboxIndex + 1} of {lightboxImages.length}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLightboxService(null)}
                className="p-1.5 rounded-full text-[#4B5563] hover:text-[#1f1f1f] hover:bg-[#E5E7EB]"
                aria-label="Close gallery"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="aspect-[4/5] w-full bg-[#E5E7EB] relative flex items-center justify-center">
              <img
                src={getFullImageUrl(lightboxImages[lightboxIndex]?.image_url)}
                alt={lightboxImages[lightboxIndex]?.caption || lightboxService.name}
                className="w-full h-full object-cover"
              />

              {lightboxImages.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      setLightboxIndex((prev) => (prev - 1 + lightboxImages.length) % lightboxImages.length)
                    }
                    className="absolute left-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-[#1f1f1f]/75 text-[#FFFFFF] flex items-center justify-center hover:bg-[#1f1f1f]"
                    aria-label="Previous image"
                  >
                    <ChevronLeft className="w-5 h-5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setLightboxIndex((prev) => (prev + 1) % lightboxImages.length)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-[#1f1f1f]/75 text-[#FFFFFF] flex items-center justify-center hover:bg-[#1f1f1f]"
                    aria-label="Next image"
                  >
                    <ChevronRight className="w-5 h-5" />
                  </button>
                </>
              )}
            </div>

            <div className="p-4 flex items-center justify-between gap-3">
              <div className="text-xs text-[#4B5563] tabular-nums">
                {formatDurationLabel(lightboxService.duration, lightboxService.max_duration)} ·{' '}
                <strong className="text-[#1f1f1f]">{formatNaira(lightboxService.price)}</strong>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (!selectedServiceIds.includes(lightboxService.id)) {
                    toggleServiceSelection(lightboxService.id);
                  }
                  setLightboxService(null);
                }}
                className="px-4 py-2 rounded-full bg-[#1f1f1f] text-[#FFFFFF] text-xs font-semibold hover:bg-[#000000] transition-colors"
              >
                {selectedServiceIds.includes(lightboxService.id) ? 'Selected' : 'Select This Style'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Admin / Manager In-Place Service Image & Ranking Studio Modal */}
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
