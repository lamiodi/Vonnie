import { useState, useEffect, useCallback, useMemo } from 'react';
import { apiGet, apiPost, apiPatch, API_ENDPOINTS } from '../utils/api';
import { useAuth } from '../contexts/AuthContext';
import { activeOptions, hasOptions } from '../utils/serviceOptions';
import { LAGOS_TIMEZONE } from '../utils/lagosTime';
import PhysicalVoucherCard from './PhysicalVoucherCard';
import {
  PHYSICAL_DENOMINATIONS,
  getVoucherTier,
  formatVoucherNaira
} from '../utils/physicalVoucherMeta';
import { printHorizontalVouchers } from '../utils/voucherPrint';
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
  CheckCircle2,
  Printer,
  LayoutGrid,
  List,
  Layers,
  CreditCard,
  CheckSquare,
  Square
} from 'lucide-react';

const STATUS_BADGE = {
  active: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  expired: 'bg-orange-50 text-orange-700 border-orange-200',
  redeemed: 'bg-gray-100 text-gray-700 border-gray-200',
  frozen: 'bg-amber-50 text-amber-700 border-amber-200',
  voided: 'bg-rose-50 text-rose-700 border-rose-200'
};

const getDisplayStatus = (voucher) => {
  if (voucher?.status === 'active' && voucher?.expires_at && new Date(voucher.expires_at) <= new Date()) {
    return 'expired';
  }
  return voucher?.status || 'active';
};

