import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { KeyRound, Lock } from 'lucide-react';
import toast from 'react-hot-toast';
import Button from '../common/Button';
import Input from '../common/Input';
import Logo from '../common/Logo';
import Credits from '../layout/Credits';
import { useAuth } from '../../context/AuthContext';
import { supabase } from '../../services/supabase';
import { MIN_PASSWORD } from '../../utils/constants';

/**
 * After the link in the "Forgot password" email. The link signs the person in, and this is all
 * they see until they have chosen a new password (or gone away): they don't know the old one.
 */
const SetNewPassword = () => {
  const { user, signOut, loggingOut, passwordIsSet } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ next: '', again: '' });
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const field = (name) => ({
    name: `password_${name}`, value: form[name], error: errors[name], disabled: busy,
    onChange: (e) => { setForm((f) => ({ ...f, [name]: e.target.value })); setErrors((x) => ({ ...x, [name]: '' })); },
  });

  const save = async (e) => {
    e.preventDefault();
    const wrong = {};
    if (form.next.length < MIN_PASSWORD) wrong.next = `Please choose at least ${MIN_PASSWORD} letters or numbers`;
    if (form.again !== form.next) wrong.again = 'This is not the same as the new password';
    setErrors(wrong);
    if (Object.keys(wrong).length) return;

    setBusy(true);
    const { error } = await supabase.auth.updateUser({ password: form.next });
    setBusy(false);
    if (error?.code === 'weak_password') setErrors({ next: 'This password is too easy to guess. Please choose another one.' });
    else if (error?.code === 'same_password') setErrors({ next: 'This is your old password. Please choose another one.' });
    else if (error) {
      const ended = error.name === 'AuthSessionMissingError' || [401, 403].includes(error.status);
      toast.error(ended ? 'This link has ended. Please ask for a new one.' : 'The password could not be saved. Check your connection and try again.', { duration: 6000 });
    } else {
      passwordIsSet();
      navigate('/dashboard', { replace: true });
      toast.success('Your new password is saved. Use it the next time you sign in.', { duration: 6000 });
    }
  };
  const leave = async () => { if (await signOut()) navigate('/', { replace: true }); };

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col items-center justify-center p-4">
      <div className="mb-6"><Logo /></div>
      <div className="bg-white rounded-2xl shadow-lg p-8 w-full max-w-md border border-gray-200">
        <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2"><KeyRound className="w-6 h-6 text-blue-600" />Choose a new password</h1>
        <p className="text-gray-600 mb-6">For <strong>{user?.email}</strong></p>
        <form onSubmit={save} noValidate>
          <input type="email" name="username" value={user?.email || ''} autoComplete="username" readOnly hidden />
          <Input label="New password" type="password" leftIcon={Lock} autoComplete="new-password" helperText={`At least ${MIN_PASSWORD} letters or numbers`} {...field('next')} />
          <Input label="New password again" type="password" leftIcon={Lock} autoComplete="new-password" {...field('again')} />
          <Button type="submit" variant="primary" fullWidth loading={busy}>Save new password</Button>
        </form>
        <button type="button" onClick={leave} disabled={busy || loggingOut} className="mt-4 w-full text-sm font-medium text-gray-600 hover:text-gray-900">Cancel and go to the home page</button>
      </div>
      <Credits className="mt-8" />
    </div>
  );
};

export default SetNewPassword;
