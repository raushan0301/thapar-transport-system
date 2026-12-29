import { supabase } from './supabase';
import { send } from './tripService';

// Fetch all requests for current user
export const getUserRequests = async (userId) => {
  try {
    const { data, error } = await supabase
      .from('transport_requests')
      .select(`
        *,
        head:users!transport_requests_head_id_fkey(id, full_name, email),
        approvals(*)
      `)
      .eq('user_id', userId)
      .order('created_at', { ascending: false });

    if (error) throw error;
    return { data, error: null };
  } catch (error) {
    return { data: null, error };
  }
};

// Fetch single request by ID
export const getRequestById = async (requestId) => {
  try {
    const { data, error } = await supabase
      .from('transport_requests')
      .select(`
        *,
        user:users!transport_requests_user_id_fkey(id, full_name, email, department, designation),
        head:users!transport_requests_head_id_fkey(id, full_name, email),
        vehicle:vehicles(id, vehicle_number, vehicle_type),
        approvals(
          *,
          approver:users(id, full_name, role)
        ),
        attachments(*),
        travel_details(*)
      `)
      .eq('id', requestId)
      .single();

    if (error) throw error;
    return { data, error: null };
  } catch (error) {
    return { data: null, error };
  }
};

// Create new transport request
export const createRequest = async (requestData) => {
  try {
    const { data, error } = await supabase
      .from('transport_requests')
      .insert([requestData])
      .select()
      .single();

    if (error) throw error;

    // Tell the department head the database sent it to
    if (data.current_status === 'pending_head' && data.head_id) {
      await createNotification({
        user_id: data.head_id,
        title: 'New Transport Request',
        message: `You have a new transport request (${data.request_number}) pending approval`,
        type: 'new_request',
        related_request_id: data.id,
      });
    }

    // Tell only whoever acts next: the Registrar, or the Admins once it needs a vehicle
    if (data.current_status === 'pending_registrar') {
      await notifyRegistrars({
        title: 'New Request for Approval',
        message: `A new transport request (${data.request_number}) is awaiting your approval.`,
        type: 'new_request',
        related_request_id: data.id,
      });
    } else if (data.current_status === 'approved_awaiting_vehicle') {
      await notifyAdmins({
        title: 'Vehicle Assignment Pending',
        message: `A new transport request (${data.request_number}) from the Registrar is ready for vehicle assignment.`,
        type: 'info',
        related_request_id: data.id,
      });
    }

    return { data, error: null };
  } catch (error) {
    return { data: null, error };
  }
};

/**
 * Approves or rejects a request, through our server: it checks that the request still waits for
 * this person, saves the decision and tells everyone. action: 'approved' or 'rejected'.
 * Throws with a message for people, for example when it was cancelled meanwhile.
 */
export const decideRequest = (requestId, action, comment) => send('POST', `/requests/${requestId}/decision`, { action, comment })
  .catch((err) => {
    // fetch gives a TypeError when there is no answer at all: nothing is lost, so it can be tried again
    throw err instanceof TypeError ? Object.assign(new Error('Could not reach the server. Check your connection and try again.'), { offline: true }) : err;
  });

// Update transport request
export const updateRequest = async (requestId, updateData) => {
  try {
    const { data, error } = await supabase
      .from('transport_requests')
      .update(updateData)
      .eq('id', requestId)
      .select()
      .single();

    if (error) throw error;
    return { data, error: null };
  } catch (error) {
    return { data: null, error };
  }
};

// Create notification helper
export const createNotification = async (notificationData) => {
  try {
    const { error } = await supabase
      .from('notifications')
      .insert([notificationData]);

    if (error) throw error;
  } catch (error) {
  }
};

// Notify all admins helper
export const notifyAdmins = async (notificationBase) => {
  try {
    // 1. Get all admin user IDs
    const { data: adminUsers, error: adminError } = await supabase
      .from('users')
      .select('id')
      .eq('role', 'admin');

    if (adminError) throw adminError;

    if (adminUsers && adminUsers.length > 0) {
      // 2. Create a notification for each admin
      const notifications = adminUsers.map((admin) => ({
        ...notificationBase,
        user_id: admin.id,
      }));

      const { error: notifyError } = await supabase
        .from('notifications')
        .insert(notifications);

      if (notifyError) throw notifyError;
    }
  } catch (error) {
  }
};

// Notify all registrars helper
export const notifyRegistrars = async (notificationBase) => {
  try {
    // 1. Get all registrar user IDs
    const { data: registrarUsers, error: regError } = await supabase
      .from('users')
      .select('id')
      .eq('role', 'registrar');

    if (regError) throw regError;

    if (registrarUsers && registrarUsers.length > 0) {
      // 2. Create a notification for each registrar
      const notifications = registrarUsers.map((reg) => ({
        ...notificationBase,
        user_id: reg.id,
      }));

      const { error: notifyError } = await supabase
        .from('notifications')
        .insert(notifications);

      if (notifyError) throw notifyError;
    }
  } catch (error) {
  }
};

// Upload attachment
export const uploadAttachment = async (requestId, file, userId) => {
  try {
    // Upload to Cloudinary (we'll implement this)
    // For now, just store file info
    const { data, error } = await supabase
      .from('attachments')
      .insert([{
        request_id: requestId,
        file_url: 'placeholder', // Will be Cloudinary URL
        file_name: file.name,
        file_type: file.type,
        file_size: file.size,
        uploaded_by: userId,
      }])
      .select()
      .single();

    if (error) throw error;
    return { data, error: null };
  } catch (error) {
    return { data: null, error };
  }
};