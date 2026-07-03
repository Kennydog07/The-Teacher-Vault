// post-booking.js
// School submits cover booking → saved to Supabase → matching teachers emailed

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

  try {
    const body = JSON.parse(event.body);
    const {
      school_name,
      contact_name,
      contact_email,
      contact_phone,
      postcode,
      booking_date,
      duration,
      subject,
      key_stage,
      notes,
      requirements,
    } = body;

    // Validate required fields
    if (
      !school_name ||
      !contact_email ||
      !booking_date ||
      !duration ||
      !subject ||
      !key_stage ||
      !postcode
    ) {
      return {
        statusCode: 400,
        body: JSON.stringify({ error: "Missing required fields" }),
      };
    }

    // Geocode postcode using free postcodes.io API
    let location = null;
    try {
      const geoRes = await fetch(
        `https://api.postcodes.io/postcodes/${encodeURIComponent(postcode)}`
      );
      const geoData = await geoRes.json();
      if (geoData.result) {
        location = `POINT(${geoData.result.longitude} ${geoData.result.latitude})`;
      }
    } catch (e) {
      console.warn("Geocoding failed:", e.message);
    }

    // Upsert school record
    const { data: school, error: schoolError } = await supabase
      .from("schools")
      .upsert(
        {
          name: school_name,
          contact_name,
          contact_email,
          contact_phone,
          postcode,
          location,
        },
        { onConflict: "contact_email", ignoreDuplicates: false }
      )
      .select()
      .single();

    if (schoolError) throw schoolError;

    // Insert booking
    const { data: booking, error: bookingError } = await supabase
      .from("bookings")
      .insert({
        school_id: school.id,
        school_name,
        contact_email,
        contact_name,
        booking_date,
        duration,
        subject,
        key_stage,
        notes,
        requirements: requirements || [],
        status: "open",
      })
      .select()
      .single();

    if (bookingError) throw bookingError;

    // Find matching teachers via PostGIS if we have a location
    let matchingTeachers = [];
    if (location && school.location) {
      const { data: nearby } = await supabase.rpc("find_teachers_near_booking", {
        booking_lat: school.location.coordinates
          ? school.location.coordinates[1]
          : null,
        booking_lng: school.location.coordinates
          ? school.location.coordinates[0]
          : null,
        radius_km: 25,
        required_key_stage: key_stage,
      });
      matchingTeachers = nearby || [];
    } else {
      // Fallback: email all active teachers in same key stage
      const { data: allTeachers } = await supabase
        .from("teachers")
        .select("email, full_name")
        .eq("is_active", true)
        .contains("key_stages", [key_stage]);
      matchingTeachers = allTeachers || [];
    }

    // Format duration for email
    const durationMap = {
      half_day_am: "Half Day (AM)",
      half_day_pm: "Half Day (PM)",
      full_day: "Full Day",
      week: "Full Week",
      longer: "Longer Term",
    };

    // Email matching teachers
    const emailPromises = matchingTeachers.slice(0, 50).map((teacher) =>
      resend.emails.send({
        from: "The Teacher Vault <noreply@theteachervault.co.uk>",
        to: teacher.email,
        subject: `New cover booking — ${subject} ${key_stage} — ${new Date(booking_date).toLocaleDateString("en-GB")}`,
        html: `
          <div style="font-family: Inter, sans-serif; max-width: 600px; margin: 0 auto; background: #fff;">
            <div style="background: #1a2e1a; padding: 24px; text-align: center;">
              <h1 style="color: #fff; margin: 0; font-size: 22px;">📚 New Booking Available</h1>
            </div>
            <div style="padding: 32px 24px;">
              <p style="color: #374151; font-size: 16px;">Hi ${teacher.full_name},</p>
              <p style="color: #374151;">A new cover booking has been posted that matches your profile:</p>
              <div style="background: #f9fafb; border-left: 4px solid #059669; padding: 20px; border-radius: 4px; margin: 24px 0;">
                <table style="width: 100%; border-collapse: collapse;">
                  <tr><td style="padding: 6px 0; color: #6b7280; font-size: 14px;">School</td><td style="padding: 6px 0; font-weight: 600; color: #111827;">${school_name}</td></tr>
                  <tr><td style="padding: 6px 0; color: #6b7280; font-size: 14px;">Date</td><td style="padding: 6px 0; font-weight: 600; color: #111827;">${new Date(booking_date).toLocaleDateString("en-GB", { weekday: "long", year: "numeric", month: "long", day: "numeric" })}</td></tr>
                  <tr><td style="padding: 6px 0; color: #6b7280; font-size: 14px;">Duration</td><td style="padding: 6px 0; font-weight: 600; color: #111827;">${durationMap[duration] || duration}</td></tr>
                  <tr><td style="padding: 6px 0; color: #6b7280; font-size: 14px;">Subject</td><td style="padding: 6px 0; font-weight: 600; color: #111827;">${subject}</td></tr>
                  <tr><td style="padding: 6px 0; color: #6b7280; font-size: 14px;">Key Stage</td><td style="padding: 6px 0; font-weight: 600; color: #111827;">${key_stage}</td></tr>
                  <tr><td style="padding: 6px 0; color: #6b7280; font-size: 14px;">Location</td><td style="padding: 6px 0; font-weight: 600; color: #111827;">${postcode}</td></tr>
                  ${notes ? `<tr><td style="padding: 6px 0; color: #6b7280; font-size: 14px; vertical-align: top;">Notes</td><td style="padding: 6px 0; color: #111827;">${notes}</td></tr>` : ""}
                </table>
              </div>
              <div style="text-align: center; margin: 32px 0;">
                <a href="${process.env.SITE_URL}/?booking=${booking.id}" 
                   style="background: #d97706; color: #fff; padding: 14px 32px; border-radius: 6px; text-decoration: none; font-weight: 600; font-size: 16px;">
                  Apply for This Booking
                </a>
              </div>
              <p style="color: #6b7280; font-size: 13px;">Log in to your Teacher Vault dashboard to apply. First come, first served — bookings fill fast.</p>
            </div>
            <div style="background: #1a2e1a; padding: 20px; text-align: center;">
              <p style="color: #9ca3af; font-size: 12px; margin: 0;">The Teacher Vault · No agencies, no commission · <a href="${process.env.SITE_URL}/unsubscribe" style="color: #9ca3af;">Unsubscribe</a></p>
            </div>
          </div>
        `,
      })
    );

    await Promise.allSettled(emailPromises);

    // Confirmation email to school
    await resend.emails.send({
      from: "The Teacher Vault <noreply@theteachervault.co.uk>",
      to: contact_email,
      subject: "Your cover booking has been posted — The Teacher Vault",
      html: `
        <div style="font-family: Inter, sans-serif; max-width: 600px; margin: 0 auto; background: #fff;">
          <div style="background: #1a2e1a; padding: 24px; text-align: center;">
            <h1 style="color: #fff; margin: 0; font-size: 22px;">Booking Posted ✓</h1>
          </div>
          <div style="padding: 32px 24px;">
            <p style="color: #374151; font-size: 16px;">Hi ${contact_name},</p>
            <p style="color: #374151;">Your cover booking for <strong>${new Date(booking_date).toLocaleDateString("en-GB")}</strong> has been posted and we're notifying matching teachers now.</p>
            <p style="color: #374151;">We'll email you when teachers apply, with their full profile and contact details so you can arrange payment directly.</p>
            <div style="background: #f0fdf4; border: 1px solid #bbf7d0; padding: 16px; border-radius: 6px; margin: 24px 0;">
              <p style="margin: 0; color: #166534; font-size: 14px;">📋 <strong>Booking reference:</strong> ${booking.id}</p>
              <p style="margin: 8px 0 0; color: #166534; font-size: 14px;">Use your management link (sent separately) to update or cancel this booking.</p>
            </div>
          </div>
          <div style="background: #1a2e1a; padding: 20px; text-align: center;">
            <p style="color: #9ca3af; font-size: 12px; margin: 0;">The Teacher Vault · Schools always free · No commission</p>
          </div>
        </div>
      `,
    });

    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        success: true,
        booking_id: booking.id,
        teachers_notified: matchingTeachers.length,
      }),
    };
  } catch (error) {
    console.error("post-booking error:", error);
    return {
      statusCode: 500,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ error: "Failed to post booking", details: error.message }),
    };
  }
};
