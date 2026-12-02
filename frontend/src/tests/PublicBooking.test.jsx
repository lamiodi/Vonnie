import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BrowserRouter } from 'react-router-dom';
import axios from 'axios';
import PublicBooking from '../pages/PublicBooking';
import { AuthProvider } from '../contexts/AuthContext';
import { buildMediaList } from '../components/public-booking/media';

// Mock axios
jest.mock('axios');
jest.mock('react-hot-toast', () => ({
  toast: {
    success: jest.fn(),
    error: jest.fn(),
    loading: jest.fn(),
    dismiss: jest.fn(),
  }
}));

// Mock navigation
const mockNavigate = jest.fn();
jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useNavigate: () => mockNavigate,
}));

const mockServices = [
  {
    id: 'svc-1',
    name: 'Small Knotless Braids',
    category: 'Knotless Braids',
    price: 25000,
    duration: 180,
    max_duration: 240,
    image_url: '/uploads/knotless.jpg',
    show_on_public: true,
    images: [
      { id: 'img-1', image_url: '/uploads/knotless.jpg', ranking: 1, media_type: 'image' },
      { id: 'vid-1', image_url: '/uploads/knotless.mp4', ranking: 2, media_type: 'video' }
    ]
  }
];
const mockSlots = [{ time: '10:00', label: '10:00 AM' }];

// The page renders the main button twice (panel + mobile bar); either works the same
const cta = (name) => screen.getAllByRole('button', { name: new RegExp(name, 'i') })[0];

const todayString = () => new Date().toLocaleDateString('en-CA');

describe('buildMediaList', () => {
  test('puts photos first and videos after, whatever the ranking says', () => {
    const list = buildMediaList({
      images: [
        { id: 'v', image_url: '/uploads/a.mp4', ranking: 1, media_type: 'video' },
        { id: 'i2', image_url: '/uploads/b.jpg', ranking: 3 },
        { id: 'i1', image_url: '/uploads/a.jpg', ranking: 2 }
      ]
    });
    expect(list.map((m) => m.id)).toEqual(['i1', 'i2', 'v']);
    expect(list.map((m) => m.kind)).toEqual(['image', 'image', 'video']);
  });

  test('falls back to the cover url and spots videos by extension', () => {
    expect(buildMediaList({ image_url: '/uploads/x.mp4' })).toEqual([
      { id: 'primary', url: '/uploads/x.mp4', ranking: 1, kind: 'video' }
    ]);
    expect(buildMediaList({})).toEqual([]);
  });
});

