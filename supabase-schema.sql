-- The Teacher Vault — Supabase Schema
-- Region: West Europe (London)
-- Run this in the Supabase SQL editor

-- Enable PostGIS for location matching
CREATE EXTENSION IF NOT EXISTS postgis;

-- ============================================================
-- SCHOOLS
-- ============================================================
CREATE TABLE IF NOT EXISTS schools (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  contact_name TEXT NOT NULL,
  contact_email TEXT NOT NULL,
  contact_phone TEXT,
  address TEXT,
  postcode TEXT NOT NULL,
  location GEOGRAPHY(POINT, 4326),
  ofsted_rating TEXT,
  school_type TEXT, -- primary, secondary, special, sixth_form
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_schools_postcode ON schools(postcode);
CREATE INDEX idx_schools_location ON schools USING GIST(location);

ALTER TABLE schools ENABLE ROW LEVEL SECURITY;

-- Schools are public readable (for matching display)
CREATE POLICY "Schools readable by all" ON schools
  FOR SELECT USING (true);

-- Only service role can insert/update schools
CREATE POLICY "Service role manages schools" ON schools
  FOR ALL USING (auth.role() = 'service_role');

-- ============================================================
-- BOOKINGS
-- ============================================================
CREATE TABLE IF NOT EXISTS bookings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
  school_name TEXT NOT NULL,
  contact_email TEXT NOT NULL,
  contact_name TEXT NOT NULL,
  booking_date DATE NOT NULL,
  duration TEXT NOT NULL, -- half_day_am, half_day_pm, full_day, week, longer
  subject TEXT NOT NULL,
  key_stage TEXT NOT NULL, -- EYFS, KS1, KS2, KS3, KS4, KS5, SEN
  notes TEXT,
  requirements TEXT[], -- ["enhanced_dbs","qts_required","send_experience","planning_provided"]
  status TEXT DEFAULT 'open', -- open, filled, cancelled
  management_token UUID DEFAULT gen_random_uuid(), -- for school to manage without login
  created_at TIMESTAMPTZ DEFAULT NOW(),
  filled_at TIMESTAMPTZ
);

CREATE INDEX idx_bookings_status ON bookings(status);
CREATE INDEX idx_bookings_date ON bookings(booking_date);
CREATE INDEX idx_bookings_school ON bookings(school_id);

ALTER TABLE bookings ENABLE ROW LEVEL SECURITY;

-- Open bookings readable by all (for teachers to browse)
CREATE POLICY "Open bookings readable by all" ON bookings
  FOR SELECT USING (status = 'open');

-- Service role full access
CREATE POLICY "Service role manages bookings" ON bookings
  FOR ALL USING (auth.role() = 'service_role');

-- ============================================================
-- TEACHERS
-- ============================================================
CREATE TABLE IF NOT EXISTS teachers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  phone TEXT,
  postcode TEXT NOT NULL,
  location GEOGRAPHY(POINT, 4326),
  has_qts BOOLEAN DEFAULT false,
  qts_number TEXT,
  dbs_status TEXT DEFAULT 'pending', -- pending, verified, expired
  dbs_certificate_url TEXT, -- Supabase storage path
  day_rate INTEGER, -- in pence e.g. 15000 = £150
  key_stages TEXT[], -- ["EYFS","KS1","KS2"]
  subjects TEXT[],
  availability_days TEXT[], -- ["monday","tuesday","wednesday","thursday","friday"]
  bio TEXT,
  is_active BOOLEAN DEFAULT false, -- only true once DBS verified + subscription active
  stripe_customer_id TEXT,
  subscription_status TEXT DEFAULT 'inactive', -- inactive, trialing, active, past_due, cancelled
  subscription_end TIMESTAMPTZ,
  average_rating NUMERIC(3,2) DEFAULT 0,
  total_bookings INTEGER DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_teachers_active ON teachers(is_active);
CREATE INDEX idx_teachers_location ON teachers USING GIST(location);
CREATE INDEX idx_teachers_auth ON teachers(auth_id);

ALTER TABLE teachers ENABLE ROW LEVEL SECURITY;

-- Active teachers publicly readable
CREATE POLICY "Active teachers readable by all" ON teachers
  FOR SELECT USING (is_active = true);

-- Teachers can read/update their own profile
CREATE POLICY "Teachers manage own profile" ON teachers
  FOR ALL USING (auth.uid() = auth_id);

-- Service role full access
CREATE POLICY "Service role manages teachers" ON teachers
  FOR ALL USING (auth.role() = 'service_role');

-- ============================================================
-- SUBSCRIPTIONS
-- ============================================================
CREATE TABLE IF NOT EXISTS subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id UUID REFERENCES teachers(id) ON DELETE CASCADE,
  stripe_subscription_id TEXT UNIQUE NOT NULL,
  stripe_customer_id TEXT NOT NULL,
  status TEXT NOT NULL, -- trialing, active, past_due, cancelled, incomplete
  current_period_start TIMESTAMPTZ,
  current_period_end TIMESTAMPTZ,
  trial_end TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE subscriptions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Teachers view own subscription" ON subscriptions
  FOR SELECT USING (
    teacher_id IN (SELECT id FROM teachers WHERE auth_id = auth.uid())
  );

