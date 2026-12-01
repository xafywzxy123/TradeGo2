-- Metadata-only RLS checks. Managed Storage rejects direct SQL DELETE.
DO $$
DECLARE
    account_a uuid := gen_random_uuid();
    account_b uuid := gen_random_uuid();
    path_a text := account_a::text || '/security-check.webp';
    path_b text := account_b::text || '/security-check.webp';
BEGIN
    BEGIN
        PERFORM set_config('request.jwt.claim.sub', account_a::text, true);
        SET LOCAL ROLE authenticated;
        INSERT INTO storage.objects(bucket_id, name) VALUES ('trade-images', path_a);
        IF NOT EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id='trade-images' AND name=path_a) THEN
            RAISE EXCEPTION 'Owner could not read its own object';
        END IF;

        BEGIN
            INSERT INTO storage.objects(bucket_id, name) VALUES ('trade-images', path_b);
            RAISE EXCEPTION 'Insert into the other account folder succeeded';
        EXCEPTION WHEN insufficient_privilege THEN NULL;
        END;

        BEGIN
            UPDATE storage.objects SET name=path_b WHERE bucket_id='trade-images' AND name=path_a;
            RAISE EXCEPTION 'Moving an object into the other account folder succeeded';
        EXCEPTION WHEN insufficient_privilege THEN NULL;
        END;

        PERFORM set_config('request.jwt.claim.sub', account_b::text, true);
        IF EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id='trade-images' AND name=path_a) THEN
            RAISE EXCEPTION 'Object visible to another account';
        END IF;
        UPDATE storage.objects SET name=path_b WHERE bucket_id='trade-images' AND name=path_a;
        IF FOUND THEN RAISE EXCEPTION 'Other account updated the object'; END IF;

        PERFORM set_config('request.jwt.claim.sub', '', true);
        SET LOCAL ROLE anon;
        BEGIN
            IF EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id='trade-images' AND name=path_a) THEN
                RAISE EXCEPTION 'Object visible to an anonymous request';
            END IF;
        EXCEPTION WHEN insufficient_privilege THEN NULL;
        END;

        SET LOCAL ROLE authenticated;
        PERFORM set_config('request.jwt.claim.sub', account_a::text, true);
        UPDATE storage.objects SET name=account_a::text || '/renamed.webp'
         WHERE bucket_id='trade-images' AND name=path_a;
        IF NOT FOUND THEN RAISE EXCEPTION 'Owner could not rename the object'; END IF;

        RAISE SQLSTATE 'TG004';
    EXCEPTION WHEN SQLSTATE 'TG004' THEN NULL;
    END;

    IF EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id='trade-images'
               AND split_part(name,'/',1) IN (account_a::text,account_b::text)) THEN
        RAISE EXCEPTION 'Storage fixture rollback failed';
    END IF;
END $$;
SELECT 'PASS: Storage object RLS and fixture rollback' AS result;
