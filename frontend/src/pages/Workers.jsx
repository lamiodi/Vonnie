// frontend/src/pages/Workers.jsx
import React, { useEffect, useMemo, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { apiGet, apiPost, apiPut, apiDelete, API_ENDPOINTS } from '@/utils/api';
import { handleError, handleSuccess } from '@/utils/errorHandler';
import { LAGOS_TIMEZONE } from '@/utils/lagosTime';

const pageSizeOptions = [10, 25, 50];
const roles = ['staff', 'manager'];
const FINGERPRINT_BRIDGE_URL = import.meta.env.VITE_FINGERPRINT_BRIDGE_URL || 'http://127.0.0.1:8081';

function getWorkerStatusDisplay(w) {
  if (!w.is_active) return { text: 'Archived', className: 'bg-gray-200 text-gray-600' };
  switch (w.current_status) {
    case 'busy':
      return { text: 'Busy', className: 'bg-red-100 text-red-800' };
    case 'available':
      return { text: 'Available', className: 'bg-green-100 text-green-800' };
    case 'absent':
      return { text: 'Absent', className: 'bg-amber-100 text-amber-800' };
    case 'offline':
      return { text: 'Offline', className: 'bg-gray-100 text-gray-700' };
    case 'on_break':
      return { text: 'On Break', className: 'bg-yellow-100 text-yellow-800' };
    default:
      return { text: 'Unavailable', className: 'bg-gray-100 text-gray-600' };
  }
}

const defaultSchedule = Array.from({ length: 7 }, (_, i) => ({
  day_of_week: i,
  start_time: i === 0 ? '12:30' : '09:00',
  end_time: i === 0 ? '19:00' : '20:30',
  is_available: i !== 2, // shop closed on Tuesdays
}));

function Badge({ text, className }) {
  return <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${className}`}>{text}</span>;
}

function AvailabilityEditor({ schedule, onChange, disabled }) {
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const update = (index, field, value) => {
    const next = [...schedule];
    next[index] = { ...next[index], [field]: value };
    onChange(next);
  };
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
      {schedule.map((slot, i) => (
        <div key={i} className="border rounded-md p-3">
          <div className="flex items-center justify-between mb-2">
            <div className="font-medium text-gray-800">{days[slot.day_of_week]}</div>
            <label className="inline-flex items-center">
              <input
                type="checkbox"
                checked={slot.is_available}
                onChange={(e) => update(i, 'is_available', e.target.checked)}
                disabled={disabled}
                className="h-4 w-4 text-[#1f1f1f] focus:ring-[#1f1f1f] accent-[#1f1f1f] border-gray-300 rounded"
              />
              <span className="ml-2 text-sm text-gray-600">Available</span>
            </label>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <input
              type="time"
              value={slot.start_time}
              onChange={(e) => update(i, 'start_time', e.target.value)}
              disabled={disabled || !slot.is_available}
              className="px-3 py-2 border border-gray-300 rounded-md"
            />
            <input
              type="time"
              value={slot.end_time}
              onChange={(e) => update(i, 'end_time', e.target.value)}
              disabled={disabled || !slot.is_available}
              className="px-3 py-2 border border-gray-300 rounded-md"
            />
          </div>
        </div>
      ))}
    </div>
  );
}

function WorkerForm({ value, onChange, onSubmit, onCancel, canEdit, isEdit, canToggleActive, title, submitting }) {
  return (
    <form onSubmit={onSubmit}>
      <h3 className="text-lg font-semibold text-gray-900 mb-4">{title}</h3>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Name *</label>
          <input
            required
            value={value.name}
            onChange={(e) => onChange({ ...value, name: e.target.value })}
            disabled={!canEdit}
            className="w-full px-3 py-2 border border-gray-300 rounded-md"
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Email *</label>
          <input
            type="email"
            required
            value={value.email}
            onChange={(e) => onChange({ ...value, email: e.target.value })}
            disabled={!canEdit}
            className="w-full px-3 py-2 border border-gray-300 rounded-md"
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Phone</label>
          <input
            value={value.phone}
            onChange={(e) => onChange({ ...value, phone: e.target.value })}
            disabled={!canEdit}
            className="w-full px-3 py-2 border border-gray-300 rounded-md"
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Role</label>
          <select
            value={value.role}
            onChange={(e) => onChange({ ...value, role: e.target.value })}
            disabled={!canEdit}
            className="w-full px-3 py-2 border border-gray-300 rounded-md"
          >
            {roles.map((r) => (
              <option key={r} value={r}>{r}</option>
            ))}
          </select>
        </div>
        {isEdit && canToggleActive && (
          <div className="sm:col-span-2">
            <label className="inline-flex items-center">
              <input
                type="checkbox"
                checked={value.is_active !== false}
                onChange={(e) => onChange({ ...value, is_active: e.target.checked })}
                disabled={!canEdit}
                className="h-4 w-4 text-[#1f1f1f] focus:ring-[#1f1f1f] accent-[#1f1f1f] border-gray-300 rounded"
              />
              <span className="ml-2 text-sm text-gray-700">Active employee (uncheck to archive)</span>
            </label>
          </div>
        )}
      </div>
      <div className="mt-6">
        <div className="text-sm font-medium text-gray-700 mb-2">Weekly Availability</div>
        <AvailabilityEditor schedule={value.schedule} onChange={(s) => onChange({ ...value, schedule: s })} disabled={!canEdit} />
      </div>
      <div className="flex justify-end gap-3 mt-6">
        <button type="button" onClick={onCancel} className="px-4 py-2 text-gray-700">Cancel</button>
        {canEdit && (
          <button type="submit" disabled={submitting} className="px-4 py-2 bg-[#1f1f1f] text-white rounded-md hover:bg-black">
            {submitting ? 'Saving...' : 'Save'}
          </button>
        )}
      </div>
    </form>
  );
}

function ProfilePanel({ worker, onClose, canEdit, canEnrollFingerprint, onEdit, onEnrolled, metrics, assignments, changeLog, schedule }) {
  const roleClass = worker.role === 'manager' ? 'bg-gray-200 text-gray-800' : worker.role === 'admin' ? 'bg-[#1f1f1f] text-white' : 'bg-gray-100 text-gray-800';
  const statusDisplay = getWorkerStatusDisplay(worker);
  const [enrolling, setEnrolling] = useState(false);

  const handleEnrollFingerprint = async () => {
    try {
      setEnrolling(true);
      // 1. Ask the local ZKTeco bridge to perform enrollment (requires 3 scans)
      // Ensure the bridge app is running on the shop PC
      handleSuccess('Please scan the same finger 3 times. Wait for the green light each time.');
      
      const localResponse = await fetch(`${FINGERPRINT_BRIDGE_URL}/api/enroll`);

      
      if (!localResponse.ok) {
        throw new Error('Could not connect to local fingerprint scanner');
      }

      const data = await localResponse.json();
      
      if (data.error) {
        throw new Error(data.error);
      }
      
      // 2. Send the captured fingerprint merged template string to your Render backend
      await apiPost('/attendance/enroll-fingerprint', {
        worker_id: worker.id,
        fingerprint_template: data.template
      });
      handleSuccess('Fingerprint enrolled successfully!');
      if (onEnrolled) await onEnrolled(worker.id);
    } catch (err) {
      handleError(err, 'Enrollment failed. Ensure the ZKTeco bridge is running and you scanned 3 times.');
    } finally {
      setEnrolling(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-gray-800 bg-opacity-50 flex justify-end z-50">
      <div className="w-full sm:w-[520px] bg-white h-full shadow-xl overflow-y-auto">
        <div className="p-4 border-b flex justify-between items-center">
          <div className="text-lg font-semibold text-gray-900">{worker.name}</div>
          <button onClick={onClose} className="text-gray-600">Close</button>
        </div>
        <div className="p-4 space-y-6">
          <div className="flex items-center gap-2 flex-wrap">
            <Badge text={worker.role} className={roleClass} />
            <Badge text={statusDisplay.text} className={statusDisplay.className} />
            {(worker.biometric_enrolled || worker.fingerprint_template) && <Badge text="Biometric Enrolled" className="bg-gray-200 text-[#1f1f1f]" />}
          </div>
          <div className="grid grid-cols-1 gap-2 text-sm">
            <div className="text-gray-600">Email</div>
            <div className="font-medium">{worker.email}</div>
            <div className="text-gray-600">Phone</div>
            <div className="font-medium">{worker.phone || '-'}</div>
          </div>
          {canEnrollFingerprint && (
            <div className="bg-gray-50 p-3 rounded-md border border-gray-200">
              <div className="text-sm font-medium text-gray-800 mb-2">Biometric Enrollment</div>
              <p className="text-xs text-gray-500 mb-3">
                Enroll a fingerprint for this worker using the local ZKTeco USB scanner. Admin only.
              </p>
              <button 
                onClick={handleEnrollFingerprint}
                disabled={enrolling}
                className="px-3 py-1.5 bg-[#1f1f1f] text-white text-sm rounded hover:bg-black disabled:opacity-50"
              >
                {enrolling ? 'Scanning...' : 'Enroll Fingerprint'}
              </button>
            </div>
          )}
          <div className="grid grid-cols-2 gap-4">
            <div className="border rounded-md p-3">
              <div className="text-sm text-gray-600">Completion Rate</div>
              <div className="text-2xl font-semibold">{metrics.completionRate}%</div>
            </div>
            <div className="border rounded-md p-3">
              <div className="text-sm text-gray-600">Services Performed</div>
              <div className="text-2xl font-semibold">{metrics.totalServices}</div>
            </div>
            <div className="border rounded-md p-3">
              <div className="text-sm text-gray-600">Revenue</div>
              <div className="text-2xl font-semibold">₦{metrics.revenue.toLocaleString()}</div>
            </div>
            <div className="border rounded-md p-3">
              <div className="text-sm text-gray-600">Rating</div>
              <div className="text-2xl font-semibold">{metrics.rating || 'N/A'}</div>
            </div>
          </div>
          <div>
            <div className="text-sm font-medium text-gray-700 mb-2">Availability</div>
            <AvailabilityEditor schedule={schedule} onChange={() => {}} disabled />
          </div>
          <div>
            <div className="text-sm font-medium text-gray-700 mb-2">Current Assignments</div>
            <div className="space-y-2">
              {assignments.length === 0 && <div className="text-sm text-gray-500">No current assignments</div>}
              {assignments.map((b) => (
                <div key={b.id} className="border rounded-md p-3">
                  <div>
                    <div className="font-medium text-gray-900">{b.customer_name}</div>
                    <div className="text-xs text-gray-600">{Array.isArray(b.service_names) ? b.service_names.join(', ') : b.service_name || '-'}</div>
                    <div className="text-xs text-gray-500">{b.status}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
          <div>
            <div className="text-sm font-medium text-gray-700 mb-2">Change History</div>
            <div className="space-y-2">
              {changeLog.length === 0 && <div className="text-sm text-gray-500">No changes recorded</div>}
              {changeLog.map((c, i) => (
                <div key={i} className="border rounded-md p-3 text-sm">
                  <div className="font-medium">{c.action}</div>
                  <div className="text-gray-600">{new Date(c.ts).toLocaleString('en-NG', { timeZone: LAGOS_TIMEZONE })}</div>
                </div>
              ))}
            </div>
          </div>
          <div className="flex justify-end">
            {canEdit && (
              <button onClick={() => onEdit(worker)} className="px-4 py-2 bg-[#1f1f1f] hover:bg-black text-white rounded-md">Edit</button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function Workers() {
  const { user } = useAuth();
  const [workers, setWorkers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('active');
  const [availabilityFilter, setAvailabilityFilter] = useState('all');
  const [pageSize, setPageSize] = useState(pageSizeOptions[0]);
  const [page, setPage] = useState(1);
  const [showCreate, setShowCreate] = useState(false);
  const [showEdit, setShowEdit] = useState(false);
  const [editingWorkerId, setEditingWorkerId] = useState(null);
  const [profile, setProfile] = useState(null);
  const [changeLog, setChangeLog] = useState([]);
  const [form, setForm] = useState({ name: '', email: '', phone: '', role: 'staff', is_active: true, schedule: defaultSchedule });
  const [submitting, setSubmitting] = useState(false);

  const canManage = user?.role === 'admin' || user?.role === 'manager';
  const isAdmin = user?.role === 'admin';
  const isWorker = user?.role === 'staff';

  const filtered = useMemo(() => {
    let list = workers;
    if (isWorker) list = list.filter((w) => w.id === user?.id);
    if (query.trim()) {
      const q = query.toLowerCase();
      list = list.filter((w) => (w.name || '').toLowerCase().includes(q) || (w.email || '').toLowerCase().includes(q) || (w.phone || '').toLowerCase().includes(q));
    }
    if (roleFilter !== 'all') list = list.filter((w) => w.role === roleFilter);
    if (isAdmin && statusFilter !== 'all') {
      list = list.filter((w) => (statusFilter === 'active' ? w.is_active : !w.is_active));
    }
    if (availabilityFilter !== 'all') {
      list = list.filter((w) => w.is_active && w.current_status === availabilityFilter);
    }
    return list;
  }, [workers, query, roleFilter, statusFilter, availabilityFilter, user, isWorker, isAdmin]);

  const paginated = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filtered.slice(start, start + pageSize);
  }, [filtered, page, pageSize]);

  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));

  const fetchWorkers = async () => {
    try {
      setLoading(true);
      const url = user?.role === 'admin' ? `${API_ENDPOINTS.WORKERS}?include_inactive=true` : API_ENDPOINTS.WORKERS;
      const data = await apiGet(url);
      const list = Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : [];
      setWorkers(list);
      return list;
    } catch (e) {
      handleError(e, 'Failed to load workers');
      setWorkers([]);
      return [];
    } finally {
      setLoading(false);
    }
  };

  const fetchProfileData = async (w) => {
    try {
      const [perf, assigns, schedRes] = await Promise.all([
        canManage ? apiGet('/reports/worker-performance', { worker_id: w.id }).catch(() => []) : Promise.resolve([]),
        apiGet(API_ENDPOINTS.BOOKINGS, { worker_id: w.id }).catch(() => []),
        apiGet(`/workers/${w.id}/schedule`).catch(() => null),
      ]);
      const perfRows = Array.isArray(perf) ? perf : (perf?.worker_performance || []);
      const totalServices = perfRows.reduce((s, r) => s + parseInt(r.total_services_performed || 0, 10), 0);
      const completed = perfRows.reduce((s, r) => s + parseInt(r.completed_services || 0, 10), 0);
      const scheduled = perfRows.reduce((s, r) => s + parseInt(r.scheduled_bookings || 0, 10), 0);
      const totalBookings = completed + scheduled;
      const revenue = perfRows.reduce((s, r) => s + parseFloat(r.total_service_revenue || 0), 0);
      const completionRate = totalBookings > 0 ? Math.round((completed / totalBookings) * 100) : 0;
      const rawAssigns = Array.isArray(assigns?.data) ? assigns.data : Array.isArray(assigns) ? assigns : [];
      const activeAssignments = rawAssigns.filter((b) => ['scheduled', 'in-progress'].includes(b.status));
      const scheduleRows = Array.isArray(schedRes) ? schedRes : schedRes?.schedule;
      setProfile({
        worker: w,
        metrics: { completionRate, totalServices, revenue, rating: null },
        assignments: activeAssignments,
        schedule: scheduleRows && scheduleRows.length > 0 ? scheduleRows : defaultSchedule,
      });
    } catch (e) {
      handleError(e, 'Failed to load profile');
      setProfile({ worker: w, metrics: { completionRate: 0, totalServices: 0, revenue: 0, rating: null }, assignments: [], schedule: defaultSchedule });
    }
  };

  const openProfile = async (w) => {
    await fetchProfileData(w);
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    try {
      setSubmitting(true);
      const created = await apiPost(API_ENDPOINTS.WORKERS, { name: form.name, email: form.email, phone: form.phone, role: form.role });
      const createdId = created?.data?.id || created?.id || created?.worker?.id;
      const generatedPassword = created?.generatedPassword || created?.data?.generatedPassword;
      let scheduleSaved = true;
      if (createdId) {
        try {
          await apiPut(`/workers/${createdId}/schedule`, { schedule: form.schedule });
        } catch (scheduleErr) {
          scheduleSaved = false;
          handleError(scheduleErr, 'Worker created, but initial schedule could not be saved');
        }
      }
      if (scheduleSaved) {
        handleSuccess(generatedPassword ? `Worker created. Temporary password: ${generatedPassword}` : 'Worker created');
      }
      setChangeLog((l) => [...l, { workerId: createdId, action: `Created ${form.name}`, ts: Date.now() }]);
      setShowCreate(false);
      setForm({ name: '', email: '', phone: '', role: 'staff', is_active: true, schedule: defaultSchedule });
      await fetchWorkers();
    } catch (e) {
      handleError(e, 'Failed to create worker');
    } finally {
      setSubmitting(false);
    }
  };

  const handleEditOpen = async (w) => {
    // Fetch the worker's current schedule from the API
    let currentSchedule = defaultSchedule;
    try {
      const scheduleRes = await apiGet(`/workers/${w.id}/schedule`);
      // The endpoint returns a bare array of schedule rows
      const scheduleRows = Array.isArray(scheduleRes) ? scheduleRes : scheduleRes?.schedule;
      if (scheduleRows && scheduleRows.length > 0) {
        currentSchedule = scheduleRows;
      }
    } catch (e) {
      console.warn('Failed to fetch worker schedule, using default:', e);
    }
    
    setEditingWorkerId(w.id);
    setForm({ 
      name: w.name || '', 
      email: w.email || '', 
      phone: w.phone || '', 
      role: w.role || 'staff', 
      is_active: w.is_active !== false,
      schedule: currentSchedule 
    });
    setShowEdit(true);
    setChangeLog((l) => [...l, { workerId: w.id, action: `Opened edit for ${w.name}`, ts: Date.now() }]);
  };

  const handleEdit = async (e) => {
    e.preventDefault();
    try {
      setSubmitting(true);
      const id = editingWorkerId || workers.find((x) => x.email === form.email)?.id;
      if (!id) {
        handleError(null, 'Could not determine worker ID');
        return;
      }
      const payload = {
        name: form.name,
        email: form.email,
        phone: form.phone,
        role: form.role,
        ...(isAdmin ? { is_active: form.is_active !== false } : {}),
      };
      await apiPut(`${API_ENDPOINTS.WORKERS}/${id}`, payload);
      let scheduleSaved = true;
      try {
        await apiPut(`/workers/${id}/schedule`, { schedule: form.schedule });
      } catch (scheduleErr) {
        scheduleSaved = false;
        handleError(scheduleErr, 'Worker updated, but schedule could not be saved');
      }
      if (scheduleSaved) {
        handleSuccess('Worker updated');
      }
      setChangeLog((l) => [...l, { workerId: id, action: `Updated ${form.name}`, ts: Date.now() }]);
      setShowEdit(false);
      setEditingWorkerId(null);
      const refreshedList = await fetchWorkers();
      if (profile?.worker?.id === id) {
        const updatedWorker = refreshedList.find((x) => x.id === id);
        if (updatedWorker) {
          await fetchProfileData(updatedWorker);
        }
      }
    } catch (e) {
      handleError(e, 'Failed to update worker');
    } finally {
      setSubmitting(false);
    }
  };

  useEffect(() => {
    fetchWorkers();
  }, []);

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[40vh]">
        <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-[#1f1f1f]"></div>
      </div>
    );
  }

  return (
    <div className="container mx-auto px-4 py-6">
      <div className="flex items-center justify-between mb-4">
        <div className="text-2xl font-bold text-gray-900">Workers</div>
        {canManage && (
          <button
            onClick={() => {
              setEditingWorkerId(null);
              setForm({ name: '', email: '', phone: '', role: 'staff', is_active: true, schedule: defaultSchedule });
              setShowCreate(true);
            }}
            className="px-4 py-2 bg-[#1f1f1f] text-white rounded-md hover:bg-black"
          >
            Add Worker
          </button>
        )}
      </div>

      {/* Worker Management Guidelines */}
      <div className="bg-gray-50 border border-gray-200 rounded-md p-4 mb-6">
        <h3 className="text-sm font-semibold text-gray-800 mb-2 flex items-center">
          <svg className="w-4 h-4 mr-2 text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
          Management Guidelines
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm text-gray-600">
          <div>
            <p className="mb-1"><strong>Roles:</strong></p>
            <ul className="list-disc pl-5 space-y-1">
              <li><strong>Admin:</strong> Full system access, including settings and financial reports.</li>
              <li><strong>Manager:</strong> Can manage staff, bookings, and inventory, but restricted from some system settings.</li>
              <li><strong>Staff:</strong> Can view their own schedule, mark attendance, and manage assigned bookings.</li>
            </ul>
          </div>
          <div>
            <p className="mb-1"><strong>Status & Availability:</strong></p>
            <ul className="list-disc pl-5 space-y-1">
              <li><strong>Active/Inactive:</strong> Use the "Edit" button to archive former employees (set status to inactive) instead of deleting them to preserve history.</li>
              <li><strong>Availability:</strong> Staff availability is used for booking scheduling. Ensure schedules are up-to-date.</li>
            </ul>
          </div>
        </div>
      </div>

      <div className={`grid grid-cols-1 ${isAdmin ? 'md:grid-cols-5' : 'md:grid-cols-4'} gap-3 mb-4`}>
        <input
          placeholder="Search name, email, phone"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setPage(1);
          }}
          className="px-3 py-2 border border-gray-300 rounded-md md:col-span-2"
        />
        <select value={roleFilter} onChange={(e) => { setRoleFilter(e.target.value); setPage(1); }} className="px-3 py-2 border border-gray-300 rounded-md">
          <option value="all">All roles</option>
          {roles.map((r) => (
            <option key={r} value={r}>{r}</option>
          ))}
        </select>
        {isAdmin && (
          <select value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }} className="px-3 py-2 border border-gray-300 rounded-md">
            <option value="all">All status</option>
            <option value="active">Active</option>
            <option value="inactive">Archived</option>
          </select>
        )}
        <select value={availabilityFilter} onChange={(e) => { setAvailabilityFilter(e.target.value); setPage(1); }} className="px-3 py-2 border border-gray-300 rounded-md">
          <option value="all">All availability</option>
          <option value="available">Available</option>
          <option value="busy">Busy</option>
          <option value="absent">Absent</option>
          <option value="offline">Offline</option>
        </select>
      </div>

      <div className="bg-white shadow rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-gray-200">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500">Name</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 hidden md:table-cell">Email</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 hidden lg:table-cell">Phone</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500">Role</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 hidden sm:table-cell">Availability</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500">Actions</th>
              </tr>
            </thead>
            <tbody className="bg-white divide-y divide-gray-200">
              {paginated.map((w) => {
                const roleClass = w.role === 'manager' ? 'bg-gray-200 text-gray-800' : w.role === 'admin' ? 'bg-[#1f1f1f] text-white' : 'bg-gray-100 text-gray-800';
                const statusDisplay = getWorkerStatusDisplay(w);
                return (
                  <tr key={w.id}>
                    <td className="px-6 py-3 text-sm font-medium text-gray-900">
                      {w.name}
                      <div className="md:hidden text-xs text-gray-500 mt-1">{w.email}</div>
                      <div className="sm:hidden mt-1">
                        <Badge text={statusDisplay.text} className={statusDisplay.className} />
                      </div>
                    </td>
                    <td className="px-6 py-3 text-sm text-gray-600 hidden md:table-cell">{w.email}</td>
                    <td className="px-6 py-3 text-sm text-gray-600 hidden lg:table-cell">{w.phone || '-'}</td>
                    <td className="px-6 py-3">
                      <Badge text={w.role} className={roleClass} />
                    </td>
                    <td className="px-6 py-3 hidden sm:table-cell">
                      <Badge text={statusDisplay.text} className={statusDisplay.className} />
                    </td>
                    <td className="px-6 py-3 text-sm">
                      <button onClick={() => openProfile(w)} className="text-[#1f1f1f] hover:text-black font-medium mr-3">View</button>
                      {canManage && (
                        <button onClick={() => handleEditOpen(w)} className="text-gray-600 hover:text-black font-medium mr-3">Edit</button>
                      )}
                    </td>
                  </tr>
                );
              })}
              {paginated.length === 0 && (
                <tr>
                  <td className="px-6 py-6 text-center text-gray-500" colSpan={6}>No workers found</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="flex items-center justify-between px-4 py-3">
          <div className="text-sm text-gray-600">Page {page} of {pages}</div>
          <div className="flex items-center gap-2">
            <select value={pageSize} onChange={(e) => { setPageSize(parseInt(e.target.value, 10)); setPage(1); }} className="px-2 py-1 border rounded">
              {pageSizeOptions.map((s) => (
                <option key={s} value={s}>{s}/page</option>
              ))}
            </select>
            <div className="flex items-center gap-1">
              <button disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))} className="px-2 py-1 border rounded">Prev</button>
              <button disabled={page >= pages} onClick={() => setPage((p) => Math.min(pages, p + 1))} className="px-2 py-1 border rounded">Next</button>
            </div>
          </div>
        </div>
      </div>

      {showCreate && (
        <div className="fixed inset-0 bg-gray-800 bg-opacity-50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-lg shadow-lg p-5 w-full max-w-2xl max-h-[90vh] overflow-y-auto">
            <WorkerForm value={form} onChange={setForm} onSubmit={handleCreate} onCancel={() => setShowCreate(false)} canEdit={canManage} isEdit={false} canToggleActive={false} title="Add Worker" submitting={submitting} />
          </div>
        </div>
      )}

      {showEdit && (
        <div className="fixed inset-0 bg-gray-800 bg-opacity-50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-lg shadow-lg p-5 w-full max-w-2xl max-h-[90vh] overflow-y-auto">
            <WorkerForm value={form} onChange={setForm} onSubmit={handleEdit} onCancel={() => setShowEdit(false)} canEdit={canManage} isEdit={true} canToggleActive={isAdmin} title="Edit Worker" submitting={submitting} />
          </div>
        </div>
      )}

      {profile && (
        <ProfilePanel
          worker={profile.worker}
          onClose={() => setProfile(null)}
          canEdit={canManage}
          canEnrollFingerprint={isAdmin}
          onEdit={(w) => handleEditOpen(w)}
          onEnrolled={async (workerId) => {
            await fetchWorkers();
            setProfile((prev) =>
              prev && prev.worker.id === workerId
                ? { ...prev, worker: { ...prev.worker, biometric_enrolled: true } }
                : prev
            );
          }}
          metrics={profile.metrics}
          assignments={profile.assignments}
          changeLog={changeLog.filter((c) => c.workerId === profile.worker.id)}
          schedule={profile.schedule}
        />
      )}
    </div>
  );
}