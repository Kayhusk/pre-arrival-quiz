CREATE TABLE hosted_generation_budgets (
  day text PRIMARY KEY, used integer NOT NULL CHECK (used > 0)
);
