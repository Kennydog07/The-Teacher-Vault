// apply-for-booking.js
// Authenticated teacher applies for a booking → emails school with teacher profile card

const { createClient } = require("@supabase/supabase-js");
const { Resend } = require("resend");

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);
const resend = new Resend(process.env.RESEND_API_KEY);

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") {
    return { statusCode: 405, body: "Method Not Allowed" };
  }

  // Verify teacher is authenticated
  const authHeader = event.headers.authorization;
  if (!authHeader?.startsWith("Bearer ")) {
    return { statusCode: 401, body: JSON.stringify({ error: "Unauthorised" }) };
  }

  const token = authHeader.split(" ")[1];
  const { data: { user }, error: authError } = await supabase.auth.getUser(token);

  if (authError || !user) {
    return { statusCode: 401, body: JSON.stringify({ error: "Invalid token" }) };
  }

  try {
    const { booking_id, message } = JSON.parse(event.body);

    if (!booking_id) {
      return {
        statusCode: 400,
        body: JSON.stringify({ error: "booking_id is required" }),
      };
    }

    // Get teacher profile
    const { data: teacher, error: teacherError } = await supabase
      .from("teachers")
      .select("*")
      .eq("auth_id", user.id)
      .single();

    if (teacherError || !teacher) {
      return {
        statusCode: 404,
        body: JSON.stringify({ error: "Teacher profile not found" }),
      };
    }

    // Check teacher is active
    if (!teacher.is_active) {
      return {
        statusCode: 403,
        body: JSON.stringify({
          error: "Your profile must be active to apply. Ensure your subscription is active and DBS is verified.",
        }),
      };
    }

    // Get booking details
    const { data: booking, error: bookingError } = await supabase
      .from("bookings")
      .select("*")
      .eq("id", booking_id)
      .eq("status", "open")
      .single();

    if (bookingError || !booking) {
      return {
        statusCode: 404,
        body: JSON.stringify({ error: "Booking not found or no longer available" }),
      };
    }

    // Check not already applied
    const { data: existing } = await supabase
      .from("applications")
      .select("id")
      .eq("booking_id", booking_id)
      .eq("teacher_id", teacher.id)
      .single();

    if (existing) {
      return {
        statusCode: 409,
        body: JSON.stringify({ error: "You have already applied for this booking" }),
      };
    }

    // Insert application
    const { data: application, error: appError } = await supabase
      .from("applications")
      .insert({
        booking_id,
        teacher_id: teacher.id,
        message,
        status: "pending",
      })
      .select()
      .single();

    if (appError) throw appError;

    // Format teacher details for email
    const dayRateFormatted = teacher.day_rate
      ? `£${(teacher.day_rate / 100).toFixed(0)}/day`
      : "Day rate on request";

    const starRating =
      teacher.average_rating > 0
        ? "⭐".repeat(Math.round(teacher.average_rating)) +
          ` (${teacher.average_rating.toFixed(1)} from ${teacher.total_bookings} bookings)`
        : "New to The Teacher Vault";

    const managementUrl = `${process.env.SITE_URL}/manage-booking?token=${booking.management_token}`;

    // Email school with teacher profile card
    await resend.emails.send({
      from: "The Teacher Vault <noreply@theteachervault.co.uk>",
      to: booking.contact_email,
      subject: `New application — ${teacher.full_name} for your ${booking.subject} cover`,
      html: `
        <div style="font-family: Inter, sans-serif; max-width: 600px; margin: 0 auto; background: #fff;">
          <div style="background: #1a2e1a; padding: 24px; text-align: center;">
            <h1 style="color: #fff; margin: 0; font-size: 22px;">New Application Received 📋</h1>
          </div>
          <div style="padding: 32px 24px;">
            <p style="color: #374151;">Hi ${booking.contact_name},</p>
            <p style="color: #374151;">A teacher has applied for your <strong>${booking.subject} (${booking.key_stage})</strong> cover on <strong>${new Date(booking.booking_date).toLocaleDateString("en-GB", { weekday: "long", year: "numeric", month: "long", day: "numeric" })}</strong>.</p>

            <!-- Teacher Profile Card -->
            <div style="background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 8px; padding: 24px; margin: 24px 0;">
              <h2 style="margin: 0 0 4px; color: #111827; font-size: 20px;">${teacher.full_name}</h2>
              <p style="margin: 0 0 16px; color: #6b7280; font-size: 14px;">${teacher.postcode} · ${starRating}</p>
              
              <table style="width: 100%; border-collapse: collapse; font-size: 14px;">
                <tr>
                  <td style="padding: 6px 0; color: #6b7280; width: 40%;">Day Rate</td>
                  <td style="padding: 6px 0; font-weight: 600; color: #111827;">${dayRateFormatted}</td>
                </tr>
                <tr>
                  <td style="padding: 6px 0; color: #6b7280;">QTS Status</td>
                  <td style="padding: 6px 0; font-weight: 600; color: ${teacher.has_qts ? "#059669" : "#374151"};">
                    ${teacher.has_qts ? "✓ Qualified Teacher Status" : "Unqualified / Other"}
                  </td>
                </tr>
                <tr>
                  <td style="padding: 6px 0; color: #6b7280;">DBS Check</td>
                  <td style="padding: 6px 0; font-weight: 600; color: #059669;">✓ Enhanced DBS Verified</td>
                </tr>
                <tr>
                  <td style="padding: 6px 0; color: #6b7280;">Key Stages</td>
                  <td style="padding: 6px 0; color: #111827;">${(teacher.key_stages || []).join(", ")}</td>
                </tr>
                <tr>
                  <td style="padding: 6px 0; color: #6b7280;">Subjects</td>
                  <td style="padding: 6px 0; color: #111827;">${(teacher.subjects || []).join(", ")}</td>
                </tr>
                <tr>
                  <td style="padding: 6px 0; color: #6b7280;">Available</td>
                  <td style="padding: 6px 0; color: #111827; text-transform: capitalize;">${(teacher.availability_days || []).join(", ")}</td>
                </tr>
              </table>

              ${teacher.bio ? `<div style="margin-top: 16px; padding-top: 16px; border-top: 1px solid #e5e7eb;"><p style="margin: 0; color: #374151; font-size: 14px; line-height: 1.6;">${teacher.bio}</p></div>` : ""}

              ${message ? `<div style="margin-top: 16px; padding: 14px; background: #fffbeb; border-radius: 6px;"><p style="margin: 0; color: #78350f; font-size: 14px;"><strong>Message from ${teacher.full_name.split(" ")[0]}:</strong><br>${message}</p></div>` : ""}
            </div>

            <p style="color: #374151;">Contact ${teacher.full_name.split(" ")[0]} directly to arrange the booking and agree payment:</p>
            <div style="background: #f0fdf4; border: 1px solid #bbf7d0; padding: 16px; border-radius: 6px; margin: 16px 0;">
              <p style="margin: 0; font-size: 15px;"><strong>📧</strong> <a href="mailto:${teacher.email}" style="color: #059669;">${teacher.email}</a></p>
              ${teacher.phone ? `<p style="margin: 8px 0 0; font-size: 15px;"><strong>📞</strong> <a href="tel:${teacher.phone}" style="color: #059669;">${teacher.phone}</a></p>` : ""}
            </div>

            <p style="color: #6b7280; font-size: 13px;">Teachers invoice schools directly. The Teacher Vault does not process payments — we simply connect you.</p>
            
            <div style="text-align: center; margin-top: 32px;">
              <a href="${managementUrl}" 
                 style="background: #1a2e1a; color: #fff; padding: 12px 24px; border-radius: 6px; text-decoration: none; font-size: 14px;">
                Manage This Booking
              </a>
            </div>
          </div>
          <div style="background: #1a2e1a; padding: 20px; text-align: center;">
            <p style="color: #9ca3af; font-size: 12px; margin: 0;">The Teacher Vault · Schools always free · No commission ever</p>
          </div>
        </div>
      `,
    });

    // Confirmation to teacher
    await resend.emails.send({
      from: "The Teacher Vault <noreply@theteachervault.co.uk>",
      to: teacher.email,
      subject: `Application sent — ${booking.school_name}`,
      html: `
        <div style="font-family: Inter, sans-serif; max-width: 600px; margin: 0 auto;">
          <div style="background: #1a2e1a; padding: 24px; text-align: center;">
            <h1 style="color: #fff; margin: 0; font-size: 20px;">Application Sent ✓</h1>
          </div>
          <div style="padding: 32px 24px;">
            <p>Hi ${teacher.full_name.split(" ")[0]},</p>
            <p>Your application to <strong>${booking.school_name}</strong> for the <strong>${booking.subject} (${booking.key_stage})</strong> cover on <strong>${new Date(booking.booking_date).toLocaleDateString("en-GB")}</strong> has been sent.</p>
            <p style="color: #6b7280; font-size: 14px;">The school will contact you directly if they'd like to proceed. Good luck!</p>
          </div>
        </div>
      `,
    });

    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        success: true,
        application_id: application.id,
      }),
    };
  } catch (error) {
    console.error("apply-for-booking error:", error);
    return {
      statusCode: 500,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ error: "Application failed", details: error.message }),
    };
  }
};
