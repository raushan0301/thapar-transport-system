const { supabase } = require('../config/database');
const { ApiError } = require('../utils/errorTypes');

// Reads the user id a token claims, without checking it. Never trust this on its own.
const claimedUserId = (token) => {
    try {
        return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).sub || null;
    } catch {
        return null;
    }
};

/**
 * Middleware to verify Supabase JWT token
 */
const verifyToken = async (req, res, next) => {
    // Already verified by an earlier middleware on this same request
    if (req.user && req.profile) return next();

    try {
        const authHeader = req.headers.authorization;

        if (!authHeader || !authHeader.startsWith('Bearer ')) {
            throw new ApiError(401, 'No token provided');
        }

        const token = authHeader.substring(7); // Remove 'Bearer ' prefix

        // Use Admin client if available to bypass RLS
        const db = require('../config/database').supabaseAdmin || supabase;
        const loadProfile = (id) => db.from('users').select('*').eq('id', id).single();

        // Verify the token with Supabase, loading the profile at the same time to save a
        // round trip. The profile is only used once the token is proven to be that user's.
        const claimedId = claimedUserId(token);
        const [{ data: { user }, error }, claimedProfile] = await Promise.all([
            supabase.auth.getUser(token),
            claimedId ? loadProfile(claimedId) : null
        ]);

        if (error || !user) {
            // Log the detailed error from Supabase for debugging
            require('../utils/logger').error('Supabase Auth Error:', {
                error: error?.message || 'No user found',
                tokenPrefix: token.substring(0, 10) + '...'
            });
            throw new ApiError(401, 'Invalid or expired token');
        }

        const { data: profile, error: profileError } =
            claimedProfile && claimedId === user.id ? claimedProfile : await loadProfile(user.id);

        if (profileError || !profile) {
            // Log specifically for debugging
            require('../utils/logger').error(`Auth Error: Profile not found for user ${user.id}. Ensure user exists in 'users' table.`);
            throw new ApiError(404, `User profile not found in database for ID: ${user.id}`);
        }

        // Attach user and profile to request
        req.user = user;
        req.profile = profile;
        req.token = token;

        next();
    } catch (error) {
        next(error);
    }
};

/**
 * Optional auth - doesn't fail if no token
 */
const optionalAuth = async (req, res, next) => {
    try {
        const authHeader = req.headers.authorization;

        if (authHeader && authHeader.startsWith('Bearer ')) {
            const token = authHeader.substring(7);
            const { data: { user } } = await supabase.auth.getUser(token);

            if (user) {
                const { data: profile } = await supabase
                    .from('users')
                    .select('*')
                    .eq('id', user.id)
                    .single();

                req.user = user;
                req.profile = profile;
                req.token = token;
            }
        }

        next();
    } catch (error) {
        // Don't fail, just continue without auth
        next();
    }
};

module.exports = {
    verifyToken,
    optionalAuth
};
