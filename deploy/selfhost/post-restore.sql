CREATE SCHEMA IF NOT EXISTS auth;

CREATE OR REPLACE FUNCTION auth.uid()
RETURNS uuid
LANGUAGE sql
STABLE
AS $$
  SELECT COALESCE(
    NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid,
    (NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid
  )
$$;

GRANT USAGE ON SCHEMA auth TO public;
GRANT EXECUTE ON FUNCTION auth.uid() TO public;
GRANT USAGE ON SCHEMA public TO authenticated, anonymous;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_app_public_settings() TO anonymous;
GRANT EXECUTE ON FUNCTION public.get_supported_marketplaces() TO anonymous;
GRANT EXECUTE ON FUNCTION public.get_default_image_model() TO anonymous;
GRANT EXECUTE ON FUNCTION public.get_output_resolution() TO anonymous;
GRANT EXECUTE ON FUNCTION public.get_max_competitor_images() TO anonymous;
GRANT EXECUTE ON FUNCTION public.get_reference_image_limit() TO anonymous;
GRANT EXECUTE ON FUNCTION public.get_user_email_by_login_id(text) TO anonymous;