const formatNaira = (val) =>
  `₦${Number(val || 0).toLocaleString('en-NG', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

const formatDate = (iso) => {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('en-NG', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: LAGOS_TIMEZONE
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

const EMPTY_PHYSICAL_BATCH = {
  initial_balance: '500000',
  quantity: '5',
  expires_at: ''
};

const VoucherManagement = () => {
  const { hasRole } = useAuth();
  const isAdminOrManager = hasRole('admin') || hasRole('manager');

  const [vouchers, setVouchers] = useState([]);
  const [summary, setSummary] = useState({
    total_count: 0,
    active_count: 0,
    outstanding_balance: 0,
    total_redeemed: 0,
    physical_count: 0,
    physical_active_count: 0,
    physical_outstanding_balance: 0,
    digital_count: 0,
    digital_active_count: 0
  });
  const [physicalBreakdown, setPhysicalBreakdown] = useState([]);
  const [services, setServices] = useState([]);
  const [loading, setLoading] = useState(true);

  const [formatTab, setFormatTab] = useState('physical');
  const [denominationFilter, setDenominationFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [viewMode, setViewMode] = useState('cards');
  const [cardTheme, setCardTheme] = useState('dark');

  const [selectedIds, setSelectedIds] = useState([]);

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [formData, setFormData] = useState(EMPTY_FORM);
  const [submitting, setSubmitting] = useState(false);

  const [showPhysicalBatchModal, setShowPhysicalBatchModal] = useState(false);
  const [batchForm, setBatchForm] = useState(EMPTY_PHYSICAL_BATCH);
  const [batchSubmitting, setBatchSubmitting] = useState(false);

  const [printModal, setPrintModal] = useState(null);
  const [printTheme, setPrintTheme] = useState('dark');
  const [showCutGuides, setShowCutGuides] = useState(true);

  const [historyModal, setHistoryModal] = useState(null);
  const [historyLoading, setHistoryLoading] = useState(false);

  const tierCounts = useMemo(() => {
    const map = {};
    for (const item of physicalBreakdown) {
      map[Number(item.amount)] = item.total_count;
    }
    return map;
  }, [physicalBreakdown]);

  const fetchVouchers = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (formatTab && formatTab !== 'all') params.set('format', formatTab);
      if (formatTab !== 'digital' && denominationFilter && denominationFilter !== 'all') {
        params.set('denomination', String(denominationFilter));
      }
      if (statusFilter && statusFilter !== 'all') params.set('status', statusFilter);
      if (search.trim()) params.set('search', search.trim());
      const queryStr = params.toString();
      const res = await apiGet(`${API_ENDPOINTS.VOUCHERS}${queryStr ? `?${queryStr}` : ''}`);
      const payload = res?.data || res || {};
      const nextList = Array.isArray(payload.vouchers) ? payload.vouchers : [];
      setVouchers(nextList);
      setSelectedIds((prev) => prev.filter((id) => nextList.some((v) => v.id === id)));
      if (payload.summary) {
        setSummary((prev) => ({ ...prev, ...payload.summary }));
      }
      if (Array.isArray(payload.physical_breakdown)) {
        setPhysicalBreakdown(payload.physical_breakdown);
      }
    } catch (error) {
      console.error('Error fetching vouchers:', error);
      toast.error(error?.error?.message || 'Could not load vouchers');
    } finally {
      setLoading(false);
    }
  }, [formatTab, denominationFilter, statusFilter, search]);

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

  const handleTabChange = (nextTab) => {
    setFormatTab(nextTab);
    setSelectedIds([]);
    if (nextTab === 'digital') {
      setDenominationFilter('all');
      setViewMode('table');
    } else if (nextTab === 'physical') {
      setViewMode('cards');
    }
  };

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
        expires_at: formData.expires_at ? new Date(`${formData.expires_at}T23:59:59+01:00`).toISOString() : null,
        send_email: formData.send_email
      };

      const res = await apiPost(API_ENDPOINTS.VOUCHERS, payload);
      const data = res?.data || res;
      if (data?.email_sent) {
        toast.success(`Voucher ${data.voucher?.code} created and emailed!`);
      } else if (formData.send_email && data?.email_sent === false) {
        toast.error(`Voucher ${data?.voucher?.code || ''} created, but email failed to send`);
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

  const handlePhysicalBatchSubmit = async (e) => {
    e.preventDefault();
    const amount = Number(batchForm.initial_balance);
    const quantity = parseInt(batchForm.quantity, 10);
    if (!Number.isFinite(amount) || amount <= 0) {
      toast.error('Please enter a valid voucher denomination greater than 0');
      return;
    }
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) {
      toast.error('Quantity must be between 1 and 100');
      return;
    }

    setBatchSubmitting(true);
    try {
      const res = await apiPost(API_ENDPOINTS.VOUCHERS_PHYSICAL_BATCH, {
        initial_balance: amount,
        quantity,
        expires_at: batchForm.expires_at ? new Date(`${batchForm.expires_at}T23:59:59+01:00`).toISOString() : null
      });
      const data = res?.data || res;
      const createdList = Array.isArray(data?.vouchers) ? data.vouchers : [];
      toast.success(
        `Created ${createdList.length || quantity} physical ${formatVoucherNaira(amount)} voucher${
          quantity === 1 ? '' : 's'
        }`
      );
      setShowPhysicalBatchModal(false);
      setBatchForm(EMPTY_PHYSICAL_BATCH);
      setFormatTab('physical');
      setDenominationFilter('all');
      try {
        const refreshed = await apiGet(`${API_ENDPOINTS.VOUCHERS}?format=physical`);
        const payload = refreshed?.data || refreshed || {};
        if (Array.isArray(payload.vouchers)) setVouchers(payload.vouchers);
        if (payload.summary) setSummary((prev) => ({ ...prev, ...payload.summary }));
        if (Array.isArray(payload.physical_breakdown)) {
          setPhysicalBreakdown(payload.physical_breakdown);
        }
      } catch {
        // Ignore refresh error here; useEffect/fetchVouchers will still sync
      }
      if (createdList.length > 0) {
        setPrintTheme(cardTheme);
        setPrintModal({
          title: `New ${formatVoucherNaira(amount)} Physical Batch (${createdList.length})`,
          vouchers: createdList
        });
      }
    } catch (error) {
      toast.error(error?.error?.message || error?.message || 'Failed to create physical voucher batch');
    } finally {
      setBatchSubmitting(false);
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

  const toggleSelection = (id) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  };

  const toggleSelectAll = () => {
    if (selectedIds.length === vouchers.length && vouchers.length > 0) {
      setSelectedIds([]);
    } else {
      setSelectedIds(vouchers.map((v) => v.id));
    }
  };

  const openPrintPreview = (targetVouchers, title) => {
    const list = Array.isArray(targetVouchers) ? targetVouchers : [targetVouchers].filter(Boolean);
    if (list.length === 0) {
      toast.error('No vouchers available to print');
      return;
    }
    setPrintTheme(cardTheme);
    setPrintModal({
      title: title || (list.length === 1 ? `Voucher ${list[0].serial_number || list[0].code}` : `Print ${list.length} Vouchers`),
      vouchers: list
    });
  };

  const handlePrintTier = async (amount) => {
    try {
      const params = new URLSearchParams({ format: 'physical', denomination: String(amount), status: 'active' });
      const res = await apiGet(`${API_ENDPOINTS.VOUCHERS}?${params.toString()}`);
      const payload = res?.data || res || {};
      const list = Array.isArray(payload.vouchers) ? payload.vouchers : [];
      if (list.length === 0) {
        toast.error(`No ${formatVoucherNaira(amount)} physical vouchers found`);
        return;
      }
      openPrintPreview(list, `${formatVoucherNaira(amount)} Physical Vouchers (${list.length})`);
    } catch (error) {
      toast.error('Could not load vouchers for printing');
    }
  };

  const handleExecutePrint = () => {
    if (!printModal?.vouchers?.length) return;
    const started = printHorizontalVouchers(printModal.vouchers, {
      theme: printTheme,
      showCutGuides,
      tierCounts,
      title: printModal.title
    });
    if (!started) {
      toast.error('Could not launch print dialog');
    }
  };

  const selectedVouchers = useMemo(
    () => vouchers.filter((v) => selectedIds.includes(v.id)),
    [vouchers, selectedIds]
  );

  const printableHeaderList = useMemo(
    () => (selectedVouchers.length > 0 ? selectedVouchers : vouchers.filter((v) => getDisplayStatus(v) === 'active')),
    [selectedVouchers, vouchers]
  );

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#1f1f1f] flex items-center gap-2">
            <Gift className="w-6 h-6 text-[#1f1f1f]" />
            Salon Vouchers
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            Manage printable physical store vouchers and digital email vouchers redeemed by customers in the salon.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() =>
              openPrintPreview(
                printableHeaderList,
                selectedVouchers.length > 0
                  ? `Selected Vouchers (${selectedVouchers.length})`
                  : denominationFilter !== 'all'
                  ? `${formatVoucherNaira(denominationFilter)} Vouchers (${printableHeaderList.length})`
                  : `Printable Vouchers (${printableHeaderList.length})`
              )
            }
            disabled={printableHeaderList.length === 0}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#dcdfd7] bg-[#3e4721] text-[#f6f7f3] text-xs sm:text-sm font-semibold whitespace-nowrap hover:bg-[#2a3115] disabled:opacity-40 transition-colors"
          >
            <Printer className="w-4 h-4 text-[#eceee9]" />
            {selectedVouchers.length > 0
              ? `Print Selected (${selectedVouchers.length})`
              : `Print Vouchers (${printableHeaderList.length})`}
          </button>

          {isAdminOrManager && (
            <button
              type="button"
              onClick={() => setShowPhysicalBatchModal(true)}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg border border-gray-300 bg-white text-[#1f1f1f] text-xs sm:text-sm font-semibold whitespace-nowrap hover:bg-gray-50 transition-colors"
            >
              <Layers className="w-4 h-4" />
              Add Physical Batch
            </button>
          )}

          {isAdminOrManager && (
            <button
              type="button"
              onClick={() => setShowCreateModal(true)}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#1f1f1f] text-white text-xs sm:text-sm font-semibold whitespace-nowrap hover:bg-black transition-colors"
            >
              <Plus className="w-4 h-4" />
              Issue Digital Voucher
            </button>
          )}
        </div>
      </div>

      {/* Format Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 pb-3">
        <div className="inline-flex flex-wrap rounded-xl bg-gray-100 p-1 gap-1" role="tablist" aria-label="Voucher format">
          {[
            { id: 'physical', label: 'Physical Vouchers', count: summary.physical_count },
            { id: 'digital', label: 'Digital Vouchers', count: summary.digital_count },
            { id: 'all', label: 'All Vouchers', count: summary.total_count }
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={formatTab === tab.id}
              onClick={() => handleTabChange(tab.id)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-all ${
                formatTab === tab.id
                  ? 'bg-[#1f1f1f] text-white shadow-sm'
                  : 'text-gray-600 hover:text-[#1f1f1f]'
              }`}
            >
              <span>{tab.label}</span>
              <span
                className={`px-1.5 py-0.5 rounded-full text-[11px] tabular-nums ${
                  formatTab === tab.id
                    ? 'bg-white/15 text-white'
                    : 'bg-gray-200 text-gray-700'
                }`}
              >
                {tab.count ?? 0}
              </span>
            </button>
          ))}
        </div>

        {/* View Mode & Finish Controls */}
        <div className="flex items-center gap-2">
          {viewMode === 'cards' && (
            <div className="inline-flex items-center rounded-lg border border-gray-200 bg-white p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setCardTheme('dark')}
                className={`px-2.5 py-1 rounded-md font-semibold transition-colors ${
                  cardTheme === 'dark' ? 'bg-[#3e4721] text-[#f3f4ef]' : 'text-gray-600 hover:text-gray-900'
                }`}
              >
                Olive &amp; Silver
              </button>
              <button
                type="button"
                onClick={() => setCardTheme('ivory')}
                className={`px-2.5 py-1 rounded-md font-semibold transition-colors ${
                  cardTheme === 'ivory' ? 'bg-[#eae9de] text-[#343d1a]' : 'text-gray-600 hover:text-gray-900'
                }`}
              >
                Silver &amp; Olive
              </button>
            </div>
          )}

          <div className="inline-flex items-center rounded-lg border border-gray-200 bg-white p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('cards')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                viewMode === 'cards'
                  ? 'bg-[#1f1f1f] text-white'
                  : 'text-gray-600 hover:text-[#1f1f1f]'
              }`}
              title="Horizontal voucher card design view"
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              Card Design
            </button>
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                viewMode === 'table'
                  ? 'bg-[#1f1f1f] text-white'
                  : 'text-gray-600 hover:text-[#1f1f1f]'
              }`}
              title="Table ledger view"
            >
              <List className="w-3.5 h-3.5" />
              Table
            </button>
          </div>
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <p className="text-xs font-medium text-gray-500 uppercase tracking-wider">Active Vouchers</p>
          <p className="text-2xl font-bold text-[#1f1f1f] mt-1">{summary.active_count}</p>
          <p className="text-xs text-gray-400 mt-0.5">
            {summary.physical_active_count ?? 0} physical · {summary.digital_active_count ?? 0} digital
          </p>
        </div>
        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <p className="text-xs font-medium text-gray-500 uppercase tracking-wider">Outstanding Balance</p>
          <p className="text-2xl font-bold text-[#1f1f1f] mt-1">{formatNaira(summary.outstanding_balance)}</p>
          <p className="text-xs text-gray-400 mt-0.5">Redeemable in salon POS</p>
        </div>
        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <p className="text-xs font-medium text-gray-500 uppercase tracking-wider">Total Redeemed</p>
          <p className="text-2xl font-bold text-emerald-700 mt-1">{formatNaira(summary.total_redeemed)}</p>
          <p className="text-xs text-gray-400 mt-0.5">Across all salon visits</p>
        </div>
        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <p className="text-xs font-medium text-gray-500 uppercase tracking-wider">Total Issued</p>
          <p className="text-2xl font-bold text-[#1f1f1f] mt-1">{summary.total_count}</p>
          <p className="text-xs text-gray-400 mt-0.5">
            {summary.physical_count ?? 0} physical store cards
          </p>
        </div>
      </div>

      {/* Physical Voucher Denomination Inventory Strip */}
      {formatTab !== 'digital' && physicalBreakdown.length > 0 && (
        <div className="bg-white rounded-xl border border-gray-200 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-[#1f1f1f] flex items-center gap-2">
                <CreditCard className="w-4 h-4 text-[#3f5029]" />
                Physical Voucher Inventory by Denomination
              </h2>
              <p className="text-xs text-gray-500">
                Unnamed physical store vouchers ready to print and redeem in-store. Click a tier to filter or print its full set.
              </p>
            </div>
            {denominationFilter !== 'all' && (
              <button
                type="button"
                onClick={() => setDenominationFilter('all')}
                className="text-xs font-semibold text-[#3f5029] hover:underline"
              >
                Show all denominations
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            {physicalBreakdown.map((item) => {
              const tier = getVoucherTier(item.amount);
              const isActiveDenom = String(denominationFilter) === String(item.amount);
              return (
                <div
                  key={item.amount}
                  className={`rounded-xl border p-3 transition-all flex flex-col justify-between ${
                    isActiveDenom
                      ? 'border-[#646f38] bg-[#3e4721] text-[#f6f7f3] shadow-sm'
                      : 'border-gray-200 bg-gray-50/70 hover:border-[#9aa375]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() =>
                      setDenominationFilter(isActiveDenom ? 'all' : String(item.amount))
                    }
                    className="w-full text-left"
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span
                        className={`text-[10px] font-bold uppercase tracking-wider truncate ${
                          isActiveDenom ? 'text-[#d8e1e8]' : 'text-[#3f5029]'
                        }`}
                      >
                        {tier.tierName}
                      </span>
                      <span
                        className={`text-[11px] font-bold px-2 py-0.5 rounded-full tabular-nums whitespace-nowrap shrink-0 ${
                          isActiveDenom
                            ? 'bg-white/15 text-white'
                            : 'bg-white border border-gray-200 text-[#1f1f1f]'
                        }`}
                      >
                        Qty: {item.total_count}
                      </span>
                    </div>
                    <p
                      className={`text-lg font-bold mt-1.5 tabular-nums whitespace-nowrap ${
                        isActiveDenom ? 'text-white' : 'text-[#1f1f1f]'
                      }`}
                    >
                      {formatVoucherNaira(item.amount)}
                    </p>
                    <p
                      className={`text-[11px] mt-0.5 whitespace-nowrap ${
                        isActiveDenom ? 'text-[#cfd8df]' : 'text-gray-500'
                      }`}
                    >
                      {item.active_count} active · {item.redeemed_count} redeemed
                    </p>
                  </button>

                  <div
                    className={`mt-2.5 pt-2 border-t flex items-center justify-between gap-1.5 ${
                      isActiveDenom ? 'border-white/15' : 'border-gray-200'
                    }`}
                  >
                    <span
                      className={`text-[10px] font-semibold uppercase tracking-wider whitespace-nowrap ${
                        isActiveDenom ? 'text-[#cfd8df]' : 'text-gray-500'
                      }`}
                    >
                      Physical Store
                    </span>
                    <button
                      type="button"
                      onClick={() => handlePrintTier(item.amount)}
                      className={`inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-md whitespace-nowrap shrink-0 transition-colors ${
                        isActiveDenom
                          ? 'bg-[#eceee9] text-[#242b13] hover:bg-white'
                          : 'bg-[#3e4721] text-white hover:bg-[#2a3115]'
                      }`}
                    >
                      <Printer className="w-3 h-3" />
                      Print {item.total_count}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Search, Status & Selection Bar */}
      <div className="bg-white rounded-xl border border-gray-200 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 flex-1">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by code, serial (PV-500K-01), recipient..."
              className="w-full pl-9 pr-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#1f1f1f]"
            />
          </div>

          {vouchers.length > 0 && (
            <button
              type="button"
              onClick={toggleSelectAll}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-gray-200 text-xs font-semibold text-gray-700 hover:bg-gray-50 self-start sm:self-auto"
            >
              {selectedIds.length === vouchers.length ? (
                <CheckSquare className="w-3.5 h-3.5 text-[#1f1f1f]" />
              ) : (
                <Square className="w-3.5 h-3.5 text-gray-400" />
              )}
              {selectedIds.length === vouchers.length
                ? `Deselect All (${vouchers.length})`
                : `Select All (${vouchers.length})`}
            </button>
          )}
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

      {/* Vouchers List: Horizontal Card Design Gallery OR Ledger Table */}
      {loading ? (
        <div className="bg-white rounded-xl border border-gray-200 p-10 text-center text-sm text-gray-500">
          Loading vouchers...
        </div>
      ) : vouchers.length === 0 ? (
        <div className="bg-white rounded-xl border border-gray-200 p-10 text-center">
          <Gift className="w-10 h-10 text-gray-300 mx-auto mb-2" />
          <p className="text-sm font-medium text-gray-700">No vouchers found</p>
          <p className="text-xs text-gray-500 mt-1">
            {formatTab === 'digital'
              ? 'Issue a digital voucher card to send prepaid salon credit by email.'
              : 'Adjust your filters or add a new physical voucher batch.'}
          </p>
        </div>
      ) : viewMode === 'cards' ? (
        <div className="grid grid-cols-1 2xl:grid-cols-2 gap-5">
          {vouchers.map((v) => {
            const isSelected = selectedIds.includes(v.id);
            const isPartiallyUsed =
              Number(v.remaining_balance) < Number(v.initial_balance) &&
              Number(v.remaining_balance) > 0;
            return (
              <div
                key={v.id}
                className={`rounded-2xl border p-3.5 sm:p-4 bg-white transition-all space-y-3 w-full max-w-3xl mx-auto 2xl:max-w-none ${
                  isSelected ? 'border-[#1f1f1f] ring-2 ring-[#1f1f1f]/15' : 'border-gray-200'
                }`}
              >
                <PhysicalVoucherCard
                  voucher={v}
                  theme={cardTheme}
                  tierCounts={tierCounts}
                  compact
                />

                {/* Card Record Bar */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex items-center gap-2 min-w-0">
                    <button
                      type="button"
                      onClick={() => toggleSelection(v.id)}
                      className="text-gray-500 hover:text-[#1f1f1f]"
                      aria-label={`Select voucher ${v.serial_number || v.code}`}
                    >
                      {isSelected ? (
                        <CheckSquare className="w-4 h-4 text-[#1f1f1f]" />
                      ) : (
                        <Square className="w-4 h-4 text-gray-400" />
                      )}
                    </button>
                    {(() => {
                      const displayStatus = getDisplayStatus(v);
                      return (
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold border capitalize ${
                            STATUS_BADGE[displayStatus] || 'bg-gray-100 text-gray-700 border-gray-200'
                          }`}
                        >
                          {displayStatus}
                        </span>
                      );
                    })()}
                    <span className="text-xs font-medium text-gray-600 truncate">
                      {isPartiallyUsed
                        ? `${formatNaira(v.remaining_balance)} left of ${formatNaira(v.initial_balance)}`
                        : v.recipient_name
                        ? `For ${v.recipient_name}`
                        : v.is_physical
                        ? 'Physical Store Voucher'
                        : 'Digital Gift Voucher'}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => openPrintPreview([v], `Voucher ${v.serial_number || v.code}`)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#3e4721] text-[#f6f7f3] border border-[#dcdfd7]/60 text-xs font-semibold hover:bg-[#2a3115] transition-colors"
                      title="Preview and print horizontal voucher"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      Print
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCopyCode(v.code)}
                      className="p-1.5 rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-100"
                      title="Copy voucher code"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => openHistory(v)}
                      className="p-1.5 rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-100"
                      title="View redemption history"
                    >
                      <History className="w-3.5 h-3.5" />
                    </button>
                    {isAdminOrManager && getDisplayStatus(v) === 'active' && (
                      <button
                        type="button"
                        onClick={() => handleStatusChange(v, 'frozen')}
                        className="p-1.5 rounded-lg border border-amber-200 text-amber-700 hover:bg-amber-50"
                        title="Freeze voucher"
                      >
                        <PauseCircle className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {isAdminOrManager && v.status === 'frozen' && (
                      <button
                        type="button"
                        onClick={() => handleStatusChange(v, 'active')}
                        className="p-1.5 rounded-lg border border-emerald-200 text-emerald-700 hover:bg-emerald-50"
                        title="Unfreeze voucher"
                      >
                        <PlayCircle className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {isAdminOrManager && (v.status === 'active' || v.status === 'frozen') && (
                      <button
                        type="button"
                        onClick={() => handleStatusChange(v, 'voided')}
                        className="p-1.5 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50"
                        title="Void voucher"
                      >
                        <Ban className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-gray-200 text-sm">
              <thead className="bg-gray-50 text-xs uppercase text-gray-500 font-semibold">
                <tr>
                  <th className="px-4 py-3 text-left w-10">
                    <button
                      type="button"
                      onClick={toggleSelectAll}
                      aria-label="Toggle select all vouchers"
                      className="text-gray-500 hover:text-[#1f1f1f]"
                    >
                      {selectedIds.length === vouchers.length && vouchers.length > 0 ? (
                        <CheckSquare className="w-4 h-4 text-[#1f1f1f]" />
                      ) : (
                        <Square className="w-4 h-4 text-gray-400" />
                      )}
                    </button>
                  </th>
                  <th className="px-4 py-3 text-left">Code &amp; Edition</th>
                  <th className="px-4 py-3 text-left">Holder / Recipient</th>
                  <th className="px-4 py-3 text-right">Remaining / Initial</th>
                  <th className="px-4 py-3 text-left">Status</th>
                  <th className="px-4 py-3 text-left">Delivery &amp; Expiry</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {vouchers.map((v) => {
                  const isSelected = selectedIds.includes(v.id);
                  const tier = getVoucherTier(v.initial_balance);
                  return (
                    <tr key={v.id} className="hover:bg-gray-50/70">
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => toggleSelection(v.id)}
                          aria-label={`Select voucher ${v.serial_number || v.code}`}
                          className="text-gray-500 hover:text-[#1f1f1f]"
                        >
                          {isSelected ? (
                            <CheckSquare className="w-4 h-4 text-[#1f1f1f]" />
                          ) : (
                            <Square className="w-4 h-4 text-gray-400" />
                          )}
                        </button>
                      </td>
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
                        <div className="flex items-center gap-1.5 mt-1">
                          {v.is_physical ? (
                            <span className="inline-flex items-center px-2 py-0.5 rounded bg-[#1a1612] text-[#efd59b] text-[10px] font-semibold tracking-wide">
                              Physical · {v.serial_number || tier.tierName}
                            </span>
                          ) : (
                            <span className="text-xs text-gray-500 capitalize">
                              {v.voucher_type === 'service' && v.service_name
                                ? `Service: ${v.service_name}`
                                : v.voucher_type === 'comp'
                                ? 'VIP / Comp Credit'
                                : 'Digital Value Voucher'}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        {v.is_physical && !v.recipient_name ? (
                          <>
                            <p className="font-medium text-gray-800">Physical Store Voucher</p>
                            <p className="text-xs text-gray-500">Redeemable by holder in salon</p>
                          </>
                        ) : (
                          <>
                            <p className="font-medium text-gray-900">{v.recipient_name || '—'}</p>
                            <p className="text-xs text-gray-500">
                              {v.recipient_email || v.recipient_phone || 'No contact'}
                            </p>
                          </>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        <p className="font-semibold text-[#1f1f1f]">{formatNaira(v.remaining_balance)}</p>
                        <p className="text-xs text-gray-400">of {formatNaira(v.initial_balance)}</p>
                      </td>
                      <td className="px-4 py-3">
                        {(() => {
                          const displayStatus = getDisplayStatus(v);
                          return (
                            <span
                              className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border capitalize ${
                                STATUS_BADGE[displayStatus] || 'bg-gray-100 text-gray-700 border-gray-200'
                              }`}
                            >
                              {displayStatus}
                            </span>
                          );
                        })()}
                      </td>
                      <td className="px-4 py-3 text-xs text-gray-600">
                        <div className="flex items-center gap-1">
                          {v.is_physical ? (
                            <span className="inline-flex items-center gap-1 text-[#8c491a] font-medium">
                              <Printer className="w-3.5 h-3.5" />
                              Printable Card
                            </span>
                          ) : v.email_sent_at ? (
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
                            onClick={() => openPrintPreview([v], `Voucher ${v.serial_number || v.code}`)}
                            className="p-1.5 rounded-lg border border-[#c9a96e]/60 bg-[#1a1612] text-[#efd59b] hover:bg-black"
                            title="Preview and print horizontal voucher"
                          >
                            <Printer className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openHistory(v)}
                            className="p-1.5 rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-100"
                            title="View redemption history"
                          >
                            <History className="w-4 h-4" />
                          </button>
                          {isAdminOrManager && !v.is_physical && v.recipient_email && getDisplayStatus(v) === 'active' && (
                            <button
                              type="button"
                              onClick={() => handleResendEmail(v)}
                              className="p-1.5 rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-100"
                              title="Resend voucher email"
                            >
                              <Mail className="w-4 h-4" />
                            </button>
                          )}
                          {isAdminOrManager && getDisplayStatus(v) === 'active' && (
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
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Print Studio & Horizontal Voucher Preview Modal */}
      {printModal && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Print Voucher Preview"
        >
          <div className="bg-white rounded-2xl max-w-3xl w-full max-h-[92vh] flex flex-col shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200">
              <div>
                <h2 className="text-lg font-bold text-[#1f1f1f] flex items-center gap-2">
                  <Printer className="w-5 h-5 text-[#3f5029]" />
                  {printModal.title}
                </h2>
                <p className="text-xs text-gray-500 mt-0.5">
                  {printModal.vouchers.length} horizontal voucher{printModal.vouchers.length === 1 ? '' : 's'} ·{' '}
                  {Math.ceil(printModal.vouchers.length / 3)} A4 page
                  {Math.ceil(printModal.vouchers.length / 3) === 1 ? '' : 's'} (up to 3 horizontal cards per page)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPrintModal(null)}
                className="text-gray-400 hover:text-gray-600"
                aria-label="Close print preview"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Print Options Toolbar */}
            <div className="px-6 py-3 bg-gray-50 border-b border-gray-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-gray-600">Print Finish:</span>
                <div className="inline-flex rounded-lg border border-gray-200 bg-white p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setPrintTheme('dark')}
                    className={`px-3 py-1 rounded-md font-semibold transition-colors ${
                      printTheme === 'dark' ? 'bg-[#3e4721] text-[#f3f4ef]' : 'text-gray-600 hover:text-gray-900'
                    }`}
                  >
                    Olive &amp; Silver
                  </button>
                  <button
                    type="button"
                    onClick={() => setPrintTheme('ivory')}
                    className={`px-3 py-1 rounded-md font-semibold transition-colors ${
                      printTheme === 'ivory' ? 'bg-[#eae9de] text-[#343d1a]' : 'text-gray-600 hover:text-gray-900'
                    }`}
                  >
                    Silver &amp; Olive (Ink-Saver)
                  </button>
                </div>
              </div>

              <label className="inline-flex items-center gap-2 text-xs font-medium text-gray-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showCutGuides}
                  onChange={(e) => setShowCutGuides(e.target.checked)}
                  className="rounded border-gray-300"
                />
                Include dashed cut guides
              </label>
            </div>

            {/* Live Preview Stack */}
            <div className="flex-1 overflow-y-auto p-6 bg-gray-100 space-y-5">
              {printModal.vouchers.slice(0, 6).map((v) => (
                <div
                  key={v.id || v.code}
                  className={showCutGuides ? 'p-2 border border-dashed border-gray-400 rounded-2xl bg-white' : ''}
                >
                  <PhysicalVoucherCard voucher={v} theme={printTheme} tierCounts={tierCounts} />
                </div>
              ))}
              {printModal.vouchers.length > 6 && (
                <p className="text-center text-xs font-medium text-gray-500 py-2">
                  Showing first 6 of {printModal.vouchers.length} vouchers in preview. All{' '}
                  {printModal.vouchers.length} unique cards will be included when you click Print.
                </p>
              )}
            </div>

            {/* Footer Actions */}
            <div className="px-6 py-4 border-t border-gray-200 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <p className="text-xs text-gray-500">
                Tip: Enable &ldquo;Background graphics&rdquo; in your print dialog (or Save as PDF) for full cardstock print.
              </p>
              <div className="flex items-center gap-2 shrink-0 sm:ml-auto">
                <button
                  type="button"
                  onClick={() => setPrintModal(null)}
                  className="px-4 py-2 rounded-lg border border-gray-300 text-sm font-medium text-gray-700 hover:bg-gray-50"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={handleExecutePrint}
                  className="inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-[#3e4721] text-[#f6f7f3] border border-[#dcdfd7] text-sm font-semibold whitespace-nowrap hover:bg-[#2a3115] transition-colors"
                >
                  <Printer className="w-4 h-4" />
                  Print {printModal.vouchers.length === 1 ? 'Voucher' : `${printModal.vouchers.length} Vouchers`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Add Physical Voucher Batch Modal */}
      {showPhysicalBatchModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full shadow-xl overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200">
              <h2 className="text-lg font-bold text-[#1f1f1f]">Add Physical Voucher Batch</h2>
              <button
                type="button"
                onClick={() => setShowPhysicalBatchModal(false)}
                className="text-gray-400 hover:text-gray-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handlePhysicalBatchSubmit} className="p-6 space-y-4">
              <p className="text-xs text-gray-500">
                Creates unnamed physical store vouchers with unique security codes and sequential edition numbers ready for printing and in-store redemption.
              </p>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                  Quick Denomination
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {PHYSICAL_DENOMINATIONS.map((tier) => (
                    <button
                      key={tier.amount}
                      type="button"
                      onClick={() =>
                        setBatchForm((prev) => ({ ...prev, initial_balance: String(tier.amount) }))
                      }
                      className={`py-2 px-2.5 rounded-lg border text-xs font-semibold transition-colors ${
                        String(batchForm.initial_balance) === String(tier.amount)
                          ? 'bg-[#1a1612] text-[#efd59b] border-[#1a1612]'
                          : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'
                      }`}
                    >
                      {tier.shortLabel}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="physical-amount" className="block text-xs font-semibold text-gray-700 mb-1">
                    Voucher Value (₦) *
                  </label>
                  <input
                    id="physical-amount"
                    type="number"
                    min="1"
                    step="1"
                    value={batchForm.initial_balance}
                    onChange={(e) =>
                      setBatchForm((prev) => ({ ...prev, initial_balance: e.target.value }))
                    }
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
                    required
                  />
                </div>
                <div>
                  <label htmlFor="physical-quantity" className="block text-xs font-semibold text-gray-700 mb-1">
                    Quantity *
                  </label>
                  <input
                    id="physical-quantity"
                    type="number"
                    min="1"
                    max="100"
                    step="1"
                    value={batchForm.quantity}
                    onChange={(e) => setBatchForm((prev) => ({ ...prev, quantity: e.target.value }))}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
                    required
                  />
                </div>
              </div>

              <div>
                <label htmlFor="physical-expiry" className="block text-xs font-semibold text-gray-700 mb-1">
                  Expiry Date (Optional — leave blank for No Expiry)
                </label>
                <input
                  id="physical-expiry"
                  type="date"
                  value={batchForm.expires_at}
                  onChange={(e) => setBatchForm((prev) => ({ ...prev, expires_at: e.target.value }))}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-gray-200">
                <button
                  type="button"
                  onClick={() => setShowPhysicalBatchModal(false)}
                  className="px-4 py-2 rounded-lg border border-gray-300 text-sm font-medium text-gray-700 hover:bg-gray-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={batchSubmitting}
                  className="px-4 py-2 rounded-lg bg-[#1f1f1f] text-white text-sm font-semibold hover:bg-black disabled:opacity-50"
                >
                  {batchSubmitting ? 'Creating...' : 'Create Physical Vouchers'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Issue Digital Voucher Modal */}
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
                <h2 className="text-lg font-bold text-[#1f1f1f] font-mono">
                  {historyModal.voucher.code}
                </h2>
                <p className="text-xs text-gray-500">
                  {historyModal.voucher.serial_number ? `${historyModal.voucher.serial_number} · ` : ''}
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
