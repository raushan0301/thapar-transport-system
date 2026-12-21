import { supabase } from './supabase';

// Roles that belong to a department and must confirm it once. Drivers, the Registrar
// and the Admin are not asked.
export const DEPARTMENT_ROLES = ['user', 'head'];

export const needsDepartment = (profile) =>
  !!profile && DEPARTMENT_ROLES.includes(profile.role) && !profile.department_locked_at;

// Active departments for a dropdown, A to Z by code. Works signed out (sign-up page).
export const getDepartments = async () => {
  const { data, error } = await supabase
    .from('departments')
    .select('id, code, name')
    .eq('is_active', true)
    .order('code', { ascending: true });
  return { data: data || [], error };
};

// Every department with its mapped head, for the Admin page and for routing previews
export const getDepartmentsWithHeads = async ({ activeOnly = false } = {}) => {
  let query = supabase
    .from('departments')
    .select('*, head:users!departments_head_id_fkey(id, full_name, email, role, is_active)')
    .order('code', { ascending: true });
  if (activeOnly) query = query.eq('is_active', true);
  const { data, error } = await query;
  return { data: data || [], error };
};

// The department of a signed-in user, with the head their requests go to
export const getMyDepartment = async (departmentId) => {
  if (!departmentId) return { data: null, error: null };
  const { data, error } = await supabase
    .from('departments')
    .select('id, code, name, is_active, head:users!departments_head_id_fkey(id, full_name, email, role, is_active)')
    .eq('id', departmentId)
    .maybeSingle();
  return { data, error };
};

// A mapped head who can approve: still a Head and still active
export const headIsUsable = (head) => !!head && head.role === 'head' && head.is_active !== false;

export const departmentLabel = (d) => (d ? `${d.code} — ${d.name}` : '');
