-- ISOLATED CANDIDATE ONLY. No destructive production RPC.
-- Preview linked/missing/orphan object names within the exact user/trade prefix.
-- Do not execute from a client: this is a read-only snapshot, NOT a durable deletion lock.
CREATE FUNCTION public.preview_trade_image_cleanup(p_trade_id uuid,p_expected_version integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=''
AS $$
DECLARE prefix text; result jsonb;
BEGIN
 PERFORM public.preview_trade_permanent_delete(p_trade_id,p_expected_version);
 prefix:=auth.uid()::text||'/'||p_trade_id::text||'/';
 WITH linked AS (
   SELECT i.storage_path AS path FROM public.trade_images i WHERE i.trade_id=p_trade_id AND i.user_id=auth.uid()
 ), objects AS (
   SELECT o.name AS path FROM storage.objects o WHERE o.bucket_id='trade-images' AND starts_with(o.name,prefix)
 ), paths AS (
   SELECT coalesce(l.path,o.path) AS path,l.path IS NOT NULL AS linked,o.path IS NOT NULL AS present
   FROM linked l FULL JOIN objects o USING(path)
 ), classified AS (
   SELECT p.*,
     (NOT starts_with(p.path,prefix) OR p.path !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/(entry|position|exit|other)/[0-9a-f-]{36}\.(jpg|png|webp)$'
       OR EXISTS(SELECT 1 FROM public.trade_images i WHERE i.storage_path=p.path AND i.trade_id<>p_trade_id)) AS blocked
   FROM paths p
 )
 SELECT jsonb_build_object('trade_id',p_trade_id,'version',p_expected_version,'execute_enabled',false,
  'paths',coalesce(jsonb_agg(jsonb_build_object('path',path,'linked',linked,'present',present,'blocked',blocked) ORDER BY path),'[]'::jsonb),
  'linked_count',count(*) FILTER(WHERE linked),'object_count',count(*) FILTER(WHERE present),
  'orphan_count',count(*) FILTER(WHERE present AND NOT linked),'missing_count',count(*) FILTER(WHERE linked AND NOT present),
  'blocked_count',count(*) FILTER(WHERE blocked))
 INTO result FROM classified;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.preview_trade_image_cleanup(uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.preview_trade_image_cleanup(uuid,integer) TO authenticated;

-- One implemented optional event: an application session revocation. No verification/reset mail suppression.
-- A private outbox contains only event/user identifiers and delivery state, never tokens or email content.
CREATE TABLE tradego_session_api.security_mail_outbox(
 event_id uuid PRIMARY KEY, user_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), claimed_at timestamptz,
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','claimed','sent','cancelled','uncertain'))
);
ALTER TABLE tradego_session_api.security_mail_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE tradego_session_api.security_mail_outbox FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION tradego_session_api.enqueue_session_notice() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
BEGIN
 IF auth.uid()=NEW.user_id AND EXISTS(SELECT 1 FROM public.user_settings s WHERE s.user_id=NEW.user_id AND s.optional_security_email) THEN
  INSERT INTO tradego_session_api.security_mail_outbox(event_id,user_id) VALUES(NEW.session_id,NEW.user_id) ON CONFLICT DO NOTHING;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION tradego_session_api.enqueue_session_notice() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER session_notice AFTER INSERT ON tradego_session_api.revoked_sessions
 FOR EACH ROW EXECUTE FUNCTION tradego_session_api.enqueue_session_notice();
-- Server worker only. No browser key or direct queue-table access.
GRANT USAGE ON SCHEMA tradego_session_api TO service_role;
CREATE FUNCTION tradego_session_api.claim_security_mail() RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE event uuid;
BEGIN
 UPDATE tradego_session_api.security_mail_outbox q SET state='cancelled'
 WHERE q.state='pending' AND NOT EXISTS(SELECT 1 FROM public.user_settings s WHERE s.user_id=q.user_id AND s.optional_security_email);
 SELECT q.event_id INTO event FROM tradego_session_api.security_mail_outbox q
 WHERE q.state='pending' ORDER BY q.created_at,q.event_id LIMIT 1 FOR UPDATE SKIP LOCKED;
 IF event IS NOT NULL THEN UPDATE tradego_session_api.security_mail_outbox SET state='claimed',claimed_at=now() WHERE event_id=event; END IF;
 RETURN event;
END $$;
CREATE FUNCTION tradego_session_api.security_mail_recipient(p_event uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE recipient text; owner uuid;
BEGIN
 SELECT q.user_id INTO owner FROM tradego_session_api.security_mail_outbox q WHERE q.event_id=p_event AND q.state='claimed' FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT u.email INTO recipient FROM auth.users u JOIN public.user_settings s ON s.user_id=u.id
 WHERE u.id=owner AND u.email_confirmed_at IS NOT NULL AND s.optional_security_email;
 IF recipient IS NULL THEN UPDATE tradego_session_api.security_mail_outbox SET state='cancelled' WHERE event_id=p_event; END IF;
 RETURN recipient;
END $$;
CREATE FUNCTION tradego_session_api.finish_security_mail(p_event uuid,p_outcome text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
BEGIN
 IF p_outcome NOT IN ('sent','uncertain') OR p_outcome IS NULL THEN RAISE EXCEPTION 'Invalid outcome'; END IF;
 UPDATE tradego_session_api.security_mail_outbox SET state=p_outcome WHERE event_id=p_event AND state='claimed';
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION tradego_session_api.claim_security_mail(),tradego_session_api.security_mail_recipient(uuid),tradego_session_api.finish_security_mail(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION tradego_session_api.claim_security_mail(),tradego_session_api.security_mail_recipient(uuid),tradego_session_api.finish_security_mail(uuid,text) TO service_role;
CREATE FUNCTION public.claim_tradego_security_mail() RETURNS uuid LANGUAGE sql SECURITY INVOKER SET search_path=''
RETURN tradego_session_api.claim_security_mail();
CREATE FUNCTION public.tradego_security_mail_recipient(p_event uuid) RETURNS text LANGUAGE sql SECURITY INVOKER SET search_path=''
RETURN tradego_session_api.security_mail_recipient(p_event);
CREATE FUNCTION public.finish_tradego_security_mail(p_event uuid,p_outcome text) RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path=''
RETURN tradego_session_api.finish_security_mail(p_event,p_outcome);
REVOKE ALL ON FUNCTION public.claim_tradego_security_mail(),public.tradego_security_mail_recipient(uuid),public.finish_tradego_security_mail(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.claim_tradego_security_mail(),public.tradego_security_mail_recipient(uuid),public.finish_tradego_security_mail(uuid,text) TO service_role;
NOTIFY pgrst,'reload schema';
