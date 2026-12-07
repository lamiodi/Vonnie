import { useState, useEffect, useCallback } from 'react';
import { apiGet, apiPost, apiPatch, API_ENDPOINTS } from '../utils/api';
import { useAuth } from '../contexts/AuthContext';
import { activeOptions, hasOptions } from '../utils/serviceOptions';
import toast from 'react-hot-toast';
import {
  Gift,
  Plus,
  Search,
  Mail,
  Copy,
  History,
  PauseCircle,
  PlayCircle,
  Ban,
  X,
  CheckCircle2
} from 'lucide-react';

const STATUS_BADGE = {
  active: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  redeemed: 'bg-gray-100 text-gray-700 border-gray-200',
  frozen: 'bg-amber-50 text-amber-700 border-amber-200',
  voided: 'bg-rose-50 text-rose-700 border-rose-200'
};

const formatNaira = (val) =>
  `₦${Number(val || 0).toLocaleString('en-NG', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

const formatDate = (iso) => {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('en-NG', {
    day: 'numeric',
    month: 'short',
    year: 'numeric'
  });
};

const EMPTY_FORM = {
  voucher_type: 'value',
  initial_balance: '',
  service_id: '',
  // The option a voucher for a style with options is for
  option_id: '',
  purchase_amount: '',
  payment_method: 'cash',
  payment_reference: '',
  recipient_name: '',
  recipient_email: '',
  recipient_phone: '',
  sender_name: '',
  personal_message: '',
  expires_at: '',
  send_email: true
};

const VoucherManagement = () => {
  const { hasRole } = useAuth();
  const isAdminOrManager = hasRole('admin') || hasRole('manager');

  const [vouchers, setVouchers] = useState([]);
  const [summary, setSummary] = useState({
    total_count: 0,
    active_count: 0,
    outstanding_balance: 0,
    total_redeemed: 0
  });
  const [services, setServices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [formData, setFormData] = useState(EMPTY_FORM);
  const [submitting, setSubmitting] = useState(false);

  const [historyModal, setHistoryModal] = useState(null);
  const [historyLoading, setHistoryLoading] = useState(false);

  const fetchVouchers = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (statusFilter && statusFilter !== 'all') params.set('status', statusFilter);
      if (search.trim()) params.set('search', search.trim());
      const queryStr = params.toString();
      const res = await apiGet(`${API_ENDPOINTS.VOUCHERS}${queryStr ? `?${queryStr}` : ''}`);
      const payload = res?.data || res || {};
      setVouchers(Array.isArray(payload.vouchers) ? payload.vouchers : []);
      if (payload.summary) {
        setSummary(payload.summary);
      }
    } catch (error) {
      console.error('Error fetching vouchers:', error);
      toast.error(error?.error?.message || 'Could not load vouchers');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, search]);

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchVouchers();
    }, 150);
    return () => clearTimeout(timer);
  }, [fetchVouchers]);

  useEffect(() => {
    if (!isAdminOrManager) return;
    apiGet(API_ENDPOINTS.SERVICES)
      .then((res) => {
        const list = Array.isArray(res) ? res : res?.data || [];
        setServices(list.filter((s) => s.is_active !== false));
      })
      .catch(() => {});
  }, [isAdminOrManager]);

  const handleServiceSelect = (serviceId) => {
    const selected = services.find((s) => String(s.id) === String(serviceId));
    setFormData((prev) => ({
      ...prev,
      service_id: serviceId,
      option_id: '',
      initial_balance: selected ? String(selected.price) : prev.initial_balance,
      purchase_amount:
        prev.voucher_type === 'comp'
          ? '0'
          : selected
          ? String(selected.price)
          : prev.purchase_amount
    }));
  };

  // A voucher for a style with options is for one of its options, at that option's price
  const handleOptionSelect = (optionId) => {
    const selected = services.find((s) => String(s.id) === String(formData.service_id));
    const option = activeOptions(selected).find((o) => String(o.id) === String(optionId));
    setFormData((prev) => ({
      ...prev,
      option_id: optionId,
      initial_balance: option ? String(option.price) : prev.initial_balance,
      purchase_amount:
        prev.voucher_type === 'comp' ? '0' : option ? String(option.price) : prev.purchase_amount
    }));
  };

  const handleCreateSubmit = async (e) => {
    e.preventDefault();
    const balanceNum = Number(formData.initial_balance);
    if (!Number.isFinite(balanceNum) || balanceNum <= 0) {
      toast.error('Please enter a valid voucher value greater than 0');
      return;
    }
    if (formData.voucher_type === 'service' && !formData.service_id) {
      toast.error('Please select a service for this service voucher');
      return;
    }
    const voucherService = services.find((s) => String(s.id) === String(formData.service_id));
    if (formData.voucher_type === 'service' && hasOptions(voucherService) && !formData.option_id) {
      toast.error(`"${voucherService.name}" comes in options. Please choose one.`);
      return;
    }
    if (formData.send_email && !formData.recipient_email.trim()) {
      toast.error('Recipient email is required to send a digital voucher');
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        voucher_type: formData.voucher_type,
        initial_balance: balanceNum,
        service_id: formData.voucher_type === 'service' ? formData.service_id : null,
        option_id: formData.voucher_type === 'service' ? formData.option_id || null : null,
        purchase_amount:
          formData.voucher_type === 'comp'
            ? 0
            : formData.purchase_amount !== ''
            ? Number(formData.purchase_amount)
            : balanceNum,
        payment_method: formData.voucher_type === 'comp' ? 'comp' : formData.payment_method,
        payment_reference: formData.payment_reference.trim() || null,
        recipient_name: formData.recipient_name.trim() || null,
        recipient_email: formData.recipient_email.trim() || null,
        recipient_phone: formData.recipient_phone.trim() || null,
        sender_name: formData.sender_name.trim() || null,
        personal_message: formData.personal_message.trim() || null,
        expires_at: formData.expires_at ? new Date(`${formData.expires_at}T23:59:59`).toISOString() : null,
        send_email: formData.send_email
      };

      const res = await apiPost(API_ENDPOINTS.VOUCHERS, payload);
      const data = res?.data || res;
      if (data?.email_sent) {
        toast.success(`Voucher ${data.voucher?.code} created and emailed!`);
      } else {
        toast.success(`Voucher ${data?.voucher?.code || ''} created`);
      }
      setShowCreateModal(false);
      setFormData(EMPTY_FORM);
      fetchVouchers();
    } catch (error) {
      toast.error(error?.error?.message || error?.message || 'Failed to issue voucher');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopyCode = async (code) => {
    try {
      await navigator.clipboard.writeText(code);
      toast.success(`Copied ${code}`);
    } catch {
      toast.error('Could not copy to clipboard');
    }
  };

  const handleResendEmail = async (voucher) => {
    try {
      await apiPost(API_ENDPOINTS.VOUCHER_RESEND_EMAIL(voucher.id), {});
      toast.success(`Digital voucher resent to ${voucher.recipient_email}`);
      fetchVouchers();
    } catch (error) {
      toast.error(error?.error?.message || error?.message || 'Failed to resend voucher email');
    }
  };

  const handleStatusChange = async (voucher, nextStatus) => {
    if (nextStatus === 'voided' && !window.confirm(`Void voucher ${voucher.code}? This cannot be undone.`)) {
      return;
    }
    try {
      await apiPatch(API_ENDPOINTS.VOUCHER_STATUS(voucher.id), { status: nextStatus });
      toast.success(`Voucher ${voucher.code} marked as ${nextStatus}`);
      fetchVouchers();
    } catch (error) {
      toast.error(error?.error?.message || error?.message || 'Failed to update status');
    }
  };

  const openHistory = async (voucher) => {
    setHistoryModal({ voucher, transactions: [] });
    setHistoryLoading(true);
    try {
      const res = await apiGet(API_ENDPOINTS.VOUCHER_DETAIL(voucher.id));
      const data = res?.data || res;
      setHistoryModal({
        voucher: data.voucher || voucher,
        transactions: data.transactions || []
      });
    } catch (error) {
      toast.error('Could not load voucher history');
    } finally {
      setHistoryLoading(false);
    }
  };

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#1f1f1f] flex items-center gap-2">
            <Gift className="w-6 h-6 text-[#1f1f1f]" />
            Digital Vouchers
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            Issue prepaid salon value or service vouchers sent straight to clients&apos; emails and redeemed at POS.
          </p>
        </div>
        {isAdminOrManager && (
          <button
            type="button"
            onClick={() => setShowCreateModal(true)}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#1f1f1f] text-white text-sm font-semibold hover:bg-black transition-colors"
          >
            <Plus className="w-4 h-4" />
            Issue Digital Voucher
          </button>
        )}
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <p className="text-xs font-medium text-gray-500 uppercase tracking-wider">Active Vouchers</p>
          <p className="text-2xl font-bold text-[#1f1f1f] mt-1">{summary.active_count}</p>
        </div>
        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <p className="text-xs font-medium text-gray-500 uppercase tracking-wider">Outstanding Balance</p>
          <p className="text-2xl font-bold text-[#1f1f1f] mt-1">{formatNaira(summary.outstanding_balance)}</p>
        </div>
        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <p className="text-xs font-medium text-gray-500 uppercase tracking-wider">Total Redeemed</p>
          <p className="text-2xl font-bold text-emerald-700 mt-1">{formatNaira(summary.total_redeemed)}</p>
        </div>
        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <p className="text-xs font-medium text-gray-500 uppercase tracking-wider">Total Issued</p>
          <p className="text-2xl font-bold text-[#1f1f1f] mt-1">{summary.total_count}</p>
        </div>
      </div>

      {/* Search & Status Filters */}
      <div className="bg-white rounded-xl border border-gray-200 p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by code, recipient name, email or phone..."
            className="w-full pl-9 pr-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#1f1f1f]"
          />
        </div>
        <div className="flex flex-wrap gap-1.5">
          {['all', 'active', 'redeemed', 'frozen', 'voided'].map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold capitalize transition-colors ${
                statusFilter === st
                  ? 'bg-[#1f1f1f] text-white'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
            >
              {st}
            </button>
          ))}
        </div>
      </div>

      {/* Vouchers Table */}
      <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-gray-500">Loading vouchers...</div>
        ) : vouchers.length === 0 ? (
          <div className="p-10 text-center">
            <Gift className="w-10 h-10 text-gray-300 mx-auto mb-2" />
            <p className="text-sm font-medium text-gray-700">No vouchers found</p>
            <p className="text-xs text-gray-500 mt-1">
              Issue a digital voucher card to send prepaid salon credit by email.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-gray-200 text-sm">
              <thead className="bg-gray-50 text-xs uppercase text-gray-500 font-semibold">
                <tr>
                  <th className="px-4 py-3 text-left">Code &amp; Type</th>
                  <th className="px-4 py-3 text-left">Recipient</th>
                  <th className="px-4 py-3 text-right">Remaining / Initial</th>
                  <th className="px-4 py-3 text-left">Status</th>
                  <th className="px-4 py-3 text-left">Email &amp; Expiry</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {vouchers.map((v) => (
                  <tr key={v.id} className="hover:bg-gray-50/70">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-semibold text-[#1f1f1f]">{v.code}</span>
                        <button
                          type="button"
                          onClick={() => handleCopyCode(v.code)}
                          className="text-gray-400 hover:text-[#1f1f1f]"
                          title="Copy voucher code"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <p className="text-xs text-gray-500 capitalize mt-0.5">
                        {v.voucher_type === 'service' && v.service_name
                          ? `Service: ${v.service_name}`
                          : v.voucher_type === 'comp'
                          ? 'VIP / Comp Credit'
                          : 'Value Voucher'}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-medium text-gray-900">{v.recipient_name || '—'}</p>
                      <p className="text-xs text-gray-500">{v.recipient_email || v.recipient_phone || 'No contact'}</p>
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      <p className="font-semibold text-[#1f1f1f]">{formatNaira(v.remaining_balance)}</p>
                      <p className="text-xs text-gray-400">of {formatNaira(v.initial_balance)}</p>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border capitalize ${
                          STATUS_BADGE[v.status] || 'bg-gray-100 text-gray-700 border-gray-200'
                        }`}
                      >
                        {v.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs text-gray-600">
                      <div className="flex items-center gap-1">
                        {v.email_sent_at ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Sent {formatDate(v.email_sent_at)}
                          </span>
                        ) : (
                          <span className="text-gray-400">Not emailed</span>
                        )}
                      </div>
                      <p className="text-gray-400 mt-0.5">
                        {v.expires_at ? `Exp: ${formatDate(v.expires_at)}` : 'No expiry'}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openHistory(v)}
                          className="p-1.5 rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-100"
                          title="View redemption history"
                        >
                          <History className="w-4 h-4" />
                        </button>
                        {isAdminOrManager && v.recipient_email && v.status === 'active' && (
                          <button
                            type="button"
                            onClick={() => handleResendEmail(v)}
                            className="p-1.5 rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-100"
                            title="Resend voucher email"
                          >
                            <Mail className="w-4 h-4" />
                          </button>
                        )}
                        {isAdminOrManager && v.status === 'active' && (
                          <button
                            type="button"
                            onClick={() => handleStatusChange(v, 'frozen')}
                            className="p-1.5 rounded-lg border border-amber-200 text-amber-700 hover:bg-amber-50"
                            title="Freeze voucher"
                          >
                            <PauseCircle className="w-4 h-4" />
                          </button>
                        )}
                        {isAdminOrManager && v.status === 'frozen' && (
                          <button
                            type="button"
                            onClick={() => handleStatusChange(v, 'active')}
                            className="p-1.5 rounded-lg border border-emerald-200 text-emerald-700 hover:bg-emerald-50"
                            title="Unfreeze voucher"
                          >
                            <PlayCircle className="w-4 h-4" />
                          </button>
                        )}
                        {isAdminOrManager && (v.status === 'active' || v.status === 'frozen') && (
                          <button
                            type="button"
                            onClick={() => handleStatusChange(v, 'voided')}
                            className="p-1.5 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50"
                            title="Void voucher"
                          >
                            <Ban className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Issue Voucher Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full max-h-[90vh] overflow-y-auto shadow-xl">
            <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200">
              <h2 className="text-lg font-bold text-[#1f1f1f]">Issue Digital Voucher</h2>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="text-gray-400 hover:text-gray-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCreateSubmit} className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">Voucher Type</label>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { id: 'value', label: 'Value Card' },
                    { id: 'service', label: 'Service Gift' },
                    { id: 'comp', label: 'VIP / Comp' }
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() =>
                        setFormData((prev) => ({
                          ...prev,
                          voucher_type: opt.id,
                          purchase_amount: opt.id === 'comp' ? '0' : prev.initial_balance
                        }))
                      }
                      className={`py-2 px-3 rounded-lg border text-xs font-semibold transition-colors ${
                        formData.voucher_type === opt.id
                          ? 'bg-[#1f1f1f] text-white border-[#1f1f1f]'
                          : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {formData.voucher_type === 'service' && (
                <div>
                  <label htmlFor="voucher-service" className="block text-xs font-semibold text-gray-700 mb-1">Prepaid Service</label>
                  <select
                    id="voucher-service"
                    value={formData.service_id}
                    onChange={(e) => handleServiceSelect(e.target.value)}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
                    required
                  >
                    <option value="">Select a service...</option>
                    {services.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({hasOptions(s) ? 'from ' : ''}{formatNaira(s.price)})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* A style with options: the voucher is for one of them */}
              {formData.voucher_type === 'service' &&
                hasOptions(services.find((s) => String(s.id) === String(formData.service_id))) && (
                <div>
                  <label htmlFor="voucher-option" className="block text-xs font-semibold text-gray-700 mb-1">Option</label>
                  <select
                    id="voucher-option"
                    value={formData.option_id}
                    onChange={(e) => handleOptionSelect(e.target.value)}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
                    required
                  >
                    <option value="">Select an option...</option>
                    {activeOptions(services.find((s) => String(s.id) === String(formData.service_id))).map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name} ({formatNaira(o.price)})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">Voucher Value (₦) *</label>
                  <input
                    type="number"
                    min="1"
                    step="0.01"
                    value={formData.initial_balance}
                    onChange={(e) =>
                      setFormData((prev) => ({
                        ...prev,
                        initial_balance: e.target.value,
                        purchase_amount: prev.voucher_type === 'comp' ? '0' : e.target.value
                      }))
                    }
                    placeholder="50000"
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">Payment Method</label>
                  <select
                    value={formData.voucher_type === 'comp' ? 'comp' : formData.payment_method}
                    onChange={(e) => setFormData((prev) => ({ ...prev, payment_method: e.target.value }))}
                    disabled={formData.voucher_type === 'comp'}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm disabled:bg-gray-100"
                  >
                    <option value="cash">Cash</option>
                    <option value="transfer">Bank Transfer</option>
                    <option value="physical_pos">Physical POS</option>
                    <option value="paystack">Paystack</option>
                    {formData.voucher_type === 'comp' && <option value="comp">Complimentary (₦0)</option>}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">Recipient Name</label>
                  <input
                    type="text"
                    value={formData.recipient_name}
                    onChange={(e) => setFormData((prev) => ({ ...prev, recipient_name: e.target.value }))}
                    placeholder="Adaeze Obi"
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">Recipient Phone</label>
                  <input
                    type="text"
                    value={formData.recipient_phone}
                    onChange={(e) => setFormData((prev) => ({ ...prev, recipient_phone: e.target.value }))}
                    placeholder="08012345678"
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  Recipient Email {formData.send_email ? '*' : '(Optional)'}
                </label>
                <input
                  type="email"
                  value={formData.recipient_email}
                  onChange={(e) => setFormData((prev) => ({ ...prev, recipient_email: e.target.value }))}
                  placeholder="recipient@example.com"
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
                  required={formData.send_email}
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">From / Sender Name</label>
                  <input
                    type="text"
                    value={formData.sender_name}
                    onChange={(e) => setFormData((prev) => ({ ...prev, sender_name: e.target.value }))}
                    placeholder="Optional"
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">Expiry Date (Optional)</label>
                  <input
                    type="date"
                    value={formData.expires_at}
                    onChange={(e) => setFormData((prev) => ({ ...prev, expires_at: e.target.value }))}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">Personal Gift Note</label>
                <textarea
                  rows={2}
                  value={formData.personal_message}
                  onChange={(e) => setFormData((prev) => ({ ...prev, personal_message: e.target.value }))}
                  placeholder="Happy birthday! Treat yourself at Vonne X2X."
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
                />
              </div>

              <label className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={formData.send_email}
                  onChange={(e) => setFormData((prev) => ({ ...prev, send_email: e.target.checked }))}
                  className="rounded border-gray-300"
                />
                Send digital voucher email immediately
              </label>

              <div className="flex justify-end gap-2 pt-2 border-t border-gray-200">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-4 py-2 rounded-lg border border-gray-300 text-sm font-medium text-gray-700 hover:bg-gray-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded-lg bg-[#1f1f1f] text-white text-sm font-semibold hover:bg-black disabled:opacity-50"
                >
                  {submitting ? 'Issuing...' : 'Issue Voucher'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* History Modal */}
      {historyModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full max-h-[85vh] overflow-y-auto shadow-xl">
            <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200">
              <div>
                <h2 className="text-lg font-bold text-[#1f1f1f] font-mono">{historyModal.voucher.code}</h2>
                <p className="text-xs text-gray-500">
                  Balance: {formatNaira(historyModal.voucher.remaining_balance)} of{' '}
                  {formatNaira(historyModal.voucher.initial_balance)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHistoryModal(null)}
                className="text-gray-400 hover:text-gray-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6">
              {historyLoading ? (
                <p className="text-sm text-gray-500 text-center py-6">Loading ledger...</p>
              ) : historyModal.transactions.length === 0 ? (
                <p className="text-sm text-gray-500 text-center py-6">No ledger entries yet.</p>
              ) : (
                <ul className="space-y-3">
                  {historyModal.transactions.map((tx) => (
                    <li key={tx.id} className="border border-gray-200 rounded-xl p-3 text-sm">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold capitalize text-[#1f1f1f]">{tx.action}</span>
                        <span className="font-mono font-semibold text-gray-900">
                          {tx.action === 'redeemed' ? `-${formatNaira(tx.amount)}` : formatNaira(tx.amount)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-xs text-gray-500 mt-1">
                        <span>Balance after: {formatNaira(tx.balance_after)}</span>
                        <span>{formatDate(tx.created_at)}</span>
                      </div>
                      {(tx.note || tx.transaction_number || tx.performed_by_name) && (
                        <p className="text-xs text-gray-500 mt-1">
                          {[tx.note, tx.transaction_number, tx.performed_by_name].filter(Boolean).join(' · ')}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default VoucherManagement;
