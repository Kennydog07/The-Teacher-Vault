// create-teacher.js
// Teacher signs up → Supabase Auth + profile → Stripe checkout → welcome email

const { createClient } = require("@supabase/supabase-js");
const Stripe = require("stripe");
const { Resend } = require("resend");

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
const resend = new Resend(process.env.RESEND_API_KEY);

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") {
    return { statusCode: 405, body: "Method Not Allowed" };
  }

  try {
    const body = JSON.parse(event.body);
    const {
      full_name,
      email,
      password,
      phone,
      postcode,
      has_qts,
      qts_number,
      day_rate,
      key_stages,
      subjects,
      availability_days,
      bio,
    } = body;

    if (!full_name || !email || !password || !postcode) {
      return {
        statusCode: 400,
        body: JSON.stringify({ error: "Missing required fields" }),
      };
    }

    // Create Supabase auth user
    const { data: authData, error: authError } =
      await supabase.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
      });

    if (authError) {
      if (authError.message.includes("already registered")) {
        return {
          statusCode: 409,
          body: JSON.stringify({ error: "An account with this email already exists." }),
        };
      }
      throw authError;
    }

    // Geocode postcode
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

    // Create Stripe customer
    const customer = await stripe.customers.create({
      email,
      name: full_name,
      metadata: {
        supabase_auth_id: authData.user.id,
        postcode,
      },
    });

    // Create teacher profile in Supabase
    const { data: teacher, error: teacherError } = await supabase
      .from("teachers")
      .insert({
        auth_id: authData.user.id,
        full_name,
        email,
        phone,
        postcode,
        location,
        has_qts: has_qts || false,
        qts_number,
        day_rate: day_rate ? Math.round(parseFloat(day_rate) * 100) : null,
        key_stages: key_stages || [],
        subjects: subjects || [],
        availability_days: availability_days || [],
        bio,
        is_active: false,
        stripe_customer_id: customer.id,
        subscription_status: "inactive",
      })
      .select()
      .single();

    if (teacherError) throw teacherError;

    // Create Stripe checkout session (14-day trial)
    const session = await stripe.checkout.sessions.create({
      customer: customer.id,
      mode: "subscription",
      payment_method_types: ["card"],
      line_items: [
        {
          price: process.env.STRIPE_PRICE_ID_TEACHER,
          quantity: 1,
        },
      ],
      subscription_data: {
        trial_period_days: 14,
        metadata: {
          teacher_id: teacher.id,
          supabase_auth_id: authData.user.id,
        },
      },
      success_url: `${process.env.SITE_URL}/dashboard?subscribed=true`,
      cancel_url: `${process.env.SITE_URL}/?signup_cancelled=true`,
      metadata: {
        teacher_id: teacher.id,
      },
    });

    // Send welcome email
    await resend.emails.send({
      from: "The Teacher Vault <noreply@theteachervault.co.uk>",
      to: email,
      subject: "Welcome to The Teacher Vault — complete your registration",
      html: `
        <div style="font-family: Inter, sans-serif; max-width: 600px; margin: 0 auto; background: #fff;">
          <div style="background: #1a2e1a; padding: 24px; text-align: center;">
            <h1 style="color: #fff; margin: 0; font-size: 22px;">Welcome, ${full_name.split(" ")[0]}! 👋</h1>
          </div>
          <div style="padding: 32px 24px;">
            <p style="color: #374151; font-size: 16px;">Thanks for signing up to The Teacher Vault.</p>
            <p style="color: #374151;">You're one step away from accessing cover bookings directly from schools — no agency, no commission.</p>
            <div style="background: #fffbeb; border: 1px solid #fde68a; padding: 20px; border-radius: 6px; margin: 24px 0;">
              <h3 style="margin: 0 0 12px; color: #92400e;">What happens next:</h3>
              <ol style="margin: 0; padding-left: 20px; color: #78350f; line-height: 1.8;">
                <li>Complete your subscription (14-day free trial, then £4.99/month)</li>
                <li>Upload your Enhanced DBS certificate via your dashboard</li>
                <li>We verify your DBS — usually within 24 hours</li>
                <li>Your profile goes live and you start receiving booking notifications</li>
              </ol>
            </div>
            <div style="text-align: center; margin: 32px 0;">
              <a href="${session.url}" 
                 style="background: #d97706; color: #fff; padding: 14px 32px; border-radius: 6px; text-decoration: none; font-weight: 600; font-size: 16px;">
                Start Your Free Trial
              </a>
              <p style="color: #9ca3af; font-size: 12px; margin-top: 12px;">14 days free · Cancel anytime · No commitment</p>
            </div>
          </div>
          <div style="background: #1a2e1a; padding: 20px; text-align: center;">
            <p style="color: #9ca3af; font-size: 12px; margin: 0;">The Teacher Vault · £4.99/month after trial · No agency fees ever</p>
          </div>
        </div>
      `,
    });

    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        success: true,
        teacher_id: teacher.id,
        checkout_url: session.url,
      }),
    };
  } catch (error) {
    console.error("create-teacher error:", error);
    return {
      statusCode: 500,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ error: "Registration failed", details: error.message }),
    };
  }
};
