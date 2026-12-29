const express = require('express');
const router = express.Router();
const { supabaseAdmin } = require('../config/database');
const { optionalAuth, verifyToken } = require('../middleware/auth');
const { checkRole } = require('../middleware/roleCheck');
const logger = require('../utils/logger');
const { logEvent } = require('../services/auditLog');

// The same rules as the database, checked before a login is created
const EMAIL = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const PHONE = /^\+?[0-9]{10,15}$/;

// POST /api/v1/users — create a new user with pre-confirmed email
router.post('/', optionalAuth, async (req, res) => {
    let {
        email,
        password,
        full_name,
        role,
        department,
        department_id,
        designation,
        phone
    } = req.body;

    if (!email || !password || !full_name || !role) {
        return res.status(400).json({ success: false, message: 'Missing required fields' });
    }
    email = String(email).trim().toLowerCase();
    phone = String(phone || '').replace(/[\s()-]/g, '') || null;
    if (!EMAIL.test(email)) {
        return res.status(400).json({ success: false, message: 'Please enter a valid email address' });
    }
    if (phone && !PHONE.test(phone)) {
        return res.status(400).json({ success: false, message: 'Please enter a phone number with at least 10 digits' });
    }

    // Security check: Force role to 'user' unless logged in as admin
    if (role !== 'user' && req.profile?.role !== 'admin') {
        return res.status(403).json({ success: false, message: 'Unauthorized to assign elevated roles' });
    }

    if (!supabaseAdmin) {
        return res.status(500).json({ success: false, message: 'Admin client not configured' });
    }

    // Staff and heads belong to a department from the list. Someone signing up must
    // choose one; the Admin may leave it for the person to choose at first login.
    const isAdminCaller = req.profile?.role === 'admin';
    if (department_id) {
        const { data: dept } = await supabaseAdmin
            .from('departments').select('id, code, is_active').eq('id', department_id).maybeSingle();
        if (!dept || !dept.is_active) {
            return res.status(400).json({ success: false, message: 'Please choose a department from the list' });
        }
        department = dept.code;
    } else if (!isAdminCaller && ['user', 'head'].includes(role)) {
        return res.status(400).json({ success: false, message: 'Please choose your department' });
    }

    try {
        let authUser;

        // Step 1: Create user in Supabase Auth (Pre-confirmed)
        const { data: authData, error: authError } = await supabaseAdmin.auth.admin.createUser({
            email,
            password,
            email_confirm: true,
            user_metadata: {
                full_name,
                role,
                department,
                designation,
                phone
            }
        });

        if (authError) {
            // If user already exists in Auth, we try to recover their ID and UPDATE their password/metadata
            if (authError.message.includes('already been registered') || authError.status === 422) {

                // Overwriting an existing account resets its password, so it is an
                // admin-only recovery path. Self-registration must never reach it.
                if (req.profile?.role !== 'admin') {
                    return res.status(409).json({
                        success: false,
                        message: 'An account with this email already exists. Please log in or reset your password.'
                    });
                }

                // Fetch user by email to get their ID
                const { data: listData, error: listError } = await supabaseAdmin.auth.admin.listUsers();
                if (listError) throw listError;

                const existingUser = listData.users.find(u => u.email === email);
                if (!existingUser) {
                  throw new Error('User reported as existing but not found in list.');
                }

                // Update their password and metadata so the current attempt is authoritative
                const { data: updateData, error: updateError } = await supabaseAdmin.auth.admin.updateUserById(
                  existingUser.id,
                  { 
                    password: password, 
                    email_confirm: true,
                    user_metadata: {
                      full_name,
                      role,
                      department,
                      designation,
                      phone
                    }
                  }
                );
                
                if (updateError) throw updateError;
                
                authUser = updateData.user;

            } else {
                return res.status(500).json({ success: false, message: authError.message });
            }
        } else {
            authUser = authData.user;

        }

        // Step 2: Ensure user is also in the public.users table
        const { error: dbError } = await supabaseAdmin
            .from('users')
            .upsert([{
                id: authUser.id,
                email,
                full_name,
                role,
                department,
                ...(department_id ? { department_id } : {}),
                designation,
                phone,
                updated_at: new Date().toISOString()
            }]);

        if (dbError) {
            logger.error('Saving a new user failed:', dbError.message);
            // A login without a user record can neither sign in nor register again
            if (authData?.user) await supabaseAdmin.auth.admin.deleteUser(authData.user.id);
            return res.status(500).json({
                success: false,
                message: isAdminCaller ? `The user could not be saved: ${dbError.message}` : 'The account could not be created. Please try again.'
            });
        }

        // The database records an Admin's other changes itself; it can't see who asked for this one
        if (isAdminCaller) {
            await logEvent(supabaseAdmin, 'admin_change', 'users', authUser.id, {
                table: 'users', op: authData?.user ? 'INSERT' : 'REPLACE', name: full_name, role, by: req.profile.full_name || 'Admin',
            });
        }

        return res.status(201).json({
            success: true,
            message: 'User synchronized successfully',
            user: authUser
        });
    } catch (err) {
        return res.status(500).json({ success: false, message: err.message || 'Synchronization failed' });
    }
});

// DELETE /api/v1/users/:id — hard-delete a user from Supabase Auth + users table
router.delete('/:id', verifyToken, checkRole(['admin']), async (req, res) => {
    const { id } = req.params;

    if (!id) {
        return res.status(400).json({ success: false, message: 'User ID is required' });
    }

    if (!supabaseAdmin) {
        return res.status(500).json({ success: false, message: 'Admin client not configured (missing SUPABASE_SERVICE_ROLE_KEY)' });
    }

    try {
        const [{ data: person }, { count, error: countError }] = await Promise.all([
            supabaseAdmin.from('users').select('full_name').eq('id', id).maybeSingle(),
            supabaseAdmin.from('transport_requests').select('id', { count: 'exact', head: true }).eq('user_id', id),
        ]);
        if (countError) throw countError;
        // Their requests, with the trips and bills, are records that must stay
        if (count) {
            return res.status(409).json({
                success: false,
                message: `${person?.full_name || 'This person'} has ${count} request${count === 1 ? '' : 's'} in the records, so the account can't be deleted.`,
            });
        }

        // Step 1: Delete from Supabase Auth (this also cascades to users table if FK is set,
        // but we do it explicitly to be safe)
        const { error: authError } = await supabaseAdmin.auth.admin.deleteUser(id);

        if (authError) {
            return res.status(500).json({ success: false, message: authError.message });
        }

        // Step 2: Delete from custom users table (in case no cascade is set)
        const { error: dbError } = await supabaseAdmin
            .from('users')
            .delete()
            .eq('id', id);

        if (dbError) {
            // Auth user already deleted; log warning but don't fail
        }

        await logEvent(supabaseAdmin, 'admin_change', 'users', id, {
            table: 'users', op: 'DELETE', name: person?.full_name || null, by: req.profile.full_name || 'Admin',
        });

        return res.json({ success: true, message: 'User deleted successfully' });
    } catch (err) {
        return res.status(500).json({ success: false, message: err.message || 'Failed to delete user' });
    }
});

module.exports = router;
