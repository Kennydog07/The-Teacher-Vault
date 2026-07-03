// stripe-webhook.js
// Handles Stripe subscription lifecycle → activates/deactivates teacher profiles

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

  const sig = event.headers["stripe-signature"];
  let stripeEvent;

  try {
    stripeEvent = stripe.webhooks.constructEvent(
      event.body,
      sig,
      process.env.STRIPE_WEBHOOK_SECRET
    );
  } catch (err) {
    console.error("Webhook signature verification failed:", err.message);
    return { statusCode: 400, body: `Webhook Error: ${err.message}` };
  }

  const { type, data } = stripeEvent;
  const obj = data.object;

  try {
    switch (type) {
      case "checkout.session.completed": {
        // Teacher completed Stripe checkout
        const teacherId = obj.metadata?.teacher_id;
        if (!teacherId) break;

        const subscription = await stripe.subscriptions.retrieve(
          obj.subscription
        );

        await supabase.from("subscriptions").upsert({
          teacher_id: teacherId,
          stripe_subscription_id: subscription.id,
          stripe_customer_id: subscription.customer,
          status: subscription.status,
          current_period_start: new Date(
            subscription.current_period_start * 1000
          ).toISOString(),
          current_period_end: new Date(
            subscription.current_period_end * 1000
          ).toISOString(),
          trial_end: subscription.trial_end
            ? new Date(subscription.trial_end * 1000).toISOString()
            : null,
        });

        // Update teacher subscription status
        await supabase
          .from("teachers")
          .update({
            subscription_status: subscription.status,
            stripe_customer_id: subscription.customer,
          })
          .eq("id", teacherId);

        // Note: is_active only set to true after DBS verification
        console.log(`Subscription created for teacher ${teacherId}`);
        break;
      }

      case "customer.subscription.updated": {
        // Subscription changed (trial ended, payment succeeded/failed, cancelled)
        const { data: teacherData } = await supabase
          .from("teachers")
          .select("id, full_name, email, dbs_status")
          .eq("stripe_customer_id", obj.customer)
          .single();

        if (!teacherData) break;

        // Determine if teacher should be active
        const isSubscriptionActive = ["active", "trialing"].includes(obj.status);
        const isDbsVerified = teacherData.dbs_status === "verified";
        const shouldBeActive = isSubscriptionActive && isDbsVerified;

        await supabase
          .from("teachers")
          .update({
            subscription_status: obj.status,
            is_active: shouldBeActive,
            subscription_end: obj.cancel_at
              ? new Date(obj.cancel_at * 1000).toISOString()
              : null,
          })
          .eq("id", teacherData.id);

        await supabase.from("subscriptions").upsert({
          teacher_id: teacherData.id,
          stripe_subscription_id: obj.id,
          stripe_customer_id: obj.customer,
          status: obj.status,
          current_period_start: new Date(
            obj.current_period_start * 1000
          ).toISOString(),
          current_period_end: new Date(
            obj.current_period_end * 1000
          ).toISOString(),
          trial_end: obj.trial_end
            ? new Date(obj.trial_end * 1000).toISOString()
            : null,
          cancelled_at: obj.canceled_at
            ? new Date(obj.canceled_at * 1000).toISOString()
            : null,
        });

        // Email teacher if subscription lapsed
        if (obj.status === "past_due" || obj.status === "unpaid") {
          await resend.emails.send({
            from: "The Teacher Vault <noreply@theteachervault.co.uk>",
            to: teacherData.email,
            subject: "Action needed — your Teacher Vault subscription",
            html: `
              <div style="font-family: Inter, sans-serif; max-width: 600px; margin: 0 auto;">
                <div style="background: #1a2e1a; padding: 24px; text-align: center;">
                  <h1 style="color: #fff; margin: 0; font-size: 20px;">Subscription Update Required</h1>
                </div>
                <div style="padding: 32px 24px;">
                  <p>Hi ${teacherData.full_name},</p>
                  <p>Your Teacher Vault subscription payment has failed. Your profile has been hidden from schools until payment is updated.</p>
                  <div style="text-align: center; margin: 32px 0;">
                    <a href="${process.env.SITE_URL}/dashboard" 
                       style="background: #d97706; color: #fff; padding: 14px 28px; border-radius: 6px; text-decoration: none; font-weight: 600;">
                      Update Payment Details
                    </a>
                  </div>
                  <p style="color: #6b7280; font-size: 13px;">Your profile will be reinstated immediately once payment succeeds.</p>
                </div>
              </div>
            `,
          });
        }

        // Email on cancellation
        if (obj.status === "canceled") {
          await resend.emails.send({
            from: "The Teacher Vault <noreply@theteachervault.co.uk>",
            to: teacherData.email,
            subject: "Your Teacher Vault subscription has been cancelled",
            html: `
              <div style="font-family: Inter, sans-serif; max-width: 600px; margin: 0 auto;">
                <div style="background: #1a2e1a; padding: 24px; text-align: center;">
                  <h1 style="color: #fff; margin: 0; font-size: 20px;">Subscription Cancelled</h1>
                </div>
                <div style="padding: 32px 24px;">
                  <p>Hi ${teacherData.full_name},</p>
                  <p>Your subscription has been cancelled and your profile is no longer visible to schools.</p>
                  <p>You can resubscribe at any time to get back on the platform.</p>
                  <div style="text-align: center; margin: 32px 0;">
                    <a href="${process.env.SITE_URL}/?resubscribe=true" 
                       style="background: #059669; color: #fff; padding: 14px 28px; border-radius: 6px; text-decoration: none; font-weight: 600;">
                      Resubscribe
                    </a>
                  </div>
                </div>
              </div>
            `,
          });
        }
        break;
      }

      case "customer.subscription.deleted": {
        // Hard delete / expiry
        await supabase
          .from("teachers")
          .update({
            subscription_status: "cancelled",
            is_active: false,
          })
          .eq("stripe_customer_id", obj.customer);

        await supabase
          .from("subscriptions")
          .update({ status: "cancelled", cancelled_at: new Date().toISOString() })
          .eq("stripe_subscription_id", obj.id);
        break;
      }

      case "invoice.payment_succeeded": {
        // Successful payment — ensure teacher is active if DBS verified
        const { data: teacherData } = await supabase
          .from("teachers")
          .select("id, dbs_status")
          .eq("stripe_customer_id", obj.customer)
          .single();

        if (teacherData && teacherData.dbs_status === "verified") {
          await supabase
            .from("teachers")
            .update({ subscription_status: "active", is_active: true })
            .eq("id", teacherData.id);
        }
        break;
      }

      default:
        console.log(`Unhandled event type: ${type}`);
    }

    return { statusCode: 200, body: JSON.stringify({ received: true }) };
  } catch (error) {
    console.error("Webhook handler error:", error);
    return {
      statusCode: 500,
      body: JSON.stringify({ error: error.message }),
    };
  }
};
