-- Preserve soft-delete/restore; physical deletion requires a separately reviewed lifecycle.
REVOKE DELETE ON public.trades FROM PUBLIC, anon, authenticated;
