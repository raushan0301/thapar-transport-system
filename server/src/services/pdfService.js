const PDFDocument = require('pdfkit');
const { supabaseAdmin: db } = require('../config/database');
const { NotFoundError } = require('../utils/errorTypes');
const { stripDriverLog } = require('../utils/driverLog');

/**
 * Generate PDF for transport request
 * withAmount: the rate and the bill, which only the Admin may see
 */
const generateRequestPDF = async (requestId, { withAmount = false } = {}) => {
    // Fetch request details with all related data
    const { data: request, error } = await db
        .from('transport_requests')
        .select(`
      *,
      requester:users!transport_requests_user_id_fkey(full_name, email, department, designation),
      approvals(
        id,
        action,
        comment,
        approver_role,
        approved_at,
        approver:users!approvals_approver_id_fkey(full_name, role)
      )${withAmount ? ', bill:request_bills(rate_per_km, total_amount)' : ''}
    `)
        .eq('id', requestId)
        .maybeSingle();
    if (request) {
        // The head and vehicle have no direct link in the database; look them up by id
        const [{ data: head }, { data: vehicle }] = await Promise.all([
            request.head_id ? db.from('users').select('full_name, email').eq('id', request.head_id).maybeSingle() : { data: null },
            request.vehicle_id ? db.from('vehicles').select('vehicle_number, vehicle_type').eq('id', request.vehicle_id).maybeSingle() : { data: null },
        ]);
        request.head = head;
        request.vehicle = vehicle;
        request.approvals = (request.approvals || []).sort((a, b) => String(a.approved_at).localeCompare(String(b.approved_at)));
        request.rate_per_km = request.bill?.rate_per_km ?? null;
        request.total_amount = request.bill?.total_amount ?? null;
        if (!withAmount) {
            // The Admin's note about a finished trip: "Distance: 88 km, Total Amount: ₹880"
            request.approvals.forEach((a) => { a.comment = a.comment?.replace(/,? *Total Amount: *₹ *[\d.,]*\d/i, ''); });
        }
    }

    if (error || !request) {
        throw new NotFoundError('Transport request not found');
    }

    // Create PDF document
    const doc = new PDFDocument({ margin: 50 });

    // Helper function to add a line
    const addLine = (y) => {
        doc.moveTo(50, y).lineTo(550, y).stroke();
    };

    // Header
    doc.fontSize(20).font('Helvetica-Bold').text('THAPAR INSTITUTE OF ENGINEERING & TECHNOLOGY', {
        align: 'center'
    });
    doc.moveDown(0.5);
    doc.fontSize(16).text('Transport Request', { align: 'center' });
    doc.moveDown(1);

    addLine(doc.y);
    doc.moveDown(1);

    // Request Details
    doc.fontSize(14).font('Helvetica-Bold').text('Request Information');
    doc.moveDown(0.5);
    doc.fontSize(10).font('Helvetica');

    const startY = doc.y;
    doc.text(`Request Number: ${request.request_number}`, 50, startY);
    doc.text(`Status: ${request.current_status.replace(/_/g, ' ').toUpperCase()}`, 300, startY);

    doc.moveDown(0.5);
    doc.text(`Submitted On: ${request.submitted_at ? new Date(request.submitted_at).toLocaleDateString('en-IN') : 'N/A'}`);
    doc.text(`Department: ${request.department}`);
    doc.text(`Designation: ${request.designation}`);

    doc.moveDown(1);
    addLine(doc.y);
    doc.moveDown(1);

    // Requester Details
    doc.fontSize(14).font('Helvetica-Bold').text('Requester Details');
    doc.moveDown(0.5);
    doc.fontSize(10).font('Helvetica');
    doc.text(`Name: ${request.requester?.full_name || 'N/A'}`);
    doc.text(`Email: ${request.requester?.email || 'N/A'}`);

    doc.moveDown(1);
    addLine(doc.y);
    doc.moveDown(1);

    // Visit Details
    doc.fontSize(14).font('Helvetica-Bold').text('Visit Details');
    doc.moveDown(0.5);
    doc.fontSize(10).font('Helvetica');
    doc.text(`Date of Visit: ${new Date(request.date_of_visit).toLocaleDateString('en-IN')}`);
    doc.text(`Time of Visit: ${request.time_of_visit}`);
    doc.text(`Place of Visit: ${request.place_of_visit}`);
    doc.text(`Number of Persons: ${request.number_of_persons}`);
    doc.moveDown(0.5);
    doc.text('Purpose:', { continued: false });
    doc.moveDown(0.3);
    doc.text(stripDriverLog(request.purpose), { width: 500 });

    doc.moveDown(1);
    addLine(doc.y);
    doc.moveDown(1);

    // Head Approval
    doc.fontSize(14).font('Helvetica-Bold').text('Head Approval');
    doc.moveDown(0.5);
    doc.fontSize(10).font('Helvetica');
    doc.text(`Head Name: ${request.head?.full_name || request.custom_head_name || 'N/A'}`);
    doc.text(`Head Email: ${request.head?.email || request.custom_head_email || 'N/A'}`);

    // Vehicle Details (if assigned)
    if (request.vehicle) {
        doc.moveDown(1);
        addLine(doc.y);
        doc.moveDown(1);

        doc.fontSize(14).font('Helvetica-Bold').text('Vehicle Details');
        doc.moveDown(0.5);
        doc.fontSize(10).font('Helvetica');
        doc.text(`Vehicle Number: ${request.vehicle.vehicle_number}`);
        doc.text(`Vehicle Type: ${String(request.vehicle.vehicle_type || 'N/A').toUpperCase()}`);
        doc.text(`Driver Name: ${request.driver_name || 'N/A'}`);
        doc.text(`Driver Phone: ${request.driver_contact || 'N/A'}`);
    }

    // Travel Details (once the trip has run)
    if (request.closing_meter != null || request.total_amount != null) {
        doc.moveDown(1);
        addLine(doc.y);
        doc.moveDown(1);

        doc.fontSize(14).font('Helvetica-Bold').text('Travel Details');
        doc.moveDown(0.5);
        doc.fontSize(10).font('Helvetica');
        if (request.opening_meter != null) doc.text(`Opening Meter Reading: ${request.opening_meter} km`);
        if (request.closing_meter != null) doc.text(`Closing Meter Reading: ${request.closing_meter} km`);
        if (request.total_distance != null) doc.text(`Total Distance: ${request.total_distance} km`);
        if (request.rate_per_km != null) doc.text(`Rate per KM: ₹${request.rate_per_km}`);
        if (request.total_amount != null) {
            doc.moveDown(0.5);
            doc.fontSize(12).font('Helvetica-Bold');
            doc.text(`Total Amount: ₹${request.total_amount}`, { underline: true });
            doc.font('Helvetica');
        }
    }

    // Approval History
    if (request.approvals && request.approvals.length > 0) {
        doc.addPage();
        doc.fontSize(14).font('Helvetica-Bold').text('Approval History');
        doc.moveDown(0.5);

        request.approvals.forEach((approval, index) => {
            doc.fontSize(10).font('Helvetica');
            doc.text(`${index + 1}. ${approval.approver?.full_name || 'Unknown'} (${approval.approver_role || approval.approver?.role || 'N/A'})`);
            doc.text(`   Action: ${approval.action.toUpperCase()}`);
            doc.text(`   Date: ${approval.approved_at ? new Date(approval.approved_at).toLocaleString('en-IN') : 'N/A'}`);
            if (approval.comment) {
                doc.text(`   Comments: ${approval.comment}`);
            }
            doc.moveDown(0.5);
        });
    }

    // Footer
    doc.fontSize(8).font('Helvetica').text(
        `Generated on ${new Date().toLocaleString('en-IN')}`,
        50,
        doc.page.height - 50,
        { align: 'center' }
    );

    return doc;
};

/**
 * Generate PDF for travel details
 */
const generateTravelDetailsPDF = async (requestId) => {
    // Similar to above but focused on travel details
    // Implementation can be added based on specific requirements
    return generateRequestPDF(requestId);
};

module.exports = {
    generateRequestPDF,
    generateTravelDetailsPDF
};
