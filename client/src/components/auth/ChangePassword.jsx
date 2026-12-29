import React, { useState } from 'react';
import { KeyRound, Lock } from 'lucide-react';
import toast from 'react-hot-toast';
import Button from '../common/Button';
import Input from '../common/Input';
import { supabase } from '../../services/supabase';
import { MIN_PASSWORD as MIN } from '../../utils/constants';

const EMPTY = { current: '', next: '', again: '' };

/** Someone who is signed in chooses a new password. */
const ChangePassword = ({ email }) => {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);

  const close = () => { setOpen(false); setForm(EMPTY); setErrors({}); };
  const field = (name) => ({
    name: `password_${name}`, value: form[name], error: errors[name], disabled: busy,
    onChange: (e) => { setForm((f) => ({ ...f, [name]: e.target.value })); setErrors((x) => ({ ...x, [name]: '' })); },
  });

  const change = async (e) => {
    e.preventDefault();
    const wrong = {};
    if (!form.current) wrong.current = 'Please enter the password you use now';
    if (form.next.length < MIN) wrong.next = `Please choose at least ${MIN} letters or numbers`;
    else if (form.next === form.current) wrong.next = 'This is your old password. Please choose another one.';
    if (form.again !== form.next) wrong.again = 'This is not the same as the new password';
    setErrors(wrong);
    if (Object.keys(wrong).length) return;

    setBusy(true);
    try {
      // Signing in again checks the old password. If it is wrong, the person stays signed in as before.
      const { error: signInError } = await supabase.auth.signInWithPassword({ email, password: form.current });
      if (signInError?.code === 'invalid_credentials') {
        setErrors({ current: 'This password is not right' });
        return;
      }
      if (signInError) throw signInError;
      const { error } = await supabase.auth.updateUser({ password: form.next, current_password: form.current });
      if (error?.code === 'weak_password') {
        setErrors({ next: 'This password is too easy to guess. Please choose another one.' });
        return;
      }
      if (error) throw error;
      close();
      toast.success('Your new password is saved. Use it the next time you sign in.', { duration: 6000 });
    } catch (err) {
      toast.error(err.status === 429 ? 'Too many tries. Please wait a few minutes.' : 'The password could not be changed. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-bold text-gray-900 flex items-center gap-2"><KeyRound className="w-6 h-6 text-blue-600" />Password</h2>
        {!open && <Button type="button" variant="secondary" onClick={() => setOpen(true)}>Change password</Button>}
      </div>
      {open && (
        <form onSubmit={change} noValidate className="mt-4">
          <input type="email" name="username" value={email || ''} autoComplete="username" readOnly hidden />
          <Input label="Password you use now" type="password" leftIcon={Lock} autoComplete="current-password" {...field('current')} />
          <Input label="New password" type="password" leftIcon={Lock} autoComplete="new-password" helperText={`At least ${MIN} letters or numbers`} {...field('next')} />
          <Input label="New password again" type="password" leftIcon={Lock} autoComplete="new-password" {...field('again')} />
          <p className="text-sm text-gray-600">You stay signed in here. On your other devices you sign in again with the new password.</p>
          <div className="mt-4 flex justify-end gap-3">
            <Button type="button" variant="secondary" onClick={close} disabled={busy}>Cancel</Button>
            <Button type="submit" variant="primary" loading={busy}>{busy ? 'Saving...' : 'Save new password'}</Button>
          </div>
        </form>
      )}
    </>
  );
};

export default ChangePassword;
