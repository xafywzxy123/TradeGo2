-- Candidate only. Install on disposable local CI after full migration replay.
-- Do not apply to hosted projects before isolated verification and migration review.
CREATE SCHEMA tradego_session_api;
REVOKE ALL ON SCHEMA tradego_session_api FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA tradego_session_api TO authenticated;
CREATE FUNCTION tradego_session_api.list_own_sessions()
RETURNS TABLE(device_label text,created_at timestamptz,last_refreshed_at timestamptz,is_current boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $$
DECLARE uid uuid:=auth.uid(); sid text:=auth.jwt()->>'session_id';
BEGIN
 IF uid IS NULL OR sid IS NULL OR NOT EXISTS(SELECT 1 FROM auth.sessions s WHERE s.user_id=uid AND s.id::text=sid AND (s.not_after IS NULL OR s.not_after>now())) THEN
   RAISE EXCEPTION 'Valid own session required' USING ERRCODE='42501';
 END IF;
 RETURN QUERY SELECT CASE
   WHEN s.user_agent ILIKE '%Android%' THEN 'Android 浏览器'
   WHEN s.user_agent ILIKE '%iPhone%' OR s.user_agent ILIKE '%iPad%' THEN 'iOS 浏览器'
   WHEN s.user_agent ILIKE '%Windows%' THEN 'Windows 浏览器'
   WHEN s.user_agent ILIKE '%Macintosh%' THEN 'macOS 浏览器'
   ELSE '其他浏览器或客户端' END,
   s.created_at,coalesce(s.refreshed_at AT TIME ZONE 'UTC',s.updated_at),s.id::text=sid
 FROM auth.sessions s WHERE s.user_id=uid AND (s.not_after IS NULL OR s.not_after>now())
 ORDER BY (s.id::text=sid) DESC,s.created_at DESC;
END $$;
REVOKE ALL ON FUNCTION tradego_session_api.list_own_sessions() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION tradego_session_api.list_own_sessions() TO authenticated;
CREATE FUNCTION public.list_my_login_sessions()
RETURNS TABLE(device_label text,created_at timestamptz,last_refreshed_at timestamptz,is_current boolean)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=''
AS $$ SELECT * FROM tradego_session_api.list_own_sessions() $$;
REVOKE ALL ON FUNCTION public.list_my_login_sessions() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.list_my_login_sessions() TO authenticated;
NOTIFY pgrst,'reload schema';
