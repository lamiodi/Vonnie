import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import Calendar from 'react-calendar';
import 'react-calendar/dist/Calendar.css';
import { API_BASE_URL } from '../utils/api';
import { handleError, handleSuccess } from '../utils/errorHandler';
import { validatePhoneFormat } from '../utils/phone';
import '@fontsource/patrick-hand';
import '@fontsource/unifrakturcook';

const endpoints = {
  availableSlots: `${API_BASE_URL}/public/bookings/available-slots`,
  createBooking: `${API_BASE_URL}/public/bookings`
};

// Helper function to safely extract time and label from any slot format
const parseSlot = (slot) => {
  let time = null;
  let label = null;

  // Case 1: Slot is a simple string like "10:00"
  if (typeof slot === 'string') {
    time = slot;
    label = slot;
    return { time, label, isValid: true };
  }

  // Case 2: Slot is an object
  if (typeof slot === 'object' && slot !== null) {
    // Extract time - handle deeply nested objects
    let extractedTime = slot.time;
    while (typeof extractedTime === 'object' && extractedTime !== null) {
      extractedTime = extractedTime.time;
    }
    time = extractedTime;

    // Extract label - handle deeply nested objects
    let extractedLabel = slot.label;
    while (typeof extractedLabel === 'object' && extractedLabel !== null) {
      extractedLabel = extractedLabel.label;
    }
    label = extractedLabel;

    // If label couldn't be extracted, try to get it from nested time object
    if (!label && typeof slot.time === 'object' && slot.time !== null) {
      let nestedLabel = slot.time.label;
      while (typeof nestedLabel === 'object' && nestedLabel !== null) {
        nestedLabel = nestedLabel.label;
      }
      if (nestedLabel) label = nestedLabel;
    }

    // If we still don't have a label, use time as label
    if (!label && time) {
      label = time;
    }

    // Validate: time must be a non-empty string
    const isValid = typeof time === 'string' && time.trim() !== '';

    return { time, label, isValid };
  }

  // Invalid slot format
  return { time: null, label: null, isValid: false };
};

