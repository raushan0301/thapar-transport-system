import React, { useCallback, useEffect, useState } from 'react';
import DashboardLayout from '../../components/layout/DashboardLayout';
import Button from '../../components/common/Button';
import Input from '../../components/common/Input';
import Loader from '../../components/common/Loader';
import { supabase } from '../../services/supabase';
import { money } from '../../utils/tripBill';
import { AlertTriangle, IndianRupee, RefreshCw, Save } from 'lucide-react';
import toast from 'react-hot-toast';

/** The rate per km, the only price in a bill: car meter distance × rate. */
const RateSettings = () => {
  const [saved, setSaved] = useState(null); // what the database has; without an id if nothing yet
  const [rate, setRate] = useState('');
  const [error, setError] = useState('');
  const [status, setStatus] = useState('loading'); // loading, ready or failed
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setStatus('loading');
    const { data, error: loadError } = await supabase.from('rate_settings')
      .select('id, per_km_rate').order('updated_at', { ascending: false }).limit(1).maybeSingle();
    if (loadError) {
      setStatus('failed');
      return;
    }
    const now = data || { per_km_rate: 10 }; // what the server uses until a rate is saved
    setSaved(now);
    setRate(String(now.per_km_rate));
    setError('');
    setStatus('ready');
  }, []);
  useEffect(() => { load(); }, [load]);

  const value = Number(rate);
  const changed = saved && (rate.trim() === '' || value !== Number(saved.per_km_rate));

  const save = async (e) => {
    e.preventDefault();
    if (!(value > 0)) {
      setError('Please enter a rate of more than ₹0');
      return;
    }
    setSaving(true);
    const row = { per_km_rate: value, updated_at: new Date().toISOString() };
    const table = supabase.from('rate_settings');
    const { data, error: saveError } = await (saved.id ? table.update(row).eq('id', saved.id) : table.insert([row])).select('id, per_km_rate');
    setSaving(false);
    if (saveError || !data?.length) {
      toast.error('The rate could not be saved. Please try again.');
      return;
    }
    setSaved(data[0]);
    setRate(String(data[0].per_km_rate));
    toast.success(`The rate is now ${money(data[0].per_km_rate)} per km`);
  };

  return (
    <DashboardLayout>
      <div className="max-w-3xl mx-auto">
        <div className="mb-8">
          <div className="flex items-center space-x-3 mb-2">
            <IndianRupee className="w-8 h-8 text-green-600" strokeWidth={1.5} />
            <h1 className="text-4xl font-bold text-gray-900">Rate Settings</h1>
          </div>
          <p className="text-gray-600">The price of one kilometre. A bill is the car meter distance × this rate.</p>
        </div>

        {status === 'loading' && <div className="flex justify-center items-center h-64"><Loader size="lg" /></div>}

        {status === 'failed' && (
          <div className="bg-red-50 border border-red-200 rounded-xl p-5 text-sm text-red-800 flex flex-wrap items-center gap-3">
            <AlertTriangle className="w-5 h-5 shrink-0" /> The rate could not be loaded.
            <Button variant="secondary" size="sm" icon={RefreshCw} onClick={load}>Try again</Button>
          </div>
        )}

        {status === 'ready' && (
          <>
            <form onSubmit={save} noValidate className="bg-white rounded-xl shadow-lg border border-gray-200 p-8">
              <Input
                label="Rate per km (₹)"
                type="number"
                name="per_km_rate"
                value={rate}
                onChange={(e) => { setRate(e.target.value); setError(''); }}
                min="0"
                step="0.01"
                leftIcon={IndianRupee}
                error={error}
                helperText={value > 0 ? `A trip of 100 km is billed ${money(100 * value)}` : 'Enter a rate of more than ₹0'}
              />
              <div className="mt-6 pt-6 border-t border-gray-200 flex flex-wrap items-center justify-end gap-4">
                {changed && <p className="text-sm text-amber-700 mr-auto">Not saved yet. The rate is still {money(saved.per_km_rate)} per km.</p>}
                <Button type="button" variant="secondary" onClick={() => { setRate(String(saved.per_km_rate)); setError(''); }} disabled={!changed || saving}>Cancel</Button>
                <Button type="submit" variant="primary" icon={Save} loading={saving} disabled={!changed}>{saving ? 'Saving...' : 'Save rate'}</Button>
              </div>
            </form>

            <div className="mt-6 bg-blue-50 border border-blue-200 rounded-xl p-4 text-sm text-blue-800 space-y-1">
              <p><strong>When a new rate counts:</strong> the rate is taken when the requester confirms the trip, so it also applies to requests that are already sent but not confirmed yet.</p>
              <p>Bills that are already confirmed keep their rate.</p>
              <p>When you settle a reported problem yourself, you can set the rate for that one trip.</p>
            </div>
          </>
        )}
      </div>
    </DashboardLayout>
  );
};

export default RateSettings;
