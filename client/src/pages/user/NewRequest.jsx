import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import DashboardLayout from '../../components/layout/DashboardLayout';
import Input from '../../components/common/Input';
import Textarea from '../../components/common/Textarea';
import Button from '../../components/common/Button';
import { getMyDepartment, headIsUsable, DEPARTMENT_ROLES } from '../../services/departmentService';
import FileUpload from '../../components/forms/FileUpload';
import { useAuth } from '../../context/AuthContext';
import { createRequest } from '../../services/requestService';
import { linkAttachment } from '../../services/cloudinaryService';
import { validateTransportRequest } from '../../utils/validators';
import { handleSupabaseError, showSuccess } from '../../utils/errorHandler';
import { FileText, Send, Calendar, MapPin, Users, Info, User, Phone, Clock, AlertTriangle, Lock } from 'lucide-react';
import toast from 'react-hot-toast';
import { ROLES, firstStatusFor } from '../../utils/constants';
import TripLocationPicker from '../../components/maps/TripLocationPicker';
import JourneyOptions, { emptyJourney, journeyToFields, validateJourney } from '../../components/requests/JourneyOptions';
import { pinsToFields } from '../../utils/tripPins';
import JoinCarPicker from '../../components/requests/JoinCarPicker';

const NewRequest = () => {
  const navigate = useNavigate();
  const { profile } = useAuth();
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [errors, setErrors] = useState({});
  // uploadedFiles holds cloud file metadata returned from /upload/temp
  const [uploadedFiles, setUploadedFiles] = useState([]);
  // Pickup and destination pins on the map
  const [pins, setPins] = useState({ pickup: null, destination: null });
  const [journey, setJourney] = useState(emptyJourney);
  // A planned shared car the requester asks to join (a wish; the Admin adds it)
  const [joinTripId, setJoinTripId] = useState(null);
  const [formData, setFormData] = useState({
    department: profile?.department || '',
    designation: profile?.designation || '',
    date_of_visit: '',
    time_of_visit: '',
    place_of_visit: '',
    purpose: '',
    number_of_persons: 1,
    special_requirements: '',
    guest_name: '',
    guest_contact: '',
  });

  // The department head this request will be sent to (staff only)
  const needsHead = profile?.role === ROLES.USER;
  const [myDept, setMyDept] = useState(null);
  const [deptLoading, setDeptLoading] = useState(true);
  useEffect(() => {
    let cancelled = false;
    setDeptLoading(true);
    getMyDepartment(profile?.department_id).then(({ data }) => {
      if (cancelled) return;
      setMyDept(data);
      setDeptLoading(false);
    });
    return () => { cancelled = true; };
  }, [profile?.department_id]);
  const headReady = !needsHead || headIsUsable(myDept?.head);
  // Staff and heads use their locked department; the Admin and Registrar type an office
  const lockedDept = DEPARTMENT_ROLES.includes(profile?.role);

  useEffect(() => {
    if (profile) {
      setFormData((prev) => ({
        ...prev,
        department: profile.department || prev.department,
        designation: profile.designation || prev.designation,
      }));
    }
  }, [profile]);

  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
    if (errors[name]) setErrors((prev) => ({ ...prev, [name]: '' }));
  };


  const handleFileRemove = (index) => {
    setUploadedFiles(prev => prev.filter((_, i) => i !== index));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    if (needsHead && !headReady) {
      toast.error(`Your department${myDept ? ` (${myDept.code})` : ''} has no head set up yet. Please contact the transport office.`);
      return;
    }

    const validationErrors = validateTransportRequest(formData);

    if (!pins.pickup) validationErrors.pickup = 'Set the pickup point on the map';
    if (!pins.destination) validationErrors.destination = 'Set the destination on the map';
    Object.assign(validationErrors, validateJourney(journey, formData.date_of_visit, formData.time_of_visit));

    if (Object.keys(validationErrors).length > 0) {
      setErrors(validationErrors);
      toast.error('Please fix the errors in the form');
      return;
    }

    setLoading(true);
    try {
      const requestData = {
        user_id: profile.id,
        department: formData.department,
        designation: formData.designation,
        date_of_visit: formData.date_of_visit,
        time_of_visit: formData.time_of_visit,
        place_of_visit: formData.place_of_visit,
        purpose: formData.purpose + 
          (formData.guest_name || formData.guest_contact ? `\n\n[Guest Details]:\nName: ${formData.guest_name}\nContact: ${formData.guest_contact}` : '') +
          (formData.special_requirements ? `\n\n[Special Requirements]:\n${formData.special_requirements}` : ''),
        number_of_persons: parseInt(formData.number_of_persons),
        // The head is filled in by the database from the requester's department
        current_status: firstStatusFor(profile?.role),
        is_editable: true,
        ...pinsToFields(pins),
        ...journeyToFields(journey),
        ...(joinTripId && journey.share_ok !== false ? { join_trip_id: joinTripId } : {}),
      };

      const { data: request, error } = await createRequest(requestData);
      if (error) {
        handleSupabaseError(error, 'create your request');
        return;
      }

      // Step 2: Link pre-uploaded attachments to this request
      if (uploadedFiles.length > 0) {
        const linkToast = toast.loading(`Saving ${uploadedFiles.length} attachment(s)...`);
        try {
          await Promise.all(uploadedFiles.map(f => linkAttachment(request.id, f)));
          toast.dismiss(linkToast);
        } catch (linkErr) {
          toast.dismiss(linkToast);
          console.error('Link attachment error:', linkErr);
          // Don't block success — request was created
        }
      }

      showSuccess('Transport request submitted successfully!');
      navigate('/my-requests');
    } catch (error) {
      handleSupabaseError(error, 'submit your request');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-gray-50 to-gray-100">
      <DashboardLayout>
        <div className="max-w-4xl mx-auto">
          {/* Header */}
          <div className="mb-8 animate-slideDown">
            <div className="flex items-center space-x-3 mb-2">
              <FileText className="w-8 h-8 text-blue-600" strokeWidth={1.5} />
              <h1 className="text-4xl font-bold text-gray-900">New Transport Request</h1>
            </div>
            <p className="text-gray-600">Fill in the details to submit your transport request</p>
          </div>

          {/* Form Card */}
          <div className="bg-white rounded-xl shadow-lg border border-gray-200 p-8" style={{ animation: 'slideUp 0.6s ease-out' }}>
            <form onSubmit={handleSubmit} className="space-y-8">
              {/* Request Details Section */}
              <div>
                <div className="flex items-center space-x-2 mb-6">
                  <Info className="w-5 h-5 text-blue-600" strokeWidth={1.5} />
                  <h2 className="text-xl font-semibold text-gray-900">Request Details</h2>
                </div>
                {/* Main Details */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  {lockedDept ? (
                    <Input label="Department" name="department" value={formData.department} placeholder="Not set" disabled leftIcon={Lock} helperText="From your profile" error={errors.department} />
                  ) : (
                    <Input label="Department" name="department" value={formData.department} onChange={handleChange} placeholder="Your department or office" error={errors.department} required />
                  )}
                  <Input label="Designation" name="designation" value={formData.designation} onChange={handleChange} placeholder="Your designation" error={errors.designation} required />
                  <Input label="Date of Visit" type="date" name="date_of_visit" value={formData.date_of_visit} onChange={handleChange} error={errors.date_of_visit} min={new Date().toISOString().split('T')[0]} required leftIcon={Calendar} />
                  <Input label="Time of Visit" type="time" name="time_of_visit" value={formData.time_of_visit} onChange={handleChange} error={errors.time_of_visit} required leftIcon={Clock} />
                  <Input label="Place of Visit" name="place_of_visit" value={formData.place_of_visit} onChange={handleChange} placeholder="Destination" error={errors.place_of_visit} required leftIcon={MapPin} />
                  <Input label="Number of Persons" type="number" name="number_of_persons" value={formData.number_of_persons} onChange={handleChange} min="1" error={errors.number_of_persons} required leftIcon={Users} />
                </div>

                {/* Pickup and destination pins */}
                <div className="mt-6">
                  <TripLocationPicker
                    value={pins}
                    onChange={(next) => {
                      setPins(next);
                      setErrors((prev) => ({ ...prev, pickup: '', destination: '' }));
                    }}
                    errors={{ pickup: errors.pickup, destination: errors.destination }}
                  />
                </div>

                {/* Return journey and sharing */}
                <div className="mt-6">
                  <JourneyOptions
                    value={journey}
                    onChange={(next) => { setJourney(next); setErrors((prev) => ({ ...prev, return_date: '', return_time: '' })); }}
                    errors={{ return_date: errors.return_date, return_time: errors.return_time }}
                    outDate={formData.date_of_visit}
                    destination={pins.destination}
                  />
                </div>

                {/* A car already going this way */}
                <div className="mt-6">
                  <JoinCarPicker
                    date={formData.date_of_visit}
                    time={formData.time_of_visit}
                    pickup={pins.pickup}
                    destination={pins.destination}
                    persons={parseInt(formData.number_of_persons, 10) || 1}
                    shareOk={journey.share_ok !== false}
                    value={joinTripId}
                    onChange={setJoinTripId}
                  />
                </div>

                {/* Purpose and Special Requirements */}
                <div className="mt-6 space-y-6">
                  <Textarea label="Purpose of Visit" name="purpose" value={formData.purpose} onChange={handleChange} placeholder="Describe the purpose of your visit" rows={3} error={errors.purpose} required />
                  <Textarea label="Special Requirements (Optional)" name="special_requirements" value={formData.special_requirements} onChange={handleChange} placeholder="Any specific needs? (e.g. extra luggage, specific seating, accessibility)" rows={2} />
                </div>

                {/* Guest Details Section */}
                <div className="mt-8 pt-6 border-t border-gray-100">
                  <h3 className="text-sm font-bold text-gray-900 mb-4 flex items-center gap-2">
                    <User className="w-4 h-4 text-blue-600" />
                    GUEST DETAILS (OPTIONAL)
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <Input label="Guest Name" name="guest_name" value={formData.guest_name} onChange={handleChange} placeholder="e.g., Prof. John Doe" leftIcon={User} />
                    <Input label="Guest Contact No." name="guest_contact" value={formData.guest_contact} onChange={handleChange} placeholder="e.g., +91 98765 43210" leftIcon={Phone} />
                  </div>
                </div>
              </div>

              {/* Approval: sent automatically to the head of the requester's department */}
              {needsHead && (
                <div>
                  <div className="flex items-center space-x-2 mb-4">
                    <Users className="w-5 h-5 text-purple-600" strokeWidth={1.5} />
                    <h2 className="text-xl font-semibold text-gray-900">Approval</h2>
                  </div>
                  {deptLoading ? (
                    <p className="text-sm text-gray-500">Finding your department head…</p>
                  ) : headReady ? (
                    <div className="rounded-xl border border-purple-200 bg-purple-50 p-4">
                      <p className="text-sm text-gray-700">This request will go to</p>
                      <p className="text-lg font-semibold text-gray-900">{myDept.head.full_name}</p>
                      <p className="text-sm text-gray-600">Head of {myDept.code} — {myDept.name}</p>
                    </div>
                  ) : (
                    <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 flex items-start gap-3">
                      <AlertTriangle className="w-5 h-5 text-amber-600 flex-shrink-0 mt-0.5" />
                      <p className="text-sm text-amber-800">
                        Your department{myDept ? ` (${myDept.code})` : ''} has no head set up yet, so a request can't be sent.
                        Please contact the transport office.
                      </p>
                    </div>
                  )}
                </div>
              )}

              {/* File Upload */}
              <div>
                <div className="flex items-center space-x-2 mb-6">
                  <FileText className="w-5 h-5 text-green-600" strokeWidth={1.5} />
                  <h2 className="text-xl font-semibold text-gray-900">Attachments (Optional)</h2>
                </div>
                <FileUpload 
                  onUploadStart={() => setUploading(true)}
                  onUploadComplete={(fileData) => {
                    if (fileData) setUploadedFiles(prev => [...prev, fileData]);
                    setUploading(false);
                  }} 
                  onRemove={handleFileRemove}
                  uploadedFiles={uploadedFiles} 
                  disabled={loading}
                />
              </div>

              {/* Submit Buttons */}
              <div className="flex justify-end space-x-4 pt-6 border-t border-gray-200">
                <Button type="button" variant="secondary" onClick={() => navigate('/dashboard')}>Cancel</Button>
                <Button 
                  type="submit" 
                  variant="primary" 
                  loading={loading} 
                  disabled={uploading || (needsHead && (deptLoading || !headReady))} 
                  icon={Send}
                >
                  {uploading ? 'Uploading Files...' : 'Submit Request'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      </DashboardLayout>

      <style>{`
        @keyframes slideUp { from { opacity: 0; transform: translateY(30px); } to { opacity: 1; transform: translateY(0); } }
        @keyframes slideDown { from { opacity: 0; transform: translateY(-20px); } to { opacity: 1; transform: translateY(0); } }
      `}</style>
    </div>
  );
};

export default NewRequest;