import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { XCircle } from 'lucide-react';
import Button from '../common/Button';
import Modal from '../common/Modal';
import { cancelRequest } from '../../services/sharedTripsApi';

// Until the car sets off. Our server checks it again.
const CAN_CANCEL = ['pending_head', 'pending_admin', 'pending_registrar', 'pending_vehicle', 'approved_awaiting_vehicle', 'vehicle_assigned'];

/** "Cancel Request", for the one who asked and for the Admin. Nothing is deleted. */
const CancelRequest = ({ request, isOwner, role, onDone }) => {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  if (!(isOwner || role === 'admin') || !CAN_CANCEL.includes(request.current_status)) return null;

  const cancel = async (e) => {
    e.preventDefault();
    if (!reason.trim()) return toast.error('Please write why it is cancelled');
    setBusy(true);
    try {
      toast.success((await cancelRequest(request.id, reason.trim())).message);
      setOpen(false);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
      onDone(); // also after a refusal: the request has probably moved on
    }
    return undefined;
  };

  return (
    <>
      <Button variant="secondary" icon={XCircle} onClick={() => setOpen(true)}>Cancel Request</Button>
      <Modal isOpen={open} onClose={() => !busy && setOpen(false)} title={`Cancel request ${request.request_number}?`} size="sm">
        <form onSubmit={cancel}>
          <p className="text-sm text-gray-700 mb-4">
            {request.current_status === 'vehicle_assigned' ? 'The driver and the Transport Office are told, and the seat is given back.' : 'It will not go on to the next step.'}
            {' '}The request stays in the records with its number. This can't be undone.
          </p>
          <label htmlFor="cancel-reason" className="block text-sm font-medium text-gray-700 mb-1">Reason</label>
          <textarea id="cancel-reason" rows={3} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus
            placeholder="For example: the meeting was postponed" className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-400 focus:outline-none" />
          <div className="mt-4 flex justify-end gap-3">
            <Button type="button" variant="secondary" onClick={() => setOpen(false)} disabled={busy}>Keep it</Button>
            <Button type="submit" variant="danger" loading={busy}>Cancel Request</Button>
          </div>
        </form>
      </Modal>
    </>
  );
};

export default CancelRequest;
