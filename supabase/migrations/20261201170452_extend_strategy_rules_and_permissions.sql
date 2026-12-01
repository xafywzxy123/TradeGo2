SET LOCAL lock_timeout='5s';
ALTER TABLE public.strategies
ADD COLUMN symbol_codes text[],
ADD COLUMN direction text,
ADD COLUMN entry_rules text,
ADD COLUMN exit_rules text,
ADD COLUMN risk_rules text,
ADD CONSTRAINT strategies_name_nonblank CHECK(name ~ '[^[:space:]]'),
ADD CONSTRAINT strategies_symbols_check CHECK(symbol_codes IS NULL OR (
array_ndims(symbol_codes)=1 AND array_lower(symbol_codes,1)=1 AND cardinality(symbol_codes) BETWEEN 1 AND 3
AND symbol_codes <@ ARRAY['XAUUSD','BTCUSD','ETHUSD']::text[]
AND cardinality(symbol_codes)=((('XAUUSD'=ANY(symbol_codes)) IS TRUE)::int + (('BTCUSD'=ANY(symbol_codes)) IS TRUE)::int + (('ETHUSD'=ANY(symbol_codes)) IS TRUE)::int)
)),
ADD CONSTRAINT strategies_direction_check CHECK(direction IS NULL OR direction IN ('long','short','both')),
ADD CONSTRAINT strategies_entry_rules_check CHECK(entry_rules IS NULL OR char_length(entry_rules)<=5000),
ADD CONSTRAINT strategies_exit_rules_check CHECK(exit_rules IS NULL OR char_length(exit_rules)<=5000),
ADD CONSTRAINT strategies_risk_rules_check CHECK(risk_rules IS NULL OR char_length(risk_rules)<=5000);
REVOKE INSERT,UPDATE,DELETE ON public.strategies FROM authenticated;
GRANT INSERT(id,name,description,color,is_active,symbol_codes,direction,entry_rules,exit_rules,risk_rules) ON public.strategies TO authenticated;
GRANT UPDATE(name,description,color,is_active,symbol_codes,direction,entry_rules,exit_rules,risk_rules,deleted_at) ON public.strategies TO authenticated;
NOTIFY pgrst,'reload schema';