const WalkInBooking = () => {
  const navigate = useNavigate();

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

  // UI State
  const [timingMode, setTimingMode] = useState('now'); // 'now' or 'slot'
  const [loading, setLoading] = useState(false);
  const [showOptionalFields, setShowOptionalFields] = useState(false);
  const [availableSlots, setAvailableSlots] = useState([]);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [slotsError, setSlotsError] = useState(null);
  const [validationErrors, setValidationErrors] = useState({});
  const slotsControllerRef = useRef(null);

  // Fetch available slots when date changes (only if in 'slot' mode)
  useEffect(() => {
    if (timingMode !== 'slot') return;
    const fetchAvailableSlots = async () => {
      if (slotsControllerRef.current) {
        try { slotsControllerRef.current.abort(); } catch (e) { /* ignore */ }
      }

      setSlotsLoading(true);
      setSlotsError(null);
      setFormData(prev => ({ ...prev, booking_time: '' })); // Reset time selection

      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      if (controller) {
        slotsControllerRef.current = controller;
      }

      try {
        const dateStr = formData.booking_date.toLocaleDateString('en-CA');
        // We don't send service_ids anymore, backend defaults to 60 mins duration
        const url = `${endpoints.availableSlots}?date=${dateStr}`;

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
  }, [formData.booking_date, timingMode]);

  const handleInputChange = (e) => {
    const { name, value } = e.target;
    setFormData(prev => ({
      ...prev,
      [name]: value
    }));

    // Clear validation error when user types
    if (validationErrors[name]) {
      setValidationErrors(prev => ({ ...prev, [name]: null }));
    }
  };

  const handleDateChange = (date) => {
    setFormData(prev => ({
      ...prev,
      booking_date: date
    }));
  };

  const handleTimeSelect = (time, label) => {
    setFormData(prev => ({
      ...prev,
      booking_time: time
    }));
    if (validationErrors.booking_time) {
      setValidationErrors(prev => ({ ...prev, booking_time: null }));
    }
  };

  const validateForm = () => {
    const errors = {};
    const sanitizedPhone = formData.customer_phone.replace(/[\s\-\(\)]/g, '');

    if (!formData.customer_name.trim()) errors.customer_name = 'Name is required';
    if (!formData.customer_phone.trim()) {
      errors.customer_phone = 'Phone number is required';
    } else {
      const phoneError = validatePhoneFormat(sanitizedPhone);
      if (phoneError) errors.customer_phone = phoneError;
    }

    if (timingMode === 'slot') {
      if (!formData.booking_date) errors.booking_date = 'Date is required';
      if (!formData.booking_time) errors.booking_time = 'Time is required';
    }

    // Email is now optional, validate only if provided
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (formData.customer_email && formData.customer_email.trim() && !emailRegex.test(formData.customer_email)) {
      errors.customer_email = 'Please enter a valid email address';
    }

    setValidationErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    if (!validateForm()) {
      handleError(null, 'Please fill in all required fields');
      return;
    }

    setLoading(true);

    try {
      const sanitizedPhone = formData.customer_phone.replace(/[\s\-\(\)]/g, '');
      let scheduledTime;

      if (timingMode === 'now') {
        const now = new Date();
        const lagosDate = new Date(now.toLocaleString('en-US', { timeZone: 'Africa/Lagos' }));
        const hours = String(lagosDate.getHours()).padStart(2, '0');
        const minutes = String(lagosDate.getMinutes()).padStart(2, '0');
        const dateStr = `${lagosDate.getFullYear()}-${String(lagosDate.getMonth() + 1).padStart(2, '0')}-${String(lagosDate.getDate()).padStart(2, '0')}`;
        scheduledTime = `${dateStr}T${hours}:${minutes}:00+01:00`;
      } else {
        const dateStr = formData.booking_date.toLocaleDateString('en-CA');
        scheduledTime = `${dateStr}T${formData.booking_time}:00+01:00`;
      }

      const payload = {
        customer_name: formData.customer_name,
        customer_phone: sanitizedPhone,
        customer_email: formData.customer_email || undefined,
        instagram_handle: formData.instagram_handle || undefined,
        scheduled_time: scheduledTime,
        notes: formData.notes,
        customer_type: 'walk_in',
        service_ids: [] // Walk-in doesn't select services upfront
      };

      const response = await axios.post(endpoints.createBooking, payload);

      handleSuccess('Booking created successfully!');

      // Navigate to confirmation page
      navigate('/booking-confirmation', {
        state: {
          bookingData: response.data.data || response.data
        }
      });

    } catch (error) {
      console.error('Booking error:', error);
      const rawErr = error?.response?.data?.error || error?.error;
      const errorMessage =
        (typeof rawErr === 'object' ? rawErr?.message : rawErr) ||
        error?.response?.data?.message ||
        error?.message ||
        'Failed to create booking. Please try again.';
      handleError(error, errorMessage);
    } finally {
      setLoading(false);
    }
  };

  // Helper to get day class for calendar
  const tileClassName = ({ date, view }) => {
    if (view === 'month') {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      if (date < today) return 'opacity-50 cursor-not-allowed';
      if (date.getDay() === 0) return 'text-red-500'; // Sunday styling
    }
    return '';
  };

  return (
    <div className="min-h-screen p-6" style={{ backgroundColor: '#f0f1f2', fontFamily: '"Patrick Hand", cursive' }}>
      <style>
        {`
          @import url('https://fonts.googleapis.com/css2?family=Patrick+Hand&family=UnifrakturCook:wght@700&display=swap');
          
          /* Custom Calendar Styles */
          .react-calendar {
            width: 100%;
            border: none;
            background: white;
            font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
          }
        `}
      </style>

      <div className="max-w-6xl mx-auto bg-white rounded-3xl shadow-2xl overflow-hidden border-4 border-[#1f1f1f]">
        <div className="grid grid-cols-1 lg:grid-cols-2">

          {/* Left Panel - Branding & Info */}
          <div className="bg-[#1f1f1f] p-8 text-white relative overflow-hidden flex flex-col justify-between min-h-[400px] lg:min-h-full">
            {/* Background Pattern */}
            <div className="absolute inset-0 opacity-10"
              style={{ backgroundImage: 'radial-gradient(circle at 2px 2px, white 1px, transparent 0)', backgroundSize: '30px 30px' }}>
            </div>

            <div className="relative z-10">
              <div className="mb-6 flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => navigate('/public-booking')}
                  className="flex items-center text-gray-400 hover:text-white transition-colors font-sans text-sm font-bold uppercase tracking-wider"
                >
                  <svg className="w-4 h-4 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
                  </svg>
                  Back to Booking
                </button>
                <div className="h-12 w-12 rounded-full bg-white/10 ring-1 ring-white/20 p-1.5 flex items-center justify-center">
                  <img src="/logo.png" alt="X2X Logo" className="h-full w-full object-contain" />
                </div>
              </div>

              <h1 className="text-5xl mb-4" style={{ fontFamily: '"UnifrakturCook", cursive', letterSpacing: '2px' }}>
                Walk-In<br />Booking
              </h1>
              <div className="w-20 h-1 bg-white mb-6"></div>
              <p className="text-xl opacity-90 font-light">
                Quick booking for walk-in customers.
              </p>
            </div>

            <div className="relative z-10 mt-12">
              <div className="space-y-4 font-sans">
                <div className="flex items-center">
                  <span className="w-8 h-8 rounded-full bg-gray-800 flex items-center justify-center mr-3 border border-gray-700">1</span>
                  <p>Enter Customer Details</p>
                </div>
                <div className="flex items-center">
                  <span className="w-8 h-8 rounded-full bg-gray-800 flex items-center justify-center mr-3 border border-gray-700">2</span>
                  <p>Select Date & Time</p>
                </div>
                <div className="flex items-center">
                  <span className="w-8 h-8 rounded-full bg-gray-800 flex items-center justify-center mr-3 border border-gray-700">3</span>
                  <p>Confirm Booking</p>
                </div>
              </div>
            </div>
          </div>

          {/* Right Panel - Booking Form */}
          <div className="p-8 lg:p-12 bg-white">
            <form onSubmit={handleSubmit} className="space-y-8">

              {/* Customer Details */}
              <section>
                <h3 className="text-2xl font-bold mb-6 flex items-center text-gray-800" style={{ fontFamily: '"UnifrakturCook", cursive' }}>
                  <span className="w-8 h-8 rounded-full bg-black text-white text-sm flex items-center justify-center mr-3 font-sans">1</span>
                  Customer Info
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 font-sans">
                  <div>
                    <label htmlFor="walkin-customer-name" className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1">Name *</label>
                    <input
                      id="walkin-customer-name"
                      type="text"
                      name="customer_name"
                      value={formData.customer_name}
                      onChange={handleInputChange}
                      className={`w-full p-3 bg-gray-50 border ${validationErrors.customer_name ? 'border-red-500' : 'border-gray-200'} rounded-lg focus:ring-2 focus:ring-black focus:border-transparent transition-all`}
                      placeholder="Jane Doe"
                    />
                    {validationErrors.customer_name && <p className="text-red-500 text-xs mt-1">{validationErrors.customer_name}</p>}
                  </div>
                  <div>
                    <label htmlFor="walkin-customer-phone" className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1">Phone *</label>
                    <input
                      id="walkin-customer-phone"
                      type="tel"
                      name="customer_phone"
                      value={formData.customer_phone}
                      onChange={handleInputChange}
                      className={`w-full p-3 bg-gray-50 border ${validationErrors.customer_phone ? 'border-red-500' : 'border-gray-200'} rounded-lg focus:ring-2 focus:ring-black focus:border-transparent transition-all`}
                      placeholder="08012345678"
                    />
                    {validationErrors.customer_phone && <p className="text-red-500 text-xs mt-1">{validationErrors.customer_phone}</p>}
                  </div>

                  <div className="col-span-1 md:col-span-2">
                    <button
                      type="button"
                      onClick={() => setShowOptionalFields(!showOptionalFields)}
                      className="text-sm text-gray-500 underline hover:text-black transition-colors flex items-center"
                    >
                      {showOptionalFields ? 'Hide Optional Details' : 'Add Email or Instagram (Optional)'}
                      <svg className={`w-4 h-4 ml-1 transform transition-transform ${showOptionalFields ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                      </svg>
                    </button>
                  </div>

                  {showOptionalFields && (
                    <>
                      <div>
                        <label htmlFor="walkin-customer-email" className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1">Email <span className="font-normal text-gray-400">(Optional)</span></label>
                        <input
                          id="walkin-customer-email"
                          type="email"
                          name="customer_email"
                          value={formData.customer_email}
                          onChange={handleInputChange}
                          className={`w-full p-3 bg-gray-50 border ${validationErrors.customer_email ? 'border-red-500' : 'border-gray-200'} rounded-lg focus:ring-2 focus:ring-black focus:border-transparent transition-all`}
                          placeholder="jane@example.com"
                        />
                        {validationErrors.customer_email && <p className="text-red-500 text-xs mt-1">{validationErrors.customer_email}</p>}
                      </div>
                      <div>
                        <label htmlFor="walkin-instagram" className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1">Instagram <span className="font-normal text-gray-400">(Optional)</span></label>
                        <input
                          id="walkin-instagram"
                          type="text"
                          name="instagram_handle"
                          value={formData.instagram_handle}
                          onChange={handleInputChange}
                          className="w-full p-3 bg-gray-50 border border-gray-200 rounded-lg focus:ring-2 focus:ring-black focus:border-transparent transition-all"
                          placeholder="@janedoe"
                        />
                      </div>
                    </>
                  )}
                </div>
              </section>

              {/* Date & Time Selection */}
              <section>
                <h3 className="text-2xl font-bold mb-4 flex items-center text-gray-800" style={{ fontFamily: '"UnifrakturCook", cursive' }}>
                  <span className="w-8 h-8 rounded-full bg-black text-white text-sm flex items-center justify-center mr-3 font-sans">2</span>
                  Service Timing
                </h3>

                {/* Timing Preference Selector */}
                <div className="grid grid-cols-2 gap-3 mb-6 font-sans">
                  <button
                    type="button"
                    onClick={() => {
                      setTimingMode('now');
                      setValidationErrors(prev => ({ ...prev, booking_time: null, booking_date: null }));
                    }}
                    className={`p-4 rounded-xl border-2 text-left transition-all flex flex-col justify-between ${
                      timingMode === 'now'
                        ? 'border-black bg-gray-900 text-white shadow-md'
                        : 'border-gray-200 bg-gray-50 text-gray-700 hover:border-gray-400'
                    }`}
                  >
                    <span className="text-xl mb-1">⚡ Service Now</span>
                    <span className="text-xs opacity-80">Immediate queue / In-salon customer</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setTimingMode('slot')}
                    className={`p-4 rounded-xl border-2 text-left transition-all flex flex-col justify-between ${
                      timingMode === 'slot'
                        ? 'border-black bg-gray-900 text-white shadow-md'
                        : 'border-gray-200 bg-gray-50 text-gray-700 hover:border-gray-400'
                    }`}
                  >
                    <span className="text-xl mb-1">📅 Schedule Slot</span>
                    <span className="text-xs opacity-80">Book for later today or future date</span>
                  </button>
                </div>

                {timingMode === 'now' ? (
                  <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-900 font-sans flex items-center gap-3">
                    <div className="w-3 h-3 rounded-full bg-emerald-500 animate-pulse flex-shrink-0"></div>
                    <p className="text-sm">
                      Customer is in the salon right now. They will be immediately checked into today's queue upon submission.
                    </p>
                  </div>
                ) : (
                  <>
                    <div className="mb-6 font-sans">
                      <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-2">Select Date *</label>
                      <div className="border border-gray-200 rounded-xl overflow-hidden p-4 bg-gray-50">
                        <Calendar
                          onChange={handleDateChange}
                          value={formData.booking_date}
                          minDate={new Date()}
                          tileDisabled={({ date, view }) => view === 'month' && date.getDay() === 2}
                          tileClassName={tileClassName}
                          className="w-full border-none bg-transparent"
                        />
                      </div>
                    </div>

                    <div className="font-sans">
                      <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-2">Select Time *</label>

                  {slotsLoading ? (
                    <div className="p-8 text-center text-gray-500 bg-gray-50 rounded-lg">
                      <div className="animate-spin inline-block w-6 h-6 border-2 border-current border-t-transparent rounded-full mb-2"></div>
                      <p>Loading slots...</p>
                    </div>
                  ) : slotsError ? (
                    <div className="p-4 bg-red-50 text-red-600 rounded-lg text-sm border border-red-100">
                      {slotsError}
                    </div>
                  ) : availableSlots.length === 0 ? (
                    <div className="p-4 bg-yellow-50 text-yellow-700 rounded-lg text-sm border border-yellow-100">
                      No available slots for this date. Please select another day.
                    </div>
                  ) : (
                    <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                      {availableSlots.map((slot, index) => {
                        // Use the robust parseSlot helper to extract time and label
                        const { time, label, isValid } = parseSlot(slot);

                        // Skip invalid slots
                        if (!isValid) {
                          console.warn('Skipping invalid slot:', slot);
                          return null;
                        }

                        // Ensure label is a valid renderable value
                        const displayLabel = String(label || time);

                        return (
                          <button
                            key={`slot-${index}-${time}`}
                            type="button"
                            onClick={() => handleTimeSelect(time, label)}
                            className={`
                              py-2 px-3 text-sm rounded-lg border transition-all duration-200
                              ${formData.booking_time === time 
                                ? 'bg-black text-white border-black shadow-lg transform scale-105' 
                                : 'bg-white text-gray-700 border-gray-200 hover:border-gray-400 hover:bg-gray-50'
                              }
                            `}
                          >
                            {displayLabel}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {validationErrors.booking_time && <p className="text-red-500 text-xs mt-1">{validationErrors.booking_time}</p>}
                </div>
              </>
            )}
          </section>

              {/* Notes */}
              <section>
                <div className="font-sans">
                  <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1">Notes</label>
                  <textarea
                    name="notes"
                    value={formData.notes}
                    onChange={handleInputChange}
                    rows="3"
                    className="w-full p-3 bg-gray-50 border border-gray-200 rounded-lg focus:ring-2 focus:ring-black focus:border-transparent transition-all"
                    placeholder="Any special requests?"
                  />
                </div>
              </section>

              {/* Submit Button */}
              <button
                type="submit"
                disabled={loading}
                className="w-full bg-black text-white font-bold py-4 rounded-xl hover:bg-gray-800 transition-all transform hover:-translate-y-1 shadow-xl disabled:opacity-50 disabled:cursor-not-allowed font-sans uppercase tracking-widest text-lg"
              >
                {loading ? 'Creating Booking...' : 'Confirm Booking'}
              </button>

            </form>
          </div>
        </div>
      </div>
    </div>
  );
};

export default WalkInBooking;