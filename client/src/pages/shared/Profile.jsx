import React, { useEffect, useState } from 'react';
import { AlertTriangle, Briefcase, Building, Camera, CreditCard, Mail, Phone, Save, Trash2, User } from 'lucide-react';
import toast from 'react-hot-toast';
import DashboardLayout from '../../components/layout/DashboardLayout';
import Avatar from '../../components/common/Avatar';
import Button from '../../components/common/Button';
import Input from '../../components/common/Input';
import ChangePassword from '../../components/auth/ChangePassword';
import { useAuth } from '../../context/AuthContext';
import { supabase } from '../../services/supabase';
import { removeProfilePhoto, saveProfilePhoto } from '../../services/cloudinaryService';
import { DEPARTMENT_ROLES, departmentLabel } from '../../services/departmentService';
import { istDay } from '../../utils/exportFile';
import { cleanPhone, formatDate, isValidPhone } from '../../utils/helpers';

const card = 'bg-white rounded-xl shadow-lg border border-gray-200 p-5 sm:p-8 mb-6';

const Photo = ({ profile, onChanged }) => {
  const [busy, setBusy] = useState(null); // 'save' or 'remove'

  const run = async (what, work, done) => {
    setBusy(what);
    try {
      await work();
      await onChanged();
      toast.success(done);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };
  const choose = (e) => {
    const [file] = e.target.files;
    e.target.value = ''; // so that the same photo can be chosen again
    if (!file) return;
    if (!file.type.startsWith('image/')) toast.error('Please choose a photo');
    else run('save', () => saveProfilePhoto(file), 'Your photo is saved');
  };

  return (
    <div className="flex flex-col items-center gap-2 shrink-0">
      <div className={busy ? 'opacity-50' : ''}><Avatar name={profile.full_name} src={profile.avatar_url} size="2xl" /></div>
      <label className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold text-blue-700 bg-blue-50 focus-within:ring-2 focus-within:ring-blue-500 ${busy ? 'opacity-50' : 'hover:bg-blue-100 cursor-pointer'}`}>
        <Camera className="w-4 h-4" />{busy === 'save' ? 'Saving…' : profile.avatar_url ? 'Change photo' : 'Add photo'}
        <input type="file" accept="image/*" onChange={choose} disabled={!!busy} className="sr-only" />
      </label>
      {profile.avatar_url && (
        <button type="button" onClick={() => run('remove', removeProfilePhoto, 'Your photo is removed')} disabled={!!busy}
          className="inline-flex items-center gap-1.5 text-sm text-gray-600 hover:text-red-700 disabled:opacity-50">
          <Trash2 className="w-4 h-4" />{busy === 'remove' ? 'Removing…' : 'Remove'}
        </button>
      )}
    </div>
  );
};

/** The driver's licence, as the Transport Office has it. */
const Licence = ({ userId }) => {
  const [driver, setDriver] = useState(undefined); // null: not in the drivers list
  useEffect(() => {
    let alive = true;
    supabase.from('drivers').select('license_number, license_expiry, notes').eq('user_id', userId).maybeSingle()
      .then(({ data, error }) => { if (alive && !error) setDriver(data); });
    return () => { alive = false; };
  }, [userId]);
  if (driver === undefined) return null;

  const days = driver?.license_expiry ? Math.round((Date.parse(driver.license_expiry) - Date.parse(istDay())) / 86400000) : null;
  return (
    <section className={card}>
      <h2 className="text-xl font-bold text-gray-900 flex items-center gap-2 mb-4"><CreditCard className="w-6 h-6 text-blue-600" />My driving licence</h2>
      {!driver ? <p className="text-gray-700">You are not in the drivers list yet. Please call the Transport Office.</p> : (
        <>
          {days !== null && days <= 30 && (
            <p className={`mb-4 flex items-start gap-2 rounded-lg border p-3 font-semibold ${days < 0 ? 'bg-red-50 border-red-200 text-red-800' : 'bg-amber-50 border-amber-200 text-amber-900'}`}>
              <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
              {days < 0 ? 'Your licence has expired. Please call the Transport Office.' : days === 0 ? 'Your licence ends today.' : `Your licence ends in ${days} day${days === 1 ? '' : 's'}.`}
            </p>
          )}
          <dl className="grid sm:grid-cols-2 gap-4">
            <div><dt className="text-sm text-gray-600">Licence number</dt><dd className="text-lg font-bold text-gray-900">{driver.license_number || 'Not set'}</dd></div>
            <div><dt className="text-sm text-gray-600">Valid until</dt><dd className="text-lg font-bold text-gray-900">{driver.license_expiry ? formatDate(driver.license_expiry) : 'Not set'}</dd></div>
          </dl>
          {driver.notes && <p className="mt-4 rounded-lg bg-gray-50 border border-gray-200 p-3 text-gray-800">Note from the Transport Office: {driver.notes}</p>}
          <p className="mt-4 text-sm text-gray-600">Is something wrong here? The Transport Office can correct it.</p>
        </>
      )}
    </section>
  );
};

/** For a head: the departments whose requests come to them. */
const HeadOf = ({ userId }) => {
  const [departments, setDepartments] = useState(null);
  useEffect(() => {
    let alive = true;
    supabase.from('departments').select('id, code, name').eq('head_id', userId).eq('is_active', true).order('code')
      .then(({ data }) => { if (alive) setDepartments(data); });
    return () => { alive = false; };
  }, [userId]);
  if (!departments) return null;
  return (
    <div className="rounded-lg bg-gray-50 border border-gray-200 p-4 mb-4">
      <p className="text-sm font-medium text-gray-700">You approve the requests of</p>
      {departments.length
        ? <ul className="mt-1 text-gray-900 font-semibold">{departments.map((d) => <li key={d.id}>{departmentLabel(d)}</li>)}</ul>
        : <p className="mt-1 text-gray-900">No department yet. The Admin can set this.</p>}
    </div>
  );
};

/** My Profile, the same page for every role. */
const Profile = () => {
  const { profile, refreshProfile } = useAuth();
  const [edits, setEdits] = useState({}); // only what was typed, so a reload in the background can't undo it
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);

  if (!profile) return <DashboardLayout />;
  const isDriver = profile.role === 'driver';
  const value = (name) => edits[name] ?? profile[name] ?? '';
  const changes = Object.fromEntries(Object.entries(edits).filter(([name, v]) => v !== (profile[name] ?? '')));
  const changed = Object.keys(changes).length > 0;
  const field = (name) => ({
    name, value: value(name), error: errors[name], disabled: saving,
    onChange: (e) => { setEdits((now) => ({ ...now, [name]: e.target.value })); setErrors((now) => ({ ...now, [name]: '' })); },
  });

  const save = async (e) => {
    e.preventDefault();
    const wrong = {};
    if (!value('full_name').trim()) wrong.full_name = 'Please enter your name';
    if (!isValidPhone(value('phone'))) wrong.phone = 'Please enter a phone number with at least 10 digits';
    setErrors(wrong);
    if (Object.keys(wrong).length) return;

    setSaving(true);
    try {
      const { data, error } = await supabase.from('users').update({
        full_name: value('full_name').trim(), phone: cleanPhone(value('phone')),
        ...(isDriver ? {} : { designation: value('designation').trim() || null }),
      }).eq('id', profile.id).select('id');
      if (error || !data?.length) throw error || new Error('not saved');
      await refreshProfile();
      setEdits({});
      toast.success('Your profile is saved');
    } catch {
      toast.error('Your profile could not be saved. Check your connection and try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <DashboardLayout>
      <div className="max-w-3xl mx-auto">
        <div className="mb-6">
          <h1 className="text-4xl font-bold text-gray-900 flex items-center gap-3"><User className="w-8 h-8 text-blue-600" strokeWidth={1.5} />My Profile</h1>
        </div>

        <form onSubmit={save} noValidate className={card}>
          <div className="flex flex-col sm:flex-row items-center gap-6 mb-6 pb-6 border-b border-gray-200">
            <Photo profile={profile} onChanged={refreshProfile} />
            <div className="text-center sm:text-left min-w-0">
              <h2 className="text-2xl font-bold text-gray-900 break-words">{profile.full_name}</h2>
              <p className="text-gray-600 capitalize">{profile.role}</p>
            </div>
          </div>

          {profile.role === 'head' && <HeadOf userId={profile.id} />}
          <Input label="Name" leftIcon={User} autoComplete="name" required {...field('full_name')} />
          <Input label="Phone number" type="tel" inputMode="tel" leftIcon={Phone} autoComplete="tel" required
            helperText={isDriver ? 'Requesters call you on this number' : 'The driver calls you on this number'} {...field('phone')} />
          {!isDriver && <Input label="Designation" leftIcon={Briefcase} {...field('designation')} />}
          {DEPARTMENT_ROLES.includes(profile.role) && (
            <Input label="Department" name="department" value={profile.department || 'Not set'} leftIcon={Building} disabled readOnly helperText="Only the Admin can change it" />
          )}
          <Input label="Email" type="email" name="email" value={profile.email || ''} leftIcon={Mail} disabled readOnly helperText="You sign in with this email. It can't be changed here." />

          <div className="mt-6 flex flex-wrap items-center justify-end gap-3">
            {changed && <p className="text-sm text-amber-700 mr-auto">Not saved yet</p>}
            <Button type="button" variant="secondary" onClick={() => { setEdits({}); setErrors({}); }} disabled={!changed || saving}>Cancel</Button>
            <Button type="submit" variant="primary" icon={Save} loading={saving} disabled={!changed}>{saving ? 'Saving...' : 'Save'}</Button>
          </div>
        </form>

        {isDriver && <Licence userId={profile.id} />}
        <section className={card}><ChangePassword email={profile.email} /></section>
      </div>
    </DashboardLayout>
  );
};

export default Profile;
