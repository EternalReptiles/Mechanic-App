-- Why the logo/colour couldn't be copied to the business's Stripe account (shown to the owner).
alter table public.stripe_accounts add column if not exists branding_error text;