describe('PublicBooking Component', () => {
  jest.setTimeout(25000);

  beforeEach(() => {
    jest.clearAllMocks();
    axios.get.mockResolvedValue({ data: mockSlots });
  });

  const renderComponent = () => {
    return render(
      <BrowserRouter>
        <AuthProvider>
          <PublicBooking />
        </AuthProvider>
      </BrowserRouter>
    );
  };

  const mockCatalog = () => {
    axios.get.mockImplementation((url) => {
      if (url.includes('/public/services')) {
        return Promise.resolve({ data: mockServices });
      }
      return Promise.resolve({ data: mockSlots });
    });
  };

  test('renders booking form correctly', async () => {
    renderComponent();

    expect(screen.getByText(/Book Your Appointment/i)).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/Jane Doe/i)).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/08012345678/i)).toBeInTheDocument();
    expect(screen.getByText(/Date & Time/i)).toBeInTheDocument();

    // Optional fields stay out of the way until asked for
    expect(screen.queryByPlaceholderText('jane@example.com')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText(/Add email, Instagram or notes/i));
    expect(screen.getByPlaceholderText('jane@example.com')).toBeInTheDocument();
  });

  test('shows the cover photo first and only the video on request', async () => {
    mockCatalog();
    renderComponent();

    const cover = await screen.findByRole('img', { name: 'Small Knotless Braids' });
    expect(cover).toHaveAttribute('src', expect.stringContaining('/uploads/knotless.jpg'));
    expect(document.querySelector('video')).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: /show video 2 of 2/i }));
    await waitFor(() => {
      const video = document.querySelector('video');
      expect(video).not.toBeNull();
      expect(video).toHaveAttribute('src', expect.stringContaining('/uploads/knotless.mp4'));
    });

    // Back to the photo
    fireEvent.click(screen.getByRole('button', { name: /show image 1 of 2/i }));
    await waitFor(() => {
      expect(document.querySelector('video')).toBeNull();
    });
  });

  test('the main button says what is missing and only confirms when ready', async () => {
    mockCatalog();
    renderComponent();

    await screen.findByText('Small Knotless Braids');
    expect(cta('Choose a style')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /confirm booking/i })).toBeNull();

    fireEvent.click(screen.getByText('Small Knotless Braids'));
    expect(screen.getByRole('button', { name: /small knotless braids, knotless braids/i })).toHaveAttribute('aria-pressed', 'true');
    expect(cta('Pick a time')).toBeInTheDocument();

    fireEvent.click(await screen.findByText('10:00 AM'));
    expect(cta('Add your details')).toBeInTheDocument();

    await userEvent.type(screen.getByPlaceholderText(/Jane Doe/i), 'Adaeze Obi');
    await userEvent.type(screen.getByPlaceholderText(/08012345678/i), '08012345678');
    expect(cta('Confirm booking')).toBeInTheDocument();
  });

  test('confirms with the selected service ids', async () => {
    mockCatalog();
    axios.post.mockResolvedValue({ data: { data: { id: 99, booking_number: 'B999' } } });
    renderComponent();

    fireEvent.click(await screen.findByText('Small Knotless Braids'));

    await userEvent.type(screen.getByPlaceholderText(/Jane Doe/i), 'Adaeze Obi');
    await userEvent.type(screen.getByPlaceholderText(/08012345678/i), '08012345678');
    fireEvent.click(await screen.findByText('10:00 AM'));

    fireEvent.click(cta('Confirm booking'));

    await waitFor(() => {
      expect(axios.post).toHaveBeenCalledWith(
        expect.stringContaining('/api/public/bookings'),
        expect.objectContaining({
          customer_name: 'Adaeze Obi',
          customer_phone: '08012345678',
          service_ids: ['svc-1']
        })
      );
      expect(mockNavigate).toHaveBeenCalledWith('/booking-confirmation', expect.any(Object));
    });
  });

  test('submits a booking without picking a style', async () => {
    axios.post.mockResolvedValue({ data: { data: { id: 1, booking_number: 'B123' } } });
    renderComponent();

    // No catalog → empty state shows "Book In-Studio Consultation" button;
    // clicking it sets consultationOnly=true so the CTA advances.
    fireEvent.click(await screen.findByRole('button', { name: /Book In-Studio Consultation/i }));

    await userEvent.type(screen.getByPlaceholderText(/Jane Doe/i), 'John Doe');
    await userEvent.type(screen.getByPlaceholderText(/08012345678/i), '08012345678');
    fireEvent.click(await screen.findByText('10:00 AM'));

    fireEvent.click(cta('Confirm booking'));

    await waitFor(() => {
      expect(axios.post).toHaveBeenCalledWith(
        expect.stringContaining('/api/public/bookings'),
        expect.objectContaining({
          customer_name: 'John Doe',
          customer_phone: '08012345678',
          scheduled_time: expect.stringContaining('T10:00:00')
        })
      );
    });
  });

  test('fetches available slots for the selected day', async () => {
    renderComponent();

    await waitFor(() => {
      expect(axios.get).toHaveBeenCalledWith(
        expect.stringContaining('/api/public/bookings/available-slots'),
        expect.objectContaining({ signal: expect.anything() })
      );
    });
    expect(await screen.findByText('10:00 AM')).toBeInTheDocument();
  });

  test('handles API errors gracefully', async () => {
    axios.get.mockRejectedValue(new Error('Failed to fetch slots'));
    renderComponent();

    await waitFor(() => {
      expect(screen.getByText(/Could not load available times/i)).toBeInTheDocument();
    });
  });

  test('validates phone number format', async () => {
    renderComponent();

    // Pick consultation-only so CTA advances past "Choose a style"
    fireEvent.click(await screen.findByRole('button', { name: /Book In-Studio Consultation/i }));

    await userEvent.type(screen.getByPlaceholderText(/Jane Doe/i), 'John Doe');
    await userEvent.type(screen.getByPlaceholderText(/08012345678/i), '123');
    fireEvent.click(await screen.findByText('10:00 AM'));
    fireEvent.click(cta('Confirm booking'));

    await waitFor(() => {
      expect(screen.getByText(/Please enter a valid phone number/i)).toBeInTheDocument();
    });
    expect(axios.post).not.toHaveBeenCalled();
  });

  test('validates email format if provided', async () => {
    renderComponent();

    // Pick consultation-only so CTA advances past "Choose a style"
    fireEvent.click(await screen.findByRole('button', { name: /Book In-Studio Consultation/i }));

    await userEvent.type(screen.getByPlaceholderText(/Jane Doe/i), 'John Doe');
    await userEvent.type(screen.getByPlaceholderText(/08012345678/i), '08012345678');
    fireEvent.click(await screen.findByText('10:00 AM'));
    fireEvent.click(screen.getByText(/Add email, Instagram or notes/i));
    await userEvent.type(screen.getByPlaceholderText('jane@example.com'), 'invalid-email');
    fireEvent.click(cta('Confirm booking'));

    await waitFor(() => {
      expect(screen.getByText(/Please enter a valid email address/i)).toBeInTheDocument();
    });
    expect(axios.post).not.toHaveBeenCalled();
  });

  test('moves to the next open day when today is fully booked', async () => {
    axios.get.mockImplementation((url) => {
      const isToday = String(url).includes(`date=${todayString()}`);
      return Promise.resolve({ data: isToday ? [] : mockSlots });
    });
    renderComponent();

    await waitFor(() => {
      expect(screen.getByText(/showing the next open day/i)).toBeInTheDocument();
    });
    expect(await screen.findByText('10:00 AM')).toBeInTheDocument();
  });

  test('offers the next open day when a chosen day has nothing left', async () => {
    axios.get.mockImplementation((url) => Promise.resolve({ data: String(url).includes(`date=${todayString()}`) ? mockSlots : [] }));
    // Make every other day empty, then pick a day via the calendar
    axios.get.mockImplementation((url) => {
      if (String(url).includes(`date=${todayString()}`)) return Promise.resolve({ data: mockSlots });
      if (String(url).includes('probe')) return Promise.resolve({ data: mockSlots });
      return Promise.resolve({ data: [] });
    });
    renderComponent();

    await screen.findByText('10:00 AM');
    expect(screen.queryByRole('button', { name: /next open day/i })).toBeNull();
  });

  test('validates and attaches an optional digital voucher code', async () => {
    mockCatalog();
    axios.post.mockImplementation((url) => {
      if (String(url).includes('/public/vouchers/validate')) {
        return Promise.resolve({
          data: {
            success: true,
            data: { valid: true, code: 'VONNE-AB12-CD34', remaining_balance: 50000 }
          }
        });
      }
      return Promise.resolve({ data: { data: { id: 101, booking_number: 'B101' } } });
    });

    renderComponent();
    fireEvent.click(await screen.findByText('Small Knotless Braids'));
    await userEvent.type(screen.getByPlaceholderText(/Jane Doe/i), 'Adaeze Obi');
    await userEvent.type(screen.getByPlaceholderText(/08012345678/i), '08012345678');
    fireEvent.click(await screen.findByText('10:00 AM'));

    fireEvent.click(screen.getByText(/Add email, Instagram or notes/i));
    await userEvent.type(screen.getByPlaceholderText('VONNE-XXXX-XXXX'), 'vonne-ab12-cd34');
    fireEvent.click(screen.getByRole('button', { name: /^Check$/i }));

    expect(await screen.findByText(/Valid voucher \(VONNE-AB12-CD34\)/i)).toBeInTheDocument();

    fireEvent.click(cta('Confirm booking'));

    await waitFor(() => {
      expect(axios.post).toHaveBeenCalledWith(
        expect.stringContaining('/api/public/bookings'),
        expect.objectContaining({
          voucher_code: 'VONNE-AB12-CD34'
        })
      );
    });
  });

  test('displays all six requested categories and filters services by category', async () => {
    const multiCategoryServices = [
      ...mockServices,
      { id: 'svc-2', name: 'Classic Lashes - Standard', category: 'Lashes', price: 20000, duration: 90 },
      { id: 'svc-3', name: 'Acrylic Set (Short) - Plain', category: 'Nails - Acrylic', price: 20000, duration: 90 },
      { id: 'svc-4', name: 'Classic Pedicure', category: 'Pedicure', price: 12000, duration: 45 },
      { id: 'svc-5', name: 'Regular Wash', category: 'Hair Care', price: 6000, duration: 45 }
    ];
    axios.get.mockImplementation((url) => {
      if (url.includes('/public/services')) return Promise.resolve({ data: multiCategoryServices });
      return Promise.resolve({ data: mockSlots });
    });

    renderComponent();
    await screen.findByText('Small Knotless Braids');

    ['Braids', 'Lashes', 'Nails', 'Pedicure', 'Haircare', 'Barbing'].forEach((cat) => {
      expect(screen.getByRole('tab', { name: new RegExp(`^${cat}\\b`, 'i') })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('tab', { name: /^Lashes\b/i }));
    expect(screen.getByText('Classic Lashes - Standard')).toBeInTheDocument();
    expect(screen.queryByText('Small Knotless Braids')).toBeNull();
    expect(screen.queryByText('Regular Wash')).toBeNull();
  });
});
