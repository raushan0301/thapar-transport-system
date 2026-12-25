import React, { useEffect, useState } from 'react';
import { Building, Lock, LogOut, ShieldCheck, AlertTriangle } from 'lucide-react';
import toast from 'react-hot-toast';
import { useAuth } from '../../context/AuthContext';
import { supabase } from '../../services/supabase';
import { getDepartmentsWithHeads, headIsUsable } from '../../services/departmentService';
import Logo from '../common/Logo';

// Shown once, after login, to staff and heads who have not confirmed their department.
// Confirming locks it: from then on only the Admin can change it.
const ConfirmDepartment = () => {
  const { profile, refreshProfile, signOut, loggingOut } = useAuth();
  const [departments, setDepartments] = useState([]);
  const [loadingList, setLoadingList] = useState(true);
  const [departmentId, setDepartmentId] = useState(profile?.department_id || '');
  const [step, setStep] = useState('choose'); // choose → confirm
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    getDepartmentsWithHeads({ activeOnly: true }).then(({ data, error }) => {
      if (error) toast.error('Could not load the departments. Please refresh the page.');
      setDepartments(data);
      setLoadingList(false);
    });
  }, []);

  const chosen = departments.find((d) => d.id === departmentId);
  const isHead = profile?.role === 'head';

  const handleConfirm = async () => {
    if (!chosen) return;
    setSaving(true);
    try {
      const { error } = await supabase
        .from('users')
        .update({ department_id: chosen.id, department_locked_at: new Date().toISOString() })
        .eq('id', profile.id);
      if (error) throw error;
      await refreshProfile();
      toast.success(`Department set to ${chosen.code}`);
    } catch (err) {
      toast.error(err.message || 'Could not save your department. Please try again.');
      setStep('choose');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 via-white to-indigo-50 flex items-center justify-center p-4">
      <div className="w-full max-w-lg bg-white rounded-2xl shadow-xl border border-gray-200 p-8">
        <div className="flex items-center justify-between mb-6">
          <Logo />
          <button
            type="button"
            onClick={signOut}
            disabled={loggingOut}
            className="text-sm text-gray-500 hover:text-gray-800 inline-flex items-center gap-1"
          >
            <LogOut className="w-4 h-4" /> {loggingOut ? 'Signing out…' : 'Sign out'}
          </button>
        </div>

        <div className="flex items-center gap-3 mb-2">
          <Building className="w-7 h-7 text-blue-600" strokeWidth={1.5} />
          <h1 className="text-2xl font-bold text-gray-900">Your department</h1>
        </div>
        <p className="text-gray-600 mb-6">
          Welcome{profile?.full_name ? `, ${profile.full_name}` : ''}. Choose the department you belong to.
          {isHead
            ? ' This is the department you are listed under.'
            : ' Your transport requests will go to the head of this department for approval.'}
        </p>

        {step === 'choose' && (
          <>
            <label htmlFor="department" className="block text-sm font-bold text-gray-700 mb-2">Department</label>
            <select
              id="department"
              value={departmentId}
              onChange={(e) => setDepartmentId(e.target.value)}
              disabled={loadingList}
              className="w-full px-4 py-3 border-2 border-gray-200 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="">{loadingList ? 'Loading departments…' : 'Select your department'}</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>{d.code} — {d.name}</option>
              ))}
            </select>

            {chosen && !isHead && (
              headIsUsable(chosen.head) ? (
                <p className="mt-3 text-sm text-gray-600">
                  Requests go to <strong>{chosen.head.full_name}</strong>, Head of {chosen.code}.
                </p>
              ) : (
                <p className="mt-3 text-sm text-amber-700 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 mt-0.5 flex-shrink-0" />
                  {chosen.code} has no head set up yet. You can still choose it, but you can only send
                  requests once the transport office adds one.
                </p>
              )
            )}

            <button
              type="button"
              disabled={!chosen}
              onClick={() => setStep('confirm')}
              className="mt-6 w-full py-3 rounded-xl bg-blue-600 text-white font-semibold hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Continue
            </button>
          </>
        )}

        {step === 'confirm' && chosen && (
          <>
            <div className="rounded-xl border-2 border-blue-200 bg-blue-50 p-4 mb-4">
              <p className="text-xs uppercase tracking-wide text-blue-700 font-bold mb-1">You chose</p>
              <p className="text-lg font-semibold text-gray-900">{chosen.code}</p>
              <p className="text-sm text-gray-600">{chosen.name}</p>
            </div>
            <p className="text-sm text-gray-700 flex items-start gap-2 mb-6">
              <Lock className="w-4 h-4 mt-0.5 flex-shrink-0 text-amber-600" />
              Once you confirm, your department is locked. Only the Admin can change it later.
            </p>
            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => setStep('choose')}
                disabled={saving}
                className="flex-1 py-3 rounded-xl border-2 border-gray-200 text-gray-700 font-semibold hover:bg-gray-50"
              >
                Back
              </button>
              <button
                type="button"
                onClick={handleConfirm}
                disabled={saving}
                className="flex-1 py-3 rounded-xl bg-blue-600 text-white font-semibold hover:bg-blue-700 disabled:opacity-60 inline-flex items-center justify-center gap-2"
              >
                <ShieldCheck className="w-5 h-5" />
                {saving ? 'Saving…' : 'Confirm and lock'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export default ConfirmDepartment;
