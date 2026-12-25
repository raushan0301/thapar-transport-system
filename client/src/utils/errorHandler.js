import toast from 'react-hot-toast';
import { accessToken, renewAccess } from '../services/session';

export const handleSupabaseError = (error, context = 'perform this action') => {

    // Permission denied (RLS policy)
    if (error.code === '42501') {
        const message = `You don't have permission to ${context}. Please contact your administrator.`;
        toast.error(message);
        return message;
    }

    // Row not found
    if (error.code === 'PGRST116') {
        const message = `The requested data was not found. It may have been deleted.`;
        toast.error(message);
        return message;
    }

    // Unique constraint violation
    if (error.code === '23505') {
        const message = `This record already exists. Please check your input.`;
        toast.error(message);
        return message;
    }

    // Foreign key violation
    if (error.code === '23503') {
        const message = `Cannot complete this action due to related data. Please try again.`;
        toast.error(message);
        return message;
    }

    // Network error
    if (error.message?.includes('Failed to fetch') || error.message?.includes('NetworkError')) {
        const message = 'Network error. Please check your internet connection and try again.';
        toast.error(message);
        return message;
    }

    // Timeout error
    if (error.message?.includes('timeout') || error.message?.includes('timed out')) {
        const message = 'Request timed out. Please try again.';
        toast.error(message);
        return message;
    }

    // Authentication error
    if (['PGRST301', 'PGRST303'].includes(error.code) || error.message?.includes('JWT')) {
        // Renewed here, so what was typed in the form is kept. If the sign-in has really
        // ended, AuthContext opens the login page.
        const message = 'Your sign-in had to be renewed. Please try again.';
        toast.error(message);
        accessToken().then((token) => token && renewAccess(token)).catch(() => {});
        return message;
    }

    // Generic error with helpful message
    const message = `Failed to ${context}. ${error.message || 'Please try again.'}`;
    toast.error(message);
    return message;
};

export const handleValidationErrors = (errors) => {
    const errorCount = Object.keys(errors).length;

    if (errorCount === 0) return;

    if (errorCount === 1) {
        const [, message] = Object.entries(errors)[0];
        toast.error(message);
    } else {
        toast.error(`Please fix ${errorCount} errors in the form`);
    }
};

export const showSuccess = (message) => {
    toast.success(message);
};

export const showInfo = (message) => {
    toast(message, {
        icon: 'ℹ️',
    });
};

export const showWarning = (message) => {
    toast(message, {
        icon: '⚠️',
        style: {
            background: '#f59e0b',
            color: '#fff',
        },
    });
};

export const withErrorHandling = async (asyncFn, successMessage, errorContext) => {
    try {
        const result = await asyncFn();
        if (successMessage) {
            showSuccess(successMessage);
        }
        return { data: result, error: null };
    } catch (error) {
        const errorMessage = handleSupabaseError(error, errorContext);
        return { data: null, error: errorMessage };
    }
};

export const getStatusLabel = (status) => {
    const labels = {
        pending_head: 'Pending Head Approval',
        pending_admin: 'Pending Admin Review',
        pending_registrar: 'Pending Registrar Approval',
        approved_awaiting_vehicle: 'Approved - Awaiting Vehicle',
        vehicle_assigned: 'Vehicle Assigned',
        in_progress: 'Trip Started',
        travel_completed: 'Awaiting Requester Confirmation',
        trip_disputed: 'Problem Reported',
        closed: 'Closed',
        rejected: 'Rejected',
    };

    return labels[status] || status;
};

export const formatError = (error) => {
    if (typeof error === 'string') return error;
    if (error?.message) return error.message;
    return 'An unexpected error occurred';
};

const errorHandler = {
    handleSupabaseError,
    handleValidationErrors,
    showSuccess,
    showInfo,
    showWarning,
    withErrorHandling,
    getStatusLabel,
    formatError,
};

export default errorHandler;
