import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Building, Plus, Edit, Search, AlertTriangle, CheckCircle, Users, EyeOff, Eye } from 'lucide-react';
import toast from 'react-hot-toast';
import DashboardLayout from '../../components/layout/DashboardLayout';
import Button from '../../components/common/Button';
import Input from '../../components/common/Input';
import Modal from '../../components/common/Modal';
import Loader from '../../components/common/Loader';
import { supabase } from '../../services/supabase';
import { getDepartmentsWithHeads, headIsUsable } from '../../services/departmentService';

const emptyForm = { code: '', name: '', head_id: '', is_active: true };

// Admin: the list of departments and the head each one's requests go to
const Departments = () => {
  const [departments, setDepartments] = useState([]);
  const [heads, setHeads] = useState([]);
  const [memberCounts, setMemberCounts] = useState({});
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [savingHeadFor, setSavingHeadFor] = useState(null);

  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const [deptResult, headResult, memberResult] = await Promise.all([
      getDepartmentsWithHeads(),
      supabase.from('users').select('id, full_name, email, department, is_active').eq('role', 'head').order('full_name'),
      supabase.from('users').select('department_id').not('department_id', 'is', null),
    ]);
    if (deptResult.error) toast.error('Could not load departments');
    setDepartments(deptResult.data);
    setHeads((headResult.data || []).filter((h) => h.is_active !== false));
    const counts = {};
    (memberResult.data || []).forEach(({ department_id: id }) => { counts[id] = (counts[id] || 0) + 1; });
    setMemberCounts(counts);
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return departments;
    return departments.filter((d) =>
      d.code.toLowerCase().includes(term) ||
      d.name.toLowerCase().includes(term) ||
      d.head?.full_name?.toLowerCase().includes(term));
  }, [departments, search]);

  const missingHeads = departments.filter((d) => d.is_active && !headIsUsable(d.head)).length;

  const saveHead = async (dept, headId) => {
    setSavingHeadFor(dept.id);
    const { error } = await supabase.from('departments').update({ head_id: headId || null }).eq('id', dept.id);
    setSavingHeadFor(null);
    if (error) {
      toast.error(error.message || 'Could not change the head');
      return;
    }
    const head = heads.find((h) => h.id === headId);
    toast.success(head
      ? `${head.full_name} is now Head of ${dept.code}. Requests waiting for approval moved to them.`
      : `${dept.code} has no head now. Its staff can't send requests until one is set.`);
    load();
  };

  const toggleActive = async (dept) => {
    const { error } = await supabase.from('departments').update({ is_active: !dept.is_active }).eq('id', dept.id);
    if (error) {
      toast.error(error.message || 'Could not update the department');
      return;
    }
    toast.success(dept.is_active
      ? `${dept.code} is hidden from the department list. People already in it keep it.`
      : `${dept.code} is shown in the department list again.`);
    load();
  };

  const openAdd = () => {
    setEditing(null);
    setForm(emptyForm);
    setShowModal(true);
  };

  const openEdit = (dept) => {
    setEditing(dept);
    setForm({ code: dept.code, name: dept.name, head_id: dept.head_id || '', is_active: dept.is_active });
    setShowModal(true);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    const code = form.code.trim().toUpperCase();
    const name = form.name.trim();
    if (!/^[A-Z0-9&-]{2,15}$/.test(code)) {
      toast.error('Short code: 2 to 15 letters or numbers, e.g. CSED');
      return;
    }
    if (name.length < 2) {
      toast.error('Enter the full department name');
      return;
    }
    setSaving(true);
    const row = { code, name, head_id: form.head_id || null, is_active: form.is_active };
    const { error } = editing
      ? await supabase.from('departments').update(row).eq('id', editing.id)
      : await supabase.from('departments').insert([row]);
    setSaving(false);
    if (error) {
      toast.error(error.code === '23505'
        ? 'A department with this code or name already exists'
        : (error.message || 'Could not save the department'));
      return;
    }
    toast.success(editing ? `${code} updated` : `${code} added`);
    setShowModal(false);
    load();
  };

  if (loading) {
    return (
      <DashboardLayout>
        <div className="flex justify-center items-center h-64"><Loader size="lg" /></div>
      </DashboardLayout>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-gray-50 to-gray-100">
      <DashboardLayout>
        <div className="mb-8 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div>
            <div className="flex items-center space-x-3 mb-1">
              <Building className="w-8 h-8 text-blue-600" strokeWidth={1.5} />
              <h1 className="text-4xl font-bold text-gray-900">Departments</h1>
            </div>
            <p className="text-gray-500">
              Staff choose their department from this list. Their requests go to the head set here.
            </p>
          </div>
          <Button variant="primary" icon={Plus} onClick={openAdd} className="whitespace-nowrap self-start md:self-auto">Add Department</Button>
        </div>

        {missingHeads > 0 && (
          <div className="mb-6 rounded-xl border border-amber-300 bg-amber-50 p-4 flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-600 flex-shrink-0 mt-0.5" />
            <p className="text-sm text-amber-800">
              <strong>{missingHeads}</strong> {missingHeads === 1 ? 'department has' : 'departments have'} no working head.
              Staff in {missingHeads === 1 ? 'it' : 'them'} can't send requests until you choose one.
              {heads.length === 0 && ' First make someone a Head in User Management.'}
            </p>
          </div>
        )}

        <div className="bg-white rounded-xl shadow-sm p-4 mb-6 border border-gray-200">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
            <input
              type="text"
              placeholder="Search by code, name or head..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
            />
          </div>
        </div>

        <div className="bg-white rounded-xl shadow-lg border border-gray-200 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-gray-50 border-b border-gray-200">
                <tr>
                  <th className="px-6 py-4 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Department</th>
                  <th className="px-6 py-4 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Head (approves requests)</th>
                  <th className="px-6 py-4 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Members</th>
                  <th className="px-6 py-4 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Status</th>
                  <th className="px-6 py-4 text-right text-xs font-medium text-gray-500 uppercase tracking-wider">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {visible.length === 0 ? (
                  <tr><td colSpan="5" className="px-6 py-12 text-center text-gray-400">No departments found</td></tr>
                ) : visible.map((d) => {
                  const headOk = headIsUsable(d.head);
                  const headGone = d.head_id && !headOk;
                  return (
                    <tr key={d.id} className={`hover:bg-gray-50 transition-colors ${d.is_active ? '' : 'opacity-60'}`}>
                      <td className="px-6 py-4">
                        <p className="font-semibold text-gray-900">{d.code}</p>
                        <p className="text-xs text-gray-500">{d.name}</p>
                      </td>
                      <td className="px-6 py-4">
                        <select
                          aria-label={`Head of ${d.code}`}
                          value={headOk ? d.head_id : ''}
                          disabled={savingHeadFor === d.id}
                          onChange={(e) => saveHead(d, e.target.value)}
                          className={`w-full min-w-[12rem] max-w-xs px-3 py-2 border rounded-lg text-sm bg-white ${headOk ? 'border-gray-300' : 'border-amber-400 bg-amber-50'}`}
                        >
                          <option value="">— No head —</option>
                          {heads.map((h) => (
                            <option key={h.id} value={h.id}>{h.full_name}{h.department ? ` (${h.department})` : ''}</option>
                          ))}
                        </select>
                        {headGone && (
                          <p className="text-[11px] text-amber-700 mt-1">
                            {d.head?.full_name || 'The previous head'} is no longer a Head. Choose a new one.
                          </p>
                        )}
                      </td>
                      <td className="px-6 py-4">
                        <span className="inline-flex items-center gap-1 text-sm text-gray-700">
                          <Users className="w-4 h-4 text-gray-400" /> {memberCounts[d.id] || 0}
                        </span>
                      </td>
                      <td className="px-6 py-4">
                        {!d.is_active ? (
                          <span className="inline-flex px-2 py-1 rounded-full text-[10px] font-bold bg-gray-100 text-gray-600">HIDDEN</span>
                        ) : headOk ? (
                          <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-[10px] font-bold whitespace-nowrap bg-green-100 text-green-700">
                            <CheckCircle className="w-3 h-3" /> READY
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-[10px] font-bold whitespace-nowrap bg-amber-100 text-amber-700">
                            <AlertTriangle className="w-3 h-3" /> NO HEAD
                          </span>
                        )}
                      </td>
                      <td className="px-6 py-4 text-right space-x-1 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openEdit(d)}
                          aria-label={`Edit ${d.code}`}
                          className="p-2 text-blue-600 hover:bg-blue-50 rounded-lg transition-colors inline-flex"
                        >
                          <Edit className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleActive(d)}
                          aria-label={d.is_active ? `Hide ${d.code}` : `Show ${d.code}`}
                          title={d.is_active ? 'Hide from the department list' : 'Show in the department list'}
                          className="p-2 text-gray-500 hover:bg-gray-100 rounded-lg transition-colors inline-flex"
                        >
                          {d.is_active ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </DashboardLayout>

      <Modal isOpen={showModal} onClose={() => setShowModal(false)} title={editing ? `Edit ${editing.code}` : 'Add Department'}>
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-3 gap-3">
            <Input
              label="Short code"
              value={form.code}
              onChange={(e) => setForm((p) => ({ ...p, code: e.target.value.toUpperCase() }))}
              placeholder="CSED"
              maxLength={15}
              required
            />
            <div className="col-span-2">
              <Input
                label="Full name"
                value={form.name}
                onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                placeholder="Computer Science & Engineering Department"
                required
              />
            </div>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Head (approves this department's requests)</label>
            <select
              value={form.head_id}
              onChange={(e) => setForm((p) => ({ ...p, head_id: e.target.value }))}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white"
            >
              <option value="">— No head yet —</option>
              {heads.map((h) => (
                <option key={h.id} value={h.id}>{h.full_name} — {h.email}</option>
              ))}
            </select>
            <p className="text-xs text-gray-500 mt-1">Only people with the Head role are listed. Promote someone in User Management first.</p>
          </div>
          <label className="flex items-center gap-2 text-sm text-gray-700">
            <input
              type="checkbox"
              checked={form.is_active}
              onChange={(e) => setForm((p) => ({ ...p, is_active: e.target.checked }))}
            />
            Show in the department list
          </label>
          <div className="flex justify-end space-x-3 pt-4 border-t border-gray-100">
            <Button variant="secondary" type="button" onClick={() => setShowModal(false)}>Cancel</Button>
            <Button variant="primary" type="submit" loading={saving} icon={editing ? Edit : Plus}>
              {editing ? 'Save Changes' : 'Add Department'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};

export default Departments;
