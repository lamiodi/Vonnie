/**
 * API Service Utilities for Frontend
 * Provides reusable API call functions and error handling
 */

import axios from 'axios';
import { withRetry } from './retryHandler';
import { syncServerTimeFromResponse } from './lagosTime';

const getApiUrl = () => {
  // 1. Check process.env (for Node/Jest environments)
  if (typeof process !== 'undefined' && process.env && process.env.VITE_API_URL) {
    return process.env.VITE_API_URL;
  }

  // 2. Smart fallback: if running in a browser on a non-localhost domain, use production URL
  if (typeof window !== 'undefined' && window.location) {
    const hostname = window.location.hostname;
    if (hostname !== 'localhost' && hostname !== '127.0.0.1') {
      // We're on a deployed site — use the production API
      return 'https://vonnie.onrender.com/api';
    }
  }

  // 3. Local development fallback
  return 'http://localhost:5057/api';
};

// Base API configuration
const api = axios.create({
  baseURL: getApiUrl(),
  timeout: 10000,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Request interceptor for adding auth token
if (api && api.interceptors) {
  api.interceptors.request.use(
    (config) => {
      const token = localStorage.getItem('token');
      if (token) {
        config.headers.Authorization = `Bearer ${token}`;
      }
      return config;
    },
    (error) => {
      return Promise.reject(error);
    }
  );

  // Response interceptor for standardized error handling
  api.interceptors.response.use(
    (response) => {
      syncServerTimeFromResponse(response);
      // Handle standardized success response format
      if (response.data && response.data.success === true) {
        return response.data;
      }
      
      // Handle legacy responses (convert to standardized format)
      if (response.data !== null && (Array.isArray(response.data) || (typeof response.data === 'object' && !response.data.success))) {
        return {
          success: true,
          data: response.data,
          message: 'Operation successful',
          status: response.status,
          timestamp: new Date().toISOString()
        };
      }
      
      return response;
    },
    (error) => {
      syncServerTimeFromResponse(error?.response);
      // Handle standardized error response format
      if (error.response?.data?.success === false) {
        return Promise.reject(error.response.data);
      }
      
      // Convert legacy error responses to standardized format
      const status = error.response?.status || 500;
      let errorData = {
        success: false,
        error: {
          code: 'SERVER_ERROR',
          message: error.response?.data?.error || error.response?.data?.message || error.message || 'Server error'
        },
        status,
        timestamp: new Date().toISOString()
      };
      
      // Add field validation errors if available
      if (error.response?.data?.errors) {
        errorData.error.details = error.response.data.errors;
      }
      
      return Promise.reject(errorData);
    }
  );
}

// Export API base URL for use in other components
export const API_BASE_URL = getApiUrl();

/**
 * Generic API request function with enhanced error handling and exponential backoff retry
 * @param {string} endpoint - API endpoint
 * @param {Object} options - Request options
 * @param {Object} retryConfig - Retry configuration (optional)
 * @returns {Promise} API response
 */
async function apiRequest(endpoint, options = {}, retryConfig = {}) {
  try {
    // Prevent double '/api' in final URL when baseURL already includes '/api'
    let cleanedEndpoint = endpoint;
    const baseUrl = getApiUrl();
    if (typeof endpoint === 'string' && baseUrl.endsWith('/api') && endpoint.startsWith('/api')) {
      cleanedEndpoint = endpoint.replace(/^\/api/, ''); // remove leading /api to avoid duplication
    }
    
    const method = String(options.method || 'GET').toUpperCase();
    const isIdempotent = method === 'GET' || method === 'HEAD' || method === 'OPTIONS';

    // Only auto-retry idempotent requests; never duplicate POST/PUT/PATCH/DELETE mutations
    const response = isIdempotent
      ? await withRetry(
          async () => api(cleanedEndpoint, options),
          {
            maxRetries: retryConfig.maxRetries || 3,
            initialDelay: retryConfig.initialDelay || 1000,
            maxDelay: retryConfig.maxDelay || 30000,
            backoffMultiplier: retryConfig.backoffMultiplier || 2,
            retryableStatusCodes: [408, 429, 500, 502, 503, 504],
            networkErrorMessages: ['network error', 'failed to fetch', 'timeout', 'econnrefused', 'ENOTFOUND'],
            ...retryConfig
          },
          `API request to ${endpoint}`
        )
      : await api(cleanedEndpoint, options);
    
    return response.data;
  } catch (error) {
    console.error(`API request failed after retries: ${endpoint}`, error);
    throw error;
  }
}

/**
 * GET request helper
 * @param {string} endpoint - API endpoint
 * @param {Object} params - Query parameters
 * @returns {Promise} API response
 */
export async function apiGet(endpoint, params = {}) {
  return apiRequest(endpoint, {
    method: 'GET',
    params
  });
}

/**
 * POST request helper
 * @param {string} endpoint - API endpoint
 * @param {Object} data - Request body data
 * @returns {Promise} API response
 */
export async function apiPost(endpoint, data = {}) {
  return apiRequest(endpoint, {
    method: 'POST',
    data
  });
}

/**
 * PUT request helper
 * @param {string} endpoint - API endpoint
 * @param {Object} data - Request body data
 * @returns {Promise} API response
 */
export async function apiPut(endpoint, data = {}) {
  return apiRequest(endpoint, {
    method: 'PUT',
    data
  });
}

/**
 * PATCH request helper
 * @param {string} endpoint - API endpoint
 * @param {Object} data - Request body data
 * @returns {Promise} API response
 */
export async function apiPatch(endpoint, data = {}) {
  return apiRequest(endpoint, {
    method: 'PATCH',
    data
  });
}

/**
 * DELETE request helper
 * @param {string} endpoint - API endpoint
 * @returns {Promise} API response
 */
export async function apiDelete(endpoint) {
  return apiRequest(endpoint, { method: 'DELETE' });
}

/**
 * Get full image URL helper (resolves relative upload paths to full backend URL)
 */
export const getFullImageUrl = (url) => {
  if (!url) return '';
  if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('data:') || url.startsWith('blob:')) {
    return url;
  }
  const baseUrl = getApiUrl().replace(/\/api\/?$/, '');
  return `${baseUrl}${url.startsWith('/') ? '' : '/'}${url}`;
};

/**
 * File upload helper
 * @param {string} endpoint - API endpoint
 * @param {File} file - File to upload
 * @param {Object} additionalData - Additional form data
 * @returns {Promise} API response
 */
export async function apiUpload(endpoint, file, additionalData = {}) {
  const formData = new FormData();
  formData.append('image', file);
  
  Object.keys(additionalData).forEach(key => {
    formData.append(key, additionalData[key]);
  });

  return apiRequest(endpoint, {
    method: 'POST',
    data: formData,
    headers: {
      'Content-Type': 'multipart/form-data'
    }
  });
}


/**
 * True for video files (picked up by the service gallery so clips can be added)
 */
export const isVideoFile = (file) => Boolean(file && String(file.type || '').toLowerCase().startsWith('video/'));

const VIDEO_URL = /\.(mp4|m4v|mov|webm|ogv)([?#].*)?$/i;

/**
 * Whether a gallery item is a video. Trusts media_type when the server sends
 * it, otherwise falls back to the file extension.
 */
export const getMediaKind = (item) => {
  if (!item) return 'image';
  if (item.media_type === 'video' || item.media_type === 'image') return item.media_type;
  return VIDEO_URL.test(String(item.image_url || item.url || '')) ? 'video' : 'image';
};

/**
 * Video upload helper. Goes straight to the axios instance instead of the
 * retrying request helper: a slow clip must never be re-sent from scratch.
 * @param {File} file - Video file
 * @param {Function} onUploadProgress - Optional progress callback ({ loaded, total })
 * @returns {Promise} API response with the uploaded file url in data
 */
export async function apiUploadVideo(file, { onUploadProgress } = {}) {
  const formData = new FormData();
  formData.append('video', file);

  const response = await api.post(API_ENDPOINTS.UPLOAD_VIDEO, formData, {
    timeout: 10 * 60 * 1000,
    headers: { 'Content-Type': 'multipart/form-data' },
    onUploadProgress
  });

  return response?.data ?? response;
}

/**
 * Batch API request helper
 * @param {Array} requests - Array of request configurations
 * @returns {Promise} Array of responses
 */
export async function apiBatch(requests) {
  try {
    const promises = requests.map(({ endpoint, method = 'GET', data = {} }) => {
      switch (method.toUpperCase()) {
        case 'GET':
          return apiGet(endpoint, data);
        case 'POST':
          return apiPost(endpoint, data);
        case 'PUT':
          return apiPut(endpoint, data);
        case 'PATCH':
          return apiPatch(endpoint, data);
        case 'DELETE':
          return apiDelete(endpoint);
        default:
          throw new Error(`Unsupported method: ${method}`);
      }
    });

    const responses = await Promise.allSettled(promises);

    return responses.map((result, index) => ({
      success: result.status === 'fulfilled',
      data: result.status === 'fulfilled' ? result.value : null,
      error: result.status === 'rejected' ? result.reason.message : null,
      endpoint: requests[index].endpoint
    }));
  } catch (error) {
    console.error('Batch API request failed:', error);
    throw error;
  }
}

/**
 * API endpoints configuration
 */
export const API_ENDPOINTS = {
  // Auth
  LOGIN: '/auth/login',
  REGISTER: '/auth/register',
  VERIFY: '/auth/verify',
  
  // Upload
  UPLOAD_IMAGE: '/upload/image',
  UPLOAD_IMAGES: '/upload/images',
  UPLOAD_VIDEO: '/upload/video',

  // Inventory
  INVENTORY: '/inventory',
  INVENTORY_BARCODE: (barcode) => `/inventory/barcode/${barcode}`,
  INVENTORY_CATEGORIES: '/inventory/categories',
  INVENTORY_MOVEMENTS: '/inventory/movements',
  PRODUCT_IMAGES: (id) => `/inventory/${id}/images`,
  PRODUCT_IMAGES_RANKING: (id) => `/inventory/${id}/images/ranking`,
  PRODUCT_IMAGE_DETAIL: (imageId) => `/inventory/images/${imageId}`,
  
  // Services
  SERVICES: '/services',
  PUBLIC_SERVICES: '/public/services',
  SERVICE_IMAGES: (id) => `/services/${id}/images`,
  SERVICE_IMAGES_RANKING: (id) => `/services/${id}/images/ranking`,
  SERVICE_IMAGE_DETAIL: (imageId) => `/services/images/${imageId}`,
  SERVICE_PUBLIC_VISIBILITY: (id) => `/services/${id}/public-visibility`,

  
  // Bookings
  BOOKINGS: '/bookings',
  BOOKING_SLOTS: '/bookings/available-slots',
  PUBLIC_BOOKING_SLOTS: '/public/bookings/available-slots',
  BOOKING_ASSIGN: (id) => `/bookings/${id}/assign-worker`,
  BOOKING_ASSIGN_WORKERS: (id) => `/bookings/${id}/assign-workers`,
  BOOKING_PAYMENT_STATUS: (id) => `/bookings/${id}/payment-status`,
  BOOKING_WAIT_TIME: (id) => `/bookings/${id}/check-wait-time`,
  BOOKING_WORKERS: (id) => `/bookings/${id}/workers`,
  BOOKING_APPROVE: (id) => `/bookings/${id}/approve`,
  CUSTOMER_HISTORY: (email) => `/bookings/customer-history/${encodeURIComponent(email)}`,
  
  // POS
  POS_CHECKOUT: '/pos/checkout',
  POS_COUPON: '/pos/apply-coupon',
  POS_TRANSACTIONS: '/pos/transactions',
  POS_TRANSACTIONS_PENDING: '/pos/transactions/pending-verification',
  POS_TRANSACTION_VERIFY: (id) => `/pos/transactions/${id}/verify-payment`,
  POS_TRANSACTION_DETAILS: (id) => `/pos/transactions/${id}`,
  POS_TRANSACTION_REFUND: (id) => `/pos/transactions/${id}/refund`,
  POS_TRANSACTION_CANCEL: (id) => `/pos/transactions/${id}/cancel`,
  
  // Workers
  WORKERS: '/workers',
  PUBLIC_WORKERS: '/public/workers',
  WORKER_SCHEDULE: (id) => `/workers/${id}/schedule`,
  
  // Attendance
  ATTENDANCE: '/attendance',
  ATTENDANCE_CHECKIN: '/attendance/checkin',
  ATTENDANCE_CHECKOUT: '/attendance/checkout',
  ATTENDANCE_VERIFY: '/attendance/verify-location',
  ATTENDANCE_TIME_OFF: '/attendance/time-off',
  ATTENDANCE_TIME_OFF_UPDATE: (id) => `/attendance/time-off/${id}`,
  ATTENDANCE_CORRECTION: '/attendance/correction-request',
  ATTENDANCE_CORRECTIONS: '/attendance/correction-requests',
  ATTENDANCE_CORRECTION_UPDATE: (id) => `/attendance/correction-requests/${id}`,
  
  // Reports
  REPORTS_SALES: '/reports/sales',
  REPORTS_INVENTORY: '/reports/inventory',
  REPORTS_ATTENDANCE: '/reports/missed-attendance',
  REPORTS_BOOKINGS: '/reports/bookings',
  REPORTS_COUPONS: '/reports/coupons',
  REPORTS_CUSTOMERS: '/reports/customers',

  // Coupons
  COUPONS: '/coupons',
  COUPON_VALIDATE: '/coupons/validate',
  COUPON_USE: '/coupons/use',
  COUPON_DEACTIVATE: (id) => `/coupons/${id}/deactivate`,
  COUPON_USAGE_HISTORY: '/coupons/usage-history',

  // Vouchers
  VOUCHERS: '/vouchers',
  VOUCHERS_PHYSICAL_BATCH: '/vouchers/physical/batch',
  VOUCHER_DETAIL: (id) => `/vouchers/${id}`,
  VOUCHER_VALIDATE: '/vouchers/validate',
  VOUCHER_STATUS: (id) => `/vouchers/${id}/status`,
  VOUCHER_RESEND_EMAIL: (id) => `/vouchers/${id}/resend-email`,
  PUBLIC_VOUCHER_VALIDATE: '/public/vouchers/validate',
  
  // Admin
  ADMIN_SIGNUP_STATUS: '/admin/signup-status',
  ADMIN_SETTINGS: '/admin/settings',
  
  // Expenses
  EXPENSES: '/expenses',
  EXPENSES_SUMMARY: '/expenses/summary',
  EXPENSES_TODAY: '/expenses/today',
  EXPENSES_THIS_WEEK: '/expenses/this-week',
  EXPENSES_CATEGORIES: '/expenses/meta/categories',

  // Audit
  AUDIT_LOGS: '/audit',
  AUDIT_FRAUD_ALERTS: '/audit/fraud-alerts',
  FRAUD_ALERTS: '/audit/fraud-alerts',

  // Queue
  QUEUE_TODAY: '/queue/today',

  // Payment and Booking Confirmation
  PAYMENT_VERIFY: '/public/payment/verify',
  BOOKING_CONFIRMATION: (bookingNumber) => `/public/bookings/by-number/${encodeURIComponent(bookingNumber)}`,

  // Offline Sync
  SYNC_STATUS: '/sync/status',
  SYNC_BATCH_TRANSACTIONS: '/sync/batch-transactions',
  SYNC_BATCH_EXPENSES: '/sync/batch-expenses',
  SYNC_BATCH_BOOKINGS: '/sync/batch-bookings',
  SYNC_BATCH_INVENTORY: '/sync/batch-inventory',
};

/**
 * Common error messages
 */
export const API_ERROR_MESSAGES = {
  NETWORK_ERROR: 'Network error. Please check your connection.',
  SERVER_ERROR: 'Server error. Please try again later.',
  UNAUTHORIZED: 'Unauthorized. Please log in again.',
  FORBIDDEN: 'Access denied. You do not have permission.',
  NOT_FOUND: 'Resource not found.',
  VALIDATION_ERROR: 'Please check your input and try again.',
  TIMEOUT: 'Request timed out. Please try again.'
};

/**
 * Check if user is authenticated
 * @returns {boolean} True if user has valid token
 */
export function isAuthenticated() {
  const token = localStorage.getItem('token');
  return !!token;
}

/**
 * Get appropriate endpoint based on authentication status
 * @param {string} authenticatedEndpoint - Endpoint for authenticated users
 * @param {string} publicEndpoint - Public endpoint alternative
 * @returns {string} Selected endpoint
 */
export function getEndpoint(authenticatedEndpoint, publicEndpoint) {
  return isAuthenticated() ? authenticatedEndpoint : publicEndpoint;
}

/**
 * Handle common API errors with enhanced error classification and user-friendly messages
 * @param {Error} error - Error object
 * @param {Function} onUnauthorized - Callback for unauthorized errors
 * @returns {string} User-friendly error message
 */
export function handleApiError(error, onUnauthorized = null) {
  // Handle standardized error responses from backend
  if (error.error) {
    const backendError = error.error;
    
    // Handle unauthorized errors
    if (error.status === 401 || backendError.code === 'UNAUTHORIZED') {
      if (onUnauthorized) onUnauthorized();
      return backendError.message || API_ERROR_MESSAGES.UNAUTHORIZED;
    }
    
    // Handle specific backend error codes
    switch (backendError.code) {
      case 'EMAIL_ALREADY_EXISTS':
        return 'This email address is already registered. Please use a different email.';
      case 'INVALID_EMAIL':
        return 'Please enter a valid email address.';
      case 'INVALID_PASSWORD':
        return 'Password must be at least 6 characters long.';
      case 'MISSING_REQUIRED_FIELDS':
        return 'Please fill in all required fields.';
      case 'BOOKING_CONFLICT':
        return 'This time slot is already booked. Please choose a different time.';
      case 'WORKER_UNAVAILABLE':
        return 'The selected worker is not available at this time.';
      case 'INVALID_SERVICE_PRICE':
        return 'Invalid service price. Please check the pricing and try again.';
      default:
        return backendError.message || API_ERROR_MESSAGES.SERVER_ERROR;
    }
  }
  
  // Handle network and HTTP errors
  if (error.response?.status === 401) {
    if (onUnauthorized) onUnauthorized();
    return API_ERROR_MESSAGES.UNAUTHORIZED;
  }
  
  if (error.code === 'ERR_NETWORK') {
    return API_ERROR_MESSAGES.NETWORK_ERROR;
  }
  
  if (error.code === 'ECONNABORTED') {
    return API_ERROR_MESSAGES.TIMEOUT;
  }
  
  if (error.response?.status === 404) {
    return API_ERROR_MESSAGES.NOT_FOUND;
  }
  
  if (error.response?.status === 403) {
    return API_ERROR_MESSAGES.FORBIDDEN;
  }
  
  // Handle validation errors
  if (error.error?.details) {
    const validationErrors = error.error.details;
    if (Array.isArray(validationErrors)) {
      return validationErrors.join('. ');
    } else if (typeof validationErrors === 'object') {
      return Object.values(validationErrors).flat().join('. ');
    }
  }
  
  // Use enhanced error classification for better user messages
  if (typeof window !== 'undefined' && window.import) {
    // Import retry handler dynamically to avoid circular dependencies
    import('./retryHandler').then(({ classifyNetworkError }) => {
      const classification = classifyNetworkError(error);
      return classification.userMessage;
    }).catch(() => {
      // Fallback to basic error message if classification fails
      return error.message || API_ERROR_MESSAGES.SERVER_ERROR;
    });
  }
  
  // Return the original error message if it's user-friendly
  return error.message || API_ERROR_MESSAGES.SERVER_ERROR;
}

/**
 * Enhanced API request function with automatic error handling, retry logic, and user notifications
 * @param {string} endpoint - API endpoint
 * @param {Object} options - Request options
 * @param {Object} config - Configuration for error handling and notifications
 * @returns {Promise} API response
 */
export async function apiRequestEnhanced(endpoint, options = {}, config = {}) {
  const {
    showLoading = true,
    loadingMessage = 'Processing...',
    successMessage = null,
    errorMessage = null,
    retryConfig = {},
    onSuccess = null,
    onError = null,
    onUnauthorized = null
  } = config;
  
  let loadingToast = null;
  
  try {
    // Show loading toast if requested
    if (showLoading) {
      // Import toast dynamically to avoid issues in non-browser environments
      const { toast } = await import('react-hot-toast');
      loadingToast = toast.loading(loadingMessage);
    }
    
    // Make the API request with enhanced retry logic
    const result = await apiRequest(endpoint, options, retryConfig);
    
    // Dismiss loading toast and show success
    if (loadingToast && typeof window !== 'undefined') {
      const { toast } = await import('react-hot-toast');
      toast.dismiss(loadingToast);
    }
    
    if (successMessage && typeof window !== 'undefined') {
      const { toast } = await import('react-hot-toast');
      toast.success(successMessage);
    }
    
    // Call success callback if provided
    if (onSuccess) {
      onSuccess(result);
    }
    
    return result;
    
  } catch (error) {
    // Dismiss loading toast
    if (loadingToast && typeof window !== 'undefined') {
      const { toast } = await import('react-hot-toast');
      toast.dismiss(loadingToast);
    }
    
    // Handle the error with enhanced error handling
    const userMessage = handleApiError(error, onUnauthorized);
    
    // Show error toast if in browser environment
    if (typeof window !== 'undefined') {
      const { toast } = await import('react-hot-toast');
      toast.error(errorMessage || userMessage, {
        duration: 5000,
        position: 'top-right',
      });
    }
    
    // Call error callback if provided
    if (onError) {
      onError(error, userMessage);
    }
    
    // Re-throw the error for further handling if needed
    throw error;
  }
}

/**
 * Enhanced GET request helper with automatic error handling
 * @param {string} endpoint - API endpoint
 * @param {Object} params - Query parameters
 * @param {Object} config - Configuration for error handling and notifications
 * @returns {Promise} API response
 */
export async function apiGetEnhanced(endpoint, params = {}, config = {}) {
  return apiRequestEnhanced(endpoint, { method: 'GET', params }, config);
}

/**
 * Enhanced POST request helper with automatic error handling
 * @param {string} endpoint - API endpoint
 * @param {Object} data - Request body data
 * @param {Object} config - Configuration for error handling and notifications
 * @returns {Promise} API response
 */
export async function apiPostEnhanced(endpoint, data = {}, config = {}) {
  return apiRequestEnhanced(endpoint, { method: 'POST', data }, config);
}

/**
 * Enhanced PUT request helper with automatic error handling
 * @param {string} endpoint - API endpoint
 * @param {Object} data - Request body data
 * @param {Object} config - Configuration for error handling and notifications
 * @returns {Promise} API response
 */
export async function apiPutEnhanced(endpoint, data = {}, config = {}) {
  return apiRequestEnhanced(endpoint, { method: 'PUT', data }, config);
}

/**
 * Enhanced PATCH request helper with automatic error handling
 * @param {string} endpoint - API endpoint
 * @param {Object} data - Request body data
 * @param {Object} config - Configuration for error handling and notifications
 * @returns {Promise} API response
 */
export async function apiPatchEnhanced(endpoint, data = {}, config = {}) {
  return apiRequestEnhanced(endpoint, { method: 'PATCH', data }, config);
}

/**
 * Enhanced DELETE request helper with automatic error handling
 * @param {string} endpoint - API endpoint
 * @param {Object} config - Configuration for error handling and notifications
 * @returns {Promise} API response
 */
export async function apiDeleteEnhanced(endpoint, config = {}) {
  return apiRequestEnhanced(endpoint, { method: 'DELETE' }, config);
}

/**
 * Get admin settings
 * @returns {Promise} Admin settings data
 */
export async function getAdminSettings() {
  try {
    const response = await apiGet(API_ENDPOINTS.ADMIN_SETTINGS);
    return response.data || response;
  } catch (error) {
    console.error('Error fetching admin settings:', error);
    throw error;
  }
}

/**
 * Update admin settings
 * @param {Object} settings - Admin settings to update
 * @returns {Promise} Updated admin settings
 */
export async function updateAdminSettings(settings) {
  try {
    const response = await apiPut(API_ENDPOINTS.ADMIN_SETTINGS, settings);
    return response.data || response;
  } catch (error) {
    console.error('Error updating admin settings:', error);
    throw error;
  }
}

export default api;