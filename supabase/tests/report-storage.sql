DO $$
DECLARE
  owner_id uuid := gen_random_uuid();
  other_id uuid := gen_random_uuid();
  path text := owner_id::text || '/' || gen_random_uuid()::text || '/report.pdf';
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
    SET LOCAL ROLE authenticated;
    INSERT INTO storage.objects(bucket_id,name,metadata) VALUES('trade-reports',path,'{"revision":1}');
    UPDATE storage.objects SET metadata='{"revision":2}' WHERE bucket_id='trade-reports' AND name=path;
    IF NOT FOUND THEN RAISE EXCEPTION 'Owner could not overwrite report'; END IF;
    IF (SELECT metadata->>'revision' FROM storage.objects WHERE bucket_id='trade-reports' AND name=path) IS DISTINCT FROM '2' THEN
      RAISE EXCEPTION 'Updated revision unavailable';
    END IF;
    PERFORM set_config('request.jwt.claim.sub',other_id::text,true);
    IF EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='trade-reports' AND name=path) THEN
      RAISE EXCEPTION 'Report visible to another account';
    END IF;
    UPDATE storage.objects SET metadata='{"revision":3}' WHERE bucket_id='trade-reports' AND name=path;
    IF FOUND THEN RAISE EXCEPTION 'Report writable by another account'; END IF;
    BEGIN
      INSERT INTO storage.objects(bucket_id,name) VALUES('trade-reports',path || '.other');
      RAISE EXCEPTION 'Cross-account upload accepted';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    RAISE SQLSTATE 'TG009';
  EXCEPTION WHEN SQLSTATE 'TG009' THEN NULL;
  END;
  IF EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='trade-reports' AND name=path) THEN
    RAISE EXCEPTION 'Report fixture rollback failed';
  END IF;
END $$;
SELECT 'PASS: private report revision, isolation and fixture rollback' AS result;
