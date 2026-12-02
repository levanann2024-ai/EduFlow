CREATE TABLE user_onboarding_progress (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('student', 'lecturer')),
  page_key text NOT NULL CHECK (length(page_key) BETWEEN 1 AND 80),
  completed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, role, page_key)
);
