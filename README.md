# The Teacher Vault

Supply teacher marketplace. Schools post cover for free. Teachers pay £4.99/month to apply directly — no agency, no commission.

## Stack

- **Frontend:** Single-file HTML (`public/index.html`) — Fraunces + Inter, chalk/emerald/amber palette
- **Hosting:** Netlify (auto-deploy from GitHub)
- **Database:** Supabase (West Europe London region, separate project from APTO)
- **Auth:** Supabase Auth (teachers only — schools post as guests)
- **Payments:** Stripe (£4.99/month subscription, 14-day trial)
- **Email:** Resend
- **Location:** PostGIS radius matching on Supabase

## Repo structure

```
the-teacher-vault/
├── public/
│   └── index.html          # Full MVP frontend
├── netlify/
│   └── functions/
│       ├── post-booking.js        # School posts → notifies teachers
│       ├── create-teacher.js      # Teacher signup → Stripe checkout
│       ├── stripe-webhook.js      # Subscription lifecycle
│       └── apply-for-booking.js   # Teacher applies → emails school
├── supabase-schema.sql     # Full DB schema with RLS, PostGIS, triggers
├── netlify.toml
├── package.json
└── README.md
```

## Environment variables (add in Netlify dashboard)

```
SUPABASE_URL
SUPABASE_ANON_KEY
SUPABASE_SERVICE_ROLE_KEY
STRIPE_SECRET_KEY
STRIPE_WEBHOOK_SECRET
STRIPE_PRICE_ID_TEACHER
RESEND_API_KEY
SITE_URL
ADMIN_EMAIL
```

## Build stages

| Stage | Status | Description |
|-------|--------|-------------|
| 1 | ✅ | Foundation (repo, Netlify config, package.json) |
| 2 | ✅ | Database schema (all tables, RLS, indexes, PostGIS) |
| 3 | ✅ | Auth (wired into teacher signup) |
| 4 | ✅ | Core Netlify functions (4 of 8) |
| 5 | 🔲 | Teacher dashboard (bookings feed, applications, DBS upload) |
| 6 | 🔲 | School management page (confirm teacher, manage via token) |
| 7 | 🔲 | DBS verification workflow + admin panel |
| 8 | 🔲 | PostGIS radius matching + notification preferences |
| 9 | 🔲 | Stripe customer portal |
| 10 | 🔲 | Admin panel (DBS queue, MRR stats) |
| 11 | 🔲 | Legal pages (Privacy, Terms, Safeguarding) |
| 12 | 🔲 | Launch prep (Sussex outreach) |

## Revenue model

- Schools: always free
- Teachers: £4.99/month after 14-day trial
- Teachers invoice schools directly — platform never touches payment
- 500 teachers = £2,495/month MRR

## Geography

Launch Sussex/Brighton → Kent, Surrey, Hampshire → national