CREATE POLICY "Service role manages subscriptions" ON subscriptions
  FOR ALL USING (auth.role() = 'service_role');

-- ============================================================
-- APPLICATIONS
-- ============================================================
CREATE TABLE IF NOT EXISTS applications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id UUID REFERENCES bookings(id) ON DELETE CASCADE,
  teacher_id UUID REFERENCES teachers(id) ON DELETE CASCADE,
  message TEXT,
  status TEXT DEFAULT 'pending', -- pending, accepted, declined
  applied_at TIMESTAMPTZ DEFAULT NOW(),
  responded_at TIMESTAMPTZ,
  UNIQUE(booking_id, teacher_id)
);

CREATE INDEX idx_applications_booking ON applications(booking_id);
CREATE INDEX idx_applications_teacher ON applications(teacher_id);
CREATE INDEX idx_applications_status ON applications(status);

ALTER TABLE applications ENABLE ROW LEVEL SECURITY;

-- Teachers can see their own applications
CREATE POLICY "Teachers view own applications" ON applications
  FOR SELECT USING (
    teacher_id IN (SELECT id FROM teachers WHERE auth_id = auth.uid())
  );

CREATE POLICY "Service role manages applications" ON applications
  FOR ALL USING (auth.role() = 'service_role');

-- ============================================================
-- RATINGS
-- ============================================================
CREATE TABLE IF NOT EXISTS ratings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id UUID REFERENCES bookings(id) ON DELETE CASCADE UNIQUE,
  teacher_id UUID REFERENCES teachers(id) ON DELETE CASCADE,
  school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
  score INTEGER CHECK (score BETWEEN 1 AND 5) NOT NULL,
  comment TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE ratings ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Ratings publicly readable" ON ratings
  FOR SELECT USING (true);

CREATE POLICY "Service role manages ratings" ON ratings
  FOR ALL USING (auth.role() = 'service_role');

-- ============================================================
-- DBS VERIFICATIONS
-- ============================================================
CREATE TABLE IF NOT EXISTS dbs_verifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id UUID REFERENCES teachers(id) ON DELETE CASCADE,
  certificate_reference TEXT,
  issue_date DATE,
  certificate_url TEXT NOT NULL,
  verified_by TEXT, -- admin email
  verified_at TIMESTAMPTZ,
  status TEXT DEFAULT 'pending', -- pending, verified, rejected
  rejection_reason TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE dbs_verifications ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Teachers view own DBS" ON dbs_verifications
  FOR SELECT USING (
    teacher_id IN (SELECT id FROM teachers WHERE auth_id = auth.uid())
  );

CREATE POLICY "Service role manages DBS" ON dbs_verifications
  FOR ALL USING (auth.role() = 'service_role');

-- ============================================================
-- HELPER FUNCTIONS
-- ============================================================

-- Recalculate teacher average rating
CREATE OR REPLACE FUNCTION update_teacher_rating()
RETURNS TRIGGER AS $$
BEGIN
  UPDATE teachers
  SET 
    average_rating = (
      SELECT COALESCE(AVG(score), 0) FROM ratings WHERE teacher_id = NEW.teacher_id
    ),
    total_bookings = (
      SELECT COUNT(*) FROM ratings WHERE teacher_id = NEW.teacher_id
    )
  WHERE id = NEW.teacher_id;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

CREATE TRIGGER trigger_update_teacher_rating
AFTER INSERT OR UPDATE ON ratings
FOR EACH ROW EXECUTE FUNCTION update_teacher_rating();

-- Update teacher updated_at on changes
CREATE OR REPLACE FUNCTION touch_teacher_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trigger_touch_teacher
BEFORE UPDATE ON teachers
FOR EACH ROW EXECUTE FUNCTION touch_teacher_updated_at();

-- Find teachers within radius (PostGIS)
CREATE OR REPLACE FUNCTION find_teachers_near_booking(
  booking_lat FLOAT,
  booking_lng FLOAT,
  radius_km FLOAT DEFAULT 25,
  required_key_stage TEXT DEFAULT NULL
)
RETURNS TABLE (
  teacher_id UUID,
  full_name TEXT,
  email TEXT,
  distance_km FLOAT
) AS $$
BEGIN
  RETURN QUERY
  SELECT 
    t.id,
    t.full_name,
    t.email,
    ST_Distance(
      t.location,
      ST_MakePoint(booking_lng, booking_lat)::GEOGRAPHY
    ) / 1000 AS distance_km
  FROM teachers t
  WHERE 
    t.is_active = true
    AND (required_key_stage IS NULL OR required_key_stage = ANY(t.key_stages))
    AND ST_DWithin(
      t.location,
      ST_MakePoint(booking_lng, booking_lat)::GEOGRAPHY,
      radius_km * 1000
    )
  ORDER BY distance_km ASC;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
