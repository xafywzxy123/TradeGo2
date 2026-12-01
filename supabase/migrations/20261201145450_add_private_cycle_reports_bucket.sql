INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('trade-reports', 'trade-reports', false, 52428800, ARRAY['application/pdf']);

CREATE POLICY tradego_reports_select ON storage.objects FOR SELECT TO authenticated
USING (bucket_id = 'trade-reports' AND (storage.foldername(name))[1] = (SELECT auth.uid())::text);

CREATE POLICY tradego_reports_insert ON storage.objects FOR INSERT TO authenticated
WITH CHECK (bucket_id = 'trade-reports' AND (storage.foldername(name))[1] = (SELECT auth.uid())::text);

CREATE POLICY tradego_reports_update ON storage.objects FOR UPDATE TO authenticated
USING (bucket_id = 'trade-reports' AND (storage.foldername(name))[1] = (SELECT auth.uid())::text)
WITH CHECK (bucket_id = 'trade-reports' AND (storage.foldername(name))[1] = (SELECT auth.uid())::text);
