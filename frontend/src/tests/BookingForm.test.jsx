import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import BookingForm from '../components/BookingForm';
import { apiGet, apiPost } from '../utils/api';

jest.mock('../utils/api', () => ({
  apiGet: jest.fn(),
  apiPost: jest.fn(),
  apiPut: jest.fn()
}));
jest.mock('../utils/errorHandler', () => ({
  handleError: jest.fn(),
  handleSuccess: jest.fn()
}));

const knotless = {
  id: 'svc-knotless',
  name: 'Knotless Braids',
  category: 'Knotless Braids',
  price: 30000,
  duration: 180,
  max_duration: 420,
  options: [
    { id: 'opt-big', name: 'Short – Big', price: 30000, duration: 180, max_duration: 240 },
    { id: 'opt-small', name: 'Long – Small', price: 60000, duration: 360, max_duration: 420 }
  ]
};
const wash = { id: 'svc-wash', name: 'Regular Wash', category: 'Hair Care', price: 6000, duration: 45 };

const renderWalkInForm = () =>
  render(
    <BookingForm
      isWalkIn
      services={[knotless, wash]}
      workers={[{ worker_id: 'w1', name: 'Ama' }]}
    />
  );

const fillCustomer = () => {
  fireEvent.change(document.querySelector('#customer-name'), { target: { value: 'Adaeze Obi' } });
  fireEvent.change(document.querySelector('#customer-phone'), { target: { value: '08012345678' } });
};

const submit = () => fireEvent.click(screen.getByRole('button', { name: /Add Walk-in Customer/i }));

describe('BookingForm with service options', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    apiGet.mockResolvedValue(['09:00', '10:00']);
    apiPost.mockResolvedValue({ id: 'booking-1' });
  });

  test('a style with options reads "from ₦X" and asks which option, and will not save without one', async () => {
    renderWalkInForm();

    expect(screen.getByText('from ₦30,000')).toBeInTheDocument();
    expect(screen.getByText('2 options')).toBeInTheDocument();

    // Nothing to choose until the style is picked
    expect(screen.queryByLabelText('Option *')).toBeNull();
    fireEvent.click(screen.getByRole('heading', { name: 'Knotless Braids' }));
    expect(screen.getByLabelText('Option *')).toBeInTheDocument();

    fillCustomer();
    submit();

    expect(await screen.findByText(/"Knotless Braids" comes in options. Choose one for it./)).toBeInTheDocument();
    expect(apiPost).not.toHaveBeenCalledWith(expect.stringMatching(/^\/api\/bookings$/), expect.anything());
  });

  test('sends the chosen option with the booking, and asks the schedule for its time', async () => {
    renderWalkInForm();

    fireEvent.click(screen.getByRole('heading', { name: 'Knotless Braids' }));
    fireEvent.change(screen.getByLabelText('Option *'), { target: { value: 'opt-small' } });
    fillCustomer();
    submit();

    await waitFor(() => {
      expect(apiPost).toHaveBeenCalledWith(
        '/api/bookings',
        expect.objectContaining({
          service_ids: ['svc-knotless'],
          services: ['svc-knotless'],
          service_options: { 'svc-knotless': 'opt-small' }
        })
      );
    });

    // The schedule is asked for the time of the chosen option
    const asked = apiGet.mock.calls.map(([url]) => String(url)).find((url) => url.includes('service_options='));
    expect(asked).toBeDefined();
    expect(JSON.parse(decodeURIComponent(asked.split('service_options=')[1]))).toEqual({ 'svc-knotless': 'opt-small' });
  });

  test('a style without options needs no option', async () => {
    renderWalkInForm();

    fireEvent.click(screen.getByText('Regular Wash'));
    expect(screen.queryByLabelText('Option *')).toBeNull();
    expect(screen.queryByText(/comes in options/)).toBeNull();

    fillCustomer();
    submit();

    await waitFor(() => {
      expect(apiPost).toHaveBeenCalledWith(
        '/api/bookings',
        expect.objectContaining({ service_ids: ['svc-wash'], service_options: {} })
      );
    });
  });

  test('the option goes when its style is removed', () => {
    renderWalkInForm();

    fireEvent.click(screen.getByRole('heading', { name: 'Knotless Braids' }));
    fireEvent.change(screen.getByLabelText('Option *'), { target: { value: 'opt-big' } });
    fireEvent.click(screen.getByRole('heading', { name: 'Knotless Braids' }));

    expect(screen.queryByLabelText('Option *')).toBeNull();
  });
});
